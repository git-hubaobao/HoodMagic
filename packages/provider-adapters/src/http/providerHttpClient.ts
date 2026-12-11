import {
  createProviderAbortContext,
  type ProviderExpectedContent,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type ProviderHttpResponse,
  type ProviderHttpResponseSink,
  type ProviderHttpStreamResponse,
  type ProviderStreamingHttpClient,
  ProviderTransportError,
  validateProviderContentType,
} from '@hoodmagic/video-core'

export type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export type FetchProviderHttpClientOptions = Readonly<{
  fetch?: ProviderFetch
  maxRedirects?: number
  compatibleContentTypes?: Readonly<Partial<Record<ProviderExpectedContent, readonly string[]>>>
  now?: () => number
  onDiagnostic?: (event: ProviderHttpDiagnosticEvent) => void
}>

export type ProviderHttpDiagnosticEvent = Readonly<{
  type: 'compatibility_content_type'
  correlationId: string
  status: number
  contentType: string
}>

export type ProviderHttpBodyOverride = Readonly<{
  body?: BodyInit
}>

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])
const CROSS_ORIGIN_SENSITIVE_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key'] as const
const MAX_STREAM_ERROR_BODY_BYTES = 65_536

const providerProtocolError = (
  request: ProviderHttpRequest,
  messageKey: string,
  details?: Readonly<Record<string, string | number | boolean>>,
): ProviderTransportError =>
  new ProviderTransportError({
    code: 'PROVIDER_PROTOCOL_ERROR',
    messageKey,
    retryable: false,
    correlationId: request.correlationId,
    diagnostic: { stage: 'response' },
    ...(details ? { details } : {}),
  })

const validateRequest = (request: ProviderHttpRequest): void => {
  if (request.url.protocol !== 'https:' && request.url.protocol !== 'http:') {
    throw providerProtocolError(request, 'provider.url_protocol_invalid')
  }
  if (request.url.username || request.url.password) {
    throw providerProtocolError(request, 'provider.url_credentials_forbidden')
  }
  if (!request.correlationId.trim()) {
    throw providerProtocolError(request, 'provider.correlation_id_missing')
  }
  if (!Number.isInteger(request.maxResponseBytes) || request.maxResponseBytes < 1) {
    throw providerProtocolError(request, 'provider.response_limit_invalid')
  }
  if (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0) {
    throw providerProtocolError(request, 'provider.timeout_invalid')
  }
}

const responseHeaders = (headers: Headers): Readonly<Record<string, string>> =>
  Object.fromEntries([...headers.entries()].map(([key, value]) => [key.toLowerCase(), value]))

const providerRequestId = (headers: Readonly<Record<string, string>>): string | undefined => {
  const value = headers['x-request-id'] ?? headers['request-id'] ?? headers['x-amzn-requestid'] ?? headers['trace-id']
  return value && /^[A-Za-z0-9._:-]{1,128}$/u.test(value) ? value : undefined
}

const cancelBody = async (response: Response, _request: ProviderHttpRequest): Promise<void> => {
  // A transport's cleanup promise must never extend a finished request's
  // lifetime or replace its authoritative protocol/transport failure.
  void response.body?.cancel().catch(() => undefined)
}

const cancelReader = (reader: ReadableStreamDefaultReader<Uint8Array>): void => {
  void reader.cancel().catch(() => undefined)
}

const assertBoundedContentLength = async (
  response: Response,
  request: ProviderHttpRequest,
  maximumBytes: number,
): Promise<void> => {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
    await cancelBody(response, request)
    throw providerProtocolError(request, 'provider.response_too_large', {
      maxResponseBytes: maximumBytes,
    })
  }
}

const readBoundedBody = async (
  response: Response,
  request: ProviderHttpRequest,
  maximumBytes = request.maxResponseBytes,
  onActivity?: () => void,
): Promise<Uint8Array> => {
  await assertBoundedContentLength(response, request, maximumBytes)
  if (!response.body) {
    return new Uint8Array()
  }

  const reader = response.body.getReader()
  const abortRead = (): void => cancelReader(reader)
  request.signal?.addEventListener('abort', abortRead, { once: true })
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      request.signal?.throwIfAborted()
      const result = await reader.read()
      request.signal?.throwIfAborted()
      if (result.done) {
        break
      }
      total += result.value.byteLength
      if (total > maximumBytes) {
        throw providerProtocolError(request, 'provider.response_too_large', {
          maxResponseBytes: maximumBytes,
        })
      }
      chunks.push(result.value)
      onActivity?.()
    }
  } catch (error) {
    cancelReader(reader)
    throw error
  } finally {
    request.signal?.removeEventListener('abort', abortRead)
    reader.releaseLock()
  }

  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

const streamBoundedBody = async (
  response: Response,
  request: ProviderHttpRequest,
  sink: ProviderHttpResponseSink,
  onActivity: () => void,
  onStop: () => void,
  onSinkFailure: () => void,
): Promise<number> => {
  await assertBoundedContentLength(response, request, request.maxResponseBytes)
  if (!response.body) return 0

  const reader = response.body.getReader()
  const abortRead = (): void => cancelReader(reader)
  request.signal?.addEventListener('abort', abortRead, { once: true })
  let total = 0
  try {
    while (true) {
      request.signal?.throwIfAborted()
      const result = await reader.read()
      request.signal?.throwIfAborted()
      if (result.done) break
      total += result.value.byteLength
      if (total > request.maxResponseBytes) {
        throw providerProtocolError(request, 'provider.response_too_large', {
          maxResponseBytes: request.maxResponseBytes,
        })
      }
      let instruction: Awaited<ReturnType<ProviderHttpResponseSink['write']>>
      try { instruction = await sink.write(result.value) } catch (error) { onSinkFailure(); throw error }
      if (instruction?.stop) {
        // A validated protocol terminal wins over a later timeout/cancel. This
        // is local read cleanup, not cancellation of the remote generation.
        onStop()
        // Cancellation closes the readable side immediately, but an injected
        // transport may never resolve its underlying cleanup promise. Release
        // our reader/listeners now and observe rejection without awaiting it.
        cancelReader(reader)
        break
      }
      if (instruction?.eventReceived !== false) onActivity()
    }
  } catch (error) {
    cancelReader(reader)
    throw error
  } finally {
    request.signal?.removeEventListener('abort', abortRead)
    reader.releaseLock()
  }
  return total
}

const redirectedHeaders = (headers: HeadersInit, from: URL, to: URL): HeadersInit => {
  if (from.origin === to.origin) {
    return headers
  }
  const next = new Headers(headers)
  for (const header of CROSS_ORIGIN_SENSITIVE_HEADERS) {
    next.delete(header)
  }
  return next
}

export class FetchProviderHttpClient implements ProviderHttpClient, ProviderStreamingHttpClient {
  private readonly fetchImpl: ProviderFetch
  private readonly maxRedirects: number
  private readonly compatibleContentTypes: Readonly<Partial<Record<ProviderExpectedContent, readonly string[]>>>
  private readonly now: () => number
  private readonly onDiagnostic: ((event: ProviderHttpDiagnosticEvent) => void) | undefined

  constructor(options: FetchProviderHttpClientOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.maxRedirects = options.maxRedirects ?? 3
    this.compatibleContentTypes = options.compatibleContentTypes ?? {}
    this.now = options.now ?? Date.now
    this.onDiagnostic = options.onDiagnostic
    if (!Number.isInteger(this.maxRedirects) || this.maxRedirects < 0 || this.maxRedirects > 10) {
      throw new RangeError('Provider maxRedirects must be an integer from 0 to 10.')
    }
  }

  async request(
    request: ProviderHttpRequest,
    bodyOverride: ProviderHttpBodyOverride = {},
  ): Promise<ProviderHttpResponse> {
    return this.execute(request, bodyOverride)
  }

  async stream(request: ProviderHttpRequest, sink: ProviderHttpResponseSink): Promise<ProviderHttpStreamResponse> {
    if (request.expectedContent !== 'binary') {
      try {
        await sink.abort()
      } catch {
        // The contract error remains authoritative.
      }
      throw providerProtocolError(request, 'provider.stream_content_invalid')
    }
    return this.execute(request, {}, sink)
  }

  private async execute(
    request: ProviderHttpRequest,
    bodyOverride: ProviderHttpBodyOverride,
    sink?: ProviderHttpResponseSink,
  ): Promise<ProviderHttpStreamResponse> {
    validateRequest(request)
    const startedAt = this.now()
    const abortContext = createProviderAbortContext({
      timeoutMs: request.timeoutMs,
      ...(request.timeouts ? { timeouts: request.timeouts } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    })
    let currentUrl = new URL(request.url)
    let headers: HeadersInit = request.headers ?? {}
    let sinkCompleted = false
    let sinkIoFailed = false
    let lastResponseStatus: number | undefined
    let lastRequestId: string | undefined

    try {
      for (let redirectCount = 0; ; redirectCount += 1) {
        let response: Response
        try {
          abortContext.signal.throwIfAborted()
          response = await this.fetchImpl(currentUrl.toString(), {
            method: request.method,
            headers,
            ...(bodyOverride.body !== undefined
              ? { body: bodyOverride.body }
              : request.body !== undefined
                ? { body: request.body }
                : {}),
            signal: abortContext.signal,
            redirect: 'manual',
          })
        } catch (error) {
          if (error instanceof ProviderTransportError) {
            throw error
          }
          if (abortContext.didTimeout()) {
            throw new ProviderTransportError({
              code: 'PROVIDER_TIMEOUT',
              messageKey: 'provider.request_timeout',
              diagnostic: { stage: 'request' },
              ...(abortContext.timeoutStage() ? { details: { timeoutStage: abortContext.timeoutStage()! } } : {}),
              retryable: true,
              correlationId: request.correlationId,
            })
          }
          if (request.signal?.aborted || abortContext.signal.aborted) {
            throw new ProviderTransportError({
              code: 'CANCELED',
              messageKey: 'provider.request_canceled',
              retryable: false,
              correlationId: request.correlationId,
            })
          }
          throw new ProviderTransportError({
            code: 'PROVIDER_UNAVAILABLE',
            messageKey: 'provider.network_unavailable',
            diagnostic: { stage: 'request' },
            retryable: true,
            correlationId: request.correlationId,
          })
        }

        if (REDIRECT_STATUS.has(response.status)) {
          const location = response.headers.get('location')
          if (request.method !== 'GET') {
            await cancelBody(response, request)
            throw providerProtocolError(request, 'provider.paid_redirect_forbidden', { status: response.status })
          }
          if (!location || redirectCount >= this.maxRedirects) {
            await cancelBody(response, request)
            throw providerProtocolError(request, 'provider.redirect_invalid', { status: response.status })
          }
          const nextUrl = new URL(location, currentUrl)
          if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
            await cancelBody(response, request)
            throw providerProtocolError(request, 'provider.redirect_protocol_invalid', { status: response.status })
          }
          if (
            nextUrl.username ||
            nextUrl.password ||
            (currentUrl.protocol === 'https:' && nextUrl.protocol === 'http:')
          ) {
            await cancelBody(response, request)
            throw providerProtocolError(request, 'provider.redirect_security_invalid', { status: response.status })
          }
          headers = redirectedHeaders(headers, currentUrl, nextUrl)
          currentUrl = nextUrl
          await cancelBody(response, request)
          continue
        }

        const headersRecord = responseHeaders(response.headers)
        lastResponseStatus = response.status
        lastRequestId = providerRequestId(headersRecord)
        abortContext.responseHeadersReceived()
        if (response.ok) {
          const contentType = validateProviderContentType(
            request.expectedContent,
            headersRecord['content-type'],
            this.compatibleContentTypes[request.expectedContent] ?? [],
          )
          if (!contentType.accepted) {
            await cancelBody(response, request)
            throw providerProtocolError(request, 'provider.content_type_invalid', {
              status: response.status,
              ...(contentType.normalizedContentType ? { contentType: contentType.normalizedContentType } : {}),
            })
          }
          if (contentType.compatibilityType && contentType.normalizedContentType) {
            this.onDiagnostic?.({
              type: 'compatibility_content_type',
              correlationId: request.correlationId,
              status: response.status,
              contentType: contentType.normalizedContentType,
            })
          }
        }

        let body: Uint8Array
        let streamedBytes = 0
        if (response.ok && sink) {
          const sinkOperation = async (operation: () => Promise<void>): Promise<void> => {
            try { await operation() } catch (error) { sinkIoFailed = true; throw error }
          }
          await sinkOperation(async () => { await sink.start?.({ status: response.status, headers: headersRecord }) })
          streamedBytes = await streamBoundedBody(
            response,
            { ...request, signal: abortContext.signal },
            sink,
            abortContext.streamEventReceived,
            abortContext.dispose,
            () => { sinkIoFailed = true },
          )
          await sinkOperation(() => sink.close())
          sinkCompleted = true
          body = new Uint8Array()
        } else {
          body = await readBoundedBody(
            response,
            { ...request, signal: abortContext.signal },
            response.ok ? request.maxResponseBytes : Math.min(request.maxResponseBytes, MAX_STREAM_ERROR_BODY_BYTES),
            abortContext.streamEventReceived,
          )
        }

        const requestId = providerRequestId(headersRecord)
        return {
          status: response.status,
          headers: headersRecord,
          body,
          streamedBytes,
          elapsedMs: Math.max(0, this.now() - startedAt),
          ...(requestId ? { providerRequestId: requestId } : {}),
        }
      }
    } catch (error) {
      if (error instanceof ProviderTransportError) {
        if (lastResponseStatus !== undefined) Object.assign(error, {
          diagnostic: { ...(error.diagnostic ?? { stage: 'response' as const }), httpStatus: lastResponseStatus },
          ...(lastRequestId && !error.providerRequestId ? { providerRequestId: lastRequestId } : {}),
        })
        throw error
      }
      if (abortContext.didTimeout()) {
        throw new ProviderTransportError({
          code: 'PROVIDER_TIMEOUT',
          messageKey: 'provider.request_timeout',
          diagnostic: { stage: 'request' },
          ...(abortContext.timeoutStage() ? { details: { timeoutStage: abortContext.timeoutStage()! } } : {}),
          ...(lastResponseStatus !== undefined ? { diagnostic: { stage: 'stream', httpStatus: lastResponseStatus } } : {}),
          ...(lastRequestId ? { providerRequestId: lastRequestId } : {}),
          retryable: true,
          correlationId: request.correlationId,
        })
      }
      if (request.signal?.aborted || abortContext.signal.aborted) {
        throw new ProviderTransportError({
          code: 'CANCELED',
          messageKey: 'provider.request_canceled',
          ...(lastResponseStatus !== undefined ? { diagnostic: { stage: 'stream', httpStatus: lastResponseStatus } } : {}),
          ...(lastRequestId ? { providerRequestId: lastRequestId } : {}),
          retryable: false,
          correlationId: request.correlationId,
        })
      }
      if (sinkIoFailed) {
        throw new ProviderTransportError({
          code: 'LOCAL_IO_ERROR',
          messageKey: 'provider.response_sink_failed',
          ...(lastResponseStatus !== undefined ? { diagnostic: { stage: 'stream', httpStatus: lastResponseStatus } } : {}),
          ...(lastRequestId ? { providerRequestId: lastRequestId } : {}),
          retryable: false,
          correlationId: request.correlationId,
        })
      }
      throw new ProviderTransportError({
        code: 'PROVIDER_UNAVAILABLE',
        messageKey: 'provider.response_stream_failed',
        diagnostic: { stage: 'stream', ...(lastResponseStatus !== undefined ? { httpStatus: lastResponseStatus } : {}) },
        ...(lastRequestId ? { providerRequestId: lastRequestId } : {}),
        retryable: true,
        correlationId: request.correlationId,
      })
    } finally {
      if (sink && !sinkCompleted) {
        try {
          await sink.abort()
        } catch {
          // Preserve the authoritative transport or sink error.
        }
      }
      abortContext.dispose()
    }
  }
}
