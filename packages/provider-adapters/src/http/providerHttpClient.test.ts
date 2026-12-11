import { createServer, type RequestListener, type Server } from 'node:http'

import { type ProviderHttpRequest, type ProviderHttpResponseSink, ProviderTransportError } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FetchProviderHttpClient } from './providerHttpClient'

const servers: Server[] = []

const listen = async (handler: RequestListener): Promise<URL> => {
  const server = createServer((incoming, response) => {
    // Short-lived fixtures opt out of pooling so teardown can drain canceled client work before releasing the server.
    response.setHeader('Connection', 'close')
    handler(incoming, response)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Expected a TCP test server address.')
  }
  return new URL(`http://127.0.0.1:${address.port}/`)
}

const closeServer = async (server: Server): Promise<void> => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve())
  })
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeServer))
})

const request = (url: URL, overrides: Partial<ProviderHttpRequest> = {}): ProviderHttpRequest => ({
  method: 'GET',
  url,
  timeoutMs: 1_000,
  correlationId: 'provider-http-test',
  expectedContent: 'json',
  maxResponseBytes: 1_024,
  ...overrides,
})

describe('FetchProviderHttpClient', () => {
  it.each(['reject', 'pending'] as const)('closes a validated terminal normally when reader cleanup is %s', async (cleanup) => {
    const controller = new AbortController()
    const cancel = vi.fn(() => cleanup === 'reject' ? Promise.reject(new Error('cleanup only')) : new Promise<void>(() => undefined))
    const close = vi.fn(async () => { controller.abort() })
    const abort = vi.fn(async () => undefined)
    const source = new ReadableStream<Uint8Array>({
      start(stream) { stream.enqueue(new Uint8Array([1])) }, cancel,
    })
    const client = new FetchProviderHttpClient({ fetch: async () => new Response(source, { headers: { 'content-type': 'text/event-stream' } }) })
    const result = await client.stream(request(new URL('https://provider.example/v1/test'), {
      expectedContent: 'binary', signal: controller.signal,
    }), { write: async () => ({ stop: true }), close, abort })
    expect(result.streamedBytes).toBe(1)
    expect(cancel).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(abort).not.toHaveBeenCalled()
    expect(source.locked).toBe(false)
  })

  it('keeps a reader disconnect distinct from a local sink write failure', async () => {
    const abort = vi.fn(async () => undefined)
    const client = new FetchProviderHttpClient({ fetch: async () => new Response(new ReadableStream({
      start(stream) { stream.enqueue(new Uint8Array([1])); queueMicrotask(() => stream.error(new Error('private network detail'))) },
    }), { headers: { 'content-type': 'text/event-stream', 'x-request-id': 'disconnect-fixture' } }) })
    const failure = await client.stream(request(new URL('https://provider.example/v1/test'), { expectedContent: 'binary' }), {
      write: async () => undefined, close: async () => undefined, abort,
    }).catch((error) => error)
    expect(failure).toMatchObject({ code: 'PROVIDER_UNAVAILABLE', diagnostic: { stage: 'stream', httpStatus: 200 }, providerRequestId: 'disconnect-fixture' })
    expect(JSON.stringify(failure)).not.toContain('private')
    expect(abort).toHaveBeenCalledOnce()
  })

  it.each(['declared_size', 'actual_size', 'sink_write', 'caller_abort', 'timeout'] as const)(
    'releases an unfinished reader for %s even when transport cleanup never settles', async (failure) => {
      const caller = new AbortController()
      const cancel = vi.fn(() => new Promise<void>(() => undefined))
      const source = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new Uint8Array([1, 2])) }, cancel })
      const client = new FetchProviderHttpClient({ fetch: async () => new Response(source, {
        headers: { 'content-type': 'text/event-stream', ...(failure === 'declared_size' ? { 'content-length': '20' } : {}) },
      }) })
      const abort = vi.fn(async () => undefined)
      const close = vi.fn(async () => undefined)
      const result = await client.stream(request(new URL('https://provider.example/v1/test'), {
        expectedContent: 'binary', maxResponseBytes: failure === 'declared_size' || failure === 'actual_size' ? 1 : 100,
        timeoutMs: failure === 'timeout' ? 25 : 1_000, signal: caller.signal,
      }), {
        write: async () => {
          if (failure === 'sink_write') throw new Error('private sink details')
          if (failure === 'caller_abort') caller.abort()
        }, close, abort,
      }).catch((error) => error)
      const code = failure === 'sink_write' ? 'LOCAL_IO_ERROR' : failure === 'caller_abort' ? 'CANCELED' : failure === 'timeout' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_PROTOCOL_ERROR'
      expect(result).toMatchObject({ code })
      expect(cancel).toHaveBeenCalledOnce()
      expect(source.locked).toBe(false)
      expect(abort).toHaveBeenCalledOnce()
      expect(close).not.toHaveBeenCalled()
    },
  )

  it('releases a buffered JSON body after a size failure without waiting for transport cleanup', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => undefined))
    const source = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new Uint8Array([1, 2])) }, cancel })
    const client = new FetchProviderHttpClient({ fetch: async () => new Response(source, { headers: { 'content-type': 'application/json' } }) })
    await expect(client.request(request(new URL('https://provider.example/v1/test'), { maxResponseBytes: 1 }))).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR', messageKey: 'provider.response_too_large',
    })
    expect(cancel).toHaveBeenCalledOnce()
    expect(source.locked).toBe(false)
  })

  it('drains canceled fixture connections before teardown without force-closing them', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': '10000',
      })
      response.end(Buffer.alloc(10_000))
    })
    const server = servers.pop()
    if (!server) {
      throw new Error('Expected a TCP test server.')
    }
    const closeAllConnections = vi.spyOn(server, 'closeAllConnections')
    const client = new FetchProviderHttpClient()
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => undefined,
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }

    try {
      await expect(
        client.stream(
          request(endpoint, {
            expectedContent: 'binary',
            maxResponseBytes: 32,
          }),
          sink,
        ),
      ).rejects.toMatchObject({
        code: 'PROVIDER_PROTOCOL_ERROR',
        messageKey: 'provider.response_too_large',
      })
    } finally {
      await closeServer(server)
    }

    expect(aborted).toBe(1)
    expect(closeAllConnections).not.toHaveBeenCalled()
  })

  it('streams a successful binary body to the sink without retaining it in memory', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      response.write(Buffer.from([0x49, 0x44, 0x33]))
      response.end(Buffer.from([0x03, 0x00, 0x00]))
    })
    const chunks: Uint8Array[] = []
    const lifecycle: string[] = []
    let closed = 0
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      start: async (head) => {
        lifecycle.push(`start:${head.status}:${head.headers['content-type']}`)
      },
      write: async (chunk) => {
        lifecycle.push('write')
        chunks.push(chunk.slice())
      },
      close: async () => {
        lifecycle.push('close')
        closed += 1
      },
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    const result = await client.stream(
      request(endpoint, {
        expectedContent: 'binary',
        maxResponseBytes: 64,
      }),
      sink,
    )

    expect(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))).toEqual(
      Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]),
    )
    expect(result).toMatchObject({ status: 200, streamedBytes: 6 })
    expect(result.body).toHaveLength(0)
    expect(lifecycle[0]).toBe('start:200:audio/mpeg')
    expect(lifecycle.at(-1)).toBe('close')
    expect(lifecycle.slice(1, -1).length).toBeGreaterThan(0)
    expect(lifecycle.slice(1, -1).every((step) => step === 'write')).toBe(true)
    expect(closed).toBe(1)
    expect(aborted).toBe(0)
  })

  it('rejects a successful HTML error page before writing any streamed output', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<html>upstream error</html>')
    })
    const writes: Uint8Array[] = []
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async (chunk) => {
        writes.push(chunk.slice())
      },
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
          maxResponseBytes: 64,
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.content_type_invalid',
    })
    expect(writes).toEqual([])
    expect(aborted).toBe(1)
  })

  it('aborts the stream sink when declared response size exceeds the bound', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': '10000',
      })
      response.end(Buffer.alloc(10_000))
    })
    let writes = 0
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => {
        writes += 1
      },
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
          maxResponseBytes: 32,
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.response_too_large',
    })
    expect(writes).toBe(0)
    expect(aborted).toBe(1)
  })

  it('maps stream sink write failures to a non-retryable local IO error', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      response.end(Buffer.from([0x49, 0x44, 0x33]))
    })
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => {
        throw new Error('disk path and prompt must not escape')
      },
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    const error = await client
      .stream(
        request(endpoint, {
          expectedContent: 'binary',
        }),
        sink,
      )
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'LOCAL_IO_ERROR',
      messageKey: 'provider.response_sink_failed',
      retryable: false,
    })
    expect(JSON.stringify(error)).not.toContain('disk path')
    expect(aborted).toBe(1)
  })

  it('maps stream sink close failures to local IO and removes the incomplete sink state', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      response.end(Buffer.from([0x49, 0x44, 0x33]))
    })
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => undefined,
      close: async () => {
        throw new Error('fsync failed')
      },
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      code: 'LOCAL_IO_ERROR',
      messageKey: 'provider.response_sink_failed',
    })
    expect(aborted).toBe(1)
  })

  it('cancels an in-progress binary stream and aborts its incomplete sink', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      response.write(Buffer.from([0x49, 0x44, 0x33]))
    })
    const controller = new AbortController()
    let writes = 0
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => {
        writes += 1
        controller.abort()
      },
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
          signal: controller.signal,
          timeoutMs: 5_000,
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      code: 'CANCELED',
      retryable: false,
    })
    expect(writes).toBe(1)
    expect(aborted).toBe(1)
  })

  it('times out a stalled binary body and aborts its incomplete sink', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      response.write(Buffer.from([0x49, 0x44, 0x33]))
    })
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => undefined,
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
          timeoutMs: 20,
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    })
    expect(aborted).toBe(1)
  })

  it('keeps a bounded non-success body in memory and aborts the unused sink', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(429, { 'Content-Type': 'application/json' })
      response.end('{"error":"rate limited"}')
    })
    let writes = 0
    let closed = 0
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => {
        writes += 1
      },
      close: async () => {
        closed += 1
      },
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    const result = await client.stream(
      request(endpoint, {
        expectedContent: 'binary',
        maxResponseBytes: 1_000_000,
      }),
      sink,
    )

    expect(result.status).toBe(429)
    expect(new TextDecoder().decode(result.body)).toBe('{"error":"rate limited"}')
    expect(result.streamedBytes).toBe(0)
    expect(writes).toBe(0)
    expect(closed).toBe(0)
    expect(aborted).toBe(1)
  })

  it('caps non-success stream bodies independently from the binary response limit', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(500, {
        'Content-Type': 'application/json',
        'Content-Length': '70000',
      })
      // Match the advertised body length: this tests size rejection, not premature socket closure.
      response.end(JSON.stringify('a'.repeat(69_998)))
    })
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => undefined,
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient()

    await expect(
      client.stream(
        request(endpoint, {
          expectedContent: 'binary',
          maxResponseBytes: 1_000_000,
        }),
        sink,
      ),
    ).rejects.toMatchObject({
      messageKey: 'provider.response_too_large',
      details: { maxResponseBytes: 65_536 },
    })
    expect(aborted).toBe(1)
  })

  it('rejects streaming through a non-binary request and aborts the supplied sink', async () => {
    let aborted = 0
    const sink: ProviderHttpResponseSink = {
      write: async () => undefined,
      close: async () => undefined,
      abort: async () => {
        aborted += 1
      },
    }
    const client = new FetchProviderHttpClient({
      fetch: async () => {
        throw new Error('fetch must not run')
      },
    })

    await expect(client.stream(request(new URL('https://provider.example/v1/test')), sink)).rejects.toMatchObject({
      messageKey: 'provider.stream_content_invalid',
    })
    expect(aborted).toBe(1)
  })

  it('streams and rejects a response as soon as it exceeds maxResponseBytes', async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"data":"'))
        controller.enqueue(encoder.encode('0123456789'))
        controller.close()
      },
    })
    const client = new FetchProviderHttpClient({
      fetch: async () =>
        new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    })

    await expect(
      client.request(request(new URL('https://provider.example/v1/test'), { maxResponseBytes: 12 })),
    ).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.response_too_large',
      correlationId: 'provider-http-test',
    })
  })

  it('rejects an oversized Content-Length without exposing response bytes', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': '10000',
      })
      response.end(JSON.stringify('a'.repeat(9_998)))
    })
    const client = new FetchProviderHttpClient()

    const error = await client.request(request(endpoint, { maxResponseBytes: 8 })).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ProviderTransportError)
    expect(error).toMatchObject({ messageKey: 'provider.response_too_large' })
    expect(JSON.stringify(error)).not.toContain('10000')
  })

  it('rejects a 200 HTML response when JSON is required', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<html>not json</html>')
    })
    const client = new FetchProviderHttpClient()

    await expect(client.request(request(endpoint))).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.content_type_invalid',
      details: { status: 200, contentType: 'text/html' },
    })
  })

  it('follows a bounded GET redirect and strips Authorization across origins', async () => {
    let redirectedAuthorization: string | undefined
    const target = await listen((incoming, response) => {
      redirectedAuthorization = incoming.headers.authorization
      response.writeHead(200, { 'Content-Type': 'application/json', 'X-Request-Id': 'request-123' })
      response.end('{"ok":true}')
    })
    const source = await listen((_incoming, response) => {
      response.writeHead(302, { Location: target.toString() })
      response.end()
    })
    const client = new FetchProviderHttpClient()

    const result = await client.request(request(source, { headers: { Authorization: 'Bearer must-not-cross-origin' } }))

    expect(redirectedAuthorization).toBeUndefined()
    expect(new TextDecoder().decode(result.body)).toBe('{"ok":true}')
    expect(result.providerRequestId).toBe('request-123')
  })

  it('does not replay a paid POST through a redirect', async () => {
    let targetCalls = 0
    const target = await listen((_incoming, response) => {
      targetCalls += 1
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end('{"accepted":true}')
    })
    const source = await listen((_incoming, response) => {
      response.writeHead(307, { Location: target.toString() })
      response.end()
    })
    const client = new FetchProviderHttpClient()

    await expect(client.request(request(source, { method: 'POST', body: '{"prompt":"paid"}' }))).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.paid_redirect_forbidden',
    })
    expect(targetCalls).toBe(0)
  })

  it('aborts a stalled socket at the request timeout', async () => {
    let notifyRequestStarted: (() => void) | undefined
    const requestStarted = new Promise<void>((resolve) => {
      notifyRequestStarted = resolve
    })
    const endpoint = await listen(() => {
      notifyRequestStarted?.()
    })
    const client = new FetchProviderHttpClient()
    const pending = client.request(request(endpoint, { timeoutMs: 250 }))

    await requestStarted
    await expect(pending).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    })
  })

  it('classifies a timeout-originated fetch abort as PROVIDER_TIMEOUT', async () => {
    const client = new FetchProviderHttpClient({
      fetch: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
        }),
    })

    await expect(
      client.request(request(new URL('https://provider.example/v1/tasks'), { timeoutMs: 20 })),
    ).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    })
  })

  it('preserves caller cancellation when it wins the timeout race', async () => {
    const endpoint = await listen(() => undefined)
    const controller = new AbortController()
    const client = new FetchProviderHttpClient()
    const pending = client.request(request(endpoint, { signal: controller.signal, timeoutMs: 5_000 }))
    const assertion = expect(pending).rejects.toMatchObject({ code: 'CANCELED', retryable: false })

    controller.abort()

    await assertion
  })

  it('maps a transport exception without retaining its message or credentials', async () => {
    const client = new FetchProviderHttpClient({
      fetch: async () => {
        throw new Error('Authorization: Bearer transport-secret')
      },
    })

    const error = await client
      .request(request(new URL('https://provider.example/v1/tasks')))
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      messageKey: 'provider.network_unavailable',
    })
    expect(JSON.stringify(error)).not.toContain('transport-secret')
    expect(JSON.stringify(error)).not.toContain('Authorization')
  })

  it('allows only explicitly configured compatible JSON content types', async () => {
    const endpoint = await listen((_incoming, response) => {
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.end('{"ok":true}')
    })
    const strictClient = new FetchProviderHttpClient()
    const diagnostics: unknown[] = []
    const compatibleClient = new FetchProviderHttpClient({
      compatibleContentTypes: { json: ['text/plain'] },
      onDiagnostic: (event) => diagnostics.push(event),
    })

    await expect(strictClient.request(request(endpoint))).rejects.toMatchObject({
      messageKey: 'provider.content_type_invalid',
    })
    await expect(compatibleClient.request(request(endpoint))).resolves.toMatchObject({ status: 200 })
    expect(diagnostics).toEqual([
      {
        type: 'compatibility_content_type',
        correlationId: 'provider-http-test',
        status: 200,
        contentType: 'text/plain',
      },
    ])
  })
})
