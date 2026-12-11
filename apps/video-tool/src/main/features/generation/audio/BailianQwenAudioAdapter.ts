import type { ProviderHttpClient } from '@hoodmagic/video-core'
import {
  assertBinding,
  bailianAudioResult,
  createBailianAudioDownloadClient,
  creationOf,
  formatOf,
  jsonResponse,
  operationUrl,
  parameters,
  promptOf,
  publicAudioReferenceUrl,
} from './AudioProtocolTransport'
import type {
  AudioProviderAdapter,
  AudioProviderExecutionInput,
  NormalizedAudioProviderResult,
  ProviderAudioReferenceResolver,
} from './AudioProviderAdapter'

/** Qwen Audio generation is not the older Qwen-TTS multimodal-generation endpoint. */
export class BailianQwenAudioAdapter implements AudioProviderAdapter {
  readonly adapterId = 'bailian.qwen-audio' as const
  readonly contractVersion = 1 as const

  constructor(
    private readonly options: Readonly<{
      httpClient: ProviderHttpClient
      resolveReferences?: ProviderAudioReferenceResolver
      /** Inject only an equivalent no-redirect downloader (tests/native transport). */
      downloadClient?: ProviderHttpClient
    }>,
  ) {}

  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const { endpoint, apiKey } = assertBinding(
      request,
      this.adapterId,
      ['qwen-audio-3.1-tts-next'],
      'endpoint.bailian-audio.v1',
      'bailian',
    )
    creationOf(request, 'speech')
    const prompt = promptOf(request, 3000)
    const format = formatOf(parameters(request, 'bailian_qwen_audio_v1'))
    if (!Array.isArray(request.input.references) || request.input.references.length > 3)
      throw new TypeError('Qwen audio references are invalid.')
    const refs = request.input.references.length
      ? await this.options.resolveReferences?.({
          workflowId: request.workflowId,
          references: request.input.references,
          referencePolicy: request.model.capabilities.referencePolicy,
          adapterId: this.adapterId,
          signal: request.signal,
        })
      : []
    if (
      !refs ||
      refs.length !== request.input.references.length ||
      refs.some(
        (ref) =>
          ref.mediaKind !== 'audio' ||
          ref.durationMs > 30_000 ||
          ref.sizeBytes > 10 * 1024 * 1024 ||
          !['wav', 'mp3', 'opus'].includes(ref.format),
      )
    )
      throw new TypeError('Qwen audio requires resolved audio references.')
    const references = refs.map((ref) => {
      if (ref.mediaKind !== 'audio') throw new TypeError('Qwen reference must be audio.')
      return ref.transport.kind === 'url'
        ? { audio_url: publicAudioReferenceUrl(ref.transport.url) }
        : { audio_data: `data:${ref.mimeType};base64,${ref.transport.data}` }
    })
    const rawOrdinals = request.input.mentionedAudioOrdinals
    const mentioned = rawOrdinals === undefined ? [] : rawOrdinals
    if (!Array.isArray(mentioned) || new Set(mentioned).size !== mentioned.length ||
        mentioned.some((ordinal) =>
          !Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > references.length ||
          !prompt.includes(`@voice${ordinal}`)))
      throw new TypeError('Qwen audio material mentions are invalid.')
    const missing = references.flatMap((_, index) =>
      mentioned.includes(index + 1) ? [] : [`@voice${index + 1}`])
    const providerPrompt = missing.length ? `${prompt}\n${missing.join(' ')}` : prompt
    if (providerPrompt.length > 3_000)
      throw new TypeError('Qwen audio prompt exceeds its exact model limit.')
    const payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/api/v1/services/audio/tts/SpeechSynthesizer'),
      apiKey,
      {
        model: request.model.upstreamModel,
        input: { text_prompt: providerPrompt, format, ...(references.length ? { references } : {}) },
      },
    )
    return bailianAudioResult(
      this.options.downloadClient ?? createBailianAudioDownloadClient(),
      request,
      payload,
      format,
    )
  }
}
