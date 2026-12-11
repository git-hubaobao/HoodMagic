import type { ImageArtifact } from '@hoodmagic/image-core'

import { createImageRuntimeLifecycle } from '../images/ImageRuntimeLifecycle'
import type { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import type { ImageTaskCoordinator } from '../images/imageTaskCoordinator'
import type { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { registerImageIpc } from '../images/registerImageIpc'
import type { NativeImageOriginal } from '../images/registerImageIpcContracts'
import type { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import type { ProviderConfigurationMutationGuard } from '../media/mediaConfigurationV5Contracts'
import type { RemovedProviderModelBinding } from '../media/ProviderModelRemoval'
import type { ProviderModelDiscoveryService } from '../media/discovery/ProviderModelDiscoveryService'
import { ProviderInstallationRemovalService } from '../media/installations/ProviderInstallationRemovalService'
import { resolveTextExecutionBinding } from '../features/generation/text/TextExecutionBinding'
import { TextExecutionEvidenceStore } from '../features/generation/text/TextExecutionEvidenceStore'
import type { VideoToolDataStore } from './MainCoreAssetDependencies'
import { BrowserWindow, dialog, ipcMain, net, shell, writeFile } from './MainCorePlatformDependencies'

type MainCoreImageRuntimeServicesInput = Readonly<{
  getVideoToolDataDir?: () => string
  configurationMutationGuard: ProviderConfigurationMutationGuard
  onManagedModelsRemoved?: (bindings: readonly RemovedProviderModelBinding[]) => void
  disposeImageTaskCoordinator: () => Promise<void>
  getImageReferenceStagingService: () => ImageReferenceStagingService
  getImageTaskCoordinator: () => ImageTaskCoordinator
  getImageTaskEventBus: () => ImageTaskEventBus
  getMediaConfigurationV5Service: () => MediaConfigurationV5Service
  getProviderModelDiscoveryService: () => ProviderModelDiscoveryService
  getVideoToolDataStore: () => VideoToolDataStore
  readImageArtifacts: () => Promise<readonly ImageArtifact[]>
  resolveNativeImageArtifact?: (artifactId: string) => Promise<NativeImageOriginal | undefined>
}>

export const createMainCoreImageRuntimeServices = ({
  configurationMutationGuard,
  onManagedModelsRemoved,
  disposeImageTaskCoordinator,
  getImageReferenceStagingService,
  getImageTaskCoordinator,
  getImageTaskEventBus,
  getMediaConfigurationV5Service,
  getProviderModelDiscoveryService,
  getVideoToolDataStore,
  readImageArtifacts,
  resolveNativeImageArtifact,
  getVideoToolDataDir,
}: MainCoreImageRuntimeServicesInput) => {
  let imageRuntimeLifecycle: ReturnType<typeof createImageRuntimeLifecycle> | undefined
  let imageIpcRegistered = false

  const getImageRuntimeLifecycle = () => {
    imageRuntimeLifecycle ??= createImageRuntimeLifecycle({
      subscribeToTaskEvents: (callback) => getImageTaskEventBus().subscribe(callback),
      getWindows: () => BrowserWindow.getAllWindows(),
      disposeCoordinator: disposeImageTaskCoordinator,
    })
    return imageRuntimeLifecycle
  }

  const registerImageIpcOnce = (): void => {
    if (imageIpcRegistered) return
    registerImageIpc(
      { handle: (channel, handler) => ipcMain.handle(channel, (event, ...args) => handler(event, ...args)) },
      {
        mediaConfigurationV5Service: getMediaConfigurationV5Service(),
        ...(getVideoToolDataDir ? {
          resolveTextModelExecution: async (modelConfigId: string) => {
            try {
              const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(modelConfigId, 'text')
              const execution = resolveTextExecutionBinding(binding)
              return await new TextExecutionEvidenceStore(getVideoToolDataDir()).project(execution.executionScope)
            } catch {
              return undefined
            }
          },
        } : {}),
        providerModelDiscoveryService: getProviderModelDiscoveryService(),
        providerInstallationRemovalService: new ProviderInstallationRemovalService({
          dataStore: getVideoToolDataStore(),
          mediaConfigurationV5Service: getMediaConfigurationV5Service(),
          configurationMutationGuard,
          ...(onManagedModelsRemoved ? { onManagedModelsRemoved } : {}),
        }),
        stagingService: getImageReferenceStagingService(),
        taskCoordinator: getImageTaskCoordinator(),
        readArtifacts: readImageArtifacts,
        ...(resolveNativeImageArtifact ? { resolveNativeArtifact: resolveNativeImageArtifact } : {}),
        showOpenDialog: (options) => dialog.showOpenDialog(options),
        showSaveDialog: (options) => dialog.showSaveDialog(options),
        fetchControlledArtifact: (url) => net.fetch(url),
        writeDownloadFile: async (path, bytes) => {
          await writeFile(path, bytes)
        },
        showItemInFolder: (path) => {
          void shell.showItemInFolder(path)
        },
      },
    )
    imageIpcRegistered = true
  }

  return { getImageRuntimeLifecycle, registerImageIpcOnce }
}
