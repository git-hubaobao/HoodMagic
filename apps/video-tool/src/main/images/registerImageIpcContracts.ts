import type { ImageArtifact } from '@hoodmagic/image-core'
import type { ProviderModelDiscoveryService } from '../media/discovery/ProviderModelDiscoveryService'
import type { ProviderInstallationRemovalService } from '../media/installations/ProviderInstallationRemovalService'
import type { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import type { ImageReferenceStagingService } from './imageReferenceStagingService'
import type { ImageTaskCoordinator } from './imageTaskCoordinator'
import type { TextModelExecutionPublicDto } from '../../shared/textModelExecution'

export type ImageIpcHandler = (_event: unknown, ...args: unknown[]) => unknown

export type ImageIpcRegistrar = {
  handle(channel: string, handler: ImageIpcHandler): void
}

export type NativeImageOriginal = Readonly<{
  id: string
  filePath: string
  mimeType: string
  sizeBytes: number
  contentHash: string
  bytes: Uint8Array
}>

export type ImageIpcDependencies = {
  resolveTextModelExecution?: (modelConfigId: string) => Promise<TextModelExecutionPublicDto | undefined>
  mediaConfigurationV5Service: Pick<
    MediaConfigurationV5Service,
    | 'listProviderCapabilityManifest'
    | 'listRuntimeCatalog'
    | 'listRendererGenerationRuntimeCatalog'
    | 'createProviderProfile'
    | 'createProviderConnection'
    | 'replaceProviderConnectionCredentials'
    | 'createMediaModelFromPreset'
    | 'createMediaModel'
    | 'setMediaModelEnabled'
    | 'setDefaultMediaModel'
    | 'executeProviderConnectionTest'
  >
  providerModelDiscoveryService?: Pick<ProviderModelDiscoveryService, 'listDiscoveryState' | 'syncProviderModels'>
  providerInstallationRemovalService?: ProviderInstallationRemovalService
  stagingService: Pick<ImageReferenceStagingService, 'stageBytes' | 'stagePaths' | 'stageArtifact' | 'release'> & Partial<Pick<ImageReferenceStagingService, 'restageHistoricalReference'>>
  taskCoordinator: Pick<ImageTaskCoordinator, 'create' | 'cancel' | 'delete' | 'list'>
  readArtifacts(): Promise<readonly ImageArtifact[]>
  resolveNativeArtifact?(artifactId: string): Promise<NativeImageOriginal | undefined>
  showOpenDialog(options: {
    properties: Array<'openFile' | 'multiSelections'>
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePaths: string[] }>
  showSaveDialog(options: {
    defaultPath: string
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePath?: string }>
  fetchControlledArtifact(url: string): Promise<Response>
  writeDownloadFile(path: string, bytes: Uint8Array): Promise<void>
  showItemInFolder(path: string): void
}

export class ImageIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid Image IPC request: ${message}`)
    this.name = 'ImageIpcValidationError'
  }
}
