import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { directoryRoute } from '../src/directory.js'
import { watchRunning } from '../src/running.js'

function routeFor(resolve) {
  const route = directoryRoute({ typert: { lookups: new Map([['workspaceFileScope', { resolve }]]) } })
  return (sessionId, candidates) => route.fetch(new Request(new URL(route.path, 'http://localhost'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, candidates }),
  }))
}

test('同目录核对只信任正式会话，区分工作树、父子目录和远程主机，合并本地目录链接', async t => {
  const base = resolve('.runtime')
  await mkdir(base, { recursive: true })
  const project = await mkdtemp(join(base, 'directory-'))
  t.after(() => rm(project, { recursive: true, force: true }))
  const child = join(project, 'code')
  const linked = join(project, 'link')
  await mkdir(child)
  await symlink(child, linked, 'junction')
  const local = rootDir => ({ roots: [{ host: { kind: 'local' }, rootDir }] })
  const remote = id => ({ roots: [{ host: { kind: 'exec-host', id }, rootDir: child }] })
  const scopes = {
    parent: local(project), first: local(child), alias: local(linked), old: { workspaceRoot: child },
    remote: remote('build'), second: remote('build'), other: remote('test'), ambiguous: { roots: [] },
  }
  const calls = []
  const request = routeFor(id => {
    calls.push(id)
    if (id === 'denied') throw new Error('no permission')
    return scopes[id]
  })
  const draft = 'codex:web-new-01234567-1234-4123-8123-0123456789ab:' + child
  const result = await request('first', ['first', 'parent', 'old', 'old', 'alias', 'remote', 'denied', 'ambiguous', draft])
  assert.deepEqual(await result.json(), { matches: ['old', 'alias'], unknown: ['denied', 'ambiguous', draft] })
  assert.deepEqual(calls, ['first', 'parent', 'old', 'alias', 'remote', 'denied', 'ambiguous'])
  assert.deepEqual(await (await request('remote', ['first', 'second', 'other'])).json(), { matches: ['second'], unknown: [] })
  assert.equal(await (await request(draft, ['first'])).json(), null)
  assert.equal((await request('first', [{}])).status, 400)
})

function store(value, listeners = new Set()) {
  return {
    getSnapshot: () => value, listeners,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of listeners) listener() },
  }
}

const target = { sessionId: 'codex:one', scopeId: 'codex:one', cwd: '/code', sourceId: 'codex' }

function setup(t, rows) {
  globalThis.__DSH_CODEX_WEB_MODE__ = { mode: 'aggregate' }
  t.after(() => { delete globalThis.__DSH_CODEX_WEB_MODE__ })
  const byId = Object.fromEntries(Object.entries({ [target.sessionId]: { running: false }, ...rows })
    .map(([id, fields]) => [id, { id, running: true, blank: false, cwd: '/code', ...fields }]))
  const list = store({ phase: 'ready', ids: Object.keys(byId), byId })
  const workspaces = store({ phase: 'ready', archivedSessionIds: [] })
  const statuses = store(new Map())
  const accessChanges = new Set()
  const permissions = new Map(list.getSnapshot().ids.map(id => [id, store(true, accessChanges)]))
  const bindings = new Map()
  const ctx = {
    sessions: {
      list, binding: id => bindings.get(id),
      acpSession: id => id.startsWith('test:') ? { source: { id: 'test', name: 'Fixture' } } : undefined,
    },
    workspaces: { list: workspaces }, uiSession: { sessionStatus: statuses },
    remoteAccess: { source: (_, id) => permissions.get(id) },
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const { promise, resolve } = Promise.withResolvers()
    requests.push({ url, body: JSON.parse(options.body), signal: options.signal, answer: result => resolve(Response.json(result)) })
    return promise
  })
  return { ctx, list, workspaces, statuses, permissions, bindings, requests }
}

test('跨工作区按完整 ID 和运行状态计算，排除自己、归档、子智能体、辅助会话及不可访问目标', async t => {
  const { ctx, statuses, permissions, workspaces, requests } = setup(t, {
    'test:one': { workspaceId: 'other', running: false },
    'codex:fork': { parentId: 'codex:one' }, 'codex:idle': {}, draft: { blank: true }, archived: {},
    side: { origin: 'side' }, child: { origin: 'subagent' }, private: {},
  })
  statuses.set(new Map([
    ['test:one', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['codex:idle', { running: false }],
  ]))
  permissions.get('private').set(false)
  workspaces.set({ phase: 'ready', archivedSessionIds: ['archived'] })
  let visible
  t.after(watchRunning(ctx, target, value => { visible = value }))
  await settle()
  assert.deepEqual(visible, { ids: ['codex:fork', 'test:one'], partial: false })
  statuses.set(new Map([['test:one', { running: false }], ['codex:idle', { running: false }]]))
  await settle()
  assert.deepEqual(visible.ids, ['codex:fork'])
  permissions.get('codex:fork').set(false)
  await settle()
  assert.deepEqual(visible.ids, [])
  workspaces.set({ phase: 'pending', archivedSessionIds: [] })
  await settle()
  assert.equal(visible, null)
  assert.equal(requests.length, 0)
})

test('现有绑定提供远程主机时本地核对，执行主机变化重新匹配，不打开其他会话', async t => {
  const { ctx, bindings, requests } = setup(t, { native: {}, 'test:one': {} })
  const host = store({ id: 'remote', cwd: '/code' })
  const dir = store('/code')
  bindings.set('native', { session: { projections: { faceOf: key => key === 'workingDirectory' ? dir : host } } })
  let visible
  const stop = watchRunning(ctx, { ...target, execHostId: 'remote' }, value => { visible = value })
  await settle()
  assert.deepEqual(visible.ids, ['native'])
  host.set({ id: 'other', cwd: '/code' })
  await settle()
  assert.deepEqual(visible, { ids: [], partial: false })
  assert.equal(requests.length, 0)
  stop()
  assert.equal(host.listeners.size, 0)
})

test('合并相同查询，仅传作用域 ID，忽略旧目录响应，关闭最后一个观察者后取消请求与订阅', async t => {
  const { ctx, list, requests, statuses } = setup(t, { 'test:alias': { cwd: '/alias' }, native: {}, 'codex:two': {} })
  const updates = []
  const first = watchRunning(ctx, target, value => updates.push(value))
  const second = watchRunning(ctx, target, () => {})
  await settle()
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].body, { sessionId: 'codex:one', candidates: ['native', 'acp:test:alias'] })
  assert.deepEqual(updates.at(-1), { ids: ['codex:two'], partial: true })
  const snapshot = list.getSnapshot()
  const change = fields => list.set({ ...snapshot, byId: { ...snapshot.byId, native: { ...snapshot.byId.native, ...fields } } })
  change({ title: 'renamed' })
  await settle()
  assert.equal(requests.length, 1)
  change({ cwd: '/other' })
  await settle()
  assert.equal(requests[0].signal.aborted, true)
  requests[1].answer({ matches: ['acp:test:alias'], unknown: [] })
  await settle()
  requests[0].answer({ matches: ['native'], unknown: ['acp:test:alias'] })
  await settle()
  assert.deepEqual(updates.at(-1), { ids: ['codex:two', 'test:alias'], partial: false })
  statuses.set(new Map([['native', { running: false }]]))
  await settle()
  first()
  assert.equal(requests[2].signal.aborted, false)
  second()
  assert.equal(requests[2].signal.aborted, true)
  assert.equal(list.listeners.size, 0)
  assert.equal(statuses.listeners.size, 0)
})

test('存在未核实的会话时不会报零，已核实的并发会话仍可查看', async t => {
  const { ctx, requests, statuses } = setup(t, { native: {}, 'test:alias': { cwd: '/alias' } })
  let visible
  t.after(watchRunning(ctx, target, value => { visible = value }))
  await settle()
  requests[0].answer({ matches: ['acp:test:alias'], unknown: ['native'] })
  await settle()
  assert.deepEqual(visible, { ids: ['test:alias'], partial: true })
  statuses.set(new Map([['test:alias', { running: false }]]))
  await settle()
  requests[1].answer({ matches: [], unknown: ['native'] })
  await settle()
  assert.equal(visible, null)
  statuses.set(new Map([['test:alias', { running: false }], ['native', { running: false }]]))
  await settle()
  assert.deepEqual(visible, { ids: [], partial: false })
})
