import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRegistry, observeItems } from '../src/registry.js'
import { fitItems } from '../src/overflow.js'

function setup() {
  const registry = createRegistry([], icon => icon)
  const register = (name, options) => registry.register({
    id: 'fixture/' + name, label: name, Icon: () => null, ...options,
  })
  return { registry, register }
}

test('卸载后旧注销函数不影响同 ID 的新注册，订阅者只接收真正的变化', () => {
  const { registry, register } = setup()
  const updates = []
  const stop = registry.subscribe(() => updates.push(registry.getSnapshot().length))
  const first = register('item')
  assert.throws(() => register('item'), /Duplicate/)
  first()
  const second = register('item')
  first()
  assert.equal(registry.getSnapshot()[0].defaultArea, 'hidden')
  stop()
  second()
  assert.deepEqual(updates, [1, 0, 1])
})

test('扩展可以建议加入手机菜单，不允许主动占据常驻区', () => {
  const { registry, register } = setup()
  register('A', { mobileArea: 'more' })
  register('B', { mobileArea: 'left' })
  register('C', {})
  assert.deepEqual(registry.getSnapshot().map(item => item.mobileArea), ['more', 'hidden', 'hidden'])
  assert.ok(registry.getSnapshot().every(item => item.defaultArea === 'hidden'))
})

test('独立观察、同目标防重入、执行前复核状态，卸载与切换会话撤销未完成操作', async () => {
  const { registry, register } = setup()
  const listeners = new Set()
  const calls = []
  let active = true
  let otherReads = 0
  const unregister = register('click', {
    observe: () => [{ subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } }],
    resolve: () => active ? { text: 'go' } : null,
    run: (target, signal) => new Promise(resolve => {
      calls.push([target.sessionId, signal])
      signal.addEventListener('abort', resolve, { once: true })
    }),
  })
  register('other', { resolve() { otherReads++; return { text: 'other' } } })
  const items = registry.getSnapshot()
  const view = observeItems(items, { sessionId: 'A' })
  const close = view.subscribe(() => {})
  assert.equal(view.getSnapshot().get(items[0]).text, 'go')
  active = false
  await view.execute(items[0])
  assert.equal(calls.length, 0)
  for (const listener of listeners) listener()
  assert.equal(view.getSnapshot().get(items[0]), null)
  assert.equal(otherReads, 1)
  active = true
  const action = view.execute(items[0])
  await view.execute(items[0])
  assert.equal(calls.length, 1)
  close()
  await action
  assert.equal(calls[0][1].aborted, true)
  assert.equal(listeners.size, 0)
  const next = observeItems(items, { sessionId: 'B' })
  const stop = next.subscribe(() => {})
  const again = next.execute(items[0])
  unregister()
  await again
  assert.equal(listeners.size, 0)
  assert.equal(calls[1][1].aborted, true)
  assert.deepEqual(calls.map(([id]) => id), ['A', 'B'])
  stop()
})

test('窄栏优先保留目录、新会话和活跃提醒，展开后还原两侧顺序', () => {
  const items = [
    { id: 'directory', area: 'left' }, { id: 'newSession', area: 'left', iconOnly: true },
    { id: 'agent', area: 'left' }, { id: 'plugin/action', area: 'right' },
    { id: 'running', area: 'right', active: true }, { id: 'previous', area: 'more' },
  ]
  const narrow = fitItems(items, 270)
  assert.deepEqual(narrow.left, items.slice(0, 2))
  assert.deepEqual(narrow.right, [items[4]])
  assert.deepEqual(narrow.more, [items[2], items[3], items[5]])
  const wide = fitItems(items, 800)
  assert.deepEqual(wide.left, items.slice(0, 3))
  assert.deepEqual(wide.right, items.slice(3, 5))
  assert.deepEqual(wide.more, [items[5]])
})

test('紧凑布局保留当前会话入口，空间被并发提醒占用时仍能从更多打开', () => {
  const items = [
    { id: 'directory', area: 'left' }, { id: 'newSession', area: 'left', iconOnly: true },
    { id: 'agent', area: 'left' }, { id: 'branch', area: 'left' },
    { id: 'currentSession', area: 'right', iconOnly: true },
  ]
  for (const width of [280, 310, 320]) {
    const fit = fitItems(items, width)
    assert.deepEqual(fit.left, items.slice(0, 3))
    assert.deepEqual(fit.right, [items[4]])
    assert.deepEqual(fit.more, [items[3]])
  }
  const running = { id: 'running', area: 'right', active: true }
  const fit = fitItems([...items, running], 260)
  assert.deepEqual(fit.right, [running])
  assert.ok(fit.more.includes(items[4]))
})
