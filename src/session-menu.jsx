import { Button, Menu, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { referenceCandidate, sessionAccess, sessionRows } from './navigation.js'
import { sessionIdentity } from './source.js'
export { default as menuCss } from './session-menu.css'

export const menuLabels = {
  zh: {
    projectSearch: '搜索项目会话', runningSearch: '搜索同目录运行会话', clearSearch: '清除搜索',
    noMatches: '没有匹配的会话', noRunning: '该目录没有其他运行中的会话', here: '当前会话',
    working: '运行中', ready: '空闲', approval: '等待审批', question: '等待回答', waiting: '等待处理',
    mention: '引用 {title}', mentionFailed: '无法引用该会话',
  },
  en: {
    projectSearch: 'Search project sessions', runningSearch: 'Search running sessions in this directory',
    clearSearch: 'Clear search', noMatches: 'No matching sessions', noRunning: 'No other sessions running here',
    here: 'Current session', working: 'Running', ready: 'Idle', approval: 'Awaiting approval',
    question: 'Awaiting answer', waiting: 'Waiting for input', mention: 'Reference {title}',
    mentionFailed: 'Could not reference this session',
  },
}

// 原生工作区和会话模型依赖 this，订阅和读取必须保留接收者。
function useStore(store) {
  const subscribe = useMemo(() => listener => store.subscribe(listener), [store])
  return useSyncExternalStore(subscribe, () => store.getSnapshot())
}

function statusLabel(row, status) {
  const pending = status?.pendingInteraction?.kind
  if (pending === 'approval' || pending === 'question') return pending
  if (pending) return 'waiting'
  return (status?.running ?? row.running) ? 'working' : 'ready'
}

/** 点击时才向宿主查一次，不能为每行发请求。离开菜单或撤下该候选立即中止。 */
function Reference({ ctx, sessionId, row, valid, close, t }) {
  const pending = useRef(null)
  const binding = ctx.sessions.binding(sessionId)
  const input = binding && ctx.conversation.input.for(binding.ctx)
  const allowed = ctx.remoteAccess.source('session', sessionId, 'sessionReferenceResolver/candidates')
  const permitted = useStore(allowed)
  useLayoutEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [binding, row.id, row.title, permitted])
  if (!permitted || !input?.canInsertReferences() || !ctx.get('remote.sessionReferenceResolver')) return null
  const capabilities = binding.session.getSnapshot().acpCapabilities
  if (capabilities && !capabilities.promptCapabilities?.embeddedContext) return null

  async function insert() {
    if (pending.current || !valid() || !allowed.getSnapshot() || !input.canInsertReferences()) return
    const controller = new AbortController()
    pending.current = controller
    const reference = await referenceCandidate(ctx, sessionId, row, controller.signal).catch(() => null)
    if (controller.signal.aborted || binding !== ctx.sessions.binding(sessionId)) return
    close()
    if (!reference || !valid() || !allowed.getSnapshot() || !input.canInsertReferences()) {
      input.notify('error', t('mentionFailed'))
      return
    }
    // 与 DSH 拖放引用一致，先还原编辑器选区，再交给输入框完成一次原生插入。
    input.focus()
    if (!input.addReferences([reference])) input.notify('error', t('mentionFailed'))
  }
  return <span className="session-info-mention">
    <Button size="sm" role="menuitem" aria-label={t('mention', { title: row.title })} onClick={insert}>@</Button>
  </span>
}

function SessionRow({ ctx, sessionId, row, status, path, current, mention, valid, navigation, close, t }) {
  const readable = sessionAccess(ctx, row.id)
  if (!useStore(readable)) return null
  const detail = [current && t('here'), row.source.name, t(statusLabel(row, status)), path].filter(Boolean).join(' · ')
  return <div className="session-info-row" data-session-row={row.id}>
    <MenuItemButton current={current} disabled={current} onSelect={() => {
      if (!current && valid()) navigation.open(row.id)
      close()
    }}>
      <span className="session-info-title" title={row.title}>{row.title}</span>
      <span className="session-info-detail" title={detail}>{detail}</span>
    </MenuItemButton>
    {mention && <Reference {...{ ctx, sessionId, row, valid, close, t }} />}
  </div>
}

/** 项目成员和已核对的同目录候选共用一份菜单。状态更新保留行顺序，搜索只过滤本地摘要。 */
export function SessionMenu({ ctx, sessionId, workspaceId, navigation, ids, anchor, close, t }) {
  const [query, setQuery] = useState('')
  const anchorRef = useMemo(() => ({ current: anchor }), [anchor])
  const order = useRef([])
  const sessions = ctx.sessions.list
  const workspaces = ctx.workspaces.list
  const status = ctx.uiSession.sessionStatus
  const list = useStore(sessions)
  const groups = useStore(workspaces)
  const statuses = useStore(status)
  const rows = useMemo(() => sessionRows(ctx, sessionId, workspaceId, ids, navigation.getSnapshot(), order.current),
    [ctx, sessionId, workspaceId, ids, navigation, list, groups, statuses])
  useLayoutEffect(() => { order.current = rows.map(row => row.id) }, [rows])
  const current = rows.find(row => row.id === sessionId)
  const sourceId = sessionIdentity(ctx, sessionId).id
  const names = new Set()
  const duplicates = new Set()
  for (const { title } of rows) {
    if (names.has(title)) duplicates.add(title)
    names.add(title)
  }
  const search = query.trim().toLocaleLowerCase()
  const matches = rows.filter(row => !search || row.title.toLocaleLowerCase().includes(search)
    || row.source.name.toLocaleLowerCase().includes(search))
  const emptyMessage = matches.length ? undefined : t(!search && ids ? 'noRunning' : 'noMatches')
  return <Menu open portal autoFocus side="top" anchor={null} anchorRef={anchorRef} onClose={close}
    listClassName="session-info-menu" maxVisibleRows={10}
    search={{ value: query, onChange: setQuery, label: t(ids ? 'runningSearch' : 'projectSearch'),
      clearLabel: t('clearSearch'), emptyMessage }}>
    {matches.map(row => {
      const valid = () => sessionRows(ctx, sessionId, workspaceId, ids, []).some(item => item.id === row.id)
      const path = (duplicates.has(row.title) || row.cwd !== current?.cwd) ? row.cwd : undefined
      return <SessionRow key={row.id} {...{ ctx, sessionId, row, path, navigation, valid, close, t }}
        current={row.id === sessionId} status={statuses.get(row.id)} mention={row.id !== sessionId && sourceId === row.source.id} />
    })}
  </Menu>
}
