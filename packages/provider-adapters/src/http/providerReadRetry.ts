import {
  computeProviderRetryDelayMs,
  type GenerationErrorCode,
  isProviderRetryAllowed,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type ProviderHttpResponse,
  type ProviderRetryPolicy,
  ProviderTransportError,
  parseProviderRetryAfterMs,
} from '@hoodmagic/video-core'

import { VideoProviderError } from '../common'

const retryTransportCode = (error: unknown): GenerationErrorCode | undefined =>
  error instanceof ProviderTransportError ? error.code : undefined

const waitForRetry = async (delayMs: number, request: ProviderHttpRequest): Promise<void> => {
  if (request.signal?.aborted) {
    throw new ProviderTransportError({
      code: 'CANCELED',
      messageKey: 'provider.request_canceled',
      retryable: false,
      correlationId: request.correlationId,
    })
  }

  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(
        new ProviderTransportError({
          code: 'CANCELED',
          messageKey: 'provider.request_canceled',
          retryable: false,
          correlationId: request.correlationId,
        }),
      )
    }
    timer = setTimeout(() => {
      request.signal?.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    request.signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Retries only idempotent provider reads. Callers own response decoding and
 * error projection so provider-specific safe messages remain at their boundary.
 */
export const requestProviderReadWithRetry = async <T>(
  httpClient: ProviderHttpClient,
  request: ProviderHttpRequest,
  retryPolicy: ProviderRetryPolicy,
  decode: (response: ProviderHttpResponse) => T,
): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    let response: ProviderHttpResponse | undefined
    try {
      response = await httpClient.request(request)
      return decode(response)
    } catch (error) {
      const status = response?.status ?? (error instanceof VideoProviderError ? error.status : undefined)
      const errorCode = retryTransportCode(error)
      if (
        !isProviderRetryAllowed({
          operation: 'read',
          attempt,
          policy: retryPolicy,
          ...(status !== undefined ? { status } : {}),
          ...(errorCode ? { errorCode } : {}),
        })
      ) {
        throw error
      }

      const retryAfterMs = response
        ? parseProviderRetryAfterMs(response.headers['retry-after'], Date.now(), retryPolicy.maxRetryAfterMs)
        : undefined
      await waitForRetry(
        computeProviderRetryDelayMs({
          attempt,
          policy: retryPolicy,
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        }),
        request,
      )
    }
  }
}
