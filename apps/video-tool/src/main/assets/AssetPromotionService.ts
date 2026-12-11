import { randomUUID } from 'node:crypto'

import { isPromotionCleanupBacklog, type ProviderPromoteInput, recoverPromotionCleanup } from './assetPromotionCleanup'
import {
  ArtifactPromotionState,
  assertContentAddressedPromotionObjectKey,
  assertExactPromotionLinkTarget,
  assertExactPromotionObject,
  assertExactRemoteAsset,
  assertPromotionIdentity,
  buildContentAddressedObjectKey,
  createArtifactPromotionTargetKey,
  createInitialPromotionLink,
  findPromotionLink,
  isExactPromotionIdentity,
  promotionErrorPolicy,
  promotionRemoteAssetType,
  readVerifiedPromotionSource,
  safePromotionName,
  stablePromotionPublicUrl,
} from './assetPromotionPolicies'
import {
  type ArtifactPromotionIdentity,
  type ArtifactPromotionResult,
  type ArtifactRemoteLink,
  type ArtifactRemoteLinkMatch,
  AssetPromotionError,
  type AssetPromotionRecoveryReport,
  type AssetPromotionServiceOptions,
  type PromoteArtifactInput,
  type RemoteAssetRecord,
  RemoteAssetSubmissionUnknownError,
  type ResolvedLocalArtifact,
} from './assetPromotionTypes'

export { buildContentAddressedObjectKey, createArtifactPromotionTargetKey } from './assetPromotionPolicies'
export * from './assetPromotionTypes'

type VerifiedSource = ResolvedLocalArtifact & { contentHash: string }
export class AssetPromotionService {
  private readonly inFlight = new Map<string, Promise<ArtifactPromotionResult>>()
  private readonly targetInFlight = new Map<string, Promise<ArtifactPromotionResult>>()
  private readonly state: ArtifactPromotionState

  constructor(private readonly options: AssetPromotionServiceOptions) {
    this.state = new ArtifactPromotionState(options, options.leaseOwner ?? randomUUID())
  }

  promote(input: PromoteArtifactInput): Promise<ArtifactPromotionResult> {
    assertPromotionIdentity(input.source)
    const targetKey = createArtifactPromotionTargetKey(input.target)
    const key = JSON.stringify([
      input.source.workflowId,
      input.source.runId,
      input.source.nodeId,
      input.source.artifactId,
      input.source.mediaKind,
      input.source.contentIdentity,
      targetKey,
    ])
    const existing = this.inFlight.get(key)
    if (existing) return existing
    const operation = this.promoteOnce(input, targetKey)
    this.inFlight.set(key, operation)
    void operation
      .finally(() => {
        if (this.inFlight.get(key) === operation) this.inFlight.delete(key)
      })
      .catch(() => undefined)
    return operation
  }

  async recover(): Promise<AssetPromotionRecoveryReport> {
    let matches: readonly ArtifactRemoteLinkMatch[]
    try {
      matches = await this.options.artifacts.listRecoverableRemoteLinks()
    } catch {
      throw new AssetPromotionError('promotion_state_unavailable', true)
    }
    const report = { recovered: 0, blocked: 0, failed: 0 }
    for (const match of matches) {
      let claimed: ArtifactRemoteLink | undefined
      try {
        if (this.state.isForeignLeaseActive(match.link)) {
          report.blocked += 1
          continue
        }
        if (match.link.createState === 'outcome_unknown') {
          report.blocked += 1
          continue
        }
        if (match.link.createState === 'submitting' && !match.link.remoteAsset) {
          await this.state.markSubmissionUnknown(match.source, match.link)
          report.blocked += 1
          continue
        }
        const input = await this.options.resolveRecoveryTarget?.(match)
        if (!input || !isExactPromotionIdentity(input.source, match.source)) {
          report.failed += 1
          continue
        }
        if (createArtifactPromotionTargetKey(input.target) !== match.link.targetKey) {
          report.failed += 1
          continue
        }
        assertExactPromotionLinkTarget(match.link, input.target)
        assertContentAddressedPromotionObjectKey(
          match.link.storage.objectKey,
          input.target.storage.keyPrefix,
          input.source.mediaKind,
          match.link.contentHash,
        )
        if (isPromotionCleanupBacklog(match.link)) {
          if (input.target.kind !== 'provider_asset') {
            throw new AssetPromotionError('promotion_remote_link_invalid', false)
          }
          claimed = await this.state.claim(match.source, match.link)
          const cleaned = await this.cleanupTemporaryObject(input as ProviderPromoteInput, claimed)
          if (cleaned.cleanup?.status === 'completed') report.recovered += 1
          else report.failed += 1
          continue
        }
        if (match.link.createState === 'bound' && match.link.remoteAsset) {
          claimed = await this.state.claim(match.source, match.link)
          await this.resumeBoundRemote(input, claimed)
        } else {
          await this.promote(input)
        }
        report.recovered += 1
      } catch (error) {
        if (claimed) await this.persistRecoveryFailure(match, claimed, error).catch(() => undefined)
        if (error instanceof AssetPromotionError && !error.retryable) report.blocked += 1
        else report.failed += 1
      }
    }
    return Object.freeze(report)
  }

  private async persistRecoveryFailure(
    match: ArtifactRemoteLinkMatch,
    claimed: ArtifactRemoteLink,
    error: unknown,
  ): Promise<void> {
    const current =
      findPromotionLink(await this.state.links(match.source), {
        contentHash: match.link.contentHash,
        targetKind: match.link.targetKind,
        targetKey: match.link.targetKey,
      }) ?? claimed
    if (!this.state.isOwned(current)) return
    const policy = promotionErrorPolicy(error)
    await this.state.transition(
      match.source,
      current,
      { status: 'failed', errorCode: policy.code, retryable: policy.retryable },
      true,
    )
  }

  get inFlightCount(): number {
    return this.inFlight.size
  }

  get targetInFlightCount(): number {
    return this.targetInFlight.size
  }

  private async copyLink(
    identity: ArtifactPromotionIdentity,
    current: ArtifactRemoteLink | undefined,
    source: ArtifactRemoteLink,
  ): Promise<ArtifactRemoteLink> {
    return this.state.copy(identity, current, source)
  }

  private async promoteOnce(input: PromoteArtifactInput, targetKey: string): Promise<ArtifactPromotionResult> {
    const resolved = await this.state.resolve(input.source)
    if (!resolved || !isExactPromotionIdentity(resolved.identity, input.source)) {
      throw new AssetPromotionError('promotion_source_invalid', false)
    }
    const source = await readVerifiedPromotionSource(resolved)
    const objectKey = buildContentAddressedObjectKey(
      input.target.storage.keyPrefix,
      source.identity.mediaKind,
      source.contentHash,
      source.mimeType,
    )
    const query = { contentHash: source.contentHash, targetKind: input.target.kind, targetKey } as const
    const links = await this.state.links(input.source)
    let local = findPromotionLink(links, query)
    const match = local ? { source: input.source, link: local } : await this.state.find(query)
    const existing = match?.link
    if (existing) assertExactPromotionLinkTarget(existing, input.target, objectKey)
    if (
      existing?.createState === 'outcome_unknown' ||
      (existing?.status === 'failed' && existing.retryable === false)
    ) {
      throw new AssetPromotionError('promotion_retry_blocked', false)
    }
    if (existing?.status === 'ready') {
      const reused = await this.reuseReady(input, source, existing)
      if (reused) {
        const link = local ? reused.link : await this.copyLink(input.source, undefined, reused.link)
        return Object.freeze({ source: input.source, transportLocator: reused.transportLocator, link })
      }
    }
    if (!local) {
      local = existing
        ? await this.copyLink(input.source, undefined, existing)
        : await this.state.transition(
            input.source,
            undefined,
            createInitialPromotionLink(input, source.contentHash, targetKey, objectKey),
          )
    }
    let latest = await this.state.claim(input.source, local)
    const sharedKey = JSON.stringify([source.contentHash, input.target.kind, targetKey])
    try {
      let shared = this.targetInFlight.get(sharedKey)
      if (!shared) {
        shared = this.promoteTargetOnce(input, source, latest)
        this.targetInFlight.set(sharedKey, shared)
        void shared
          .finally(() => {
            if (this.targetInFlight.get(sharedKey) === shared) this.targetInFlight.delete(sharedKey)
          })
          .catch(() => undefined)
      }
      const promoted = await shared
      if (isExactPromotionIdentity(promoted.source, input.source)) return promoted
      latest = await this.copyLink(input.source, latest, promoted.link)
      return Object.freeze({ source: input.source, transportLocator: promoted.transportLocator, link: latest })
    } catch (error) {
      const policy = promotionErrorPolicy(error)
      const current = findPromotionLink(await this.state.links(input.source), query) ?? latest
      if (this.state.isOwned(current)) {
        const unknown = error instanceof RemoteAssetSubmissionUnknownError || current.createState === 'submitting'
        await this.state.transition(
          input.source,
          current,
          {
            status: 'failed',
            createState: unknown ? 'outcome_unknown' : current.createState,
            errorCode: unknown ? 'remote_asset_submission_unknown' : policy.code,
            retryable: unknown ? false : policy.retryable,
          },
          true,
        )
      }
      throw error instanceof AssetPromotionError ? error : new AssetPromotionError(policy.code, policy.retryable)
    }
  }

  private async promoteTargetOnce(
    input: PromoteArtifactInput,
    source: VerifiedSource,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactPromotionResult> {
    const object = await this.ensureObject(input, source, link)
    if (input.target.kind === 'public_url') {
      const ready = await this.state.transition(
        input.source,
        object.link,
        { status: 'ready', createState: 'not_started', publicUrl: object.publicUrl },
        true,
      )
      return Object.freeze({ source: input.source, transportLocator: object.publicUrl, link: ready })
    }
    return this.ensureRemoteAsset(
      input as ProviderPromoteInput,
      source.identity.mediaKind,
      object.publicUrl,
      object.link,
    )
  }

  private async ensureObject(
    input: PromoteArtifactInput,
    source: VerifiedSource,
    link: ArtifactRemoteLink,
  ): Promise<Readonly<{ publicUrl: string; link: ArtifactRemoteLink }>> {
    let latest = link
    let head = await this.options.objectStorage.headObject(input.target.storage, link.storage.objectKey)
    if (head.exists) {
      assertExactPromotionObject(head, source)
    } else {
      latest = await this.state.transition(input.source, latest, { status: 'uploading', lease: this.state.lease() })
      const uploaded = await this.options.objectStorage.uploadFile(input.target.storage, {
        filePath: source.filePath,
        fileName: link.storage.objectKey.split('/').at(-1) ?? source.identity.artifactId,
        mimeType: source.mimeType,
        sizeBytes: source.sizeBytes,
        objectKey: link.storage.objectKey,
        contentHash: source.contentHash,
      })
      if (
        uploaded.objectKey !== link.storage.objectKey ||
        uploaded.sizeBytes !== source.sizeBytes ||
        uploaded.mimeType !== source.mimeType
      ) {
        throw new AssetPromotionError('promotion_upload_result_invalid', true)
      }
      head = await this.options.objectStorage.headObject(input.target.storage, link.storage.objectKey)
      assertExactPromotionObject(head, source)
    }
    const publicUrl = stablePromotionPublicUrl(
      this.options.objectStorage.publicUrl(input.target.storage, link.storage.objectKey),
    )
    latest = await this.state.transition(input.source, latest, {
      status: 'processing',
      publicUrl,
      lease: this.state.lease(),
    })
    return Object.freeze({ publicUrl, link: latest })
  }

  private async reuseReady(
    input: PromoteArtifactInput,
    source: VerifiedSource,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactPromotionResult | undefined> {
    if (input.target.kind === 'public_url' && link.publicUrl) {
      const head = await this.options.objectStorage.headObject(input.target.storage, link.storage.objectKey)
      assertExactPromotionObject(head, source)
      return Object.freeze({
        source: input.source,
        transportLocator: stablePromotionPublicUrl(link.publicUrl),
        link,
      })
    }
    if (input.target.kind === 'provider_asset' && link.remoteAsset && this.options.remoteAssets) {
      if (link.cleanup?.status !== 'completed') {
        const head = await this.options.objectStorage.headObject(input.target.storage, link.storage.objectKey)
        assertExactPromotionObject(head, source)
      }
      const asset = await this.options.remoteAssets.get(input.target.remoteAsset, link.remoteAsset.assetId)
      assertExactRemoteAsset(asset, {
        id: link.remoteAsset.assetId,
        type: promotionRemoteAssetType(source.identity.mediaKind),
        groupId: input.target.remoteAsset.groupId,
      })
      if (asset.status === 'Active' && asset.transportLocator === `asset://${asset.id}`) {
        return Object.freeze({ source: input.source, transportLocator: asset.transportLocator, link })
      }
    }
    return undefined
  }

  private async ensureRemoteAsset(
    input: ProviderPromoteInput,
    mediaKind: ArtifactPromotionIdentity['mediaKind'],
    publicUrl: string,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactPromotionResult> {
    if (!this.options.remoteAssets) {
      throw new AssetPromotionError('promotion_remote_provider_unavailable', false)
    }
    const type = promotionRemoteAssetType(mediaKind)
    let latest = link
    let asset: RemoteAssetRecord
    if (latest.createState === 'bound' && latest.remoteAsset) {
      asset = await this.options.remoteAssets.get(input.target.remoteAsset, latest.remoteAsset.assetId)
      assertExactRemoteAsset(asset, {
        id: latest.remoteAsset.assetId,
        type,
        groupId: input.target.remoteAsset.groupId,
      })
    } else {
      latest = await this.state.transition(input.source, latest, {
        status: 'submitting',
        createState: 'submitting',
        lease: this.state.lease(),
      })
      try {
        asset = await this.options.remoteAssets.create(input.target.remoteAsset, {
          sourceUrl: publicUrl,
          assetType: type,
          name: safePromotionName(input.name),
          groupId: input.target.remoteAsset.groupId,
        })
      } catch (error) {
        if (error instanceof RemoteAssetSubmissionUnknownError) throw error
        const policy = promotionErrorPolicy(error)
        await this.state.transition(
          input.source,
          latest,
          {
            status: 'failed',
            createState: 'not_started',
            errorCode: policy.code,
            retryable: policy.retryable,
          },
          true,
        )
        throw error
      }
      assertExactRemoteAsset(asset, { type, groupId: input.target.remoteAsset.groupId })
      latest = await this.state.transition(input.source, latest, {
        status: asset.status === 'Active' ? 'processing' : 'processing',
        createState: 'bound',
        remoteAsset: {
          provider: input.target.remoteAsset.provider,
          accountScope: input.target.remoteAsset.accountScope,
          groupId: input.target.remoteAsset.groupId,
          assetId: asset.id,
        },
        lease: this.state.lease(),
      })
    }
    return this.pollAndFinalize(input, mediaKind, asset, latest)
  }

  private async resumeBoundRemote(
    input: PromoteArtifactInput,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactPromotionResult> {
    if (input.target.kind !== 'provider_asset' || !this.options.remoteAssets || !link.remoteAsset) {
      throw new AssetPromotionError('promotion_remote_provider_unavailable', false)
    }
    const asset = await this.options.remoteAssets.get(input.target.remoteAsset, link.remoteAsset.assetId)
    assertExactRemoteAsset(asset, {
      id: link.remoteAsset.assetId,
      type: promotionRemoteAssetType(input.source.mediaKind),
      groupId: input.target.remoteAsset.groupId,
    })
    return this.pollAndFinalize(input, input.source.mediaKind, asset, link)
  }

  private async pollAndFinalize(
    input: PromoteArtifactInput,
    mediaKind: ArtifactPromotionIdentity['mediaKind'],
    initial: RemoteAssetRecord,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactPromotionResult> {
    if (input.target.kind !== 'provider_asset' || !this.options.remoteAssets || !link.remoteAsset) {
      throw new AssetPromotionError('promotion_remote_provider_unavailable', false)
    }
    let latest = link
    let asset = initial
    const attempts = this.options.remotePollAttempts ?? 20
    for (let attempt = 0; attempt < attempts && asset.status === 'Processing'; attempt += 1) {
      await (this.options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))))(250)
      asset = await this.options.remoteAssets.get(input.target.remoteAsset, link.remoteAsset.assetId)
      assertExactRemoteAsset(asset, {
        id: link.remoteAsset.assetId,
        type: promotionRemoteAssetType(mediaKind),
        groupId: input.target.remoteAsset.groupId,
      })
      latest = await this.state.transition(input.source, latest, {
        status: 'processing',
        lease: this.state.lease(),
      })
    }
    if (asset.status === 'Failed') throw new AssetPromotionError('promotion_remote_asset_failed', true)
    if (asset.status !== 'Active' || asset.transportLocator !== `asset://${asset.id}`) {
      throw new AssetPromotionError('promotion_remote_asset_pending', true)
    }
    const cleanupPolicy = latest.cleanup?.policy ?? 'retain'
    latest = await this.state.transition(
      input.source,
      latest,
      {
        status: 'ready',
        createState: 'bound',
        cleanup: {
          policy: cleanupPolicy,
          status: cleanupPolicy === 'retain' ? 'not_required' : 'pending',
        },
      },
      cleanupPolicy === 'retain',
    )
    if (cleanupPolicy === 'delete_after_remote_active') {
      latest = await this.cleanupTemporaryObject(input as ProviderPromoteInput, latest)
    }
    return Object.freeze({ source: input.source, transportLocator: asset.transportLocator, link: latest })
  }

  private async cleanupTemporaryObject(
    input: ProviderPromoteInput,
    link: ArtifactRemoteLink,
  ): Promise<ArtifactRemoteLink> {
    return recoverPromotionCleanup({
      link,
      target: input.target,
      objectStorage: this.options.objectStorage,
      delay: this.options.delay,
      cleanupAttempts: this.options.cleanupAttempts,
      cleanupBaseDelayMs: this.options.cleanupBaseDelayMs,
      cleanupMaxDelayMs: this.options.cleanupMaxDelayMs,
      transition: async (current, cleanup, releaseLease) => {
        try {
          return await this.state.transition(input.source, current, { cleanup }, releaseLease)
        } catch (_error) {
          // A cleanup persistence outage must preserve the ready provider asset.
          return current
        }
      },
    })
  }
}
