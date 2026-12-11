import type { UsageOperation, UsageRecord, UsageRecordBase, UsageStatus, VideoUsageRecord } from './usageTypes'
import {
  finiteNonNegative,
  hasExactKeys,
  hasOwn,
  isRecord,
  nonEmptyString,
  sanitizeVideoTokenEstimateSnapshot,
  type UnknownRecord,
} from './videoTokenUsage'

const operations = new Set<UsageOperation>([
  'video_to_image',
  'text_to_image',
  'reference_to_image',
  'image_edit',
  'text_to_video',
  'first_frame_to_video',
  'first_last_frame_to_video',
  'reference_to_video',
])

const statuses = new Set<UsageStatus>(['queued', 'running', 'submission_unknown', 'succeeded', 'failed', 'cancelled'])

const sanitizeBase = (record: UnknownRecord): UsageRecordBase | undefined => {
  if (
    !nonEmptyString(record.id) ||
    !nonEmptyString(record.taskId) ||
    !operations.has(record.operation as UsageOperation) ||
    !nonEmptyString(record.providerProfileId) ||
    !nonEmptyString(record.providerNameSnapshot) ||
    !nonEmptyString(record.modelConfigId) ||
    !nonEmptyString(record.upstreamModelSnapshot) ||
    !statuses.has(record.status as UsageStatus) ||
    !nonEmptyString(record.createdAt) ||
    (hasOwn(record, 'completedAt') && !nonEmptyString(record.completedAt))
  ) {
    return undefined
  }
  return {
    id: record.id,
    taskId: record.taskId,
    operation: record.operation as UsageOperation,
    providerProfileId: record.providerProfileId,
    providerNameSnapshot: record.providerNameSnapshot,
    modelConfigId: record.modelConfigId,
    upstreamModelSnapshot: record.upstreamModelSnapshot,
    status: record.status as UsageStatus,
    createdAt: record.createdAt,
    ...(hasOwn(record, 'completedAt') ? { completedAt: record.completedAt as string } : {}),
  }
}

const baseKeys = [
  'id',
  'taskId',
  'operation',
  'providerProfileId',
  'providerNameSnapshot',
  'modelConfigId',
  'upstreamModelSnapshot',
  'status',
  'createdAt',
] as const

export const sanitizeUsageRecord = (value: unknown): UsageRecord | undefined => {
  if (!isRecord(value)) return undefined
  const base = sanitizeBase(value)
  if (!base) return undefined

  if (value.mediaKind === 'image') {
    if (
      !hasExactKeys(
        value,
        [...baseKeys, 'mediaKind', 'requestedImages', 'successfulImages', 'billingUnit'],
        ['completedAt', 'unitPrice', 'estimatedCost', 'actualCost', 'currency'],
      ) ||
      !Number.isSafeInteger(value.requestedImages) ||
      !Number.isSafeInteger(value.successfulImages) ||
      !finiteNonNegative(value.requestedImages) ||
      !finiteNonNegative(value.successfulImages) ||
      value.successfulImages > value.requestedImages ||
      value.billingUnit !== 'image' ||
      (hasOwn(value, 'unitPrice') && !finiteNonNegative(value.unitPrice)) ||
      (hasOwn(value, 'estimatedCost') && !finiteNonNegative(value.estimatedCost)) ||
      (hasOwn(value, 'actualCost') && !finiteNonNegative(value.actualCost)) ||
      (hasOwn(value, 'currency') && value.currency !== 'CNY')
    ) {
      return undefined
    }
    return {
      ...base,
      mediaKind: 'image',
      requestedImages: value.requestedImages,
      successfulImages: value.successfulImages,
      billingUnit: 'image',
      ...(hasOwn(value, 'unitPrice') ? { unitPrice: value.unitPrice as number } : {}),
      ...(hasOwn(value, 'estimatedCost') ? { estimatedCost: value.estimatedCost as number } : {}),
      ...(hasOwn(value, 'actualCost') ? { actualCost: value.actualCost as number } : {}),
      ...(hasOwn(value, 'currency') ? { currency: 'CNY' as const } : {}),
    }
  }

  if (
    value.mediaKind !== 'video' ||
    !hasExactKeys(
      value,
      [...baseKeys, 'mediaKind', 'tokenAccuracy', 'reconciliationWarnings', 'tokenEstimateSnapshot'],
      ['completedAt', 'totalTokens', 'completionTokens', 'estimatedTokens', 'tokenSource'],
    ) ||
    !['exact', 'estimated', 'unavailable'].includes(value.tokenAccuracy as string) ||
    !Array.isArray(value.reconciliationWarnings) ||
    value.reconciliationWarnings.some((warning) => warning !== 'total_completion_tokens_mismatch') ||
    new Set(value.reconciliationWarnings).size !== value.reconciliationWarnings.length ||
    (hasOwn(value, 'totalTokens') && !finiteNonNegative(value.totalTokens)) ||
    (hasOwn(value, 'completionTokens') && !finiteNonNegative(value.completionTokens)) ||
    (hasOwn(value, 'estimatedTokens') && !finiteNonNegative(value.estimatedTokens))
  ) {
    return undefined
  }
  const snapshot = sanitizeVideoTokenEstimateSnapshot(value.tokenEstimateSnapshot)
  if (!snapshot) return undefined

  const exact = value.tokenAccuracy === 'exact'
  const estimated = value.tokenAccuracy === 'estimated'
  const hasCompletion = hasOwn(value, 'completionTokens')
  const hasEstimate = hasOwn(value, 'estimatedTokens')
  const expectedWarning = exact && hasCompletion && hasOwn(value, 'totalTokens') && value.totalTokens !== value.completionTokens
  if (
    (exact && ((!hasCompletion && !hasOwn(value, 'totalTokens')) || hasEstimate || value.tokenSource !== 'provider_usage')) ||
    (estimated && (hasCompletion || hasOwn(value, 'totalTokens') || !hasEstimate || value.tokenSource !== 'volcengine_formula')) ||
    (!exact && !estimated && (hasCompletion || hasEstimate || hasOwn(value, 'tokenSource'))) ||
    value.reconciliationWarnings.length !== (expectedWarning ? 1 : 0)
  ) {
    return undefined
  }

  return {
    ...base,
    mediaKind: 'video',
    ...(hasOwn(value, 'totalTokens') ? { totalTokens: value.totalTokens as number } : {}),
    ...(hasCompletion ? { completionTokens: value.completionTokens as number } : {}),
    ...(hasEstimate ? { estimatedTokens: value.estimatedTokens as number } : {}),
    ...(exact
      ? { tokenSource: 'provider_usage' as const }
      : estimated
        ? { tokenSource: 'volcengine_formula' as const }
        : {}),
    tokenAccuracy: value.tokenAccuracy as VideoUsageRecord['tokenAccuracy'],
    reconciliationWarnings: expectedWarning ? ['total_completion_tokens_mismatch'] : [],
    tokenEstimateSnapshot: snapshot,
  }
}

export const sanitizeUsageRecords = (value: unknown): UsageRecord[] => {
  if (!Array.isArray(value)) return []
  let result: UsageRecord[] = []
  for (const candidate of value) {
    const record = sanitizeUsageRecord(candidate)
    if (record) result = upsertUsageRecord(result, record)
  }
  return result
}

export const upsertUsageRecord = (records: readonly UsageRecord[], record: UsageRecord): UsageRecord[] => {
  const existingIndex = records.findIndex((candidate) => candidate.taskId === record.taskId)
  if (existingIndex < 0) return [...records, record]
  const id = (records[existingIndex] as UsageRecord).id
  return records.map((candidate, index) => (index === existingIndex ? ({ ...record, id } as UsageRecord) : candidate))
}
