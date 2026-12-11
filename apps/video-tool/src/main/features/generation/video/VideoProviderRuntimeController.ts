import { VideoProviderError } from '@hoodmagic/provider-adapters'
import {
  type GenerationErrorCode,
  type ProviderCircuitFailure,
  type ProviderRuntimePolicy,
  ProviderTransportError,
} from '@hoodmagic/video-core'

import {
  DEFAULT_PROVIDER_RUNTIME_POLICY,
  type ProviderRuntimeBinding,
  ProviderRuntimeController,
  type ProviderRuntimeControllerOptions,
  type ProviderRuntimeFailureClassifier,
  type ProviderRuntimeOperation,
} from '../provider/ProviderRuntimeController'

export type VideoProviderRuntimeOperation = ProviderRuntimeOperation
export type VideoProviderRuntimeCall = Readonly<{
  binding: ProviderRuntimeBinding
  operation: VideoProviderRuntimeOperation
  correlationId: string
  signal?: AbortSignal
}>
export type VideoProviderRuntimeControllerOptions = Readonly<{
  policy: ProviderRuntimePolicy
  now?: () => number
}>

/** Conservative Main-process defaults until provider profile policy becomes configurable. */
export const DEFAULT_VIDEO_PROVIDER_RUNTIME_POLICY = DEFAULT_PROVIDER_RUNTIME_POLICY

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

const errorCode = (value: unknown): GenerationErrorCode | undefined =>
  typeof value === 'string' && generationErrorCodes.has(value as GenerationErrorCode)
    ? (value as GenerationErrorCode)
    : undefined

/**
 * Preserves video gateway's contract-aware transport signal. Provider task
 * business failures are successful gateway calls and never enter this path.
 */
export const videoProviderRuntimeFailure: ProviderRuntimeFailureClassifier = (error): ProviderCircuitFailure => {
  if (error instanceof ProviderTransportError) {
    return Object.freeze({ errorCode: error.code })
  }
  if (error instanceof VideoProviderError) {
    const transportCode = errorCode(error.transportCode)
    return Object.freeze({
      ...(typeof error.status === 'number' ? { status: error.status } : {}),
      ...(transportCode ? { errorCode: transportCode } : {}),
    })
  }

  const candidate = error as Readonly<{
    status?: unknown
    transportCode?: unknown
    providerCode?: unknown
    retryable?: unknown
  }>
  const transportCode = errorCode(candidate?.transportCode) ?? errorCode(candidate?.providerCode)
  if (typeof candidate?.status === 'number' || transportCode) {
    return Object.freeze({
      ...(typeof candidate.status === 'number' ? { status: candidate.status } : {}),
      ...(transportCode ? { errorCode: transportCode } : {}),
    })
  }

  return candidate?.retryable === true ? Object.freeze({ errorCode: 'PROVIDER_UNAVAILABLE' }) : Object.freeze({})
}

/** Video compatibility facade over the shared Main-only provider admission core. */
export class VideoProviderRuntimeController extends ProviderRuntimeController {
  constructor(options: VideoProviderRuntimeControllerOptions) {
    const sharedOptions: ProviderRuntimeControllerOptions = {
      ...options,
      instanceName: 'video-provider-runtime',
      classifyFailure: videoProviderRuntimeFailure,
    }
    super(sharedOptions)
  }
}
