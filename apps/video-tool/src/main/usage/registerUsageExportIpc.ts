import {
  filterUsageRecords,
  sanitizeUsageRecord,
  type UsageFilters,
  type UsageOperation,
  type UsageRecord,
  type UsageStatus,
} from '@hoodmagic/storage'

import { USAGE_IPC_CHANNELS, type ExportUsageCsvRequest, type ExportUsageCsvResult } from '../../shared/video'
import type { UsageCsvKind } from '../../shared/usageCsv'

export type UsageIpcHandler = (_event: unknown, ...args: unknown[]) => unknown

export type UsageIpcRegistrar = {
  handle(channel: string, handler: UsageIpcHandler): void
}

export type UsageIpcDependencies = {
  dataStore: {
    readStrict(): Promise<{ usageRecords: readonly unknown[] }>
  }
  formatCsv(kind: UsageCsvKind, records: readonly UsageRecord[]): string
  showSaveDialog(options: {
    defaultPath: string
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePath?: string }>
  confirmOverwrite(filePath: string): Promise<boolean>
  publishTextIfAbsent(filePath: string, contents: string): Promise<'published' | 'exists'>
  writeText(filePath: string, contents: string): Promise<void>
  now(): Date
}

export class UsageIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid usage IPC request: ${message}`)
    this.name = 'UsageIpcValidationError'
  }
}

export type UsageExportBoundaryErrorCode = 'LIST_FAILED' | 'EXPORT_FAILED'

export class UsageExportBoundaryError extends Error {
  readonly code: UsageExportBoundaryErrorCode

  constructor(code: UsageExportBoundaryErrorCode) {
    super(code === 'LIST_FAILED' ? 'Unable to list usage records.' : 'Unable to export usage CSV.')
    this.name = 'UsageExportBoundaryError'
    this.code = code
  }
}

type RequestRecord = Record<string, unknown>

const MAX_REQUEST_BYTES = 64 * 1024
const filterKeys = [
  'mediaKind',
  'operation',
  'providerProfileId',
  'modelConfigId',
  'status',
  'tokenAccuracy',
  'createdAtFrom',
  'createdAtTo',
] as const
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
const statuses = new Set<UsageStatus>(['queued', 'running', 'succeeded', 'failed', 'cancelled'])

const exactRecord = (value: unknown, required: readonly string[], optional: readonly string[] = []): RequestRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new UsageIpcValidationError('request must be a plain object.')
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new UsageIpcValidationError('request must be a plain object.')
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new UsageIpcValidationError('symbol fields are not supported.')
  }
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some((descriptor) => descriptor.get || descriptor.set)) {
    throw new UsageIpcValidationError('accessor fields are not supported.')
  }
  const allowed = new Set([...required, ...optional])
  const unexpected = Object.getOwnPropertyNames(value).find((key) => !allowed.has(key))
  if (unexpected) throw new UsageIpcValidationError(`unexpected field "${unexpected}".`)
  const missing = required.find((key) => !Object.hasOwn(value, key))
  if (missing) throw new UsageIpcValidationError(`missing field "${missing}".`)
  const explicitUndefined = optional.find((key) => Object.hasOwn(value, key) && descriptors[key]?.value === undefined)
  if (explicitUndefined) {
    throw new UsageIpcValidationError(`field "${explicitUndefined}" must not be undefined.`)
  }
  return value as RequestRecord
}

const assertRequestSize = (value: unknown): void => {
  let serialized: string | undefined
  try {
    serialized = JSON.stringify(value)
  } catch {
    throw new UsageIpcValidationError('request must be serializable.')
  }
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > MAX_REQUEST_BYTES) {
    throw new UsageIpcValidationError('request is too large.')
  }
}

const identifier = (value: unknown, field: string): string => {
  if (typeof value !== 'string') {
    throw new UsageIpcValidationError(`field "${field}" must be text.`)
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 200) {
    throw new UsageIpcValidationError(`field "${field}" is invalid.`)
  }
  return trimmed
}

const canonicalIso = (value: unknown, field: string): string => {
  if (typeof value !== 'string') {
    throw new UsageIpcValidationError(`field "${field}" must be a canonical ISO timestamp.`)
  }
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new UsageIpcValidationError(`field "${field}" must be a canonical ISO timestamp.`)
  }
  return value
}

const parseFilters = (value: unknown): UsageFilters => {
  const input = exactRecord(value, [], filterKeys)
  assertRequestSize(value)
  const filters: UsageFilters = {}

  if (Object.hasOwn(input, 'mediaKind')) {
    if (input.mediaKind !== 'image' && input.mediaKind !== 'video') {
      throw new UsageIpcValidationError('field "mediaKind" is invalid.')
    }
    filters.mediaKind = input.mediaKind
  }
  if (Object.hasOwn(input, 'operation')) {
    if (!operations.has(input.operation as UsageOperation)) {
      throw new UsageIpcValidationError('field "operation" is invalid.')
    }
    filters.operation = input.operation as UsageOperation
  }
  if (Object.hasOwn(input, 'providerProfileId')) {
    filters.providerProfileId = identifier(input.providerProfileId, 'providerProfileId')
  }
  if (Object.hasOwn(input, 'modelConfigId')) {
    filters.modelConfigId = identifier(input.modelConfigId, 'modelConfigId')
  }
  if (Object.hasOwn(input, 'status')) {
    if (!statuses.has(input.status as UsageStatus)) {
      throw new UsageIpcValidationError('field "status" is invalid.')
    }
    filters.status = input.status as UsageStatus
  }
  if (Object.hasOwn(input, 'tokenAccuracy')) {
    if (!['exact', 'estimated', 'unavailable'].includes(input.tokenAccuracy as string)) {
      throw new UsageIpcValidationError('field "tokenAccuracy" is invalid.')
    }
    filters.tokenAccuracy = input.tokenAccuracy as NonNullable<UsageFilters['tokenAccuracy']>
  }
  if (Object.hasOwn(input, 'createdAtFrom')) {
    filters.createdAtFrom = canonicalIso(input.createdAtFrom, 'createdAtFrom')
  }
  if (Object.hasOwn(input, 'createdAtTo')) {
    filters.createdAtTo = canonicalIso(input.createdAtTo, 'createdAtTo')
  }
  if (filters.createdAtFrom && filters.createdAtTo && filters.createdAtFrom > filters.createdAtTo) {
    throw new UsageIpcValidationError('created-at range is inverted.')
  }
  return filters
}

const parseExportRequest = (value: unknown): ExportUsageCsvRequest => {
  const input = exactRecord(value, ['kind'], ['filters'])
  assertRequestSize(value)
  if (input.kind !== 'image' && input.kind !== 'video' && input.kind !== 'mixed') {
    throw new UsageIpcValidationError('field "kind" is invalid.')
  }
  return {
    kind: input.kind,
    ...(Object.hasOwn(input, 'filters') ? { filters: parseFilters(input.filters) } : {}),
  }
}

const sanitizedUsageRecords = (values: readonly unknown[]): UsageRecord[] =>
  values.map((value) => sanitizeUsageRecord(value)).filter((value): value is UsageRecord => value !== undefined)

const filterForCsvKind = (kind: UsageCsvKind, records: readonly UsageRecord[]): UsageRecord[] =>
  kind === 'mixed' ? [...records] : records.filter((record) => record.mediaKind === kind)

export const registerUsageExportIpc = (registrar: UsageIpcRegistrar, dependencies: UsageIpcDependencies): void => {
  registrar.handle(USAGE_IPC_CHANNELS.listRecords, async (_event, ...args) => {
    if (args.length > 1) {
      throw new UsageIpcValidationError('expected 0 or 1 argument(s).')
    }
    const filters = args.length === 1 ? parseFilters(args[0]) : undefined
    try {
      const data = await dependencies.dataStore.readStrict()
      const filtered = filterUsageRecords(sanitizedUsageRecords(data.usageRecords), filters)
      return structuredClone(filtered)
    } catch {
      throw new UsageExportBoundaryError('LIST_FAILED')
    }
  })

  registrar.handle(USAGE_IPC_CHANNELS.exportCsv, async (_event, ...args): Promise<ExportUsageCsvResult> => {
    if (args.length !== 1) {
      throw new UsageIpcValidationError('expected 1 argument(s).')
    }
    const request = parseExportRequest(args[0])

    try {
      const data = await dependencies.dataStore.readStrict()
      const sanitized = sanitizedUsageRecords(data.usageRecords)
      const filtered = filterUsageRecords(sanitized, request.filters)
      const records = filterForCsvKind(request.kind, filtered)
      const csv = dependencies.formatCsv(request.kind, records)
      const date = dependencies.now().toISOString().slice(0, 10)
      const selection = await dependencies.showSaveDialog({
        defaultPath: `hoodmagic-usage-${request.kind}-${date}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      })
      if (selection.canceled || !selection.filePath) return { cancelled: true }

      const publication = await dependencies.publishTextIfAbsent(selection.filePath, csv)
      if (publication === 'published') {
        return { cancelled: false, filePath: selection.filePath }
      }

      if (!(await dependencies.confirmOverwrite(selection.filePath))) {
        return { cancelled: true }
      }
      await dependencies.writeText(selection.filePath, csv)
      return { cancelled: false, filePath: selection.filePath }
    } catch {
      throw new UsageExportBoundaryError('EXPORT_FAILED')
    }
  })
}
