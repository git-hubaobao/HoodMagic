import type { ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'
import type { VideoTask } from '@hoodmagic/video-core'

import { sanitizeUsageRecords, upsertUsageRecord } from './usageRecords'
import { estimateReviewedVideoUsage } from './reviewedVideoUsage'
import type {
  ImageUsageRecord,
  UsageBackfillInput,
  UsageOperation,
  UsageRecord,
  UsageStatus,
  VideoUsageRecord,
} from './usageTypes'
import {
  finiteNonNegative,
  sanitizeVideoTokenEstimateSnapshot,
  unavailableSnapshot,
} from './videoTokenUsage'

const mapVideoStatus = (status: VideoTask['status']): UsageStatus => {
  if (status === 'succeeded') return 'succeeded'
  if (status === 'failed' || status === 'expired') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'queued') return 'queued'
  return 'running'
}

const mapVideoOperation = (task: VideoTask): UsageOperation => {
  const mode = task.request?.mode ?? task.mode ?? 'text_only'
  if (mode === 'first_frame') return 'first_frame_to_video'
  if (mode === 'first_last_frame') return 'first_last_frame_to_video'
  if (mode === 'reference') return 'reference_to_video'
  return 'text_to_video'
}

const projectVideoUsage = (task: VideoTask): VideoUsageRecord => {
  const status = task.error?.code === 'video_task_submission_unknown' ? 'submission_unknown' : mapVideoStatus(task.status)
  const snapshot = sanitizeVideoTokenEstimateSnapshot(task.tokenEstimateSnapshot) ?? unavailableSnapshot()
  const totalTokens = finiteNonNegative(task.usage?.totalTokens) ? task.usage.totalTokens : undefined
  const completionTokens = finiteNonNegative(task.usage?.completionTokens) ? task.usage.completionTokens : undefined
  const base: Omit<VideoUsageRecord, 'tokenAccuracy' | 'reconciliationWarnings'> = {
    id: `usage:video:${task.id}`,
    taskId: task.id,
    mediaKind: 'video',
    operation: mapVideoOperation(task),
    providerProfileId: task.providerProfileId ?? task.provider,
    providerNameSnapshot: task.provider === 'volcengine' ? 'Volcengine' : 'HoodMagic',
    modelConfigId: task.modelConfigId ?? task.model,
    upstreamModelSnapshot: task.upstreamModel ?? task.request?.model ?? task.model,
    status,
    createdAt: task.createdAt,
    ...(task.completedAt ? { completedAt: task.completedAt } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    tokenEstimateSnapshot: snapshot,
  }

  if (status !== 'succeeded') {
    return { ...base, tokenAccuracy: 'unavailable', reconciliationWarnings: [] }
  }
  if (completionTokens !== undefined || totalTokens !== undefined) {
    return {
      ...base,
      ...(completionTokens !== undefined ? { completionTokens } : {}),
      tokenSource: 'provider_usage',
      tokenAccuracy: 'exact',
      reconciliationWarnings:
        totalTokens !== undefined && completionTokens !== undefined && totalTokens !== completionTokens ? ['total_completion_tokens_mismatch'] : [],
    }
  }
  if (task.provider === 'volcengine' && snapshot.policy && snapshot.draftMode === 'off') {
    const estimate = estimateReviewedVideoUsage(task, snapshot)
    if (estimate.accuracy === 'estimated') {
      return {
        ...base,
        estimatedTokens: estimate.tokens,
        tokenSource: 'volcengine_formula',
        tokenAccuracy: 'estimated',
        reconciliationWarnings: [],
      }
    }
  }
  return { ...base, tokenAccuracy: 'unavailable', reconciliationWarnings: [] }
}

const mapImageOperation = (task: ImageTask): UsageOperation => {
  if(task.request.advancedOptions?.videoInputReceipt) return 'video_to_image'
  if (task.request.mask || task.request.editMode === 'masked_edit' || task.type === 'image_edit') {
    return 'image_edit'
  }
  if ((task.request.referenceImageCount ?? task.request.referenceImages?.length ?? 0) > 0) {
    return 'reference_to_image'
  }
  return 'text_to_image'
}

const projectImageUsage = (task: ImageTask, profiles: readonly ImageProviderProfile[]): ImageUsageRecord => {
  const requestedImages = Number.isSafeInteger(task.request.count) && task.request.count >= 0 ? task.request.count : 0
  const rawSuccessful =
    task.status === 'succeeded' ? (task.result?.outputCount ?? task.result?.artifactIds.length ?? 0) : 0
  const successfulImages =
    Number.isSafeInteger(rawSuccessful) && rawSuccessful >= 0 ? Math.min(requestedImages, rawSuccessful) : 0
  const status: UsageStatus = task.status
  const profile = profiles.find((candidate) => candidate.id === task.request.providerProfileId)
  return {
    id: `usage:image:${task.id}`,
    taskId: task.id,
    mediaKind: 'image',
    operation: mapImageOperation(task),
    providerProfileId: task.request.providerProfileId,
    providerNameSnapshot: profile?.name ?? task.request.providerProfileId,
    modelConfigId: task.request.modelConfigId,
    upstreamModelSnapshot: task.request.upstreamModelSnapshot,
    status,
    createdAt: task.createdAt,
    ...(task.finishedAt ? { completedAt: task.finishedAt } : {}),
    requestedImages,
    successfulImages,
    billingUnit: 'image',
  }
}

export const upsertUsageForVideoTask = (records: readonly UsageRecord[], task: VideoTask): UsageRecord[] => {
  const previous = records.find((record): record is VideoUsageRecord => record.mediaKind === 'video' && record.taskId === task.id)
  // Polling/recovery may omit usage. An omission cannot erase a persisted API receipt.
  const usage = {
    ...(previous?.totalTokens === undefined ? {} : { totalTokens: previous.totalTokens }),
    ...(previous?.completionTokens === undefined ? {} : { completionTokens: previous.completionTokens }),
    ...task.usage,
  }
  const projected = projectVideoUsage({ ...task, usage })
  return upsertUsageRecord(records, { ...projected,
    providerNameSnapshot: previous?.providerNameSnapshot ?? projected.providerNameSnapshot,
    upstreamModelSnapshot: previous?.upstreamModelSnapshot === previous?.modelConfigId ? projected.upstreamModelSnapshot : previous?.upstreamModelSnapshot ?? projected.upstreamModelSnapshot,
  })
}

export const upsertUsageForImageTask = (
  records: readonly UsageRecord[],
  task: ImageTask,
  profiles: readonly ImageProviderProfile[],
): UsageRecord[] => {
  const existing = records.find(
    (candidate): candidate is ImageUsageRecord => candidate.taskId === task.id && candidate.mediaKind === 'image',
  )
  const projected = projectImageUsage(task, profiles)
  return upsertUsageRecord(records, {
    ...projected,
    ...(existing?.unitPrice !== undefined ? { unitPrice: existing.unitPrice } : {}),
    ...(existing?.estimatedCost !== undefined ? { estimatedCost: existing.estimatedCost } : {}),
    ...(existing?.actualCost !== undefined ? { actualCost: existing.actualCost } : {}),
    ...(existing?.currency !== undefined ? { currency: existing.currency } : {}),
  })
}

export const backfillUsageRecords = (input: UsageBackfillInput): UsageRecord[] => {
  let records = sanitizeUsageRecords(input.usageRecords)
  for (const task of input.tasks) records = upsertUsageForVideoTask(records, task)
  for (const task of input.imageTasks) {
    records = upsertUsageForImageTask(records, task, input.imageProviderProfiles)
  }
  return records
}
