import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

/** 只解析正式会话的文件范围。Codex 网页草稿允许在标识后附加自选路径，不能用于目录核对。 */
export async function sessionDirectory(ctx, id) {
  if (!id || /^(?:codex:)?web-new-/i.test(id)) return
  const scope = await ctx.typert.lookups.get('workspaceFileScope')?.resolve(id)
  // 旧版 DSH 只有本机 workspaceRoot，新版必须能唯一确定一组主机和目录。
  if (scope?.roots === undefined) {
    if (scope?.workspaceRoot && isAbsolute(scope.workspaceRoot)) return { cwd: scope.workspaceRoot }
    return
  }
  if (scope.roots.length !== 1) return
  const { host, rootDir: cwd } = scope.roots[0]
  if (host.kind === 'local' && cwd && isAbsolute(cwd)) return { cwd }
  if (host.kind === 'exec-host' && host.id && cwd) return { cwd, execHostId: host.id }
}

/** 本机目录可能有多种写法，仅按本次查询中的真实文件身份合并，绝不在本机解析远程路径。 */
function compareWith(current) {
  const identities = new Map()
  function identity(cwd) {
    if (!identities.has(cwd)) {
      identities.set(cwd, stat(cwd, { bigint: true }).then(info =>
        info.isDirectory() && info.ino !== 0n ? `${info.dev}:${info.ino}` : null, () => null))
    }
    return identities.get(cwd)
  }
  return async candidate => {
    if (!candidate) return null
    if (current.execHostId !== candidate.execHostId) return false
    if (current.cwd === candidate.cwd) return true
    if (current.execHostId) return false
    const [a, b] = await Promise.all([identity(current.cwd), identity(candidate.cwd)])
    return a && b ? a === b : null
  }
}

/** 与分支查询共用 DSH 所有者专用通道。只回传会话 ID，不泄露目录、主机或错误详情。 */
export function directoryRoute(ctx) {
  return {
    path: '/api/session-info/directory', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null, { status: 415 })
      const { sessionId, candidates } = await request.json().catch(() => null) ?? {}
      if (typeof sessionId !== 'string' || !Array.isArray(candidates)
        || !candidates.every(id => typeof id === 'string')) return new Response(null, { status: 400 })
      const lookup = id => sessionDirectory(ctx, id).catch(() => undefined)
      const current = await lookup(sessionId)
      if (!current) return Response.json(null)
      const compare = compareWith(current)
      const ids = [...new Set(candidates)].filter(id => id !== sessionId)
      const results = await Promise.all(ids.map(async id => compare(await lookup(id))))
      return Response.json({
        matches: ids.filter((_, i) => results[i] === true),
        unknown: ids.filter((_, i) => results[i] === null),
      })
    },
  }
}
