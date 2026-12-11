import type { CreateImageTaskRequest, StagedImageReferenceHandle } from '@hoodmagic/image-core'
import { sanitizeImageAdvancedOptions, sanitizeImageParameterSelection } from '@hoodmagic/image-core'

import type { StageImageReferencesRequest } from '../../shared/video'
import { ImageIpcValidationError } from './registerImageIpcContracts'

export const MAX_JSON_BYTES = 256 * 1024
export const MAX_STAGE_ENTRY_BYTES = 50 * 1024 * 1024
export const MAX_STAGE_TOTAL_BYTES = 100 * 1024 * 1024
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export const FORMATS = ['png', 'jpeg', 'webp'] as const

const createTaskKeys = [
  'advancedOptions',
  'parameterSelection',
  'providerProfileId',
  'modelConfigId',
  'prompt',
  'size',
  'quality',
  'outputFormat',
  'count',
  'origin',
  'referenceImages',
  'mask',
  'editMode',
  'editSizeOverride',
] as const

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const fail = (message: string): never => {
  throw new ImageIpcValidationError(message)
}

export const assertArgumentCount = (args: readonly unknown[], count: number): void => {
  if (args.length !== count) fail(`expected exactly ${count} argument${count === 1 ? '' : 's'}.`)
}

export const assertJsonSize = (value: unknown): void => {
  let serialized: string | undefined
  try {
    serialized = JSON.stringify(value)
  } catch {
    fail('request must be JSON serializable.')
  }
  if (serialized === undefined || new TextEncoder().encode(serialized).byteLength > MAX_JSON_BYTES) {
    fail('request exceeds the 256 KiB limit.')
  }
}

export const assertObject = (value: unknown): Record<string, unknown> => {
  if (isRecord(value)) return value
  return fail('request must be an object.')
}

export const assertExactKeys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): void => {
  const keys = Object.keys(value)
  if (keys.some((key) => !allowed.includes(key))) fail('request contains an unknown field.')
  if (required.some((key) => !Object.hasOwn(value, key))) fail('request is missing a required field.')
}

export const parseObjectRequest = (
  args: readonly unknown[],
  allowed: readonly string[],
  required: readonly string[] = allowed,
): Record<string, unknown> => {
  assertArgumentCount(args, 1)
  assertJsonSize(args[0])
  const request = assertObject(args[0])
  assertExactKeys(request, allowed, required)
  return request
}

export const parseTrimmedString = (value: unknown, field: string, maxLength: number): string => {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.length > 0 && trimmed.length <= maxLength) return trimmed
  }
  return fail(`${field} must be between 1 and ${maxLength} characters.`)
}

export const parseIdentifier = (value: unknown, field: string): string => parseTrimmedString(value, field, 200)

export const parseDisplayName = (value: unknown, field: string): string => parseTrimmedString(value, field, 120)

export const parseBoolean = (value: unknown, field: string): boolean => {
  if (typeof value === 'boolean') return value
  return fail(`${field} must be a boolean.`)
}

export const parseSafeInteger = (value: unknown, field: string, minimum: number, maximum: number): number => {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    fail(`${field} must be a safe integer between ${minimum} and ${maximum}.`)
  }
  return value as number
}

export const parseEnum = <T extends string>(value: unknown, field: string, allowed: readonly T[]): T => {
  if (typeof value !== 'string' || !allowed.includes(value as T)) fail(`${field} is invalid.`)
  return value as T
}

export const parsePrompt = (value: unknown): string => {
  if (typeof value === 'string' && value.trim().length > 0 && value.length <= 32_768) return value
  return fail('prompt must be between 1 and 32768 characters.')
}

export const parseArrayBuffer = (value: unknown): ArrayBuffer => {
  if (value instanceof ArrayBuffer) return value
  return fail('bytes must be an ArrayBuffer.')
}

export const parseOrigin = (value: unknown): CreateImageTaskRequest['origin'] => {
  const origin = assertObject(value)
  if (origin.kind === 'chat') {
    assertExactKeys(origin, ['kind', 'workspaceItemId'])
    return { kind: 'chat', workspaceItemId: parseIdentifier(origin.workspaceItemId, 'workspaceItemId') }
  }
  if (origin.kind === 'workflow') {
    assertExactKeys(origin, ['kind', 'workflowId', 'nodeId', 'runId'])
    return {
      kind: 'workflow',
      workflowId: parseIdentifier(origin.workflowId, 'workflowId'),
      nodeId: parseIdentifier(origin.nodeId, 'nodeId'),
      runId: parseIdentifier(origin.runId, 'runId'),
    }
  }
  return fail('origin kind is invalid.')
}

export const parseStagedHandle = (value: unknown, field: string): StagedImageReferenceHandle => {
  const handle = assertObject(value)
  assertExactKeys(handle, ['source', 'referenceId'])
  if (handle.source !== 'staged_file') fail(`${field}.source is invalid.`)
  return { source: 'staged_file', referenceId: parseIdentifier(handle.referenceId, `${field}.referenceId`) }
}

export const parseCreateTask = (args: readonly unknown[]): CreateImageTaskRequest => {
  const request = parseObjectRequest(args, createTaskKeys, [
    'providerProfileId',
    'modelConfigId',
    'prompt',
    'size',
    'quality',
    'outputFormat',
    'count',
    'origin',
  ])
  const references = Object.hasOwn(request, 'referenceImages')
    ? (() => {
        const values = request.referenceImages
        if (!Array.isArray(values)) return fail('referenceImages must be an array.')
        if (values.length > 16) return fail('referenceImages must contain at most 16 handles.')
        return values.map((reference: unknown, index: number) =>
          parseStagedHandle(reference, `referenceImages[${index}]`),
        )
      })()
    : undefined
  const mask = Object.hasOwn(request, 'mask') ? parseStagedHandle(request.mask, 'mask') : undefined
  const referenceIds = [
    ...(references ?? []).map((reference) => reference.referenceId),
    ...(mask ? [mask.referenceId] : []),
  ]
  if (new Set(referenceIds).size !== referenceIds.length) fail('image references must not contain duplicate IDs.')
  let advancedOptions: CreateImageTaskRequest['advancedOptions']
  try { if (request.advancedOptions !== undefined) advancedOptions = sanitizeImageAdvancedOptions(request.advancedOptions) } catch { return fail('Image advanced options are invalid.') }
  return {
    ...(advancedOptions ? { advancedOptions } : {}),
    providerProfileId: parseIdentifier(request.providerProfileId, 'providerProfileId'),
    ...(Object.hasOwn(request, 'parameterSelection')
      ? {
          parameterSelection:
            sanitizeImageParameterSelection(request.parameterSelection) ??
            fail('Image parameter selection is invalid.'),
        }
      : {}),
    modelConfigId: parseIdentifier(request.modelConfigId, 'modelConfigId'),
    prompt: parsePrompt(request.prompt),
    size: parseTrimmedString(request.size, 'size', 64),
    quality: parseEnum(request.quality, 'quality', QUALITIES),
    outputFormat: parseEnum(request.outputFormat, 'outputFormat', FORMATS),
    count: parseSafeInteger(request.count, 'count', 1, 16),
    origin: parseOrigin(request.origin),
    ...(references !== undefined ? { referenceImages: references } : {}),
    ...(mask ? { mask } : {}),
    ...(Object.hasOwn(request, 'editMode')
      ? { editMode: parseEnum(request.editMode, 'editMode', ['reference', 'masked_edit']) }
      : {}),
    ...(Object.hasOwn(request, 'editSizeOverride')
      ? { editSizeOverride: parseTrimmedString(request.editSizeOverride, 'editSizeOverride', 64) }
      : {}),
  }
}

export const parseStageRequest = (args: readonly unknown[]): StageImageReferencesRequest => {
  assertArgumentCount(args, 1)
  const request = assertObject(args[0])
  assertExactKeys(request, ['entries'])
  const rawEntries = request.entries
  if (!Array.isArray(rawEntries)) return fail('entries must be an array.')
  if (rawEntries.length < 1 || rawEntries.length > 16) return fail('entries must contain between 1 and 16 images.')
  let totalBytes = 0
  const entries = rawEntries.map((value: unknown) => {
    const entry = assertObject(value)
    assertExactKeys(entry, ['name', 'declaredMimeType', 'bytes'])
    const name = parseTrimmedString(entry.name, 'name', 255)
    const declaredMimeType = parseEnum(entry.declaredMimeType, 'declaredMimeType', IMAGE_MIME_TYPES)
    const bytes = parseArrayBuffer(entry.bytes)
    if (bytes.byteLength > MAX_STAGE_ENTRY_BYTES) fail('staged image exceeds the 50 MiB limit.')
    totalBytes += bytes.byteLength
    return { name, declaredMimeType, bytes: bytes.slice(0) }
  })
  if (totalBytes > MAX_STAGE_TOTAL_BYTES) fail('staging batch exceeds the 100 MiB limit.')
  return { entries }
}
