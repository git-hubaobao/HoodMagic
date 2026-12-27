import { BAILIAN_SPEECH_MODELS } from './VoiceResourceCapabilities'
import { assertVoiceResourceScope } from './VoiceResourceCatalog'
import { ProviderTransportError, type ProviderHttpClient } from '@hoodmagic/video-core'
import {
  assertBinding,
  bailianAudioResult,
  createBailianAudioDownloadClient,
  creationOf,
  formatOf,
  jsonResponse,
  noReferences,
  operationUrl,
  parameters,
  promptOf,
} from './AudioProtocolTransport'
import type {
  AudioProviderAdapter,
  AudioProviderExecutionInput,
  NormalizedAudioProviderResult,
} from './AudioProviderAdapter'

export class BailianSpeechSynthesizerAdapter implements AudioProviderAdapter {
  readonly adapterId = 'bailian.speech-synthesizer' as const
  readonly contractVersion = 1 as const
  constructor(
    private readonly options: Readonly<{
      httpClient: ProviderHttpClient
      /** Inject only an equivalent no-redirect downloader (tests/native transport). */
      downloadClient?: ProviderHttpClient
    }>,
  ) {}

  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const { endpoint, apiKey } = assertBinding(
      request,
      this.adapterId,
      BAILIAN_SPEECH_MODELS,
      'endpoint.bailian-audio.v1',
      'bailian',
    )
    noReferences(request)
    const creation = creationOf(request, 'speech')
    if (creation.speechInstruction !== undefined)
      throw new TypeError('Speech instruction requires a model-specific verified contract.')
    const prompt = promptOf(request, request.model.capabilities.maxInputChars)
    const values = parameters(request, 'bailian_speech_v1')
    const format = formatOf(values)
    if (
      typeof values.voiceId !== 'string' ||
      values.voiceId === '__none__' ||
      values.voiceId === '__voice_unavailable__' ||
      values.voiceId.length > 128
    )
      throw new TypeError('Bailian speech voice is invalid.')
    assertVoiceResourceScope(request.binding, values.voiceId)
    const body = { model: request.model.upstreamModel, input: { text: prompt, voice: values.voiceId, format } }
    let payload: Awaited<ReturnType<typeof jsonResponse>>
    if (values.delivery === 'stream') {
      const response = await this.options.httpClient.request({
        method: 'POST', url: operationUrl(endpoint, '/api/v1/services/audio/tts/SpeechSynthesizer'),
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'X-DashScope-SSE': 'enable' },
        body: JSON.stringify(body), signal: request.signal, timeoutMs: 300000, correlationId: request.requestId, expectedContent: 'binary', maxResponseBytes: 64 * 1024 * 1024,
      }).catch((error: unknown) => {
        if (error instanceof ProviderTransportError || request.signal.aborted) throw error
        throw new ProviderTransportError({ code: 'PROVIDER_UNAVAILABLE', messageKey: 'audio_provider_submission_unknown', retryable: false, correlationId: request.requestId })
      })
      if (response.status !== 200) throw new ProviderTransportError({ code: response.status === 401 || response.status === 403 ? 'AUTH_INVALID' : response.status === 429 ? 'RATE_LIMITED' : response.status >= 500 ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_PROTOCOL_ERROR', messageKey: 'audio_provider_rejected', retryable: false, correlationId: request.requestId })
      let terminal: Record<string, unknown> | undefined
      try {
        for (const line of new TextDecoder('utf-8', { fatal: true }).decode(response.body).split(/\r?\n/u)) {
          const value = line.trim()
          if (!value || /^(?:event:|id:|retry:|:)/u.test(value)) continue
          const raw = value.startsWith('data:') ? value.slice(5).trim() : value
          if (raw === '[DONE]') { if (!terminal) throw new Error('Incomplete stream.'); continue }
          if (terminal) throw new Error('Trailing stream frame.')
          const frame = JSON.parse(raw) as Record<string, unknown>
          if (!frame || frame.code || !frame.output || typeof frame.output !== 'object') throw new Error('Invalid frame.')
          if ((frame.output as { finish_reason?: unknown }).finish_reason === 'stop') terminal = frame
        }
        if (!terminal) throw new Error('Incomplete stream.')
      } catch { throw new ProviderTransportError({ code: 'PROVIDER_UNAVAILABLE', messageKey: 'audio_provider_submission_unknown', retryable: false, correlationId: request.requestId }) }
      payload = terminal
    } else payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/api/v1/services/audio/tts/SpeechSynthesizer'),
      apiKey,
      body,
    )
    const result = await bailianAudioResult(
      this.options.downloadClient ?? createBailianAudioDownloadClient(),
      request,
      payload,
      format,
    )
    return result.mode !== 'polling' ? { ...result, artifactMetadata: { voice: values.voiceId } } : result
  }
}
