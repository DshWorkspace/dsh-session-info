import { resolveWorkingDirectory } from '@deepseek-ai/dsh-util-workspace-path'
import { isListed, sessionAccess } from './navigation.js'
import { sessionIdentity } from './source.js'

/** 已有绑定能区分本地和远程。原生列表缺少 workingDirectoryHost，不能从空值推断本机。 */
function collect(ctx, target, read) {
  const sessions = read(ctx.sessions.list)
  const workspaces = read(ctx.workspaces.list)
  const statuses = read(ctx.uiSession.sessionStatus)
  if (sessions.phase !== 'ready' || workspaces.phase !== 'ready' || !read(sessionAccess(ctx, target.sessionId))) return
  const archived = new Set(workspaces.archivedSessionIds)
  const known = []
  const verify = []
  for (const id of sessions.ids) {
    const row = sessions.byId[id]
    if (id === target.sessionId || !(statuses.get(id)?.running ?? row.running)
      || !isListed(row, archived) || !read(sessionAccess(ctx, id))) continue
    const source = sessionIdentity(ctx, id)
    const projections = source.id === 'dsh' && ctx.sessions.binding(id)?.session.projections
    const host = source.id !== 'dsh' ? null : projections && read(projections.faceOf('workingDirectoryHost'))
    const projected = projections ? read(projections.faceOf('workingDirectory')) : row.projectionValues?.workingDirectory
    const cwd = host?.cwd ?? resolveWorkingDirectory(projected, row.nativeCwd ?? row.cwd)
    if (host !== undefined) {
      if (host?.id !== (target.execHostId ?? undefined)) continue
      if (cwd === target.cwd) {
        known.push(id)
        continue
      }
      if (host) continue
    }
    // 本机目录写法不同可能是符号链接。cwd 仅参与本地去重，网络只传会话标识。
    verify.push({ id, scopeId: source.scopeId, cwd })
  }
  verify.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return { known, verify }
}

async function checkDirectories(target, verify, signal) {
  const response = await fetch('api/session-info/directory', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ sessionId: target.scopeId, candidates: verify.map(item => item.scopeId) }),
  })
  return response.ok ? response.json() : null
}

/** 订阅列表及正在运行的候选所需权限、目录投影。不打开会话，忽略排序和消息更新。 */
function observe(ctx, target, publish) {
  const subscriptions = new Map()
  let stopped = false
  let scheduled = false
  let query, controller, confirmed
  function schedule() {
    if (scheduled || stopped) return
    scheduled = true
    queueMicrotask(refresh)
  }
  function refresh() {
    if (stopped) return
    scheduled = false
    const sources = new Set()
    const rows = collect(ctx, target, source => {
      sources.add(source)
      return source.getSnapshot()
    })
    for (const [source, stop] of subscriptions) {
      if (sources.has(source)) continue
      stop()
      subscriptions.delete(source)
    }
    for (const source of sources) {
      // DSH 的不同权限源共享同一个监听集合，释放某个候选时不能连带移除其他订阅。
      if (!subscriptions.has(source)) subscriptions.set(source, source.subscribe(() => schedule()))
    }
    const key = rows?.verify.length ? JSON.stringify(rows.verify) : undefined
    if (key !== query) {
      controller?.abort()
      query = key
      confirmed = null
      if (key) {
        controller = new AbortController()
        const { signal } = controller
        void checkDirectories(target, rows.verify, signal).catch(() => null).then(result => {
          if (signal.aborted) return
          confirmed = result
          schedule()
        })
      }
    }
    if (!rows) return publish(null)
    const partial = rows.verify.length > 0 && (!confirmed || confirmed.unknown.length > 0)
    const matches = new Set(confirmed?.matches)
    const ids = new Set(rows.known)
    for (const { id, scopeId } of rows.verify) if (matches.has(scopeId)) ids.add(id)
    publish(partial && !ids.size ? null : { ids: [...ids].sort(), partial })
  }
  schedule()
  return () => {
    stopped = true
    controller?.abort()
    for (const stop of subscriptions.values()) stop()
  }
}

// 分栏、信息栏和菜单可同时观察同一会话，最后一处关闭时释放订阅与请求。
const views = new WeakMap()

export function watchRunning(ctx, target, publish) {
  if (!target.cwd || !target.scopeId) {
    publish(null)
    return () => {}
  }
  const list = ctx.sessions.list
  if (!views.has(list)) views.set(list, new Map())
  const active = views.get(list)
  const key = JSON.stringify([target.sessionId, target.scopeId, target.execHostId, target.cwd])
  if (!active.has(key)) {
    const view = { listeners: new Set(), value: null }
    view.stop = observe(ctx, target, next => {
      const current = view.value
      if (current === next || current && next && current.partial === next.partial
        && current.ids.length === next.ids.length && current.ids.every((id, i) => id === next.ids[i])) return
      view.value = next
      for (const listener of view.listeners) listener(next)
    })
    active.set(key, view)
  }
  const view = active.get(key)
  view.listeners.add(publish)
  publish(view.value)
  return () => {
    if (view.listeners.delete(publish) && !view.listeners.size) {
      active.delete(key)
      view.stop()
    }
  }
}
