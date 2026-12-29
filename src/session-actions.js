/** 完整菜单和分支快捷操作共用侧栏目标。聚合页保留来源前缀，交给原生菜单路由。 */
export function sessionMenuTarget(row) {
  if (!row || row.blank || row.removed) return
  return { kind: 'session', value: { sessionId: row.id, displayTitle: row.displayTitle || row.title || row.id } }
}

/** 输入框靠近视口底部，向上展开时从按钮上沿定位，保留再次点击收起的空间。 */
export function toggleSessionMenu(menus, target, opener, anchor) {
  if (menus.opener.getSnapshot() === opener) return menus.close()
  anchor.focus({ preventScroll: true })
  const { left, top, bottom } = anchor.getBoundingClientRect()
  const above = top > anchor.ownerDocument.documentElement.clientHeight - bottom
  menus.open(target, { x: left, y: above ? top : bottom }, { opener })
}

/** 复用侧栏分支、标题栏复制 ID 的来源适配和权限。点击时同步执行，保留浏览器剪贴板授权。 */
export function runSessionAction(ctx, sessionId, action) {
  const session = sessionMenuTarget(ctx.sessions.list.getSnapshot().byId[sessionId])
  if (!session) return
  const target = action === 'session.id/copy'
    ? { kind: 'sessionHeader', value: { sessionId } }
    : session
  const menu = ctx.contextMenus.resolve(target)
  try {
    menu.select(action)
  } finally {
    menu.dispose()
  }
}
