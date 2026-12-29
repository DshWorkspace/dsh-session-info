import { useEffect, useRef, useState } from 'react'

/** 每次挂载绑定一个会话和目录。切换分支后的刷新只保留最后一次请求。 */
export function useGitBranch(scopeId, cwd, running) {
  const [branch, setBranch] = useState()
  const refresh = useRef()
  useEffect(() => {
    if (!scopeId) {
      setBranch(undefined)
      return
    }
    let controller
    async function read() {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      const query = new URLSearchParams({ sessionId: scopeId })
      try {
        const response = await fetch('api/session-info/branch?' + query, { signal })
        const result = response.ok ? await response.json() : null
        if (!signal.aborted) setBranch(result?.cwd === cwd ? result.branch : undefined)
      } catch {
        if (!signal.aborted) setBranch(undefined)
      }
    }
    refresh.current = read
    void read()
    window.addEventListener('focus', read)
    return () => {
      refresh.current = undefined
      controller?.abort()
      window.removeEventListener('focus', read)
    }
  }, [scopeId, cwd])

  const wasRunning = useRef(running)
  useEffect(() => {
    if (wasRunning.current && !running) void refresh.current?.()
    wasRunning.current = running
  }, [running])
  return scopeId ? branch : undefined
}
