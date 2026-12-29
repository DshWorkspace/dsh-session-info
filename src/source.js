/** 聚合入口沿用侧栏的来源路由，必须在宿主挑选可复用草稿前指定 Agent。 */
function starter(ctx, id, aggregate) {
  if (!aggregate) return workspaceId => ctx.uiWorkspace.startSession(workspaceId)
  const picker = ctx.slots.entriesOfSlot('sidebar.session.action')
    .find(entry => entry.options.id === 'harness-session-source')?.inject?.()?.picker
  // 已停用的来源可能仍有运行中的会话，此时不能退回默认 Agent。
  if (!picker?.choices.some(source => source.id === id)) return
  return workspaceId => picker.start(ctx.uiWorkspace, id, workspaceId)
}

/** 只按当前会话的绑定和页面入口确定来源。聚合页面的默认 Agent 只影响草稿。 */
export function sessionIdentity(ctx, sessionId) {
  const { mode, standalone } = globalThis.__DSH_CODEX_WEB_MODE__ ?? {}
  const acp = ctx.sessions.acpSession?.(sessionId)?.source
  const aggregate = mode === 'aggregate'
  const codex = standalone || mode === 'codex' || (aggregate && sessionId.startsWith('codex:'))
  const id = acp?.id ?? (codex ? 'codex' : 'dsh')
  const name = acp?.name ?? (codex ? 'Codex' : 'DeepSeek')

  // ACP 的展示 ID 已含 Agent ID。仅普通版的独立 Codex 页需要补上 Host 的来源前缀。
  const scopeId = acp ? 'acp:' + sessionId
    : mode === 'codex' && !standalone ? 'codex:' + sessionId : sessionId

  return { id, name, scopeId }
}

/** 只有实际打开的会话需要挂接来源图标和新建操作。 */
export function sessionSource(ctx, sessionId) {
  const { id, name, scopeId } = sessionIdentity(ctx, sessionId)
  const aggregate = globalThis.__DSH_CODEX_WEB_MODE__?.mode === 'aggregate'
  // 聚合页的侧栏标志代表整个页面，各会话的图标由来源菜单分别注册。
  const mark = aggregate
    ? ctx.slots.entriesOfSlot('contextMenu.icon').find(entry => entry.options.key === 'harness.session.source.' + id)
    : ctx.slots.entriesOfSlot('sidebar.brand.mark')[0]
  return { id, name, scopeId, Icon: mark?.component, iconProps: mark?.inject?.(), start: starter(ctx, id, aggregate) }
}
