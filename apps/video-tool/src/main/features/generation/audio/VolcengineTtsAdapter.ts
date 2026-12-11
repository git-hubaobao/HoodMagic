import { assertVoiceResourceScope } from './VoiceResourceCatalog'
import { VOLCENGINE_TTS_SYSTEM_VOICES } from './VolcengineSystemVoices'
import { type ProviderStreamingHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'

/** Standalone contract. Admission into the shared audio registry is intentionally separate. */
export const VOLCENGINE_TTS_ADAPTER_ID = 'volcengine.seed-tts' as const
export const VOLCENGINE_TTS_RESOURCE_ID = 'seed-tts-2.0' as const
/** Official unidirectional HTTP sample (PDF p.9); not an account entitlement claim. */
export const VOLCENGINE_TTS_PRESET_VOICE_ID = 'zh_female_vv_uranus_bigtts' as const
const MAX_AUDIO_BYTES = 32 * 1024 * 1024
const MAX_FRAME_CHARS = 48 * 1024 * 1024
const SAFE_TRACE = /^[A-Za-z0-9._:-]{1,128}$/u
const REQUEST_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const SAMPLE_RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000]

export type VolcengineTtsExecutionInput = Readonly<{
  model: Readonly<{ id: string; providerConnectionId: string; upstreamModel: typeof VOLCENGINE_TTS_RESOURCE_ID }>
  binding: MainOnlyResolvedProviderRuntimeBinding
  requestId: string
  input: Readonly<{
    text: string
    voiceId: string
    format: 'mp3' | 'wav' | 'opus'
    sampleRate: number
  }>
  signal: AbortSignal
}>

export type VolcengineTtsResult = Readonly<{
  mode: 'immediate'
  audio: Uint8Array
  format: 'mp3' | 'wav' | 'opus'
  contentType: string
  artifactMetadata: Readonly<{ voice: string }>
  subtitleAvailable: false
  providerRequestId?: string
}>

const failure = (
  requestId: string,
  code: ConstructorParameters<typeof ProviderTransportError>[0]['code'],
  messageKey: string,
  providerRequestId?: string,
  diagnostic?: ConstructorParameters<typeof ProviderTransportError>[0]['diagnostic'],
): ProviderTransportError =>
  new ProviderTransportError({
    code,
    messageKey,
    retryable: false,
    correlationId: requestId,
    ...(providerRequestId ? { providerRequestId } : {}),
    diagnostic: diagnostic ?? { stage: 'stream' },
  })

const endpointForBinding = (binding: MainOnlyResolvedProviderRuntimeBinding): URL => {
  const base =
    binding.endpointSchemaId === 'endpoint.volcengine-seed-tts.v1' && Object.keys(binding.endpointConfig).length === 0
      ? 'https://openspeech.bytedance.com'
      : binding.endpointSchemaId === 'endpoint.volcengine-seed-tts-url.v1' &&
          Object.keys(binding.endpointConfig).length === 1
        ? binding.endpointConfig.baseUrl
        : undefined
  if (typeof base !== 'string') throw new TypeError('TTS endpoint schema is invalid.')
  let url: URL
  try {
    url = new URL(base)
  } catch {
    throw new TypeError('TTS base URL is invalid.')
  }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash)
    throw new TypeError('TTS base URL is invalid.')
  const path = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/iu, '')
  if (/\/api\/v3\/tts\/unidirectional$/iu.test(path))
    throw new TypeError('TTS base URL must not include an operation path.')
  url.pathname = `${path}/api/v3/tts/unidirectional`
  return url
}

const requestTransport = (request: VolcengineTtsExecutionInput) => {
  const { binding, model, input } = request
  if (
    binding.adapterId !== VOLCENGINE_TTS_ADAPTER_ID ||
    binding.contractVersion !== 1 ||
    binding.mediaKind !== 'audio' ||
    binding.upstreamModel !== VOLCENGINE_TTS_RESOURCE_ID ||
    model.upstreamModel !== VOLCENGINE_TTS_RESOURCE_ID ||
    binding.modelConfigId !== model.id ||
    binding.providerConnectionId !== model.providerConnectionId ||
    binding.capabilitySchemaId !== 'capability.volcengine.seed-tts.v1'
  )
    throw new TypeError('TTS binding does not match the selected service connection.')
  if (
    Object.keys(binding.credentials).length !== 1 ||
    typeof binding.credentials.apiKey !== 'string' ||
    !binding.credentials.apiKey.trim() ||
    binding.credentials.apiKey.length > 16_384 ||
    /[\r\n]/u.test(binding.credentials.apiKey)
  )
    throw new TypeError('TTS service credential is invalid.')
  if (!REQUEST_UUID.test(request.requestId)) throw new TypeError('TTS request id must be a UUID.')
  if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 9_999)
    throw new TypeError('TTS text is invalid.')
  assertVoiceResourceScope(binding, input.voiceId)
  const cloned = !VOLCENGINE_TTS_SYSTEM_VOICES.some((voice) => voice.value === input.voiceId)
  if (
    (input.format !== 'mp3' && input.format !== 'wav' && input.format !== 'opus') ||
    !SAMPLE_RATES.includes(input.sampleRate) ||
    (input.format === 'opus' && input.sampleRate !== 48000)
  )
    throw new TypeError('TTS output format/sample rate combination is invalid.')
  const endpoint = endpointForBinding(binding)
  if (
    binding.transport !== undefined &&
    (endpointForBinding({
      ...binding,
      endpointSchemaId: 'endpoint.volcengine-seed-tts-url.v1',
      endpointConfig: { baseUrl: binding.transport.endpoint },
    }).toString() !== endpoint.toString() ||
      Object.keys(binding.transport.headers).length !== 1 ||
      Object.entries(binding.transport.headers)[0]?.[0].toLowerCase() !== 'x-api-key' ||
      Object.entries(binding.transport.headers)[0]?.[1] !== binding.credentials.apiKey)
  )
    throw new TypeError('TTS transport binding is invalid.')
  return {
    endpoint,
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': binding.credentials.apiKey,
      'X-Api-Resource-Id': cloned ? 'seed-icl-2.0' : VOLCENGINE_TTS_RESOURCE_ID,
      'X-Api-Request-Id': request.requestId,
    },
    body: JSON.stringify({
      req_params: {
        text: input.text,
        speaker: input.voiceId,
        ...(cloned ? { model: 'seed-tts-2.0-standard' } : {}),
        audio_params: { format: input.format === 'opus' ? 'ogg_opus' : input.format, sample_rate: input.sampleRate },
      },
    }),
  }
}

const strictBase64 = (raw: unknown, requestId: string): Uint8Array => {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 4 ||
    raw.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(raw)
  )
    throw failure(requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
  const result = Buffer.from(raw, 'base64')
  if (!result.length || result.length > MAX_AUDIO_BYTES)
    throw failure(requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
  return result
}

/**
 * The provider's HTTP Chunked body contains JSON response frames. Network chunk
 * boundaries are arbitrary, so parse complete newline-delimited frames rather
 * than treating a transport chunk as one audio packet. Never emit partial audio.
 */
export class VolcengineTtsAdapter {
  readonly adapterId = VOLCENGINE_TTS_ADAPTER_ID
  readonly contractVersion = 1 as const

  constructor(
    private readonly options: Readonly<{ httpClient: ProviderStreamingHttpClient; fixtureEndpoint?: string }>,
  ) {}

  async execute(request: VolcengineTtsExecutionInput): Promise<VolcengineTtsResult> {
    const transport = requestTransport(request)
    const fixture = this.options.fixtureEndpoint
    let url = transport.endpoint
    if (fixture !== undefined) {
      const parsed = new URL(fixture)
      if (
        parsed.protocol !== 'https:' ||
        !['localhost', '127.0.0.1'].includes(parsed.hostname) ||
        !parsed.port ||
        parsed.pathname !== '/api/v3/tts/unidirectional' ||
        parsed.search ||
        parsed.hash ||
        parsed.username ||
        parsed.password
      )
        throw new TypeError('TTS fixture endpoint is invalid.')
      url = parsed
    }
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let pending = ''
    let total = 0
    let receivedFrame = false
    let closed = false
    let sse = false
    let finished = false
    let eventId: number | undefined
    let streamRequestId: string | undefined
    const businessFailure = (code: ConstructorParameters<typeof ProviderTransportError>[0]['code'], messageKey: string, businessCode: number): ProviderTransportError => failure(request.requestId, code, messageKey, streamRequestId, { stage: 'stream', businessCode, httpStatus: 200 })
    const audioChunks: Uint8Array[] = []
    const acceptFrame = (line: string): void => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith(':')) return
      if (trimmed.startsWith('event:')) {
        if (finished || eventId !== undefined) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
        const raw = trimmed.slice(6).trim()
        if (!/^(351|352|151|152|153)$/u.test(raw)) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
        eventId = Number(raw)
        sse = true
        return
      }
      if (trimmed.startsWith('data:')) sse = true
      const serialized = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed
      if (serialized === '[DONE]') throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      if (finished) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      let payload: unknown
      try {
        payload = JSON.parse(serialized)
      } catch {
        throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      }
      const frame = payload as Record<string, unknown>
      const event = eventId
      eventId = undefined
      const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
      if (!Number.isSafeInteger(frame.code)) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      if (frame.sentence !== undefined && !record(frame.sentence)) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      if (frame.usage !== undefined && (!record(frame.usage) || !Number.isSafeInteger(frame.usage.text_words) || (frame.usage.text_words as number) < 0)) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      if (frame.code === 20000000) {
        if ((event !== undefined && event !== 152) || (frame.data !== undefined && frame.data !== null && frame.data !== '')) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
        finished = true
        return
      }
      if (frame.code !== 0) {
        // The official error table reuses codes; inspect only documented fixed fingerprints,
        // never retain or expose the raw provider message (it may contain user text).
        const message = typeof frame.message === 'string' ? frame.message : ''
        if (frame.code === 55000000 && message.includes('resource ID is mismatched with speaker related resource'))
          throw businessFailure('MODEL_UNAVAILABLE', 'audio_provider_permission_denied', frame.code as number)
        if (frame.code === 45000000 && message.includes('quota exceeded for types: concurrency'))
          throw businessFailure('RATE_LIMITED', 'audio_provider_rate_limited', frame.code as number)
        if (frame.code === 55000000 && message.startsWith('Request timeout:'))
          throw businessFailure('PROVIDER_TIMEOUT', 'audio_provider_timeout', frame.code as number)
        if ([45000000, 45000001, 45002000, 45002001].includes(frame.code as number))
          throw businessFailure('INVALID_INPUT', 'audio_parameters_invalid', frame.code as number)
        if (frame.code === 55000000)
          throw businessFailure('PROVIDER_UNAVAILABLE', 'audio_provider_unavailable', frame.code as number)
        throw businessFailure('INVALID_INPUT', 'audio_provider_rejected', frame.code as number)
      }
      if (event === 151 || event === 152 || event === 153) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      receivedFrame = true
      if (frame.data === undefined || frame.data === null || frame.data === '') {
        if ((!record(frame.sentence) && !record(frame.usage)) || event === 352) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
        return
      }
      if (event === 351) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      const audio = strictBase64(frame.data, request.requestId)
      total += audio.length
      if (total > MAX_AUDIO_BYTES) throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      audioChunks.push(audio)
    }
    const drain = () => {
      let end = pending.indexOf('\n')
      while (end >= 0) {
        acceptFrame(pending.slice(0, end))
        pending = pending.slice(end + 1)
        end = pending.indexOf('\n')
      }
      if (pending.length > MAX_FRAME_CHARS)
        throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    }
    const response = await this.options.httpClient.stream(
      {
        method: 'POST',
        url,
        headers: transport.headers,
        body: transport.body,
        timeoutMs: 300_000,
        signal: request.signal,
        correlationId: request.requestId,
        expectedContent: 'binary',
        maxResponseBytes: 64 * 1024 * 1024,
      },
      {
        start: async (response) => {
          const trace = response.headers['x-tt-logid']
          streamRequestId = trace && SAFE_TRACE.test(trace) ? trace : undefined
          sse = /text\/event-stream/iu.test(response.headers['content-type'] ?? '')
          if (response.status === 401) throw failure(request.requestId, 'AUTH_INVALID', 'audio_provider_auth_invalid')
          if (response.status === 403) throw failure(request.requestId, 'MODEL_UNAVAILABLE', 'audio_provider_permission_denied')
          if (response.status === 429) throw failure(request.requestId, 'RATE_LIMITED', 'audio_provider_rate_limited')
          if (response.status >= 500) throw failure(request.requestId, 'PROVIDER_UNAVAILABLE', 'audio_provider_unavailable')
        },
        write: async (chunk) => {
          request.signal.throwIfAborted()
          try {
            pending += decoder.decode(chunk, { stream: true })
            drain()
          } catch (error) {
            if (error instanceof ProviderTransportError) throw error
            throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
          }
        },
        close: async () => {
          request.signal.throwIfAborted()
          try {
            pending += decoder.decode()
            drain()
            acceptFrame(pending)
            pending = ''
            closed = true
          } catch (error) {
            if (error instanceof ProviderTransportError) throw error
            throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
          }
        },
        abort: async () => {
          audioChunks.length = 0
          total = 0
        },
      },
    )
    request.signal.throwIfAborted()
    const trace = response.headers['x-tt-logid']
    const providerRequestId = trace && SAFE_TRACE.test(trace) ? trace : undefined
    if (response.status < 200 || response.status >= 300) {
      let businessCode: number | undefined
      if (response.body.byteLength <= 64 * 1024) {
        try {
          const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))
          if (body && typeof body === 'object' && Number.isSafeInteger(body.code)) businessCode = body.code
        } catch { /* Never persist the raw response or infer authentication from untrusted message text. */ }
      }
      const code = response.status === 401 ? 'AUTH_INVALID' : response.status === 403 ? 'MODEL_UNAVAILABLE'
        : response.status === 429 ? 'RATE_LIMITED' : response.status === 408 ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE'
      const messageKey = response.status === 401 ? 'audio_provider_auth_invalid' : response.status === 403 ? 'audio_provider_permission_denied'
        : response.status === 429 ? 'audio_provider_rate_limited' : response.status === 408 ? 'audio_provider_timeout' : 'audio_provider_rejected'
      throw failure(request.requestId, code, messageKey, providerRequestId, { stage: 'response', httpStatus: response.status,
        ...(businessCode === undefined ? {} : { businessCode }) })
    }
    // Current JSON Chunked documentation ends at clean HTTP EOF; V3 SSE requires its terminal code.
    if (!closed || eventId !== undefined || (sse && !finished) || !receivedFrame || total === 0)
      throw failure(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid', providerRequestId)
    return Object.freeze({
      mode: 'immediate',
      audio: new Uint8Array(Buffer.concat(audioChunks, total)),
      format: request.input.format,
      contentType:
        request.input.format === 'opus' ? 'audio/ogg' : request.input.format === 'wav' ? 'audio/wav' : 'audio/mpeg',
      artifactMetadata: { voice: request.input.voiceId },
      subtitleAvailable: false,
      ...(providerRequestId ? { providerRequestId } : {}),
    })
  }
}
