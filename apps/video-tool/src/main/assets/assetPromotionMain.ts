import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'

import { type GenerationArtifact, type LegacyVideoRun, projectLegacyVideoRun } from '@hoodmagic/generation-core'
import type { AssetItem, ObjectStorageConfig } from '@hoodmagic/video-core'

import type {
  GenerationArtifactPromotionSource,
  PromoteGenerationArtifactRequest,
  PromoteGenerationArtifactResult,
  ResolveGenerationArtifactPromotionSourceRequest,
} from '../../shared/assetPromotion'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import {
  ObjectStoragePromotionAdapter,
  type ObjectStorageService,
  resolvePublicDomain,
} from '../services/objectStorage/objectStoragePromotionMain'
import {
  AssetPromotionService,
  createArtifactPromotionTargetKey,
  readVerifiedPromotionSource,
  verifiedImagePromotionFacts,
} from './assetPromotionServiceMain'
import type {
  ArtifactPromotionIdentity,
  ArtifactPromotionTarget,
  ArtifactRemoteLinkMatch,
  ObjectStoragePromotionTarget,
  PromoteArtifactInput,
} from './assetPromotionTypes'
import {
  GenerationArtifactPromotionRepository,
  type LocalPromotionArtifact,
} from './GenerationArtifactPromotionRepository'

export type AssetPromotionMainOptions = Readonly<{
  host: GenerationRuntimeHost
  objectStorageService: Pick<ObjectStorageService, 'deleteObject' | 'headObject' | 'uploadFile'>
  resolveObjectStorageConfig(asset?: AssetItem): Promise<ObjectStorageConfig>
  resolveObjectStorageConnections?(): Promise<ObjectStorageConfig[]>
  resolveImageArtifact(artifactId: string): Promise<(LocalPromotionArtifact & Readonly<{ id: string }>) | undefined>
  resolveNativeImageContent(contentHash: string): Promise<LocalPromotionArtifact | undefined>
  /** Main-owned immutable store proof; never resolves an arbitrary renderer URL. */
  resolveWorkbenchContent?(contentId: string): Promise<LocalPromotionArtifact | undefined>
  resolveMediaArtifact(
    artifactId: string,
    mediaKind: 'audio' | 'video',
  ): Promise<Readonly<{ filePath: string; mimeType: string }> | undefined>
  resolveLegacyVideoRun(workflowId: string, runId: string): Promise<LegacyVideoRun | undefined>
  materializePromotedGenerationAsset(asset: AssetItem): Promise<AssetItem>
  persistAsset(asset: AssetItem): Promise<AssetItem>
  now?: () => string
}>

export type AssetPromotionMain = Readonly<{
  service: AssetPromotionService
  canPromoteToPublicUrl(): Promise<boolean>
  resolveSource(request: ResolveGenerationArtifactPromotionSourceRequest): Promise<GenerationArtifactPromotionSource>
  promote(request: PromoteGenerationArtifactRequest, purpose?: 'transport'): Promise<PromoteGenerationArtifactResult>
}>

const SHA256_PATTERN = /^[a-f0-9]{64}$/u

const exactSource = (request: PromoteGenerationArtifactRequest): ArtifactPromotionIdentity =>
  Object.freeze({
    workflowId: request.workflowId,
    runId: request.runId,
    nodeId: request.nodeId,
    artifactId: request.artifactId,
    mediaKind: request.mediaKind,
    contentIdentity: request.contentIdentity,
  })

const safeAsset = (asset: AssetItem): AssetItem => {
  const {
    localFilePath: _localFilePath,
    contentHash: _contentHash,
    objectStorageVendor: _objectStorageVendor,
    objectStorageBucket: _objectStorageBucket,
    objectStorageKey: _objectStorageKey,
    objectStorageConnectionId: _objectStorageConnectionId,
    ...publicAsset
  } = asset
  return publicAsset
}

const deterministicLocalId = (kind: 'artifact' | 'public', source: ArtifactPromotionIdentity, targetKey = ''): string =>
  `${kind}-${createHash('sha256')
    .update(
      JSON.stringify([
        source.workflowId,
        source.runId,
        source.nodeId,
        source.artifactId,
        source.mediaKind,
        source.contentIdentity,
        targetKey,
      ]),
    )
    .digest('hex')
    .slice(0, 32)}`

const assetTypeFor = (mediaKind: ArtifactPromotionIdentity['mediaKind']): AssetItem['assetType'] =>
  mediaKind === 'image' ? 'Image' : mediaKind === 'video' ? 'Video' : 'Audio'

const storageAccountScope = (config: ObjectStorageConfig): string =>
  config.connectionId
    ? `object-storage-connection:${config.connectionId}`
    : `object-storage:${createHash('sha256')
        .update(
          JSON.stringify([
            config.vendor,
            config.region.trim(),
            config.endpoint?.trim().replace(/\/+$/u, '') ?? '',
            config.bucket.trim(),
            resolvePublicDomain(config),
          ]),
        )
        .digest('hex')}`

const storageTarget = (config: ObjectStorageConfig): ObjectStoragePromotionTarget => {
  if (!config.enabled || config.archived || !config.region.trim() || !config.bucket.trim() ||
    (config.vendor !== 'tencent-cos' && !config.endpoint?.trim())) {
    throw new Error('asset_promotion_object_storage_unavailable')
  }
  const publicDomain = resolvePublicDomain(config)
  if (!publicDomain.startsWith('https://')) {
    throw new Error('asset_promotion_object_storage_unavailable')
  }
  return Object.freeze({
    vendor: config.vendor,
    accountScope: storageAccountScope(config),
    region: config.region.trim(),
    endpoint: config.endpoint?.trim() ?? '',
    bucket: config.bucket.trim(),
    ...(config.keyPrefix?.trim() ? { keyPrefix: config.keyPrefix.trim() } : {}),
    publicDomain,
  })
}

const exactArtifact = (
  artifact: GenerationArtifact | undefined,
  source: ArtifactPromotionIdentity,
): artifact is GenerationArtifact =>
  artifact?.workflowId === source.workflowId &&
  artifact.runId === source.runId &&
  artifact.nodeId === source.nodeId &&
  artifact.id === source.artifactId &&
  artifact.mediaKind === source.mediaKind &&
  artifact.contentIdentity === source.contentIdentity

const contentHashFromIdentity = (contentIdentity: string): string | undefined => {
  const candidate = contentIdentity.startsWith('sha256:') ? contentIdentity.slice('sha256:'.length) : contentIdentity
  return SHA256_PATTERN.test(candidate) ? candidate : undefined
}

const verifiedPromotionSourceHash = (
  source: ArtifactPromotionIdentity,
  verified: Readonly<{ contentHash?: string }>,
): string => {
  const contentHash = contentHashFromIdentity(source.contentIdentity)
  if (!contentHash || verified.contentHash !== contentHash) {
    throw new Error('asset_promotion_content_identity_invalid')
  }
  return contentHash
}

const verifiedPublicPromotionHash = (
  sourceHash: string,
  result: Readonly<{ link: Readonly<{ contentHash: string }> }>,
): string => {
  if (!SHA256_PATTERN.test(result.link.contentHash) || result.link.contentHash !== sourceHash) {
    throw new Error('asset_promotion_content_identity_invalid')
  }
  return sourceHash
}

export const createAssetPromotionMain = (options: AssetPromotionMainOptions): AssetPromotionMain => {
  const frozenStorageConfigs = new Map<string, ObjectStorageConfig>()
  const repository = new GenerationArtifactPromotionRepository({
    host: options.host,
    resolveLocalArtifact: async (artifact, locator) => {
      if (locator.kind === 'workbench_content') {
        const content = await options.resolveWorkbenchContent?.(locator.contentId)
        return content?.contentHash === locator.contentHash ? content : undefined
      }
      if (artifact.mediaKind === 'image') {
        if (locator.kind === 'generation_image_content') {
          const content = await options.resolveNativeImageContent(locator.contentHash)
          return content?.contentHash === locator.contentHash ? content : undefined
        }
        const image = await options.resolveImageArtifact(locator.artifactId)
        return image?.id === locator.artifactId ? image : undefined
      }
      if (locator.kind !== 'artifact') return undefined
      if (artifact.mediaKind !== 'audio' && artifact.mediaKind !== 'video') return undefined
      const media = await options.resolveMediaArtifact(locator.artifactId, artifact.mediaKind)
      if (!media) return undefined
      const info = await stat(media.filePath)
      return info.isFile() ? { filePath: media.filePath, mimeType: media.mimeType, sizeBytes: info.size } : undefined
    },
  })
  const objectStorage = new ObjectStoragePromotionAdapter({
    service: options.objectStorageService,
    resolveConfig: async (accountScope) => {
      const frozen = frozenStorageConfigs.get(accountScope)
      if (frozen) return frozen
      const saved = (await options.resolveObjectStorageConnections?.())?.find(
        (config) => storageAccountScope(config) === accountScope,
      )
      if (saved) return { ...saved, enabled: true }
      const config = await options.resolveObjectStorageConfig()
      return storageAccountScope(config) === accountScope ? config : undefined
    },
  })
  const targetFor = async (
    targetLibrary: PromoteGenerationArtifactRequest['targetLibrary'],
  ): Promise<ArtifactPromotionTarget> => {
    if (targetLibrary !== 'public_url') throw new Error('model_protocol_retired')
    const config = { ...(await options.resolveObjectStorageConfig()) }
    const storage = storageTarget(config)
    frozenStorageConfigs.set(storage.accountScope, config)
    if (targetLibrary === 'public_url') return Object.freeze({ kind: 'public_url', storage })
    throw new Error('model_protocol_retired')
  }

  const canPromoteToPublicUrl = async (): Promise<boolean> => {
    try {
      await targetFor('public_url')
      return true
    } catch {
      return false
    }
  }

  const resolveRecoveryTarget = async (match: ArtifactRemoteLinkMatch): Promise<PromoteArtifactInput | undefined> => {
    let target: ArtifactPromotionTarget
    try {
      if (match.link.targetKind === 'public_url') {
        target = await targetFor('public_url')
      } else {
        return undefined
      }
    } catch {
      return undefined
    }
    if (createArtifactPromotionTargetKey(target) !== match.link.targetKey) return undefined
    return Object.freeze({
      source: match.source,
      target,
      name: `Recovered ${match.source.mediaKind} ${match.source.artifactId}`.slice(0, 255),
    })
  }

  const service = new AssetPromotionService({
    artifacts: repository,
    objectStorage,
    resolveRecoveryTarget,
  })

  const promoteLocal = async (
    request: PromoteGenerationArtifactRequest,
    source: ArtifactPromotionIdentity,
  ): Promise<PromoteGenerationArtifactResult> => {
    const resolved = await repository.resolve(source)
    const artifact = await options.host.getArtifact(source.workflowId, source.runId, source.artifactId)
    if (!resolved || !exactArtifact(artifact, source) || artifact.locator.kind !== 'controlled_local') {
      throw new Error('asset_promotion_source_invalid')
    }
    const verified = await readVerifiedPromotionSource(resolved)
    const contentHash = verifiedPromotionSourceHash(source, verified)
    const imageFacts = await verifiedImagePromotionFacts(source, verified)
    const createdAt = options.now?.() ?? new Date().toISOString()
    const asset: AssetItem = {
      id: deterministicLocalId('artifact', source),
      name: request.name,
      assetUrl: artifact.locator.url,
      url: artifact.locator.url,
      assetType: assetTypeFor(source.mediaKind),
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: verified.filePath,
      fileName: basename(verified.filePath),
      mimeType: imageFacts?.mimeType ?? verified.mimeType,
      sizeBytes: imageFacts?.sizeBytes ?? verified.sizeBytes,
      contentHash,
      ...(imageFacts ? { width: imageFacts.width, height: imageFacts.height } : {}),
      importedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...(request.groupId === undefined ? {} : { groupId: request.groupId }),
    }
    const persisted = await options.materializePromotedGenerationAsset(asset)
    return Object.freeze({
      ...source,
      targetLibrary: request.targetLibrary,
      status: 'ready',
      asset: safeAsset(persisted),
    })
  }

  const promote = async (request: PromoteGenerationArtifactRequest, purpose?: 'transport'): Promise<PromoteGenerationArtifactResult> => {
    const source = exactSource(request)
    if (request.targetLibrary === 'local') return promoteLocal(request, source)

    const target = await targetFor(request.targetLibrary)
    const publicSource = request.targetLibrary === 'public_url' ? await repository.resolve(source) : undefined
    const publicSourceHash = publicSource ? verifiedPromotionSourceHash(source, publicSource) : undefined
    const publicImageFacts = publicSource ? await verifiedImagePromotionFacts(source, publicSource) : undefined
    const result = await service.promote({ source, target, name: request.name })
    if (!publicSource || !publicSourceHash) throw new Error('asset_promotion_source_invalid')
    const contentHash = verifiedPublicPromotionHash(publicSourceHash, result)
    const createdAt = options.now?.() ?? new Date().toISOString()
    const asset: AssetItem = {
      id: deterministicLocalId('public', source, result.link.targetKey),
      name: request.name,
      assetUrl: result.transportLocator,
      url: result.transportLocator,
      assetType: assetTypeFor(source.mediaKind),
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      fileName: basename(publicSource.filePath),
      mimeType: publicImageFacts?.mimeType ?? publicSource.mimeType,
      sizeBytes: publicImageFacts?.sizeBytes ?? publicSource.sizeBytes,
      objectStorageVendor: result.link.storage.vendor,
      objectStorageBucket: result.link.storage.bucket,
      objectStorageKey: result.link.storage.objectKey,
      ...(result.link.storage.accountScope.startsWith('object-storage-connection:')
        ? { objectStorageConnectionId: result.link.storage.accountScope.slice('object-storage-connection:'.length) }
        : {}),
      contentHash,
      ...(publicImageFacts ? { width: publicImageFacts.width, height: publicImageFacts.height } : {}),
      importedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
    }
    // The durable transport link already belongs to the native run. A transient
    // provider input is not a user-created cloud library placement.
    const persisted = purpose === 'transport' ? asset : await options.persistAsset(asset)
    return Object.freeze({
      ...source,
      targetLibrary: request.targetLibrary,
      status: 'ready',
      asset: safeAsset(persisted),
    })
  }

  const resolveSource = async (
    request: ResolveGenerationArtifactPromotionSourceRequest,
  ): Promise<GenerationArtifactPromotionSource> => {
    if (request.mediaKind !== 'video') throw new Error('asset_promotion_source_unavailable')
    const legacy = await options.resolveLegacyVideoRun(request.workflowId, request.runId)
    if (
      !legacy ||
      legacy.workflowId !== request.workflowId ||
      legacy.nodeId !== request.nodeId ||
      legacy.status !== 'succeeded'
    ) {
      throw new Error('asset_promotion_source_unavailable')
    }
    const projection = projectLegacyVideoRun(legacy, 0)
    const artifact = projection.artifacts[0]
    if (
      projection.run.status !== 'succeeded' ||
      projection.artifacts.length !== 1 ||
      !artifact ||
      artifact.mediaKind !== 'video' ||
      artifact.availability !== 'available' ||
      artifact.locator.kind !== 'controlled_local'
    ) {
      throw new Error('asset_promotion_source_unavailable')
    }
    const [persisted] = await options.host.adoptReadOnlyProjection(projection.run, projection.artifacts)
    if (
      !persisted ||
      !exactArtifact(persisted, {
        workflowId: artifact.workflowId,
        runId: artifact.runId,
        nodeId: artifact.nodeId,
        artifactId: artifact.id,
        mediaKind: artifact.mediaKind,
        contentIdentity: artifact.contentIdentity,
      })
    ) {
      throw new Error('asset_promotion_source_unavailable')
    }
    return Object.freeze({
      workflowId: persisted.workflowId,
      runId: persisted.runId,
      nodeId: persisted.nodeId,
      artifactId: persisted.id,
      mediaKind: 'video',
      contentIdentity: persisted.contentIdentity,
    })
  }

  return Object.freeze({ service, canPromoteToPublicUrl, resolveSource, promote })
}
