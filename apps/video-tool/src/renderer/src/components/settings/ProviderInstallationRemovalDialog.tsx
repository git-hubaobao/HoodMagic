import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { ProviderInstallationRemovalInspectionPublicDto } from '../../../../shared/providerInstallationContracts'
import { ModalSurface } from '../ModalSurface'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import type { ManagedModelPublicDto, ProviderInstallationPublicDto, ProviderInstallationSettingsApi } from './ProviderInstallationSettingsContracts'
import { providerSettingsErrorMessage } from './providerSettingsErrors'
import { withProviderInstallationSettingsLoadTimeout, type useProviderInstallationSettings } from './useProviderInstallationSettings'

type Props = Readonly<{
  copy: MediaCatalogCopy
  publicApi: ProviderInstallationSettingsApi
  settings: ReturnType<typeof useProviderInstallationSettings>
  installation: ProviderInstallationPublicDto
  models: readonly ManagedModelPublicDto[]
  onClose(): void
  onRemoved(): void
}>

const REMOVAL_WAIT_BEFORE_LEAVE_MS = 1_500

export function ProviderInstallationRemovalDialog({ copy, publicApi, settings, installation, models, onClose, onRemoved }: Props) {
  const titleId = useId()
  const zh = copy.providers === '供应商'
  const [inspection, setInspection] = useState<ProviderInstallationRemovalInspectionPublicDto>()
  const [error, setError] = useState<string>()
  const [checking, setChecking] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [canLeaveWaiting, setCanLeaveWaiting] = useState(false)
  const inspectionRequest = useRef(0)
  const submissionRequest = useRef(0)
  const mounted = useRef(false)
  const submissionInFlight = useRef(false)
  const removalConfirmed = useRef(false)
  const leaveTimer = useRef<ReturnType<typeof globalThis.setTimeout> | undefined>(undefined)
  const inspectionCallbacks = useRef({ copy, refresh: settings.refresh, onRemoved })
  useEffect(() => {
    inspectionCallbacks.current = { copy, refresh: settings.refresh, onRemoved }
  }, [copy, settings.refresh, onRemoved])
  // Parent callback identities may change while Main is still working. Keep
  // their current owner without restarting inspection or invalidating a submit.
  const inspect = useCallback(async (allowDuringSubmission = false) => {
    if (submissionInFlight.current && !allowDuringSubmission) return
    const current = ++inspectionRequest.current
    setError(undefined)
    setInspection(undefined)
    setChecking(true)
    try {
      const result = await withProviderInstallationSettingsLoadTimeout(publicApi.inspectProviderInstallationRemoval({ installationId: installation.id }))
      if (!mounted.current || current !== inspectionRequest.current) return
      if (result.providerInstallationId !== installation.id) throw new Error('provider_configuration_state_changed')
      setInspection(result)
      if (result.state === 'removed') {
        // A completed Main publication is authoritative even if the original
        // invocation is still awaiting its IPC acknowledgement.
        submissionRequest.current += 1
        removalConfirmed.current = true
        void inspectionCallbacks.current.refresh()
        inspectionCallbacks.current.onRemoved()
      }
    } catch {
      if (mounted.current && current === inspectionRequest.current)
        setError(providerSettingsErrorMessage('provider_configuration_inspection_failed', inspectionCallbacks.current.copy))
    } finally {
      if (mounted.current && current === inspectionRequest.current) setChecking(false)
    }
  }, [publicApi, installation.id])
  useEffect(() => {
    mounted.current = true
    void inspect()
    return () => {
      mounted.current = false
      inspectionRequest.current += 1
      submissionRequest.current += 1
      if (leaveTimer.current !== undefined) globalThis.clearTimeout(leaveTimer.current)
    }
  }, [inspect])
  const close = () => {
    if (submissionInFlight.current && !canLeaveWaiting) return
    inspectionRequest.current += 1
    submissionRequest.current += 1
    if (leaveTimer.current !== undefined) globalThis.clearTimeout(leaveTimer.current)
    onClose()
  }
  const allowed = inspection?.state === 'allowed' || inspection?.state === 'historical_unknown'
  const explanation = inspection?.state === 'historical_unknown'
    ? zh
      ? `有 ${inspection.historicalUnknownCount} 条历史请求的结果未确认，本地执行已结束。移除配置会保留历史记录，但不会取消或重新发送该远端请求。`
      : `${inspection.historicalUnknownCount} historical request result(s) remain unknown; local execution has ended. Removing the configuration preserves history and does not cancel or resend the remote request.`
    : inspection?.state === 'removal_pending'
      ? zh
        ? 'Main 仍在处理此供应商的移除请求。可以稍后查询或离开等待界面；请勿重复提交。'
        : 'Main is still processing this provider removal. Check later or leave the wait screen; do not submit again.'
    : inspection?.state === 'active_execution'
      ? zh
        ? `此供应商有 ${inspection.activeTaskCount} 个任务正在处理或取消收尾，请完成后重新检查。`
        : `${inspection.activeTaskCount} task(s) are processing or completing cancellation. Check again after they finish.`
      : inspection && inspection.state !== 'allowed'
        ? providerSettingsErrorMessage(`provider_configuration_${inspection.state}`, copy)
        : undefined
  const submit = async () => {
    if (submissionInFlight.current || checking || !allowed || settings.busy) return
    submissionInFlight.current = true
    setSubmitting(true)
    setCanLeaveWaiting(false)
    setError(undefined)
    const current = ++submissionRequest.current
    leaveTimer.current = globalThis.setTimeout(() => {
      if (mounted.current && submissionInFlight.current && current === submissionRequest.current)
        setCanLeaveWaiting(true)
    }, REMOVAL_WAIT_BEFORE_LEAVE_MS)
    const result = await settings.runRemoval(installation.id, async () => {
      await publicApi.removeProviderInstallation({ installationId: installation.id, ...(inspection?.confirmationToken ? { confirmationToken: inspection.confirmationToken } : {}) })
      return true
    }, { onError: message => {
      if (removalConfirmed.current) return true
      if (mounted.current && current === submissionRequest.current) {
        setError(message)
        setInspection(undefined)
        return true
      }
      return false
    } })
    submissionInFlight.current = false
    if (leaveTimer.current !== undefined) globalThis.clearTimeout(leaveTimer.current)
    if (!mounted.current || current !== submissionRequest.current) return
    setSubmitting(false)
    setCanLeaveWaiting(false)
    if (result) onRemoved()
  }
  return (
    <ModalSurface open labelledBy={titleId} backdropClassName="settings-dialog-backdrop" surfaceClassName="settings-dialog" onClose={close}>
      <header className="settings-dialog-header"><h3 id={titleId}>{copy.removeProvider}: {installation.label}</h3><button type="button" className="icon-button" aria-label={copy.cancelEdit} disabled={submitting && !canLeaveWaiting} onClick={close}><X size={18} aria-hidden="true" /></button></header>
      <div className="settings-dialog-body">
        {error ? <output role="alert">{error}</output> : null}
        {checking ? <output>{zh ? '正在检查任务状态…' : 'Checking task state…'}</output> : null}
        {submitting ? <output>{canLeaveWaiting
          ? (zh ? '提交仍在等待 Main 回执。可以查询结果或离开等待界面；离开不会取消删除。' : 'Main has not acknowledged the submission yet. You can check the result or leave this wait screen; leaving does not cancel removal.')
          : (zh ? '正在提交移除请求，请等待 Main 回执。' : 'Submitting the removal request. Waiting for Main to acknowledge it.')}</output> : null}
        {explanation ? (allowed ? <output>{explanation}</output> : <output role="alert">{explanation}</output>) : null}
        <p>{copy.removeProviderWarning(models.length)}</p>
        {models.filter(model => model.isDefault).map(model => <p key={model.id}>{copy.defaultModel}: {model.label}</p>)}
        <button type="button" className="secondary-button" disabled={checking || (submitting && !canLeaveWaiting)} onClick={() => void inspect(canLeaveWaiting)}>{submitting ? (zh ? '查询提交结果' : 'Check submission result') : (zh ? '重新检查' : 'Check again')}</button>
      </div>
      <footer className="settings-dialog-footer">
        <button type="button" className="secondary-button" disabled={submitting && !canLeaveWaiting} onClick={close}>{copy.cancelEdit}</button>
        <button type="button" className="primary-button" disabled={settings.busy || checking || submitting || !allowed} onClick={() => void submit()}><span className="action-label">{copy.removeProvider}</span></button>
      </footer>
    </ModalSurface>
  )
}
