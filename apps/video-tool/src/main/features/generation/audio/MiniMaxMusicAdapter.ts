import { musicCreationContract } from '../../../../shared/musicCreationFields'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import {
  assertBinding,
  creationOf,
  formatOf,
  jsonResponse,
  minimaxAudioResult,
  MUSIC_JSON_MAX_BYTES,
  operationUrl,
  parameters,
  publicAudioReferenceUrl,
} from './AudioProtocolTransport'
import type {
  AudioProviderAdapter,
  AudioProviderExecutionInput,
  NormalizedAudioProviderResult,
  ProviderAudioReferenceResolver,
} from './AudioProviderAdapter'
import type { MiniMaxCoverSession } from './MiniMaxCoverSession'

export class MiniMaxMusicAdapter implements AudioProviderAdapter {
  readonly adapterId = 'minimax.music' as const
  readonly contractVersion = 1 as const
  constructor(
    private readonly options: Readonly<{
      httpClient: ProviderHttpClient
      resolveReferences?: ProviderAudioReferenceResolver
      coverSessions?: MiniMaxCoverSession
    }>,
  ) {}

  async execute(request: AudioProviderExecutionInput): Promise<NormalizedAudioProviderResult> {
    const { endpoint, apiKey } = assertBinding(
      request,
      this.adapterId,
      ['music-3.0', 'music-2.6', 'music-cover'],
      'endpoint.minimax-h3.v1',
      'minimax',
    )
    const creation = creationOf(request, 'music')
    const format = formatOf(parameters(request, 'minimax_music_v1'))
    const prompt = request.input.prompt
    const lyrics = creation.lyrics
    if (typeof prompt !== 'string' || !Array.isArray(request.input.references))
      throw new TypeError('MiniMax music input is invalid.')
    let body: Record<string, unknown>
    if (request.model.upstreamModel === 'music-cover') {
      if (
        prompt.trim().length < 10 ||
        prompt.length > 300 ||
        creation.instrumental !== false ||
        creation.musicInputMode === 'auto_lyrics' ||
        request.input.references.length !== 1
      )
        throw new TypeError('MiniMax cover input is invalid.')
      if (lyrics !== undefined && (typeof lyrics !== 'string' || lyrics.length < 10 || lyrics.length > 1000))
        throw new TypeError('MiniMax cover lyrics are invalid.')
      // Only a Main-confirmed, single-use session can substitute the reference
      // transport. Nothing from the persisted node/snapshot supplies this ID.
      const coverFeatureId = this.options.coverSessions?.consume(request)
      const resolved = coverFeatureId ? undefined : await this.options.resolveReferences?.({
        workflowId: request.workflowId,
        references: request.input.references,
        referencePolicy: request.model.capabilities.referencePolicy,
        adapterId: this.adapterId,
        signal: request.signal,
      })
      if (!coverFeatureId && (!resolved || resolved.length !== 1 || resolved[0]?.mediaKind !== 'audio'))
        throw new TypeError('MiniMax cover requires one resolved audio reference.')
      const reference = resolved?.[0]
      if (!coverFeatureId &&
          (!reference || reference.mediaKind !== 'audio' ||
            reference.durationMs < 6000 || reference.durationMs > 360_000 ||
            reference.sizeBytes > 50 * 1024 * 1024 || !['mp3', 'wav', 'flac'].includes(reference.format)))
        throw new TypeError('MiniMax cover reference is invalid.')
      body = {
        prompt,
        ...(lyrics ? { lyrics } : {}),
        ...(coverFeatureId ? { cover_feature_id: coverFeatureId } :
          reference?.transport.kind === 'url'
            ? { audio_url: publicAudioReferenceUrl(reference.transport.url) }
            : { audio_base64: reference?.transport.data }),
      }
    } else {
      if (
        request.input.references.length ||
        typeof creation.instrumental !== 'boolean' ||
        !['description', 'lyrics', 'auto_lyrics'].includes(String(creation.musicInputMode)) ||
        prompt.length > 2000 ||
        (creation.instrumental && !prompt.trim())
      )
        throw new TypeError('MiniMax music description is invalid.')
      const autoLyrics = musicCreationContract(this.adapterId, request.model.upstreamModel)?.inRequestLyrics === true &&
        (creation.musicInputMode === 'auto_lyrics' || creation.musicInputMode === 'description') && !creation.instrumental
      const manualLyrics = creation.musicInputMode === 'lyrics' && !creation.instrumental
      if (
        (autoLyrics && !prompt.trim()) ||
        (manualLyrics && (typeof lyrics !== 'string' || lyrics.length < 1 || lyrics.length > 3500)) ||
        (!creation.instrumental && !autoLyrics && !manualLyrics)
      )
        throw new TypeError('MiniMax music lyrics are invalid.')
      body = {
        ...(prompt.trim() ? { prompt } : {}),
        ...(manualLyrics ? { lyrics } : {}),
        ...(autoLyrics ? { lyrics_optimizer: true } : {}),
        is_instrumental: creation.instrumental,
      }
    }
    const payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/v1/music_generation'),
      apiKey,
      { model: request.model.upstreamModel, ...body, stream: false, output_format: 'hex', audio_setting: { format } },
      MUSIC_JSON_MAX_BYTES,
    )
    return minimaxAudioResult(request, payload, format)
  }
}
