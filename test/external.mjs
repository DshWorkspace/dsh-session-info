import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { openHost, withPhone } from './host.mjs'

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
    { id: 'reply', type: 'agentMessage', text: [
      '下面是各项目的检查结果。', '', '| 项目 | 工作目录 | 说明 |', '| --- | --- | --- |',
      ...Array.from({ length: 45 }, (_, i) => `| 示例项目 ${i} | /workspace/checkout | 已核对当前分支和未提交的文件变更。 |`),
    ].join('\n') },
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
      case 'permissionProfile/list': return page({ id: ':danger-full-access', allowed: true })
      case 'thread/loaded/list': case 'thread/queue/list': case 'model/list': return page()
      default: throw new Error('Unsupported fixture method: ' + method)
    }
  }
}

/** 让长回复的表格滚到停靠栏下方。改变表格颜色后，只有露在栏外的区域应当变色。 */
async function checkScroll(page, colorScheme) {
  await page.emulateMedia({ colorScheme })
  await page.waitForFunction(dark => document.body.hasAttribute('data-ds-dark-theme') === dark, colorScheme === 'dark')
  const bar = page.locator('[data-session-info]:visible')
  const row = page.locator('[data-conversation-scroll] tbody tr').nth(20)
  await row.evaluate(node => {
    const center = el => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2
    const scroll = node.closest('[data-conversation-scroll]')
    scroll.scrollTop += center(node) - center(scroll.querySelector('[data-session-info]'))
  })
  const { x, y, width, height } = await bar.boundingBox()
  const target = await row.boundingBox()
  assert.ok(target.y < y + height / 2 && target.y + target.height > y + height / 2)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: resolve('.runtime', `scroll-${colorScheme}.png`) })
  const shot = top => page.screenshot({ clip: { x: x + 16, y: top + 3, width: width - 32, height: height - 6 } })
  const inside = await shot(y)
  const outside = await shot(y - 80)
  const style = await page.addStyleTag({ content: '[data-conversation-scroll] td { background: magenta !important }' })
  assert.ok(!outside.equals(await shot(y - 80)), '对照区域应显示表格的颜色变化')
  assert.ok(inside.equals(await shot(y)), '滚动时下方消息不应透过信息栏')
  await style.evaluate(node => node.remove())
}

/** 从手机聚合页的真实菜单复制，剪贴板应只含来源可识别的原始 ID。 */
async function checkMobileCopies(page, errors) {
  await withPhone(page, async phone => {
    phone.on('pageerror', error => errors.push(error.message))
    const more = phone.locator('[data-session-info]:visible [data-info=more]')
    for (const [source, id] of [['codex', 'sample'], ['fixture', 'existing']]) {
      await phone.locator(`[data-conversation-session="${source}:${id}"] [data-session-info]:visible`).waitFor()
      await more.tap()
      const copy = phone.getByRole('menuitem', { name: /Copy session ID/i })
      await copy.waitFor()
      // 测试 ACP 的握手未声明 fork。
      if (source === 'fixture') assert.equal(await phone.getByRole('menuitem', { name: /Fork session/i }).count(), 0)
      await copy.tap()
      await phone.waitForFunction(async expected => await navigator.clipboard.readText() === expected, id)
      if (source === 'codex') {
        await more.tap()
        await phone.getByRole('menuitem', { name: /Project sessions/ }).tap()
        await phone.locator('[data-session-row="fixture:existing"]').getByRole('menuitem').tap()
      }
    }
  })
}

test('聚合页与独立页显示 Codex 和 ACP 的实际目录与分支，在所属工作区沿用来源新建，会话菜单和手机快捷操作复制原始 ID', { timeout: 90000 }, async t => {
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
  const fixture = fixtureAgent(join(home, 'agent.jsonl'))
  const agent = fixture.configuration
  await mkdir(agents, { recursive: true })
  await mkdir(join(home, 'node_modules'))
  await symlink(join(codex, 'node_modules/@agentclientprotocol'), join(home, 'node_modules/@agentclientprotocol'), 'dir')
  await writeFile(join(profile, 'cordis.patch.yml'), await readFile(join(codex, 'profile/web-mode.yml')))
  await writeFile(join(agents, 'acp-settings.json'), JSON.stringify({ revision: 1, agents: [agent] }))
  // 侧栏新建默认选中 DeepSeek 并要求确认，信息栏应直接沿用当前会话来源。
  const harnessDefault = { sourceId: 'dsh', skipPicker: false }
  await writeFile(join(agents, 'web-harness-default.json'), JSON.stringify({ harnessDefault }))
  const plugins = { 'session-info-fixture': resolve('test/extension') }
  if (process.env.DSH_TAB_DIR) plugins['dsh-tab'] = resolve(process.env.DSH_TAB_DIR)
  host = await openHost(home, { plugins, links: { 'dsh-for-codex': codex }, env: {
    DSH_CODEX_CACHE_DIR: agents, DSH_CODEX_SOCKET: rpc.socketPath,
  } })
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN })
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] })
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
    const projectName = id === 'fixture:existing' && locationMode() === 'acp:fixture' ? basename(path) : 'Shared project'
    assert.deepEqual(values.map(text => text.trim()), [projectName, source, branch])
    await bar.locator('[data-info="agent"] :is(svg,img)').first().waitFor()
    assert.ok((await bar.locator('[data-info="directory"]').getAttribute('aria-label')).endsWith(path))
  }
  const locationMode = () => new URL(page.url()).searchParams.get('mode')
  const checkAcp = () => check('fixture:existing', home, agent.name, 'main')
  const checkCodex = id => check(id, cwd, 'Codex', 'topic/checkout')

  // 通过信息栏打开完整的侧栏菜单，切换来源后必须使用新绑定的会话。
  async function checkSessionMenu(id) {
    await page.locator('[data-session-info]:visible [data-info=currentSession]').click()
    await page.getByRole('menuitem', { name: 'Copy Session ID', exact: true }).click()
    await page.waitForFunction(async expected => await navigator.clipboard.readText() === expected, id)
  }

  async function newSession(source, aggregate) {
    await page.locator('[data-session-info]:visible [data-info="newSession"]').click()
    const hero = page.locator('[data-content-phase="hero"][data-conversation-session]:visible')
    const editor = hero.locator('[data-composer-input][contenteditable=true]')
    await editor.waitFor()
    if (aggregate) {
      const selected = hero.locator('[data-slot="conversation.hero.agentPreset"] button')
      assert.equal((await selected.innerText()).trim(), source)
    }
    assert.equal((await editor.innerText()).trim(), '')
    assert.equal(await hero.locator('[data-session-info]').count(), 0)
    const id = await hero.getAttribute('data-conversation-session')
    if (source === 'Codex') {
      assert.match(id, aggregate ? /^codex:web-new-/ : /^web-new-/)
      // 草稿由 Codex 网页保存，核对它实际准备提交的目录和项目，而非只看工作区标题。
      const draft = await page.evaluate(id => JSON.parse(sessionStorage.getItem('dsh.codex.local-sessions'))
        .find(item => item.id === id), id.replace(/^codex:/, ''))
      assert.equal(draft.cwd, home)
      assert.equal(draft.projectId, 'project')
      assert.equal(draft.worktree, undefined)
    } else {
      assert.equal(id, 'fixture:new-native')
      const created = (await fixture.messages()).findLast(item => item.method === 'new')
      assert.equal(created.cwd, home)
    }
  }

  await page.goto(new URL('/?mode=aggregate', host.url).href)
  await checkCodex('codex:sample')
  await checkScroll(page, 'light')
  await checkScroll(page, 'dark')
  await checkMobileCopies(page, errors)
  await checkSessionMenu('sample')
  // 由另一个菜单插件接收真实工作区目标。当前会话在 checkout 中执行，项目根目录仍是 home。
  await page.locator('[data-session-info]:visible [data-info=directory]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Fixture workspace', exact: true }).click()
  const workspace = await page.evaluate(() => window.sessionBarFixture.workspace)
  assert.equal(workspace.path, home)
  assert.equal(workspace.displayTitle, 'Shared project')
  assert.deepEqual(await page.evaluate(() => window.__DSH_CODEX_WEB_MODE__.harnessDefault), harnessDefault)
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
  await checkSessionMenu('existing')
  // 两个来源同属一个项目，但检查目录不同；筛选来源只改变菜单，不改变会话。
  const more = page.locator('[data-session-info]:visible [data-info="more"]')
  await more.click()
  await page.getByRole('menuitem', { name: /Project sessions/ }).click()
  const search = page.getByRole('searchbox', { name: 'Search project sessions' })
  const checkout = page.locator('[data-session-row="codex:sample"]')
  await checkout.waitFor()
  assert.match(await checkout.innerText(), /Checkout session/)
  assert.match(await checkout.innerText(), /Codex/)
  assert.match(await checkout.innerText(), /checkout/)
  assert.equal(await checkout.getByRole('menuitem', { name: /^Reference / }).count(), 0)
  await search.fill('codex')
  await page.locator('[data-session-row="fixture:existing"]').waitFor({ state: 'hidden' })
  await search.press('Enter')
  await checkCodex('codex:sample')
  async function travel(name) {
    await more.click()
    await page.getByRole('menuitem', { name }).click()
  }
  await travel(/Back to .*CLI session/)
  await checkAcp()
  await travel(/Forward to .*Checkout session/)
  await checkCodex('codex:sample')
  await travel(/Back to .*CLI session/)
  await checkAcp()
  await newSession(agent.name, true)
  await tree.getByText('Checkout session', { exact: true }).click()
  await checkCodex('codex:sample')
  await newSession('Codex', true)
  await page.goto(new URL('/?mode=codex', host.url).href)
  await checkCodex('sample')
  await newSession('Codex', false)
  await page.goto(new URL('/?mode=acp:fixture', host.url).href)
  await checkAcp()
  await newSession(agent.name, false)
  assert.equal((await fixture.messages()).some(item => item.method === 'prompt'), false)
  assert.equal(rpc.calls.some(call => call.method === 'turn/start'), false)
  assert.deepEqual(errors, [])
})
