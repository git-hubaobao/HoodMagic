import { isVideoPreDispatchFailure } from '../../../videoTaskCoordinatorContracts'
import { VideoProviderError } from '@hoodmagic/provider-adapters'
import { DEFAULT_PROVIDER_RETRY_POLICY, type GenerationErrorCode } from '@hoodmagic/video-core'

export type VideoProviderGatewayErrorCode =
  | 'model_protocol_retired'
  | 'video_provider_binding_invalid'
  | 'video_provider_contract_invalid'
  | 'video_provider_create_rejected'
  | 'video_provider_reconcile_failed'
  | 'video_provider_cancel_failed'
  | 'video_provider_submission_unknown'
  | 'video_provider_task_identity_invalid'
  | 'video_provider_task_identity_mismatch'
  | 'video_provider_task_model_mismatch'
  | 'video_provider_output_invalid'
  | 'video_provider_output_missing'
  | 'video_provider_operation_cancelled'

/**
 * Main's only durable, secret-free classification for an immediate provider
 * failure. It deliberately excludes raw statuses, responses, paths, URLs,
 * request IDs, model identities, and credential material.
 */
export type VideoProviderFailureCategory = 'authorization' | 'quota' | 'network' | 'request_rejected'

/**
 * A closed, renderer-safe explanation for failures that have a known
 * transport cause but no durable HTTP status. It is deliberately an enum,
 * never a provider code or a response-derived message.
 */
export type VideoProviderDiagnosticCategory =
  | VideoProviderFailureCategory
  | 'provider_input_rejected'
  | 'provider_protocol'
  | 'model_unavailable'

export class VideoProviderGatewayError extends Error {
  constructor(
    readonly code: VideoProviderGatewayErrorCode,
    message: string,
    readonly options: Readonly<{
      retryable: boolean
      /** A create request may have reached a paid provider without a durable task binding. */
      submissionOutcomeUnknown?: boolean
      providerCode?: string
      status?: number
      transportCode?: GenerationErrorCode
      correlationId?: string
      providerRequestId?: string
      retryAfterMs?: number
      contractPath?: string
      contractExpected?: string
    }>,
  ) {
    super(message)
    this.name = 'VideoProviderGatewayError'
  }

  get retryable(): boolean {
    return this.options.retryable
  }

  get submissionOutcomeUnknown(): boolean {
    return this.options.submissionOutcomeUnknown === true
  }

  get providerCode(): string | undefined {
    return this.options.providerCode
  }

  get status(): number | undefined {
    return this.options.status
  }

  get transportCode(): GenerationErrorCode | undefined {
    return this.options.transportCode
  }

  get correlationId(): string | undefined {
    return this.options.correlationId
  }

  get providerRequestId(): string | undefined {
    return this.options.providerRequestId
  }

  get retryAfterMs(): number | undefined {
    return this.options.retryAfterMs
  }

  get contractPath(): string | undefined {
    return this.options.contractPath
  }

  get contractExpected(): string | undefined {
    return this.options.contractExpected
  }
}

export type VideoProviderGatewayOperation = 'cancel' | 'create' | 'reconcile'

const safeProviderCodePattern = /^[A-Za-z0-9_.:-]{1,128}$/u

const isRetryableProviderStatus = (status: number | undefined): boolean =>
  status === 408 || status === 429 || (status !== undefined && status >= 500)

const safeProviderCode = (value: unknown): string | undefined =>
  typeof value === 'string' && safeProviderCodePattern.test(value) ? value : undefined

const safeStatus = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 100 && value <= 599 ? value : undefined

const generationErrorCodes = new Set<GenerationErrorCode>([
  'AUTH_INVALID',
  'MODEL_UNAVAILABLE',
  'INVALID_INPUT',
  'RATE_LIMITED',
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_PROTOCOL_ERROR',
  'TASK_ID_MISSING',
  'OUTPUT_MISSING',
  'OUTPUT_EXPIRED',
  'LOCAL_IO_ERROR',
  'CANCELED',
  'UNKNOWN',
])

const safeTransportCode = (value: unknown): GenerationErrorCode | undefined =>
  typeof value === 'string' && generationErrorCodes.has(value as GenerationErrorCode)
    ? (value as GenerationErrorCode)
    : undefined

const safeRetryAfterMs = (value: unknown): number | undefined =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= DEFAULT_PROVIDER_RETRY_POLICY.maxRetryAfterMs
    ? value
    : undefined

const safeContractPath = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[A-Za-z0-9_$.[\]]{1,160}$/u.test(value) ? value : undefined

const contractExpectations = new Set([
  'array',
  'boolean',
  'finite number',
  'literal "success"',
  'literal "video"',
  'non-empty string',
  'object',
  'same identity as task_id',
])

const safeContractExpected = (value: unknown): string | undefined =>
  typeof value === 'string' && contractExpectations.has(value) ? value : undefined

export const videoProviderFailureCategoryFor = (
  error: VideoProviderGatewayError,
): VideoProviderFailureCategory | undefined => {
  if (error.status === 401 || error.status === 403) return 'authorization'
  if (error.status === 402 || error.status === 429) return 'quota'
  if (error.transportCode === 'PROVIDER_TIMEOUT' || error.transportCode === 'PROVIDER_UNAVAILABLE') {
    return 'network'
  }
  if (error.status !== undefined && error.status >= 400 && error.status < 500) return 'request_rejected'
  return undefined
}

export const videoProviderDiagnosticCategoryFor = (
  error: VideoProviderGatewayError,
): VideoProviderDiagnosticCategory | undefined => {
  // These response classes are safe to expose only as closed operational
  // categories. The original status, response body, provider code, and route
  // remain Main-private and are never persisted in a Run.
  if (error.status === 400 || error.status === 422) return 'provider_input_rejected'
  if (error.status === 404 || error.status === 405 || error.status === 406 || error.status === 415) {
    return 'provider_protocol'
  }
  const failureCategory = videoProviderFailureCategoryFor(error)
  if (failureCategory) return failureCategory
  if (error.transportCode === 'AUTH_INVALID') return 'authorization'
  if (error.transportCode === 'RATE_LIMITED') return 'quota'
  if (error.transportCode === 'PROVIDER_TIMEOUT' || error.transportCode === 'PROVIDER_UNAVAILABLE') {
    return 'network'
  }
  if (error.transportCode === 'INVALID_INPUT') return 'provider_input_rejected'
  if (error.transportCode === 'MODEL_UNAVAILABLE') return 'model_unavailable'
  if (error.transportCode === 'PROVIDER_PROTOCOL_ERROR') return 'provider_protocol'
  return undefined
}

export const toVideoProviderGatewayError = (
  error: unknown,
  operation: VideoProviderGatewayOperation,
): VideoProviderGatewayError => {
  if (error instanceof VideoProviderGatewayError) return error
  const providerError = error instanceof VideoProviderError ? error : undefined
  const providerCode = safeProviderCode(providerError?.code)
  const status = safeStatus(providerError?.status)
  const retryable =
    typeof providerError?.retryable === 'boolean' ? providerError.retryable : isRetryableProviderStatus(status)
  const transportCode = safeTransportCode(providerError?.transportCode)
  const correlationId = safeProviderCode(providerError?.correlationId)
  const providerRequestId = safeProviderCode(providerError?.providerRequestId)
  const retryAfterMs = safeRetryAfterMs(providerError?.retryAfterMs)
  const contractPath = safeContractPath(providerError?.contractPath)
  const contractExpected = safeContractExpected(providerError?.contractExpected)
  const safeMetadata = {
    ...(providerCode ? { providerCode } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(transportCode ? { transportCode } : {}),
    ...(correlationId ? { correlationId } : {}),
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(contractPath ? { contractPath } : {}),
    ...(contractExpected ? { contractExpected } : {}),
  }
  if (operation === 'create') {
    const definitelyRejected = isVideoPreDispatchFailure(error) || status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429
    return new VideoProviderGatewayError(
      definitelyRejected ? 'video_provider_create_rejected' : 'video_provider_submission_unknown',
      definitelyRejected ? 'Video provider rejected the create request.' : 'Video task submission outcome is unknown.',
      {
        retryable,
        ...(!definitelyRejected ? { submissionOutcomeUnknown: true } : {}),
        ...safeMetadata,
      },
    )
  }
  const typedCode: VideoProviderGatewayErrorCode =
    providerCode === 'hoodmagic_contract_decode_failed'
      ? 'video_provider_contract_invalid'
      : providerCode === 'hoodmagic_task_id_mismatch'
        ? 'video_provider_task_identity_mismatch'
        : operation === 'cancel'
          ? 'video_provider_cancel_failed'
          : 'video_provider_reconcile_failed'
  const typedMessage =
    typedCode === 'video_provider_contract_invalid'
      ? 'Video provider response did not match the configured contract.'
      : typedCode === 'video_provider_task_identity_mismatch'
        ? 'Video provider returned a different task identity.'
        : operation === 'cancel'
          ? 'Video provider cancellation failed.'
          : 'Video provider reconciliation failed.'
  return new VideoProviderGatewayError(typedCode, typedMessage, { retryable, ...safeMetadata })
}
