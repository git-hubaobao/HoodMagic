import { navigateWorkspace } from './workspaceNavigation'
import { chatVideoDraftCache } from '../views/generation/ChatVideoDraftCache'
import { CanonicalUsageClientError } from '../../../shared/ipc/canonicalUsage'
import { generationSourceFocus } from '../features/usage/GenerationSourceFocus'
import { useEffect, useRef, useState } from 'react'
import type { UserPreferencePatch } from '@hoodmagic/storage'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'
import { UserPreferenceController } from './UserPreferenceController'
import type { UserPreferenceFeedback } from './UserPreferenceContext'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'
import type { CreateWorkspaceItemRequest, VideoToolSessionState } from '../../../shared/video'
import { createCanvasRunCommandId } from './AppGenerationRuntime'
import {
  releaseStagedImageReferences,
  stageArtifactImageReference,
  type VideoToolSettings,
  type ViewKey,
} from './AppRuntimeDomain'
import {
  copyToClipboard,
  formatMessage,
  getCopy,
  runWorkspaceItemDeletion,
  stageImageReferenceForCapturedChat,
  useCallback,
} from './AppRuntimeServices'
import type { AppRuntimeState } from './AppRuntimeState'

export function useAppActions(runtime: AppRuntimeState) {
  const {
    api,
    bridgeReady,
    settings,
    setSettings,
    showToast,
    t,
    loadTasks,
    loadGenerationHistory,
    imageCoordinatorRef,
    showError,
    captureNotificationOperation,
    imageReferenceHandoff,
    languageRef,
    session,
    setSession,
    setPromptTemplateRequest,
    setView,
    refreshHistory,
    openSettingsSection,
  } = runtime
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const preferenceControllerRef = useRef<UserPreferenceController | null>(null)
  const [failedPreferences, setFailedPreferences] = useState<UserPreferencePatch>({})
  const [retryingPreferences, setRetryingPreferences] = useState(false)
  const [dismissedPreferenceFingerprint, setDismissedPreferenceFingerprint] = useState<string>()
  const dismissPreferenceNotice = useCallback((fingerprint: string) => {
    setDismissedPreferenceFingerprint(fingerprint)
  }, [])
  const preferenceRetryInFlightRef = useRef(false)
  const saveSettings = useCallback(
    async (nextSettings: VideoToolSettings) => {
      if (!bridgeReady || !api) return
      const notification = captureNotificationOperation()
      const saved = await api.saveSettings(nextSettings)
      const projected = { ...saved, ...preferenceControllerRef.current?.pendingPatch() }
      languageRef.current = projected.interfaceLanguage
      settingsRef.current = projected
      setSettings(projected)
      notification.showToast(getCopy(languageRef.current).app.saved, undefined, 'success')
    },
    [api, bridgeReady, captureNotificationOperation],
  )

  const patchSettings = useCallback(
    async (patch: UserPreferencePatch, feedback?: UserPreferenceFeedback) => {
      if (!api || !bridgeReady || !settingsRef.current) return
      setDismissedPreferenceFingerprint(undefined)
      const notify = feedback ?? { onToast: showToast, onError: showError }
      preferenceControllerRef.current ??= new UserPreferenceController({
        onStatusChange: () => setFailedPreferences(preferenceControllerRef.current?.failedPatch() ?? {}),
        read: () => settingsRef.current,
        send: (request) => api.patchUserPreferences(request),
        update: (preferences) => {
          if (settingsRef.current) settingsRef.current = { ...settingsRef.current, ...preferences }
          if (preferences.interfaceLanguage) languageRef.current = preferences.interfaceLanguage
          setSettings((current) => current ? { ...current, ...preferences } : current)
        },
      })
      try {
        await preferenceControllerRef.current.patch(patch)
        notify.onToast(getCopy(languageRef.current).app.saved, undefined, 'success')
      } catch {
        // UserPreferenceSaveNotice owns the controller's recoverable failure.
        // A second generic toast outlives its successful retry and can obscure controls.
      }
    },
    [api, bridgeReady, languageRef, setSettings, showToast, showError],
  )

  const retryPreferences = useCallback(async (feedback?: UserPreferenceFeedback) => {
    if (preferenceRetryInFlightRef.current) return
    setDismissedPreferenceFingerprint(undefined)
    preferenceRetryInFlightRef.current = true
    const notify = feedback ?? { onToast: showToast, onError: showError }
    setRetryingPreferences(true)
    try {
      await preferenceControllerRef.current?.retryFailed()
      notify.onToast(getCopy(languageRef.current).app.saved, undefined, 'success')
    } catch {
      // The controller updates the existing actionable notice; do not duplicate it.
    } finally {
      preferenceRetryInFlightRef.current = false
      setRetryingPreferences(false)
    }
  }, [showToast, showError, languageRef])
  useEffect(() => workspaceLeaveBarrier.register({
    id: 'user-preferences',
    prepare: async (reason) => {
      if (reason === 'window-close' && Object.keys(preferenceControllerRef.current?.pendingPatch() ?? {}).length) {
        throw new Error('Settings are not yet saved. Retry the highlighted fields before closing.')
      }
    },
  }), [])

  const downloadTask = useCallback(
    async (taskId: string) => {
      if (!bridgeReady || !api) return
      const result = await api.downloadVideo(taskId)
      await loadTasks()
      showToast(formatMessage(t.downloaded, { path: result.filePath }), undefined, 'success')
    },
    [api, bridgeReady, loadTasks, showToast, t.downloaded],
  )

  const cancelTask = useCallback(
    async (taskId: string) => {
      if (!bridgeReady || !api) return
      await api.cancelVideoTask(taskId)
      await loadTasks()
      showToast(t.cancelled)
    },
    [api, bridgeReady, loadTasks, showToast, t.cancelled],
  )

  const deleteTask = useCallback(
    async (taskId: string) => {
      if (!bridgeReady || !api) return
      await api.deleteVideoTask(taskId)
      await loadTasks()
      showToast(t.deleted, undefined, 'success')
    },
    [api, bridgeReady, loadTasks, showToast, t.deleted],
  )

  const upsertCreatedImageTask = useCallback((task: ImageTask): void => {
    const coordinator = imageCoordinatorRef.current
    if (!coordinator) return
    void coordinator.upsertTask(task)
  }, [])

  const cancelImageTask = useCallback(
    async (taskId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      const task = await api.cancelImageTask(taskId)
      const coordinator = imageCoordinatorRef.current
      if (task && coordinator) await coordinator.upsertTask(task)
      showToast(t.cancelled)
    },
    [api, bridgeReady, showToast, t.cancelled],
  )

  const cancelGenerationRun = useCallback(
    async (runId: string, mediaKind?: GenerationRun['mediaKind']): Promise<void> => {
      if (!bridgeReady || !api) return
      if (mediaKind === 'audio') await api.cancelAudioGeneration({ commandId: createCanvasRunCommandId(), runId })
      else await api.cancelVideoGeneration({ commandId: createCanvasRunCommandId(), runId })
      await loadGenerationHistory(session)
      showToast(t.cancelled)
    },
    [api, bridgeReady, loadGenerationHistory, session, showToast, t.cancelled],
  )

  const reconcileGenerationRun = useCallback(
    async (runId: string, mediaKind?: GenerationRun['mediaKind']): Promise<void> => {
      if (!bridgeReady || !api) return
      if (mediaKind === 'audio') await api.recoverAudioGenerationResult({ commandId: createCanvasRunCommandId(), sourceRunId: runId })
      else await api.reconcileVideoGenerationResult({ commandId: createCanvasRunCommandId(), sourceRunId: runId })
      await loadGenerationHistory(session)
      showToast(getCopy(languageRef.current).tasks.reconcileStarted)
    },
    [api, bridgeReady, languageRef, loadGenerationHistory, session, showToast],
  )

  const deleteImageTask = useCallback(
    async (taskId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      await api.deleteImageTask(taskId)
      const coordinator = imageCoordinatorRef.current
      if (coordinator) {
        await coordinator.refreshTasks(() => api.listImageTasks())
      }
      showToast(t.deleted, undefined, 'success')
    },
    [api, bridgeReady, showToast, t.deleted],
  )

  const downloadImageArtifact = useCallback(
    async (artifactId: string) => {
      if (!bridgeReady || !api) {
        throw new Error('Image bridge unavailable.')
      }
      return api.downloadImageArtifact(artifactId)
    },
    [api, bridgeReady],
  )

  const useImageArtifactAsReference = useCallback(
    async (artifactId: string, capturedChatWorkspaceItemId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      await stageImageReferenceForCapturedChat({
        artifactId,
        chatId: capturedChatWorkspaceItemId,
        stage: () => stageArtifactImageReference(artifactId, api),
        deliver: (_chatId, staged) => imageReferenceHandoff.deliver(capturedChatWorkspaceItemId, staged),
        release: (referenceIds) => releaseStagedImageReferences(referenceIds, api),
      })
    },
    [api, bridgeReady, imageReferenceHandoff],
  )

  const useLocalAssetAsReference = useCallback(
    async (assetId: string, capturedChatWorkspaceItemId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      await stageImageReferenceForCapturedChat({
        artifactId: assetId,
        chatId: capturedChatWorkspaceItemId,
        stage: () => api.stageLocalAssetReference(assetId),
        deliver: (_chatId, staged) => imageReferenceHandoff.deliver(capturedChatWorkspaceItemId, staged),
        release: (referenceIds) => releaseStagedImageReferences(referenceIds, api),
      })
    },
    [api, bridgeReady, imageReferenceHandoff],
  )

  const copyValue = useCallback(
    async (value: string, label: string = t.copied) => {
      await copyToClipboard(value)
      showToast(label)
    },
    [showToast, t.copied],
  )

  const createWorkspaceTask = useCallback(
    async (request: CreateWorkspaceItemRequest): Promise<void> => {
      if (!bridgeReady || !api) return
      const notification = captureNotificationOperation()
      try {
        await navigateWorkspace(async () => {
          const nextSession = await api.createWorkspaceItem(request)
          setSession(nextSession)
          setView('workspace')
        })
        showToast(getCopy(languageRef.current).workspace.itemCreated, undefined, 'success')
      } catch (taskError) {
        console.warn('[video-tool] create Workspace item failed', taskError)
        notification.showError(getCopy(languageRef.current).workspace.errors.createTask)
        throw taskError
      }
    },
    [api, bridgeReady, captureNotificationOperation, showToast],
  )

  const createFolder = useCallback(
    async (name: string): Promise<void> => {
      if (!bridgeReady || !api) return
      try {
        setSession(await api.createFolder(name))
        showToast(getCopy(languageRef.current).workspace.folderCreated, undefined, 'success')
      } catch (folderError) {
        console.warn('[video-tool] create Workspace folder failed', folderError)
        showError(getCopy(languageRef.current).workspace.errors.createFolder)
        throw folderError
      }
    },
    [api, bridgeReady, showError, showToast],
  )

  const renameFolder = useCallback(
    async (folderId: string, name: string): Promise<void> => {
      if (!bridgeReady || !api) return
      try {
        setSession(await api.renameFolder(folderId, name))
        showToast(getCopy(languageRef.current).workspace.folderRenamed, undefined, 'success')
      } catch (folderError) {
        console.warn('[video-tool] rename Workspace folder failed', folderError)
        showError(getCopy(languageRef.current).workspace.errors.renameFolder)
        throw folderError
      }
    },
    [api, bridgeReady, showError, showToast],
  )

  const deleteFolder = useCallback(
    async (folderId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      try {
        await navigateWorkspace(async () => { setSession(await api.deleteFolder(folderId)) })
        showToast(getCopy(languageRef.current).workspace.folderDeleted, undefined, 'success')
      } catch (folderError) {
        console.warn('[video-tool] delete Workspace folder failed', folderError)
        showError(getCopy(languageRef.current).workspace.errors.deleteFolder)
      }
    },
    [api, bridgeReady, showError, showToast],
  )

  const selectWorkspaceItem = useCallback(
    async (itemId: string): Promise<boolean> => {
      if (!bridgeReady || !api) return false
      try {
        await navigateWorkspace(async () => {
          setPromptTemplateRequest(undefined)
          const next = await api.setActiveWorkspaceItem(itemId)
          if (next.activeWorkspaceItem?.id !== itemId) throw new Error('Workspace selection was not acknowledged.')
          setSession(next)
          setView('workspace')
        })
        return true
      } catch (selectionError) {
        console.warn('[video-tool] select Workspace item failed', selectionError)
        showError(getCopy(languageRef.current).workspace.errors.selectItem)
        return false
      }
    },
    [api, bridgeReady, showError],
  )

  const openImportedCanvas = useCallback(async (workspaceItemId: string): Promise<void> => {
    if (!bridgeReady || !api) throw new Error('Workspace API unavailable.')
    await navigateWorkspace(async () => {
      const next = await api.setActiveWorkspaceItem(workspaceItemId)
      if (!next.workspaceItems.some((item) => item.id === workspaceItemId && item.kind === 'canvas')) throw new Error('The imported Canvas is no longer available.')
      setPromptTemplateRequest(undefined)
      setSession(next)
      setView('workspace')
    })
  }, [api, bridgeReady, setPromptTemplateRequest, setSession, setView])

  const locateGenerationSource = useCallback(async (attemptId: string): Promise<void> => {
    if (!bridgeReady || !api) throw new CanonicalUsageClientError('usage_unavailable', 'Workspace API unavailable.')
    await navigateWorkspace(async () => {
      const source = await api.locateGenerationSource(attemptId)
      if (!source.available) throw new CanonicalUsageClientError(`usage_source_${source.reason}`, source.reason === 'deleted' ? 'The source was deleted.' : 'The source could not be resolved.')
      if (source.owner.kind === 'storyboard') {
        generationSourceFocus.requestFocus(source)
        setPromptTemplateRequest(undefined)
        setView('storyboard')
        return
      }
      const owner = source.owner
      const nextSession = await api.setActiveWorkspaceItem(owner.workspaceItemId)
      if (!nextSession.workspaceItems.some((item) => item.id === owner.workspaceItemId && item.kind === owner.kind)) throw new CanonicalUsageClientError('usage_source_deleted', 'The original workspace is no longer available.')
      generationSourceFocus.requestFocus(source)
      setPromptTemplateRequest(undefined)
      setSession(nextSession)
      setView('workspace')
    })
  }, [api, bridgeReady, setPromptTemplateRequest, setSession, setView])

  const renameWorkspaceItem = useCallback(
    async (itemId: string, title: string): Promise<void> => {
      if (!bridgeReady || !api) return
      try {
        setSession(await api.renameWorkspaceItem(itemId, title))
        showToast(getCopy(languageRef.current).workspace.itemRenamed, undefined, 'success')
      } catch (renameError) {
        console.warn('[video-tool] rename Workspace item failed', renameError)
        showError(getCopy(languageRef.current).workspace.errors.renameItem)
        throw renameError
      }
    },
    [api, bridgeReady, showError, showToast],
  )

  const moveWorkspaceItem = useCallback(
    async (itemId: string, folderId?: string): Promise<VideoToolSessionState> => {
      if (!api) throw new Error('Workspace API unavailable.')
      return api.moveWorkspaceItem(itemId, folderId)
    },
    [api],
  )

  const commitMovedSession = useCallback(
    (nextSession: VideoToolSessionState): void => {
      setSession(nextSession)
      showToast(getCopy(languageRef.current).workspace.itemMoved, undefined, 'success')
    },
    [showToast],
  )

  const showMoveError = useCallback(
    (moveError: unknown): void => {
      console.warn('[video-tool] move Workspace item failed', moveError)
      showError(getCopy(languageRef.current).workspace.errors.moveItem)
    },
    [showError],
  )

  const deleteWorkspaceItem = useCallback(
    async (itemId: string): Promise<void> => {
      if (!bridgeReady || !api) return
      try {
        await navigateWorkspace(() => runWorkspaceItemDeletion({
          itemId,
          deleteItem: (workspaceItemId) => api.deleteWorkspaceItem(workspaceItemId),
          onConfirmedDeletion: (workspaceItemId) => chatVideoDraftCache.delete(workspaceItemId),
          commitSession: setSession,
          discardChat: (workspaceItemId) => imageReferenceHandoff.discardChat(workspaceItemId),
          refreshTasks: loadTasks,
          onReferenceCleanupError: () => {
            showError(getCopy(languageRef.current).generate.image.releaseFailed)
          },
          onTaskRefreshError: () => {
            showError(getCopy(languageRef.current).app.initialLoadFailed)
          },
          onDeleted: () => {
            showToast(getCopy(languageRef.current).workspace.itemDeleted, undefined, 'success')
          },
        }))
      } catch (deleteError) {
        console.warn('[video-tool] delete Workspace item failed', deleteError)
        showError(getCopy(languageRef.current).workspace.errors.deleteItem)
      }
    },
    [api, bridgeReady, imageReferenceHandoff, loadTasks, showError, showToast],
  )

  const selectNavigationView = useCallback(
    (nextView: ViewKey): void => {
      void navigateWorkspace(async () => {
      setPromptTemplateRequest(undefined)
      if (nextView === 'assets') {
        setView('assets')
        return
      }
      if (nextView === 'assistant' || nextView === 'animation' || nextView === 'templates' || nextView === 'director' || nextView === 'storyboard' || nextView === 'videoEditing') {
        setView(nextView)
        return
      }
      if (nextView === 'tasks' || nextView === 'usage') {
        openSettingsSection(nextView)
        return
      }
      setView('workspace')
      }).catch(() => showError(languageRef.current === 'zh' ? '\u5f53\u524d\u5185\u5bb9\u5c1a\u672a\u4fdd\u5b58\uff0c\u5df2\u4fdd\u7559\u5f53\u524d\u753b\u677f\u3002\u8bf7\u91cd\u8bd5\u4fdd\u5b58\u6216\u5904\u7406\u6062\u590d\u8349\u7a3f\u3002' : 'The current work is not saved. Your Canvas remains open; retry saving or resolve its recovery draft.'))
    },
    [openSettingsSection, setPromptTemplateRequest, setView, showError, languageRef],
  )

  const openSettings = useCallback((section: import('../views/SettingsView').SettingsSection = 'general'): void => {
    void navigateWorkspace(() => openSettingsSection(section)).catch(() => showError(getCopy(languageRef.current).settings.saveFailed))
  }, [openSettingsSection, showError, languageRef])

  return {
    openSettings,
    saveSettings,
    patchSettings,
    failedPreferences,
    dismissedPreferenceFingerprint,
    dismissPreferenceNotice,
    retryingPreferences,
    retryPreferences,
    downloadTask,
    cancelTask,
    deleteTask,
    upsertCreatedImageTask,
    cancelImageTask,
    cancelGenerationRun,
    reconcileGenerationRun,
    deleteImageTask,
    downloadImageArtifact,
    useImageArtifactAsReference,
    useLocalAssetAsReference,
    copyValue,
    createWorkspaceTask,
    createFolder,
    renameFolder,
    deleteFolder,
    selectWorkspaceItem,
    openImportedCanvas,
    locateGenerationSource,
    renameWorkspaceItem,
    moveWorkspaceItem,
    commitMovedSession,
    showMoveError,
    deleteWorkspaceItem,
    selectNavigationView,
  }
}

export type AppActions = ReturnType<typeof useAppActions>
