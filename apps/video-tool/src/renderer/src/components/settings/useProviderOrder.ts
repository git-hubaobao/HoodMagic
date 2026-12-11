import { projectProviderOrder, type ProviderOrderPreferences } from '@hoodmagic/storage/provider-order'
import { useEffect, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { ProviderInstallationPublicDto } from './ProviderInstallationSettingsContracts'

export type ProviderOrderApi = Pick<VideoToolApi, 'getSettings' | 'patchUserPreferences'>
export function moveProviderOrder(order: ProviderOrderPreferences, group: string, source: string, target: string): ProviderOrderPreferences {
  const current = group === 'official' ? order.officialDefinitionIds : group === 'custom' ? order.customInstallationIds : order.officialInstallationIds[group.slice(9)]
  if (!current || !current.includes(source) || !current.includes(target) || source === target) return order
  const ids = [...current]
  ids.splice(ids.indexOf(source), 1)
  ids.splice(current.indexOf(target), 0, source)
  return group === 'official' ? { ...order, officialDefinitionIds: ids } : group === 'custom' ? { ...order, customInstallationIds: ids }
    : { ...order, officialInstallationIds: { ...order.officialInstallationIds, [group.slice(9)]: ids } }
}

export function useProviderOrder(api: ProviderOrderApi | undefined, officialIds: readonly string[], installations: readonly ProviderInstallationPublicDto[], onError: (message: string) => void, language: 'zh' | 'en') {
  const available = typeof api?.getSettings === 'function' && typeof api?.patchUserPreferences === 'function'
  const [saved, setSaved] = useState<ProviderOrderPreferences>()
  const [preview, setPreview] = useState<ProviderOrderPreferences>()
  const [loading, setLoading] = useState(available)
  const [ready, setReady] = useState(!available)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const mounted = useRef(true)
  const client = useRef(`provider-order:${crypto.randomUUID()}`)
  const sequence = useRef(0)
  const error = useRef(onError)
  error.current = onError
  useEffect(() => {
    mounted.current = true
    let current = true
    if (api && available) {
      setLoading(true)
      setReady(false)
      void api.getSettings().then(settings => { if (current) { setSaved(settings.providerOrderPreferences); setReady(true) } }).catch(() => {
        if (current) error.current(language === 'zh' ? '供应商顺序读取失败，请重新打开设置' : 'Could not load provider order. Reopen settings.')
      }).finally(() => { if (current) setLoading(false) })
    } else setLoading(false)
    return () => { current = false; mounted.current = false }
  }, [api, available, language])
  const order = projectProviderOrder(preview ?? saved, officialIds, installations)
  const move = async (group: string, source: string, target: string) => {
    if (!api || pending.current || loading || !ready) return
    const next = moveProviderOrder(order, group, source, target)
    if (next === order) return
    pending.current = true
    setBusy(true)
    setPreview(next)
    const value = ++sequence.current
    try {
      const result = await api.patchUserPreferences({ clientId: client.current, operationId: `${client.current}:${value}`, sequence: value, patch: { providerOrderPreferences: next } })
      if (mounted.current) setSaved(result.preferences.providerOrderPreferences ?? next)
    } catch {
      if (mounted.current) error.current(language === 'zh' ? '排序保存失败，请重试' : 'Could not save provider order. Retry.')
    } finally {
      pending.current = false
      if (mounted.current) { setPreview(undefined); setBusy(false) }
    }
  }
  return { order, move, busy: busy || loading || !ready, available }
}
