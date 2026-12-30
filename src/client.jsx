import { conversationPhase } from '@deepseek-ai/dsh-client-ui-conversation'
import {
  FishLogo, IconAgentPresetOutlineRegular, IconBranchOutlineRegular, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular,
  IconCopyOutlineRegular, IconFlatListOutlineRegular, IconFolderOpenRegular, IconGitBranchOutlineRegular,
  IconNewChatOutlineRegular, IconUsersOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { resolveWorkingDirectory } from '@deepseek-ai/dsh-util-workspace-path'
import { useSyncExternalStore } from 'react'
import { fields } from './fields.js'
import { sessionSource } from './source.js'
import { labels, Settings, settingsCss } from './settings.jsx'
import { createRegistry } from './registry.js'
import { Bar, barLabels, protectIcon } from './bar.jsx'
import { createNavigation } from './navigation.js'
import { menuCss, menuLabels } from './session-menu.jsx'
import css from './layout.css'

const name = '@lingsamuel/dsh-session-info'
const dock = 'conversation.input.dock'

function CurrentSessionIcon({ size }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 1.5a6.5 6 0 1 1-2.9 11.37L1.5 14l1.19-3.04A6.5 6 0 0 1 8 1.5Z" />
    <path d="M5 6.5h6m-6 2.5h4" />
  </svg>
}

function builtins(t) {
  const item = (id, Icon, defaultArea, defaultIconOnly = false) => ({
    id, Icon, label: () => t(id), defaultArea, defaultIconOnly,
  })
  return [
    item('directory', IconFolderOpenRegular, 'left'),
    item('newSession', IconNewChatOutlineRegular, 'left', true),
    item('agent', IconAgentPresetOutlineRegular, 'left'),
    item('branch', IconGitBranchOutlineRegular ?? IconBranchOutlineRegular, 'left'),
    { ...item('running', IconUsersOutlineRegular, 'right'), conditional: true },
    item('currentSession', CurrentSessionIcon, 'right', true),
    item('previous', IconChevronLeftOutlineRegular, 'more', true),
    item('forward', IconChevronRightOutlineRegular, 'more', true),
    item('project', IconFlatListOutlineRegular, 'more', true),
    { ...item('forkSession', IconBranchOutlineRegular, 'hidden', true), mobileArea: 'more' },
    { ...item('copySessionId', IconCopyOutlineRegular, 'hidden', true), mobileArea: 'more' },
  ]
}

/** 读取实时配置而非设置表单的编辑状态，未定制的一端继续跟随旧版开关。 */
function layoutSource(config) {
  const keys = [...fields, 'desktop', 'mobile']
  let snapshot
  return {
    getSnapshot() {
      if (!snapshot || keys.some(key => config[key].get() !== snapshot[key])) {
        snapshot = Object.fromEntries(keys.map(key => [key, config[key].get()]))
      }
      return snapshot
    },
    subscribe(listener) {
      const stops = keys.map(key => config[key].subscribe(listener))
      return () => stops.forEach(stop => stop())
    },
  }
}

function SessionInfo({ sessionId, session, source, t, useConversation, useProjection, useWorkspaces, useSessionAccess,
  useSessions, useContextMenu, useContextMenuOpener,
  useWorkspaceAccess, useMobile, usePreferences, useItems, ctx, form, navigation }) {
  const phase = useConversation(view => conversationPhase(session, view))
  const host = useProjection('workingDirectoryHost')
  const projected = useProjection('workingDirectory')
  const cwd = host?.cwd ?? resolveWorkingDirectory(projected, session.cwd)
  // 工作目录可能是临时检出，分栏也可能指向不同项目。只认当前输入框的会话归属。
  const workspace = useWorkspaces(state => state.items.find(item => item.sessionIds.includes(sessionId)))
  const create = useWorkspaceAccess(workspace?.workspaceId, workspace ? 'session/create' : undefined)
  const mobile = useMobile()
  const preferences = usePreferences(value => value)
  const items = useItems(value => value)
  if (phase === 'blank' || session.removed) return null
  const AgentIcon = source.Icon ?? (source.id === 'dsh' ? FishLogo : IconAgentPresetOutlineRegular)
  return <Bar key={JSON.stringify([sessionId, workspace?.workspaceId, source.id, cwd, host?.id])}
    {...{ ctx, sessionId, source, AgentIcon, workspace, create, t, cwd, items, mobile, preferences, form, navigation }}
    {...{ useSessionAccess, useSessions, useContextMenu, useContextMenuOpener }}
    execHostId={host?.id} running={session.running} />
}

export const inject = ['slots', 'sessions', 'locale', 'uiWorkspace', 'workspaces', 'uiResponsive', 'uiSession',
  'uiSession.sessionStatus', 'layout', 'conversation', 'remote', 'remoteAccess', 'configForms', 'contextMenus']

/** 与队列、目标、待办共用 DSH 插槽。扩展只注册一次，所有输入框和设置页共享同一份清单。 */
export function apply(ctx, config) {
  const dictionaries = {}
  for (const lang of Object.keys(labels)) {
    dictionaries[lang] = { ...labels[lang], ...barLabels[lang], ...menuLabels[lang] }
  }
  ctx.effect(() => ctx.locale.register(name, dictionaries))
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = [css, settingsCss, menuCss].join('\n')
    document.head.append(style)
    return () => style.remove()
  })
  const registry = createRegistry(builtins(ctx.locale.bind(name)), protectIcon)
  ctx.provide('dshSessionBar', { register: registry.register })
  const navigation = createNavigation(ctx)
  const form = ctx.configForms.get(name)
  const hooks = { preferences: layoutSource(config), items: registry, contextMenuOpener: ctx.contextMenus.opener }
  ctx.slots.inject(dock, () => ctx.slots.register({
    name: dock, id: name, order: 40, locale: name,
    inject: sessionId => ({ ctx, source: sessionSource(ctx, sessionId), form, navigation, hooks }),
  }, SessionInfo))

  // 组合包中的信息栏在组件详情配置，独立安装时仍使用插件详情。
  ctx.slots.inject('plugins.bundle.config', () => ctx.inject(['remote.pluginManager'], async scope => {
    const bundles = await scope.remote.pluginManager.listBundles({ names: ['@lingsamuel/dsh-workspace'] })
    const owner = bundles.ok && bundles.value.find(pkg => pkg.enabled &&
      pkg.rows.some(row => row.rowId === name && row.moduleName === name))
    scope.slots.register({
      name: owner ? 'plugins.row.config' : 'plugins.bundle.config',
      key: owner ? owner.name + '#' + name : name, locale: name,
    }, function PluginSettings({ t, useMobile }) {
      const items = useSyncExternalStore(registry.subscribe, registry.getSnapshot)
      return <Settings t={t} form={form} items={items} mobile={useMobile()} />
    })
  }).dispose)
}
