import {
  computeProviderRetryDelayMs,
  DEFAULT_PROVIDER_RETRY_POLICY,
  isProviderRetryAllowed,
  type ProviderRetryPolicy,
  ProviderTransportError,
} from '@hoodmagic/video-core'
import {
  type VideoProviderGateway,
  type VideoProviderGatewayCreateInput,
  VideoProviderGatewayError,
  type VideoProviderGatewayTask,
  type VideoProviderGatewayTaskInput,
} from './VideoProviderGateway'
import type {
  VideoProviderRuntimeCall,
  VideoProviderRuntimeController,
  VideoProviderRuntimeOperation,
} from './VideoProviderRuntimeController'

export type RuntimeProtectedVideoProviderGatewayOptions = Readonly<{
  delegate: VideoProviderGateway
  controller: VideoProviderRuntimeController
  nextCorrelationId?: (operation: VideoProviderRuntimeOperation) => string
  retryPolicy?: ProviderRetryPolicy
  /** Scheduler-worker delay; it must resolve promptly when the run is cancelled. */
  delay?: (milliseconds: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
}>

const retryDelay = (milliseconds: number, signal?: AbortSignal): Promise<void> => {
  if (signal?.aborted) {
    return Promise.reject(
      new ProviderTransportError({
        code: 'CANCELED',
        messageKey: 'provider.request_canceled',
        retryable: false,
        correlationId: 'video-provider-runtime-retry',
      }),
    )
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, milliseconds)
    const onAbort = () => {
      clearTimeout(timer)
      reject(
        new ProviderTransportError({
          code: 'CANCELED',
          messageKey: 'provider.request_canceled',
          retryable: false,
          correlationId: 'video-provider-runtime-retry',
        }),
      )
    }
    function done(): void {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Adds Main-only provider/account admission around the strict gateway. The
 * delegate is still solely responsible for contract decoding and never retries
 * paid creates; this wrapper only decides whether a call may start.
 */
export class RuntimeProtectedVideoProviderGateway implements VideoProviderGateway {
  private sequence = 0

  constructor(private readonly options: RuntimeProtectedVideoProviderGatewayOptions) {}

  create(input: VideoProviderGatewayCreateInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask> {
    return this.execute(input.binding, 'create', signal, () => this.options.delegate.create(input, signal))
  }

  async reconcile(input: VideoProviderGatewayTaskInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask> {
    const correlationId = this.nextCorrelationId('reconcile')
    let attempt = 1
    while (true) {
      try {
        return await this.executeOnce(input.binding, 'reconcile', correlationId, signal, () =>
          this.options.delegate.reconcile(input, signal),
        )
      } catch (error) {
        if (!this.shouldRetryRead(error, attempt)) throw this.gatewayError(error, 'reconcile')
        const retryAfterMs = error instanceof VideoProviderGatewayError ? error.retryAfterMs : undefined
        const delayMs = computeProviderRetryDelayMs({
          attempt,
          policy: this.options.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
          ...(this.options.random ? { random: this.options.random } : {}),
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        })
        try {
          await (this.options.delay ?? retryDelay)(delayMs, signal)
        } catch (delayError) {
          throw this.gatewayError(delayError, 'reconcile')
        }
        attempt += 1
      }
    }
  }

  cancel(input: VideoProviderGatewayTaskInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask | undefined> {
    return this.execute(input.binding, 'cancel', signal, () => this.options.delegate.cancel(input, signal))
  }

  private async execute<T>(
    binding: VideoProviderRuntimeCall['binding'],
    operation: VideoProviderRuntimeOperation,
    signal: AbortSignal | undefined,
    invoke: () => Promise<T>,
  ): Promise<T> {
    const correlationId = this.nextCorrelationId(operation)
    try {
      return await this.executeOnce(binding, operation, correlationId, signal, invoke)
    } catch (error) {
      throw this.gatewayError(error, operation)
    }
  }

  private executeOnce<T>(
    binding: VideoProviderRuntimeCall['binding'],
    operation: VideoProviderRuntimeOperation,
    correlationId: string,
    signal: AbortSignal | undefined,
    invoke: () => Promise<T>,
  ): Promise<T> {
    return this.options.controller.execute(
      {
        binding,
        operation,
        correlationId,
        ...(signal ? { signal } : {}),
      },
      invoke,
    )
  }

  private shouldRetryRead(error: unknown, attempt: number): boolean {
    if (!(error instanceof VideoProviderGatewayError) || !error.retryable) return false
    return isProviderRetryAllowed({
      operation: 'read',
      attempt,
      policy: this.options.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
      ...(error.status !== undefined ? { status: error.status } : {}),
      ...(error.transportCode ? { errorCode: error.transportCode } : {}),
    })
  }

  private gatewayError(error: unknown, operation: VideoProviderRuntimeOperation): Error {
    if (!(error instanceof ProviderTransportError))
      return error instanceof Error ? error : new Error('Provider request failed.')
    // Admission happens before dispatch, so create is definitely not an
    // unknown paid submission. Preserve retryability for reconcile scheduling.
    return new VideoProviderGatewayError(
      operation === 'create'
        ? 'video_provider_create_rejected'
        : operation === 'cancel'
          ? 'video_provider_cancel_failed'
          : 'video_provider_reconcile_failed',
      operation === 'create'
        ? 'Video provider is temporarily unavailable before submission.'
        : 'Video provider is unavailable.',
      {
        retryable: error.retryable,
        providerCode: error.code,
        transportCode: error.code,
        correlationId: error.correlationId,
        ...(error.providerRequestId ? { providerRequestId: error.providerRequestId } : {}),
      },
    )
  }

  private nextCorrelationId(operation: VideoProviderRuntimeOperation): string {
    if (this.options.nextCorrelationId) return this.options.nextCorrelationId(operation)
    this.sequence += 1
    return `video-provider-runtime-${operation}-${this.sequence}`
  }
}
