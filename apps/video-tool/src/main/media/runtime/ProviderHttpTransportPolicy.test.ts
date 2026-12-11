import { createServer } from 'node:http'

import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { Agent, fetch as undiciFetch } from 'undici'
import { describe, expect, it, vi } from 'vitest'

import { OpenAiTextProviderGateway } from '../../features/generation/text/TextProviderGateway'
import { createMainProviderHttpTransportPolicy, createPinnedProviderDispatcher } from './ProviderHttpTransportPolicy'

const request = (url: string) => ({
  method: 'GET' as const,
  url: new URL(url),
  timeoutMs: 1_000,
  correlationId: 'provider-transport-test',
  expectedContent: 'json' as const,
  maxResponseBytes: 1_024,
})

describe('MainProviderHttpTransportPolicy', () => {
  it.each(['resolve', 'reject', 'pending'] as const)(
    'releases Main body resources before %s cancellation cleanup settles, preserving its outcome',
    async (cleanup) => {
      vi.useFakeTimers()
      const caller = new AbortController()
      const removeListener = vi.spyOn(caller.signal, 'removeEventListener')
      const cleanupError = new Error('synthetic cleanup failure')
      const cancel = vi.fn(() => cleanup === 'resolve' ? Promise.resolve()
        : cleanup === 'reject' ? Promise.reject(cleanupError) : new Promise<void>(() => undefined))
      const source = new ReadableStream<Uint8Array>({ start(stream) { stream.enqueue(new Uint8Array([1])) }, cancel })
      const fetchImpl = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(source))
        .mockResolvedValueOnce(new Response(null))
      const destroy = vi.spyOn(Agent.prototype, 'destroy')
      // Leave fetchImpl unset so production creates and owns a real dispatcher.
      const policy = createMainProviderHttpTransportPolicy({ maxActiveRequests: 1 })
      try {
        const response = await policy.fetch('https://provider.example.test/first', { signal: caller.signal })
        await Promise.resolve()
        await Promise.resolve()
        expect(source.locked).toBe(true)
        expect(vi.getTimerCount()).toBe(1)
        let settled = false
        const outcome = response.body!.cancel('synthetic cancellation').then(
          () => { settled = true; return { state: 'resolved' } },
          (error: unknown) => { settled = true; return { state: 'rejected', error } },
        )
        expect(cancel).toHaveBeenCalledExactlyOnceWith('synthetic cancellation')
        expect.soft(source.locked).toBe(false)
        expect.soft(vi.getTimerCount()).toBe(0)
        expect.soft(removeListener).toHaveBeenCalledWith('abort', expect.any(Function))
        // Undici's promise overload delegates to destroy(error, callback).
        expect.soft(destroy.mock.calls.filter(args => Array.from(args).length === 0)).toHaveLength(1)
        await expect(policy.fetch('https://provider.example.test/next')).resolves.toBeInstanceOf(Response)
        expect(fetchImpl).toHaveBeenCalledTimes(2)
        if (cleanup === 'pending') {
          await Promise.resolve()
          expect(settled).toBe(false)
        } else await expect(outcome).resolves.toEqual(cleanup === 'resolve'
          ? { state: 'resolved' } : { state: 'rejected', error: cleanupError })
      } finally {
        await policy.dispose()
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.restoreAllMocks()
      }
    },
  )

  it.each(['reject', 'pending'] as const)(
    'releases Main leases for a completed Responses terminal when native body cleanup is %s',
    async (cleanup) => {
      vi.useFakeTimers()
      const cancel = vi.fn(() => cleanup === 'reject' ? Promise.reject(new Error('synthetic cleanup failure'))
        : new Promise<void>(() => undefined))
      const source = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode('data: {"type":"response.completed","response":{"status":"completed","output_text":"saved answer"}}\n\n'))
        },
        cancel,
      })
      const fetchImpl = vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(source, { headers: { 'content-type': 'text/event-stream' } }))
        .mockResolvedValueOnce(new Response(null))
      const destroy = vi.spyOn(Agent.prototype, 'destroy')
      const policy = createMainProviderHttpTransportPolicy({ maxActiveRequests: 1 })
      const gateway = new OpenAiTextProviderGateway({
        httpClient: new FetchProviderHttpClient({ fetch: policy.fetch }),
        resolveBinding: async () => ({ baseUrl: 'https://provider.example.test', apiKey: 'fixture-only',
          accountScope: 'fixture', capabilities: { protocol: 'responses', tokenParameter: 'max_output_tokens', supportsTemperature: false } }),
      })
      const caller = new AbortController()
      try {
        await expect(gateway.generate({
          runId: 'main-terminal-cleanup', providerId: 'profile', model: 'fixture-model',
          runtimeBinding: { modelConfigId: 'model-config', providerProfileId: 'profile', providerConnectionId: 'connection',
            adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'fixture-model' },
          messages: [{ role: 'user', content: 'Return a synthetic answer.' }], maxTokens: 16, effectiveConfiguration: {},
        }, caller.signal)).resolves.toMatchObject({ text: 'saved answer' })
        expect(cancel).toHaveBeenCalledOnce()
        expect(source.locked).toBe(false)
        expect(vi.getTimerCount()).toBe(0)
        expect(destroy.mock.calls.filter(args => Array.from(args).length === 0)).toHaveLength(1)
        expect(caller.signal.aborted).toBe(false)
        expect(fetchImpl).toHaveBeenCalledOnce()
        await expect(policy.fetch('https://provider.example.test/next')).resolves.toBeInstanceOf(Response)
      } finally {
        await policy.dispose()
        vi.clearAllTimers()
        vi.useRealTimers()
        vi.restoreAllMocks()
      }
    },
  )

  it.each(['eof', 'error'] as const)('retains an active media body until %s and then releases its reader and lease', async (ending) => {
    vi.useFakeTimers()
    let nativeBody!: ReadableStreamDefaultController<Uint8Array>
    const source = new ReadableStream<Uint8Array>({ start(stream) {
      nativeBody = stream
      stream.enqueue(new Uint8Array([1, 2]))
    } })
    const fetchImpl = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(source, { headers: { 'content-type': 'audio/wav' } }))
      .mockResolvedValueOnce(new Response(null))
    const destroy = vi.spyOn(Agent.prototype, 'destroy')
    const policy = createMainProviderHttpTransportPolicy({ maxActiveRequests: 1 })
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      const response = await policy.fetch('https://provider.example.test/media')
      reader = response.body!.getReader()
      await expect(reader.read()).resolves.toEqual({ done: false, value: new Uint8Array([1, 2]) })
      expect(vi.getTimerCount()).toBe(1)
      expect(destroy).not.toHaveBeenCalled()
      await expect(policy.fetch('https://provider.example.test/too-soon')).rejects.toMatchObject({ messageKey: 'network_capacity' })
      if (ending === 'eof') {
        nativeBody.enqueue(new Uint8Array([3]))
        nativeBody.close()
        await expect(reader.read()).resolves.toEqual({ done: false, value: new Uint8Array([3]) })
        await expect(reader.read()).resolves.toEqual({ done: true, value: undefined })
      } else {
        nativeBody.error(new Error('private native body detail'))
        const failure = await reader.read().catch((error: unknown) => error)
        expect(failure).toMatchObject({ messageKey: 'network_connection' })
        expect(JSON.stringify(failure)).not.toContain('private')
      }
      expect(source.locked).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
      expect(destroy.mock.calls.filter(args => Array.from(args).length === 0)).toHaveLength(1)
      await expect(policy.fetch('https://provider.example.test/next')).resolves.toBeInstanceOf(Response)
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    } finally {
      reader?.releaseLock()
      await policy.dispose()
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('uses an all-address DNS reply when pinning an approved provider socket', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('pinned')
    })
    await new Promise<void>((resolvePromise, rejectPromise) => {
      server.once('error', rejectPromise)
      server.listen(0, '127.0.0.1', () => resolvePromise())
    })
    const serverAddress = server.address()
    if (!serverAddress || typeof serverAddress === 'string')
      throw new Error('Pinned test server did not bind a TCP port.')
    const dispatcher = createPinnedProviderDispatcher({ address: '127.0.0.1', family: 4 })

    try {
      const response = await undiciFetch(`http://provider.example.test:${serverAddress.port}/health`, {
        dispatcher,
        redirect: 'manual',
      })
      expect(response.status).toBe(200)
      await expect(response.text()).resolves.toBe('pinned')
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolvePromise, rejectPromise) => {
        server.close((error) => (error ? rejectPromise(error) : resolvePromise()))
      })
    }
  })

  it('rejects non-HTTPS, literal private, and DNS-private provider targets before fetch', async () => {
    const fetchImpl = vi.fn()
    const policy = createMainProviderHttpTransportPolicy({
      fetchImpl: fetchImpl as never,
      lookup: async () => [{ address: '10.0.0.8', family: 4 }],
    })

    await expect(policy.fetch('http://provider.example.test', {})).rejects.toThrow('provider_transport_target_invalid')
    await expect(policy.fetch('https://127.0.0.1:9443', {})).rejects.toThrow('provider_transport_target_forbidden')
    await expect(policy.fetch('https://provider.example.test', {})).rejects.toThrow(
      'provider_transport_target_forbidden',
    )
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('revalidates every manual redirect target before issuing a follow-up request', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://127.0.0.1/private' },
        }),
    )
    const policy = createMainProviderHttpTransportPolicy({
      fetchImpl,
      lookup: async () => [{ address: '1.1.1.1', family: 4 }],
    })
    const client = new FetchProviderHttpClient({ fetch: policy.fetch })

    await expect(client.request(request('https://provider.example.test/start'))).rejects.toMatchObject({
      messageKey: 'provider_transport_target_forbidden',
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('allows a project-owned fake-provider loopback endpoint only when explicitly enabled', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    )
    const policy = createMainProviderHttpTransportPolicy({
      allowLoopback: true,
      fetchImpl,
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    })

    await expect(policy.fetch('https://localhost:9443/api', {})).resolves.toBeInstanceOf(Response)
    expect(fetchImpl).toHaveBeenCalledOnce()
  })
})
