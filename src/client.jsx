import { conversationPhase } from '@deepseek-ai/dsh-client-ui-conversation'
import {
  Button, FishLogo, IconAgentPresetOutlineRegular, IconBranchOutlineRegular, IconFolderOpenRegular,
  IconNewChatOutlineRegular, IconWarningOutlineRegular, Toast, Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { pathPartsOf, resolveWorkingDirectory } from '@deepseek-ai/dsh-util-workspace-path'
import { useEffect, useRef, useState } from 'react'
import { fields } from './fields.js'
import { sessionSource } from './source.js'
import { labels, Settings } from './settings.jsx'
import css from './layout.css'

const name = 'dsh-session-info'
const dock = 'conversation.input.dock'

/** 每次挂载绑定一个会话和目录。切换分支后的刷新只保留最后一次请求。 */
function Branch({ scopeId, cwd, running }) {
  const [branch, setBranch] = useState()
  const refresh = useRef()
  useEffect(() => {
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
      controller?.abort()
      window.removeEventListener('focus', read)
    }
  }, [scopeId, cwd])

  const wasRunning = useRef(running)
  useEffect(() => {
    if (wasRunning.current && !running) void refresh.current()
    wasRunning.current = running
  }, [running])
  return branch ? <Detail field="branch" text={branch} icon={<IconBranchOutlineRegular size={16} />} /> : null
}

function Detail({ field, icon, text }) {
  return <Tooltip label={text} portal side="top" onlyWhenClipped openOnClick>
    <span data-info={field}>
      <span aria-hidden="true">{icon}</span>
      <span dir="auto">{text}</span>
    </span>
  </Tooltip>
}

/** 复制原始路径。标签只显示末级目录，不能拿它作为剪贴板内容。 */
function Directory({ cwd, t }) {
  const [notice, setNotice] = useState()
  async function copy() {
    const ok = await writeClipboard(cwd)
    setNotice({ ok })
  }
  return <>
    <Tooltip label={cwd} side="top" portal>
      <Button size="sm" data-info="directory" aria-label={t('copy') + ' ' + cwd}
        icon={<IconFolderOpenRegular size={16} />} onClick={copy}>
        <span dir="auto">{pathPartsOf(cwd).name}</span>
      </Button>
    </Tooltip>
    {notice && <Toast text={t(notice.ok ? 'copied' : 'copyFailed')} holdMs={1200}
      tone={notice.ok ? 'success' : undefined} icon={<IconWarningOutlineRegular size={16} />} onDone={() => setNotice()} />}
  </>
}

function NewSession({ workspace, source, t, useWorkspaceAccess }) {
  const allowed = useWorkspaceAccess(workspace.workspaceId, 'session/create')
  if (!allowed) return null
  const label = t('create', { workspace: workspace.title, agent: source.name })
  return <Tooltip label={label} side="top" portal>
    <Button size="sm" data-info="newSession" aria-label={label} onClick={() => source.start(workspace.workspaceId)}>
      <IconNewChatOutlineRegular size={16} />
    </Button>
  </Tooltip>
}

function SessionInfo({ sessionId, session, source, t, useConversation, useProjection, useDirectory, useAgent,
  useBranch, useNewSession, useWorkspaces, useWorkspaceAccess }) {
  const phase = useConversation(view => conversationPhase(session, view))
  const host = useProjection('workingDirectoryHost')
  const projected = useProjection('workingDirectory')
  const cwd = host?.cwd ?? resolveWorkingDirectory(projected, session.cwd)
  const directory = useDirectory(value => value) && cwd
  const create = useNewSession(value => value) && source.start
  // 工作目录可能是临时检出，分栏也可能指向不同项目。只认当前输入框的会话归属。
  const workspace = useWorkspaces(state => create && state.items.find(item => item.sessionIds.includes(sessionId)))
  const agent = useAgent(value => value) && source.name
  const branch = useBranch(value => value) && !host && cwd && source.scopeId
  if (phase === 'blank' || session.removed || !(directory || workspace || agent || branch)) return null
  const Icon = source.Icon ?? (agent === 'DeepSeek' ? FishLogo : IconAgentPresetOutlineRegular)
  return <div data-session-info="" key={JSON.stringify([source.scopeId, cwd])}>
    {directory && <Directory cwd={cwd} t={t} />}
    {workspace && <NewSession {...{ workspace, source, t, useWorkspaceAccess }} />}
    {agent && <Detail field="agent" text={agent} icon={<Icon size={16} {...source.iconProps} />} />}
    {branch && <Branch scopeId={source.scopeId} cwd={cwd} running={session.running} />}
  </div>
}

export const inject = ['slots', 'sessions', 'locale', 'uiWorkspace']

/** 与 DSH 队列、目标和待办共用输入框上方的列表插槽，不替换输入框。 */
export function apply(ctx, config) {
  ctx.effect(() => ctx.locale.register(name, labels))
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  })
  const hooks = Object.fromEntries(fields.map(key => [key, {
    getSnapshot: () => config[key].get() ?? true,
    subscribe: listener => config[key].subscribe(listener),
  }]))
  ctx.slots.inject(dock, () => ctx.slots.register({
    name: dock, id: name, order: 40, locale: name,
    inject: sessionId => ({ source: sessionSource(ctx, sessionId), hooks }),
  }, SessionInfo))
  ctx.inject(['configForms'], scope => {
    const form = scope.configForms.get(name)
    const slot = 'plugins.bundle.config'
    scope.slots.inject(slot, () => scope.slots.register({
      name: slot, key: name, locale: name,
      inject: () => ({ hooks: { preferences: form }, change: (key, value) => form.set(key, value) }),
    }, Settings))
  })
}
