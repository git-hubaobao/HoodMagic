import {
  GENERATION_RUN_EVENT_TYPES,
  type GenerationRunEventType,
  immutableJsonSnapshot,
  type JsonObject,
} from '@hoodmagic/generation-core'

export const WORKFLOW_RUNTIME_LIMITS = Object.freeze({
  identifierCharacters: 256,
  eventBytes: 64 * 1024,
  pageEvents: 500,
  pageBytes: 512 * 1024,
  batchEvents: 200,
  batchBytesMinimum: 1_024,
  batchBytesMaximum: 256 * 1024,
  snapshotBytes: 4 * 1024 * 1024,
})

export class WorkflowRuntimeIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid workflow runtime IPC payload: ${message}`)
    this.name = 'WorkflowRuntimeIpcValidationError'
  }
}

export type WorkflowRuntimeRecord = Record<string, unknown>

const eventTypes = new Set<GenerationRunEventType>(GENERATION_RUN_EVENT_TYPES)

export const exactRecord = (value: unknown, keys: readonly string[], label: string): WorkflowRuntimeRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a plain object.`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a plain object.`)
  }
  const record = value as WorkflowRuntimeRecord
  const allowed = new Set(keys)
  const unknown = Object.keys(record).find((key) => !allowed.has(key))
  if (unknown) throw new WorkflowRuntimeIpcValidationError(`${label} contains unknown field "${unknown}".`)
  const missing = keys.find((key) => !Object.hasOwn(record, key))
  if (missing) throw new WorkflowRuntimeIpcValidationError(`${label} is missing field "${missing}".`)
  return record
}

export const identifier = (value: unknown, label: string): string => {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > WORKFLOW_RUNTIME_LIMITS.identifierCharacters ||
    value.trim() !== value
  ) {
    throw new WorkflowRuntimeIpcValidationError(`${label} is invalid.`)
  }
  return value
}

export const nonNegativeSequence = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a non-negative safe integer.`)
  }
  return value as number
}

export const positiveSequence = (value: unknown, label: string): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a positive safe integer.`)
  }
  return value as number
}

export const boundedPositiveInteger = (value: unknown, label: string, maximum: number): number => {
  const parsed = positiveSequence(value, label)
  if (parsed > maximum) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must not exceed ${maximum}.`)
  }
  return parsed
}

export const strictBoolean = (value: unknown, label: string): boolean => {
  if (typeof value !== 'boolean') throw new WorkflowRuntimeIpcValidationError(`${label} must be a boolean.`)
  return value
}

export const isoTimestamp = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || value.length > 64) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be an ISO timestamp.`)
  }
  const time = Date.parse(value)
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a canonical ISO timestamp.`)
  }
  return value
}

const encodedBytes = (value: unknown, label: string): number => {
  try {
    const json = JSON.stringify(value)
    if (json === undefined) throw new Error('not JSON serializable')
    return new TextEncoder().encode(json).byteLength
  } catch {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be JSON serializable.`)
  }
}

export const assertMaximumBytes = (value: unknown, maximum: number, label: string): void => {
  if (encodedBytes(value, label) > maximum) {
    throw new WorkflowRuntimeIpcValidationError(`${label} exceeds ${maximum} bytes.`)
  }
}

export const safeJsonObject = (value: unknown, label: string): JsonObject => {
  try {
    return immutableJsonSnapshot(value)
  } catch {
    throw new WorkflowRuntimeIpcValidationError(`${label} must be a safe JSON object.`)
  }
}

const safeJsonObjectArray = (value: unknown, label: string): readonly JsonObject[] => {
  if (!Array.isArray(value)) throw new WorkflowRuntimeIpcValidationError(`${label} must be an array.`)
  return Object.freeze(value.map((item, index) => safeJsonObject(item, `${label}[${index}]`)))
}

export const ownedProjectionArray = (
  value: unknown,
  label: string,
  workflowId: string,
  requiredIdentifiers: readonly string[],
): readonly JsonObject[] =>
  Object.freeze(
    safeJsonObjectArray(value, label).map((item, index) => {
      for (const field of requiredIdentifiers) identifier(item[field], `${label}[${index}].${field}`)
      if (identifier(item.workflowId, `${label}[${index}].workflowId`) !== workflowId) {
        throw new WorkflowRuntimeIpcValidationError(`${label}[${index}] belongs to another workflow.`)
      }
      return item
    }),
  )

export const eventType = (value: unknown): GenerationRunEventType => {
  if (typeof value !== 'string' || !eventTypes.has(value as GenerationRunEventType)) {
    throw new WorkflowRuntimeIpcValidationError('event.type is invalid.')
  }
  return value as GenerationRunEventType
}
