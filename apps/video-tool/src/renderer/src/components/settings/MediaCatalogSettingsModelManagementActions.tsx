import { Pencil, Power, RotateCcw, Star, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { ModalSurface } from '../ModalSurface'
import type { MediaCatalogCopy } from './mediaCatalogSettingsCopy'
import type { ProviderInstallationSettingsApi, ProviderMediaKind } from './ProviderInstallationSettingsContracts'
import { providerSettingsErrorMessage } from './providerSettingsErrors'
import type { useProviderInstallationSettings } from './useProviderInstallationSettings'

type ManagedModel = ReturnType<typeof useProviderInstallationSettings>['models'][number]

type BatchActionsProps = Readonly<{
  allSelectableSelected: boolean
  busy: boolean
  copy: MediaCatalogCopy
  onDisable: () => void
  onEnable: () => void
  onRemove: () => void
  onToggleAll: () => void
  selectableCount: number
  selectedCount: number
  selectedDeleteCount: number
  selectedToggleCount: number
}>

type ModelRowProps = Readonly<{
  busy: boolean
  copy: MediaCatalogCopy
  model: ManagedModel
  onSelectedChange: (modelConfigId: string) => void
  publicApi: ProviderInstallationSettingsApi
  selected: boolean
  hideSelection?: boolean
  settings: ReturnType<typeof useProviderInstallationSettings>
}>

const canSetDefault = (model: ManagedModel): model is ManagedModel & { mediaKind: ProviderMediaKind } =>
  model.lifecycle === 'managed' &&
  model.mediaKind !== 'unclassified' &&
  model.enabled &&
  model.availability === 'available' &&
  model.runtimeReadiness === 'ready'

export const canToggleManagedModel = (model: ManagedModel): boolean =>
  model.lifecycle === 'managed' && (model.availability === 'available' || model.availability === 'disabled')

export function MediaCatalogSettingsModelBatchActions({
  allSelectableSelected,
  busy,
  copy,
  onDisable,
  onEnable,
  onRemove,
  onToggleAll,
  selectableCount,
  selectedCount,
  selectedDeleteCount,
  selectedToggleCount,
}: BatchActionsProps) {
  return (
    <div className="media-catalog-toolbar media-model-batch-toolbar">
      <label className="media-model-selection">
        <input
          aria-label={copy.selectModels}
          checked={allSelectableSelected}
          disabled={busy || selectableCount === 0}
          onChange={onToggleAll}
          type="checkbox"
        />
        <span>{copy.selectedModels(selectedCount)}</span>
      </label>
      <div className="media-catalog-actions">
        <button
          className="secondary-button"
          disabled={busy || selectedToggleCount === 0}
          onClick={onEnable}
          type="button"
        >
          <Power aria-hidden="true" size={14} /> {copy.enableSelectedModels}
        </button>
        <button
          className="secondary-button"
          disabled={busy || selectedToggleCount === 0}
          onClick={onDisable}
          type="button"
        >
          <Power aria-hidden="true" size={14} /> {copy.disableSelectedModels}
        </button>
        <button
          className="secondary-button"
          disabled={busy || selectedDeleteCount === 0}
          onClick={onRemove}
          type="button"
        >
          <Trash2 aria-hidden="true" size={14} /> {copy.deleteSelectedModels}
        </button>
      </div>
    </div>
  )
}

export function MediaCatalogSettingsModelRow({
  busy,
  copy,
  model,
  onSelectedChange,
  publicApi,
  selected,
  hideSelection,
  settings,
}: ModelRowProps) {
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState(model.label)
  const toggleAllowed = canToggleManagedModel(model)
  const defaultAllowed = canSetDefault(model)
  const removed = model.lifecycle === 'removed'
  const textCompatibility = model.textExecution?.verification === 'succeeded'
    ? copy.compatibleTextVerified : copy.compatibleTextUnverified

  return (
    <>
      <article className={`media-model-row${selected ? ' is-selected' : ''}`}>
        {!hideSelection ? (
          <label className="media-model-checkbox">
            <input
              aria-label={`${copy.selectModels}: ${model.label}`}
              checked={selected}
              disabled={busy || removed}
              onChange={() => onSelectedChange(model.id)}
              type="checkbox"
            />
          </label>
        ) : null}
        <div className="media-model-select">
          <div className="media-model-title-line">
            <strong title={model.label}>{model.label}</strong>
            <span className="media-model-status">{copy.modelAvailability[model.availability]}</span>
            {model.textCompatibility ? <span className="media-model-status">{textCompatibility}</span> : null}
          </div>
          <div className="media-model-secondary-line">
            <details className="media-model-id-details">
              <summary aria-label={`${copy.viewModelDetails}: ${model.label}`} title={model.upstreamModel}>
                {model.upstreamModel}
              </summary>
              <div className="media-model-detail-content">
                <code>{model.upstreamModel}</code>
                <span>
                  {copy.modelLifecycles[model.lifecycle]} · {copy.modelSources[model.catalogSource]} ·{' '}
                  {model.textCompatibility ? textCompatibility : copy.modelSupportStates[model.supportState]}
                </span>
                {model.textExecution ? (
                  <>
                    <span>{copy.textExecutionProtocol}: {model.textExecution.protocol === 'responses' ? 'Responses' : 'Chat Completions'} · {model.textExecution.tokenParameter}</span>
                    <span>{copy.textExecutionRecent}: {copy.textExecutionStates[model.textExecution.verification]}{model.textExecution.lastExecution ? ` · ${model.textExecution.lastExecution.completedAt}` : ''}</span>
                  </>
                ) : null}
                {model.surfaces?.length ? (
                  <span>{model.surfaces.map((surface) => (surface === 'chat' ? 'Chat' : 'Canvas')).join(' / ')}</span>
                ) : null}
              </div>
            </details>
            {!hideSelection ? <span title={model.providerLabel}>{model.providerLabel}</span> : null}
            <span>
              {model.mediaKind === 'unclassified' ? copy.unclassifiedMediaKind : copy.mediaKinds[model.mediaKind]}
            </span>
          </div>
          {model.reasonCode ? <small>{providerSettingsErrorMessage(new Error(model.reasonCode), copy)}</small> : null}
          {model.lifecycle === 'candidate' ? (
            <span className="media-model-unavailable">{copy.candidateActivationUnavailable}</span>
          ) : null}
        </div>
        <div className="media-model-actions">
          {removed ? (
            <button
              aria-label={`${copy.restoreModel}: ${model.label}`}
              className="icon-button"
              disabled={busy}
              onClick={() =>
                void settings.run(() => publicApi.restoreManagedModel({ modelConfigId: model.id }), copy.restoreModel)
              }
              title={copy.restoreModel}
              type="button"
            >
              <RotateCcw aria-hidden="true" size={14} />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="icon-button"
                disabled={busy}
                aria-label={`${copy.modelDisplayName}: ${model.label}`}
                title={copy.modelDisplayName}
                onClick={() => {
                  setNameDraft(model.label)
                  setRenaming(true)
                }}
              >
                <Pencil size={14} />
              </button>
              <button
                aria-label={model.enabled ? copy.disableModel : copy.enableModel}
                className="icon-button"
                disabled={busy || !toggleAllowed}
                onClick={() =>
                  void settings.run(() =>
                    publicApi.setManagedModelEnabled({ enabled: !model.enabled, modelConfigId: model.id }),
                  )
                }
                title={
                  toggleAllowed
                    ? model.enabled
                      ? copy.disableModel
                      : copy.enableModel
                    : copy.candidateActivationUnavailable
                }
                type="button"
              >
                <Power aria-hidden="true" size={14} />
              </button>
              <button
                aria-label={`${copy.removeModel}: ${model.label}`}
                className="icon-button"
                disabled={busy || settings.removingModelIds.has(model.id)}
                onClick={() => void settings.runModelRemoval([model.id], () => publicApi.removeManagedModel({ modelConfigId: model.id }))}
                title={copy.removeModel}
                type="button"
              >
                <Trash2 aria-hidden="true" size={14} />
              </button>
              <button
                aria-label={model.isDefault ? copy.defaultModel : copy.setDefaultModel}
                className="icon-button"
                disabled={busy || model.isDefault || !defaultAllowed}
                onClick={() =>
                  defaultAllowed
                    ? void settings.run(
                        () =>
                          publicApi.setDefaultManagedModel({
                            mediaKind: model.mediaKind,
                            ...(model.audioIntent ? { audioIntent: model.audioIntent } : {}),
                            modelConfigId: model.id,
                          }),
                        copy.setDefaultModel,
                      )
                    : undefined
                }
                title={model.isDefault ? copy.defaultModel : copy.setDefaultModel}
                type="button"
              >
                <Star aria-hidden="true" fill={model.isDefault ? 'currentColor' : 'none'} size={14} />
              </button>
            </>
          )}
        </div>
      </article>
      {renaming ? (
        <ModalSurface
          open
          labelledBy={`model-rename-${model.id}`}
          backdropClassName="settings-dialog-backdrop"
          surfaceClassName="settings-dialog"
          onClose={() => {
            if (!busy) setRenaming(false)
          }}
        >
          <header className="settings-dialog-header">
            <h3 id={`model-rename-${model.id}`}>{copy.modelDisplayName}</h3>
            <button type="button" className="icon-button" aria-label={copy.cancelEdit} disabled={busy} onClick={() => setRenaming(false)}><X size={18} aria-hidden="true" /></button>
          </header>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (nameDraft.trim() && !busy)
                void settings
                  .run(() => publicApi.renameManagedModel({ modelConfigId: model.id, displayName: nameDraft.trim() }))
                  .then((result) => {
                    if (result !== undefined) setRenaming(false)
                  })
            }}
          >
            <div className="settings-dialog-body settings-provider-fields">
              <label className="field">
                <span>{copy.modelDisplayName}</span>
                <input
                  required
                  disabled={busy}
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                />
              </label>
              {settings.operationError ? <output role="alert">{settings.operationError}</output> : null}
            </div>
            <footer className="settings-dialog-footer">
              <button type="button" className="secondary-button" disabled={busy} onClick={() => setRenaming(false)}>
                {copy.cancelEdit}
              </button>
              <button type="submit" className="primary-button" disabled={busy || !nameDraft.trim()}><span className="action-label">
                {copy.saveName}
              </span></button>
            </footer>
          </form>
        </ModalSurface>
      ) : null}
    </>
  )
}
