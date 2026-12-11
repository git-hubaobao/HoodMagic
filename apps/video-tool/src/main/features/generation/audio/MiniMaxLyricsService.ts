import type { ProviderHttpClient } from '@hoodmagic/video-core'
import {
  assertBinding,
  assertMiniMaxBusinessStatus,
  fail,
  jsonResponse,
  noReferences,
  operationUrl,
} from './AudioProtocolTransport'
import type { AudioProviderExecutionInput } from './AudioProviderAdapter'

export type MiniMaxLyricsResult = Readonly<{
  lyrics: string
  songTitle?: string
  styleTags?: string
}>

/**
 * Lyrics are text, not an audio artifact. Composition may expose this through
 * a dedicated Main-only preview/edit command; never register it as an audio
 * provider adapter or make it part of a music generation submission retry.
 */
export class MiniMaxLyricsService {
  constructor(private readonly options: Readonly<{ httpClient: ProviderHttpClient }>) {}

  async generate(
    request: AudioProviderExecutionInput,
    content: Readonly<{ mode: 'write_full_song' | 'edit'; prompt?: string; lyrics?: string; title?: string }>,
  ): Promise<MiniMaxLyricsResult> {
    const { endpoint, apiKey } = assertBinding(
      request,
      'minimax.music',
      ['music-3.0', 'music-2.6'],
      'endpoint.minimax-h3.v1',
      'minimax',
    )
    noReferences(request)
    if (
      !content ||
      !['write_full_song', 'edit'].includes(content.mode) ||
      (content.prompt !== undefined && (typeof content.prompt !== 'string' || content.prompt.length > 2000)) ||
      (content.lyrics !== undefined && (typeof content.lyrics !== 'string' || content.lyrics.length > 3500)) ||
      (content.title !== undefined && (typeof content.title !== 'string' || content.title.length > 256)) ||
      (content.mode === 'edit' && !content.lyrics?.trim()) ||
      (content.mode === 'write_full_song' && content.lyrics !== undefined)
    )
      throw new TypeError('MiniMax lyrics request is invalid.')
    const payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/v1/lyrics_generation'),
      apiKey,
      {
        mode: content.mode,
        ...(content.prompt ? { prompt: content.prompt } : {}),
        ...(content.lyrics ? { lyrics: content.lyrics } : {}),
        ...(content.title ? { title: content.title } : {}),
      },
    )
    assertMiniMaxBusinessStatus(request.requestId, payload)
    if (typeof payload.lyrics !== 'string' || !payload.lyrics.trim() || payload.lyrics.length > 12_000)
      fail(request.requestId, 'PROVIDER_PROTOCOL_ERROR', 'audio_result_invalid')
    return Object.freeze({
      lyrics: payload.lyrics as string,
      ...(typeof payload.song_title === 'string' && payload.song_title.length <= 256
        ? { songTitle: payload.song_title }
        : {}),
      ...(typeof payload.style_tags === 'string' && payload.style_tags.length <= 512
        ? { styleTags: payload.style_tags }
        : {}),
    })
  }
}
