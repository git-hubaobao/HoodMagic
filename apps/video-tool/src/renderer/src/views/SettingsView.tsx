import { DiagnosticsSettingsPanel } from '../components/settings/DiagnosticsSettingsPanel'
import './workspace-settings.css'
import type { InterfaceLanguage, VideoToolSettings } from '@hoodmagic/storage'
import { Boxes, Cloud, Globe2, Keyboard, Info, Palette, ServerCog, SlidersHorizontal } from 'lucide-react'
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

export type SettingsSection = 'shortcuts' | 'creation' | 'assistant' | 'extensions' | 'animation' | 'general' | 'api' | 'models' | 'storage' | 'network' | 'diagnostics' | 'tasks' | 'usage'

export const SETTINGS_NAVIGATION = ['general','creation','api','models','storage','shortcuts','extensions','animation','network','diagnostics'] as const

/** Keep legacy deep links readable without mounting removed settings pages. */
export const resolveSettingsSection = (section: SettingsSection): Exclude<SettingsSection, 'usage'> =>
  section === 'usage' ? 'tasks' : section === 'assistant' ? 'creation' : section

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
  const [query,setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [detail,setDetail] = useState(initialSection !== 'general')

  const contentRef = useRef<HTMLDivElement>(null)
  const lastCatalogSection = useRef<'api' | 'models'>(initialSection === 'models' ? 'models' : 'api')
  if (selectedSection === 'api' || selectedSection === 'models') lastCatalogSection.current = selectedSection
  const [networkOrigin, setNetworkOrigin] = useState<'api' | 'models'>()
  const visitedSections = useRef(new Set<SettingsSection>([resolveSettingsSection(initialSection)]))
  useEffect(() => {
    setSelectedSection(resolveSettingsSection(initialSection))
    setDetail(initialSection !== 'general')
    setQuery('')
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
    <div className="settings-layout settings-hub" data-detail={detail} inert={locatingSource} aria-busy={locatingSource}>
      <aside className="settings-nav">
        <input ref={searchRef} className="settings-search" type="search" aria-label={t.searchSettings} placeholder={t.searchSettings} value={query} onChange={e=>setQuery(e.target.value)}/>
        {SETTINGS_NAVIGATION.map(section => {
          const Icon = section === 'general' ? SlidersHorizontal : section === 'api' ? ServerCog : section === 'storage' ? Cloud : section === 'network' ? Globe2 : section === 'creation' ? Palette : section === 'shortcuts' ? Keyboard : section === 'diagnostics' ? Info : Boxes
          const label = section === 'general' ? t.general.title : section === 'api' ? t.providers : section === 'models' ? t.modelManagement : section === 'storage' ? t.storage : section === 'extensions' ? t.extensions : section === 'animation' ? t.animationEnvironment : section === 'network' ? t.network.nav : section === 'creation' ? (t.creationDefaults) : section==='shortcuts' ? (t.shortcutTitle) : (t.aboutTitle)
          const terms = {general:'外观 主题 语言 界面 缩放 动效 通知 启动 窗口 布局 theme language zoom motion notifications startup window layout', creation:'创作助手 默认文本模型 审核 发送 环境 assistant review send runtime 画幅 画板 滚轮 分辨率 导出 目录 export folder aspect canvas wheel resolution',api:'厂商 地址 密钥 服务 key url provider',models:'默认 同步 启用 default sync', storage:'缓存 文件 对象 cache files',assistant:'审核 发送 环境 review send runtime',extensions:'blender python vibe motion 扩展工具 三维 skills mcp 扩展 插件 工具箱 画布 画板 安装 导入 plugin toolbox canvas hmcanvas',animation:'动画 渲染 render',network:'网络 代理 proxy',shortcuts:'键盘 按键 发送 创作助手 画板 工具箱 素材库 模板库 任务 供应商 模型管理 keyboard send assistant canvas toolbox assets templates tasks providers models',diagnostics:'诊断 版本 许可 反馈 version license feedback'}
          if (!(label+' '+terms[section]).toLowerCase().includes(query.trim().toLowerCase())) return null
          return <button key={section} data-settings-section={section} aria-pressed={selectedSection === section} onClick={() => { if (section === 'network') setNetworkOrigin(undefined); setSelectedSection(section); setDetail(true); if(contentRef.current) contentRef.current.scrollTop=0 }} type="button"><Icon aria-hidden="true" size={15} /><span className="selection-label">{label}</span></button>
        })}
        <div className="settings-no-match">
          <span role="status">{t.noSettings}</span>
          <button type="button" className="ghost-button" onClick={() => {
            setQuery('')
            searchRef.current?.focus()
          }}>{t.clearSearch}</button>
        </div>
      </aside>
      <PopoverBoundaryProvider boundaryRef={contentRef}>
      <div className="settings-content" ref={contentRef}>
        <button type="button" className="settings-categories ghost-button" onClick={()=>setDetail(false)}>{t.allSettings}</button>
        {selectedSection==='diagnostics' && <div className="settings-retained-section">
          <section className="settings-panel"><h3>{t.product}</h3><p>{t.license} · <a href="https://github.com/git-hubaobao/HoodMagic/blob/main/THIRD_PARTY_NOTICES.md" target="_blank" rel="noreferrer">{t.thirdParty}</a> · <a href="https://github.com/git-hubaobao/HoodMagic/issues" target="_blank" rel="noreferrer">{t.reportIssue}</a></p></section>
          <DiagnosticsSettingsPanel api={api} language={language} onError={onError} onToast={onToast}/></div>}
        {(['extensions','animation'] as const).filter(section=>visitedSections.current.has(section)).map(section=><div className="settings-retained-section" key={section} hidden={selectedSection!==section} inert={selectedSection!==section}><CreativeSettingsPanel api={api} language={language} section={section} onError={onError}/></div>)}
        {visitedSections.current.has('creation') ? (
          <div className="settings-retained-section" hidden={selectedSection!=='creation'} inert={selectedSection!=='creation'}>
            <h2 className="creation-preferences-title">{t.creationDefaults}</h2>
            <CreativeSettingsPanel api={api} language={language} section="assistant" onError={onError}/>
            {selectedSection==='creation' && <GeneralSettings group="creation" settings={settings} language={language}
              {...(preferences?{onChange:(patch:import('@hoodmagic/storage').UserPreferencePatch)=>void preferences.patchSettings(patch,{onError,onToast}),
                failedPreferences:preferences.failedPreferences,retryingPreferences:preferences.retryingPreferences,onRetryPreferences:()=>preferences.retryPreferences({onError,onToast})}:{})}/>}
          </div>
        ) : null}
        {(['general','shortcuts'] as const).map(group => selectedSection===group && <div className="settings-retained-section" key={group}>
          <GeneralSettings group={group}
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
        </div>)}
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
              onSectionChange={next => setSelectedSection(next === 'providers' ? 'api' : 'models')}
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
