import { Plus } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'

import type { CreativeApi } from '../../../../shared/creative/contracts'
import { readCreativeReadinessResult } from '../../features/creative/CreativeReadinessReader'
import type { NotificationCallbacks } from '../../app/NotificationOwnership'
import { modelMenuLabels } from '../modelMenuLabels'
import { SelectMenu } from '../SelectMenu'
import {
  canToggleManagedModel,
  MediaCatalogSettingsModelBatchActions,
  MediaCatalogSettingsModelRow,
} from './MediaCatalogSettingsModelManagementActions'
import { MediaCatalogSettingsModelFilters } from './MediaCatalogSettingsModelManagementFilters'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import type {
  ManagedModelAvailability,
  ManagedModelLifecycle,
  ManagedModelMediaKind,
  ProviderInstallationSettingsApi,
} from './ProviderInstallationSettingsContracts'
import { ProviderManualModelDialog } from './ProviderModelDialogs'
import type { useProviderInstallationSettings } from './useProviderInstallationSettings'

type Props = Readonly<{
  assistantApi: Pick<CreativeApi, 'creative'>
  language?: 'zh' | 'en'
  onConfigure(): void
  copy: MediaCatalogCopy
  publicApi: ProviderInstallationSettingsApi
  settings: ReturnType<typeof useProviderInstallationSettings>
  captureNotificationOperation?: () => NotificationCallbacks
}>

export function MediaCatalogSettingsModelManagement({
  copy,
  assistantApi,
  publicApi,
  settings,
  onConfigure,
  language = 'zh',
  captureNotificationOperation,
}: Props) {
  const [providerFilter, setProviderFilter] = useState('')
  const [kindFilter, setKindFilter] = useState<ManagedModelMediaKind | ''>('')
  const [statusFilter, setStatusFilter] = useState<ManagedModelAvailability | ''>('')
  const [lifecycleFilter, setLifecycleFilter] = useState<ManagedModelLifecycle | ''>('managed')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [manualAddOpen, setManualAddOpen] = useState(false)
  const defaultFieldId = useId()

  const [verifiedOnly, setVerifiedOnly] = useState(false)
  const [verification, setVerification] = useState<{
    source: typeof settings.models
    ids?: ReadonlySet<string>
  }>()
  useEffect(() => {
    if (!verifiedOnly) { setVerification(undefined); return }
    let active = true
    const source = settings.models
    async function readVerifiedModels() {
      try {
        const status = readCreativeReadinessResult(await assistantApi.creative({ type: 'readiness' }))
        if (!status) throw new Error('Assistant model status unavailable')
        const ids = new Set(status.models.filter(model => model.state === 'ready').map(model => model.modelConfigId))
        if (active) setVerification({ source, ids })
      } catch {
        if (active) setVerification({ source })
      }
    }
    void readVerifiedModels()
    return () => { active = false }
  }, [assistantApi, settings.models, verifiedOnly])
  const snapshot = verification?.source === settings.models ? verification : undefined
  const models = useMemo(
    () =>
      settings.models.filter(
        (model) =>
          (!verifiedOnly || (model.mediaKind === 'text' && model.enabled && model.lifecycle === 'managed' &&
            model.availability === 'available' && model.runtimeReadiness === 'ready' && snapshot?.ids?.has(model.id))) &&
          (!providerFilter || model.installationId === providerFilter) &&
          (!kindFilter || model.mediaKind === kindFilter) &&
          (!statusFilter || model.availability === statusFilter) &&
          (!lifecycleFilter || model.lifecycle === lifecycleFilter) &&
          (!search.trim() ||
            `${model.label} ${model.upstreamModel} ${model.providerLabel}`
              .toLowerCase()
              .includes(search.trim().toLowerCase())),
      ),
    [kindFilter, lifecycleFilter, providerFilter, search, settings.models, statusFilter, verifiedOnly, snapshot],
  )
  const selectedModels = useMemo(() => models.filter((model) => selectedIds.has(model.id)), [models, selectedIds])
  const selectableIds = useMemo(
    () => models.filter((model) => model.lifecycle !== 'removed').map((model) => model.id),
    [models],
  )
  const selectedToggleIds = useMemo(
    () => selectedModels.filter(canToggleManagedModel).map((model) => model.id),
    [selectedModels],
  )
  const selectedDeleteIds = useMemo(
    () => selectedModels.filter((model) => model.lifecycle !== 'removed').map((model) => model.id),
    [selectedModels],
  )
  const allSelectableSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id))
  const manualInstallations = useMemo(
    () => settings.installations.filter((installation) => installation.enabled),
    [settings.installations],
  )

  const toggleSelected = (modelConfigId: string): void => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(modelConfigId)) next.delete(modelConfigId)
      else next.add(modelConfigId)
      return next
    })
  }

  const toggleAll = (): void => {
    setSelectedIds((current) => {
      if (allSelectableSelected) {
        const next = new Set(current)
        for (const id of selectableIds) next.delete(id)
        return next
      }
      return new Set([...current, ...selectableIds])
    })
  }

  const runBatch = (action: () => Promise<void>, successMessage: string): void => {
    void settings.run(async () => { await action(); return true }, successMessage).then((result) => {
      if (result !== undefined) setSelectedIds(new Set())
    })
  }

  if (settings.installations.length === 0)
    return (
      <section className="media-model-empty-state" aria-label={copy.modelList}>
        <h3>{copy.noAddedModels}</h3>
        <p>{copy.addModelHint}</p>
        <button type="button" className="primary-button" onClick={onConfigure}>
          {copy.goToProviderSettings}
        </button>
      </section>
    )
  return (
    <>
      <section className="settings-default-models model-management-section" aria-label={copy.defaultModel}>
        <h3>{copy.defaultModel}</h3>
        <div className="settings-default-grid">
          {([
            { mediaKind: 'text' }, { mediaKind: 'image' }, { mediaKind: 'video' },
            { mediaKind: 'audio', audioIntent: 'speech' },
            { mediaKind: 'audio', audioIntent: 'music' },
          ] as const).map(({ mediaKind, ...mode }) => {
            const audioIntent = 'audioIntent' in mode ? mode.audioIntent : undefined
            const kind = audioIntent === 'music' ? 'music' : mediaKind
            const label = copy.defaultModelKinds[kind]
            const fieldId = `${defaultFieldId}-${kind}`
            const current = settings.models.find(
              (model) => model.mediaKind === mediaKind && model.audioIntent === audioIntent && model.isDefault,
            )
            const candidates = settings.models.filter(
              (model) =>
                model.mediaKind === mediaKind &&
                model.audioIntent === audioIntent &&
                model.lifecycle === 'managed' &&
                model.enabled &&
                model.runtimeReadiness === 'ready' &&
                model.availability === 'available',
            )
            const menuLabel = modelMenuLabels(candidates)
            return (
              <div className="field settings-default-row" key={audioIntent ?? mediaKind}>
                <label htmlFor={fieldId}>{label}</label>
                <SelectMenu
                  id={fieldId}
                  ariaLabel={`${copy.defaultModel}: ${label}`}
                  disabled={settings.busy}
                  value={current?.id ?? ''}
                  onChange={(modelConfigId) =>
                    void settings.run(() =>
                      publicApi.setDefaultManagedModel({
                        mediaKind, ...(audioIntent ? { audioIntent } : {}),
                        ...(modelConfigId ? { modelConfigId } : {}),
                      }),
                    )
                  }
                  options={[
                    { value: '', label: candidates.length ? (language === 'zh' ? '自动选择' : 'Automatic') : copy.noDefault },
                    ...candidates.map((model) => ({
                      value: model.id,
                      ...menuLabel(model),
                    })),
                    ...(current && !candidates.some((model) => model.id === current.id)
                      ? [{ value: current.id, label: current.label, disabled: true, disabledReason: copy.unavailable }]
                      : []),
                  ]}
                />
              </div>
            )
          })}
        </div>
      </section>
      <div className="model-management-section">
        <div className="media-model-section-heading">
          <h3>
            {copy.modelList} · {settings.models.filter((model) => model.lifecycle === 'managed').length}
          </h3>
          <button
            aria-expanded={manualAddOpen}
            className="secondary-button"
            disabled={settings.busy || manualInstallations.length === 0}
            onClick={() => setManualAddOpen(true)}
            title={copy.addModel}
            type="button"
          >
            <Plus aria-hidden="true" size={14} /> {copy.addModel}
          </button>
        </div>
        {settings.models.length > 0 ? (
          <MediaCatalogSettingsModelFilters
            copy={copy}
            installations={settings.installations}
            kindFilter={kindFilter}
            lifecycleFilter={lifecycleFilter}
            onKindFilterChange={setKindFilter}
            onLifecycleFilterChange={setLifecycleFilter}
            onProviderFilterChange={setProviderFilter}
            onSearchChange={setSearch}
            verifiedOnly={verifiedOnly}
            onVerifiedChange={setVerifiedOnly}
            verifiedLabel={language === 'zh' ? '仅显示已验证工具调用的模型' : 'Only models with verified tool calling'}
            onStatusFilterChange={setStatusFilter}
            providerFilter={providerFilter}
            search={search}
            statusFilter={statusFilter}
            busy={settings.busy}
          />
        ) : null}
        {selectedModels.length > 0 ? (
          <MediaCatalogSettingsModelBatchActions
            allSelectableSelected={allSelectableSelected}
            busy={settings.busy}
            copy={copy}
            onDisable={() =>
              runBatch(
                () => publicApi.setManagedModelsEnabled({ enabled: false, modelConfigIds: selectedToggleIds }),
                copy.disableSelectedModels,
              )
            }
            onEnable={() =>
              runBatch(
                () => publicApi.setManagedModelsEnabled({ enabled: true, modelConfigIds: selectedToggleIds }),
                copy.enableSelectedModels,
              )
            }
            onRemove={() =>
              void settings.runModelRemoval(selectedDeleteIds, () => publicApi.removeManagedModels({ modelConfigIds: selectedDeleteIds }))
                .then(removed => { if (removed) setSelectedIds(new Set()) })
            }
            onToggleAll={toggleAll}
            selectableCount={selectableIds.length}
            selectedCount={selectedModels.length}
            selectedDeleteCount={selectedDeleteIds.length}
            selectedToggleCount={selectedToggleIds.length}
          />
        ) : null}
        {manualAddOpen ? (
          <ProviderManualModelDialog
            copy={copy}
            publicApi={publicApi}
            settings={settings}
            installationId=""
            onClose={() => setManualAddOpen(false)}
            {...(captureNotificationOperation ? { captureNotificationOperation } : {})}
          />
        ) : null}
        <section aria-label={copy.modelList} aria-live="polite" className="media-model-list">
          {models.length === 0 ? (
            <div className="media-model-empty-state">
              {verifiedOnly && !snapshot ? <output>{copy.loading}</output>
                : verifiedOnly && !snapshot?.ids ? <p role="alert">{language === 'zh' ? '无法读取工具调用验证结果，请刷新。' : 'Could not read tool verification results. Refresh to retry.'}</p>
                : <p>{settings.models.length === 0 ? copy.noAddedModels : copy.noMatchingModels}</p>}
              {settings.models.length > 0 && (
                <button type="button" className="secondary-button" onClick={() => {
                  setVerifiedOnly(false)
                  setProviderFilter('')
                  setKindFilter('')
                  setStatusFilter('')
                  setLifecycleFilter('')
                  setSearch('')
                }}>{language === 'zh' ? '清除筛选' : 'Clear filters'}</button>
              )}
              {settings.models.length === 0 ? (
                <button type="button" className="secondary-button" onClick={onConfigure}>
                  {copy.goToProviderSettings}
                </button>
              ) : null}
            </div>
          ) : null}
          {models.map((model) => (
            <MediaCatalogSettingsModelRow
              busy={settings.busy}
              copy={copy}
              key={model.id}
              model={model}
              onSelectedChange={toggleSelected}
              publicApi={publicApi}
              selected={selectedIds.has(model.id)}
              settings={settings}
            />
          ))}
        </section>
      </div>
    </>
  )
}
