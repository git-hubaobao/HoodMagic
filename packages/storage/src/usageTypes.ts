import type { ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'
import type { VideoTask, VideoTokenEstimateSnapshot } from '@hoodmagic/video-core'

export type {
  VideoTokenEstimatePolicy,
  VideoTokenEstimateSnapshot,
} from '@hoodmagic/video-core'

export type UsageOperation =
  | 'video_to_image'
  | 'text_to_image'
  | 'reference_to_image'
  | 'image_edit'
  | 'text_to_video'
  | 'first_frame_to_video'
  | 'first_last_frame_to_video'
  | 'reference_to_video'

export type UsageStatus = 'queued' | 'running' | 'submission_unknown' | 'succeeded' | 'failed' | 'cancelled'

export type UsageRecordBase = {
  id: string
  taskId: string
  operation: UsageOperation
  providerProfileId: string
  providerNameSnapshot: string
  modelConfigId: string
  upstreamModelSnapshot: string
  status: UsageStatus
  createdAt: string
  completedAt?: string
}

export type ImageUsageRecord = UsageRecordBase & {
  mediaKind: 'image'
  requestedImages: number
  successfulImages: number
  billingUnit: 'image'
  unitPrice?: number
  estimatedCost?: number
  actualCost?: number
  currency?: 'CNY'
}

export type VideoUsageReconciliationWarning = 'total_completion_tokens_mismatch'

export type VideoUsageRecord = UsageRecordBase & {
  mediaKind: 'video'
  totalTokens?: number
  completionTokens?: number
  estimatedTokens?: number
  tokenSource?: 'provider_usage' | 'volcengine_formula'
  tokenAccuracy: 'exact' | 'estimated' | 'unavailable'
  reconciliationWarnings: VideoUsageReconciliationWarning[]
  tokenEstimateSnapshot: VideoTokenEstimateSnapshot
}

export type UsageRecord = ImageUsageRecord | VideoUsageRecord

export type UsageFilters = {
  mediaKind?: 'image' | 'video'
  operation?: UsageOperation
  providerProfileId?: string
  modelConfigId?: string
  status?: UsageStatus
  tokenAccuracy?: 'exact' | 'estimated' | 'unavailable'
  createdAtFrom?: string
  createdAtTo?: string
}

export type UsageSummary = {
  totalTasks: number
  succeededTasks: number
  failedTasks: number
  cancelledTasks: number
  runningTasks: number
  successfulImages: number
  successfulVideos: number
  successfulVideoDurationSeconds: number
  exactVideoTokens: number
  estimatedVideoTokens: number
  unavailableSucceededVideos: number
  imageActualCost: number
  imageCurrency: 'CNY'
}

export type UsageBackfillInput = {
  tasks: readonly VideoTask[]
  imageTasks: readonly ImageTask[]
  imageProviderProfiles: readonly ImageProviderProfile[]
  usageRecords: readonly UsageRecord[]
}

export type VideoTokenEstimateResult =
  | { accuracy: 'estimated'; tokens: number }
  | {
      accuracy: 'unavailable'
      reason:
        | 'policy_missing'
        | 'invalid_formula_metadata'
        | 'adaptive_output_size'
        | 'smart_output_duration'
        | 'input_video_duration_unknown'
        | 'draft_factor_missing'
        | 'minimum_token_policy_missing'
    }
