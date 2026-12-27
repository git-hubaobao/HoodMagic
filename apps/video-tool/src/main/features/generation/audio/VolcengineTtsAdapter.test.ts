import { VOLCENGINE_TTS_SYSTEM_VOICES } from './VolcengineSystemVoices'
import type { ProviderHttpStreamResponse, ProviderStreamingHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { VolcengineTtsAdapter, type VolcengineTtsExecutionInput } from './VolcengineTtsAdapter'

const bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64])
const frame = (data: Uint8Array): string =>
  JSON.stringify({ code: 0, message: 'OK', data: Buffer.from(data).toString('base64') })
const input = (overrides: Partial<VolcengineTtsExecutionInput> = {}): VolcengineTtsExecutionInput => ({
  model: { id: 'tts-model', providerConnectionId: 'tts-connection', upstreamModel: 'seed-tts-2.0' },
  binding: {
    modelConfigId: 'tts-model',
    providerProfileId: 'tts-profile',
    providerConnectionId: 'tts-connection',
    adapterId: 'volcengine.seed-tts',
    contractVersion: 1,
    mediaKind: 'audio',
    upstreamModel: 'seed-tts-2.0',
    endpointSchemaId: 'endpoint.volcengine-seed-tts.v1',
    endpointConfig: {},
    credentials: { apiKey: 'tts-secret' },
    capabilitySchemaId: 'capability.volcengine.seed-tts.v1',
    capabilityValues: {},
  },
  requestId: '11111111-2222-4333-8444-555555555555',
  input: { text: '你好，世界', voiceId: 'zh_female_vv_uranus_bigtts', format: 'mp3', sampleRate: 24000 },
  signal: new AbortController().signal,
  ...overrides,
})

describe('Volcengine TTS 2.0 bounded adapter', () => {
  it.each(['https://ark.cn-beijing.volces.com/api/v3', 'https://relay.example.test',
    'https://openspeech.bytedance.com:444', 'https://openspeech.bytedance.com/api/v3/tts/create'])(
    'rejects %s before sending a speech key', async baseUrl => {
      const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
      const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
      const binding = { ...input().binding, endpointSchemaId: 'endpoint.volcengine-seed-tts-url.v1', endpointConfig: { baseUrl } }
      await expect(adapter.execute(input({ binding }))).rejects.toThrow(/TTS base URL/)
      expect(stream).not.toHaveBeenCalled()
    },
  )

  it('does not treat the optional Seed Audio voice marker as a cloned TTS speaker', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    await expect(adapter.execute(input({ input: { ...input().input, voiceId: '__none__' } }))).rejects.toThrow(/voice/i)
    expect(stream).not.toHaveBeenCalled()
  })

  it('uses only its own credential, resource and speaker; assembles split HTTP chunks', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_request, sink) => {
      const payload = `${frame(bytes.subarray(0, 10))}\n${frame(bytes.subarray(10))}\n`
      await sink.start?.({
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'x-tt-logid': 'tts-trace' },
      })
      for (const part of [payload.slice(0, 8), payload.slice(8, 39), payload.slice(39)]) {
        await sink.write(new TextEncoder().encode(part))
      }
      await sink.close()
      return {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'x-tt-logid': 'tts-trace' },
        body: new Uint8Array(),
        elapsedMs: 1,
        streamedBytes: payload.length,
      } satisfies ProviderHttpStreamResponse
    })
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    const result = await adapter.execute(input())
    const request = stream.mock.calls[0]?.[0]
    expect(request?.url.toString()).toBe('https://openspeech.bytedance.com/api/v3/tts/unidirectional')
    expect(request?.headers).toMatchObject({
      'X-Api-Key': 'tts-secret',
      'X-Api-Resource-Id': 'seed-tts-2.0',
      'X-Api-Request-Id': '11111111-2222-4333-8444-555555555555',
    })
    expect(request?.headers).not.toHaveProperty('Authorization')
    expect(request?.headers).not.toHaveProperty('X-Api-Access-Key')
    expect(JSON.parse(String(request?.body))).toEqual({
      req_params: {
        text: '你好，世界',
        speaker: 'zh_female_vv_uranus_bigtts',
        audio_params: { format: 'mp3', sample_rate: 24000 },
      },
    })
    expect(result).toMatchObject({ mode: 'immediate', audio: bytes, format: 'mp3', providerRequestId: 'tts-trace' })
    expect(JSON.stringify(result)).not.toContain('tts-secret')
  })

  it('fails closed on mismatched Ark/Seed Audio bindings and extra authentication fields before POST', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    for (const binding of [
      { ...input().binding, adapterId: 'volcengine.seed-audio' },
      { ...input().binding, credentials: { apiKey: 'tts-secret', accessKey: 'other-secret' } },
      { ...input().binding, providerConnectionId: 'ark-connection' },
      { ...input().binding, upstreamModel: 'seed-tts-2.0-standard' },
      { ...input().binding, upstreamModel: 'seed-icl-2.0' },
    ]) {
      await expect(adapter.execute(input({ binding }))).rejects.toThrow()
    }
    expect(stream).not.toHaveBeenCalled()
  })

  it('rejects a late provider failure and incomplete or malformed audio without a retry', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_, sink) => {
      await sink.start?.({ status: 200, headers: { 'content-type': 'application/octet-stream' } })
      await sink.write(new TextEncoder().encode(`${frame(bytes)}\n{"code":1001,"message":"secret"}\n`))
      await sink.close()
      return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: 60 }
    })
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    const error = await adapter.execute(input()).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'INVALID_INPUT', retryable: false })
    expect(JSON.stringify(error)).not.toContain('secret')
    expect(stream).toHaveBeenCalledTimes(1)
  })

  it('accepts the official V3 terminal frame on the shared unidirectional endpoint', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_, sink) => {
      const body = `${frame(bytes)}\n{"code":20000000,"message":"ok","data":null}\n`
      await sink.start?.({ status: 200, headers: { 'content-type': 'application/octet-stream' } })
      await sink.write(new TextEncoder().encode(body))
      await sink.close()
      return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: body.length }
    })
    await expect(
      new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } }).execute(input()),
    ).resolves.toMatchObject({ mode: 'immediate', audio: bytes })
    expect(stream).toHaveBeenCalledTimes(1)
  })

  it('rejects an arbitrary voice id before a paid POST even when it is syntactically valid', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    await expect(
      adapter.execute(input({ input: { ...input().input, voiceId: 'unknown_arbitrary_bigtts' } })),
    ).rejects.toThrow()
    expect(stream).not.toHaveBeenCalled()
  })

  it('rejects transport bindings with Ark or Seed Audio auth instead of forwarding them', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    const baseline = input().binding
    const transport = {
      endpoint: 'https://openspeech.bytedance.com',
      endpointResolverId: 'test-endpoint',
      authenticationStrategyId: 'test-auth',
      headers: { 'X-Api-Key': 'tts-secret' },
    }
    const authorizedStream = vi.fn<ProviderStreamingHttpClient['stream']>()
    await expect(
      new VolcengineTtsAdapter({ httpClient: { stream: authorizedStream, request: vi.fn() } }).execute(
        input({ binding: { ...baseline, transport } }),
      ),
    ).rejects.toThrow()
    expect(authorizedStream).toHaveBeenCalledTimes(1)
    for (const headers of [
      { Authorization: 'Bearer tts-secret' },
      { 'X-Api-Key': 'different-key' },
      { 'X-Api-Key': 'tts-secret', 'X-Api-Access-Key': 'legacy-key' },
    ]) {
      await expect(
        adapter.execute(
          input({
            binding: { ...baseline, transport: { ...transport, headers } },
          }),
        ),
      ).rejects.toThrow('TTS transport binding is invalid.')
    }
    expect(stream).not.toHaveBeenCalled()
  })

  it.each([
    [401, 'AUTH_INVALID'],
    [403, 'MODEL_UNAVAILABLE'],
  ] as const)('distinguishes HTTP %i safely', async (status, code) => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async () => ({
      status,
      headers: { 'x-tt-logid': 'safe-trace' },
      body: new TextEncoder().encode('{"message":"tts-secret"}'),
      elapsedMs: 1,
      streamedBytes: 0,
    }))
    const error = await new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
      .execute(input())
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code, retryable: false, providerRequestId: 'safe-trace' })
    expect(JSON.stringify(error)).not.toContain('tts-secret')
    expect(stream).toHaveBeenCalledTimes(1)
  })

  it('rejects an empty complete stream and malformed Base64', async () => {
    for (const body of ['', '{"code":0,"data":"%%%"}\n']) {
      const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_, sink) => {
        await sink.write(new TextEncoder().encode(body))
        await sink.close()
        return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: body.length }
      })
      const error = await new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
        .execute(input())
        .catch((caught: unknown) => caught)
      expect(error).toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR', retryable: false })
      expect(stream).toHaveBeenCalledTimes(1)
    }
  })

  it('enforces opus 48k and rejects bare PCM without explicit playable container', async () => {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>()
    const adapter = new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } })
    await expect(
      adapter.execute(input({ input: { ...input().input, format: 'opus', sampleRate: 24000 } })),
    ).rejects.toThrow()
    await expect(adapter.execute(input({ input: { ...input().input, format: 'pcm' as 'mp3' } }))).rejects.toThrow()
    expect(stream).not.toHaveBeenCalled()
  })
})

it.each(['missing close', 'truncated JSON', 'SSE without terminal', 'cancelled'])('never returns partial audio for %s', async (scenario) => {
  const controller = new AbortController()
  const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_, sink) => {
    const body = scenario === 'SSE without terminal' ? `data: ${frame(bytes)}\n\n` : `${frame(bytes)}\n`
    await sink.write(new TextEncoder().encode(body + (scenario === 'truncated JSON' ? '{"code":' : '')))
    if (scenario === 'cancelled') controller.abort()
    if (scenario !== 'missing close') await sink.close()
    return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: body.length }
  })
  await expect(new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } }).execute(input({ signal: controller.signal }))).rejects.toThrow()
})

it.each([
  [55000000, 'resource ID is mismatched with speaker related resource', 'audio_provider_permission_denied'],
  [45000000, 'quota exceeded for types: concurrency', 'audio_provider_rate_limited'],
  [55000000, 'Request timeout: synthesis processing timeout', 'audio_provider_timeout'],
  [45000001, '[Invalid argument] speaker not found', 'audio_parameters_invalid'],
])('classifies documented TTS business error %s without exposing its message', async (code, message, messageKey) => {
  const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_, sink) => {
    await sink.write(new TextEncoder().encode(JSON.stringify({ code, message }) + '\n'))
    await sink.close()
    return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: 0 }
  })
  await expect(new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } }).execute(input())).rejects.toMatchObject({ messageKey })
})

it('admits the full exact Seed TTS 2.0 voice catalog and keeps each selected speaker on the wire', async () => {
  expect(VOLCENGINE_TTS_SYSTEM_VOICES).toHaveLength(93)
  for (const voice of VOLCENGINE_TTS_SYSTEM_VOICES) {
    const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (request, sink) => {
      expect(JSON.parse(String(request.body)).req_params.speaker).toBe(voice.value)
      await sink.write(new TextEncoder().encode(frame(bytes) + '\n'))
      await sink.close()
      return { status: 200, headers: {}, body: new Uint8Array(), elapsedMs: 1, streamedBytes: bytes.length }
    })
    await expect(new VolcengineTtsAdapter({ httpClient: { stream, request: vi.fn() } }).execute(input({
      input: { ...input().input, voiceId: voice.value },
    }))).resolves.toMatchObject({ artifactMetadata: { voice: voice.value } })
  }
})
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'

const productionAdapter = (body: string, contentType = 'text/event-stream', status = 200) => {
  const fetch = vi.fn(async () => new Response(new ReadableStream({
    start(controller) {
      const encoded = new TextEncoder().encode(body)
      for (let offset = 0; offset < encoded.length; offset += 7) controller.enqueue(encoded.slice(offset, offset + 7))
      controller.close()
    },
  }), { status, headers: { 'content-type': contentType, 'x-tt-logid': 'production-trace' } }))
  const policy = new MainProviderHttpTransportPolicy({ fetchImpl: fetch, lookup: async () => [{ address: '8.8.8.8', family: 4 }] })
  return new VolcengineTtsAdapter({ httpClient: new FetchProviderHttpClient({ fetch: policy.fetch,
    compatibleContentTypes: { binary: ['text/event-stream', 'application/json'] } }) })
}

it('accepts official sentence and usage frames via the production HTTP client with split UTF-8', async () => {
  const body = `event: 352\r\ndata: ${frame(bytes)}\r\n\r\nevent: 351\r\ndata: ${JSON.stringify({ code: 0, data: null, sentence: { text: '你好', phonemes: [], words: [] } })}\r\n\r\nevent: 152\r\ndata: {"code":20000000,"data":null,"usage":{"text_words":2}}\r\n\r\n`
  await expect(productionAdapter(body).execute(input())).resolves.toMatchObject({ audio: bytes, providerRequestId: 'production-trace' })
})

it.each([
  ['unknown null frame', `${frame(bytes)}\n{"code":0,"data":null,"unknown":true}\n`],
  ['malformed metadata', `${frame(bytes)}\n{"code":0,"data":null,"sentence":"bad"}\n`],
  ['data after terminal', `${frame(bytes)}\n{"code":20000000}\n${frame(bytes)}\n`],
  ['terminal audio', `${frame(bytes)}\n{"code":20000000,"data":"AQID"}\n`],
  ['truncated JSON', `${frame(bytes)}\n{"code":`],
  ['unknown event', `event: 999\ndata: ${frame(bytes)}\n\nevent: 152\ndata: {"code":20000000}\n\n`],
  ['event mismatch', `event: 351\ndata: ${frame(bytes)}\n\nevent: 152\ndata: {"code":20000000}\n\n`],
])('rejects %s through production streaming', async (_, body) => {
  await expect(productionAdapter(body, body.startsWith('event:') ? 'text/event-stream' : 'application/json').execute(input())).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR' })
})

it('accepts JSON chunked audio and bounded metadata at clean EOF', async () => {
  await expect(productionAdapter(`${frame(bytes)}\n{"code":0,"data":null,"usage":{"text_words":2}}`, 'application/json').execute(input())).resolves.toMatchObject({ audio: bytes })
})

it.each([401, 403])('preserves safe HTTP %s business evidence through the production client', async (status) => {
  await expect(productionAdapter(JSON.stringify({ code: 45000000, message: 'private prompt secret' }), 'application/json', status).execute(input())).rejects.toMatchObject({
    providerRequestId: 'production-trace', diagnostic: { stage: 'response', httpStatus: status, businessCode: 45000000 }, retryable: false,
  })
})

it('retains the original stream business code and safe trace without provider message', async () => {
  const error = await productionAdapter('data: {"code":45000001,"message":"private text"}\n\n').execute(input()).catch((value: unknown) => value)
  expect(error).toMatchObject({ providerRequestId: 'production-trace', diagnostic: { stage: 'stream', businessCode: 45000001, httpStatus: 200 } })
  expect(JSON.stringify(error)).not.toContain('private text')
})

it('rejects incomplete SSE at EOF and canceled input using the production client', async () => {
  await expect(productionAdapter(`data: ${frame(bytes)}\n\n`).execute(input())).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR' })
  const controller = new AbortController()
  controller.abort()
  await expect(productionAdapter(`data: ${frame(bytes)}\n\n`).execute(input({ signal: controller.signal }))).rejects.toMatchObject({ code: 'CANCELED' })
})
