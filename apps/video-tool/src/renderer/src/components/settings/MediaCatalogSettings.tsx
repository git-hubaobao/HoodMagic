import { RefreshCw } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useId, useMemo, useState } from 'react'

import type { MediaCatalogSettingsProps } from './MediaCatalogSettingsContracts'
import { MediaCatalogSettingsModelManagement } from './MediaCatalogSettingsModelManagement'
import { getMediaCatalogCopy } from './mediaCatalogSettingsCopy'
import { ProviderInstallationEditor } from './ProviderInstallationEditor'
import { createProviderInstallationSettingsApi } from './ProviderInstallationSettingsContracts'
import { isNetworkSettingsError } from './providerSettingsErrors'
import { useProviderInstallationSettings } from './useProviderInstallationSettings'
import { VoiceResourceSettings } from './VoiceResourceSettings'

export function MediaCatalogSettings({
  api,
  language,
  section,
  onError,
  onToast,
  captureNotificationOperation,
  onOpenNetworkSettings,
  onSectionChange,
}: MediaCatalogSettingsProps): JSX.Element {
  const [localSection, setLocalSection] = useState(section)
  useEffect(() => setLocalSection(section), [section])
  const activeSection = onSectionChange ? section : localSection
  const navigate = (target: 'providers' | 'models') => {
    if (onSectionChange) onSectionChange(target)
    else setLocalSection(target)
    requestAnimationFrame(() => document.getElementById(headingId)?.focus())
  }
  const copy = useMemo(() => getMediaCatalogCopy(language), [language])
  const publicApi = useMemo(() => createProviderInstallationSettingsApi(api, language), [api, language])
  const settings = useProviderInstallationSettings({ api: publicApi, copy, onError, onToast })
  const [voiceModels, setVoiceModels] = useState<readonly Readonly<{ id: string; label: string; supportsVoiceClone: boolean }>[]>([])
  useEffect(() => {
    let current = true
    if (!settings.initialized || typeof api.listProviderRuntimeCatalog !== 'function') return
    void api.listProviderRuntimeCatalog().then(catalog => {
      if (current) setVoiceModels(catalog.models.flatMap(model => model.mediaKind === 'audio' && model.readiness === 'ready' && (model.capabilities.canListVoices || model.capabilities.supportsVoiceClone || model.capabilities.supportsVoiceDesign) ? [{ id: model.modelConfigId, label: `${model.display.groupLabel} · ${model.display.modelLabel}`, supportsVoiceClone: model.capabilities.supportsVoiceClone === true }] : []))
    }).catch(() => { if (current) setVoiceModels([]) })
    return () => { current = false }
  }, [api, settings.initialized, settings.models])
  const headingId = useId()
  const heading = activeSection === 'providers' ? copy.providers : copy.modelManagement
  const sectionError =
    activeSection === 'providers'
      ? (settings.loadErrors.definitions ?? settings.loadErrors.installations)
      : settings.loadErrors.models

  return (
    <section
      aria-busy={settings.busy || settings.loading}
      aria-labelledby={headingId}
      className="panel settings-panel media-catalog-settings"
    >
      <header className="settings-panel-heading">
        <div>
          <h2 id={headingId} tabIndex={-1}>{heading}</h2>
          <p>{activeSection === 'providers' ? copy.providerHint : copy.modelHint}</p>
        </div>
        <button
          aria-label={copy.refresh}
          className="icon-button"
          disabled={settings.busy || settings.loading}
          onClick={() => void settings.refresh()}
          title={copy.refresh}
          type="button"
        >
          <RefreshCw aria-hidden="true" size={14} />
        </button>
      </header>
      {settings.loading ? <output aria-live="polite">{copy.loading}</output> : null}
      {!settings.loading && sectionError ? <p role="alert">{sectionError}</p> : null}
      {settings.operationError ? (
        <div className="settings-operation-error">
          <p role="alert">{settings.operationError}</p>
          {onOpenNetworkSettings && isNetworkSettingsError(settings.operationErrorCode) ? (
            <button className="secondary-button" onClick={onOpenNetworkSettings} type="button">
              {copy.openNetworkSettings}
            </button>
          ) : null}
        </div>
      ) : null}
      {settings.initialized ? (
        <div className="settings-retained-section" hidden={activeSection !== 'providers'}>
          <ProviderInstallationEditor
            language={language}
            copy={copy}
            publicApi={publicApi}
            settings={settings}
            preferenceApi={api}
            onChooseDefaults={() => navigate('models')}
            onOrderError={onError}
            {...(captureNotificationOperation ? { captureNotificationOperation } : {})}
            {...(onOpenNetworkSettings ? { onOpenNetworkSettings } : {})}
          />
        </div>
      ) : null}
      {settings.initialized && activeSection === 'models' ? (
        <div className="settings-model-management-body">
          <MediaCatalogSettingsModelManagement
            assistantApi={api}
            copy={copy}
            publicApi={publicApi}
            settings={settings}
            onConfigure={() => navigate('providers')}
            language={language}
            {...(captureNotificationOperation ? { captureNotificationOperation } : {})}
          />
          {voiceModels.length ? (
            <VoiceResourceSettings
              api={api}
              language={language}
              models={voiceModels}
              onChanged={settings.refresh}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

export type { MediaCatalogSettingsProps }
