import {
  Button, IconEllipsisOutlineRegular, IconSettingsOutlineRegular, IconWarningOutlineRegular,
  Menu, Modal, Toast, Tooltip, writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import { Component, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { resolveLayout } from './fields.js'
import { fitItems } from './overflow.js'
import { observeItems } from './registry.js'
import { watchRunning } from './running.js'
import { SessionMenu } from './session-menu.jsx'
import { Settings } from './settings.jsx'
import { useGitBranch } from './use-git-branch.js'
import { runSessionAction, sessionMenuTarget, toggleSessionMenu } from './session-actions.js'

export const barLabels = {
  zh: {
    more: '更多会话操作', customize: '自定义信息栏', close: '关闭', actionFailed: '操作未完成',
    otherRunning: '同目录 {count}', partialRunning: '已确认 {count} 个同目录会话正在运行',
    runningHint: '同目录还有 {count} 个会话正在运行', backTo: '后退到「{name}」', forwardTo: '前进到「{name}」', openProject: '查看「{name}」的会话',
  },
  en: {
    more: 'More session actions', customize: 'Customize session bar', close: 'Close', actionFailed: 'Action failed',
    otherRunning: 'Running here: {count}', partialRunning: '{count} confirmed running in this directory',
    runningHint: 'Other sessions running in this directory: {count}', backTo: 'Back to {name}', forwardTo: 'Forward to {name}', openProject: 'Sessions in {name}',
  },
}

// 扩展图标由提供方渲染，异常不能卸载整个输入框或设置页。
class IconBoundary extends Component {
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state?.failed ? <IconWarningOutlineRegular size={16} /> : this.props.children
  }
}

export function protectIcon(Icon) {
  return function PluginIcon(props) {
    return <IconBoundary><Icon {...props} /></IconBoundary>
  }
}

function Control({ item, firstRight }) {
  const { id, icon, iconOnly, text, label, tooltip, disabledReason, run, accessible } = item
  const content = <><span aria-hidden="true">{icon}</span>{!iconOnly && <span dir="auto">{text}</span>}</>
  const props = { 'data-info': id, 'data-right-start': firstRight || undefined, 'data-icon-only': iconOnly || undefined,
    ...item.trigger }
  const hint = disabledReason || tooltip || text
  return <Tooltip label={hint} portal side="top" onlyWhenClipped={!iconOnly && !tooltip && !run} openOnClick={!run}>
    {run || disabledReason
      ? <Button {...props} size="sm" aria-label={accessible || tooltip || label}
          disabled={!!disabledReason} onClick={event => run?.(event.currentTarget)}>{content}</Button>
      : <span tabIndex={iconOnly ? 0 : undefined} {...props} aria-label={iconOnly ? hint : undefined}>{content}</span>}
  </Tooltip>
}

/** 独立测量各个输入框的内容盒。主对话和分栏可以同时显示同一会话。 */
function useBarSize() {
  const ref = useRef(null)
  const [width, setWidth] = useState(Infinity)
  const [embedded, setEmbedded] = useState(false)
  useLayoutEffect(() => {
    setEmbedded(!!ref.current.closest('[data-conversation-variant="embedded"]'))
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, width, embedded]
}

const idle = () => () => {}

function menuEntry(item) {
  const { id, text, label, icon, run, tooltip, disabledReason } = item
  const detail = disabledReason || tooltip || text
  const title = item.menuLabel || (detail && detail !== label ? label + ' · ' + detail : label)
  return { id, label: <span className="session-info-action" title={title}>{title}</span>, icon, disabled: !run || !!disabledReason }
}

function useVisibleItems(items, preferences, mobile) {
  return useMemo(() => {
    const layout = resolveLayout(mobile ? preferences.mobile : preferences.desktop, preferences, items, mobile)
    const definitions = new Map(items.map(item => [item.id, item]))
    return layout.flatMap(row => {
      const item = definitions.get(row.id)
      return !item || row.area === 'hidden' ? [] : [{ ...row, item }]
    })
  }, [preferences, mobile, items])
}

/** 每个 Bar 绑定一个会话、工作区和执行目录。绑定变化时由上层卸载，菜单和异步结果不跨会话。 */
export function Bar({ ctx, sessionId, source, AgentIcon, workspace, create, t, cwd, execHostId,
  running, items, mobile, preferences, form, navigation, useSessionAccess, useSessions, useContextMenu, useContextMenuOpener }) {
  const [ref, width, embedded] = useBarSize()
  const more = useRef(null)
  const [popup, setPopup] = useState(null)
  const [notice, setNotice] = useState(null)
  const [others, setOthers] = useState(null)
  const workspaceId = workspace?.workspaceId
  const visible = useVisibleItems(items, preferences, mobile)
  const shown = id => visible.some(row => row.id === id)
  const { getTriggerProps } = useContextMenu()
  const menus = ctx.contextMenus
  const sessionOpener = useId()
  const workspaceOpener = useId()
  const expanded = useContextMenuOpener(id => id === sessionOpener)
  const current = sessionMenuTarget(useSessions(state => shown('currentSession') ? state.byId[sessionId] : undefined))
  const currentLabel = current && [t('currentSession'), current.value.displayTitle].join(' · ')
  // 主对话和分栏可能同时显示同一会话，卸载时只收起本栏打开的菜单。
  useLayoutEffect(() => () => {
    const opener = menus.opener.getSnapshot()
    if (opener === sessionOpener || opener === workspaceOpener) menus.close()
  }, [menus, sessionOpener, workspaceOpener])
  const canFork = useSessionAccess(sessionId, shown('forkSession') ? 'session/fork' : undefined)
  const target = useMemo(() => Object.freeze({ sessionId, sourceId: source.id, workspaceId, cwd, execHostId, embedded }),
    [sessionId, source.id, workspaceId, cwd, execHostId, embedded])
  const plugins = useMemo(() => observeItems(visible.map(row => row.item).filter(item => item.signal), target),
    [visible, target])
  const external = useSyncExternalStore(plugins.subscribe, plugins.getSnapshot)
  const canNavigate = !embedded && (shown('previous') || shown('forward'))
  useSyncExternalStore(canNavigate || shown('project') ? navigation.subscribe : idle, navigation.getSnapshot)
  const branch = useGitBranch(shown('branch') && !execHostId && cwd && source.scopeId, cwd, running)
  const watch = shown('running')
  useEffect(() => {
    if (watch) return watchRunning(ctx, { ...target, scopeId: source.scopeId }, setOthers)
    setOthers(null)
  }, [ctx, target, source.scopeId, watch])

  async function copy() {
    const ok = await writeClipboard(cwd)
    setNotice({ ok, text: t(ok ? 'copied' : 'copyFailed') })
  }
  const close = () => setPopup(null)
  const showList = kind => anchor => setPopup({ kind, anchor })
  function historyAction(direction, key) {
    if (embedded || !shown(key)) return
    const destination = navigation.destination(sessionId, direction)
    if (!destination) return { disabledReason: t(key), run: null }
    const name = [destination.workspaceTitle, destination.displayTitle || destination.id, destination.sourceName]
      .filter(Boolean).join(' · ')
    const tooltip = t(direction === 'back' ? 'backTo' : 'forwardTo', { name })
    return { tooltip, menuLabel: tooltip, run: () => navigation.move(sessionId, direction, destination.id) }
  }
  const count = others?.ids.length
  const values = {
    // 项目可能改过名或包含多个工作树。标签标识项目，复制与提示仍以本次执行目录为准。
    directory: (workspace?.title || cwd) && {
      text: workspace?.title || pathPartsOf(cwd).name, tooltip: cwd,
      accessible: cwd && [workspace?.title, t('copy'), cwd].filter(Boolean).join(' · '), run: cwd && copy,
      trigger: workspace?.path !== undefined && getTriggerProps({
        kind: 'workspace', value: { workspaceId, path: workspace.path, displayTitle: workspace.title },
      }, undefined, workspaceOpener),
    },
    currentSession: current && {
      text: current.value.displayTitle, tooltip: currentLabel, menuLabel: currentLabel,
      trigger: { ...getTriggerProps(current, undefined, sessionOpener),
        'data-context-menu-trigger': '', 'aria-haspopup': 'menu', 'aria-expanded': expanded },
      run: anchor => toggleSessionMenu(menus, current, sessionOpener, anchor),
    },
    newSession: workspace && create && source.start && {
      tooltip: t('create', { workspace: workspace.title, agent: source.name }), run: () => source.start(workspaceId),
    },
    agent: { text: source.name, icon: <AgentIcon size={16} {...source.iconProps} /> },
    branch: branch && { text: branch },
    previous: historyAction('back', 'previous'),
    forward: historyAction('forward', 'forward'),
    project: workspace && { tooltip: t('openProject', { name: workspace.title }), run: showList('project') },
    forkSession: canFork && { run: () => runSessionAction(ctx, sessionId, 'session.fork/fork') },
    copySessionId: { run: () => runSessionAction(ctx, sessionId, 'session.id/copy') },
    running: others && {
      text: t('otherRunning', { count }), active: count > 0, run: showList('running'),
      tooltip: t(others.partial ? 'partialRunning' : 'runningHint', { count }),
    },
  }
  const rows = []
  for (const row of visible) {
    const item = row.item
    const value = item.signal ? external.get(item) : values[row.id]
    if (!value || (row.auto && item.conditional && !value.active)) continue
    const label = item.label()
    const run = item.run
      ? () => plugins.execute(item, row.auto && item.conditional).catch(() => setNotice({ text: t('actionFailed') }))
      : value.run
    rows.push({ ...row, ...value, label, run, icon: value.icon ?? <item.Icon size={16} />, text: value.text || label })
  }

  const fit = fitItems(rows, width)
  const actions = fit.more.map(menuEntry)
  if (actions.length) actions.push({ type: 'separator', id: 'separator' })
  actions.push({ id: 'customize', label: t('customize'), icon: <IconSettingsOutlineRegular size={16} /> })
  function select(id) {
    close()
    if (id === 'customize') setPopup({ kind: id })
    else fit.more.find(row => row.id === id)?.run?.(more.current)
  }
  function customize(event) {
    if (event.target !== event.currentTarget) return
    event.preventDefault()
    setPopup({ kind: 'customize' })
  }
  const list = popup?.kind === 'project' || popup?.kind === 'running' && others
  return <>
    <div data-session-info="" ref={ref} onContextMenu={customize}>
      {fit.left.map(item => <Control key={item.id} item={item} />)}
      {fit.right.map((item, index) => <Control key={item.id} item={item} firstRight={index === 0} />)}
      {rows.length > 0 && <Button ref={more} data-info="more" data-icon-only="" data-right-start={!fit.right.length || undefined}
        size="sm" aria-label={t('more')} aria-haspopup="menu" aria-expanded={popup?.kind === 'more'}
        onClick={() => setPopup(popup?.kind === 'more' ? null : { kind: 'more' })}>
        <IconEllipsisOutlineRegular size={16} />
      </Button>}
    </div>
    {/* 两个菜单都锚定已有按钮。弹层挂在 body，原位的空容器不能给停靠栈增加间距。 */}
    <span hidden>
      {popup?.kind === 'more' && <Menu open autoFocus dense portal side="top" align="end" anchor={null}
        anchorRef={more} items={actions} onClose={close} onSelect={select} maxVisibleRows={10} />}
      {list && <SessionMenu {...{ ctx, sessionId, workspaceId, navigation, close, t }}
        ids={popup.kind === 'running' ? others.ids : undefined} anchor={popup.anchor} />}
    </span>
    {popup?.kind === 'customize' && <Modal open title={t('customize')} className="session-info-dialog"
      contentClassName="session-info-dialog-content" onClose={close} closeLabel={t('close')}>
      <Settings {...{ t, form, items, mobile }} />
    </Modal>}
    {notice && <Toast text={notice.text} holdMs={1200} tone={notice.ok ? 'success' : undefined}
      icon={<IconWarningOutlineRegular size={16} />} onDone={() => setNotice(null)} />}
  </>
}
