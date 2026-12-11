import { randomUUID } from 'node:crypto'

import { createProviderAbortContext, type ProviderHttpResponse, ProviderTransportError } from '@hoodmagic/video-core'
import { FetchProviderHttpClient, type ProviderFetch } from '../http/providerHttpClient'
import { BoundedImageSseDecoder, type ImageSseEvent, imageStreamProtocolError } from './boundedSse'
import { Image2AdapterError } from './types'

export type Image2TransportOptions = Readonly<{
  fetch?: ProviderFetch
  signal?: AbortSignal
  timeoutMs?: number
  maxResponseBytes?: number
  maxStreamEventBytes?: number
  maxStreamEvents?: number
}>

const DEFAULT_IMAGE2_TIMEOUT_MS = 60_000
const DEFAULT_IMAGE2_MAX_RESPONSE_BYTES = 128 * 1024 * 1024

export const requestImage2Json = async (
  endpoint: string,
  init: RequestInit,
  options: Image2TransportOptions,
): Promise<ProviderHttpResponse> => {
  const client = new FetchProviderHttpClient(options.fetch ? { fetch: options.fetch } : {})
  const headers =
    init.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)
      ? { ...init.headers }
      : Object.fromEntries(new Headers(init.headers).entries())
  const body = init.body
  const requestBody = typeof body === 'string' || body instanceof Uint8Array ? body : undefined

  return client.request(
    {
      method: 'POST',
      url: new URL(endpoint),
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      timeoutMs: options.timeoutMs ?? DEFAULT_IMAGE2_TIMEOUT_MS,
      ...(options.signal ? { signal: options.signal } : {}),
      correlationId: `image2-${randomUUID()}`,
      expectedContent: 'json',
      maxResponseBytes: options.maxResponseBytes ?? DEFAULT_IMAGE2_MAX_RESPONSE_BYTES,
    },
    body !== undefined && body !== null && requestBody === undefined ? { body } : {},
  )
}

/** Await even non-cooperative fetch/reader/callback implementations without losing local cancellation. */
const withStreamAbort = async <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) {
    void promise.catch(() => undefined)
    signal.throwIfAborted()
  }
  let abort: (() => void) | undefined
  const canceled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([promise, canceled])
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
  }
}

export const requestImage2Stream = async (
  endpoint: string,
  init: RequestInit,
  options: Image2TransportOptions,
  onEvent: (event: ImageSseEvent) => Promise<void>,
): Promise<ProviderHttpResponse> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_IMAGE2_TIMEOUT_MS
  const maxBytes = options.maxResponseBytes ?? DEFAULT_IMAGE2_MAX_RESPONSE_BYTES
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw imageStreamProtocolError('Image stream transport limits are invalid.')
  const decoder = new BoundedImageSseDecoder(
    onEvent,
    options.maxStreamEventBytes ?? Math.min(maxBytes, 32 * 1024 * 1024),
    options.maxStreamEvents,
  )
  const abortContext = createProviderAbortContext({ timeoutMs, ...(options.signal ? { signal: options.signal } : {}) })
  const correlationId = `image2-${randomUUID()}`
  const startedAt = Date.now()
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let completed = false
  try {
    abortContext.signal.throwIfAborted()
    const pendingResponse = (options.fetch ?? globalThis.fetch)(endpoint, {
      ...init,
      redirect: 'error',
      signal: abortContext.signal,
    })
    // If fetch ignores cancellation, still dispose any late response body without reading it.
    void pendingResponse.then(
      (response) => {
        if (abortContext.signal.aborted) void response.body?.cancel().catch(() => undefined)
      },
      () => undefined,
    )
    const response = await withStreamAbort(pendingResponse, abortContext.signal)
    const headers = Object.fromEntries(
      [...response.headers.entries()].map(([key, value]) => [key.toLowerCase(), value]),
    )
    const status = response.status
    const limit = response.ok ? maxBytes : Math.min(maxBytes, 65_536)
    const invalid =
      response.redirected ||
      (status >= 300 && status < 400) ||
      (response.ok && headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'text/event-stream')
    if (invalid || Number(headers['content-length']) > limit) {
      void response.body?.cancel().catch(() => undefined)
      throw imageStreamProtocolError()
    }
    if (!response.body) throw imageStreamProtocolError()
    reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let totalBytes = 0
    while (true) {
      const next = await withStreamAbort(reader.read(), abortContext.signal)
      if (next.done) break
      totalBytes += next.value.byteLength
      if (totalBytes > limit)
        throw imageStreamProtocolError('Image stream exceeded its response byte limit; upstream acceptance is unknown.')
      if (response.ok) await withStreamAbort(decoder.write(next.value), abortContext.signal)
      else chunks.push(next.value)
    }
    abortContext.signal.throwIfAborted()
    if (response.ok) decoder.finish()
    const body = new Uint8Array(response.ok ? 0 : totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
    }
    completed = true
    return { status, headers, body, elapsedMs: Math.max(0, Date.now() - startedAt) }
  } catch (error) {
    if (abortContext.didTimeout() || options.signal?.aborted || abortContext.signal.aborted) {
      throw new ProviderTransportError({
        code: abortContext.didTimeout() ? 'PROVIDER_TIMEOUT' : 'CANCELED',
        messageKey: 'provider.image_stream_interrupted',
        correlationId,
        retryable: false,
      })
    }
    if (error instanceof Image2AdapterError || error instanceof ProviderTransportError) throw error
    throw new ProviderTransportError({
      code: 'PROVIDER_UNAVAILABLE',
      messageKey: 'provider.image_stream_failed',
      correlationId,
      retryable: false,
    })
  } finally {
    if (!completed) {
      decoder.abort()
      void reader?.cancel().catch(() => undefined)
    }
    reader?.releaseLock()
    abortContext.dispose()
  }
}
