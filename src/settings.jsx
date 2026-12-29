import { Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState } from 'react'
import { fields } from './fields.js'

export const labels = {
  zh: {
    directory: '工作目录', newSession: '新会话按钮', agent: 'Agent 来源', branch: 'Git 分支',
    create: '在「{workspace}」用 {agent} 新建会话',
    copy: '复制工作目录', copied: '已复制工作目录', copyFailed: '无法复制工作目录',
    saveFailed: '无法保存会话信息栏设置',
  },
  en: {
    directory: 'Working directory', newSession: 'New session button', agent: 'Agent source', branch: 'Git branch',
    create: 'New session in {workspace} with {agent}',
    copy: 'Copy working directory', copied: 'Working directory copied', copyFailed: 'Could not copy working directory',
    saveFailed: 'Could not save session info settings',
  },
}

/** 使用插件详情页提供的表单保存设置，显示值以 Host 回传的快照为准。 */
export function Settings({ t, usePreferences, change }) {
  const snapshot = usePreferences(state => state)
  const [status, setStatus] = useState()
  async function save(key, value) {
    setStatus('saving')
    try {
      setStatus(await change(key, value) ? undefined : 'failed')
    } catch {
      setStatus('failed')
    }
  }
  const disabled = snapshot.status !== 'ready' || !snapshot.writable || status === 'saving'
  return <>
    {fields.map(key => <label key={key} data-session-info-setting="">
      <span>{t(key)}</span>
      <Switch label={t(key)} checked={snapshot.value?.[key] ?? true} disabled={disabled}
        onChange={value => void save(key, value)} />
    </label>)}
    {status === 'failed' && <p role="alert">{t('saveFailed')}</p>}
  </>
}
