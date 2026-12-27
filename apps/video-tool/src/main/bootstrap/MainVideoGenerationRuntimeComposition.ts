import {VideoGenerationRequestPreparer} from '../features/generation/video/VideoGenerationRequestPreparer'
import { prepareAndDetectVideoFaces } from '../features/generation/video/VideoFaceDetectionPreparation'
import { getOfficialVideoFaceDetectionService } from './OfficialVideoTaskService'
import { createManagedVideoInlineMedia } from './MainVideoInlineMedia'
import { createManagedVideoInlineImage } from './MainVideoInlineImage'
import { supportsInlineLocalImage } from '../features/generation/video/VideoGenerationReferenceTransport'
import { storageConfigForAsset } from '../services/objectStorage/objectStorageConnections'
import { getAssetLibraryKind, type ProviderHttpClient } from '@hoodmagic/video-core'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { createAuthoritativeVideoReferenceResolver } from '../features/generation/video/authoritativeVideoReferenceResolver'
import { createVideoGenerationComposition } from '../features/generation/video/videoGenerationComposition'
import { buildPublicUrl } from '../services/objectStorage/objectStorageService'
import { resolveB15PackagedFixtureVideoTaskLifetime } from './b15PackagedFixtureVideoTaskLifetime'
import type { ObjectStorageService } from './MainCoreAssetDependencies'
import type { GenerationStorageRuntime } from './MainCoreImageDependencies'
import type {
  GenerationRuntimeHost,
  MediaConfigurationV5Service,
  ProviderGenerationAdapterRegistry,
  VideoResultStore,
} from './MainCoreMediaDependencies'
import type { AssetItem, VideoToolData, WorkflowDocument } from './MainCorePlatformDependencies'
import {
  createHash,
  createReadStream,
  isAbsolute,
  relative,
  resolve,
  sep,
  stat,
} from './MainVideoGenerationFileDependencies'
import { join } from 'node:path'
import { createRoutedVideoTaskService } from './RoutedVideoTaskService'

type PromoteGeneratedVideoReference = (
  input: Readonly<{
    workflowId: string
    runId: string
    nodeId: string
    artifactId: string
    mediaKind: 'image' | 'video' | 'audio'
    contentIdentity: string
    signal?: AbortSignal
  }>,
) => Promise<string | undefined>

export type MainVideoGenerationRuntimeCompositionDependencies = Readonly<{
  resolveOfficialPortrait?: import('../features/generation/video/OfficialPortraitReferences').OfficialPortraitResolver
  resolveWorkbenchContent?: import('../features/generation/video/authoritativeVideoReferenceResolver').AuthoritativeVideoReferenceResolverOptions['resolveWorkbenchContent']
  resolveStoryboardCellContent?: import('../features/generation/video/authoritativeVideoReferenceResolver').AuthoritativeVideoReferenceResolverOptions['resolveStoryboardCellContent']
  getHost(): GenerationRuntimeHost
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  readVideoToolData(): Promise<VideoToolData>
  /** Main-only lazy upgrade of independently owned transfer inputs from their verified originals. */
  ensureImportedOwnerMediaFacts?(assetId: string): Promise<AssetItem | undefined>
  resolveGenerationArtifactInlineMedia?(artifact:GenerationArtifact,expectedContentIdentity:string,signal?:AbortSignal):Promise<string|undefined>
  resolveGenerationArtifactMediaFacts?(artifact: GenerationArtifact): Promise<import('../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
  getGenerationStorageRuntime(): GenerationStorageRuntime
  /** Required for active V5 video execution. A missing service fails closed. */
  getMediaConfigurationV5Service?(): MediaConfigurationV5Service
  generationAdapterRegistry: ProviderGenerationAdapterRegistry
  thirdPartyVideoHttpClient?: ProviderHttpClient
    providerHttpClient?: ProviderHttpClient
  getGeneratedVideoResultsDir(): string
  getLocalAssetResultsDir(): string
  getVideoResultStore(): VideoResultStore
  objectStorageService: ObjectStorageService
  resolveAnnotation?: import('../features/generation/video/VideoAnnotationPreparation').VideoAnnotationResolver
    resolveAnnotationAsset?: (id: string) => import('@hoodmagic/video-core').AssetItem | undefined | Promise<import('@hoodmagic/video-core').AssetItem | undefined>
    resolveAttachments?: import('../features/generation/video/VideoOperationAttachments').VideoAttachmentResolver
}>

const ownedPath = (rootDirectory: string, filePath: string): boolean => {
  const relativePath = relative(resolve(rootDirectory), resolve(filePath))
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  )
}

const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Uint8Array)
  return hash.digest('hex')
}

const extensionForVideoReferenceMimeType = (mimeType: string): string | undefined =>
  ({
    'audio/aac': 'aac',
    'audio/flac': 'flac',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'video/x-m4v': 'm4v',
    'video/x-matroska': 'mkv',
  })[mimeType]

const staticVideoReferenceObjectKey = (contentHash: string, extension: string): string =>
  `video-inputs/sha256/${contentHash.slice(0, 2)}/${contentHash}.${extension}`

const createOwnedLocalVideoReferencePromoter =
  (dependencies: MainVideoGenerationRuntimeCompositionDependencies) =>
  async (
    input: Readonly<{
      asset: AssetItem
      expectedContentIdentity: string
      signal?: AbortSignal
    }>,
  ): Promise<string | undefined> => {
    if (input.signal?.aborted) return undefined
    const expectedHash = /^sha256:([a-f0-9]{64})$/u.exec(input.expectedContentIdentity)?.[1]
    const extension = input.asset.mimeType ? extensionForVideoReferenceMimeType(input.asset.mimeType) : undefined
    if (
      !expectedHash ||
      !extension ||
      input.asset.contentHash !== expectedHash ||
      !input.asset.localFilePath ||
      !input.asset.mimeType ||
      !Number.isSafeInteger(input.asset.sizeBytes) ||
      (input.asset.sizeBytes ?? 0) <= 0 ||
      !ownedPath(dependencies.getLocalAssetResultsDir(), input.asset.localFilePath)
    ) {
      return undefined
    }
    const info = await stat(input.asset.localFilePath).catch(() => undefined)
    if (input.signal?.aborted || !info?.isFile() || info.size !== input.asset.sizeBytes) return undefined
    if ((await sha256File(input.asset.localFilePath)) !== expectedHash || input.signal?.aborted) return undefined

    const objectStorageConfig = (await dependencies.readVideoToolData()).settings.objectStorage
    const objectKey = staticVideoReferenceObjectKey(expectedHash, extension)
    const existing = await dependencies.objectStorageService.headObject(objectKey, objectStorageConfig)
    if (input.signal?.aborted) return undefined
    if (existing.exists) {
      if (existing.size !== info.size || existing.contentHash !== expectedHash) return undefined
      return buildPublicUrl(objectStorageConfig, objectKey)
    }
    const uploaded = await dependencies.objectStorageService.uploadFile(
      {
        filePath: input.asset.localFilePath,
        fileName: `reference.${extension}`,
        mimeType: input.asset.mimeType,
        size: info.size,
        objectKey,
        contentHash: expectedHash,
      },
      objectStorageConfig,
    )
    return input.signal?.aborted || uploaded.size !== info.size ? undefined : uploaded.publicUrl
  }

/**
 * Re-derives a public asset URL from the active Main-owned object-storage
 * configuration. It deliberately ignores an AssetItem URL so an uploaded
 * remote-reference can never smuggle a signed, stale, or renderer-supplied
 * transport into a provider request.
 */
const createOwnedPublicVideoReferenceResolver =
  (dependencies: MainVideoGenerationRuntimeCompositionDependencies) =>
  async (
    input: Readonly<{
      asset: AssetItem
      expectedContentIdentity: string
      signal?: AbortSignal
    }>,
  ): Promise<string | undefined> => {
    if (input.signal?.aborted) return undefined
    const expectedHash = /^sha256:([a-f0-9]{64})$/u.exec(input.expectedContentIdentity)?.[1]
    const asset = input.asset
    if (
      !expectedHash ||
      asset.contentHash !== expectedHash ||
      asset.sourceType !== 'remote' ||
      !asset.objectStorageVendor ||
      !asset.objectStorageBucket ||
      !asset.objectStorageKey ||
      !Number.isSafeInteger(asset.sizeBytes) ||
      (asset.sizeBytes ?? 0) <= 0
    ) {
      return undefined
    }
    const objectStorageConfig = storageConfigForAsset((await dependencies.readVideoToolData()).settings, asset)
    if (!objectStorageConfig) return undefined
    if (
      input.signal?.aborted ||
      !objectStorageConfig.enabled ||
      asset.objectStorageVendor !== objectStorageConfig.vendor ||
      asset.objectStorageBucket !== objectStorageConfig.bucket
    ) {
      return undefined
    }
    const head = await dependencies.objectStorageService.headObject(asset.objectStorageKey, objectStorageConfig)
    if (input.signal?.aborted || !head.exists || head.size !== asset.sizeBytes || head.contentHash !== expectedHash) {
      return undefined
    }
    try {
      return buildPublicUrl(objectStorageConfig, asset.objectStorageKey)
    } catch {
      return undefined
    }
  }

/**
 * Owns the Main-only V2 video composition boundary. It deliberately keeps
 * renderer claims, provider URLs, and credentials out of IPC and graph state.
 */
export const createMainVideoGenerationRuntimeComposition = (
  dependencies: MainVideoGenerationRuntimeCompositionDependencies,
) => {
  let promoteGeneratedVideoReference: PromoteGeneratedVideoReference = async () => undefined
  const providerTaskLifetimeMs = resolveB15PackagedFixtureVideoTaskLifetime()
  const references = createAuthoritativeVideoReferenceResolver({
      ...(dependencies.resolveWorkbenchContent ? { resolveWorkbenchContent: dependencies.resolveWorkbenchContent } : {}),
      ...(dependencies.resolveStoryboardCellContent ? { resolveStoryboardCellContent: dependencies.resolveStoryboardCellContent } : {}),
      queries: {
        getRun: (runId) => dependencies.getHost().queries.getRun(runId),
        getArtifacts: (runId) => dependencies.getHost().queries.getArtifacts(runId),
      },
      readAsset: async (assetId) => {
        const asset = (await dependencies.readVideoToolData()).assetCache.items.find((item) => item.id === assetId)
        if (asset && (asset.localAssetOwner || getAssetLibraryKind(asset) === 'local') && dependencies.ensureImportedOwnerMediaFacts)
          return dependencies.ensureImportedOwnerMediaFacts(assetId)
        return asset ?? (await dependencies.resolveAnnotationAsset?.(assetId))
      },
      inlineLocalMedia: async ({asset,expectedContentIdentity,modelConfigId,signal}) => {
        const binding=await dependencies.getMediaConfigurationV5Service?.().resolveRuntimeBinding(modelConfigId,'video')
        if(binding?.providerDefinitionId!=='google'||binding.adapterId!=='google.video')return undefined
        const inline = await createManagedVideoInlineMedia(dependencies.getLocalAssetResultsDir(),asset,expectedContentIdentity,signal)
        if (!inline) throw new Error('video_inline_media_unavailable')
        return inline
      },
      inlineGenerationArtifact: async ({artifact,expectedContentIdentity,modelConfigId,signal}) => {
        const binding = await dependencies.getMediaConfigurationV5Service?.().resolveRuntimeBinding(modelConfigId,'video')
        if (binding?.providerDefinitionId !== 'google' || binding.adapterId !== 'google.video') return undefined
        if (artifact.mediaKind === 'image') {
          const inline = await dependencies.resolveGenerationArtifactInlineMedia?.(artifact,expectedContentIdentity,signal)
          if (!inline) throw new Error('video_inline_media_unavailable')
          return inline
        }
        if (artifact.mediaKind !== 'video') throw new Error('video_inline_media_unavailable')
        const file = await composition.resolveArtifact(artifact.id,expectedContentIdentity)
        if (!file) throw new Error('video_inline_media_unavailable')
        const inline = await createManagedVideoInlineMedia(dependencies.getGeneratedVideoResultsDir(),{
          assetType:'Video',localFilePath:file.filePath,mimeType:file.mimeType,sizeBytes:file.sizeBytes,contentHash:file.sha256,
        },expectedContentIdentity,signal)
        if (!inline) throw new Error('video_inline_media_unavailable')
        return inline
      },
      inlineLocalImage: async ({ asset, expectedContentIdentity, modelConfigId, signal }) => {
        const binding = await dependencies.getMediaConfigurationV5Service?.().resolveRuntimeBinding(modelConfigId, 'video')
        if (!binding || !supportsInlineLocalImage(binding)) return undefined
        return createManagedVideoInlineImage(dependencies.getLocalAssetResultsDir(), asset, expectedContentIdentity, signal)
      },
      promoteLocalAsset: createOwnedLocalVideoReferencePromoter(dependencies),
      resolvePublicAsset: createOwnedPublicVideoReferenceResolver(dependencies),
      promoteGenerationArtifact: (input) => promoteGeneratedVideoReference(input),
      ...(dependencies.resolveGenerationArtifactMediaFacts ? { resolveGenerationArtifactMediaFacts: dependencies.resolveGenerationArtifactMediaFacts } : {}),
    } )
  const faceDetection = getOfficialVideoFaceDetectionService(dependencies.providerHttpClient)
  const composition = createVideoGenerationComposition({
    ...(dependencies.resolveOfficialPortrait ? { resolveOfficialPortrait: dependencies.resolveOfficialPortrait } : {}),
    ...(dependencies.ensureImportedOwnerMediaFacts ? { resolveAssetMediaFacts: async (assetId: string) => (await dependencies.ensureImportedOwnerMediaFacts!(assetId))?.videoInputMediaFacts } : {}),
    ...(dependencies.resolveGenerationArtifactMediaFacts ? { resolveGenerationArtifactMediaFacts: dependencies.resolveGenerationArtifactMediaFacts } : {}),
    detectFaces: (input) => prepareAndDetectVideoFaces(input, {
      resolveBinding: async (modelConfigId) => {
        const service = dependencies.getMediaConfigurationV5Service?.()
        if (!service) throw new Error('V5 video runtime configuration is unavailable.')
        const binding = await service.resolveRuntimeBinding(modelConfigId, 'video')
        dependencies.generationAdapterRegistry.assertRuntimeBinding(binding, input.draftId.startsWith('chat:') ? 'chat' : 'canvas')
        return binding
      },
      readAsset: async (assetId) => {
        const asset = (await dependencies.readVideoToolData()).assetCache.items.find(item => item.id === assetId)
        return asset && dependencies.ensureImportedOwnerMediaFacts
          ? (await dependencies.ensureImportedOwnerMediaFacts(assetId)) ?? asset : asset
      },
      getRun: id => dependencies.getHost().queries.getRun(id),
      getArtifacts: id => dependencies.getHost().queries.getArtifacts(id),
      references,
      service: faceDetection,
    }),
    invalidateFaces: (draftId) => faceDetection.invalidate(draftId),
    getHost: dependencies.getHost,
    getWorkflow: dependencies.getWorkflow,
    resolveRuntimeBinding: async (modelConfigId, mediaKind) => {
      const service = dependencies.getMediaConfigurationV5Service?.()
      if (!service) throw new Error('V5 video runtime configuration is unavailable.')
      const binding = await service.resolveRuntimeBinding(modelConfigId, mediaKind)
      dependencies.generationAdapterRegistry.assertRuntimeBinding(binding, 'canvas')
      return binding
    },
    getProviderTaskRoutingSnapshot: async (runId) => {
      const host = dependencies.getHost()
      const run = await host.queries.requireRun(runId)
      return dependencies
        .getGenerationStorageRuntime()
        .store.transact(run.workflowId, (unitOfWork) => unitOfWork.getProviderTaskRoutingSnapshot(run.id))
    },
    createTaskService: (route) => {
      return createRoutedVideoTaskService(route.provider, { httpClient: dependencies.providerHttpClient, thirdPartyHttpClient: dependencies.thirdPartyVideoHttpClient, routingDirectory: join(dependencies.getGeneratedVideoResultsDir(), '.task-routes') })
    },
    references,
    artifactDirectory: dependencies.getGeneratedVideoResultsDir(),
    ...(dependencies.resolveAnnotation ? { resolveAnnotation: dependencies.resolveAnnotation } : {}),
      ...(dependencies.resolveAnnotationAsset ? { resolveAnnotationAsset: dependencies.resolveAnnotationAsset } : {}),
      ...(dependencies.resolveAttachments ? {resolveAttachments:dependencies.resolveAttachments} : {}),
    resultStore: dependencies.getVideoResultStore(),
    ...(providerTaskLifetimeMs === undefined ? {} : { providerTaskLifetimeMs }),
    runtimeV2Enabled: process.env.HOODMAGIC_GENERATION_VIDEO_V2 !== '0',
  })

  return Object.freeze({
    ...composition,
    getAuxiliaryPreparation: () => ({
      resolveReference: references.resolve,
      prepareRun: (run: import('@hoodmagic/generation-core').GenerationRun) => new VideoGenerationRequestPreparer({
        ...(dependencies.resolveOfficialPortrait ? { resolveOfficialPortrait: dependencies.resolveOfficialPortrait } : {}),
        references, resolveRuntimeBinding: async (modelConfigId) => {
          const service=dependencies.getMediaConfigurationV5Service?.()
          if(!service)throw new Error('V5 runtime is unavailable.')
          const binding=await service.resolveRuntimeBinding(modelConfigId,'video')
          dependencies.generationAdapterRegistry.assertRuntimeBinding(binding,'canvas')
          return binding
        },
        resolveMediaModel:async()=>undefined,getMediaProviderCredential:async()=>undefined,
      }).prepare(run),
    }),
    bindGenerationArtifactPromoter: (promoter: PromoteGeneratedVideoReference): void => {
      promoteGeneratedVideoReference = promoter
    },
  })
}
