/** 复用侧栏分支、标题栏复制 ID 的来源适配和权限。点击时同步执行，保留浏览器剪贴板授权。 */
export function runSessionAction(ctx, sessionId, action) {
  const row = ctx.sessions.list.getSnapshot().byId[sessionId]
  if (!row || row.blank || row.removed) return
  const target = action === 'session.id/copy'
    ? { kind: 'sessionHeader', value: { sessionId } }
    : { kind: 'session', value: { sessionId, displayTitle: row.displayTitle || row.title || sessionId } }
  const menu = ctx.contextMenus.resolve(target)
  try {
    menu.select(action)
  } finally {
    menu.dispose()
  }
}
