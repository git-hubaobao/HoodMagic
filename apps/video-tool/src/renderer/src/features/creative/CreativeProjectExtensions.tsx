import { creativeErrorMessage } from './creativeErrorMessage'
import { useCallback, useEffect, useState } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'

type ProjectExtension = { id: string; revision: number; value: { name: string; version: string; kind: string; enabled: boolean; uninstalledAt?: string; projectIds: readonly string[] } }
export function CreativeProjectExtensions({ api, projectId, language }: Readonly<{ api: CreativeApi; projectId: string; language: 'zh' | 'en' }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [items, setItems] = useState<readonly ProjectExtension[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const refresh = useCallback(async () => { const response = await api.creative({ type: 'extensions' }); setItems(response.result as readonly ProjectExtension[]) }, [api])
  useEffect(() => { void refresh().catch(cause => setError(creativeErrorMessage(cause,language))) }, [refresh, projectId])
  return <section className="creative-project-extensions"><h3>{c('本项目扩展授权', 'Extension grants for this project')}</h3>{items.filter(item => !item.value.uninstalledAt).map(item => {
    const granted = item.value.projectIds.includes(projectId) || item.value.projectIds.includes('*')
    return <label key={item.id}><input type="checkbox" checked={granted} disabled={busy || item.value.projectIds.includes('*')} onChange={event => { const next = event.target.checked ? [...item.value.projectIds, projectId] : item.value.projectIds.filter(id => id !== projectId); setBusy(true); setError(''); void api.creative({ type: 'extensionControl', operationId: crypto.randomUUID(), id: item.id, expectedRevision: item.revision, action: item.value.enabled ? 'enable' : 'disable', projectIds: next }).then(refresh).catch(cause => setError(creativeErrorMessage(cause,language))).finally(() => setBusy(false)) }} /><span>{item.value.name} · {item.value.version}<small>{item.value.enabled ? c('已启用', 'Enabled') : c('已停用', 'Disabled')}{item.value.projectIds.includes('*') ? c(' · 已有全部项目授权，请在扩展设置中调整', ' · Existing all-project grant; manage in extension settings') : ''}</small></span></label>
  })}{!items.length ? <p>{c('尚未安装扩展。', 'No extensions installed.')}</p> : null}{error ? <p role="alert">{error}</p> : null}</section>
}
