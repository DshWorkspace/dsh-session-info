import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium, firefox } from 'playwright-core'
import { openHost, withPhone } from './host.mjs'
import { checkCustomize } from './customize.mjs'
import { checkPlugin } from './plugin.mjs'
import { checkContextMenus, checkSplitMenus } from './context-menus.mjs'

/** 用两个别名工作区确认信息栏读取实际会话目录，避免和侧栏标题混淆。 */
async function seed(home, paths) {
  const now = new Date().toISOString()
  const workspaces = {}
  for (const [title, path] of Object.entries(paths)) {
    await mkdir(path)
    workspaces[crypto.randomUUID()] = { title, path, sessionIds: [], createdAt: now, updatedAt: now }
  }
  const workspaceIds = Object.keys(workspaces)
  await mkdir(join(home, 'storages'))
  await writeFile(join(home, 'storages/workspace.json'), JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds, defaultWorkspaceId: workspaceIds[0], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces },
  }))
}

test('原生 DSH 中显示会话目录、复制与开关，跟随 Git 和会话变化', { timeout: 90000 }, async t => {
  process.env.TMPDIR = resolve('.runtime')
  await mkdir(process.env.TMPDIR, { recursive: true })
  const home = await mkdtemp(join(process.env.TMPDIR, 'native-'))
  const alpha = join(home, 'dsh-workspace')
  const beta = join(home, '另一目录 with spaces')
  const git = (...args) => execFileSync('git', ['-C', alpha, ...args])
  // 让这一轮一直保持运行，停止时可直接验证分支刷新，无需真实模型。
  const model = createServer(req => req.resume()).listen(0, '127.0.0.1')
  let host, browser, page
  const errors = []
  t.after(async () => {
    if (!t.passed && page && !page.isClosed()) {
      console.error(errors, (await page.locator('body').innerText()).slice(-1300))
    }
    await browser?.close()
    await host?.close()
    model.closeAllConnections()
    model.close()
    await rm(home, { recursive: true, force: true })
  })
  await once(model, 'listening')
  await seed(home, { Alpha: alpha, Beta: beta })
  git('init', '-q', '-b', 'main')
  const plugins = { 'session-info-fixture': resolve('test/extension') }
  if (process.env.DSH_SEARCH_DIR) plugins['dsh-search-everywhere'] = resolve(process.env.DSH_SEARCH_DIR)
  host = await openHost(home, { plugins,
    env: { DEEPSEEK_BASE_URL: 'http://127.0.0.1:' + model.address().port } })
  const engine = process.env.FIREFOX_BIN ? firefox : chromium
  browser = await engine.launch({ executablePath: process.env.FIREFOX_BIN || process.env.CHROMIUM_BIN })
  page = await browser.newPage({ viewport: { width: 1360, height: 880 }, locale: 'en-US', reducedMotion: 'reduce',
    ...(engine === chromium && { permissions: ['clipboard-write', 'clipboard-read'] }) })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') console.warn(msg.text().slice(0, 500)) })
  const lookups = []
  page.on('request', req => {
    const url = new URL(req.url())
    if (url.pathname === '/api/session-info/branch') lookups.push(url.searchParams.get('sessionId'))
  })
  await page.route('**/*', route => new URL(route.request().url()).origin === host.url.origin ? route.continue() : route.abort())
  const button = name => page.getByRole('button', { name, exact: true })
  const bar = page.locator('[data-session-info]:visible')
  const directory = bar.locator('[data-info="directory"]')
  const newSession = bar.locator('[data-info="newSession"]')
  const currentSession = bar.locator('[data-info=currentSession]')
  const branch = bar.locator('[data-info="branch"]')
  const agent = bar.locator('[data-info="agent"]')
  const card = page.locator('[data-composer-card]:visible')
  const editor = card.locator('[data-composer-input][contenteditable=true]')
  const tree = page.getByRole('tree')
  const active = page.locator('[data-conversation-session]:visible')
  // 外部锚点菜单不能挤占停靠区，不论队列和滚动容器中有多少内容。
  const positions = () => bar.evaluate(el => {
    const seat = el.closest('[data-composer-seat]')
    const rect = node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return { x, y, width, height }
    }
    const queue = seat.querySelector('[data-queue-dock]')
    return {
      bar: rect(el), queue: queue && rect(queue), card: rect(seat.querySelector('[data-composer-card]')),
      more: rect(el.querySelector('[data-info=more]')), seat: rect(seat),
    }
  })
  async function checkPopupLayout() {
    const before = await positions()
    await button('More session actions').click()
    const project = page.getByRole('menuitem', { name: /Project sessions/ })
    await project.waitFor()
    assert.equal(await page.getByRole('menuitem', { name: /Copy session ID|Fork session|Reveal current session/ }).count(), 0)
    assert.deepEqual(await positions(), before, '打开更多菜单时停靠区应保持原位')
    await project.click()
    const search = page.getByRole('searchbox', { name: 'Search project sessions' })
    await search.waitFor()
    assert.deepEqual(await positions(), before, '切到项目会话列表时停靠区应保持原位')
    await search.press('Escape')
    await search.waitFor({ state: 'hidden' })
    assert.deepEqual(await positions(), before, '关闭菜单时停靠区应保持原位')
  }
  async function reveal(title) {
    const row = tree.locator('[data-row-key^="workspace:"]').filter({ has: page.getByText(title, { exact: true }) })
    await row.hover()
    if (await row.getAttribute('aria-expanded') === 'false') await row.click()
  }
  async function start(title, cwd) {
    await reveal(title)
    await button('New session in ' + title).click()
    await page.locator('[data-content-phase=hero]').getByText(title, { exact: true }).waitFor()
    await editor.fill('Testing ' + title)
    assert.equal(await bar.count(), 0)
    const count = lookups.length
    await button('Send message').click()
    await button('Stop generating').waitFor()
    await directory.getByText(title, { exact: true }).waitFor()
    assert.ok((await directory.getAttribute('aria-label')).endsWith(cwd))
    assert.equal(await agent.innerText(), 'DeepSeek')
    assert.equal(await agent.locator('svg').count(), 1)
    const id = await active.getAttribute('data-conversation-session')
    assert.ok(lookups.slice(count).every(key => key === id))
    return id
  }
  async function layout(width) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    const [line, box] = await Promise.all([bar.boundingBox(), card.boundingBox()])
    const inset = line.x - box.x
    assert.ok(inset > 0 && Math.abs(box.width - line.width - 2 * inset) < 1)
    assert.ok(line.y + line.height >= box.y && box.y - line.y <= 32, JSON.stringify({ line, box }))
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth))
    const [folder, action] = await Promise.all([directory.boundingBox(), newSession.boundingBox()])
    assert.ok(folder.height >= 28 && action.height >= 28)
    assert.ok(folder.y > line.y && folder.y + folder.height < box.y)
    assert.ok(Math.abs(folder.y + folder.height / 2 - (line.y + box.y) / 2) < 1)
    assert.ok(action.x >= folder.x + folder.width - 1 && action.x <= folder.x + folder.width + 4)
    assert.ok(await newSession.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }))
    assert.ok(await directory.evaluate(el => el.lastElementChild.clientWidth === el.lastElementChild.scrollWidth))
    assert.ok(await agent.evaluate(el => el.lastElementChild.clientWidth === el.lastElementChild.scrollWidth))
    if (width === 360) {
      assert.equal(await branch.count(), 0)
      assert.equal(await currentSession.isVisible(), true)
      await button('More session actions').click()
      await page.getByText(/Git branch .*topic\/check-layout-with-a-long-branch-name/).waitFor()
      await page.keyboard.press('Escape')
    }
    if (process.env.SCREENSHOTS) {
      if (width === 1360) await directory.hover()
      await page.locator('[data-composer-seat]:visible').screenshot({ path: resolve('.runtime', width + '.png') })
    }
  }
  await page.goto(host.url.href)
  await button('Continue').click()
  const first = await start('Alpha', alpha)
  await branch.getByText('main', { exact: true }).waitFor()
  assert.equal(lookups.length, 1)
  // 无悬停设备（含 headless Firefox）上 DSH 的提示只在键盘聚焦时出现。
  if (await page.evaluate(() => matchMedia('(any-hover: hover)').matches)) await directory.hover()
  else {
    await page.keyboard.press('Tab')
    await directory.focus()
  }
  await page.getByRole('tooltip').getByText(alpha, { exact: true }).waitFor()
  await directory.click()
  await page.getByText('Working directory copied', { exact: true }).waitFor()
  if (engine === chromium) assert.equal(await page.evaluate(() => navigator.clipboard.readText()), alpha)
  await layout(1360)
  await checkPopupLayout()
  await checkCustomize(page)
  await checkContextMenus(page, alpha)
  await checkPlugin(page, first, alpha)
  const barSurface = () => bar.evaluate(el => {
    const { backgroundColor, backgroundImage, boxShadow } = getComputedStyle(el)
    return { backgroundColor, backgroundImage, boxShadow }
  })
  const lightSurface = await barSurface()
  // 原生队列与信息栏都紧接下方控件，检查两者共同出现时的边界和点击。
  await editor.fill('Queued message')
  await button('Queue message').click()
  const remove = button('Remove queued message')
  await remove.waitFor()
  const queued = await remove.boundingBox()
  assert.ok(queued.y + queued.height <= (await bar.boundingBox()).y)
  const queuePanel = page.locator('[data-queue-dock] > div')
  async function checkJoined() {
    const [panel, line] = await Promise.all([queuePanel.boundingBox(), bar.boundingBox()])
    assert.ok(Math.abs(panel.x - line.x) < 1 && Math.abs(panel.width - line.width) < 1)
    assert.ok(Math.abs(panel.y + panel.height - line.y) < 1, JSON.stringify({ panel, line }))
    assert.ok(await bar.evaluate(el => {
      const style = getComputedStyle(el)
      return style.borderTopLeftRadius === '0px' && style.borderTopRightRadius === '0px'
    }))
  }
  await checkJoined()
  assert.deepEqual(await barSurface(), lightSurface, '队列出现时信息栏保留自己的底色和边线')
  await checkPopupLayout()
  if (process.env.SCREENSHOTS) {
    await page.locator('[data-composer-seat]:visible').screenshot({ path: resolve('.runtime', 'queue.png') })
  }
  await editor.fill('Another queued message')
  await button('Queue message').click()
  const header = queuePanel.locator('button[aria-expanded]')
  await header.waitFor()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('body[data-ds-dark-theme]').waitFor()
  await checkJoined()
  const darkSurface = await barSurface()
  if (process.env.SCREENSHOTS) {
    await page.locator('[data-composer-seat]:visible').screenshot({ path: resolve('.runtime', 'queue-dark.png') })
  }
  await header.click()
  await checkJoined()
  if (await header.getAttribute('aria-expanded') === 'false') await header.click()
  await remove.first().click()
  await header.waitFor({ state: 'detached' })
  await remove.click()
  await page.locator('[data-queue-dock]').waitFor({ state: 'hidden' })
  assert.deepEqual(await barSurface(), darkSurface, '深色模式下清空队列不应改变信息栏底色和边线')
  assert.ok(await bar.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) > 0))
  await page.emulateMedia({ colorScheme: 'light' })
  async function returnToFirst() {
    await reveal('Alpha')
    await tree.locator('[data-row-key="session:' + first + '"]').click()
    await active.and(page.locator('[data-conversation-session="' + first + '"]')).waitFor()
  }
  // 在原会话仍在运行时新建，原有输入和生成不能受到影响。
  await editor.fill('Draft for Alpha')
  assert.equal(await newSession.getAttribute('aria-label'), 'New session in Alpha with DeepSeek')
  await newSession.click()
  await page.locator('[data-content-phase=hero]').getByText('Alpha', { exact: true }).waitFor()
  assert.notEqual(await active.getAttribute('data-conversation-session'), first)
  assert.equal((await editor.innerText()).trim(), '')
  assert.equal(await bar.count(), 0)
  // 同目录另一会话在后台运行。只统计其他会话，打开列表不会替用户切换。
  await editor.fill('Parallel Alpha')
  await button('Send message').click()
  await button('Stop generating').waitFor()
  const parallel = await active.getAttribute('data-conversation-session')
  const other = bar.locator('[data-info=running]')
  await other.getByText('Running here: 1').waitFor()
  const beforeRunning = await positions()
  await other.click()
  await page.locator('[data-session-row="' + first + '"]').waitFor()
  assert.deepEqual(await positions(), beforeRunning, '同目录会话菜单不能挤占输入栏')
  assert.equal(await page.locator('[data-session-row]').count(), 1)
  if (process.env.SCREENSHOTS) await page.screenshot({ path: resolve('.runtime/running.png') })
  await page.keyboard.press('Escape')
  await button('Stop generating').click()
  await button('Stop generating').waitFor({ state: 'hidden' })
  await other.click()
  await page.locator('[data-session-row="' + first + '"]').getByRole('menuitem').first().click()
  await active.and(page.locator('[data-conversation-session="' + first + '"]')).waitFor()
  await other.waitFor({ state: 'hidden' })
  await branch.getByText('main', { exact: true }).waitFor()
  assert.equal(await editor.innerText(), 'Draft for Alpha')
  // 走 Lexical 键盘处理，清空已恢复的草稿后主按钮才回到停止操作。
  await editor.click()
  await editor.press('Control+a')
  await editor.press('Backspace')
  await button('Stop generating').waitFor()
  git('symbolic-ref', 'HEAD', 'refs/heads/topic/check-layout-with-a-long-branch-name')
  await button('Stop generating').click()
  await branch.getByText('topic/check-layout-with-a-long-branch-name', { exact: true }).waitFor()
  await layout(360)
  await page.setViewportSize({ width: 1360, height: 880 })
  git('symbolic-ref', 'HEAD', 'refs/heads/second')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await branch.getByText('second', { exact: true }).waitFor()
  // 同一个会话在 Host 与网页先后收到工作树变更。目录还未对齐时隐藏分支。
  await page.route('**/api/session-info/branch?*', route =>
    route.fulfill({ json: { cwd: beta, branch: 'wrong-checkout' } }), { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await branch.waitFor({ state: 'hidden' })
  assert.equal(await directory.innerText(), 'Alpha')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await branch.getByText('second', { exact: true }).waitFor()
  const second = await start('Beta', beta)
  assert.notEqual(first, second)
  assert.equal(await newSession.getAttribute('aria-label'), 'New session in Beta with DeepSeek')
  await button('Stop generating').click()
  await button('Stop generating').waitFor({ state: 'hidden' })
  assert.equal(await branch.count(), 0)
  // 测试用户遇到的 B → A → B，并连续走到 A 之前的会话。重新走访不应改变历史方向。
  async function travel(name, target) {
    await button('More session actions').click()
    await page.getByRole('menuitem', { name }).click()
    await active.and(page.locator('[data-conversation-session="' + target + '"]')).waitFor()
  }
  await travel(/Back to .*Testing Alpha/, first)
  await travel(/Forward to .*Testing Beta/, second)
  await travel(/Back to .*Testing Alpha/, first)
  await travel(/Back to .*Parallel Alpha/, parallel)
  await travel(/Forward to .*Testing Alpha/, first)
  await branch.getByText('second', { exact: true }).waitFor()
  assert.equal(await directory.innerText(), 'Alpha')

  await editor.fill('See also ')
  await button('More session actions').click()
  await page.getByRole('menuitem', { name: /Project sessions/ }).click()
  const peer = page.locator('[data-session-row="' + parallel + '"]')
  await peer.waitFor()
  if (process.env.SCREENSHOTS) await page.screenshot({ path: resolve('.runtime/list.png') })
  assert.equal(await page.locator('[data-session-row="' + second + '"]').count(), 0)
  await peer.getByRole('menuitem', { name: /^Reference / }).click()
  await editor.getByText('Parallel Alpha').first().waitFor()
  assert.match(await editor.innerText(), /See also/)
  assert.equal(await active.getAttribute('data-conversation-session'), first)
  await editor.press('Control+a')
  await editor.press('Backspace')

  if (engine === chromium) await withPhone(page, async phone => {
    const current = phone.locator('[data-conversation-session="' + first + '"]:visible')
    const more = current.locator('[data-info=more]')
    const menu = name => phone.getByRole('menuitem', { name })
    await current.locator('[data-info=currentSession]').tap()
    await menu('Pin session').waitFor()
    await phone.keyboard.press('Escape')
    await menu('Pin session').waitFor({ state: 'hidden' })
    await more.tap()
    const locate = menu('Reveal current session in sidebar')
    await menu('Copy session ID').waitFor()
    if (!process.env.DSH_SEARCH_DIR) assert.equal(await locate.count(), 0)
    await menu('Copy session ID').tap()
    await phone.waitForFunction(async id => await navigator.clipboard.readText() === id, first)
    if (process.env.DSH_SEARCH_DIR) {
      const drawer = phone.locator('[data-shortcut-modal="sidebar"][aria-modal=true]')
      const selected = drawer.locator('[data-row-key="session:' + first + '"][aria-selected=true]')
      const draft = current.locator('[data-composer-input][contenteditable=true]')
      await draft.fill('Keep my draft')
      // 首次定位之前完全不打开抽屉。随后再验证被手动收起的项目。
      const revealHere = async () => {
        await more.tap()
        await locate.tap()
        await selected.waitFor()
        await phone.waitForFunction(row => {
          const area = row.closest('[data-sidebar-list-area]')?.getBoundingClientRect()
          const rect = row.getBoundingClientRect()
          return area && rect.height > 0 && rect.top >= area.top - 1 && rect.bottom <= area.bottom + 1
            && rect.left >= 0 && rect.right <= innerWidth && area.left >= 0
        }, await selected.elementHandle())
      }
      await revealHere()
      const parent = drawer.locator('[data-row-key^="workspace:"]').filter({ hasText: 'Alpha' })
      await parent.tap()
      await selected.waitFor({ state: 'hidden' })
      await phone.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      await revealHere()
      if (process.env.SCREENSHOTS) await phone.screenshot({ path: resolve('.runtime/mobile-drawer.png'), animations: 'disabled' })
      await phone.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      assert.equal(await draft.innerText(), 'Keep my draft')
    }
    await more.tap()
    if (process.env.SCREENSHOTS) await phone.screenshot({ path: resolve('.runtime/mobile-actions.png'), animations: 'disabled' })
    await menu('Fork session').tap()
    await more.tap()
    await menu(/Project sessions/).tap()
    const fork = phone.locator('[data-session-row]:not([data-session-row="' + first + '"])')
      .filter({ hasText: 'Testing Alpha' })
    await fork.waitFor()
    assert.ok(await current.isVisible(), '原生侧栏分支应保留当前对话')
    assert.equal(await phone.locator('[data-session-row]').count(), 3)
  })

  if (engine === chromium) await checkSplitMenus(page, first, second, beta)

  async function settings() {
    await button('Plugins').click()
    await page.locator('[data-plugin-package="@lingsamuel/dsh-session-info"]').getByRole('button').click()
  }
  async function toggle(name, checked) {
    const control = { name, exact: true }
    await page.getByRole('switch', control).click()
    await page.getByRole('switch', { ...control, checked }).waitFor()
  }
  await settings()
  await toggle('Git branch', false)
  await toggle('Agent source', false)
  const reads = lookups.length
  await returnToFirst()
  await directory.waitFor()
  assert.equal(await agent.count(), 0)
  assert.equal(await branch.count(), 0)
  assert.equal(lookups.length, reads)
  await settings()
  await toggle('Project name', false)
  await returnToFirst()
  await newSession.waitFor()
  assert.equal(await directory.count(), 0)
  await settings()
  await toggle('New session button', false)
  await toggle('Current session', false)
  await toggle('Project sessions', false)
  await toggle('Back', false)
  await toggle('Forward', false)
  await returnToFirst()
  await editor.fill('Keep this draft')
  assert.equal(await bar.count(), 0)
  await settings()
  await toggle('Project name', true)
  await toggle('Agent source', true)
  await toggle('Git branch', true)
  await returnToFirst()
  await branch.getByText('second', { exact: true }).waitFor()
  assert.equal(await newSession.count(), 0)
  await settings()
  await toggle('Enable Session info', false)
  await returnToFirst()
  await editor.waitFor()
  await bar.waitFor({ state: 'hidden' })
  assert.equal(await editor.innerText(), 'Keep this draft')
  assert.deepEqual(errors, [])
})
