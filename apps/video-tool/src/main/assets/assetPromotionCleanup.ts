import { promotionErrorPolicy } from './assetPromotionPolicies'
import {
  type ArtifactPromotionTarget,
  type ArtifactRemoteLink,
  AssetPromotionError,
  type AssetPromotionServiceOptions,
  type ObjectStoragePromotionPort,
  type PromoteArtifactInput,
} from './assetPromotionTypes'

const DEFAULT_CLEANUP_ATTEMPTS = 3
const MAX_CLEANUP_ATTEMPTS = 5
const DEFAULT_CLEANUP_BASE_DELAY_MS = 250
const DEFAULT_CLEANUP_MAX_DELAY_MS = 2_000
const MAX_CLEANUP_DELAY_MS = 5_000

type ProviderPromotionTarget = Extract<ArtifactPromotionTarget, { kind: 'provider_asset' }>
type CleanupState = NonNullable<ArtifactRemoteLink['cleanup']>
export type ProviderPromoteInput = Omit<PromoteArtifactInput, 'target'> & {
  target: ProviderPromotionTarget
}

type PromotionCleanupOptions = Readonly<{
  link: ArtifactRemoteLink
  target: ProviderPromotionTarget
  objectStorage: ObjectStoragePromotionPort
  delay: AssetPromotionServiceOptions['delay']
  cleanupAttempts: number | undefined
  cleanupBaseDelayMs: number | undefined
  cleanupMaxDelayMs: number | undefined
  transition(link: ArtifactRemoteLink, cleanup: CleanupState, releaseLease: boolean): Promise<ArtifactRemoteLink>
}>

const boundedInteger = (value: number | undefined, fallback: number, minimum: number, maximum: number): number => {
  const candidate = value === undefined || !Number.isSafeInteger(value) ? fallback : value
  return Math.min(maximum, Math.max(minimum, candidate))
}

export const isPromotionCleanupBacklog = (link: ArtifactRemoteLink): boolean =>
  link.status === 'ready' &&
  link.targetKind === 'provider_asset' &&
  link.createState === 'bound' &&
  link.remoteAsset !== undefined &&
  link.cleanup?.policy === 'delete_after_remote_active' &&
  (link.cleanup.status === 'pending' || link.cleanup.status === 'failed')

export const recoverPromotionCleanup = async (options: PromotionCleanupOptions): Promise<ArtifactRemoteLink> => {
  let latest = options.link
  if (latest.cleanup?.status !== 'pending') {
    latest = await options.transition(latest, { policy: 'delete_after_remote_active', status: 'pending' }, false)
    if (latest.cleanup?.status !== 'pending') return latest
  }

  const attempts = boundedInteger(options.cleanupAttempts, DEFAULT_CLEANUP_ATTEMPTS, 1, MAX_CLEANUP_ATTEMPTS)
  const baseDelayMs = boundedInteger(options.cleanupBaseDelayMs, DEFAULT_CLEANUP_BASE_DELAY_MS, 0, MAX_CLEANUP_DELAY_MS)
  const maxDelayMs = boundedInteger(
    options.cleanupMaxDelayMs,
    DEFAULT_CLEANUP_MAX_DELAY_MS,
    baseDelayMs,
    MAX_CLEANUP_DELAY_MS,
  )

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const before = await options.objectStorage.headObject(options.target.storage, latest.storage.objectKey)
      if (before.exists) {
        if (before.contentHash !== latest.contentHash) {
          throw new AssetPromotionError('promotion_cleanup_object_identity_invalid', false)
        }
        await options.objectStorage.deleteObject(options.target.storage, latest.storage.objectKey)
        const after = await options.objectStorage.headObject(options.target.storage, latest.storage.objectKey)
        if (after.exists) {
          if (after.contentHash !== latest.contentHash) {
            throw new AssetPromotionError('promotion_cleanup_object_identity_invalid', false)
          }
          throw new AssetPromotionError('promotion_cleanup_object_still_present', true)
        }
      }
      return options.transition(latest, { policy: 'delete_after_remote_active', status: 'completed' }, true)
    } catch (error) {
      const policy = promotionErrorPolicy(error)
      const retryable = !(error instanceof AssetPromotionError) || error.retryable
      if (retryable && attempt + 1 < attempts) {
        const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
        await (options.delay ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))))(
          delayMs,
        )
        continue
      }
      const errorCode =
        error instanceof AssetPromotionError && error.code === 'promotion_cleanup_object_identity_invalid'
          ? error.code
          : policy.code === 'promotion_cleanup_object_still_present'
            ? policy.code
            : 'promotion_cleanup_failed'
      return options.transition(
        latest,
        {
          policy: 'delete_after_remote_active',
          status: 'failed',
          errorCode,
        },
        true,
      )
    }
  }
  return latest
}
