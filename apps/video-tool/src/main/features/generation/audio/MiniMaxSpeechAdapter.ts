import { AsyncSpeechProtocol } from './AsyncSpeechProtocol'
import { type ProviderHttpClient, ProviderTransportError } from '@hoodmagic/video-core'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { normalizeProviderUsage } from '../../../usage/CanonicalUsageNormalization'
import {
  type AudioProviderAdapter,
  type AudioProviderExecutionInput,
  isActiveAudioModel,
  MINIMAX_SPEECH_ADAPTER_ID,
  type NormalizedAudioProviderResult,
} from './AudioProviderAdapter'

/** Official HTTP T2A contract, verified from MiniMax's t2a/api/openapi.json.
 * No task retry: an interrupted synchronous creation has unknown acceptance.
 */
export class MiniMaxSpeechAdapter implements AudioProviderAdapter {
  readonly adapterId = MINIMAX_SPEECH_ADAPTER_ID
  readonly contractVersion = 1 as const

  constructor(private readonly httpClient: ProviderHttpClient) {}

  poll(request: AudioProviderExecutionInput, token: string): Promise<NormalizedAudioProviderResult> {
    return new AsyncSpeechProtocol(this.httpClient).poll(request, token)
  }

  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const { binding, model, signal, requestId } = request
    const relay = binding.endpointSchemaId === 'endpoint.openai-compatible.v1'
    if (
      binding.adapterId !== this.adapterId ||
      binding.contractVersion !== 1 ||
      !isActiveAudioModel(binding.adapterId, binding.upstreamModel) ||
      binding.modelConfigId !== model.id ||
      binding.providerConnectionId !== model.providerConnectionId ||
      binding.upstreamModel !== model.upstreamModel ||
      binding.mediaKind !== 'audio' ||
      (!relay && binding.endpointSchemaId !== 'endpoint.minimax-h3.v1')
    )
      throw new TypeError('MiniMax speech binding is invalid.')
    const apiKey = binding.credentials.apiKey
    if (typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 16_384) {
      throw new TypeError('MiniMax speech credential is invalid.')
    }
    const base = binding.endpointConfig.baseUrl
    if (typeof base !== 'string') throw new TypeError('MiniMax speech endpoint is invalid.')
    const endpoint = new URL(base)
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new TypeError('MiniMax speech endpoint is invalid.')
    }
    endpoint.pathname = `${endpoint.pathname.replace(/\/+$/u, '').replace(/\/(?:v1|v1beta|api\/v3)$/u, '')}${relay ? '/v1/audio/speech' : '/v1/t2a_v2'}`
    const prompt = request.input.prompt
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > model.capabilities.maxInputChars) {
      throw new TypeError('MiniMax speech text is invalid.')
    }
    if (!Array.isArray(request.input.references) || request.input.references.length !== 0) {
      throw new TypeError('Speech synthesis does not accept audio generation references.')
    }
    const values = createAudioParameterSchemaRegistry().validateForModel(request.input.parameterState, model).values
    if (values.voiceId === '__voice_unavailable__')
      throw new TypeError('This service connection has no available voices.')
    signal.throwIfAborted()
    if (relay && values.delivery !== 'sync') throw new TypeError('Relay speech supports only its documented synchronous contract.')
    if (values.delivery === 'async') {
      if (relay) throw new TypeError('Relay speech does not inherit the official async task protocol.')
      return new AsyncSpeechProtocol(this.httpClient).execute(request)
    }
    const response = await this.httpClient
      .request({
        method: 'POST',
        url: endpoint,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(relay ? {
          model: binding.upstreamModel,
          input: prompt,
          voice: values.voiceId,
          speed: values.speed,
          response_format: values.format,
          stream: false,
          metadata: {
            voice_setting: { voice_id: values.voiceId, speed: values.speed, vol: values.volume, pitch: values.pitch },
            audio_setting: { sample_rate: values.sampleRate, format: values.format, channel: 1, ...(values.format === 'mp3' ? { bitrate: 128000 } : {}) },
          },
        } : {
          model: binding.upstreamModel,
          text: prompt,
          stream: values.delivery === 'stream',
          ...(values.delivery === 'stream' ? { stream_options: { exclude_aggregated_audio: false } } : {}),
          output_format: 'hex',
          voice_setting: { voice_id: values.voiceId, speed: values.speed, vol: values.volume, pitch: values.pitch },
          audio_setting: {
            sample_rate: values.sampleRate,
            format: values.format,
            channel: 1,
            ...(values.format === 'mp3' ? { bitrate: 128000 } : {}),
          },
        }),
        signal,
        timeoutMs: 300_000,
        correlationId: requestId,
        expectedContent: relay || values.delivery === 'stream' ? 'binary' : 'json',
        maxResponseBytes: 64 * 1024 * 1024,
      })
      .catch((cause: unknown) => {
        if (signal.aborted || cause instanceof ProviderTransportError) throw cause
        throw new ProviderTransportError({
          code: 'PROVIDER_UNAVAILABLE',
          messageKey: 'audio_provider_submission_unknown',
          retryable: false,
          correlationId: requestId,
        })
      })
    const fail = (
      code: ConstructorParameters<typeof ProviderTransportError>[0]['code'],
      messageKey = 'audio_provider_rejected',
    ): never => {
      throw new ProviderTransportError({
        code,
        messageKey,
        retryable: false,
        correlationId: requestId,
      })
    }
    if (response.status === 401 || response.status === 403) fail('AUTH_INVALID')
    if (response.status === 429) fail('RATE_LIMITED')
    if (response.status < 200 || response.status >= 300) fail('PROVIDER_PROTOCOL_ERROR')
    if (relay) {
      // A complete transport response is evidence, even after local waiting stops.
      // Preserve it for the executor's scoped durable receipt; never resubmit here.
      const format = values.format === 'wav' ? 'wav' : values.format === 'opus' ? 'opus' : 'mp3'
      const contentType = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
      const accepted = format === 'mp3' ? ['audio/mpeg', 'audio/mp3'] : format === 'wav' ? ['audio/wav', 'audio/x-wav'] : ['audio/ogg', 'audio/opus']
      if (!response.body.length || !contentType || !accepted.includes(contentType)) return fail('PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
      // Binary/decode validation and the durable result receipt remain owned by the existing executor.
      return Object.freeze({ mode: 'immediate', audio: response.body, format, contentType, artifactMetadata: { voice: String(values.voiceId) }, subtitleAvailable: false })
    }
    let payload: {
      base_resp?: { status_code?: unknown }
      data?: { audio?: unknown; status?: unknown }
      extra_info?: { audio_length?: unknown; usage_characters?: unknown }
      trace_id?: unknown
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
      if (values.delivery === 'stream') {
        let terminal: typeof payload | undefined
        const lines = text.split(/\r?\n/u)
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('event:')) continue
          const raw = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed
          if (raw === '[DONE]') { if (!terminal) throw new Error('Incomplete stream.'); continue }
          if (terminal) throw new Error('Trailing stream frame.')
          const frame = JSON.parse(raw) as typeof payload
          if (frame.base_resp?.status_code !== 0 || ![1, 2].includes(Number(frame.data?.status))) throw new Error('Invalid stream frame.')
          if (frame.data?.status === 2) terminal = frame
        }
        if (!terminal) throw new Error('Incomplete stream.')
        // Default documented terminal frame is aggregated audio, not a delta. Do not duplicate chunks.
        payload = terminal
      } else payload = JSON.parse(text)
    } catch {
      return fail('PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    }
    if (!payload || typeof payload.base_resp?.status_code !== 'number')
      fail('PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    // The provider has answered. Its explicit measurements survive a failed
    // audio decode, a local save failure, or a concurrent cancellation request.
    await request.recordUsage?.(normalizeProviderUsage({ contract: 'minimax-speech', payload, receiptRevision: requestId }))
    // Do not discard a fully received result because a local abort raced with it.
    // Admission and cancellation before dispatch still use the original signal;
    // strict payload decoding and the executor's owner check remain authoritative.
    // MiniMax official errorcode.md, checked 2026-09-21. Never retry synchronous TTS here.
    const businessCode = payload.base_resp?.status_code
    if (businessCode === 1001) fail('PROVIDER_TIMEOUT')
    if (businessCode === 1004 || businessCode === 2049) fail('AUTH_INVALID')
    if (businessCode === 1002 || businessCode === 2045 || businessCode === 2056) fail('RATE_LIMITED')
    if (businessCode === 1008) fail('INVALID_INPUT', 'audio_provider_balance_insufficient')
    if (businessCode === 2013 || businessCode === 20132 || businessCode === 2042)
      fail('INVALID_INPUT', 'audio_parameters_invalid')
    if (businessCode !== 0) fail('INVALID_INPUT')
    const hex = payload.data?.audio
    if (
      payload.data?.status !== 2 ||
      typeof hex !== 'string' ||
      !hex.length ||
      hex.length > 64 * 1024 * 1024 ||
      !/^(?:[0-9a-f]{2})+$/iu.test(hex)
    ) {
      return fail('PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    }
    const format = values.format === 'wav' ? 'wav' : values.format === 'opus' ? 'opus' : 'mp3'
    const duration = payload.extra_info?.audio_length
    return Object.freeze({
      mode: 'immediate',
      audio: new Uint8Array(Buffer.from(hex, 'hex')),
      format,
      contentType: format === 'wav' ? 'audio/wav' : format === 'opus' ? 'audio/ogg' : 'audio/mpeg',
      artifactMetadata: { voice: String(values.voiceId) },
      subtitleAvailable: false,
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
        ? { providerDurationMs: duration }
        : {}),
      ...(typeof payload.trace_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(payload.trace_id)
        ? { providerRequestId: payload.trace_id }
        : {}),
    })
  }
}
