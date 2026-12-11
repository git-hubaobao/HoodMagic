import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'

import ipaddr from 'ipaddr.js'

import {
  type ArtifactPromotionIdentity,
  type ArtifactPromotionTarget,
  type ArtifactRemoteLink,
  type ArtifactRemoteLinkQuery,
  AssetPromotionError,
  type AssetPromotionServiceOptions,
  type PromotableMediaKind,
  type PromoteArtifactInput,
  type RemoteAssetRecord,
  RemoteAssetSubmissionUnknownError,
  type RemoteAssetType,
  type ResolvedLocalArtifact,
} from './assetPromotionTypes'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
const MIME_EXTENSIONS = Object.freeze<Record<string, string>>({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
})

export const requiredPromotionText = (value: string, code = 'promotion_source_invalid'): string => {
  const normalized = value.trim()
  if (!normalized) throw new AssetPromotionError(code, false)
  return normalized
}

export const isExactPromotionIdentity = (left: ArtifactPromotionIdentity, right: ArtifactPromotionIdentity): boolean =>
  left.workflowId === right.workflowId &&
  left.runId === right.runId &&
  left.nodeId === right.nodeId &&
  left.artifactId === right.artifactId &&
  left.mediaKind === right.mediaKind &&
  left.contentIdentity === right.contentIdentity

export const assertPromotionIdentity = (identity: ArtifactPromotionIdentity): void => {
  requiredPromotionText(identity.workflowId)
  requiredPromotionText(identity.runId)
  requiredPromotionText(identity.nodeId)
  requiredPromotionText(identity.artifactId)
  requiredPromotionText(identity.contentIdentity)
  if (!['image', 'video', 'audio'].includes(identity.mediaKind)) {
    throw new AssetPromotionError('promotion_source_invalid', false)
  }
}

export const findPromotionLink = (
  links: readonly ArtifactRemoteLink[],
  query: ArtifactRemoteLinkQuery,
): ArtifactRemoteLink | undefined =>
  links.find(
    (link) =>
      link.contentHash === query.contentHash &&
      link.targetKind === query.targetKind &&
      link.targetKey === query.targetKey,
  )

export const createPromotionLease = (
  owner: string,
  now: string,
  durationMs: number,
): Readonly<{ owner: string; expiresAt: string }> =>
  Object.freeze({ owner, expiresAt: new Date(Date.parse(now) + durationMs).toISOString() })

export const isForeignPromotionLeaseActive = (link: ArtifactRemoteLink, owner: string, now: string): boolean =>
  link.lease !== undefined &&
  link.lease.owner !== owner &&
  Number.isFinite(Date.parse(link.lease.expiresAt)) &&
  Date.parse(link.lease.expiresAt) > Date.parse(now)

type LinkChanges = Omit<Partial<ArtifactRemoteLink>, 'revision' | 'updatedAt'>

export class ArtifactPromotionState {
  constructor(
    private readonly options: AssetPromotionServiceOptions,
    readonly owner: string,
  ) {}

  now(): string {
    return (this.options.now ?? (() => new Date().toISOString()))()
  }

  lease(): Readonly<{ owner: string; expiresAt: string }> {
    return createPromotionLease(this.owner, this.now(), this.options.leaseDurationMs ?? 120_000)
  }

  isForeignLeaseActive(link: ArtifactRemoteLink): boolean {
    return isForeignPromotionLeaseActive(link, this.owner, this.now())
  }

  isOwned(link: ArtifactRemoteLink): boolean {
    return link.lease?.owner === this.owner
  }

  async resolve(identity: ArtifactPromotionIdentity): Promise<ResolvedLocalArtifact | undefined> {
    try {
      return await this.options.artifacts.resolve(identity)
    } catch {
      throw new AssetPromotionError('promotion_state_unavailable', true)
    }
  }

  async links(identity: ArtifactPromotionIdentity): Promise<readonly ArtifactRemoteLink[]> {
    try {
      return await this.options.artifacts.getRemoteLinks(identity)
    } catch {
      throw new AssetPromotionError('promotion_state_unavailable', true)
    }
  }

  async find(query: ArtifactRemoteLinkQuery) {
    try {
      return await this.options.artifacts.findRemoteLink(query)
    } catch {
      throw new AssetPromotionError('promotion_state_unavailable', true)
    }
  }

  async transition(
    identity: ArtifactPromotionIdentity,
    current: ArtifactRemoteLink | undefined,
    changes: LinkChanges,
    releaseLease = false,
  ): Promise<ArtifactRemoteLink> {
    const base = current ?? changes
    const withoutLease = releaseLease ? (({ lease: _lease, ...rest }) => rest)(base) : base
    const candidate = frozenRemoteLink({
      ...withoutLease,
      ...changes,
      revision: (current?.revision ?? -1) + 1,
      updatedAt: this.now(),
    } as ArtifactRemoteLink)
    try {
      const persisted = await this.options.artifacts.compareAndSetRemoteLink(
        identity,
        identity.contentIdentity,
        current?.revision,
        candidate,
      )
      if (!persisted) throw new AssetPromotionError('promotion_state_conflict', true)
      return persisted
    } catch (error) {
      if (error instanceof AssetPromotionError) throw error
      throw new AssetPromotionError('promotion_state_persistence_failed', true)
    }
  }

  async claim(identity: ArtifactPromotionIdentity, link: ArtifactRemoteLink): Promise<ArtifactRemoteLink> {
    if (this.isForeignLeaseActive(link)) throw new AssetPromotionError('promotion_lease_unavailable', true)
    if (link.createState === 'outcome_unknown') throw new AssetPromotionError('promotion_retry_blocked', false)
    if (link.createState === 'submitting' && !link.remoteAsset) {
      await this.markSubmissionUnknown(identity, link)
      throw new AssetPromotionError('promotion_retry_blocked', false)
    }
    return this.transition(identity, link, { lease: this.lease() })
  }

  markSubmissionUnknown(identity: ArtifactPromotionIdentity, link: ArtifactRemoteLink): Promise<ArtifactRemoteLink> {
    return this.transition(
      identity,
      link,
      {
        status: 'failed',
        createState: 'outcome_unknown',
        errorCode: 'remote_asset_submission_unknown',
        retryable: false,
      },
      true,
    )
  }

  copy(
    identity: ArtifactPromotionIdentity,
    current: ArtifactRemoteLink | undefined,
    source: ArtifactRemoteLink,
  ): Promise<ArtifactRemoteLink> {
    const { revision: _revision, updatedAt: _updatedAt, lease: _lease, ...copy } = source
    return this.transition(identity, current, copy)
  }
}

const normalizePrefix = (value: string | undefined): string => {
  const segments = (value ?? '').trim().replaceAll('\\', '/').split('/').filter(Boolean)
  if (
    segments.some(
      (segment) =>
        segment === '.' || segment === '..' || segment.includes('*') || segment.includes('?') || segment.includes('#'),
    )
  ) {
    throw new AssetPromotionError('promotion_target_invalid', false)
  }
  return segments.join('/')
}

const mediaDirectory = (mediaKind: PromotableMediaKind): string =>
  mediaKind === 'image' ? 'images' : mediaKind === 'video' ? 'videos' : 'audio'

export const assertContentAddressedPromotionObjectKey = (
  objectKey: string,
  keyPrefix: string | undefined,
  mediaKind: PromotableMediaKind,
  contentHash: string,
): void => {
  const prefix = normalizePrefix(keyPrefix)
  const stem = `${prefix ? `${prefix}/` : ''}generated-${mediaDirectory(mediaKind)}/sha256/${contentHash.slice(0, 2)}/${contentHash}.`
  const extensions = Object.entries(MIME_EXTENSIONS)
    .filter(([mimeType]) => mimeType.startsWith(`${mediaKind}/`))
    .map(([, extension]) => extension)
  if (
    !SHA256_PATTERN.test(contentHash) ||
    !objectKey.startsWith(stem) ||
    !extensions.includes(objectKey.slice(stem.length))
  ) {
    throw new AssetPromotionError('promotion_remote_link_invalid', false)
  }
}

export const buildContentAddressedObjectKey = (
  keyPrefix: string | undefined,
  mediaKind: PromotableMediaKind,
  contentHash: string,
  mimeType: string,
): string => {
  if (!SHA256_PATTERN.test(contentHash)) throw new AssetPromotionError('promotion_content_hash_invalid', false)
  const extension = MIME_EXTENSIONS[mimeType.toLowerCase()]
  if (!extension || !mimeType.toLowerCase().startsWith(`${mediaKind}/`)) {
    throw new AssetPromotionError('promotion_media_type_unsupported', false)
  }
  const prefix = normalizePrefix(keyPrefix)
  return `${prefix ? `${prefix}/` : ''}generated-${mediaDirectory(mediaKind)}/sha256/${contentHash.slice(0, 2)}/${contentHash}.${extension}`
}

const sha256Text = (value: string): string => createHash('sha256').update(value).digest('hex')
const normalizedEndpoint = (value: string): string => value.trim().replace(/\/+$/u, '').toLowerCase()

export const createArtifactPromotionTargetKey = (target: ArtifactPromotionTarget): string => {
  const storage = target.storage
  const identity = {
    targetKind: target.kind,
    storage: {
      vendor: requiredPromotionText(storage.vendor, 'promotion_target_invalid'),
      accountScope: requiredPromotionText(storage.accountScope, 'promotion_target_invalid'),
      region: requiredPromotionText(storage.region, 'promotion_target_invalid').toLowerCase(),
      endpoint: normalizedEndpoint(requiredPromotionText(storage.endpoint, 'promotion_target_invalid')),
      bucket: requiredPromotionText(storage.bucket, 'promotion_target_invalid').toLowerCase(),
      keyPrefix: normalizePrefix(storage.keyPrefix),
      publicDomain: normalizedEndpoint(requiredPromotionText(storage.publicDomain, 'promotion_target_invalid')),
    },
    ...(target.kind === 'provider_asset'
      ? {
          remoteAsset: {
            provider: requiredPromotionText(target.remoteAsset.provider, 'promotion_target_invalid'),
            accountScope: requiredPromotionText(target.remoteAsset.accountScope, 'promotion_target_invalid'),
            groupId: target.remoteAsset.groupId,
          },
          cleanupPolicy: target.cleanupPolicy ?? 'retain',
        }
      : {}),
  }
  if (
    target.kind === 'provider_asset' &&
    (!Number.isSafeInteger(target.remoteAsset.groupId) || target.remoteAsset.groupId <= 0)
  ) {
    throw new AssetPromotionError('promotion_target_invalid', false)
  }
  return sha256Text(JSON.stringify(identity))
}

export const createInitialPromotionLink = (
  input: PromoteArtifactInput,
  contentHash: string,
  targetKey: string,
  objectKey: string,
): Omit<Partial<ArtifactRemoteLink>, 'revision' | 'updatedAt'> => {
  const cleanupPolicy = input.target.kind === 'provider_asset' ? (input.target.cleanupPolicy ?? 'retain') : 'retain'
  return {
    targetKey,
    targetKind: input.target.kind,
    contentHash,
    status: 'pending',
    createState: 'not_started',
    storage: {
      vendor: requiredPromotionText(input.target.storage.vendor, 'promotion_target_invalid'),
      accountScope: requiredPromotionText(input.target.storage.accountScope, 'promotion_target_invalid'),
      bucket: requiredPromotionText(input.target.storage.bucket, 'promotion_target_invalid'),
      objectKey,
    },
    cleanup: {
      policy: cleanupPolicy,
      status: cleanupPolicy === 'retain' ? 'not_required' : 'pending',
    },
  }
}

export const assertExactPromotionLinkTarget = (
  link: ArtifactRemoteLink,
  target: ArtifactPromotionTarget,
  expectedObjectKey?: string,
): void => {
  const storageMatches =
    link.targetKind === target.kind &&
    link.storage.vendor === requiredPromotionText(target.storage.vendor, 'promotion_target_invalid') &&
    link.storage.accountScope === requiredPromotionText(target.storage.accountScope, 'promotion_target_invalid') &&
    link.storage.bucket === requiredPromotionText(target.storage.bucket, 'promotion_target_invalid') &&
    (expectedObjectKey === undefined || link.storage.objectKey === expectedObjectKey)
  const remoteMatches =
    target.kind !== 'provider_asset' ||
    link.remoteAsset === undefined ||
    (link.remoteAsset.provider === requiredPromotionText(target.remoteAsset.provider, 'promotion_target_invalid') &&
      link.remoteAsset.accountScope ===
        requiredPromotionText(target.remoteAsset.accountScope, 'promotion_target_invalid') &&
      link.remoteAsset.groupId === target.remoteAsset.groupId)
  if (!storageMatches || !remoteMatches) {
    throw new AssetPromotionError('promotion_remote_link_invalid', false)
  }
}

const isPrivateAddress = (hostname: string): boolean => {
  if (!ipaddr.isValid(hostname)) return false
  const address = ipaddr.parse(hostname)
  return address.range() !== 'unicast'
}

export const stablePromotionPublicUrl = (value: string): string => {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new AssetPromotionError('promotion_public_url_invalid', false)
  }
  const hostname = parsed.hostname.toLowerCase()
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    isPrivateAddress(hostname)
  ) {
    throw new AssetPromotionError('promotion_public_url_invalid', false)
  }
  return parsed.toString()
}

export const promotionRemoteAssetType = (kind: PromotableMediaKind): RemoteAssetType =>
  kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio'

export const safePromotionName = (value: string): string => {
  const name = value.trim()
  if (!name || name.length > 255 || name.includes('\r') || name.includes('\n') || name.includes('\0')) {
    throw new AssetPromotionError('promotion_name_invalid', false)
  }
  return name
}

export const frozenRemoteLink = (link: ArtifactRemoteLink): ArtifactRemoteLink => Object.freeze({ ...link })

export const promotionErrorPolicy = (error: unknown): Readonly<{ code: string; retryable: boolean }> => {
  if (error instanceof AssetPromotionError) return { code: error.code, retryable: error.retryable }
  if (error instanceof RemoteAssetSubmissionUnknownError) {
    return { code: 'remote_asset_submission_unknown', retryable: false }
  }
  return { code: 'promotion_transport_failed', retryable: true }
}

export const readVerifiedPromotionSource = async (
  source: ResolvedLocalArtifact,
): Promise<ResolvedLocalArtifact & { contentHash: string }> => {
  if (
    !Number.isSafeInteger(source.sizeBytes) ||
    source.sizeBytes <= 0 ||
    (source.contentHash !== undefined && !SHA256_PATTERN.test(source.contentHash))
  ) {
    throw new AssetPromotionError('promotion_source_invalid', false)
  }
  const handle = await open(source.filePath, 'r').catch(() => undefined)
  if (!handle) throw new AssetPromotionError('promotion_source_unavailable', true)
  try {
    const before = await handle.stat()
    if (!before.isFile() || before.size !== source.sizeBytes) {
      throw new AssetPromotionError('promotion_source_invalid', false)
    }
    const hash = createHash('sha256')
    let sizeBytes = 0
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk)
      sizeBytes += chunk.byteLength
    }
    const after = await handle.stat()
    const contentHash = hash.digest('hex')
    if (
      sizeBytes !== source.sizeBytes ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      (source.contentHash !== undefined && source.contentHash !== contentHash)
    ) {
      throw new AssetPromotionError('promotion_source_changed', true)
    }
    return Object.freeze({ ...source, contentHash })
  } finally {
    await handle.close().catch(() => undefined)
  }
}

export const assertExactPromotionObject = (
  object: Readonly<{ exists: boolean; sizeBytes?: number; contentHash?: string }>,
  source: ResolvedLocalArtifact & { contentHash: string },
): void => {
  if (!object.exists || object.sizeBytes !== source.sizeBytes || object.contentHash !== source.contentHash) {
    throw new AssetPromotionError('promotion_object_verification_failed', true)
  }
}

export const assertExactRemoteAsset = (
  asset: RemoteAssetRecord,
  expected: Readonly<{ id?: string; type: RemoteAssetType; groupId: number }>,
): void => {
  if (
    !asset.id.trim() ||
    (expected.id !== undefined && asset.id !== expected.id) ||
    asset.assetType !== expected.type ||
    asset.groupId !== expected.groupId
  ) {
    throw new AssetPromotionError('promotion_remote_asset_invalid', false)
  }
}
