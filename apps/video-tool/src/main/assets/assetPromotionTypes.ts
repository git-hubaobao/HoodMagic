import type { RemoteAssetLink } from '@hoodmagic/generation-core'

export type PromotableMediaKind = 'image' | 'video' | 'audio'
export type RemoteAssetType = 'Image' | 'Video' | 'Audio'
export type ArtifactRemoteLink = RemoteAssetLink
export type ArtifactPromotionStatus = ArtifactRemoteLink['status']
export type ArtifactPromotionTargetKind = ArtifactRemoteLink['targetKind']
export type RemoteAssetCleanupPolicy = NonNullable<ArtifactRemoteLink['cleanup']>['policy']

export type ArtifactPromotionIdentity = Readonly<{
  workflowId: string
  runId: string
  nodeId: string
  artifactId: string
  mediaKind: PromotableMediaKind
  contentIdentity: string
}>

export type ResolvedLocalArtifact = Readonly<{
  identity: ArtifactPromotionIdentity
  filePath: string
  mimeType: string
  sizeBytes: number
  contentHash?: string
}>

export type ObjectStoragePromotionTarget = Readonly<{
  vendor: string
  accountScope: string
  region: string
  endpoint: string
  bucket: string
  keyPrefix?: string
  publicDomain: string
}>

export type RemoteAssetPromotionTarget = Readonly<{
  provider: string
  accountScope: string
  groupId: number
}>

export type ArtifactPromotionTarget =
  | Readonly<{ kind: 'public_url'; storage: ObjectStoragePromotionTarget }>
  | Readonly<{
      kind: 'provider_asset'
      storage: ObjectStoragePromotionTarget
      remoteAsset: RemoteAssetPromotionTarget
      cleanupPolicy?: RemoteAssetCleanupPolicy
    }>

export type ArtifactRemoteLinkQuery = Readonly<Pick<ArtifactRemoteLink, 'contentHash' | 'targetKind' | 'targetKey'>>

export type ArtifactRemoteLinkMatch = Readonly<{
  source: ArtifactPromotionIdentity
  link: ArtifactRemoteLink
}>

export type ArtifactPromotionRepository = Readonly<{
  resolve(identity: ArtifactPromotionIdentity): Promise<ResolvedLocalArtifact | undefined>
  getRemoteLinks(identity: ArtifactPromotionIdentity): Promise<readonly ArtifactRemoteLink[]>
  findRemoteLink(query: ArtifactRemoteLinkQuery): Promise<ArtifactRemoteLinkMatch | undefined>
  listRecoverableRemoteLinks(): Promise<readonly ArtifactRemoteLinkMatch[]>
  /**
   * Atomically updates the authoritative GenerationArtifact. Undefined means the
   * content identity or link revision no longer matches.
   */
  compareAndSetRemoteLink(
    identity: ArtifactPromotionIdentity,
    expectedContentIdentity: string,
    expectedLinkRevision: number | undefined,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactRemoteLink | undefined>
}>

export type ObjectStoragePromotionPort = Readonly<{
  headObject(
    target: ObjectStoragePromotionTarget,
    objectKey: string,
  ): Promise<Readonly<{ exists: boolean; sizeBytes?: number; contentHash?: string }>>
  uploadFile(
    target: ObjectStoragePromotionTarget,
    input: Readonly<{
      filePath: string
      fileName: string
      mimeType: string
      sizeBytes: number
      objectKey: string
      contentHash: string
    }>,
  ): Promise<Readonly<{ objectKey: string; sizeBytes: number; mimeType: string }>>
  deleteObject(target: ObjectStoragePromotionTarget, objectKey: string): Promise<void>
  publicUrl(target: ObjectStoragePromotionTarget, objectKey: string): string
}>

export type RemoteAssetRecord = Readonly<{
  id: string
  assetType: RemoteAssetType
  groupId: number
  status: 'Processing' | 'Active' | 'Failed'
  transportLocator?: string
}>

export type RemoteAssetPromotionPort = Readonly<{
  /**
   * Implementations must throw RemoteAssetSubmissionUnknownError whenever the
   * request may have been accepted without a trustworthy returned asset id.
   */
  create(
    target: RemoteAssetPromotionTarget,
    input: Readonly<{
      sourceUrl: string
      assetType: RemoteAssetType
      name: string
      groupId: number
    }>,
  ): Promise<RemoteAssetRecord>
  get(target: RemoteAssetPromotionTarget, assetId: string): Promise<RemoteAssetRecord>
}>

export type PromoteArtifactInput = Readonly<{
  source: ArtifactPromotionIdentity
  target: ArtifactPromotionTarget
  name: string
}>

export type ArtifactPromotionResult = Readonly<{
  source: ArtifactPromotionIdentity
  transportLocator: string
  link: ArtifactRemoteLink
}>

export type AssetPromotionRecoveryReport = Readonly<{
  recovered: number
  blocked: number
  failed: number
}>

export type AssetPromotionServiceOptions = Readonly<{
  artifacts: ArtifactPromotionRepository
  objectStorage: ObjectStoragePromotionPort
  remoteAssets?: RemoteAssetPromotionPort
  resolveRecoveryTarget?: (match: ArtifactRemoteLinkMatch) => Promise<PromoteArtifactInput | undefined>
  now?: () => string
  delay?: (milliseconds: number) => Promise<void>
  remotePollAttempts?: number
  cleanupAttempts?: number
  cleanupBaseDelayMs?: number
  cleanupMaxDelayMs?: number
  leaseOwner?: string
  leaseDurationMs?: number
}>

export class AssetPromotionError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(code: string, retryable: boolean) {
    super(code)
    this.name = 'AssetPromotionError'
    this.code = code
    this.retryable = retryable
  }
}

/** Signals that a remote create call may have succeeded without returning its identity. */
export class RemoteAssetSubmissionUnknownError extends Error {
  constructor() {
    super('remote_asset_submission_unknown')
    this.name = 'RemoteAssetSubmissionUnknownError'
  }
}
