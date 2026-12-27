import { navigateWorkspace } from './workspaceNavigation'
import type { CreativeAssistantScope } from '../features/creative/CreativeAssistantWorkspace'
import { useWindowCloseBarrier } from './useWindowCloseBarrier'
import { desktopWindowFrame } from './DesktopWindowFrame'
import type { SettingsSection } from '../views/SettingsView'
import { useAppNotifications } from './useAppNotifications'
import { appNotificationSource, type NotificationSource } from './NotificationOwnership'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { useAppGenerationHistoryState, useAppHistoryRefreshActions } from './AppGenerationRuntime'
import { emptySession } from './AppRuntimeDefaults'
import {
  type AssetGroup,
  type AssetGroupListResult,
  type AssetItem,
  applyVisibleVideoTaskEvent,
  DEFAULT_VIEW,
  findActiveWorkspaceItem,
  type ImageArtifactPublicDto,
  type ImageTask,
  type PromptTemplateOpenRequest,
  releaseStagedImageReferences,
  resolveRenderedView,
  type VideoTask,
  type VideoToolSessionState,
  type VideoToolSettings,
  type ViewKey,
} from './AppRuntimeDomain'
import {
  type AppImageStateCoordinator,
  createAppEffectGenerationGuard,
  createAppImageStateCoordinator,
  getCopy,
  getVideoToolApi,
  hasVideoToolBridge,
  localeForLanguage,
  rendererErrorMessage,
  startAppImageStateLifecycle,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from './AppRuntimeServices'
import { withProviderRuntimeCatalogLoadTimeout } from './ProviderRuntimeCatalogLoadTimeout'
import { ProviderRuntimeCatalogRefresh } from './ProviderRuntimeCatalogRefresh'
import { loadLocalAssetCatalog } from '../features/library/legacyAssetCatalog'
import { parseTaskHistoryFocusRequest } from '../views/TaskHistoryReadModel'
import type { CanonicalTaskTarget } from '../../../shared/usage/canonicalTaskDetails'

const emptyProviderRuntimeCatalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [],
  retiredModels: [],
  defaults: {},
})

export function useAppRuntimeState() {
  const api = useMemo(() => getVideoToolApi(), [])
  const bridgeReady = hasVideoToolBridge(api)
  const [view, setView] = useState<ViewKey>(DEFAULT_VIEW)
  const [assistantScope, setAssistantScope] = useState<CreativeAssistantScope>()
  const initialWorkspaceRead=useRef(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsInitialSection, setSettingsInitialSection] = useState<SettingsSection>('general')
  const [taskHistoryTarget, setTaskHistoryTarget] = useState<(CanonicalTaskTarget & { requestId: string }) | undefined>()
  const [promptTemplateRequest, setPromptTemplateRequest] = useState<PromptTemplateOpenRequest>()
  const [newTaskDialogOpen, setNewTaskDialogOpen] = useState(false)
  const [settings, setSettings] = useState<VideoToolSettings | undefined>()
  const [providerRuntimeCatalog, setProviderRuntimeCatalog] =
    useState<ProviderRuntimeCatalogPublicDto>(emptyProviderRuntimeCatalog)
  const [session, setSession] = useState<VideoToolSessionState>(emptySession)
  const [tasks, setTasks] = useState<VideoTask[]>([])
  const [imageTasks, setImageTasks] = useState<ImageTask[]>([])
  const [imageArtifacts, setImageArtifacts] = useState<ImageArtifactPublicDto[]>([])
  const generationHistoryState = useAppGenerationHistoryState({ api, bridgeReady })
  const { loadGenerationHistory } = generationHistoryState
  const [assets, setAssets] = useState<AssetItem[]>([])
  const [groups, setGroups] = useState<AssetGroup[]>([])
  const [groupCache, setGroupCache] = useState<AssetGroupListResult['cache']>()
  const {
    toast, error, showToast, showError, dismissError, dismissToast,
    notifications, bindNotifications, captureNotificationOperation, dismissNotification,
  } = useAppNotifications()
  const [loading, setLoading] = useState(true)
  const newTaskDialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const settingsDialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const settingsInitialFocusRef = useRef<HTMLButtonElement | null>(null)
  const imageCoordinatorRef = useRef<AppImageStateCoordinator | null>(null)
  const initialStateCleanupRef = useRef<(() => void) | null>(null)
  const initialStateGenerationGuard = useMemo(() => createAppEffectGenerationGuard(), [])
  const sessionRef = useRef(session)
  sessionRef.current = session
  const language = settings?.interfaceLanguage ?? 'zh'
  const languageRef = useRef(language)
  languageRef.current = language
  const appCopy = getCopy(language)
  const t = { ...appCopy.common, ...appCopy.language, ...appCopy.app }
  const workspaceCopy = appCopy.workspace
  const providerConfigured = providerRuntimeCatalog.models.some((model) => model.readiness === 'ready')
  const activeItem = findActiveWorkspaceItem(session)
  const activeFolder = activeItem?.folderId
    ? session.folders.find((folder) => folder.id === activeItem.folderId)
    : undefined
  const renderedView = resolveRenderedView(view, activeItem)
  const workspaceEditorNotificationSource = useMemo<NotificationSource>(() => {
    if (activeItem) {
      return {
        kind: activeItem.kind === 'canvas' ? 'canvas' : 'workspace',
        itemId: activeItem.id,
        sessionId: crypto.randomUUID(),
      }
    }
    return appNotificationSource
  }, [activeItem?.kind, activeItem?.id])
  const workspaceNotificationSource = view === 'workspace' ? workspaceEditorNotificationSource : appNotificationSource
  const workspaceNotifications = useMemo(
    () => bindNotifications(workspaceEditorNotificationSource),
    [bindNotifications, workspaceEditorNotificationSource],
  )
  const closeNewTaskDialog = useCallback(() => {
    setNewTaskDialogOpen(false)
  }, [])

  const canvasDeliveryContext = useMemo(
    () =>
      Object.freeze({
        imageArtifacts: Object.freeze([...imageArtifacts]),
        acknowledgeDelivery: () => undefined,
      }),
    [imageArtifacts],
  )
  useWindowCloseBarrier(bridgeReady ? api : undefined, showError, language)

  const openSettingsSection = useCallback((section: SettingsSection) => {
    setTaskHistoryTarget(undefined)
    if (section === 'tasks' || section === 'usage') { setView('tasks'); return }
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLButtonElement) settingsDialogTriggerRef.current = document.activeElement
    setSettingsInitialSection(section)
    setSettingsOpen(true)
  }, [])
  useEffect(() => {
    const receive = (event: Event) => {
      const target = parseTaskHistoryFocusRequest((event as CustomEvent<unknown>).detail)
      if (!target) return
      void navigateWorkspace(() => {
        openSettingsSection('tasks')
        setTaskHistoryTarget({ ...target, requestId: crypto.randomUUID() })
      }).catch(() => showError(getCopy(languageRef.current).settings.saveFailed))
    }
    window.addEventListener('hoodmagic:open-task-history', receive)
    return () => window.removeEventListener('hoodmagic:open-task-history', receive)
  }, [openSettingsSection,showError])
  const providerRuntimeCatalogRefresh = useMemo(() => new ProviderRuntimeCatalogRefresh({
    load: async () => {
      if (!api) throw new Error('Desktop bridge unavailable')
      return api.listProviderRuntimeCatalog()
    },
    onCatalog: (next) => setProviderRuntimeCatalog((current) =>
      JSON.stringify(current) === JSON.stringify(next) ? current : next),
    onError: (profileError) => {
      console.warn('[video-tool] reload provider runtime catalog failed', profileError)
      showError(rendererErrorMessage(profileError, languageRef.current, 'app.load'))
    },
  }), [api, showError])
  useEffect(() => {
    providerRuntimeCatalogRefresh.activate()
    return () => providerRuntimeCatalogRefresh.dispose()
  }, [providerRuntimeCatalogRefresh])

  const closeSettingsDialog = useCallback(() => {
    setSettingsOpen(false)
    if (bridgeReady) providerRuntimeCatalogRefresh.request()
  }, [bridgeReady, providerRuntimeCatalogRefresh])

  const loadTasks = useCallback(async () => {
    if (!bridgeReady) return
    setTasks(await api.listVideoTasks())
  }, [api, bridgeReady])
  const loadSession = useCallback(async () => {
    if (!bridgeReady) return
    const next=await api.getSessionState()
    setSession(next)
    if(!initialWorkspaceRead.current){initialWorkspaceRead.current=true;if(!next.workspaceItems.length)setView('assistant')}
  }, [api, bridgeReady])
  const loadAssets = useCallback(async (propagateFailure = false) => {
    if (!bridgeReady) return
    try {
      const { groupResult, assetResult } = await loadLocalAssetCatalog(api)
      setGroups(groupResult.groups)
      setGroupCache(groupResult.cache)
      setAssets(assetResult.items)
    } catch (assetError) {
      console.warn('[video-tool] load assets failed', assetError)
      if (propagateFailure) throw assetError
      showError(rendererErrorMessage(assetError, languageRef.current, 'app.assets'))
    }
  }, [api, bridgeReady, showError])
  const { refreshGlobalImages, refreshHistory, refreshAssets } = useAppHistoryRefreshActions({
    api,
    bridgeReady,
    imageCoordinatorRef,
    loadAssets,
    loadGenerationHistory,
    loadTasks,
    sessionRef,
  })

  const loadInitialState = useCallback((): void => {
    if (!bridgeReady) {
      setLoading(false)
      return
    }

    const effectGeneration = initialStateGenerationGuard.start()
    setLoading(true)
    const coordinator = createAppImageStateCoordinator({
      setTasks: (update) => {
        if (effectGeneration.isCurrent()) {
          setImageTasks((current) => update(current))
        }
      },
      setArtifacts: (update) => {
        if (effectGeneration.isCurrent()) {
          setImageArtifacts((current) => update(current))
        }
      },
      listImageArtifacts: (request) => api.listImageArtifacts(request),
    })
    imageCoordinatorRef.current = coordinator
    const lifecycle = startAppImageStateLifecycle({
      coordinator,
      subscribe: (callback) => api.onImageTaskEvent(callback),
      loadSnapshot: async () => {
        const [nextImageTasks, artifacts] = await Promise.all([api.listImageTasks(), api.listImageArtifacts({})])
        return { tasks: nextImageTasks, artifacts }
      },
    })
    const loadLegacyState = async (): Promise<void> => {
      const [nextSettings, nextSession, nextTasks, nextProviderRuntimeCatalog] = await Promise.all([
        api.getSettings(),
        api.getSessionState(),
        api.listVideoTasks(),
        withProviderRuntimeCatalogLoadTimeout(api.listProviderRuntimeCatalog()).catch((catalogError) => {
          console.warn('[video-tool] provider runtime catalog load failed', catalogError)
          showError(rendererErrorMessage(catalogError, languageRef.current, 'app.load'))
          return emptyProviderRuntimeCatalog()
        }),
      ])
      if (!effectGeneration.isCurrent()) return
      languageRef.current = nextSettings.interfaceLanguage
      setSettings(nextSettings)
      setSession(nextSession)
      if (!initialWorkspaceRead.current) {
        initialWorkspaceRead.current = true
        if (nextSettings.desktopPreferences?.startup === 'restore') {
          try {
            const last = localStorage.getItem('hoodmagic.lastView')
            if (last === 'toolbox' || last === 'assets' || last === 'templates' || last === 'tasks' || (last === 'workspace' && nextSession.workspaceItems.length)) setView(last)
          } catch { /* Layout storage may be disabled. */ }
        } else if (!nextSession.workspaceItems.length) setView('assistant')
      }
      setTasks(nextTasks)
      setProviderRuntimeCatalog(nextProviderRuntimeCatalog)

      if (!(await loadGenerationHistory(nextSession, () => effectGeneration.isCurrent()))) return

      try {
        const { groupResult, assetResult } = await loadLocalAssetCatalog(api)
        if (!effectGeneration.isCurrent()) return
        setGroups(groupResult.groups)
        setGroupCache(groupResult.cache)
        setAssets(assetResult.items)
      } catch (assetError) {
        if (!effectGeneration.isCurrent()) return
        console.warn('[video-tool] load assets failed', assetError)
        showError(rendererErrorMessage(assetError, languageRef.current, 'app.assets'))
      }
    }

    void Promise.all([loadLegacyState(), lifecycle.ready])
      .catch((initialError) => {
        if (!effectGeneration.isCurrent()) return
        console.warn('[video-tool] initial state load failed', initialError)
        showError(rendererErrorMessage(initialError, languageRef.current, 'app.load'))
      })
      .finally(() => {
        if (effectGeneration.isCurrent()) setLoading(false)
      })

    initialStateCleanupRef.current = () => {
      effectGeneration.dispose()
      if (imageCoordinatorRef.current === coordinator) {
        imageCoordinatorRef.current = null
      }
      lifecycle.dispose()
    }
  }, [api, bridgeReady, initialStateGenerationGuard, showError])

  useEffect(() => {
    void loadInitialState()
    return () => {
      const cleanup = initialStateCleanupRef.current
      initialStateCleanupRef.current = null
      cleanup?.()
    }
  }, [loadInitialState])

  useEffect(() => {
    if (!bridgeReady) return undefined
    return api.onVideoTaskEvent((event) => {
      setTasks((currentTasks) => applyVisibleVideoTaskEvent(currentTasks, event))
      void loadSession()
    })
  }, [api, bridgeReady, loadSession])

  useEffect(() => {
    const root = document.documentElement
    root.lang = localeForLanguage(language)
    const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => {
      root.dataset.theme = settings?.desktopPreferences?.followSystem && scheme ? (scheme.matches ? 'dark' : 'light') : settings?.appearanceTheme ?? desktopWindowFrame()?.initialTheme ?? 'dark'
    }
    root.toggleAttribute('data-reduce-motion', !!settings?.desktopPreferences?.reducedMotion)
    sync()
    scheme?.addEventListener('change', sync)
    document.title = getCopy(language).app.product
    return () => scheme?.removeEventListener('change', sync)
  }, [language, settings?.appearanceTheme, settings?.desktopPreferences])
  useEffect(() => {
    if (loading || !settings) return
    const area = ['director','animation','storyboard','videoEditing'].includes(view) ? 'toolbox' : view
    try { localStorage.setItem('hoodmagic.lastView',area) } catch { /* Layout only. */ }
  }, [loading, settings, view])

  return {
    api,
    bridgeReady,
    view,
    setView,
    assistantScope,
    setAssistantScope,
    settingsOpen,
    setSettingsOpen,
    settingsInitialSection,
    taskHistoryTarget,
    openSettingsSection,
    promptTemplateRequest,
    setPromptTemplateRequest,
    newTaskDialogOpen,
    setNewTaskDialogOpen,
    settings,
    setSettings,
    providerRuntimeCatalog,
    setProviderRuntimeCatalog,
    session,
    setSession,
    tasks,
    setTasks,
    imageTasks,
    setImageTasks,
    imageArtifacts,
    setImageArtifacts,
    ...generationHistoryState,
    assets,
    setAssets,
    groups,
    setGroups,
    groupCache,
    setGroupCache,
    toast,
    error,
    dismissError,
    dismissToast,
    notifications,
    bindNotifications,
    captureNotificationOperation,
    dismissNotification,
    workspaceNotificationSource,
    workspaceNotifications,
    loading,
    newTaskDialogTriggerRef,
    settingsDialogTriggerRef,
    settingsInitialFocusRef,
    imageCoordinatorRef,
    language,
    languageRef,
    appCopy,
    t,
    workspaceCopy,
    providerConfigured,
    activeItem,
    activeFolder,
    renderedView,
    closeNewTaskDialog,
    showToast,
    showError,
    canvasDeliveryContext,
    closeSettingsDialog,
    loadTasks,
    loadSession,
    loadAssets,
    refreshGlobalImages,
    refreshHistory,
    refreshAssets,
  }
}

export type AppRuntimeState = ReturnType<typeof useAppRuntimeState>
