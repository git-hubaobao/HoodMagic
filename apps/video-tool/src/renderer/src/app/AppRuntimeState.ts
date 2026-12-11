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
  filterImageTasksForChat,
  filterQuickGenerateTasks,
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
  createCapturedChatReferenceHandoff,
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
import type { ChatResultCanvasReceipt } from '../../../shared/ipc/chatResultCanvasTransfer'
import { useChatResultCanvasTransfer } from '../features/canvasTransfer/useChatResultCanvasTransfer'
import { openTransferredCanvas } from '../features/canvasTransfer/openTransferredCanvas'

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
  const chatResultCanvasTransfer = useChatResultCanvasTransfer(api)
  const [assets, setAssets] = useState<AssetItem[]>([])
  const [groups, setGroups] = useState<AssetGroup[]>([])
  const [groupCache, setGroupCache] = useState<AssetGroupListResult['cache']>()
  const {
    toast, error, showToast, showError, dismissError, dismissToast,
    notifications, bindNotifications, captureNotificationOperation, dismissNotification,
  } = useAppNotifications()
  const [loading, setLoading] = useState(true)
  const [imageReferenceRevision, setImageReferenceRevision] = useState(0)
  const newTaskDialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const settingsDialogTriggerRef = useRef<HTMLButtonElement | null>(null)
  const settingsInitialFocusRef = useRef<HTMLButtonElement | null>(null)
  const imageCoordinatorRef = useRef<AppImageStateCoordinator | null>(null)
  const initialStateCleanupRef = useRef<(() => void) | null>(null)
  const initialStateGenerationGuard = useMemo(() => createAppEffectGenerationGuard(), [])
  const sessionRef = useRef(session)
  sessionRef.current = session
  const imageReferenceHandoffMountedRef = useRef(true)
  const imageReferenceCleanupGenerationRef = useRef(0)
  const imageReferenceHandoff = useMemo(
    () =>
      createCapturedChatReferenceHandoff({
        chatExists: (chatId) =>
          sessionRef.current.workspaceItems.some((item) => item.kind === 'chat' && item.id === chatId),
        release: (referenceIds) => (api ? releaseStagedImageReferences(referenceIds, api) : Promise.resolve()),
        onChange: () => {
          if (!imageReferenceHandoffMountedRef.current) return
          setImageReferenceRevision((current) => current + 1)
        },
      }),
    [api],
  )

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
  const legacySettingsSection = view === 'tasks' || view === 'usage' ? view : undefined
  const renderedView = resolveRenderedView(legacySettingsSection ? 'workspace' : view, activeItem)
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
  const visibleTasks = activeItem?.kind === 'chat' ? filterQuickGenerateTasks(tasks, activeItem.id) : []
  const visibleImageTasks = activeItem?.kind === 'chat' ? filterImageTasksForChat(imageTasks, activeItem.id) : []
  const activePendingImageReferences = useMemo(() => {
    void imageReferenceRevision
    return activeItem?.kind === 'chat' ? imageReferenceHandoff.pendingFor(activeItem.id) : []
  }, [activeItem, imageReferenceHandoff, imageReferenceRevision])

  const closeNewTaskDialog = useCallback(() => {
    setNewTaskDialogOpen(false)
  }, [])

  // Keep the image catalog context for existing Canvas callers, but Chat result
  // transfer is published by Main, never a Renderer insert_image_artifact command.
  const canvasDeliveryContext = useMemo(
    () =>
      Object.freeze({
        imageArtifacts: Object.freeze([...imageArtifacts]),
        acknowledgeDelivery: () => undefined,
      }),
    [imageArtifacts],
  )
  const openChatResultCanvas = useCallback(async (receipt: ChatResultCanvasReceipt): Promise<void> => {
    if (!api) throw new Error('Desktop bridge unavailable')
    await openTransferredCanvas(receipt, { api, onSession: setSession, onWorkspace: () => setView('workspace') })
  }, [api])

  useWindowCloseBarrier(bridgeReady ? api : undefined, showError, language)

  const openSettingsSection = useCallback((section: SettingsSection) => {
    setTaskHistoryTarget(undefined)
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLButtonElement) settingsDialogTriggerRef.current = document.activeElement
    setSettingsInitialSection(section)
    setSettingsOpen(true)
  }, [])
  useEffect(() => {
    const receive = (event: Event) => {
      const target = parseTaskHistoryFocusRequest((event as CustomEvent<unknown>).detail)
      if (!target) return
      openSettingsSection('tasks')
      setTaskHistoryTarget({ ...target, requestId: crypto.randomUUID() })
    }
    window.addEventListener('hoodmagic:open-task-history', receive)
    return () => window.removeEventListener('hoodmagic:open-task-history', receive)
  }, [openSettingsSection])
  useEffect(() => {
    if (!legacySettingsSection) return
    openSettingsSection(legacySettingsSection)
    setView('workspace')
  }, [legacySettingsSection, openSettingsSection])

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
  const transferReceipt = chatResultCanvasTransfer.state.receipt
  useEffect(() => {
    if (!bridgeReady || !transferReceipt) return
    let live = true
    const activeId = sessionRef.current.activeWorkspaceItem?.id
    // Refresh the tree after publication without racing a subsequent explicit Open.
    void api.getSessionState().then((next) => {
      if (live) setSession((current) => current.activeWorkspaceItem?.id === activeId ? next :
        { ...current, folders: next.folders, workspaceItems: next.workspaceItems })
    }).catch(() => { /* A failed tree refresh cannot undo a published transfer. */ })
    return () => { live = false }
  }, [api, bridgeReady, transferReceipt])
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
  const refreshChatTasks = useCallback(async (): Promise<void> => {
    if (!bridgeReady) return
    const coordinator = imageCoordinatorRef.current
    await Promise.all([
      loadTasks(),
      loadSession(),
      coordinator ? coordinator.refreshTasks(() => api.listImageTasks()) : Promise.resolve(),
    ])
  }, [api, bridgeReady, loadSession, loadTasks])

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
        if (!nextSession.workspaceItems.length) setView('assistant')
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
    imageReferenceHandoffMountedRef.current = true
    const generation = imageReferenceCleanupGenerationRef.current + 1
    imageReferenceCleanupGenerationRef.current = generation
    return () => {
      imageReferenceHandoffMountedRef.current = false
      queueMicrotask(() => {
        if (imageReferenceCleanupGenerationRef.current !== generation) return
        void imageReferenceHandoff.dispose().catch(() => undefined)
      })
    }
  }, [imageReferenceHandoff])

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
    root.dataset.theme = settings?.appearanceTheme ?? desktopWindowFrame()?.initialTheme ?? 'dark'
    document.title = getCopy(language).app.product
  }, [language, settings?.appearanceTheme])

  return {
    api,
    bridgeReady,
    view,
    setView,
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
    chatResultCanvasTransfer,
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
    imageReferenceHandoff,
    language,
    languageRef,
    appCopy,
    t,
    workspaceCopy,
    providerConfigured,
    activeItem,
    activeFolder,
    renderedView,
    visibleTasks,
    visibleImageTasks,
    activePendingImageReferences,
    closeNewTaskDialog,
    showToast,
    showError,
    openChatResultCanvas,
    canvasDeliveryContext,
    closeSettingsDialog,
    loadTasks,
    loadSession,
    loadAssets,
    refreshChatTasks,
    refreshGlobalImages,
    refreshHistory,
    refreshAssets,
  }
}

export type AppRuntimeState = ReturnType<typeof useAppRuntimeState>
