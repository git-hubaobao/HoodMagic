import { ipcMain } from 'electron'

import { registerAssetLibraryIpc } from '../assets/registerAssetLibraryIpc'
import { registerObjectStorageIpc } from '../assets/registerObjectStorageIpc'
import type { MainCoreRuntime } from './MainCoreRuntime'

export const registerMainAssetIpc = (core: MainCoreRuntime): void => {
  // Never expose native file paths or decoder diagnostics through annotation IPC.
  const annotationResult = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation()
    } catch {
      throw new Error('视频标注操作失败，请检查主视频、标记和时间范围后重试。编辑内容仍保留在窗口中。')
    }
  }
  ipcMain.handle('video-tool:annotation-capture', (_event, value: unknown) =>
    annotationResult(() => core.getVideoAnnotationService().capture(value)),
  )
  ipcMain.handle('video-tool:annotation-load', (_event, value: unknown) =>
    annotationResult(() => core.getVideoAnnotationService().load(value)),
  )
  ipcMain.handle('video-tool:annotation-project', (_event, value: unknown) =>
    annotationResult(() => core.getVideoAnnotationService().project(value as import('@hoodmagic/video-core').VideoAnnotationDocumentRef)),
  )
  ipcMain.handle('video-tool:annotation-save', (_event, value: unknown) =>
    annotationResult(() => core.getVideoAnnotationService().save(value)),
  )
  ipcMain.handle('video-tool:import-video-document', () => core.getVideoDocumentService().import())
  registerObjectStorageIpc({
    dataStore: core.getVideoToolDataStore(),
    readData: core.readVideoToolData,
    objectStorageService: core.objectStorageService,
    getTemporaryCredentials: core.getTemporaryCredentials,
    uploadTestFile: core.getLocalAssetUploadService().uploadObjectStorageTestFile,
  })
  registerAssetLibraryIpc({
    dataStore: core.getVideoToolDataStore(),
    readData: core.readVideoToolData,
    localAssets: core.getLocalAssetUploadService(),
    localAssetResultsDir: core.getLocalAssetResultsDir(),
    imageReferenceStagingService: core.getImageReferenceStagingService(),
    projectAssetPreviews: (assets) => core.getWorkbenchLibraryService().sources.projectAssets(assets),
  })
  core.assetPromotionLifecycle.registerIpc(ipcMain)
}
