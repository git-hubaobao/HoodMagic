import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ProviderModelPreviewPublicDto } from '../../../../shared/providerInstallationContracts'
import type { NotificationCallbacks } from '../../app/NotificationOwnership'
import { ModalSurface } from '../ModalSurface'
import { SelectMenu } from '../SelectMenu'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { networkSettingsErrorCode } from './networkSettingsErrors'
import type { ProviderInstallationSettingsApi } from './ProviderInstallationSettingsContracts'
import { isNetworkSettingsError, providerSettingsErrorMessage } from './providerSettingsErrors'
import type { useProviderInstallationSettings } from './useProviderInstallationSettings'

type Props = {
  copy: MediaCatalogCopy
  publicApi: ProviderInstallationSettingsApi
  settings: ReturnType<typeof useProviderInstallationSettings>
  installationId: string
  onClose(): void
  captureNotificationOperation?: () => NotificationCallbacks
}

export function ProviderModelPreviewDialog({
  copy,
  publicApi,
  settings,
  installationId,
  onClose,
  captureNotificationOperation,
  language = 'en',
  initialKind = '',
  onConfigureSeedAudio,
  onOpenNetworkSettings,
}: Props & { initialKind?: string; language?: 'en' | 'zh'; onConfigureSeedAudio?(): void; onOpenNetworkSettings?(): void }) {
  const titleId = useId()
  const [preview, setPreview] = useState<ProviderModelPreviewPublicDto>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string>()
  const [failedCode, setFailedCode] = useState<string>()
  const [readAttempt, setReadAttempt] = useState(0)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState(initialKind)
  const [protocol, setProtocol] = useState('')
  const [onlyAddable, setOnlyAddable] = useState(true)
  const definition = settings.definitions.find(
    (item) =>
      item.id === settings.installations.find((provider) => provider.id === installationId)?.providerDefinitionId,
  )
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const submitting = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: readAttempt deliberately restarts discovery after an explicit retry.
  useEffect(() => {
    let active = true
    setLoading(true)
    setFailed(undefined)
    setFailedCode(undefined)
    setPreview(undefined)
    setSelected(new Set())
    setProtocol('')
    void publicApi.previewProviderModels({ installationId }).then(
      (result) => {
        if (active) {
          setPreview(result)
          setLoading(false)
        }
      },
      (error: unknown) => {
        if (active) {
          setFailed(providerSettingsErrorMessage(error, copy))
          setFailedCode(networkSettingsErrorCode(error))
          setLoading(false)
        }
      },
    )
    return () => {
      active = false
      void publicApi.cancelProviderModelPreview({ providerInstallationId: installationId }).catch(() => {})
    }
  }, [publicApi, installationId, copy, readAttempt])
  const recoveryReason = failedCode || preview?.reasonCodes.find(isNetworkSettingsError)
  const hasReadFailure = Boolean(failed || preview?.state === 'failed' || preview?.state === 'partial')
  type Row = ProviderModelPreviewPublicDto['items'][number]
  const templateId = 'openai-compatible-text-v1'
  const manualText = (item: Row) => item.supportState !== 'supported' && item.allowedTemplates?.includes(templateId)
  const addable = (item: Row) => !item.alreadyAdded && (item.supportState === 'supported' || manualText(item))
  const candidates = (preview?.items ?? []).filter(item =>
    (!kind || item.mediaKind === kind || (kind === 'text' && manualText(item))) &&
    (!onlyAddable || addable(item)))
  const protocols = [...new Set(candidates.flatMap(item => item.protocolLabel ? [item.protocolLabel] : []))].sort()
  const items = candidates.filter(item =>
    (!protocol || item.protocolLabel === protocol) &&
    `${item.displayName} ${item.upstreamModel}`.toLowerCase().includes(search.trim().toLowerCase()))
  // A bare ID needs an explicit per-model choice. Bulk selection never infers its modality.
  const batch = items.filter(item => addable(item) && !manualText(item))
  const templates = Object.fromEntries((preview?.items ?? [])
    .filter(item => selected.has(item.id) && manualText(item)).map(item => [item.id, templateId]))
  const close = () => {
    if (!submitting.current) onClose()
  }
  const submit = async () => {
    if (!preview || !selected.size || submitting.current) return
    submitting.current = true
    const operationNotifications = captureNotificationOperation?.()
    const result = await settings.run(
      () =>
        publicApi.addSelectedProviderModels({
          providerInstallationId: installationId,
          previewToken: preview.previewToken,
          selectedModelIds: [...selected],
          selectedTemplates: templates,
        }),
      copy.addSelected,
      operationNotifications ? { onError: operationNotifications.showError } : undefined,
    )
    submitting.current = false
    if (result) onClose()
  }
  return (
    <ModalSurface
      portal
      open
      labelledBy={titleId}
      backdropClassName="settings-dialog-backdrop"
      surfaceClassName="settings-dialog settings-model-dialog settings-preview-dialog"
      onClose={close}
    >
      <header className="settings-dialog-header">
        <h3 id={titleId}>
          {copy.syncModels} · {settings.installations.find((item) => item.id === installationId)?.label}
        </h3>
        <button
          className="icon-button"
          aria-label={copy.cancelEdit}
          disabled={settings.busy}
          onClick={close}
          type="button"
        >
          <X size={16} />
        </button>
      </header>
      <div className="settings-dialog-body">
        {preview?.state === 'partial' ? (
          <output role="alert">{providerSettingsErrorMessage(new Error(preview.reasonCodes[0]), copy)}</output>
        ) : null}
        {loading ? (
          <output>{copy.loading}</output>
        ) : failed || preview?.state === 'failed' ? (
          <output role="alert">
            {failed ?? providerSettingsErrorMessage(new Error(preview?.reasonCodes[0]), copy)}
          </output>
        ) : (
          <>
            <div className="settings-model-toolbar">
              <input
                aria-label={copy.searchModels}
                type="search"
                placeholder={copy.searchModels}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <SelectMenu
                ariaLabel={copy.mediaType}
                value={kind}
                onChange={value => { setKind(value); setProtocol('') }}
                options={[
                  { label: copy.allMediaTypes, value: '' },
                  ...Object.entries(copy.mediaKinds).map(([value, label]) => ({ value, label })),
                ]}
              />
              {protocols.length > 0 && <SelectMenu
                ariaLabel={copy.manualTemplate} value={protocol} onChange={setProtocol}
                options={[{ value: '', label: language === 'zh' ? '全部协议' : 'All protocols' },
                  ...protocols.map(value => ({ value, label: value }))]}
              />}
              <label>
                <input
                  type="checkbox"
                  checked={onlyAddable}
                  onChange={(event) => { setOnlyAddable(event.target.checked); setProtocol('') }}
                />{' '}
                {copy.onlyAddable}
              </label>
              <button
                type="button"
                className="secondary-button"
                disabled={settings.busy || !batch.length}
                onClick={() => setSelected(new Set([...selected, ...batch.map((item) => item.id)]))}
              >
                {batch.length === items.length ? copy.selectFiltered : language === 'zh' ? `选择已匹配项（${batch.length}）` : `Select matched models (${batch.length})`}
              </button>
            </div>
            <output className="settings-field-help">
              {[...new Set(preview?.items.map(item => copy.modelSources[item.catalogSource]))].join(' / ')} · {items.length} / {preview?.items.length ?? 0}
              {language === 'zh' ? ' · 仅预览，未验证账号权限或生成效果' : ' · Preview only. Access and generation are unverified.'}
            </output>
            <div className="settings-preview-list">
              {items.length === 0 ? (
                <output>
                  {kind === 'audio' &&
                  definition?.id === 'volcengine' &&
                  !settings.installations.find((item) => item.id === installationId)?.mediaKinds.includes('audio') ? (
                    <>
                      {language === 'zh'
                        ? '当前连接为 Ark，音频生成需配置 Seed Audio 服务。'
                        : 'This is an Ark connection. Configure Seed Audio for audio generation.'}
                      {onConfigureSeedAudio ? (
                        <button type="button" className="secondary-button" onClick={onConfigureSeedAudio}>
                          {language === 'zh' ? '配置音频服务' : 'Configure audio service'}
                        </button>
                      ) : null}
                    </>
                  ) : !kind && !search.trim() && preview?.items.length === 0 ? (
                    providerSettingsErrorMessage('provider_model_catalog_empty', copy)
                  ) : (
                    onlyAddable && !search.trim()
                      ? language === 'zh' ? '当前没有可添加的模型。取消「只看可添加项」可查看已添加项和不匹配的原因。'
                        : 'No models to add. Clear “Only addable models” to see existing models and incompatibilities.'
                      : copy.noModels
                  )}
                </output>
              ) : (
                items.map(item => {
                  const suffix = item.protocolLabel && ' · ' + item.protocolLabel
                  const name = suffix && item.displayName.endsWith(suffix) ? item.displayName.slice(0, -suffix.length) : item.displayName
                  const reason = item.alreadyAdded ? copy.alreadyAdded : !addable(item)
                    ? item.reasonCode ? providerSettingsErrorMessage(item.reasonCode, copy) : copy.candidateActivationUnavailable
                    : undefined
                  const title = [...new Set([name, item.upstreamModel, item.protocolLabel, reason].filter(Boolean))].join(' · ')
                  return (
                    <label className="settings-preview-row" key={item.id} title={title}>
                      <input
                        aria-label={`${manualText(item) ? copy.compatibleText : copy.selectModels}: ${name}`}
                        aria-description={title}
                        type="checkbox"
                        checked={selected.has(item.id)}
                        disabled={!addable(item) || settings.busy}
                        onChange={(event) => {
                          const next = new Set(selected)
                          if (event.target.checked) next.add(item.id)
                          else next.delete(item.id)
                          setSelected(next)
                        }}
                      />
                      <strong>{name}</strong>
                      {manualText(item) && !reason && <small>{language === 'zh' ? '按文本模型添加' : 'Add as text'}</small>}
                    </label>
                  )
                })
              )}
            </div>
          </>
        )}
        {!loading && hasReadFailure ? (
          <div className="settings-form-actions settings-preview-recovery">
            <button
              className="secondary-button"
              disabled={settings.busy}
              onClick={() => setReadAttempt((current) => current + 1)}
              type="button"
            >
              {copy.retry}
            </button>
            {onOpenNetworkSettings && isNetworkSettingsError(recoveryReason) ? (
              <button
                className="secondary-button"
                disabled={settings.busy}
                onClick={() => {
                  if (!submitting.current) onOpenNetworkSettings()
                }}
                type="button"
              >
                {copy.openNetworkSettings}
              </button>
            ) : null}
          </div>
        ) : null}
        {settings.operationError ? <output role="alert">{settings.operationError}</output> : null}
      </div>
      <footer className="settings-dialog-footer">
        <span>{copy.selectedModels(selected.size)}</span>
        {selected.size > 0 && <button className="secondary-button" type="button" disabled={settings.busy}
          onClick={() => setSelected(new Set())}>{language === 'zh' ? '清空选择' : 'Clear selection'}</button>}
        <button className="secondary-button" disabled={settings.busy} onClick={close} type="button">
          {copy.cancelEdit}
        </button>
        <button
          className="primary-button"
          disabled={settings.busy || !selected.size}
          onClick={() => void submit()}
          type="button"
        >
          <span className="action-label">{settings.busy ? copy.loading : copy.addSelected}</span>
        </button>
      </footer>
    </ModalSurface>
  )
}

export function ProviderManualModelDialog({
  copy,
  publicApi,
  settings,
  installationId,
  onClose,
  captureNotificationOperation,
}: Props) {
  const titleId = useId()
  const notificationOwnerId = useId()
  const modelInputRef = useRef<HTMLInputElement>(null)
  const [providerId, setProviderId] = useState(
    installationId || settings.installations.find((item) => item.enabled)?.id || '',
  )
  const [modelId, setModelId] = useState('')
  const [modelTouched, setModelTouched] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [template, setTemplate] = useState('')
  const installation = settings.installations.find((item) => item.id === providerId)
  const definition = settings.definitions.find((item) => item.id === installation?.providerDefinitionId)
  const manualTemplates = (definition?.manualTemplates ?? []).filter(
    (item) =>
      item.upstreamModelIds?.includes(modelId.trim()) ||
      (item.id === 'openai-compatible-text-v1' &&
        ['openai-compatible', 'third-party-compatible'].includes(definition?.id ?? '') &&
        !definition?.manualTemplates?.some(
          (entry) => entry.mediaKind !== 'text' && entry.upstreamModelIds?.includes(modelId.trim()),
        )),
  )
  const close = () => {
    if (!settings.busy) onClose()
  }
  const submit = async () => {
    setModelTouched(true)
    if (!providerId || !modelId.trim() || settings.busy) return
    const operationNotifications = captureNotificationOperation?.()
    const result = await settings.run(
      () =>
        publicApi.addManagedModel({
          installationId: providerId,
          upstreamModel: modelId.trim(),
          ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
          ...(manualTemplates.some((item) => item.id === template) ? { templateId: template } : {}),
        }),
      copy.addModel,
      operationNotifications ? { onError: operationNotifications.showError } : undefined,
    )
    if (result !== undefined) onClose()
  }
  return (
    <ModalSurface
      portal
      open
      labelledBy={titleId}
      initialFocusRef={modelInputRef}
      backdropClassName="settings-dialog-backdrop"
      surfaceClassName="settings-dialog"
      notificationOwnerId={notificationOwnerId}
      onClose={close}
    >
      <header className="settings-dialog-header">
        <h3 id={titleId}>{copy.addModel}</h3>
        <button
          className="icon-button"
          aria-label={copy.cancelEdit}
          disabled={settings.busy}
          onClick={close}
          type="button"
        >
          <X size={16} />
        </button>
      </header>
      <form
        className="media-model-manual-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="settings-dialog-body settings-provider-fields">
          <div className="field settings-field">
            <span>{copy.providerConfigurations}</span>
            <SelectMenu
              ariaLabel={copy.providerConfigurations}
              disabled={settings.busy || Boolean(installationId)}
              value={providerId}
              onChange={(value) => {
                setProviderId(value)
                setTemplate('')
              }}
              options={settings.installations
                .filter((item) => item.enabled)
                .map((item) => ({ value: item.id, label: item.label }))}
            />
          </div>
          {manualTemplates.length ? (
            <div className="field settings-field">
              <span>{copy.manualTemplate}</span>
              <SelectMenu
                ariaLabel={copy.manualTemplate}
                disabled={settings.busy}
                value={template}
                onChange={setTemplate}
                options={[
                  { value: '', label: copy.reviewedModel },
                  ...manualTemplates.map((item) => ({
                    value: item.id,
                    label:
                      item.id === 'openai-compatible-text-v1'
                        ? copy.compatibleText
                        : `${copy.mediaKinds[item.mediaKind]} · ${item.labelKey.replace(/^model\./, '').replace(/\.label$/, '')}`,
                  })),
                ]}
              />
            </div>
          ) : null}
          {template === 'openai-compatible-text-v1' ? <small>{copy.compatibleTextUnverified}</small> : null}
          <label className="field settings-field">
            <span>{copy.modelId} *</span>
            <div className="settings-input-group">
              <input
                ref={modelInputRef}
                aria-invalid={(modelTouched && !modelId.trim()) || undefined}
                aria-describedby={`${titleId}-model-help`}
                onBlur={() => setModelTouched(true)}
                aria-label={copy.modelId}
                name="upstream-model"
                autoComplete="off"
                required
                disabled={settings.busy}
                value={modelId}
                onChange={(event) => {
                  setModelId(event.target.value)
                  setTemplate('')
                }}
              />
            </div>
            <small
              id={`${titleId}-model-help`}
              className={
                modelTouched && !modelId.trim() ? 'settings-field-help settings-field-error' : 'settings-field-help'
              }
            >
              {modelTouched && !modelId.trim() ? copy.enterRequired(copy.modelId) : copy.modelIdHint}
            </small>
          </label>
          <label className="field settings-field">
            <span>{copy.modelDisplayName}</span>
            <div className="settings-input-group">
              <input
                autoComplete="off"
                disabled={settings.busy}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
            </div>
          </label>

          {settings.operationError ? <output role="alert">{settings.operationError}</output> : null}
        </div>
        <footer className="settings-dialog-footer">
          <button className="secondary-button" disabled={settings.busy} onClick={close} type="button">
            {copy.cancelEdit}
          </button>
          <button className="primary-button" disabled={settings.busy || !providerId || !modelId.trim()} type="submit">
            <span className="action-label">{settings.busy ? copy.loading : copy.addModel}</span>
          </button>
        </footer>
      </form>
    </ModalSurface>
  )
}
