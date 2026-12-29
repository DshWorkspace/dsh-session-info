import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

/** 只查询当前检出的 HEAD。完整引用保留分支中的斜线，同名标签也不会改变显示。 */
async function currentBranch(cwd, signal) {
  // 由工作目录定位仓库，避免 Host 继承的 Git 环境把所有会话指向同一个检出。
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_COMMON_DIR
  const git = args => exec('git', args, { cwd, signal, env, windowsHide: true, timeout: 4000 })
  try {
    const { stdout } = await git(['symbolic-ref', '--quiet', 'HEAD'])
    return stdout.trim().replace(/^refs\/heads\//, '')
  } catch (error) {
    // 仅在 HEAD 已分离时读取短提交号。非仓库和无权访问的目录无需重试。
    if (error.code !== 1) throw error
    const { stdout } = await git(['rev-parse', '--verify', '--short', 'HEAD'])
    return stdout.trim()
  }
}

async function branchInfo(ctx, request) {
  const id = new URL(request.url).searchParams.get('sessionId')
  // Codex 网页草稿允许在标识后附带浏览器选择的路径，只为正式会话查询。
  if (!id || /^(?:codex:)?web-new-/i.test(id)) return null
  const scope = await ctx.typert.lookups.get('workspaceFileScope')?.resolve(id)
  // 旧版 DSH 提供 workspaceRoot。新版必须能唯一确认执行目录属于本机。
  const roots = scope?.roots
  const cwd = roots === undefined ? scope?.workspaceRoot
    : roots.length === 1 && roots[0].host.kind === 'local' && roots[0].rootDir
  if (!cwd || !isAbsolute(cwd)) return null
  const branch = await currentBranch(cwd, request.signal)
  return branch ? { cwd, branch } : null
}

/** 注册到 connection.fetch 的精确路由由 DSH 限定为 Host 所有者访问。 */
export function branchRoute(ctx) {
  return {
    path: '/api/session-info/branch', methods: ['GET'], requestBody: 'buffered',
    async fetch(request) {
      const info = await branchInfo(ctx, request).catch(() => null)
      return Response.json(info, { headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
