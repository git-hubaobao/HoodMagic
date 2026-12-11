import { type ImageTaskError, sanitizeImageParameterEvidence, sanitizeImageTaskError } from '@hoodmagic/image-core'
import { generationCommandFingerprint, type StartGenerationCommand } from './commands'
import type { GenerationRunStatus, MediaKind, ProviderBinding, SubmittedBy } from './domainTypes'
import { generationInvariant } from './errors'
import { immutableJsonSnapshot, type JsonObject } from './json'
import type { Clock } from './ports/Clock'
import type { IdGenerator } from './ports/IdGenerator'
import { generationOwnerForExecution, type GenerationOwner } from './owner'

export type { GenerationRunStatus, MediaKind, ProviderBinding, SubmittedBy } from './domainTypes'

/**
 * A bounded, provider-neutral image-output contract fact. It is intentionally
 * limited to decoded pixel dimensions and may never carry provider payloads,
 * locators, local paths, or content identity.
 */
export type GenerationRunImageOutputSize = Readonly<{
  expectedWidth: number
  expectedHeight: number
  actualWidth: number
  actualHeight: number
}>

/** Covers the current V1 4K image contract while keeping UI values bounded. */
export const GENERATION_RUN_MAX_IMAGE_OUTPUT_DIMENSION = 16_777_216

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const boundedPositiveDimension = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value > 0 &&
  value <= GENERATION_RUN_MAX_IMAGE_OUTPUT_DIMENSION

/**
 * Rebuild the only structured image-output error facts that may cross a
 * generation-run boundary. Unknown nested values are discarded rather than
 * being copied from a provider or task error.
 */
export const projectGenerationRunImageOutputSize = (value: unknown): GenerationRunImageOutputSize | undefined => {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (
    keys.length !== 4 ||
    !keys.every((key) => ['expectedWidth', 'expectedHeight', 'actualWidth', 'actualHeight'].includes(key)) ||
    !boundedPositiveDimension(value.expectedWidth) ||
    !boundedPositiveDimension(value.expectedHeight) ||
    !boundedPositiveDimension(value.actualWidth) ||
    !boundedPositiveDimension(value.actualHeight)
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

export const AUDIO_CONTAINER_DIAGNOSTIC_CODES = [
  'audio.wav_header_invalid', 'audio.wav_size_invalid', 'audio.wav_format_invalid',
] as const
export type AudioContainerDiagnosticCode = (typeof AUDIO_CONTAINER_DIAGNOSTIC_CODES)[number]
export const parseAudioContainerDiagnosticCode = (value: unknown): AudioContainerDiagnosticCode | undefined =>
  typeof value === 'string' && (AUDIO_CONTAINER_DIAGNOSTIC_CODES as readonly string[]).includes(value)
    ? value as AudioContainerDiagnosticCode : undefined

export const GENERATION_TEXT_DIAGNOSTIC_PROTOCOLS = Object.freeze([
  'responses', 'chat_completions', 'anthropic_messages', 'gemini_generate_content', 'dashscope_generation',
] as const)

/** Provider event names are projected through this closed set, never copied verbatim. */
export const GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES = Object.freeze([
  'response.created', 'response.queued', 'response.in_progress',
  'response.output_item.added', 'response.output_item.done',
  'response.content_part.added', 'response.content_part.done',
  'response.output_text.delta', 'response.output_text.done', 'response.metadata',
  'response.completed', 'response.incomplete', 'response.failed',
  'error', 'auxiliary_event', 'unknown_event',
] as const)

/** Local adoption is independent from the provider run's terminal state. */
export type GenerationTextAdoptionOutcome =
  | 'applied' | 'user_edited' | 'superseded' | 'target_deleted' | 'storage_pending'

/** Closed diagnostic facts. Provider payloads, prompts, URLs and headers are never copied. */
export type GenerationTextDiagnostic = Readonly<{
  stage: 'request_headers' | 'first_event' | 'stream_idle' | 'total' | 'preparation' | 'persist' | 'protocol' | 'http_response' | 'stream_parse' | 'stream_terminal'
  protocol: (typeof GENERATION_TEXT_DIAGNOSTIC_PROTOCOLS)[number]
  terminal?: boolean
  receivedBytes?: number
  sawResponse?: boolean
  sawText?: boolean
  elapsedMs?: number
  providerRequestId?: string
  httpStatus?: number
  diagnosticId?: string
  terminalKind?: 'completed' | 'incomplete' | 'failed' | 'refused' | 'unsupported'
  eventType?: (typeof GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES)[number]
  /** Bounded protocol token only; no payload fields or arbitrary strings. */
  observedEventType?: string
  eventShape?: Readonly<Record<string, 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null'>>
  timings?: Readonly<Record<string, number>>
}>

export const sanitizeGenerationTextDiagnostic = (value: unknown): GenerationTextDiagnostic | undefined => {
  if (!isRecord(value) || typeof value.stage !== 'string' || typeof value.protocol !== 'string' ||
    !['request_headers', 'first_event', 'stream_idle', 'total', 'preparation', 'persist', 'protocol', 'http_response', 'stream_parse', 'stream_terminal'].includes(value.stage) ||
    !(GENERATION_TEXT_DIAGNOSTIC_PROTOCOLS as readonly string[]).includes(value.protocol)) return undefined
  const safeNumber = (number: unknown): number | undefined =>
    typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 && number <= Number.MAX_SAFE_INTEGER ? number : undefined
  const receivedBytes = safeNumber(value.receivedBytes), elapsedMs = safeNumber(value.elapsedMs)
  const providerRequestId = typeof value.providerRequestId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value.providerRequestId)
    ? value.providerRequestId : undefined
  const diagnosticId = typeof value.diagnosticId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value.diagnosticId) ? value.diagnosticId : undefined
  const httpStatus = typeof value.httpStatus === 'number' && Number.isSafeInteger(value.httpStatus) && value.httpStatus >= 100 && value.httpStatus <= 599 ? value.httpStatus : undefined
  const terminalKind = typeof value.terminalKind === 'string' && ['completed', 'incomplete', 'failed', 'refused', 'unsupported'].includes(value.terminalKind) ? value.terminalKind as GenerationTextDiagnostic['terminalKind'] : undefined
  const eventType = typeof value.eventType === 'string' && (GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES as readonly string[]).includes(value.eventType)
    ? value.eventType as GenerationTextDiagnostic['eventType'] : undefined
  const observedEventType = typeof value.observedEventType === 'string' && /^(?:response\.[a-z][a-z0-9_.]{0,87}|error)$/u.test(value.observedEventType) ? value.observedEventType : undefined
  const eventShape: Record<string, 'string' | 'number' | 'boolean' | 'object' | 'array' | 'null'> = {}
  if (isRecord(value.eventShape)) for (const key of ['type','response','delta','item','error','sequence_number','output_index','content_index','item_id','response_id']) {
    const type = value.eventShape[key]
    if (typeof type === 'string' && ['string','number','boolean','object','array','null'].includes(type)) eventShape[key] = type as typeof eventShape[string]
  }
  const timings: Record<string,number> = {}
  if (isRecord(value.timings)) for (const key of ['headersMs','firstEventMs','firstTextMs','terminalMs','totalMs','preparationMs','persistMs','adoptionMs']) {
    const n = safeNumber(value.timings[key]); if(n !== undefined) timings[key] = n
  }
  return Object.freeze({
    ...(observedEventType ? { observedEventType } : {}),
    ...(Object.keys(eventShape).length ? { eventShape: Object.freeze(eventShape) } : {}),
    ...(Object.keys(timings).length ? { timings: Object.freeze(timings) } : {}),
    stage: value.stage as GenerationTextDiagnostic['stage'], protocol: value.protocol as GenerationTextDiagnostic['protocol'],
    ...(typeof value.terminal === 'boolean' ? { terminal: value.terminal } : {}),
    ...(typeof value.sawResponse === 'boolean' ? { sawResponse: value.sawResponse } : {}),
    ...(typeof value.sawText === 'boolean' ? { sawText: value.sawText } : {}),
    ...(receivedBytes === undefined ? {} : { receivedBytes }), ...(elapsedMs === undefined ? {} : { elapsedMs }),
    ...(providerRequestId === undefined ? {} : { providerRequestId }),
    ...(diagnosticId === undefined ? {} : { diagnosticId }), ...(httpStatus === undefined ? {} : { httpStatus }), ...(terminalKind === undefined ? {} : { terminalKind }),
    ...(eventType === undefined ? {} : { eventType }),
  })
}

/** Transient Main projection, computed from local execution and verified recovery evidence. */
export type GenerationExecutionActions = Readonly<{
  localActive: boolean
  canCancel: boolean
  canRecoverLocal: boolean
  canQueryProvider: boolean
}>

export type GenerationRunError = Readonly<{
  textDiagnostic?: GenerationTextDiagnostic
  recoveryAvailable?: boolean
  audioDiagnostic?: Readonly<{
    diagnosticId: string
    stage?: 'binding' | 'request' | 'response' | 'stream' | 'result_locator' | 'download' | 'validate_audio' | 'persist'
    providerBusinessCode?: string | number
    httpStatus?: number
    providerRequestId?: string
    containerCode?: AudioContainerDiagnosticCode
  }>
  parameterEvidence?: import('@hoodmagic/image-core').ImageParameterEvidence
  code: string
  message: string
  retryable: boolean
  providerCode?: string
  requestId?: string
  /**
   * Closed Main-derived classification for an immediate provider failure.
   * It intentionally excludes raw HTTP statuses, provider response bodies,
   * endpoints, model identifiers, and credentials.
   */
  providerFailureCategory?: 'authorization' | 'quota' | 'network' | 'request_rejected'
  /**
   * Closed Main-derived diagnostic for a provider failure whose cause is not
   * safely expressible as an HTTP-style failure category. This deliberately
   * excludes provider codes, raw response data, endpoints, model identities,
   * and credentials.
   */
  providerDiagnosticCategory?:
    | 'authorization'
    | 'quota'
    | 'network'
    | 'request_rejected'
    | 'provider_input_rejected'
    | 'provider_protocol'
    | 'model_unavailable'
  /** Safe decoder metadata only; never a provider value or response body. */
  contractPath?: string
  contractExpected?: string
  /**
   * Present only for `image_output_size_mismatch`. This is a Main-derived
   * requested-versus-decoded dimension tuple, never provider-authored data.
   */
  outputSize?: GenerationRunImageOutputSize
}>

/** Additive read projection only: never rewrite immutable persisted history. */
export const projectSafeAudioContainerDiagnostic = (error: GenerationRunError): GenerationRunError => {
  if (!error.audioDiagnostic) return error
  const {containerCode: rawCode, ...diagnostic} = error.audioDiagnostic
  const containerCode = parseAudioContainerDiagnosticCode(rawCode)
  return {...error, audioDiagnostic: {...diagnostic, ...(containerCode ? {containerCode} : {})}}
}

/**
 * A deliberately small, provider-independent summary of partial output loss.
 * It must never carry task IDs, URLs, provider responses, or error details.
 */
export type GenerationRunOutputSummary = Readonly<{
  warnings?: readonly ImageTaskError[]
  parameterEvidence?: import('@hoodmagic/image-core').ImageParameterEvidence
  failedOutputCount: number
}>

export type GenerationRunProgressPhase =
  | 'accepted'
  | 'preparing'
  | 'submitting'
  | 'queued'
  | 'running'
  | 'finalizing'
  | 'completed'

/**
 * Main-owned workflow progress. It represents persisted lifecycle milestones
 * and, when available, a normalized provider observation. It never records a
 * timer-derived estimate.
 */
export type GenerationRunProgress = Readonly<{
  percent: number
  source: 'lifecycle' | 'provider'
  phase: GenerationRunProgressPhase
  providerPercent?: number
  updatedAt: string
}>

/** A received result is a version, but is not another provider invocation. */
export type GenerationRunPurpose = 'generation' | 'asset_adoption' | 'result_transfer'

/** Legacy records predate purpose persistence and therefore read as generation. */
export const generationRunPurpose = (run: Pick<GenerationRun, 'purpose'>): GenerationRunPurpose => {
  const purpose = run.purpose ?? 'generation'
  generationInvariant(
    ['generation', 'asset_adoption', 'result_transfer'].includes(purpose),
    'invalid_snapshot',
    'Unknown generation run purpose.',
  )
  return purpose
}

export type GenerationTransferSource = Readonly<{
  sourceCreatedAt: string
  sourceIdentity: JsonObject
}>

/** Keep provenance outside the copied recipe and reject credentials like other snapshots. */
export const immutableGenerationTransferSource = (value: unknown): GenerationTransferSource => {
  const snapshot = immutableJsonSnapshot(value)
  generationInvariant(
    Object.keys(snapshot).every((key) => key === 'sourceCreatedAt' || key === 'sourceIdentity'),
    'invalid_snapshot',
    'Unexpected transferred result provenance field.',
  )
  const sourceCreatedAt = snapshot.sourceCreatedAt
  generationInvariant(
    typeof sourceCreatedAt === 'string' &&
      Number.isFinite(Date.parse(sourceCreatedAt)) &&
      new Date(sourceCreatedAt).toISOString() === sourceCreatedAt,
    'invalid_snapshot',
    'Transferred result sourceCreatedAt must be a canonical ISO timestamp.',
  )
  const sourceIdentity = immutableJsonSnapshot(snapshot.sourceIdentity)
  generationInvariant(Object.keys(sourceIdentity).length > 0, 'invalid_snapshot', 'Transferred result source identity is required.')
  return Object.freeze({ sourceCreatedAt, sourceIdentity })
}

export const immutableGenerationRunProgress = (value: unknown): GenerationRunProgress => {
  generationInvariant(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    'invalid_progress',
    'Generation progress must be an object.',
  )
  const record = value as Record<string, unknown>
  const allowed = ['percent', 'source', 'phase', 'providerPercent', 'updatedAt']
  generationInvariant(
    Object.keys(record).every((key) => allowed.includes(key)),
    'invalid_progress',
    'Generation progress contains unsupported fields.',
  )
  const percent = record.percent
  const providerPercent = record.providerPercent
  generationInvariant(
    Number.isSafeInteger(percent) && (percent as number) >= 0 && (percent as number) <= 100,
    'invalid_progress',
    'Generation progress percent must be an integer from 0 through 100.',
  )
  generationInvariant(
    record.source === 'lifecycle' || record.source === 'provider',
    'invalid_progress',
    'Generation progress source is invalid.',
  )
  generationInvariant(
    record.phase === 'accepted' ||
      record.phase === 'preparing' ||
      record.phase === 'submitting' ||
      record.phase === 'queued' ||
      record.phase === 'running' ||
      record.phase === 'finalizing' ||
      record.phase === 'completed',
    'invalid_progress',
    'Generation progress phase is invalid.',
  )
  generationInvariant(
    typeof record.updatedAt === 'string' && record.updatedAt.trim().length > 0,
    'invalid_progress',
    'Generation progress time is required.',
  )
  if (providerPercent !== undefined) {
    generationInvariant(
      record.source === 'provider' &&
        Number.isSafeInteger(providerPercent) &&
        (providerPercent as number) >= 0 &&
        (providerPercent as number) <= 100,
      'invalid_progress',
      'Provider progress must be an integer from 0 through 100.',
    )
  }
  return Object.freeze({
    percent: percent as number,
    source: record.source as GenerationRunProgress['source'],
    phase: record.phase as GenerationRunProgressPhase,
    ...(providerPercent === undefined ? {} : { providerPercent: providerPercent as number }),
    updatedAt: record.updatedAt as string,
  })
}

export const lifecycleGenerationRunProgress = (
  phase: GenerationRunProgressPhase,
  updatedAt: string,
): GenerationRunProgress => {
  const percent =
    phase === 'accepted'
      ? 5
      : phase === 'preparing'
        ? 15
        : phase === 'submitting'
          ? 35
          : phase === 'queued'
            ? 40
            : phase === 'running'
              ? 60
              : phase === 'finalizing'
                ? 95
                : 100
  return immutableGenerationRunProgress({ percent, source: 'lifecycle', phase, updatedAt })
}

export const GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT = 1_000

const outputSummaryRecord = (value: unknown): Record<string, unknown> => {
  generationInvariant(
    value !== null && typeof value === 'object' && !Array.isArray(value),
    'invalid_output_summary',
    'Generation output summary must be an object.',
  )
  return value as Record<string, unknown>
}

export const createGenerationRunOutputSummary = (
  failedOutputCount: number,
  evidence?: unknown,
  rawWarnings?: unknown,
): GenerationRunOutputSummary | undefined => {
  generationInvariant(
    Number.isSafeInteger(failedOutputCount) &&
      failedOutputCount >= 0 &&
      failedOutputCount <= GENERATION_RUN_MAX_FAILED_OUTPUT_COUNT,
    'invalid_output_summary',
    'Generation failed output count must be a bounded non-negative safe integer.',
  )
  const parameterEvidence = sanitizeImageParameterEvidence(evidence)
  const safeWarningMessages: Readonly<Record<string, string>> = {
    image_output_size_mismatch: 'Image saved with dimensions different from the request.',
    image_output_format_mismatch: 'Image saved in the actual returned format.',
    image_output_missing: 'An expected image was not returned.',
    image_output_excess: 'Additional images were not accepted.',
    image_output_persist_failed: 'An image could not be saved.',
  }
  const warnings = Array.isArray(rawWarnings)
    ? rawWarnings.slice(0, 64).flatMap((value) => {
        const warning = sanitizeImageTaskError(value)
        const message = warning.code ? safeWarningMessages[warning.code] : undefined
        if (!message || !warning.code) return []
        return [
          Object.freeze({
            code: warning.code,
            message,
            ...(warning.outputIndex !== undefined ? { outputIndex: warning.outputIndex } : {}),
            ...(warning.outputSize ? { outputSize: warning.outputSize } : {}),
            ...(warning.outputFormat ? { outputFormat: warning.outputFormat } : {}),
          }),
        ]
      })
    : []
  return failedOutputCount === 0 && !parameterEvidence && warnings.length === 0
    ? undefined
    : Object.freeze({
        failedOutputCount,
        ...(parameterEvidence ? { parameterEvidence } : {}),
        ...(warnings.length ? { warnings: Object.freeze(warnings) } : {}),
      })
}

export const immutableGenerationRunOutputSummary = (value: unknown): GenerationRunOutputSummary => {
  const record = outputSummaryRecord(value)
  generationInvariant(
    Object.keys(record).every(
      (key) => key === 'failedOutputCount' || key === 'parameterEvidence' || key === 'warnings',
    ) && Object.hasOwn(record, 'failedOutputCount'),
    'invalid_output_summary',
    'Generation output summary contains unsupported fields.',
  )
  const summary = createGenerationRunOutputSummary(
    record.failedOutputCount as number,
    record.parameterEvidence,
    record.warnings,
  )
  generationInvariant(
    summary !== undefined,
    'invalid_output_summary',
    'Generation output summary must report a failure.',
  )
  return summary
}

export type LegacyRunSource = Readonly<{
  kind: 'image' | 'video'
  legacyRunId: string
}>

export type GenerationRun = Readonly<{
  /** Main-derived transient actions; never persisted as execution authority. */
  execution?: GenerationExecutionActions
  /** Read projection from the local body adoption journal, independent of provider success. */
  textAdoption?: GenerationTextAdoptionOutcome
  id: string
  commandId: string
  commandFingerprint: string
  workflowId: string
  nodeId: string
  mediaKind: MediaKind
  /** Main-authoritative source ownership; absent only for pre-owner legacy records. */
  owner?: GenerationOwner
  /** Absent only in legacy records; treat it as generation through generationRunPurpose(). */
  purpose?: GenerationRunPurpose
  /** Main-verified source of a received result. acceptedAt records its target registration time. */
  transferSource?: GenerationTransferSource
  status: GenerationRunStatus
  revision: number
  submissionSequence: number
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  graphSnapshot?: JsonObject
  retryMode?: 'current_node_configuration' | 'same_snapshot'
  retrySourceRunId?: string
  submittedBy: SubmittedBy
  expectedNodeRevision: number
  artifactIds: readonly string[]
  outputSummary?: GenerationRunOutputSummary
  progress?: GenerationRunProgress
  providerBinding?: ProviderBinding
  error?: GenerationRunError
  cancellationReason?: 'shutdown' | 'superseded' | 'user'
  interruptionReason?: string
  legacySource?: LegacyRunSource
  acceptedAt: string
  updatedAt: string
  completedAt?: string
}>

export type CreateAcceptedGenerationRunDependencies = Readonly<{
  clock: Clock
  ids: IdGenerator
}>

const assertIdentity = (value: string, name: string): void => {
  generationInvariant(value.trim().length > 0, 'invalid_snapshot', `${name} must be non-empty.`, { field: name })
}

export const createAcceptedGenerationRun = (
  command: StartGenerationCommand,
  submissionSequence: number,
  dependencies: CreateAcceptedGenerationRunDependencies,
): GenerationRun => {
  generationInvariant(
    Number.isSafeInteger(submissionSequence) && submissionSequence >= 0,
    'invalid_snapshot',
    'submissionSequence must be a non-negative safe integer.',
  )
  const id = dependencies.ids.nextId('run')
  const acceptedAt = dependencies.clock.now()
  assertIdentity(id, 'runId')
  assertIdentity(acceptedAt, 'acceptedAt')

  return Object.freeze({
    id,
    commandId: command.commandId,
    commandFingerprint: generationCommandFingerprint(command),
    workflowId: command.workflowId,
    nodeId: command.nodeId,
    mediaKind: command.mediaKind,
    ...(command.owner === undefined ? {} : { owner: generationOwnerForExecution(command.owner, command) }),
    purpose: 'generation',
    status: 'accepted',
    revision: 0,
    submissionSequence,
    inputSnapshot: immutableJsonSnapshot(command.inputSnapshot),
    configurationSnapshot: immutableJsonSnapshot(command.configurationSnapshot),
    ...(command.graphSnapshot ? { graphSnapshot: immutableJsonSnapshot(command.graphSnapshot) } : {}),
    ...(command.retryMode && command.retrySourceRunId
      ? { retryMode: command.retryMode, retrySourceRunId: command.retrySourceRunId }
      : {}),
    submittedBy: command.submittedBy,
    expectedNodeRevision: command.expectedNodeRevision,
    artifactIds: Object.freeze([]),
    progress: lifecycleGenerationRunProgress('accepted', acceptedAt),
    acceptedAt,
    updatedAt: acceptedAt,
  })
}

export const terminalGenerationRunStatuses = new Set<GenerationRunStatus>([
  'cancelled',
  'failed',
  'interrupted',
  'succeeded',
])

export const isTerminalGenerationRun = (run: Pick<GenerationRun, 'status'>): boolean =>
  terminalGenerationRunStatuses.has(run.status)

export type GenerationRecoveryAction =
  | 'resume_prepare'
  | 'resume_submit'
  | 'inspect_unknown_submission'
  | 'reconcile_provider'
  | 'materialize_artifacts'
  | 'none'

export const recoveryActionForRun = (status: GenerationRunStatus): GenerationRecoveryAction => {
  if (status === 'accepted' || status === 'preparing') return 'resume_prepare'
  if (status === 'prepared') return 'resume_submit'
  if (status === 'submitting' || status === 'submission_unknown') return 'inspect_unknown_submission'
  if (status === 'queued' || status === 'running') return 'reconcile_provider'
  if (status === 'finalizing') return 'materialize_artifacts'
  return 'none'
}
