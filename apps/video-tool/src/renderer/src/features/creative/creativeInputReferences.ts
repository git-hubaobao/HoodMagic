import type { CreativeInputReference } from '../../../../shared/creative/contracts'

/** Retain the safe Main DTO exactly. Do not infer a version, grant access, or
 * turn an unavailable object into a usable reference in the renderer. */
export function creativeInputReferences(input: unknown): readonly CreativeInputReference[] {
  if (!Array.isArray(input)) throw new Error('Invalid reference list.')
  return input.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !['library_entry', 'object', 'extension'].includes(value.kind) || typeof value.id !== 'string' || !value.id.trim()) throw new Error('Invalid reference identity.')
    const result: Record<string, unknown> = { kind: value.kind, id: value.id }
    for (const key of ['label', 'objectKind', 'version', 'contentHash', 'placementId', 'contentKind', 'reasonZh', 'reasonEn', 'focusId'] as const) {
      if (value[key] !== undefined) { if (typeof value[key] !== 'string') throw new Error('Invalid reference metadata.'); result[key] = value[key] }
    }
    for (const key of ['revision', 'placementRevision', 'focusRevision'] as const) {
      if (value[key] !== undefined) { if (!Number.isSafeInteger(value[key]) || value[key] < (key === 'revision' && value.kind === 'object' && value.objectKind?.trim() ? 0 : 1)) throw new Error('Invalid reference revision.'); result[key] = value[key] }
    }
    if (value.inputSupport !== undefined) {
      if (!['text', 'tool_reference', 'unsupported'].includes(value.inputSupport)) throw new Error('Invalid reference capability.')
      result.inputSupport = value.inputSupport
    }
    return result as CreativeInputReference
  })
}
