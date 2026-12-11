import { generationOwnerIdentity } from '@hoodmagic/generation-core'
import { CanonicalUsageError } from './canonicalUsage'
import type { CanonicalUsageRecord } from './canonicalUsageTypes'

export type CanonicalTaskTarget = Readonly<{
  attemptId?: string
  taskId?: string
  runId?: string
} & ({ workspaceItemId: string; bookId?: never; cellId?: never } | { bookId: string; cellId: string; workspaceItemId?: never })>
export const CANONICAL_TASK_PARAMETER_KEYS = [
  'temperature',
  'maxTokens',
  'tokenParameter',
  'protocol',
  'mode',
  'size',
  'quality',
  'outputFormat',
  'count',
  'ratio',
  'aspectRatio',
  'resolution',
  'resolutionTier',
  'duration',
  'generateAudio',
  'seed',
  'watermark',
  'cameraFixed',
  'returnLastFrame',
  'format',
  'sampleRate',
  'voiceId',
  'speaker',
  'speed',
  'speechRate',
  'volume',
  'loudnessRate',
  'pitch',
  'pitchRate',
  'enableSubtitle',
  'gender',
  'instrumental',
  'musicInputMode',
  'speechInstruction',
  'referenceCount',
  'editStartSeconds',
  'editEndSeconds',
] as const
export type CanonicalTaskParameter = Readonly<{
  key: (typeof CANONICAL_TASK_PARAMETER_KEYS)[number]
  value: string | number | boolean
}>
export type CanonicalTaskOutput = Readonly<{
  outputIndex: number
  state: 'saved' | 'pending' | 'missing' | 'unavailable' | 'save_failed'
  width?: number
  height?: number
  durationSeconds?: number
  format?: string
  sampleRate?: number
  channels?: number
  sizeBytes?: number
}>
/** Dedicated Main presentation projection, not GenerationRun, task JSON or provider data. */
export type CanonicalTaskDetails = Readonly<{
  record: CanonicalUsageRecord
  prompt?: string
  lyrics?: string
  parameters: readonly CanonicalTaskParameter[]
  outputs: readonly CanonicalTaskOutput[]
  error?: Readonly<{
    code: string
    category?:
      | 'authorization'
      | 'quota'
      | 'network'
      | 'request_rejected'
      | 'provider_input_rejected'
      | 'provider_protocol'
      | 'model_unavailable'
    recoveryAvailable: boolean
    stage?: 'binding' | 'request' | 'response' | 'stream' | 'result_locator' | 'download' | 'validate_audio' | 'persist'
  }>
  textDiagnostic?: import('@hoodmagic/generation-core').GenerationTextDiagnostic
  timings?: Readonly<Record<string, number>>
  providerCode?: string
  failedOutputCount?: number
  attempts: readonly CanonicalUsageRecord[]
  attemptsTruncated: boolean
}>
export const parseCanonicalTaskTarget = (value: unknown): CanonicalTaskTarget => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new CanonicalUsageError('usage_invalid', 'A task history target is required.')
  const input = value as Record<string, unknown>
  if (
    Object.keys(input).some((key) => !['workspaceItemId', 'bookId', 'cellId', 'attemptId', 'taskId', 'runId'].includes(key)) ||
    !['attemptId', 'taskId', 'runId'].some((key) => input[key] !== undefined)
  )
    throw new CanonicalUsageError('usage_invalid', 'Provide an exact task, run or attempt identity.')
  try {
    if (
      ['workspaceItemId', 'bookId', 'cellId', 'attemptId', 'taskId', 'runId'].some(
        (key) =>
          typeof input[key] === 'string' &&
          /(?:^(?:https?|file|data|hoodmagic[^:]*):|[\\/])/iu.test(input[key] as string),
      )
    )
      throw new Error('Not a business identity')
    if (input.bookId !== undefined && input.workspaceItemId !== undefined || input.bookId === undefined && input.cellId !== undefined) throw new Error('Mixed ownership target')
    const source = input.bookId === undefined ? { workspaceItemId: generationOwnerIdentity(input.workspaceItemId, 'workspaceItemId') } : { bookId: generationOwnerIdentity(input.bookId, 'bookId'), cellId: generationOwnerIdentity(input.cellId, 'cellId') }
    return {
      ...source,
      ...(input.attemptId === undefined ? {} : { attemptId: generationOwnerIdentity(input.attemptId, 'attemptId') }),
      ...(input.taskId === undefined ? {} : { taskId: generationOwnerIdentity(input.taskId, 'taskId') }),
      ...(input.runId === undefined ? {} : { runId: generationOwnerIdentity(input.runId, 'runId') }),
    }
  } catch {
    throw new CanonicalUsageError('usage_invalid', 'Invalid task history identity.')
  }
}
