import assert from 'node:assert/strict'
import test from 'node:test'
import { moveItem, resolveLayout } from '../src/fields.js'

const items = [
  { id: 'directory', defaultArea: 'left' },
  { id: 'newSession', defaultArea: 'left', defaultIconOnly: true },
  { id: 'agent', defaultArea: 'left' },
  { id: 'branch', defaultArea: 'left' },
  { id: 'running', defaultArea: 'right', conditional: true },
  { id: 'previous', defaultArea: 'more', defaultIconOnly: true },
  { id: 'project', defaultArea: 'more', defaultIconOnly: true },
]
const plugin = { id: 'terminal/open', label: 'Terminal', defaultArea: 'hidden', defaultIconOnly: true }
const ids = (rows, area) => rows.filter(row => row.area === area).map(row => row.id)

test('每端未调整时独立继承旧开关，重置后只采用出厂布局', () => {
  const legacy = { directory: false, newSession: true, agent: true, branch: false }
  const defaults = resolveLayout(undefined, undefined, items)
  const desktop = resolveLayout(undefined, legacy, items)
  assert.deepEqual(ids(desktop, 'left'), ['newSession', 'agent'])
  assert.deepEqual(ids(desktop, 'hidden'), ['directory', 'branch'])
  assert.deepEqual(ids(desktop, 'more'), ['previous', 'project'])
  assert.equal(desktop.find(row => row.id === 'running').auto, true)
  const saved = JSON.stringify(moveItem(desktop, 'previous', 'left', 'agent'))
  assert.deepEqual(ids(resolveLayout(saved, legacy, items), 'left'), ['newSession', 'previous', 'agent'])
  assert.deepEqual(ids(resolveLayout(undefined, { ...legacy, desktop: saved }, items), 'left'), ['newSession', 'agent'])
  assert.deepEqual(resolveLayout(JSON.stringify(defaults), legacy, items), defaults)
})

test('排序和跨区移动按落点保存，重复投放或目标消失时不写入', () => {
  const rows = resolveLayout(undefined, undefined, items)
  const moved = moveItem(rows, 'directory', 'left', 'branch')
  assert.deepEqual(ids(moved, 'left'), ['newSession', 'agent', 'directory', 'branch'])
  assert.deepEqual(ids(rows, 'left'), ['directory', 'newSession', 'agent', 'branch'])
  const pinned = moveItem(moved, 'previous', 'right')
  assert.deepEqual(ids(pinned, 'right'), ['running', 'previous'])
  assert.equal(pinned.find(row => row.id === 'previous').iconOnly, true)
  assert.equal(moveItem(pinned, 'previous', 'right'), pinned)
  assert.equal(moveItem(pinned, 'directory', 'left', 'branch'), pinned)
  assert.equal(moveItem(pinned, 'agent', 'right', 'absent'), pinned)
  assert.equal(moveItem(pinned, 'absent', 'left', 'agent'), pinned)
  assert.deepEqual(ids(moveItem(pinned, 'project', 'hidden'), 'hidden'), ['project'])
})

test('重新开启已隐藏的项目时回到之前的位置，保留图标和按需偏好', () => {
  const rows = moveItem(resolveLayout(undefined, undefined, items), 'running', 'left', 'agent')
  const running = rows.find(row => row.id === 'running')
  running.iconOnly = true
  running.auto = false
  const hidden = moveItem(rows, 'running', 'hidden', undefined, true)
  const restored = resolveLayout(JSON.stringify(hidden), undefined, items)
  const saved = restored.find(row => row.id === 'running')
  assert.equal(saved.restoreArea, 'left')
  assert.deepEqual(moveItem(restored, 'running', saved.restoreArea, undefined, true), rows)
})

test('外部项目默认隐藏，停用期间编辑布局不会丢失其位置或保存业务数据', () => {
  const base = resolveLayout(undefined, undefined, items)
  const withPlugin = resolveLayout(JSON.stringify(base), undefined, [...items, plugin])
  assert.deepEqual(ids(withPlugin, 'hidden'), ['terminal/open'])
  const pinned = moveItem(withPlugin, plugin.id, 'left', 'agent')
  const offline = resolveLayout(JSON.stringify(pinned), undefined, items)
  const edited = moveItem(offline, 'previous', 'right')
  const revived = resolveLayout(JSON.stringify(edited), undefined, [...items, plugin])
  assert.deepEqual(ids(revived, 'left'), ['directory', 'newSession', 'terminal/open', 'agent', 'branch'])
  assert.deepEqual(revived.find(row => row.id === plugin.id), { id: plugin.id, area: 'left', iconOnly: true, auto: false })
})
