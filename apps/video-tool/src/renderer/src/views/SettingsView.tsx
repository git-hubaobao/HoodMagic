import type { InterfaceLanguage, VideoToolSettings } from '@hoodmagic/storage'
import { Boxes, Cloud, Globe2, ListChecks, ServerCog, SlidersHorizontal } from 'lucide-react'
import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CanonicalUsageClientError } from '../../../shared/ipc/canonicalUsage'
import type { VideoToolApi } from '../../../shared/video'
import { useUserPreferences } from '../app/UserPreferenceContext'
import type { NotificationCallbacks } from '../app/NotificationOwnership'
import { PopoverBoundaryProvider } from '../components/PopoverBoundaryContext'
import { GeneralSettings } from '../components/settings/GeneralSettings'
import { CreativeSettingsPanel } from '../features/creative/CreativeSettingsPanel'
import { GenerationStorageMaintenanceSettingsPanel } from '../components/settings/GenerationStorageMaintenanceSettingsPanel'
import { MediaCatalogSettings } from '../components/settings/MediaCatalogSettings'
import { NetworkSettingsPanel } from '../components/settings/NetworkSettingsPanel'
import { ObjectStorageSettings } from '../components/settings/ObjectStorageSettings'
import { useSettingsDraftSession } from '../components/settings/SettingsDraftContext'
import { ignoreSettingsSuccess, useSettingsNotifications } from '../components/settings/useSettingsNotifications'
import { CanonicalUsagePanel, type CanonicalUsagePanelProps } from '../features/usage/CanonicalUsagePanel'
import { getCopy } from '../i18n'

type SettingsViewProps = {
  api: VideoToolApi
  settings: VideoToolSettings
  language: InterfaceLanguage
  /** Retained for the outer settings contract; V4 media settings use their IPC service. */
  onSave: (settings: VideoToolSettings) => Promise<void>
  onObjectStorageSaved: (objectStorage: VideoToolSettings['objectStorage']) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  captureNotificationOperation?: () => NotificationCallbacks
  workspaceItems?: CanonicalUsagePanelProps['workspaceItems']
  onLocateSource?: (attemptId: string) => Promise<void>
  initialSection?: SettingsSection
  taskHistoryTarget?: CanonicalUsagePanelProps['initialTarget']
}

export type SettingsSection = 'assistant' | 'extensions' | 'animation' | 'general' | 'api' | 'models' | 'storage' | 'network' | 'diagnostics' | 'tasks' | 'usage'

export const SETTINGS_NAVIGATION = ['general', 'api', 'models', 'storage', 'assistant', 'extensions', 'animation', 'network', 'tasks'] as const

/** Keep legacy deep links readable without mounting removed settings pages. */
export const resolveSettingsSection = (section: SettingsSection): Exclude<SettingsSection, 'usage' | 'diagnostics'> =>
  section === 'diagnostics' ? 'general' : section === 'usage' ? 'tasks' : section

const cloneSettings = (settings: VideoToolSettings): VideoToolSettings =>
  JSON.parse(JSON.stringify(settings)) as VideoToolSettings

export function SettingsView({
  api,
  settings,
  language,
  onObjectStorageSaved,
  onError: reportError,
  captureNotificationOperation: captureOperation,
  workspaceItems = [],
  onLocateSource,
  initialSection = 'general',
  taskHistoryTarget,
}: SettingsViewProps): JSX.Element {
  const t = getCopy(language).settings
  const preferences = useUserPreferences()
  const owner = useMemo(() => ({
    showToast: ignoreSettingsSuccess,
    showError: reportError,
    captureErrorDismissal: () => ignoreSettingsSuccess,
  }), [reportError])
  const { showToast: onToast, showError: onError, captureNotificationOperation } =
    useSettingsNotifications(owner, captureOperation)
  const [draft, setDraft] = useState<VideoToolSettings>(() => cloneSettings(settings))
  const [selectedSection, setSelectedSection] = useState<SettingsSection>(() => resolveSettingsSection(initialSection))
  const contentRef = useRef<HTMLDivElement>(null)
  const lastCatalogSection = useRef<'api' | 'models'>(initialSection === 'models' ? 'models' : 'api')
  if (selectedSection === 'api' || selectedSection === 'models') lastCatalogSection.current = selectedSection
  const [networkOrigin, setNetworkOrigin] = useState<'api' | 'models'>()
  const visitedSections = useRef(new Set<SettingsSection>([resolveSettingsSection(initialSection)]))
  useEffect(() => {
    setSelectedSection(resolveSettingsSection(initialSection))
  }, [initialSection])
  visitedSections.current.add(selectedSection)
  const draftSession = useSettingsDraftSession()
  const [locatingSource, setLocatingSource] = useState(false)
  const locateSource = async (attemptId: string): Promise<void> => {
    if (!onLocateSource || locatingSource) return
    if (draftSession?.hasChanges || draftSession?.hasPendingSave) {
      throw new CanonicalUsageClientError(
        'settings_unsaved',
        'Save or discard settings before returning to the source.',
      )
    }
    setLocatingSource(true)
    try {
      await onLocateSource(attemptId)
    } finally {
      setLocatingSource(false)
    }
  }

  return (
    <div className="settings-layout settings-hub" inert={locatingSource} aria-busy={locatingSource}>
      <aside className="settings-nav">
        {SETTINGS_NAVIGATION.map(section => {
          const Icon = section === 'general' ? SlidersHorizontal : section === 'api' ? ServerCog : section === 'storage' ? Cloud : section === 'network' ? Globe2 : section === 'tasks' ? ListChecks : Boxes
          const label = section === 'general' ? t.general.title : section === 'api' ? t.providers : section === 'models' ? t.modelManagement : section === 'storage' ? t.storage : section === 'assistant' ? t.assistant : section === 'extensions' ? t.extensions : section === 'animation' ? t.animationEnvironment : section === 'network' ? t.network.nav : t.tasks
          return <button key={section} data-settings-section={section} aria-pressed={selectedSection === section} onClick={() => { if (section === 'network') setNetworkOrigin(undefined); setSelectedSection(section) }} type="button"><Icon aria-hidden="true" size={15} /><span className="selection-label">{label}</span></button>
        })}
      </aside>
      <PopoverBoundaryProvider boundaryRef={contentRef}>
      <div className="settings-content" ref={contentRef}>
        {(['assistant','extensions','animation'] as const).filter(section=>visitedSections.current.has(section)).map(section=><div className="settings-retained-section" key={section} hidden={selectedSection!==section} inert={selectedSection!==section}><CreativeSettingsPanel api={api} language={language} section={section} onError={onError}/></div>)}
        <div className="settings-retained-section" hidden={selectedSection !== 'general'} inert={selectedSection !== 'general'}>
          <GeneralSettings
            settings={settings}
            language={language}
            {...(preferences
              ? {
                  onChange: (patch: import('@hoodmagic/storage').UserPreferencePatch) =>
                    void preferences.patchSettings(patch, { onError, onToast }),
                  failedPreferences: preferences.failedPreferences,
                  retryingPreferences: preferences.retryingPreferences,
                  onRetryPreferences: () => preferences.retryPreferences({ onError, onToast }),
                }
              : {})}
          />
        </div>
        {visitedSections.current.has('api') || visitedSections.current.has('models') ? (
          <div className="settings-retained-section" hidden={selectedSection !== 'api' && selectedSection !== 'models'} inert={selectedSection !== 'api' && selectedSection !== 'models'}>
            <MediaCatalogSettings
              api={api}
              language={language}
              onError={onError}
              captureNotificationOperation={captureNotificationOperation}
              onToast={onToast}
              onOpenNetworkSettings={() => {
                setNetworkOrigin(lastCatalogSection.current)
                setSelectedSection('network')
              }}
              section={lastCatalogSection.current === 'api' ? 'providers' : 'models'}
            />
          </div>
        ) : null}
        {visitedSections.current.has('storage') ? (
          <div className="settings-retained-section" hidden={selectedSection !== 'storage'} inert={selectedSection !== 'storage'}>
            <ObjectStorageSettings
              api={api}
              initialConfig={draft.objectStorage}
              language={language}
              onError={onError}
              onSaved={(objectStorage) => {
                setDraft((current) => ({ ...current, objectStorage }))
                onObjectStorageSaved(objectStorage)
              }}
              onToast={onToast}
            />
            <GenerationStorageMaintenanceSettingsPanel
              api={api}
              language={language}
              onError={onError}
              onToast={onToast}
            />
          </div>
        ) : null}
        {visitedSections.current.has('network') ? (
          <div className="settings-retained-section" hidden={selectedSection !== 'network'} inert={selectedSection !== 'network'}>
            <NetworkSettingsPanel
              api={api}
              language={language}
              enabled={selectedSection === 'network'}
              onError={onError}
              onToast={onToast}
              {...(networkOrigin ? { onReturnToProviderSettings: () => setSelectedSection(networkOrigin) } : {})}
            />
          </div>
        ) : null}
        {(['tasks'] as const).map((section) =>
          visitedSections.current.has(section) ? (
            <div key={section} className="settings-retained-section" hidden={selectedSection !== section} inert={selectedSection !== section}>
              <CanonicalUsagePanel
                api={api}
                language={language}
                mode={section}
                enabled={selectedSection === section}
                {...(section === 'tasks' && taskHistoryTarget ? { initialTarget: taskHistoryTarget } : {})}
                workspaceItems={workspaceItems}
                {...(onLocateSource ? { onLocateSource: locateSource } : {})}
              />
            </div>
          ) : null,
        )}
      </div>
      </PopoverBoundaryProvider>
    </div>
  )
}
