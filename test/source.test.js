import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sessionSource } from '../src/source.js'

function page(t, mode, standalone = false) {
  globalThis.__DSH_CODEX_WEB_MODE__ = { mode, standalone, defaultMode: 'codex' }
  t.after(() => { delete globalThis.__DSH_CODEX_WEB_MODE__ })
}

const sidebar = { component: () => 'brand', inject: () => ({ state: 'current' }) }
const icons = ['dsh', 'codex', 'fixture'].map(id => ({
  options: { key: 'harness.session.source.' + id }, component: () => id,
}))
const slots = { entriesOfSlot: key => ({
  'sidebar.brand.mark': [sidebar],
  'contextMenu.icon': icons,
})[key] ?? [] }
const sessions = {
  acpSession(id) {
    if (id.startsWith('fixture:')) return { source: { id: 'fixture', name: 'Local Agent' } }
  },
}

test('原生页面不依赖 Codex 插件，也不把相似 ID 误识别为外部来源', () => {
  const source = sessionSource({ slots, sessions: {} }, 'codex:native')
  assert.equal(source.name, 'DeepSeek')
  assert.equal(source.scopeId, 'codex:native')
  assert.equal(source.Icon, sidebar.component)
  assert.deepEqual(source.iconProps, { state: 'current' })
})

test('聚合页中同名原生 ID 分别使用各自的图标和文件范围，保留 ACP 原生 ID 中的冒号', t => {
  page(t, 'aggregate')
  const ctx = { slots, sessions }
  const cases = [
    ['one', 'DeepSeek', 'one', 'dsh'],
    ['codex:one', 'Codex', 'codex:one', 'codex'],
    ['fixture:codex:one', 'Local Agent', 'acp:fixture:codex:one', 'fixture'],
  ]
  for (const [id, name, scope, icon] of cases) {
    const source = sessionSource(ctx, id)
    assert.equal(source.name, name)
    assert.equal(source.scopeId, scope)
    assert.equal(source.Icon(), icon)
  }
})

test('独立 Codex 页补来源前缀，缺少图标仍可显示名称', t => {
  page(t, 'codex')
  const source = sessionSource({ slots: { entriesOfSlot: () => [] }, sessions: {} }, 'one')
  assert.equal(source.name, 'Codex')
  assert.equal(source.scopeId, 'codex:one')
  assert.equal(source.Icon, undefined)
})

test('极简版独立与聚合 Codex 使用原生 ID，ACP 保留自己的来源', t => {
  for (const mode of ['codex', 'aggregate']) {
    page(t, mode, true)
    const source = sessionSource({ slots, sessions }, 'one')
    assert.equal(source.name, 'Codex')
    assert.equal(source.scopeId, 'one')
  }
  const agent = sessionSource({ slots, sessions }, 'fixture:one')
  assert.equal(agent.name, 'Local Agent')
  assert.equal(agent.scopeId, 'acp:fixture:one')
})

test('独立 ACP 页使用实际 Agent 名称和页面标识', t => {
  page(t, 'acp:fixture')
  const source = sessionSource({ slots, sessions }, 'fixture:one')
  assert.equal(source.name, 'Local Agent')
  assert.equal(source.scopeId, 'acp:fixture:one')
  assert.equal(source.Icon, sidebar.component)
})

test('极简聚合页从无前缀的 Codex 会话新建时明确传递来源和项目，停用的 ACP 只能查看', t => {
  page(t, 'aggregate', true)
  const calls = []
  const picker = { choices: [{ id: 'codex' }], start: (...args) => calls.push(args) }
  const action = { options: { id: 'harness-session-source' }, inject: () => ({ picker }) }
  const uiWorkspace = { startSession: () => assert.fail('不能退回默认来源') }
  const ctx = { sessions, uiWorkspace, slots: {
    entriesOfSlot: key => key === 'sidebar.session.action' ? [action] : slots.entriesOfSlot(key),
  } }
  sessionSource(ctx, 'one').start('project:A')
  assert.deepEqual(calls, [[uiWorkspace, 'codex', 'project:A']])
  const disabled = sessionSource(ctx, 'fixture:one')
  assert.equal(disabled.name, 'Local Agent')
  assert.equal(disabled.start, undefined)
})
