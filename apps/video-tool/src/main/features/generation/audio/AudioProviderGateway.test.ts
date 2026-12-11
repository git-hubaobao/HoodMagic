import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Agent } from 'undici'

import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import {
  type AudioAdapterModelConfig,
  type AudioProviderExecutionInput,
  audioAdapterModelFromRuntimeBinding,
  VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
} from './AudioProviderAdapter'
import { DoubaoSeedAudioAdapter } from './AudioProviderGateway'
import { publishVoiceResources } from './VoiceResourceCatalog'

const MP3_BYTES = new Uint8Array([
  0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xfb, 0x90, 0x64, 0x00, 0x00,
])

const servers: ReturnType<typeof createServer>[] = []
const fixtureAgents: Agent[] = []

afterEach(async () => {
  await Promise.all(fixtureAgents.splice(0).map((agent) => agent.destroy()))
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

const listen = async (
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  hostname: 'localhost' | '127.0.0.1' = 'localhost',
): Promise<string> => {
  const server = createServer(handler)
  servers.push(server)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Audio adapter fixture address is unavailable.')
  return `https://${hostname}:${address.port}/api/v3/tts/create`
}

const transportToFixture = (baseUrl: string, requestedUrls: string[]): FetchProviderHttpClient => {
  // Each ephemeral fixture owns its HTTP connections. A later fixture may reuse
  // the same Windows port; it must not inherit a closed global fetch keep-alive
  // socket from a previous test. This changes only fixture transport ownership.
  const dispatcher = new Agent({ connections: 1, pipelining: 0 })
  fixtureAgents.push(dispatcher)
  return new FetchProviderHttpClient({
    fetch: async (source, init) => {
      requestedUrls.push(typeof source === 'string' ? source : source instanceof URL ? source.toString() : source.url)
      const request: RequestInit & { dispatcher: Agent } = { ...init, dispatcher }
      return globalThis.fetch(baseUrl.replace(/^https:/u, 'http:'), request)
    },
  })
}

const binding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'seed-audio-model',
  providerProfileId: 'volcengine-profile',
  providerConnectionId: 'seed-audio-connection',
  adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'seed-audio-1.0',
  endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
  endpointConfig: {},
  credentials: { apiKey: 'test-secret' },
  capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
  capabilityValues: {
    operation: 'audio_generation',
    maxInputChars: 3_000,
    maxOutputDurationSeconds: 120,
    maxImageReferences: 1,
    maxAudioReferences: 3,
    allowsMixedReferences: false,
  },
  ...overrides,
})

const model = (): AudioAdapterModelConfig => audioAdapterModelFromRuntimeBinding(binding())

const execution = (
  configured = model(),
  parameterState: Readonly<Record<string, unknown>> = {
    schemaId: 'volcengine_seed_audio_v1',
    values: {
      format: 'mp3',
      sampleRate: 44100,
      speechRate: 0,
      loudnessRate: 0,
      pitchRate: 0,
      enableSubtitle: false,
    },
  },
  references: readonly Readonly<Record<string, unknown>>[] = [],
): AudioProviderExecutionInput => ({
  model: configured,
  binding: binding({
    modelConfigId: configured.id,
    providerConnectionId: configured.providerConnectionId,
  }),
  requestId: 'run-audio-1',
  workflowId: 'workflow-audio-1',
  input: {
    prompt: 'Compose a durable audio snapshot.',
    parameterState,
    references,
  },
  signal: new AbortController().signal,
})

describe('V5 Volcengine Seed Audio adapter', () => {
  it.each([
    [401, 'AUTH_INVALID', 'audio.provider_rejected'],
    [403, 'MODEL_UNAVAILABLE', 'audio_provider_permission_denied'],
  ] as const)('keeps HTTP %i diagnostic distinct and redacted', async (status, code, messageKey) => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({
      status,
      headers: { 'content-type': 'application/json', 'x-tt-logid': 'trace-safe' },
      body: new TextEncoder().encode('{"message":"test-secret"}'),
      elapsedMs: 1,
    }))
    const error = await new DoubaoSeedAudioAdapter({ httpClient: { request } })
      .execute(execution())
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code, messageKey, retryable: false, providerRequestId: 'trace-safe' })
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error)).not.toContain('test-secret')
  })

  it('sends one redaction-safe POST with X-Api-Key and canonical audio reference order', async () => {
    const responseAudio = Buffer.from(MP3_BYTES).toString('base64')
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({
      status: 200,
      headers: { 'content-type': 'application/json', 'x-tt-logid': 'doubao-request-1' },
      body: new TextEncoder().encode(JSON.stringify({ code: 0, audio: responseAudio, duration: 1 })),
      elapsedMs: 1,
    }))
    const resolveReferences = vi.fn(async () => [
      {
        id: 'audio-1',
        mediaKind: 'audio' as const,
        format: 'mp3' as const,
        mimeType: 'audio/mpeg' as const,
        sizeBytes: 3,
        durationMs: 1,
        transport: { kind: 'base64' as const, data: Buffer.from([1, 2, 3]).toString('base64') },
      },
    ])
    const adapter = new DoubaoSeedAudioAdapter({
      httpClient: { request },
      resolveReferences,
    })

    const result = await adapter.execute(
      execution(undefined, undefined, [
        {
          source: { kind: 'asset', assetId: 'audio-asset-1' },
          mediaKind: 'audio',
          order: 0,
        },
      ]),
    )

    expect(request).toHaveBeenCalledTimes(1)
    const requestInput = request.mock.calls[0]?.[0]
    expect(requestInput?.headers).toMatchObject({
      'X-Api-Key': 'test-secret',
      'X-Api-Request-Id': 'run-audio-1',
    })
    expect(JSON.parse(String(requestInput?.body))).toMatchObject({
      model: 'seed-audio-1.0',
      text_prompt: 'Compose a durable audio snapshot.\n@音频1',
      references: [{ audio_data: Buffer.from([1, 2, 3]).toString('base64') }],
      audio_config: { format: 'mp3', sample_rate: 44100 },
    })
    expect(result).toMatchObject({
      mode: 'immediate',
      contentType: 'audio/mpeg',
      providerRequestId: 'doubao-request-1',
    })
    expect(JSON.stringify(result)).not.toContain('test-secret')
  })

  it('uses a Main-verified custom Seed Audio base URL while preserving its relay prefix', async () => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ code: 0, audio: Buffer.from(MP3_BYTES).toString('base64') })),
      elapsedMs: 1,
    }))
    const adapter = new DoubaoSeedAudioAdapter({ httpClient: { request } })
    await adapter.execute({
      ...execution(),
      binding: binding({
        endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
        endpointConfig: { baseUrl: 'https://provider.example.test/gateway/v1' },
      }),
    })
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: new URL('https://provider.example.test/gateway/api/v3/tts/create'),
      }),
    )
  })

  it('rejects a Seed Audio binding with an unreviewed endpoint schema before the provider call', async () => {
    const request = vi.fn<ProviderHttpClient['request']>()
    const adapter = new DoubaoSeedAudioAdapter({ httpClient: { request } })
    await expect(
      adapter.execute({
        ...execution(),
        binding: binding({ endpointSchemaId: 'endpoint.unreviewed.v1' }),
      }),
    ).rejects.toThrow('does not match the prepared V5 model')
    expect(request).not.toHaveBeenCalled()
  })

  it('selects legacy two-header auth only for an explicitly bound legacy connection', async () => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ audio: Buffer.from(MP3_BYTES).toString('base64') })),
      elapsedMs: 1,
    }))
    const adapter = new DoubaoSeedAudioAdapter({ httpClient: { request } })
    await expect(
      adapter.execute({
        ...execution(),
        binding: binding({ credentials: { appId: 'legacy-app', accessKey: 'legacy-key' } }),
      }),
    ).resolves.toMatchObject({ mode: 'immediate' })
    expect(request.mock.calls[0]?.[0]?.headers).toMatchObject({
      'X-Api-App-Id': 'legacy-app',
      'X-Api-Access-Key': 'legacy-key',
    })
    expect(request.mock.calls[0]?.[0]?.headers).not.toHaveProperty('X-Api-Key')
    await expect(
      adapter.execute({
        ...execution(),
        binding: binding({ credentials: { apiKey: 'ark-key', appId: 'legacy-app', accessKey: 'legacy-key' } }),
      }),
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('rejects a FLAC reference for Seed even when the shared resolver admits it for music cover', async () => {
    const request = vi.fn<ProviderHttpClient['request']>()
    const adapter = new DoubaoSeedAudioAdapter({
      httpClient: { request },
      resolveReferences: async () => [
        {
          id: 'cover-audio',
          mediaKind: 'audio',
          format: 'flac',
          mimeType: 'audio/flac',
          sizeBytes: 3,
          durationMs: 1000,
          transport: { kind: 'base64', data: Buffer.from([1, 2, 3]).toString('base64') },
        },
      ],
    })
    await expect(
      adapter.execute(
        execution(undefined, undefined, [
          { source: { kind: 'asset', assetId: 'cover-audio' }, mediaKind: 'audio', order: 0 },
        ]),
      ),
    ).rejects.toThrow('Doubao audio reference format is invalid.')
    expect(request).not.toHaveBeenCalled()
  })

  it('permits the IPv4 loopback fixture while rejecting every non-loopback fixture host', async () => {
    const endpoint = await listen((request, response) => {
      if (request.method !== 'POST' || request.url !== '/api/v3/tts/create') {
        response.writeHead(404).end()
        return
      }
      request.resume()
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ code: 0, audio: Buffer.from(MP3_BYTES).toString('base64') }))
    }, '127.0.0.1')
    const requestedUrls: string[] = []
    const adapter = new DoubaoSeedAudioAdapter({
      httpClient: transportToFixture(endpoint, requestedUrls),
      fixtureEndpoint: endpoint,
    })

    await expect(adapter.execute(execution())).resolves.toMatchObject({ mode: 'immediate' })
    expect(requestedUrls).toEqual([endpoint])

    const external = new DoubaoSeedAudioAdapter({
      httpClient: { request: vi.fn<ProviderHttpClient['request']>() },
      fixtureEndpoint: 'https://provider.example.test/api/v3/tts/create',
    })
    await expect(external.execute(execution())).rejects.toThrow('Doubao fixture endpoint is invalid.')
  })

  it.each([
    ['429', 'RATE_LIMITED', 'audio.provider_rejected'],
    ['500', 'PROVIDER_UNAVAILABLE', 'audio.provider_rejected'],
    ['timeout', 'PROVIDER_TIMEOUT', 'provider.request_timeout'],
    ['connection failure', 'PROVIDER_UNAVAILABLE', 'provider.network_unavailable'],
  ] as const)(
    'does not automatically retry a paid Seed Audio POST after %s',
    async (failureMode, expectedCode, expectedMessageKey) => {
      let postCount = 0
      let apiKeyReceived = false
      const endpoint = await listen((request, response) => {
        if (request.method !== 'POST' || request.url !== '/api/v3/tts/create') {
          response.writeHead(404).end()
          return
        }
        postCount += 1
        apiKeyReceived = typeof request.headers['x-api-key'] === 'string'
        request.resume()
        if (failureMode === 'timeout') return
        if (failureMode === 'connection failure') {
          request.socket.destroy()
          return
        }
        const status = failureMode === '429' ? 429 : 500
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ message: 'provider-response-secret=test-secret' }))
      })
      const requestedUrls: string[] = []
      const adapter = new DoubaoSeedAudioAdapter({
        httpClient: transportToFixture(endpoint, requestedUrls),
        fixtureEndpoint: endpoint,
        timeoutMs: failureMode === 'timeout' ? 250 : 75,
      })

      const error = await adapter.execute(execution()).catch((caught: unknown) => caught)

      expect(error).toMatchObject({
        code: expectedCode,
        messageKey: expectedMessageKey,
      })
      expect(postCount).toBe(1)
      expect(apiKeyReceived).toBe(true)
      expect(requestedUrls).toEqual([endpoint])
      expect(JSON.stringify(error)).not.toContain('test-secret')
      expect(JSON.stringify(error)).not.toContain('provider-response-secret')
    },
  )
})

it('keeps Seed speaker references on their own connection and rejects unavailable identities before POST', async () => {
  publishVoiceResources('speaker-owned', [
    {
      providerConnectionId: 'speaker-owned',
      voiceId: 'clone_owned_1',
      label: 'Owned',
      kind: 'cloned',
      state: 'ready',
      enabled: true,
    },
  ])
  const request = vi.fn<ProviderHttpClient['request']>(async () => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(JSON.stringify({ audio: Buffer.from(MP3_BYTES).toString('base64') })),
    elapsedMs: 1,
  }))
  const adapter = new DoubaoSeedAudioAdapter({ httpClient: { request } })
  const configured = { ...model(), providerConnectionId: 'speaker-owned' }
  await adapter.execute(
    execution(configured, { schemaId: 'volcengine_seed_audio_v1', values: { speaker: 'clone_owned_1' } }),
  )
  const payload = JSON.parse(String(request.mock.calls[0]?.[0].body))
  expect(payload.references).toEqual([{ speaker: 'clone_owned_1' }])
  expect(payload.text_prompt).toContain('@音频1')
  expect(payload.audio_config).not.toHaveProperty('speaker')
  expect(request.mock.calls[0]?.[0].headers).toMatchObject({ 'X-Api-Key': 'test-secret' })
  await expect(
    adapter.execute(execution(model(), { schemaId: 'volcengine_seed_audio_v1', values: { speaker: 'clone_owned_1' } })),
  ).rejects.toThrow('unavailable for this connection')
  publishVoiceResources('speaker-owned', [
    {
      providerConnectionId: 'speaker-owned',
      voiceId: 'clone_owned_1',
      label: 'Owned',
      kind: 'cloned',
      state: 'unavailable',
      enabled: true,
    },
  ])
  await expect(
    adapter.execute(
      execution(configured, { schemaId: 'volcengine_seed_audio_v1', values: { speaker: 'clone_owned_1' } }),
    ),
  ).rejects.toThrow('unavailable for this connection')
  expect(request).toHaveBeenCalledTimes(1)
})
