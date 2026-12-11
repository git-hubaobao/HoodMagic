import type { WorkflowImageOutputSize, WorkflowImageRunError, WorkflowImageRunWarning } from './shared/types/workflow'

const workflowImageDiagnosticMessages = {
  submission_outcome_unknown: 'The app restarted before image task submission could be confirmed.',
  image_task_create_failed: 'Image workflow task preparation failed.',
  image_reference_limit_exceeded: 'The current image model accepts fewer reference images.',
  image_task_origin_invalid: 'Image workflow task ownership validation failed.',
  image_reference_preparation_failed: 'Image workflow reference preparation failed.',
  image_task_failed: 'Image workflow task failed.',
  image_output_size_mismatch: 'Image output dimensions do not match the requested output size.',
  image_task_output_invalid: 'Image task outputs failed ownership validation.',
  image_task_prepare_failed: 'Image task preparation failed.',
  image_task_configuration_changed: 'Image task configuration changed before execution.',
  image_provider_request_failed: 'Image provider request failed; upstream acceptance and charging may be unknown.',
  image_no_successful_outputs: 'The image provider returned no output that could be persisted.',
  interrupted_ambiguous: 'Image generation was interrupted; upstream acceptance and charging are unknown.',
  image_partial_output_failed: 'One or more requested image outputs could not be completed.',
} as const

type WorkflowImageFixedDiagnosticKind = keyof typeof workflowImageDiagnosticMessages
type WorkflowImageOrdinalDiagnosticKind = 'image_output_persist_failed' | 'image_output_missing'

const errorAllowedKinds = new Set<WorkflowImageFixedDiagnosticKind>([
  'submission_outcome_unknown',
  'image_task_create_failed',
  'image_reference_limit_exceeded',
  'image_task_origin_invalid',
  'image_reference_preparation_failed',
  'image_task_failed',
  'image_output_size_mismatch',
  'image_task_output_invalid',
  'image_task_prepare_failed',
  'image_task_configuration_changed',
  'image_provider_request_failed',
  'image_no_successful_outputs',
  'interrupted_ambiguous',
])

const warningAllowedKinds = new Set<WorkflowImageFixedDiagnosticKind>(['image_partial_output_failed'])

export type WorkflowImageDiagnosticKind = WorkflowImageFixedDiagnosticKind | WorkflowImageOrdinalDiagnosticKind

export type WorkflowImageDiagnosticSpec =
  | Readonly<{ kind: WorkflowImageFixedDiagnosticKind }>
  | Readonly<{
      kind: WorkflowImageOrdinalDiagnosticKind
      outputOrdinal: number
    }>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOwn = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key)

const hasExactEnumerableKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const keys = Object.keys(value)
  const allowed = new Set([...required, ...optional])
  return required.every((key) => keys.includes(key)) && keys.every((key) => allowed.has(key))
}

const isFixedKind = (value: unknown): value is WorkflowImageFixedDiagnosticKind =>
  typeof value === 'string' && hasOwn(workflowImageDiagnosticMessages, value)

const isOrdinalKind = (value: unknown): value is WorkflowImageOrdinalDiagnosticKind =>
  value === 'image_output_persist_failed' || value === 'image_output_missing'

const isOutputOrdinal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 16

/** Bounds the decoded V1 image-output contract while keeping stored UI facts finite. */
export const WORKFLOW_IMAGE_MAX_OUTPUT_DIMENSION = 16_777_216

const workflowImageOutputSizeKeys = ['expectedWidth', 'expectedHeight', 'actualWidth', 'actualHeight'] as const

const isBoundedOutputDimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= WORKFLOW_IMAGE_MAX_OUTPUT_DIMENSION

const projectWorkflowImageOutputSize = (value: unknown): WorkflowImageOutputSize | undefined => {
  if (
    !isRecord(value) ||
    !hasExactEnumerableKeys(value, workflowImageOutputSizeKeys) ||
    !isBoundedOutputDimension(value.expectedWidth) ||
    !isBoundedOutputDimension(value.expectedHeight) ||
    !isBoundedOutputDimension(value.actualWidth) ||
    !isBoundedOutputDimension(value.actualHeight)
  ) {
    return undefined
  }
  return Object.freeze({
    expectedWidth: value.expectedWidth,
    expectedHeight: value.expectedHeight,
    actualWidth: value.actualWidth,
    actualHeight: value.actualHeight,
  })
}

export const createWorkflowImageDiagnosticCatalog = <const Messages extends Readonly<Record<string, string>>>(
  messages: Messages,
) => {
  const ownedMessages = Object.freeze({ ...messages })
  return (kind: Extract<keyof Messages, string>): WorkflowImageRunWarning => ({
    code: kind,
    message: ownedMessages[kind] as string,
  })
}

const createFixedWorkflowImageDiagnostic = createWorkflowImageDiagnosticCatalog(workflowImageDiagnosticMessages)

const warningFallback = (): WorkflowImageRunWarning => createFixedWorkflowImageDiagnostic('image_partial_output_failed')

const errorFallback = (): WorkflowImageRunError => createFixedWorkflowImageDiagnostic('image_task_failed')

const outputSizeMismatchDiagnostic = (
  outputSize: WorkflowImageOutputSize,
): WorkflowImageRunError & WorkflowImageRunWarning =>
  Object.freeze({
    code: 'image_output_size_mismatch',
    message: workflowImageDiagnosticMessages.image_output_size_mismatch,
    outputSize: Object.freeze({
      expectedWidth: outputSize.expectedWidth,
      expectedHeight: outputSize.expectedHeight,
      actualWidth: outputSize.actualWidth,
      actualHeight: outputSize.actualHeight,
    }),
  })

export const createWorkflowImageDiagnostic = (spec: WorkflowImageDiagnosticSpec): WorkflowImageRunWarning => {
  if (!isRecord(spec)) {
    return errorFallback()
  }
  if (isFixedKind(spec.kind)) {
    return createFixedWorkflowImageDiagnostic(spec.kind)
  }
  if (!isOrdinalKind(spec.kind)) {
    return errorFallback()
  }
  const outputOrdinal = 'outputOrdinal' in spec ? spec.outputOrdinal : undefined
  if (!isOutputOrdinal(outputOrdinal)) {
    return warningFallback()
  }
  return {
    code: spec.kind,
    message:
      spec.kind === 'image_output_persist_failed'
        ? `Image output ${outputOrdinal} could not be persisted.`
        : `Image output ${outputOrdinal} was not returned by the provider.`,
  }
}

const readDiagnosticSpec = (value: unknown): WorkflowImageDiagnosticSpec | undefined => {
  if (!isRecord(value) || typeof value.kind !== 'string') {
    return undefined
  }
  if (isFixedKind(value.kind) && hasExactEnumerableKeys(value, ['kind'])) {
    return { kind: value.kind }
  }
  if (
    isOrdinalKind(value.kind) &&
    hasExactEnumerableKeys(value, ['kind', 'outputOrdinal']) &&
    isOutputOrdinal(value.outputOrdinal)
  ) {
    return { kind: value.kind, outputOrdinal: value.outputOrdinal }
  }
  return undefined
}

export const projectWorkflowImageCreateDiagnostic = (value: unknown): WorkflowImageRunWarning => {
  const spec = readDiagnosticSpec(value)
  return spec ? createWorkflowImageDiagnostic(spec) : createFixedWorkflowImageDiagnostic('image_task_create_failed')
}

const taskErrorKinds = new Set<WorkflowImageFixedDiagnosticKind>([
  'image_task_configuration_changed',
  'image_task_prepare_failed',
  'image_provider_request_failed',
  'image_no_successful_outputs',
  'interrupted_ambiguous',
])

export function projectWorkflowImageTaskDiagnostic(value: unknown, context: 'task_error'): WorkflowImageRunError
export function projectWorkflowImageTaskDiagnostic(value: unknown, context: 'task_warning'): WorkflowImageRunWarning
export function projectWorkflowImageTaskDiagnostic(
  value: unknown,
  context: 'task_error' | 'task_warning',
): WorkflowImageRunError | WorkflowImageRunWarning {
  if (!isRecord(value) || typeof value.code !== 'string') {
    return context === 'task_error' ? errorFallback() : warningFallback()
  }
  if (value.code === 'image_output_size_mismatch') {
    const outputSize = projectWorkflowImageOutputSize(value.outputSize)
    return outputSize
      ? outputSizeMismatchDiagnostic(outputSize)
      : context === 'task_error'
        ? errorFallback()
        : warningFallback()
  }
  if (context === 'task_error' && isFixedKind(value.code) && taskErrorKinds.has(value.code)) {
    return createWorkflowImageDiagnostic({ kind: value.code })
  }
  if (context === 'task_warning' && isOrdinalKind(value.code) && isOutputOrdinal(value.outputOrdinal)) {
    return createWorkflowImageDiagnostic({
      kind: value.code,
      outputOrdinal: value.outputOrdinal,
    })
  }
  return context === 'task_error' ? errorFallback() : warningFallback()
}

const parseOutputOrdinal = (code: WorkflowImageOrdinalDiagnosticKind, message: string): number | undefined => {
  const pattern =
    code === 'image_output_persist_failed'
      ? /^Image output ([1-9]|1[0-6]) could not be persisted\.$/
      : /^Image output ([1-9]|1[0-6]) was not returned by the provider\.$/
  const match = pattern.exec(message)
  if (!match) return undefined
  const outputOrdinal = Number(match[1])
  return isOutputOrdinal(outputOrdinal) ? outputOrdinal : undefined
}

export function canonicalizeWorkflowImageDiagnostic(value: unknown, context: 'error'): WorkflowImageRunError | undefined
export function canonicalizeWorkflowImageDiagnostic(
  value: unknown,
  context: 'warning',
): WorkflowImageRunWarning | undefined
export function canonicalizeWorkflowImageDiagnostic(
  value: unknown,
  context: 'error' | 'warning',
): WorkflowImageRunError | WorkflowImageRunWarning | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  if (value.code === 'image_output_size_mismatch') {
    if (
      !hasOwn(value, 'code') ||
      !hasOwn(value, 'message') ||
      !hasOwn(value, 'outputSize') ||
      typeof value.message !== 'string' ||
      value.message.length > 8_192
    ) {
      return context === 'error' ? errorFallback() : warningFallback()
    }
    const outputSize = projectWorkflowImageOutputSize(value.outputSize)
    return outputSize
      ? outputSizeMismatchDiagnostic(outputSize)
      : context === 'error'
        ? errorFallback()
        : warningFallback()
  }
  if (
    !hasExactEnumerableKeys(value, ['message'], ['code']) ||
    typeof value.message !== 'string' ||
    (hasOwn(value, 'code') && typeof value.code !== 'string')
  ) {
    return undefined
  }
  if (value.message.length > 8_192 || (typeof value.code === 'string' && value.code.length > 256)) {
    return context === 'error' ? errorFallback() : warningFallback()
  }
  if (isFixedKind(value.code)) {
    const allowedKinds = context === 'error' ? errorAllowedKinds : warningAllowedKinds
    return allowedKinds.has(value.code)
      ? createWorkflowImageDiagnostic({ kind: value.code })
      : context === 'error'
        ? errorFallback()
        : warningFallback()
  }
  if (isOrdinalKind(value.code)) {
    if (context !== 'warning') {
      return errorFallback()
    }
    const outputOrdinal = parseOutputOrdinal(value.code, value.message)
    return outputOrdinal === undefined
      ? warningFallback()
      : createWorkflowImageDiagnostic({ kind: value.code, outputOrdinal })
  }
  return context === 'error' ? errorFallback() : warningFallback()
}
