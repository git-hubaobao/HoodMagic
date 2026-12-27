import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { createBuiltInProviderCapabilityRegistry } from '../media/registry/builtInProviderCapabilityRegistry'
import type { ProviderGenerationAdapterRegistry } from '../media/runtime/ProviderGenerationAdapterRegistry'
import type { VideoResultStoreOptions } from '../videos/videoResultStore'
import type { CredentialStore, VideoToolDataStore } from './MainCoreAssetDependencies'
import {
  MediaConfigurationV5Service,
  type MediaProviderAdmissionCoordinator,
  resolveVideoGenerationConfig,
  type TaskEventBus,
  VideoResultStore,
  VideoTaskCoordinator,
} from './MainCoreMediaDependencies'
import { BrowserWindow, type VideoProviderType, type VideoTaskService } from './MainCorePlatformDependencies'
import { join } from 'node:path'
import { createRoutedVideoTaskService } from './RoutedVideoTaskService'

export type MainVideoTaskRuntimeDependencies = Readonly<
  {
    getVideoToolDataStore(): VideoToolDataStore
    getCredentialStore(): CredentialStore
    providerAdmission: MediaProviderAdmissionCoordinator
    getGeneratedVideoResultsDir(): string
    taskEventBus: TaskEventBus
    /** Optional injection avoids a duplicate service once the parent composition is updated. */
    getMediaConfigurationV5Service?(): MediaConfigurationV5Service
    generationAdapterRegistry?: ProviderGenerationAdapterRegistry
    thirdPartyVideoHttpClient?: ProviderHttpClient
    providerHttpClient?: ProviderHttpClient
    videoResultStoreOptions?: Omit<VideoResultStoreOptions, 'directory'>
    resolveOperationSource?: import('../videoTaskCoordinatorContracts').VideoTaskCoordinatorOptions['resolveOperationSource']
    resolveLocalReference?: import('../videoTaskCoordinatorContracts').VideoTaskCoordinatorOptions['resolveLocalReference']
    resolveAnnotation?: import('../features/generation/video/VideoAnnotationPreparation').VideoAnnotationResolver
    resolveAnnotationAsset?: (id: string) => import('@hoodmagic/video-core').AssetItem | undefined | Promise<import('@hoodmagic/video-core').AssetItem | undefined>
    resolveOfficialReferences?: import('../videoTaskCoordinatorContracts').VideoTaskCoordinatorOptions['resolveOfficialReferences']
    resolveAttachments?: import('../features/generation/video/VideoOperationAttachments').VideoAttachmentResolver
  } & Record<string, unknown>
>

/** Keeps direct quick video tasks behind a V5-only Main-process boundary. */
export const createMainVideoTaskRuntime = (dependencies: MainVideoTaskRuntimeDependencies) => {
  let videoResultStore: VideoResultStore | undefined
  let videoTaskCoordinator: VideoTaskCoordinator | undefined
  let ownedMediaConfigurationV5Service: MediaConfigurationV5Service | undefined

  const getVideoResultStore = (): VideoResultStore => {
    videoResultStore ??= new VideoResultStore({
      ...dependencies.videoResultStoreOptions,
      directory: dependencies.getGeneratedVideoResultsDir(),
    })
    return videoResultStore
  }
  const createProviderService = (provider: VideoProviderType): VideoTaskService => {
    return createRoutedVideoTaskService(provider, { httpClient: dependencies.providerHttpClient, thirdPartyHttpClient: dependencies.thirdPartyVideoHttpClient, routingDirectory: join(dependencies.getGeneratedVideoResultsDir(), '.task-routes') })
  }
  const getMediaConfigurationV5Service = (): MediaConfigurationV5Service => {
    const injected = dependencies.getMediaConfigurationV5Service?.()
    if (injected) return injected
    ownedMediaConfigurationV5Service ??= new MediaConfigurationV5Service({
      catalogStore: {
        read: async () => {
          const catalog = (await dependencies.getVideoToolDataStore().read()).providerConfigurationV5
          if (!catalog) throw new Error('Provider configuration V5 is unavailable.')
          return catalog as never
        },
        // Direct task execution never mutates provider configuration.
        transact: async () => {
          throw new Error('Provider configuration V5 mutation is unavailable from direct video tasks.')
        },
      },
      credentialStore: dependencies.getCredentialStore(),
      registry: createBuiltInProviderCapabilityRegistry(),
    })
    return ownedMediaConfigurationV5Service
  }
  const getVideoTaskCoordinator = (): VideoTaskCoordinator => {
    videoTaskCoordinator ??= new VideoTaskCoordinator({
      ...(dependencies.resolveOfficialReferences ? { resolveOfficialReferences: dependencies.resolveOfficialReferences } : {}),
      dataStore: dependencies.getVideoToolDataStore(),
      eventBus: dependencies.taskEventBus,
      createProviderService,
      resolveVideoGenerationConfig: async (modelConfigId) =>
        resolveVideoGenerationConfig(modelConfigId, {
          directTaskRuntime: true,
          resolveRuntimeBinding: async (id, mediaKind) => {
            const binding = await getMediaConfigurationV5Service().resolveRuntimeBinding(id, mediaKind)
            dependencies.generationAdapterRegistry?.assertRuntimeBinding(binding, 'canvas')
            return binding
          },
        }),
      providerAdmission: dependencies.providerAdmission,
      videoResultStore: getVideoResultStore(),
      defaultDownloadDirectory: dependencies.getGeneratedVideoResultsDir(),
      ...(dependencies.resolveOperationSource ? { resolveOperationSource: dependencies.resolveOperationSource } : {}),
      ...(dependencies.resolveLocalReference ? {resolveLocalReference:dependencies.resolveLocalReference} : {}),
      ...(dependencies.resolveAnnotation ? { resolveAnnotation: dependencies.resolveAnnotation } : {}),
      ...(dependencies.resolveAnnotationAsset ? { resolveAnnotationAsset: dependencies.resolveAnnotationAsset } : {}),
      ...(dependencies.resolveAttachments ? { resolveAttachments: dependencies.resolveAttachments } : {}),
    })
    return videoTaskCoordinator
  }
  dependencies.taskEventBus.subscribe((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('video-tool:video-task-event', event)
    }
  })

  return Object.freeze({
    createProviderService,
    getVideoResultStore,
    getVideoTaskCoordinator,
  })
}
