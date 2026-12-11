import type { WorkflowImageInvocationInput } from './shared/types/workflowImageInvocationInput'
import { hasExactKeys, isRecord, isSafeImageStableValue, isSafeIntegerAtLeast } from './workflowSanitizerPrimitives'

const MAX_IMAGE_INVOCATION_INPUTS = 2

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (!isRecord(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const isDenseInvocationInputArray = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) &&
  value.length <= MAX_IMAGE_INVOCATION_INPUTS &&
  Object.keys(value).length === value.length &&
  Reflect.ownKeys(value).every((key) => key === 'length' || /^(?:0|[1-9]\d*)$/u.test(String(key)))

const isContentHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

const hasSafeImageInvocationBase = (value: Record<string, unknown>): boolean =>
  (value.role === 'image' || value.role === 'mask') &&
  isSafeIntegerAtLeast(value.order, 0) &&
  isSafeImageStableValue(value.contentIdentity, 8_192)

const sanitizeImageInvocationInput = (value: unknown): WorkflowImageInvocationInput | undefined => {
  if (!isPlainRecord(value) || !hasSafeImageInvocationBase(value)) return undefined

  const base = {
    role: value.role as WorkflowImageInvocationInput['role'],
    order: value.order as number,
    contentIdentity: value.contentIdentity as string,
  }
  if (
    value.kind === 'asset' &&
    hasExactKeys(value, ['kind', 'role', 'order', 'contentIdentity', 'assetId']) &&
    isSafeImageStableValue(value.assetId, 256)
  ) {
    return Object.freeze({ ...base, kind: 'asset', assetId: value.assetId })
  }
  if (
    value.kind === 'generation_artifact' &&
    hasExactKeys(value, ['kind', 'role', 'order', 'contentIdentity', 'artifactId', 'runId', 'contentHash']) &&
    isSafeImageStableValue(value.artifactId, 256) &&
    isSafeImageStableValue(value.runId, 256) &&
    isContentHash(value.contentHash)
  ) {
    return Object.freeze({
      ...base,
      kind: 'generation_artifact',
      artifactId: value.artifactId,
      runId: value.runId,
      contentHash: value.contentHash,
    })
  }
  if (
    value.kind === 'legacy_artifact' &&
    hasExactKeys(value, ['kind', 'role', 'order', 'contentIdentity', 'legacyArtifactId', 'contentHash']) &&
    isSafeImageStableValue(value.legacyArtifactId, 256) &&
    isContentHash(value.contentHash)
  ) {
    return Object.freeze({
      ...base,
      kind: 'legacy_artifact',
      legacyArtifactId: value.legacyArtifactId,
      contentHash: value.contentHash,
    })
  }
  if (
    value.kind === 'managed_input' &&
    hasExactKeys(value, [
      'kind',
      'role',
      'order',
      'inputId',
      'contentHash',
      'contentIdentity',
      'mimeType',
      'width',
      'height',
      'sizeBytes',
    ]) &&
    isContentHash(value.inputId) &&
    value.contentHash === value.inputId &&
    value.contentIdentity === `sha256:${value.inputId}` &&
    (value.mimeType === 'image/png' || value.mimeType === 'image/jpeg' || value.mimeType === 'image/webp') &&
    isSafeIntegerAtLeast(value.width, 1) &&
    isSafeIntegerAtLeast(value.height, 1) &&
    isSafeIntegerAtLeast(value.sizeBytes, 1)
  ) {
    return Object.freeze({
      ...base,
      kind: 'managed_input',
      inputId: value.inputId,
      contentHash: value.inputId,
      mimeType: value.mimeType,
      width: value.width,
      height: value.height,
      sizeBytes: value.sizeBytes,
    })
  }
  return undefined
}

export const sanitizeWorkflowImageInvocationInputs = (
  value: unknown,
): readonly WorkflowImageInvocationInput[] | undefined => {
  if (!isDenseInvocationInputArray(value)) return undefined
  const inputs: WorkflowImageInvocationInput[] = []
  for (const [index, candidate] of value.entries()) {
    const input = sanitizeImageInvocationInput(candidate)
    if (
      !input ||
      input.order !== index ||
      (index === 0 && input.role !== 'image') ||
      (index === 1 && input.role !== 'mask')
    ) {
      return undefined
    }
    inputs.push(input)
  }
  return Object.freeze(inputs)
}
