import {
  Button, IconDragDotsFillRegular, IconEllipsisOutlineRegular, Menu, SegmentedControl, Switch,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { areas, moveItem, resolveLayout } from './fields.js'
import { dragItem } from './layout-drag.js'
export { default as settingsCss } from './layout-settings.css'

export const labels = {
  zh: {
    directory: '项目名称', newSession: '新会话按钮', agent: 'Agent 来源', branch: 'Git 分支',
    previous: '后退', forward: '前进', project: '项目会话', running: '同目录运行',
    currentSession: '当前会话', forkSession: '创建会话分支', copySessionId: '复制会话 ID',
    create: '在「{workspace}」用 {agent} 新建会话',
    copy: '复制工作目录', copied: '已复制工作目录', copyFailed: '无法复制工作目录',
    device: '布局', desktop: '桌面端', mobile: '移动端', resetLayout: '恢复默认',
    zoneLeft: '左侧', zoneRight: '右侧', zoneMore: '更多', zoneHidden: '隐藏', emptyZone: '拖到这里',
    itemOptions: '调整「{name}」', moveItem: '移动「{name}」', moveUp: '上移', moveDown: '下移',
    placeLeft: '移到左侧', placeRight: '移到右侧', placeMore: '移到更多', placeHidden: '隐藏',
    showText: '图标和文字', iconOnly: '仅图标', onDemand: '按需', always: '常驻',
    saveFailed: '无法保存会话信息栏设置',
  },
  en: {
    directory: 'Project name', newSession: 'New session button', agent: 'Agent source', branch: 'Git branch',
    previous: 'Back', forward: 'Forward', project: 'Project sessions', running: 'Running in this directory',
    currentSession: 'Current session', forkSession: 'Fork session', copySessionId: 'Copy session ID',
    create: 'New session in {workspace} with {agent}',
    copy: 'Copy working directory', copied: 'Working directory copied', copyFailed: 'Could not copy working directory',
    device: 'Layout', desktop: 'Desktop', mobile: 'Mobile', resetLayout: 'Reset to default',
    zoneLeft: 'Left', zoneRight: 'Right', zoneMore: 'More', zoneHidden: 'Hidden', emptyZone: 'Drop here',
    itemOptions: 'Customize {name}', moveItem: 'Move {name}', moveUp: 'Move up', moveDown: 'Move down',
    placeLeft: 'Move to left', placeRight: 'Move to right', placeMore: 'Move to more', placeHidden: 'Hide',
    showText: 'Icon and text', iconOnly: 'Icon only', onDemand: 'On demand', always: 'Always',
    saveFailed: 'Could not save session info settings',
  },
}

const areaName = { left: 'Left', right: 'Right', more: 'More', hidden: 'Hidden' }

function LayoutRow({ row, item, zone, layout, disabled, save, t }) {
  const { id, area, auto, iconOnly } = row
  const { label, Icon, conditional, defaultArea } = item
  const name = typeof label === 'function' ? label() : label
  const [open, setOpen] = useState(false)
  const drag = useRef()
  useLayoutEffect(() => () => drag.current?.(), [layout, disabled])
  const index = zone.indexOf(row)
  const pinned = area === 'left' || area === 'right'
  const format = iconOnly ? 'iconOnly' : 'showText'
  const visibility = auto ? 'onDemand' : 'always'
  const actions = [
    { id: 'moveUp', label: t('moveUp'), disabled: index === 0 },
    { id: 'moveDown', label: t('moveDown'), disabled: index === zone.length - 1 },
    { id: 'places', type: 'separator' },
    ...areas.filter(key => key !== area).map(key => ({ id: key, label: t('place' + areaName[key]) })),
  ]
  if (pinned) actions.push({ id: 'format', type: 'separator' },
    { id: 'showText', label: t('showText') }, { id: 'iconOnly', label: t('iconOnly') })
  if (conditional && area !== 'hidden') actions.push({ id: 'visibility', type: 'separator' },
    { id: 'onDemand', label: t('onDemand') }, { id: 'always', label: t('always') })

  function edit(action) {
    setOpen(false)
    if (areas.includes(action)) return save(moveItem(layout, id, action), id)
    if (action === 'moveUp') return index > 0 && save(moveItem(layout, id, area, zone[index - 1].id), id)
    if (action === 'moveDown') return index + 1 < zone.length && save(moveItem(layout, id, area, zone[index + 2]?.id), id)
    if (action === format || action === visibility) return
    const update = action === 'iconOnly' || action === 'showText' ? { iconOnly: action === 'iconOnly' } : { auto: action === 'onDemand' }
    save(layout.map(value => value === row ? { ...value, ...update } : value), id)
  }
  function toggle(checked) {
    const restored = row.restoreArea ?? (defaultArea && defaultArea !== 'hidden' ? defaultArea : 'right')
    save(moveItem(layout, id, checked ? restored : 'hidden', undefined, true), id)
  }
  return <div data-session-item={id}>
    <Button size="sm" data-session-handle="" disabled={disabled} title={t('moveItem', { name })}
      aria-label={t('moveItem', { name })} aria-keyshortcuts="ArrowUp ArrowDown"
      icon={<IconDragDotsFillRegular size={16} />}
      onPointerDown={event => {
        drag.current?.()
        drag.current = dragItem(event, (to, before) => save(moveItem(layout, id, to, before)))
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        edit(event.key === 'ArrowUp' ? 'moveUp' : 'moveDown')
      }} />
    <span data-session-item-label="" title={name}>
      {Icon && <Icon size={16} />}
      <span>{name}</span>
    </span>
    <Menu portal dense autoFocus align="end" open={open} items={actions} selectedIds={[format, visibility]}
      onClose={() => setOpen(false)} onSelect={edit}
      anchor={<Button data-session-options="" size="sm" aria-haspopup="menu" aria-expanded={open}
        disabled={disabled} aria-label={t('itemOptions', { name })} onClick={() => setOpen(!open)}>
        {pinned && <span>{t(format)}</span>}
        {conditional && area !== 'hidden' && <span>{t(visibility)}</span>}
        <IconEllipsisOutlineRegular size={16} />
      </Button>} />
    <Switch label={name} checked={area !== 'hidden'} disabled={disabled} onChange={toggle} />
  </div>
}

/** 弹窗和插件详情共用表单。只向正在编辑的设备写入完整布局，宿主拒绝时继续显示已接受值。 */
export function Settings({ t, form, items, mobile }) {
  const tabs = useId()
  const [device, setDevice] = useState(mobile ? 'mobile' : 'desktop')
  const [status, setStatus] = useState()
  const panel = useRef()
  const focus = useRef()
  const subscribe = useMemo(() => listener => form.subscribe(listener), [form])
  const snapshot = useSyncExternalStore(subscribe, () => form.getSnapshot())
  const disabled = snapshot.status !== 'ready' || !snapshot.writable || status === 'saving'
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const layout = useMemo(() => resolveLayout(snapshot.value?.[device], snapshot.value, items, device === 'mobile'), [snapshot.value, device, items])

  useLayoutEffect(() => {
    if (status === 'saving' || !focus.current) return
    const row = panel.current.querySelector('[data-session-item="' + CSS.escape(focus.current) + '"]')
    row?.querySelector('[data-session-handle]')?.focus()
    focus.current = null
  }, [status])

  async function save(next, id) {
    if (disabled || next === layout) return
    focus.current = id
    setStatus('saving')
    try {
      const accepted = await form.mutate([{ op: 'set', path: [device], value: JSON.stringify(next) }], snapshot.revision)
      setStatus(accepted ? undefined : 'failed')
    } catch {
      setStatus('failed')
    }
  }

  return <div data-session-layout={device}>
    <div data-session-layout-controls="">
      <SegmentedControl id={tabs} label={t('device')} value={device} disabled={status === 'saving'}
        options={['desktop', 'mobile'].map(value => ({ value, label: t(value) }))}
        onChange={value => { setStatus(); setDevice(value) }} />
      <Button size="sm" variant="outline" disabled={disabled}
        onClick={() => save(resolveLayout(undefined, undefined, items, device === 'mobile'))}>{t('resetLayout')}</Button>
    </div>
    {status === 'failed' && <p role="alert">{t('saveFailed')}</p>}
    <div role="tabpanel" id={tabs + '-' + device + '-panel'} aria-labelledby={tabs + '-' + device} ref={panel}>
      {areas.map(area => {
        const zone = layout.filter(row => row.area === area && byId.has(row.id))
        const title = t('zone' + areaName[area])
        return <section key={area} aria-label={title} data-session-zone={area}>
          <h4>{title}</h4>
          {zone.length ? zone.map(row => <LayoutRow key={row.id} item={byId.get(row.id)}
            {...{ row, zone, layout, disabled, save, t }} />) : <span>{t('emptyZone')}</span>}
        </section>
      })}
    </div>
  </div>
}
