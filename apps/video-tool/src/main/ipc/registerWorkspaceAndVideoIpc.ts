import { registerUserPreferenceIpc } from './registerUserPreferenceIpc'
import {
  sanitizeVideoToolSettings,
  type VideoToolData,
  type VideoToolSettings,
} from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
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
  projectFileWindow?: boolean
  dataStore: VideoToolDataStore
  readData(): Promise<VideoToolData>
  redactSettings(settings: VideoToolSettings): VideoToolSettings
  getProjectCleanupCoordinator(): ProjectCleanupCoordinator
  getVideoTaskCoordinator(): VideoTaskCoordinator
  hasUnsavedVideoAnnotations?(workspaceItemId: string, source: import('@hoodmagic/video-core').VideoPrimarySourceIdentity): boolean
  draftReferences?: Pick<ImageReferenceStagingService, 'projectChatDraftReferences'>
  onAppearanceThemeSaved?: (theme: WindowAppearanceTheme, desktop?: import('@hoodmagic/storage').DesktopPreferences) => void
}): void => {
  registerUserPreferenceIpc(ipcMain, dependencies.dataStore, dependencies.onAppearanceThemeSaved)
  ipcMain.handle('video-tool:get-settings', async (): Promise<VideoToolSettings> => {
    const data = await dependencies.readData()
    return dependencies.redactSettings(data.settings)
  })

  ipcMain.handle('video-tool:get-session-state', async (): Promise<VideoToolSessionState> => {
    return projectVideoToolSessionState(await dependencies.readData())
  })

  ipcMain.handle(
    'video-tool:save-settings',
    async (_event, settings: VideoToolSettings): Promise<VideoToolSettings> => {
      const nextSettings = sanitizeVideoToolSettings(settings)
      delete nextSettings.objectStorageConnections
      delete nextSettings.defaultObjectStorageConnectionId
      delete nextSettings.seedanceAssetRegistration
      delete nextSettings.network
      delete nextSettings.desktopPreferences
      delete nextSettings.providerOrderPreferences
      const nextData = await dependencies.dataStore.transact((current) => ({
        ...current,
        settings: {
          ...nextSettings,
          ...(current.settings.libraryViewPreferences ? { libraryViewPreferences: current.settings.libraryViewPreferences } : {}),
          ...(current.settings.desktopPreferences ? { desktopPreferences: current.settings.desktopPreferences } : {}),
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
      dependencies.onAppearanceThemeSaved?.(nextData.settings.appearanceTheme ?? 'dark', nextData.settings.desktopPreferences)
      return dependencies.redactSettings(nextData.settings)
    },
  )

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
