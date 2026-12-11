import { canRegenerateHistoricalVideo } from '../../shared/videoHistoryReplay'
import { createHash } from 'node:crypto'
import { toRendererVideoTask } from '../videoTaskMediaProjection'
import { registerUserPreferenceIpc } from './registerUserPreferenceIpc'
import {
  createVideoConversation,
  createVideoProject,
  deleteVideoConversation,
  getVideoSessionState,
  moveVideoConversation,
  renameVideoConversation,
  sanitizeVideoToolSettings,
  setActiveVideoConversation,
  setActiveVideoProject,
  type VideoSessionState,
  type VideoToolData,
  type VideoToolSettings,
} from '@hoodmagic/storage'
import type { VideoGenerationRequest, VideoTask } from '@hoodmagic/video-core'
import { ipcMain, shell } from 'electron'

import type { VideoToolSessionState } from '../../shared/video'
import type { ProjectCleanupCoordinator } from '../projectCleanup'
import { projectVideoToolSessionState } from '../registerWorkspaceIpc'
import type { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import type { VideoTaskCoordinator } from '../videoTaskCoordinator'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WindowAppearanceTheme } from '../../shared/windowAppearance'

/** Registers user-session, project, settings, and direct video task IPC. */
export const registerWorkspaceAndVideoIpc = (dependencies: {
  dataStore: VideoToolDataStore
  readData(): Promise<VideoToolData>
  redactSettings(settings: VideoToolSettings): VideoToolSettings
  getProjectCleanupCoordinator(): ProjectCleanupCoordinator
  getVideoTaskCoordinator(): VideoTaskCoordinator
  hasUnsavedVideoAnnotations?(workspaceItemId: string, source: import('@hoodmagic/video-core').VideoPrimarySourceIdentity): boolean
  draftReferences?: Pick<ImageReferenceStagingService, 'projectChatDraftReferences'>
  onAppearanceThemeSaved?: (theme: WindowAppearanceTheme) => void
}): void => {
  registerUserPreferenceIpc(ipcMain, dependencies.dataStore, dependencies.onAppearanceThemeSaved)
  ipcMain.handle('video-tool:get-settings', async (): Promise<VideoToolSettings> => {
    const data = await dependencies.readData()
    return dependencies.redactSettings(data.settings)
  })

  ipcMain.handle('video-tool:get-session-state', async (): Promise<VideoToolSessionState> => {
    return projectVideoToolSessionState(await dependencies.readData(), dependencies.draftReferences)
  })

  ipcMain.handle(
    'video-tool:create-conversation',
    async (_event, projectId?: string | null): Promise<VideoSessionState> => {
      const nextData = await dependencies.dataStore.transact(
        (current) => createVideoConversation(current, projectId ? { projectId } : {}).data,
      )
      return getVideoSessionState(nextData)
    },
  )

  ipcMain.handle(
    'video-tool:set-active-conversation',
    async (_event, conversationId: string): Promise<VideoSessionState> => {
      const nextData = await dependencies.dataStore.transact((current) =>
        setActiveVideoConversation(current, conversationId),
      )
      return getVideoSessionState(nextData)
    },
  )

  ipcMain.handle('video-tool:set-active-project', async (_event, projectId: unknown): Promise<VideoSessionState> => {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new TypeError('projectId must be a non-empty string.')
    }
    const nextData = await dependencies.dataStore.transact((current) => setActiveVideoProject(current, projectId))
    return getVideoSessionState(nextData)
  })

  ipcMain.handle('video-tool:create-project', async (_event, name: string): Promise<VideoSessionState> => {
    const nextData = await dependencies.dataStore.transact((current) => createVideoProject(current, name).data)
    return getVideoSessionState(nextData)
  })

  ipcMain.handle('video-tool:delete-project', async (_event, projectId: string): Promise<VideoSessionState> => {
    return dependencies.getProjectCleanupCoordinator().deleteProject(projectId)
  })

  ipcMain.handle(
    'video-tool:delete-conversation',
    async (_event, conversationId: string): Promise<VideoSessionState> => {
      const nextData = await dependencies.dataStore.transact((current) =>
        deleteVideoConversation(current, conversationId),
      )
      return getVideoSessionState(nextData)
    },
  )

  ipcMain.handle(
    'video-tool:rename-conversation',
    async (_event, conversationId: string, title: string): Promise<VideoSessionState> => {
      const nextData = await dependencies.dataStore.transact((current) =>
        renameVideoConversation(current, conversationId, title),
      )
      return getVideoSessionState(nextData)
    },
  )

  ipcMain.handle(
    'video-tool:move-conversation',
    async (_event, conversationId: string, projectId?: string | null): Promise<VideoSessionState> => {
      const nextData = await dependencies.dataStore.transact((current) =>
        moveVideoConversation(current, conversationId, projectId ?? undefined),
      )
      return getVideoSessionState(nextData)
    },
  )

  ipcMain.handle(
    'video-tool:save-settings',
    async (_event, settings: VideoToolSettings): Promise<VideoToolSettings> => {
      const nextSettings = sanitizeVideoToolSettings(settings)
      delete nextSettings.objectStorageConnections
      delete nextSettings.defaultObjectStorageConnectionId
      delete nextSettings.seedanceAssetRegistration
      delete nextSettings.network
      delete nextSettings.providerOrderPreferences
      const nextData = await dependencies.dataStore.transact((current) => ({
        ...current,
        settings: {
          ...nextSettings,
          ...(current.settings.libraryViewPreferences ? { libraryViewPreferences: current.settings.libraryViewPreferences } : {}),
          ...(current.settings.providerOrderPreferences ? { providerOrderPreferences: current.settings.providerOrderPreferences } : {}),
          objectStorage: current.settings.objectStorage,
          ...(current.settings.objectStorageConnections
            ? { objectStorageConnections: current.settings.objectStorageConnections }
            : {}),
          ...(current.settings.defaultObjectStorageConnectionId
            ? { defaultObjectStorageConnectionId: current.settings.defaultObjectStorageConnectionId }
            : {}),
          ...(current.settings.seedanceAssetRegistration
            ? { seedanceAssetRegistration: current.settings.seedanceAssetRegistration }
            : {}),
          ...(current.settings.network ? { network: current.settings.network } : {}),
        },
      }))
      dependencies.onAppearanceThemeSaved?.(nextData.settings.appearanceTheme ?? 'dark')
      return dependencies.redactSettings(nextData.settings)
    },
  )

  ipcMain.handle(
    'video-tool:create-video-task',
    async (_event, request: VideoGenerationRequest): Promise<VideoTask> => {
      if (!request || typeof request.modelConfigId !== 'string' || !request.modelConfigId.trim()) {
        throw new Error('model_protocol_retired')
      }
      if (request.mode === 'edit' && request.conversationId && request.primarySource &&
        dependencies.hasUnsavedVideoAnnotations?.(request.conversationId, request.primarySource))
        throw new Error('video_annotation_unsaved')
      return dependencies.getVideoTaskCoordinator().createTask(request, {
        kind: 'quick_generate',
        ...(request.conversationId ? { conversationId: request.conversationId } : {}),
      })
    },
  )

  const replayingVideos = new Map<string, Promise<VideoTask>>()
  const videoRecipe = async (input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid historical video intent.')
    const value = input as Record<string, unknown>
    if (Object.keys(value).some(key => !['taskId','workspaceItemId','commandId'].includes(key)) || typeof value.taskId !== 'string' || typeof value.workspaceItemId !== 'string') throw new TypeError('Invalid historical video owner.')
    const data = await dependencies.readData(), source = data.tasks.find(task => task.id === value.taskId)
    if (!source?.request || source.origin?.kind === 'workflow' || source.conversationId !== value.workspaceItemId || !data.workspaceItems.some(item => item.id === value.workspaceItemId && item.kind === 'chat')) throw new Error('Historical video owner unavailable.')
    const {provider: _provider, providerAttachments: _transport, officialAssetReferences: _officialProof, callbackUrl: _callback, ...intent} = source.request
    if (!intent.modelConfigId) throw new Error('Historical video model unavailable.')
    return {source, intent}
  }
  ipcMain.handle('video-tool:video-task-recipe', async (_event, input: unknown) => {
    const {intent} = await videoRecipe(input)
    const data = await dependencies.readData()
    const references: {assetId:string; role:import('@hoodmagic/video-core').VideoContentRole}[] = []
    let unavailableReferenceCount = 0
    for (const content of intent.content) {
      if(content.type === 'text') continue
      const url = content.type === 'image_url' ? content.image_url.url : content.type === 'video_url' ? content.video_url.url : content.audio_url.url
      const asset = data.assetCache.items.find(asset=>asset.status === 'Active' && (asset.assetUrl === url || asset.url === url))
      if(asset) references.push({assetId:asset.id,role:content.role ?? 'reference_image'})
      else unavailableReferenceCount += 1
    }
    // Historical transport URLs remain Main-owned. Only current library identities cross this new bridge.
    return {request:{...intent,content:[{type:'text',text:intent.prompt}]},references,unavailableReferenceCount}
  })
  ipcMain.handle('video-tool:regenerate-video-task', async (_event, input: unknown) => {
    const {source, intent} = await videoRecipe(input)
    const commandId = (input as Record<string,unknown>).commandId
    if (typeof commandId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(commandId)) throw new TypeError('Invalid video command ID.')
    const taskId = `regenerate-${createHash('sha256').update(JSON.stringify([source.conversationId,source.id,commandId])).digest('hex').slice(0,40)}`
    const pending = replayingVideos.get(taskId)
    if (pending) return pending
    const operation = (async () => {
      const existing = (await dependencies.readData()).tasks.find(task => task.id === taskId)
      if (existing) return toRendererVideoTask(existing)
      if (!canRegenerateHistoricalVideo(source)) throw new Error('The previous video outcome is not settled.')
      return dependencies.getVideoTaskCoordinator().createTask(intent, {kind:'quick_generate', conversationId:source.conversationId!}, {taskId})
    })()
    replayingVideos.set(taskId, operation)
    try { return await operation } finally { replayingVideos.delete(taskId) }
  })

  ipcMain.handle('video-tool:refresh-video-task', async (_event, taskId: string): Promise<VideoTask | undefined> => {
    return dependencies.getVideoTaskCoordinator().refreshTask(taskId)
  })

  ipcMain.handle('video-tool:cancel-video-task', async (_event, taskId: string): Promise<VideoTask | undefined> => {
    return dependencies.getVideoTaskCoordinator().cancelTask(taskId)
  })

  ipcMain.handle('video-tool:delete-video-task', async (_event, taskId: string): Promise<void> => {
    const task = (await dependencies.readData()).tasks.find(item => item.id === taskId)
    if (task && task.origin?.kind !== 'workflow') throw new Error('Chat messages can only be removed with their conversation.')
    await dependencies.getVideoTaskCoordinator().deleteTask(taskId)
  })

  ipcMain.handle('video-tool:list-video-tasks', async (): Promise<VideoTask[]> => {
    return dependencies.getVideoTaskCoordinator().listTasks()
  })

  ipcMain.handle('video-tool:download-video', async (_event, taskId: string): Promise<{ filePath: string }> => {
    const result = await dependencies.getVideoTaskCoordinator().downloadTask(taskId)
    void shell.showItemInFolder(result.filePath)
    return result
  })
}
