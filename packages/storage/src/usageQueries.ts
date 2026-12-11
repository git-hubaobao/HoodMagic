import type { UsageFilters, UsageRecord, UsageSummary } from './usageTypes'

export const filterUsageRecords = (records: readonly UsageRecord[], filters: UsageFilters = {}): UsageRecord[] => {
  const from = filters.createdAtFrom === undefined ? undefined : Date.parse(filters.createdAtFrom)
  const to = filters.createdAtTo === undefined ? undefined : Date.parse(filters.createdAtTo)
  if ((from !== undefined && Number.isNaN(from)) || (to !== undefined && Number.isNaN(to))) return []
  return records.filter((record) => {
    if (filters.mediaKind && record.mediaKind !== filters.mediaKind) return false
    if (filters.operation && record.operation !== filters.operation) return false
    if (filters.providerProfileId && record.providerProfileId !== filters.providerProfileId) return false
    if (filters.modelConfigId && record.modelConfigId !== filters.modelConfigId) return false
    if (filters.status && record.status !== filters.status) return false
    if (filters.tokenAccuracy && (record.mediaKind !== 'video' || record.tokenAccuracy !== filters.tokenAccuracy))
      return false
    const createdAt = Date.parse(record.createdAt)
    if (Number.isNaN(createdAt)) return false
    if (from !== undefined && createdAt < from) return false
    if (to !== undefined && createdAt > to) return false
    return true
  })
}

export const summarizeUsage = (records: readonly UsageRecord[]): UsageSummary => {
  const summary: UsageSummary = {
    totalTasks: records.length,
    succeededTasks: 0,
    failedTasks: 0,
    cancelledTasks: 0,
    runningTasks: 0,
    successfulImages: 0,
    successfulVideos: 0,
    successfulVideoDurationSeconds: 0,
    exactVideoTokens: 0,
    estimatedVideoTokens: 0,
    unavailableSucceededVideos: 0,
    imageActualCost: 0,
    imageCurrency: 'CNY',
  }
  for (const record of records) {
    if (record.status === 'succeeded') summary.succeededTasks += 1
    else if (record.status === 'failed') summary.failedTasks += 1
    else if (record.status === 'cancelled') summary.cancelledTasks += 1
    else summary.runningTasks += 1

    if (record.status !== 'succeeded') continue
    if (record.mediaKind === 'image') {
      summary.successfulImages += record.successfulImages
      summary.imageActualCost += record.actualCost ?? 0
      continue
    }
    summary.successfulVideos += 1
    summary.successfulVideoDurationSeconds += record.tokenEstimateSnapshot.outputVideoDurationSeconds ?? 0
    if (record.tokenAccuracy === 'exact') summary.exactVideoTokens += record.totalTokens ?? record.completionTokens ?? 0
    else if (record.tokenAccuracy === 'estimated') summary.estimatedVideoTokens += record.estimatedTokens ?? 0
    else summary.unavailableSucceededVideos += 1
  }
  return summary
}
