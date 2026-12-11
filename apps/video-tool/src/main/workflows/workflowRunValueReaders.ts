import { WorkflowRunValidationError } from './workflowRunValidationError'

export const asRecord = (value: unknown, label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowRunValidationError(`${label} must be a plain object.`)
  }
  return value as Record<string, unknown>
}

export const assertExactKeys = (record: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void => {
  const unknown = Object.keys(record).filter((key) => !allowed.has(key))
  if (unknown.length > 0) {
    throw new WorkflowRunValidationError(
      `${label} has undeclared field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`,
    )
  }
}

export const stringValue = (record: Record<string, unknown>, key: string, label: string): string => {
  const value = record[key]
  if (typeof value !== 'string' || !value.trim()) {
    throw new WorkflowRunValidationError(`${label}.${key} must be a non-empty string.`)
  }
  return value
}

export const optionalString = (record: Record<string, unknown>, key: string, label: string): string | undefined => {
  if (record[key] === undefined) {
    return undefined
  }
  return stringValue(record, key, label)
}

export const booleanValue = (record: Record<string, unknown>, key: string, label: string): boolean => {
  if (typeof record[key] !== 'boolean') {
    throw new WorkflowRunValidationError(`${label}.${key} must be boolean.`)
  }
  return record[key]
}

export const numberValue = (record: Record<string, unknown>, key: string, label: string): number => {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new WorkflowRunValidationError(`${label}.${key} must be a finite number.`)
  }
  return value
}

export const boundedStringValue = (
  record: Record<string, unknown>,
  key: string,
  label: string,
  maxLength: number,
): string => {
  const value = stringValue(record, key, label)
  if (value.length > maxLength) {
    throw new WorkflowRunValidationError(`${label}.${key} exceeds ${maxLength} characters.`)
  }
  return value
}
