import type { ImageUsageRecord, UsageRecord, VideoUsageRecord } from '@hoodmagic/storage'

export type UsageCsvKind = 'image' | 'video' | 'mixed'

export const IMAGE_USAGE_CSV_HEADERS = [
  'id',
  'taskId',
  'mediaKind',
  'operation',
  'providerProfileId',
  'providerNameSnapshot',
  'modelConfigId',
  'upstreamModelSnapshot',
  'status',
  'createdAt',
  'completedAt',
  'requestedImages',
  'successfulImages',
  'billingUnit',
  'unitPrice',
  'estimatedCost',
  'actualCost',
  'currency',
] as const

export const VIDEO_USAGE_CSV_HEADERS = [
  'id',
  'taskId',
  'mediaKind',
  'operation',
  'providerProfileId',
  'providerNameSnapshot',
  'modelConfigId',
  'upstreamModelSnapshot',
  'status',
  'createdAt',
  'completedAt',
  'completionTokens',
  'totalTokens',
  'estimatedTokens',
  'tokenSource',
  'tokenAccuracy',
  'reconciliationWarnings',
  'formulaVersion',
  'inputVideoDurationSeconds',
  'outputVideoDurationSeconds',
  'outputWidth',
  'outputHeight',
  'framesPerSecond',
  'draftMode',
  'draftFactor',
  'minimumTokenFloor',
] as const

export const MIXED_USAGE_CSV_HEADERS = [
  'id',
  'taskId',
  'mediaKind',
  'operation',
  'providerProfileId',
  'providerNameSnapshot',
  'modelConfigId',
  'upstreamModelSnapshot',
  'status',
  'createdAt',
  'completedAt',
] as const

export type ImageUsageCsvHeader = (typeof IMAGE_USAGE_CSV_HEADERS)[number]
export type VideoUsageCsvHeader = (typeof VIDEO_USAGE_CSV_HEADERS)[number]
export type MixedUsageCsvHeader = (typeof MIXED_USAGE_CSV_HEADERS)[number]

type CsvCell = string | number | undefined
type ImageUsageCsvProjector = (record: ImageUsageRecord) => CsvCell
type VideoUsageCsvProjector = (record: VideoUsageRecord) => CsvCell
type MixedUsageCsvProjector = (record: UsageRecord) => CsvCell

const IMAGE_USAGE_CSV_PROJECTORS = {
  id: (record) => record.id,
  taskId: (record) => record.taskId,
  mediaKind: (record) => record.mediaKind,
  operation: (record) => record.operation,
  providerProfileId: (record) => record.providerProfileId,
  providerNameSnapshot: (record) => record.providerNameSnapshot,
  modelConfigId: (record) => record.modelConfigId,
  upstreamModelSnapshot: (record) => record.upstreamModelSnapshot,
  status: (record) => record.status,
  createdAt: (record) => record.createdAt,
  completedAt: (record) => record.completedAt,
  requestedImages: (record) => record.requestedImages,
  successfulImages: (record) => record.successfulImages,
  billingUnit: (record) => record.billingUnit,
  unitPrice: (record) => record.unitPrice,
  estimatedCost: (record) => record.estimatedCost,
  actualCost: (record) => record.actualCost,
  currency: (record) => record.currency,
} satisfies Record<ImageUsageCsvHeader, ImageUsageCsvProjector>

const draftFactor = (record: VideoUsageRecord): number | undefined => {
  const snapshot = record.tokenEstimateSnapshot
  if (snapshot.draftMode === 'off') return 1
  if (snapshot.draftMode === 'no_audio') return snapshot.policy?.draft?.noAudioFactor
  return snapshot.policy?.draft?.audioFactor
}

const VIDEO_USAGE_CSV_PROJECTORS = {
  id: (record) => record.id,
  taskId: (record) => record.taskId,
  mediaKind: (record) => record.mediaKind,
  operation: (record) => record.operation,
  providerProfileId: (record) => record.providerProfileId,
  providerNameSnapshot: (record) => record.providerNameSnapshot,
  modelConfigId: (record) => record.modelConfigId,
  upstreamModelSnapshot: (record) => record.upstreamModelSnapshot,
  status: (record) => record.status,
  createdAt: (record) => record.createdAt,
  completedAt: (record) => record.completedAt,
  completionTokens: (record) => record.completionTokens,
  totalTokens: (record) => record.totalTokens,
  estimatedTokens: (record) => record.estimatedTokens,
  tokenSource: (record) => record.tokenSource,
  tokenAccuracy: (record) => record.tokenAccuracy,
  reconciliationWarnings: (record) => record.reconciliationWarnings.join('|'),
  formulaVersion: (record) => record.tokenEstimateSnapshot.policy?.formulaVersion,
  inputVideoDurationSeconds: (record) => record.tokenEstimateSnapshot.inputVideoDurationSeconds,
  outputVideoDurationSeconds: (record) => record.tokenEstimateSnapshot.outputVideoDurationSeconds,
  outputWidth: (record) => record.tokenEstimateSnapshot.outputWidth,
  outputHeight: (record) => record.tokenEstimateSnapshot.outputHeight,
  framesPerSecond: (record) => record.tokenEstimateSnapshot.framesPerSecond,
  draftMode: (record) => record.tokenEstimateSnapshot.draftMode,
  draftFactor,
  minimumTokenFloor: (record) => record.tokenEstimateSnapshot.minimumTokenFloor,
} satisfies Record<VideoUsageCsvHeader, VideoUsageCsvProjector>

const MIXED_USAGE_CSV_PROJECTORS = {
  id: (record) => record.id,
  taskId: (record) => record.taskId,
  mediaKind: (record) => record.mediaKind,
  operation: (record) => record.operation,
  providerProfileId: (record) => record.providerProfileId,
  providerNameSnapshot: (record) => record.providerNameSnapshot,
  modelConfigId: (record) => record.modelConfigId,
  upstreamModelSnapshot: (record) => record.upstreamModelSnapshot,
  status: (record) => record.status,
  createdAt: (record) => record.createdAt,
  completedAt: (record) => record.completedAt,
} satisfies Record<MixedUsageCsvHeader, MixedUsageCsvProjector>

const formatCell = (value: CsvCell): string => {
  let text = value === undefined ? '' : String(value)
  if (/^\s*[=+@-]/u.test(text)) text = `'${text}`
  const escaped = text.replaceAll('"', '""')
  return /[,"\r\n]/u.test(escaped) ? `"${escaped}"` : escaped
}

const imageRows = (records: readonly UsageRecord[]): string[] =>
  records
    .filter((record): record is ImageUsageRecord => record.mediaKind === 'image')
    .map((record) =>
      IMAGE_USAGE_CSV_HEADERS.map((header) => formatCell(IMAGE_USAGE_CSV_PROJECTORS[header](record))).join(','),
    )

const videoRows = (records: readonly UsageRecord[]): string[] =>
  records
    .filter((record): record is VideoUsageRecord => record.mediaKind === 'video')
    .map((record) =>
      VIDEO_USAGE_CSV_HEADERS.map((header) => formatCell(VIDEO_USAGE_CSV_PROJECTORS[header](record))).join(','),
    )

const mixedRows = (records: readonly UsageRecord[]): string[] =>
  records.map((record) =>
    MIXED_USAGE_CSV_HEADERS.map((header) => formatCell(MIXED_USAGE_CSV_PROJECTORS[header](record))).join(','),
  )

export const formatUsageCsv = (kind: UsageCsvKind, records: readonly UsageRecord[]): string => {
  if (kind === 'image') {
    return [IMAGE_USAGE_CSV_HEADERS.join(','), ...imageRows(records)].join('\r\n')
  }
  if (kind === 'video') {
    return [VIDEO_USAGE_CSV_HEADERS.join(','), ...videoRows(records)].join('\r\n')
  }
  return [MIXED_USAGE_CSV_HEADERS.join(','), ...mixedRows(records)].join('\r\n')
}
