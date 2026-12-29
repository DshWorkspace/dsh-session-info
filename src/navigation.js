import { resolveWorkingDirectory } from '@deepseek-ai/dsh-util-workspace-path'
import { sessionIdentity } from './source.js'

/** 沿用宿主顶层会话口径。普通分叉也有 parentId，不能靠父级筛掉。 */
export function isListed(row, archivedIds) {
  return Boolean(row && !row.blank && !row.removed && !row.archived && !archivedIds.has(row.id)
    && row.origin !== 'subagent' && row.origin !== 'side')
}

export function sessionAccess(ctx, id) {
  return ctx.remoteAccess.source('session', id, 'session/follow')
}

/** 主视图交接时旧、新引用短暂共存，等本轮导航完成后再取最终的 mainView。
 * 只记录已打开的会话；不为访问记录主动 retain，也不把目录更新时间当作访问时间。
 */
export function createNavigation(ctx) {
  const { sessions, workspaces, layout } = ctx
  const listeners = new Set()
  // 菜单按最近访问去重，历史必须保留 A → B → A 中两次不同的 A。
  let recent = []
  const history = { back: [], forward: [] }
  let currentId
  let moving
  const archived = () => new Set(workspaces.list.getSnapshot().archivedSessionIds)
  const readable = (row, excluded) => isListed(row, excluded) && sessionAccess(ctx, row.id).getSnapshot()

  function visit(id) {
    if (moving?.id === id) {
      const from = history[moving.direction]
      const to = moving.direction === 'back' ? history.forward : history.back
      // 跳过期间被删除或失去权限的记录，以及因删除中间项而相邻的相同会话。
      from.splice(from.lastIndexOf(id))
      if (currentId) to.push(currentId)
    } else {
      if (currentId) history.back.push(currentId)
      history.forward.length = 0
    }
    currentId = id
    moving = undefined
  }

  function observe() {
    let disposed = false
    let pending = false
    let waiting
    let stopWaiting
    const permissions = new Map()
    function schedule() {
      if (pending || disposed) return
      pending = true
      queueMicrotask(() => {
        pending = false
        if (!disposed) sync()
      })
    }
    function sync() {
      const list = sessions.list.getSnapshot()
      const ready = list.phase === 'ready' && workspaces.list.getSnapshot().phase === 'ready'
      const excluded = archived()
      const current = layout.panelInfo.getSnapshot().activePanelId === null
        ? list.ids.find(id => list.byId[id]?.retainedBy.mainView > 0) : undefined
      const viewed = current && isListed(list.byId[current], excluded) ? sessions.binding(current)?.session : undefined
      const opened = viewed?.getSnapshot().openState === 'open'
      // 重试时绑定可能先报告上一次的错误。只要仍选中目标，就等打开成功再提交方向。
      if (moving && current && current !== moving.id) moving = undefined
      // 导航先发布选中项，正文的打开结果随后才到。已完成的会话不必跟踪每次流式更新。
      const loading = opened ? undefined : viewed
      if (waiting !== loading) {
        stopWaiting?.()
        waiting = loading
        stopWaiting = waiting?.subscribe(schedule)
      }
      const ids = ready && new Set(list.ids)
      const next = ready ? recent.filter(id => ids.has(id) && readable(list.byId[id], excluded)) : recent.slice()
      if (next.length !== recent.length) {
        const kept = new Set(next)
        history.back = history.back.filter(id => kept.has(id))
        history.forward = history.forward.filter(id => kept.has(id))
        if (!kept.has(currentId)) currentId = undefined
        if (moving && !kept.has(moving.id)) moving = undefined
      }
      if (opened && currentId !== current && readable(list.byId[current], excluded)) {
        visit(current)
        const index = next.indexOf(current)
        if (index >= 0) next.splice(index, 1)
        next.unshift(current)
      }

      const watched = new Set(next)
      if (viewed) watched.add(current)
      for (const [id, stop] of permissions) {
        if (!watched.has(id)) {
          stop()
          permissions.delete(id)
        }
      }
      for (const id of watched) {
        if (!permissions.has(id)) permissions.set(id, sessionAccess(ctx, id).subscribe(() => schedule()))
      }
      if (recent.length === next.length && recent.every((id, i) => next[i] === id)) return
      recent = next
      for (const listener of listeners) listener()
    }
    const stops = [sessions.list, workspaces.list, layout.panelInfo].map(store => store.subscribe(schedule))
    schedule()
    return () => {
      disposed = true
      for (const stop of stops) stop()
      stopWaiting?.()
      for (const stop of permissions.values()) stop()
    }
  }

  let stop
  function release() {
    stop?.()
    stop = undefined
  }
  ctx.effect(() => () => {
    listeners.clear()
    release()
  })

  function destination(sessionId, direction) {
    if (currentId !== sessionId || layout.panelInfo.getSnapshot().activePanelId !== null) return
    const list = sessions.list.getSnapshot()
    const current = list.byId[sessionId]
    const excluded = archived()
    if (!current?.retainedBy.mainView || !readable(current, excluded)
      || sessions.binding(sessionId)?.session.getSnapshot().openState !== 'open') return
    const id = history[direction].findLast(id =>
      id !== sessionId && readable(list.byId[id], excluded) && list.ids.includes(id))
    if (!id) return
    const workspace = workspaces.list.getSnapshot().items.find(item => item.sessionIds.includes(id))
    return { ...list.byId[id], workspaceTitle: workspace?.title, sourceName: sessionIdentity(ctx, id).name }
  }

  function open(id, direction) {
    const list = sessions.list.getSnapshot()
    if (!list.ids.includes(id) || !readable(list.byId[id], archived())) return false
    moving = direction ? { direction, id } : undefined
    try {
      ctx.uiWorkspace.openSession(id)
      return true
    } catch (error) {
      moving = undefined
      throw error
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      stop ??= observe()
      return () => {
        // 输入框交接会先卸载原栏再挂载新栏。无人接手才停订阅，保留本页已有的顺序。
        if (listeners.delete(listener) && !listeners.size) queueMicrotask(() => {
          if (!listeners.size) release()
        })
      }
    },
    getSnapshot: () => recent,
    destination, open,
    move(sessionId, direction, id) {
      // 菜单展开后目标可能已失效，不能悄悄改跳到新的相邻项。
      if (!id || destination(sessionId, direction)?.id !== id) return false
      return open(id, direction)
    },
  }
}

/** 菜单打开期间保留现有行的相对位置，新增的候选排在后面。 */
export function sessionRows(ctx, sessionId, workspaceId, ids, recent, prior = []) {
  const list = ctx.sessions.list.getSnapshot()
  const workspaces = ctx.workspaces.list.getSnapshot()
  const workspace = workspaces.items.find(item => item.workspaceId === workspaceId)
  const members = ids ?? (workspace?.sessionIds.includes(sessionId) ? workspace.sessionIds : [])
  const excluded = new Set(workspaces.archivedSessionIds)
  const known = new Set(list.ids)
  const statuses = ids && ctx.uiSession.sessionStatus.getSnapshot()
  const rank = new Map([...new Set([sessionId, ...prior, ...recent])].map((id, i) => [id, i]))
  const rows = []
  const currentHost = ids && ctx.sessions.binding(sessionId)?.session.projections?.faceOf('workingDirectoryHost').getSnapshot()
  for (const id of new Set(members)) {
    const row = list.byId[id]
    if (!known.has(id) || !isListed(row, excluded) || !sessionAccess(ctx, id).getSnapshot()) continue
    if (ids && (id === sessionId || !(statuses.get(id)?.running ?? row.running))) continue
    const source = sessionIdentity(ctx, id)
    const projections = source.id === 'dsh' && ctx.sessions.binding(id)?.session.projections
    const host = projections && projections.faceOf('workingDirectoryHost').getSnapshot()
    const cwd = host?.cwd ?? currentHost?.cwd ?? resolveWorkingDirectory(row.projectionValues?.workingDirectory, row.nativeCwd ?? row.cwd)
    rows.push({ id, title: row.displayTitle || row.title || id, source, cwd, updatedAt: row.updatedAt, running: row.running })
  }
  return rows.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
    || b.updatedAt - a.updatedAt)
}

/** 聚合 Codex 的候选返回原生线程 ID，DSH 与 ACP 返回展示 ID。引用正文只取解析器回执。 */
export async function referenceCandidate(ctx, sessionId, row, signal) {
  const resolver = ctx.get('remote.sessionReferenceResolver')
  if (!resolver || row.id === sessionId || sessionIdentity(ctx, sessionId).id !== row.source.id) return
  const query = row.source.id === 'dsh' ? row.id : row.title
  const result = await resolver.candidates(sessionId, query, signal)
  if (signal.aborted || !result.ok) return
  const id = row.source.id === 'codex' ? row.source.scopeId.replace(/^codex:/, '') : row.id
  const match = result.value.find(item => item.sessionId === id)
  if (!match?.mention) return
  return { source: 'reference', ref: match.mention, appearance: 'session',
    label: match.displayTitle ?? match.label, clipboardText: match.mention }
}
