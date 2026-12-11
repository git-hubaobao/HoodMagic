import type { WorkflowAudioParameterPrimitive, WorkflowAudioParameterState } from './shared/types/workflow'
import { hasExactKeys, isNonBlankString, isRecord } from './workflowSanitizerPrimitives'

const audioParameterKeyPattern = /^[a-z][A-Za-z0-9_]{0,63}$/u
const maxAudioParameterValues = 16
const maxAudioParameterStringLength = 256
const maxAudioParameterStateBytes = 4_096

const unsafeAudioParameterKey = (value: string): boolean =>
  /(?:api[_-]?key|credential|authorization|password|secret|token)/iu.test(value)

const unsafeAudioParameterString = (value: string): boolean => {
  const normalized = value.trim()
  const rawBase64 = normalized.length >= 64 && normalized.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/u.test(normalized)
  return (
    /^(?:https?|file|asset|data):/iu.test(normalized) ||
    /^[a-z][a-z0-9+.-]*:\/\//iu.test(normalized) ||
    normalized.startsWith('/') ||
    normalized.startsWith('\\') ||
    /^[a-z]:[\\/]/iu.test(normalized) ||
    normalized.includes('/') ||
    normalized.includes('\\') ||
    /(?:api[_-]?key|credential|authorization|password|secret|token)\s*[:=]/iu.test(normalized) ||
    /^(?:bearer|basic)\s+/iu.test(normalized) ||
    rawBase64
  )
}

const isSafeAudioParameterValue = (value: unknown): value is WorkflowAudioParameterPrimitive =>
  (typeof value === 'string' &&
    value.length <= maxAudioParameterStringLength &&
    !unsafeAudioParameterString(value)) ||
  (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000) ||
  typeof value === 'boolean'

export const sanitizeWorkflowAudioParameterState = (value: unknown): WorkflowAudioParameterState | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, ['schemaId', 'values']) || !isNonBlankString(value.schemaId, 64)) {
    return undefined
  }
  if (!audioParameterKeyPattern.test(value.schemaId) || !isRecord(value.values)) return undefined
  const entries = Object.entries(value.values)
  if (
    entries.length > maxAudioParameterValues ||
    entries.some(
      ([key, parameterValue]) =>
        !audioParameterKeyPattern.test(key) ||
        unsafeAudioParameterKey(key) ||
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype' ||
        !isSafeAudioParameterValue(parameterValue),
    )
  ) {
    return undefined
  }
  const values = Object.fromEntries(entries) as Record<string, WorkflowAudioParameterPrimitive>
  const state: WorkflowAudioParameterState = { schemaId: value.schemaId, values }
  return JSON.stringify(state).length <= maxAudioParameterStateBytes ? state : undefined
}
