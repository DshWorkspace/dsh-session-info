import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNavigation, referenceCandidate, sessionRows } from '../src/navigation.js'

function store(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value, listeners,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    update(change) {
      value = { ...value, ...change }
      for (const listener of listeners) listener()
    },
  }
}

function fixture(t) {
  globalThis.__DSH_CODEX_WEB_MODE__ = { mode: 'aggregate' }
  t.after(() => { delete globalThis.__DSH_CODEX_WEB_MODE__ })
  const fields = {
    A: { running: true }, B: { cwd: '/other', parentId: 'A' }, C: { cwd: '/tree' },
    'codex:A': { displayTitle: 'Same title' }, 'codex:B': { displayTitle: 'Same title' },
    draft: { blank: true }, side: { origin: 'side' }, child: { origin: 'subagent' },
    archived: {}, removed: { removed: true }, private: {},
  }
  const ids = Object.keys(fields)
  const byId = Object.fromEntries(ids.map((id, i) => [
    id, { id, displayTitle: id, cwd: '/repo', retainedBy: {}, updatedAt: i, ...fields[id] },
  ]))
  const sessions = store({ phase: 'ready', ids, byId })
  const workspaces = store({ phase: 'ready', archivedSessionIds: ['archived'], items: [
    { workspaceId: 'proj', title: 'Project', sessionIds: [...ids.filter(id => id !== 'B'), 'C'] },
    { workspaceId: 'other', title: 'Other', sessionIds: ['B'] },
  ] })
  const permissions = new Map(ids.map(id => [id, store({ granted: id !== 'private' })]))
  const bindings = new Map(ids.map(id => [id, { session: store({ openState: 'open' }) }]))
  const panelInfo = store({ activePanelId: null })
  const statuses = new Map([['B', { running: true }], ['C', { running: false }]])
  const calls = []
  function select(id) {
    const rows = Object.entries(sessions.getSnapshot().byId).map(([key, row]) =>
      [key, { ...row, retainedBy: key === id ? { mainView: 1 } : { sidebarView: 1 } }])
    sessions.update({ byId: Object.fromEntries(rows) })
  }
  const ctx = {
    effect: fn => t.after(fn()),
    sessions: { list: sessions, binding: id => bindings.get(id) },
    workspaces: { list: workspaces }, layout: { panelInfo },
    uiSession: { sessionStatus: { getSnapshot: () => statuses } },
    remoteAccess: { source(kind, id) {
      const access = permissions.get(id)
      return { subscribe: access.subscribe, getSnapshot: () => access.getSnapshot().granted }
    } },
    uiWorkspace: { openSession(id) { calls.push(id); select(id) } },
  }
  return { ctx, calls, bindings, sessions, workspaces, permissions, statuses, panelInfo, select }
}

test('只记录成功打开的主视图，跨项目按实际访问切回，忽略草稿、隐藏面板、分栏和中间选中项', async t => {
  const { ctx, calls, bindings, sessions, panelInfo, select } = fixture(t)
  const navigation = createNavigation(ctx)
  navigation.subscribe(() => {})
  select('A')
  await Promise.resolve()
  select('draft')
  await Promise.resolve()
  panelInfo.update({ activePanelId: 'settings' })
  select('C')
  await Promise.resolve()
  select('B')
  panelInfo.update({ activePanelId: null })
  await Promise.resolve()
  assert.deepEqual(navigation.getSnapshot(), ['B', 'A'])
  assert.equal(navigation.previous('A'), undefined)
  bindings.get('C').session.update({ openState: 'loading' })
  select('codex:A')
  select('C')
  await Promise.resolve()
  bindings.get('C').session.update({ openState: 'error' })
  await Promise.resolve()
  assert.deepEqual(navigation.getSnapshot(), ['B', 'A'])
  bindings.get('C').session.update({ openState: 'open' })
  await Promise.resolve()
  assert.equal(bindings.get('C').session.listeners.size, 0)
  assert.equal(navigation.previous('C').workspaceTitle, 'Other')
  navigation.open(navigation.previous('C').id)
  await Promise.resolve()
  navigation.open(navigation.previous('B').id)
  await Promise.resolve()
  assert.deepEqual(calls, ['B', 'C'])
  sessions.update({ byId: { ...sessions.getSnapshot().byId, A: { ...sessions.getSnapshot().byId.A, updatedAt: 100 } } })
  await Promise.resolve()
  assert.deepEqual(navigation.getSnapshot(), ['C', 'B', 'A'])
})

test('目录重载期间保留顺序，操作前复核归档、删除和读权限', async t => {
  const { ctx, calls, sessions, workspaces, permissions, select } = fixture(t)
  const navigation = createNavigation(ctx)
  navigation.subscribe(() => {})
  for (const id of ['A', 'B', 'C', 'codex:A']) {
    select(id)
    await Promise.resolve()
  }
  const saved = sessions.getSnapshot()
  sessions.update({ phase: 'pending', ids: [], byId: {} })
  await Promise.resolve()
  assert.deepEqual(navigation.getSnapshot(), ['codex:A', 'C', 'B', 'A'])
  sessions.update(saved)
  workspaces.update({ archivedSessionIds: ['C'] })
  assert.equal(navigation.open('C'), false)
  await Promise.resolve()
  assert.equal(navigation.previous('codex:A').id, 'B')
  permissions.get('B').update({ granted: false })
  await Promise.resolve()
  assert.equal(navigation.previous('codex:A').id, 'A')
  sessions.update({ ids: ['codex:A'] })
  await Promise.resolve()
  assert.equal(navigation.previous('codex:A'), undefined)
  assert.equal(navigation.open('A'), false)
  assert.deepEqual(calls, [])
})

test('分栏和主视图共享访问记录，交接不断开，全部隐藏后停止订阅并在恢复时校正', async t => {
  const { ctx, select, sessions, permissions, panelInfo, workspaces } = fixture(t)
  const navigation = createNavigation(ctx)
  select('A')
  assert.equal(sessions.listeners.size, 0)
  const leave = navigation.subscribe(() => {})
  const second = navigation.subscribe(() => {})
  await Promise.resolve()
  assert.equal(sessions.listeners.size, 1)
  const [observer] = sessions.listeners
  leave()
  second()
  select('B')
  const stop = navigation.subscribe(() => {})
  await Promise.resolve()
  assert.ok(sessions.listeners.has(observer))
  assert.deepEqual(navigation.getSnapshot(), ['B', 'A'])
  stop()
  await Promise.resolve()
  for (const source of [sessions, workspaces, panelInfo, ...permissions.values()]) assert.equal(source.listeners.size, 0)
  select('codex:A')
  await Promise.resolve()
  select('C')
  navigation.subscribe(() => {})
  await Promise.resolve()
  assert.deepEqual(navigation.getSnapshot(), ['C', 'B', 'A'])
})

test('项目成员跨工作树、跨来源去重，在菜单中只更新状态而不打乱已有顺序', t => {
  const { ctx, sessions, statuses } = fixture(t)
  const menu = (ids, prior) => sessionRows(ctx, 'A', 'proj', ids, ['B', 'C'], prior)
  const rows = menu()
  const initial = rows.map(row => row.id)
  assert.deepEqual(initial, ['A', 'C', 'codex:B', 'codex:A'])
  assert.equal(rows[1].cwd, '/tree')
  assert.equal(rows[2].source.name, 'Codex')
  const row = sessions.getSnapshot().byId['codex:A']
  sessions.update({ byId: { ...sessions.getSnapshot().byId, 'codex:A': { ...row, updatedAt: 100 } } })
  assert.deepEqual(menu(undefined, initial).map(row => row.id), initial)
  assert.deepEqual(menu(['A', 'B', 'C', 'B']).map(row => row.id), ['B'])
  statuses.set('B', { running: false })
  assert.deepEqual(menu(['B']), [])
  assert.deepEqual(sessionRows(ctx, 'A', 'other', undefined, []), [])
})

test('引用只接受同来源、匹配原生 ID 的候选，取消后拒绝迟到回执', async t => {
  const { ctx } = fixture(t)
  const rows = sessionRows(ctx, 'A', 'proj', undefined, [])
  const other = rows.find(row => row.id === 'codex:A')
  const calls = []
  ctx.get = () => ({ candidates: async (...args) => {
    calls.push(args)
    return { ok: true, value: [
      { sessionId: 'B', label: other.title, mention: 'wrong' },
      { sessionId: 'A', label: other.title, mention: 'from resolver' },
    ] }
  } })
  const controller = new AbortController()
  assert.equal(await referenceCandidate(ctx, 'A', other, controller.signal), undefined)
  assert.deepEqual(calls, [])
  const chip = await referenceCandidate(ctx, 'codex:B', other, controller.signal)
  assert.equal(chip.ref, 'from resolver')
  assert.equal(chip.appearance, 'session')
  assert.equal(calls[0][0], 'codex:B')
  const pending = referenceCandidate(ctx, 'codex:B', other, controller.signal)
  controller.abort()
  assert.equal(await pending, undefined)
})
