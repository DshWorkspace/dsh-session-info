import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { openHost } from './host.mjs'

const codex = resolve(process.env.DSH_CODEX_DIR || '../DSH_ChatGPT')
const { fixtureAgent } = await import(join(codex, 'test/support/acp-agent.mjs'))
const { nativeRpc } = await import(join(codex, 'test/support/codex-rpc.mjs'))

/** 复用 Codex 原生 RPC 夹具。项目归属与实际执行目录各有自己的 Git 分支。 */
function history(root, cwd) {
  const project = { id: 'project', name: 'Shared project', roots: [{ path: root }] }
  const thread = { id: 'sample', projectId: project.id, name: 'Checkout session', cwd, historyMode: 'rollout',
    status: { type: 'notLoaded' }, source: 'cli', preview: 'Check branch', createdAt: 1, updatedAt: 2 }
  const turn = { id: 'one', status: 'completed', items: [
    { id: 'prompt', type: 'userMessage', content: [{ type: 'text', text: thread.preview }] },
    { id: 'reply', type: 'agentMessage', text: 'Codex answer' },
  ] }
  const page = (...data) => ({ data, nextCursor: null })
  return (method, params) => {
    switch (method) {
      case 'project/list': return page(project)
      case 'thread/list': return params.archived || params.parentThreadId ? page() : page(thread)
      case 'thread/read':
        assert.equal(params.threadId, thread.id)
        return { thread: { ...thread, ...(params.includeTurns && { turns: [turn] }) } }
      case 'thread/turns/list': return page(turn)
      case 'thread/loaded/list': case 'thread/queue/list': case 'model/list': return page()
      default: throw new Error('Unsupported fixture method: ' + method)
    }
  }
}

test('聚合页与独立页按当前 Codex 和 ACP 会话显示实际目录、来源和 Git 分支', { timeout: 90000 }, async t => {
  process.env.TMPDIR = resolve('.runtime')
  await mkdir(process.env.TMPDIR, { recursive: true })
  const home = await mkdtemp(join(process.env.TMPDIR, 'external-'))
  const cwd = join(home, 'checkout')
  const profile = join(home, 'profiles/web')
  const agents = join(profile, 'dsh-codex')
  let browser, host
  t.after(async () => {
    await browser?.close()
    await host?.close()
    // 独立 ACP 服务会在最后一个 Host 断开后自行退出，等待它释放 Profile。
    const lock = join(agents, 'acp-service/owner.lock')
    const deadline = Date.now() + 15000
    while (existsSync(lock) && Date.now() < deadline) await delay(250)
    assert.ok(!existsSync(lock), '隔离 ACP 服务未退出')
    await rm(home, { recursive: true, force: true })
  })
  for (const [path, branch] of [[home, 'main'], [cwd, 'topic/checkout']]) {
    execFileSync('git', ['init', '-q', '-b', branch, path])
  }
  const rpc = await nativeRpc(t, history(home, cwd))
  const agent = fixtureAgent(join(home, 'agent.jsonl')).configuration
  await mkdir(agents, { recursive: true })
  await mkdir(join(home, 'node_modules'))
  await symlink(join(codex, 'node_modules/@agentclientprotocol'), join(home, 'node_modules/@agentclientprotocol'), 'dir')
  await writeFile(join(profile, 'cordis.patch.yml'), await readFile(join(codex, 'profile/web-mode.yml')))
  await writeFile(join(agents, 'acp-settings.json'), JSON.stringify({ revision: 1, agents: [agent] }))
  host = await openHost(home, { links: { 'dsh-for-codex': codex }, env: {
    DSH_CODEX_CACHE_DIR: agents, DSH_CODEX_SOCKET: rpc.socketPath,
  } })
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN })
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => new URL(route.request().url()).origin === host.url.origin ? route.continue() : route.abort())
  await page.goto(host.url.href)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.addInitScript(() => {
    for (const [mode, sessionId] of [['aggregate', 'codex:sample'], ['codex', 'sample'], ['acp:fixture', 'fixture:existing']]) {
      localStorage.setItem('dsh.' + mode + '.sessions.current', JSON.stringify({ sessionId }))
    }
  })

  async function check(id, path, source, branch) {
    const bar = page.locator(`[data-conversation-session="${id}"] [data-session-info]:visible`)
    await bar.locator('[data-info="branch"]').filter({ hasText: branch }).waitFor()
    const values = await Promise.all(['directory', 'agent', 'branch'].map(key => bar.locator(`[data-info="${key}"]`).innerText()))
    assert.deepEqual(values.map(text => text.trim()), [basename(path), source, branch])
    await bar.locator('[data-info="agent"] :is(svg,img)').first().waitFor()
    assert.ok((await bar.locator('[data-info="directory"]').getAttribute('aria-label')).endsWith(path))
  }
  const checkAcp = () => check('fixture:existing', home, agent.name, 'main')
  const checkCodex = id => check(id, cwd, 'Codex', 'topic/checkout')
  await page.goto(new URL('/?mode=aggregate', host.url).href)
  await checkCodex('codex:sample')
  const tree = page.getByRole('tree')
  // 让旧会话的查询滞留到新会话已显示分支，避免仅验证顺序返回的情况。
  const pending = Promise.withResolvers()
  await page.route('**/api/session-info/branch?*', route => pending.resolve(route), { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const late = await pending.promise
  await tree.getByText('CLI session', { exact: true }).click()
  await checkAcp()
  await late.fulfill({ json: { cwd, branch: 'stale' } })
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  assert.equal(await page.locator('[data-session-info]:visible [data-info="branch"]').innerText(), 'main')
  await tree.getByText('Checkout session', { exact: true }).click()
  await checkCodex('codex:sample')
  await page.goto(new URL('/?mode=codex', host.url).href)
  await checkCodex('sample')
  await page.goto(new URL('/?mode=acp:fixture', host.url).href)
  await checkAcp()
  assert.deepEqual(errors, [])
})
