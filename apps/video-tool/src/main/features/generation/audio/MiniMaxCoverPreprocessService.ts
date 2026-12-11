import type { ProviderHttpClient } from '@hoodmagic/video-core'
import {
  assertBinding,
  assertMiniMaxBusinessStatus,
  fail,
  jsonResponse,
  operationUrl,
  publicAudioReferenceUrl,
} from './AudioProtocolTransport'
import type { AudioProviderExecutionInput, ProviderAudioReferenceResolver } from './AudioProviderAdapter'

export type MiniMaxCoverPreprocessResult = Readonly<{
  coverFeatureId: string
  formattedLyrics?: string
  audioDurationSeconds?: number
}>

/**
 * Optional two-step cover authoring. Feature IDs expire after 24 hours and
 * must stay Main-only until immediately submitted to the generation endpoint.
 * The normal MiniMaxMusicAdapter already supports direct one-step cover input.
 */
export class MiniMaxCoverPreprocessService {
  constructor(
    private readonly options: Readonly<{
      httpClient: ProviderHttpClient
      resolveReferences: ProviderAudioReferenceResolver
    }>,
  ) {}

  async preprocess(request: AudioProviderExecutionInput): Promise<MiniMaxCoverPreprocessResult> {
    const { endpoint, apiKey } = assertBinding(
      request,
      'minimax.music',
      ['music-cover'],
      'endpoint.minimax-h3.v1',
      'minimax',
    )
    const references = request.input.references
    if (!Array.isArray(references) || references.length !== 1)
      throw new TypeError('MiniMax cover preprocessing requires one reference.')
    const resolved = await this.options.resolveReferences({
      workflowId: request.workflowId,
      references,
      referencePolicy: request.model.capabilities.referencePolicy,
      adapterId: 'minimax.music',
      signal: request.signal,
    })
    if (resolved.length !== 1 || resolved[0]?.mediaKind !== 'audio')
      throw new TypeError('MiniMax cover preprocessing reference is invalid.')
    const ref = resolved[0]
    if (
      ref.durationMs < 6000 ||
      ref.durationMs > 360_000 ||
      ref.sizeBytes > 50 * 1024 * 1024 ||
      !['mp3', 'wav', 'flac'].includes(ref.format)
    )
      throw new TypeError('MiniMax cover preprocessing reference is invalid.')
    const payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/v1/music_cover_preprocess'),
      apiKey,
      {
        model: 'music-cover',
        ...(ref.transport.kind === 'url'
          ? { audio_url: publicAudioReferenceUrl(ref.transport.url) }
          : { audio_base64: ref.transport.data }),
      },
    )
    assertMiniMaxBusinessStatus(request.requestId, payload)
    if (typeof payload.cover_feature_id !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/u.test(payload.cover_feature_id))
      fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    const duration = payload.audio_duration
    const lyrics = payload.formatted_lyrics
    return Object.freeze({
      coverFeatureId: payload.cover_feature_id as string,
      ...(typeof lyrics === 'string' && lyrics.length <= 12_000 ? { formattedLyrics: lyrics } : {}),
      ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 6 && duration <= 360
        ? { audioDurationSeconds: duration }
        : {}),
    })
  }
}
