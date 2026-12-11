import { Plus } from 'lucide-react'
import { useId, useMemo, useState } from 'react'

import type { NotificationCallbacks } from '../../app/NotificationOwnership'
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
  onConfigure(): void
  copy: MediaCatalogCopy
  publicApi: ProviderInstallationSettingsApi
  settings: ReturnType<typeof useProviderInstallationSettings>
  captureNotificationOperation?: () => NotificationCallbacks
}>

export function MediaCatalogSettingsModelManagement({
  copy,
  publicApi,
  settings,
  onConfigure,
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

  const models = useMemo(
    () =>
      settings.models.filter(
        (model) =>
          (!providerFilter || model.installationId === providerFilter) &&
          (!kindFilter || model.mediaKind === kindFilter) &&
          (!statusFilter || model.availability === statusFilter) &&
          (!lifecycleFilter || model.lifecycle === lifecycleFilter) &&
          (!search.trim() ||
            `${model.label} ${model.upstreamModel} ${model.providerLabel}`
              .toLowerCase()
              .includes(search.trim().toLowerCase())),
      ),
    [kindFilter, lifecycleFilter, providerFilter, search, settings.models, statusFilter],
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
    void settings.run(action, successMessage).then((result) => {
      if (result !== undefined) setSelectedIds(new Set())
    })
  }

  if (settings.installations.length === 0)
    return (
      <section className="media-model-empty-state" aria-label={copy.modelList}>
        <h3>{copy.noAddedModels}</h3>
        <p>{copy.addModelHint}</p>
        <button type="button" className="secondary-button" onClick={onConfigure}>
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
                    { value: '', label: copy.noDefault },
                    ...candidates.map((model) => ({
                      value: model.id,
                      label: `${model.label} · ${model.providerLabel}`,
                    })),
                    ...(current && !candidates.some((model) => model.id === current.id)
                      ? [{ value: current.id, label: `${current.label} · ${copy.unavailable}` }]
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
              <p>{settings.models.length === 0 ? copy.noAddedModels : copy.noMatchingModels}</p>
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
