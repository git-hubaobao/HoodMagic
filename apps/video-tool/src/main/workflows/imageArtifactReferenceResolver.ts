import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'

import type { ImageArtifact, ImageArtifactPromotion } from '@hoodmagic/image-core'
import { upsertImageArtifactPromotion } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type {
  ObjectStorageConfig,
  ObjectStorageHeadResult,
  ObjectStorageUploadResult,
  ResolvedWorkflowTransportReference,
  VideoProviderType,
  WorkflowImageNodeRunArtifactSource,
} from '@hoodmagic/video-core'

import { buildPublicUrl, resolvePublicDomain } from '../services/objectStorage/objectStorageService'
import type { UploadFileInput } from '../services/objectStorage/objectStorageTypes'

export type PromotionCacheKey = Readonly<{
  contentHash: string
  targetKind: 'public_url' | 'seedance_asset'
  targetKey: string
}>
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')
const requireHash = (value: string): string => {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new TypeError('contentHash must be a lowercase SHA-256 digest.')
  return value
}
const normalizedPrefix = (value: string | undefined): string => {
  const segments = (value ?? '').trim().replaceAll('\\', '/').split('/').filter(Boolean)
  if (
    segments.some(
      (segment) =>
        segment === '.' || segment === '..' || segment.includes('?') || segment.includes('#') || segment.includes('*'),
    )
  )
    throw new TypeError('Invalid object key prefix.')
  return segments.join('/')
}
const normalized = (value: string | undefined): string => (value ?? '').trim().replace(/\/+$/, '').toLowerCase()

export const buildGeneratedImageObjectKey = (
  keyPrefix: string | undefined,
  contentHash: string,
  mimeType: ImageArtifact['mimeType'],
): string => {
  const hash = requireHash(contentHash)
  const extension =
    mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/jpeg'
        ? 'jpg'
        : mimeType === 'image/webp'
          ? 'webp'
          : undefined
  if (!extension) throw new TypeError('Unsupported generated image MIME type.')
  const prefix = normalizedPrefix(keyPrefix)
  return `${prefix ? `${prefix}/` : ''}generated-images/sha256/${hash.slice(0, 2)}/${hash}.${extension}`
}

const storageIdentity = (config: ObjectStorageConfig) => ({
  ...(config.connectionId ? { connectionId: config.connectionId } : {}),
  vendor: config.vendor,
  region: normalized(config.region),
  endpoint: normalized(config.endpoint),
  bucket: normalized(config.bucket),
})
export const createObjectStorageDestinationKey = (objectStorageConfig: ObjectStorageConfig): string =>
  sha256(JSON.stringify(storageIdentity(objectStorageConfig)))
export const createPromotionTargetKey = (
  input: Readonly<{
    targetKind: PromotionCacheKey['targetKind']
    objectStorageConfig: ObjectStorageConfig
    hoodmagicBaseUrl?: string
    seedanceAssetGroupId?: number
  }>,
): string => {
  const config = input.objectStorageConfig
  return sha256(
    JSON.stringify({
      targetKind: input.targetKind,
      ...storageIdentity(config),
      keyPrefix: normalizedPrefix(config.keyPrefix),
      publicDomain: resolvePublicDomain(config),
      ...(input.targetKind === 'seedance_asset'
        ? {
            hoodmagicBaseUrlFingerprint: sha256(normalized(input.hoodmagicBaseUrl)),
            seedanceAssetGroupId: input.seedanceAssetGroupId,
          }
        : {}),
    }),
  )
}

export const updateImageArtifactPromotion = (
  data: VideoToolData,
  artifactId: string,
  expectedContentHash: string,
  promotion: ImageArtifactPromotion,
): VideoToolData => {
  const artifactIndex = data.imageArtifacts.findIndex((artifact) => artifact.id === artifactId)
  if (artifactIndex < 0) throw new Error('image_artifact_missing')
  const artifact = data.imageArtifacts[artifactIndex]!
  if (artifact.contentHash !== expectedContentHash || promotion.contentHash !== expectedContentHash)
    throw new Error('image_artifact_content_hash_mismatch')
  return {
    ...data,
    imageArtifacts: data.imageArtifacts.map((candidate, index) =>
      index === artifactIndex
        ? { ...candidate, promotions: upsertImageArtifactPromotion(candidate.promotions, promotion) }
        : { ...candidate, promotions: candidate.promotions.map((item) => ({ ...item })) },
    ),
  }
}

type ResolveImageArtifactReferenceBaseInput = Readonly<{
  artifact: ImageArtifact
  source: WorkflowImageNodeRunArtifactSource
  expectedContentHash: string
  objectStorageConfig: ObjectStorageConfig
}>

export type ResolveImageArtifactReferenceInput =
  | (ResolveImageArtifactReferenceBaseInput &
      Readonly<{
        videoProvider: 'hoodmagic'
        /** Historical transport values are decoded only to return a retired-protocol error. */
        referenceTransport?: 'public_url' | 'hoodmagic_asset'
      }>)
  | (ResolveImageArtifactReferenceBaseInput &
      Readonly<{
        videoProvider: Exclude<VideoProviderType, 'hoodmagic'>
        referenceTransport?: 'public_url'
      }>)

type ResolverDataStore = {
  read(): Promise<VideoToolData>
  transact(mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>): Promise<VideoToolData>
}

type ResolverObjectStorage = {
  uploadFile(input: UploadFileInput, config: ObjectStorageConfig): Promise<ObjectStorageUploadResult>
  headObject(key: string, config: ObjectStorageConfig): Promise<ObjectStorageHeadResult>
  deleteObject(key: string, config: ObjectStorageConfig): Promise<void>
}

type ResolverOptions = {
  dataStore: ResolverDataStore
  objectStorage: ResolverObjectStorage
  probePublicUrl?: (url: string) => Promise<void>
  now?: () => string
}

const safePublicUrl = (value: string): string => {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('promotion_public_url_unavailable')
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  )
    throw new Error('promotion_public_url_unavailable')
  const hostname = parsed.hostname.toLowerCase()
  if (
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname.startsWith('127.') ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
    hostname.startsWith('169.254.')
  )
    throw new Error('promotion_public_url_unavailable')
  return parsed.toString()
}

export class ImageArtifactReferenceResolver {
  private readonly options: ResolverOptions
  private readonly inFlight = new Map<string, Promise<string>>()
  private readonly remoteLocks = new Map<string, Promise<void>>()

  constructor(options?: ResolverOptions) {
    this.options = options ?? {
      dataStore: {
        read: async () => {
          throw new Error('promotion_configuration_unavailable')
        },
        transact: async () => {
          throw new Error('promotion_configuration_unavailable')
        },
      },
      objectStorage: {
        uploadFile: async () => {
          throw new Error('promotion_configuration_unavailable')
        },
        headObject: async () => {
          throw new Error('promotion_configuration_unavailable')
        },
        deleteObject: async () => {
          throw new Error('promotion_configuration_unavailable')
        },
      },
    }
  }

  async resolveImageArtifactReference(
    input: ResolveImageArtifactReferenceInput,
  ): Promise<ResolvedWorkflowTransportReference> {
    const requestedReferenceTransport: unknown = input.referenceTransport
    if (requestedReferenceTransport === 'hoodmagic_asset') {
      throw new Error('model_protocol_retired')
    }
    requireHash(input.expectedContentHash)
    if (
      input.artifact.contentHash !== input.expectedContentHash ||
      input.source.artifactId !== input.artifact.id ||
      input.source.outputId !== input.artifact.outputId ||
      input.source.kind !== 'image_node_run'
    )
      throw new Error('promotion_source_invalid')
    const info = await stat(input.artifact.filePath).catch(() => undefined)
    if (!info?.isFile() || info.size !== input.artifact.sizeBytes) throw new Error('promotion_source_invalid')
    const bytes = await readFile(input.artifact.filePath).catch(() => undefined)
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== input.expectedContentHash)
      throw new Error('promotion_source_invalid')
    const config = input.objectStorageConfig
    if (
      !config.enabled ||
      config.archived ||
      !config.bucket.trim() ||
      !config.region.trim() ||
      (config.vendor !== 'tencent-cos' && !config.endpoint?.trim())
    )
      throw new Error('promotion_configuration_unavailable')
    const targetKind = 'public_url' as const
    const targetKey = createPromotionTargetKey({ targetKind, objectStorageConfig: config })
    const tupleKey = JSON.stringify([input.expectedContentHash, targetKind, targetKey])
    let shared = this.inFlight.get(tupleKey)
    if (!shared) {
      shared = this.promoteRemote(input, targetKind, targetKey)
      this.inFlight.set(tupleKey, shared)
      void shared.finally(() => this.inFlight.delete(tupleKey)).catch(() => undefined)
    }
    const resolvedUrl = await shared
    await this.persistPromotion(input.artifact.id, input.expectedContentHash, {
      contentHash: input.expectedContentHash,
      targetKind,
      targetKey,
      status: 'ready',
      objectKey: buildGeneratedImageObjectKey(config.keyPrefix, input.expectedContentHash, input.artifact.mimeType),
      publicUrl: resolvedUrl,
      updatedAt: this.now(),
    })
    return { source: { ...input.source }, contentHash: input.expectedContentHash, resolvedUrl }
  }

  async recoverPersistedPromotions(): Promise<void> {
    const data = await this.options.dataStore.read()
    for (const artifact of data.imageArtifacts) {
      for (const promotion of artifact.promotions) {
        if (
          promotion.status === 'uploading' &&
          promotion.error === 'seedance_asset_create_in_flight' &&
          !promotion.seedanceAssetId
        ) {
          await this.persistPromotion(artifact.id, artifact.contentHash, {
            ...promotion,
            status: 'failed',
            error: 'seedance_asset_create_outcome_unknown',
            updatedAt: this.now(),
          })
        }
      }
    }
  }

  private now(): string {
    return (this.options.now ?? (() => new Date().toISOString()))()
  }
  private async persistPromotion(artifactId: string, hash: string, promotion: ImageArtifactPromotion): Promise<void> {
    await this.options.dataStore.transact((data) => updateImageArtifactPromotion(data, artifactId, hash, promotion))
  }
  private async withRemoteLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.remoteLocks.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const queued = previous.then(() => current)
    this.remoteLocks.set(key, queued)
    await previous
    try {
      return await operation()
    } finally {
      release()
      if (this.remoteLocks.get(key) === queued) this.remoteLocks.delete(key)
    }
  }
  private async promoteRemote(
    input: ResolveImageArtifactReferenceInput,
    targetKind: 'public_url',
    targetKey: string,
  ): Promise<string> {
    const { artifact, expectedContentHash: hash, objectStorageConfig: config } = input
    const objectKey = buildGeneratedImageObjectKey(config.keyPrefix, hash, artifact.mimeType)
    const existing = artifact.promotions.find(
      (item) => item.contentHash === hash && item.targetKind === targetKind && item.targetKey === targetKey,
    )
    if (existing?.status === 'ready') {
      if (targetKind === 'public_url' && existing.publicUrl) {
        const url = safePublicUrl(existing.publicUrl)
        await this.options.probePublicUrl?.(url)
        return url
      }
    }
    await this.persistPromotion(artifact.id, hash, {
      contentHash: hash,
      targetKind,
      targetKey,
      status: 'pending',
      updatedAt: this.now(),
    })
    const destinationLock = JSON.stringify([createObjectStorageDestinationKey(config), objectKey])
    const publicUrl = await this.withRemoteLock(destinationLock, async () => {
      await this.persistPromotion(artifact.id, hash, {
        contentHash: hash,
        targetKind,
        targetKey,
        status: 'uploading',
        objectKey,
        updatedAt: this.now(),
      })
      const head = await this.options.objectStorage.headObject(objectKey, config)
      if (head.exists && (head.size !== artifact.sizeBytes || head.contentHash !== hash))
        throw new Error('promotion_object_conflict')
      if (!head.exists) {
        await this.persistPromotion(artifact.id, hash, {
          contentHash: hash,
          targetKind,
          targetKey,
          status: 'uploading',
          objectKey,
          cleanupRequired: true,
          updatedAt: this.now(),
        })
        await this.options.objectStorage.uploadFile(
          {
            filePath: artifact.filePath,
            fileName: basename(artifact.filePath),
            mimeType: artifact.mimeType,
            size: artifact.sizeBytes,
            objectKey,
            contentHash: hash,
          },
          config,
        )
        const uploaded = await this.options.objectStorage.headObject(objectKey, config)
        if (!uploaded.exists || uploaded.size !== artifact.sizeBytes || uploaded.contentHash !== hash)
          throw new Error('promotion_upload_failed')
      }
      const stableUrl = safePublicUrl(buildPublicUrl(config, objectKey))
      await this.options.probePublicUrl?.(stableUrl)
      return stableUrl
    })
    return publicUrl
  }
}
