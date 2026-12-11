import { ProviderTransportError, type ProviderHttpClient } from '@hoodmagic/video-core'
import type { AudioProviderAdapter, AudioProviderExecutionInput, NormalizedAudioProviderResult } from './AudioProviderAdapter'
import { isActiveAudioModel } from './AudioProviderAdapter'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { assertVoiceResourceScope } from './VoiceResourceCatalog'
import { normalizeProviderUsage } from '../../../usage/CanonicalUsageNormalization'

/** Bailian-hosted MiniMax is not the MiniMax official or workspace SpeechSynthesizer contract. */
export const bailianHostedSpeechEndpoint = (base: unknown): URL => {
  if (typeof base !== 'string') throw new TypeError('Hosted speech root is missing.')
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.hostname !== 'dashscope.aliyuncs.com' || url.port || url.username ||
    url.password || url.search || url.hash || !['', '/'].includes(url.pathname))
    throw new TypeError('Hosted speech requires the Bailian China main-account root.')
  return new URL('/api/v1/services/aigc/multimodal-generation/generation', url)
}
export class BailianHostedMiniMaxSpeechAdapter implements AudioProviderAdapter {
  readonly adapterId = 'bailian.minimax-speech' as const
  readonly contractVersion = 1 as const
  constructor(private readonly client: ProviderHttpClient) {}
  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const { binding, model, signal } = request
    if (binding.adapterId !== this.adapterId || binding.contractVersion !== 1 || binding.mediaKind !== 'audio' ||
      binding.modelConfigId !== model.id || binding.providerConnectionId !== model.providerConnectionId ||
      binding.upstreamModel !== model.upstreamModel || !isActiveAudioModel(this.adapterId, binding.upstreamModel) ||
      binding.endpointSchemaId !== 'endpoint.bailian-hosted-speech.v1') throw new TypeError('Hosted speech binding is invalid.')
    const url = bailianHostedSpeechEndpoint(binding.endpointConfig.baseUrl)
    const key = binding.credentials.apiKey
    if (typeof key !== 'string' || !key.trim() || key.length > 16384) throw new TypeError('Hosted speech credential is invalid.')
    const text = request.input.prompt
    if (typeof text !== 'string' || !text.trim() || text.length > Math.min(9999, model.capabilities.maxInputChars) ||
      !Array.isArray(request.input.references) || request.input.references.length) throw new TypeError('Hosted speech input is invalid.')
    const values = createAudioParameterSchemaRegistry().validateForModel(request.input.parameterState, model).values
    assertVoiceResourceScope(binding, values.voiceId)
    const streaming = values.delivery === 'stream'
    if (streaming && values.format !== 'mp3') throw new TypeError('Hosted streaming supports MP3 output only.')
    signal.throwIfAborted()
    const fail = (code: ConstructorParameters<typeof ProviderTransportError>[0]['code'], messageKey = 'audio_result_invalid'): never => {
      throw new ProviderTransportError({ code, messageKey, retryable: false, correlationId: request.requestId })
    }
    const response = await this.client.request({
      method: 'POST', url, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...(streaming ? { 'X-DashScope-SSE': 'enable' } : {}) },
      body: JSON.stringify({ model: binding.upstreamModel, input: {
        text, output_format: 'hex', voice_setting: { voice_id: values.voiceId, speed: values.speed, vol: values.volume, pitch: values.pitch },
        audio_setting: { format: values.format, sample_rate: values.sampleRate, channel: 1, ...(values.format === 'mp3' ? { bitrate: 128000 } : {}) },
      } }), signal, timeoutMs: 300000, correlationId: request.requestId, expectedContent: streaming ? 'binary' : 'json', maxResponseBytes: 64 * 1024 * 1024,
    }).catch((cause: unknown) => {
      if (cause instanceof ProviderTransportError || signal.aborted) throw cause
      return fail('PROVIDER_UNAVAILABLE', 'audio_provider_submission_unknown')
    })
    if (response.status === 401 || response.status === 403) return fail('AUTH_INVALID')
    if (response.status === 429) return fail('RATE_LIMITED')
    if (response.status < 200 || response.status >= 300) return fail('PROVIDER_PROTOCOL_ERROR')
    type Frame = { output?: { base_resp?: { status_code?: unknown }; data?: { status?: unknown; audio?: unknown }; extra_info?: { audio_length?: unknown; usage_characters?: unknown } }; usage?: unknown; request_id?: unknown }
    let payload: Frame
    try {
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
      if (!streaming) payload = JSON.parse(raw) as Frame
      else {
        let terminal: Frame | undefined
        for (const line of raw.split(/\r?\n/u)) {
          const value = line.trim()
          if (!value || /^(?:event:|id:|retry:|:)/u.test(value)) continue
          const data = value.startsWith('data:') ? value.slice(5).trim() : value
          if (data === '[DONE]') { if (!terminal) throw new Error('Missing terminal.'); continue }
          if (terminal) throw new Error('Unexpected trailing data.')
          const frame = JSON.parse(data) as Frame
          if (frame.output?.base_resp?.status_code !== 0 || ![1,2].includes(Number(frame.output.data?.status))) throw new Error('Invalid frame.')
          if (frame.output.data?.status === 2) terminal = frame
        }
        if (!terminal) throw new Error('Incomplete stream.')
        payload = terminal
      }
    } catch { return fail('PROVIDER_PROTOCOL_ERROR') }
    const output = payload.output
    await request.recordUsage?.(normalizeProviderUsage({ contract: 'minimax-speech', payload: output, receiptRevision: request.requestId }))
    const code = output?.base_resp?.status_code
    if (code === 1004) return fail('AUTH_INVALID')
    if (code === 1002 || code === 1039) return fail('RATE_LIMITED')
    if (code !== 0) return fail('INVALID_INPUT', 'audio_provider_rejected')
    const hex = output?.data?.audio
    if (output?.data?.status !== 2 || typeof hex !== 'string' || !hex.length || hex.length > 64 * 1024 * 1024 ||
      !/^(?:[0-9a-f]{2})+$/iu.test(hex)) return fail('PROVIDER_PROTOCOL_ERROR')
    const format = values.format === 'wav' ? 'wav' : values.format === 'flac' ? 'flac' : 'mp3'
    const duration = output.extra_info?.audio_length
    return { mode: 'immediate', audio: new Uint8Array(Buffer.from(hex, 'hex')), format,
      contentType: format === 'wav' ? 'audio/wav' : format === 'flac' ? 'audio/flac' : 'audio/mpeg',
      artifactMetadata: { voice: String(values.voiceId) }, subtitleAvailable: false,
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? { providerDurationMs: duration } : {}),
      ...(typeof payload.request_id === 'string' && /^[a-z0-9._:-]{1,128}$/iu.test(payload.request_id) ? { providerRequestId: payload.request_id } : {}),
    }
  }
}
