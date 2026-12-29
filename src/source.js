/** 只按当前会话的绑定和页面入口确定来源。聚合页面的默认 Agent 只影响草稿。 */
export function sessionSource(ctx, sessionId) {
  const { mode, standalone } = globalThis.__DSH_CODEX_WEB_MODE__ ?? {}
  const acp = ctx.sessions.acpSession?.(sessionId)?.source
  const aggregate = mode === 'aggregate'
  const codex = standalone || mode === 'codex' || (aggregate && sessionId.startsWith('codex:'))
  const id = acp?.id ?? (codex ? 'codex' : 'dsh')
  const name = acp?.name ?? (codex ? 'Codex' : 'DeepSeek')

  // ACP 的展示 ID 已含 Agent ID。仅普通版的独立 Codex 页需要补上 Host 的来源前缀。
  const scopeId = acp ? 'acp:' + sessionId
    : mode === 'codex' && !standalone ? 'codex:' + sessionId : sessionId

  // 聚合页的侧栏标志代表整个页面，各会话的图标由来源菜单分别注册。
  const mark = aggregate
    ? ctx.slots.entriesOfSlot('contextMenu.icon').find(entry => entry.options.key === 'harness.session.source.' + id)
    : ctx.slots.entriesOfSlot('sidebar.brand.mark')[0]
  return { name, scopeId, Icon: mark?.component, iconProps: mark?.inject?.() }
}
