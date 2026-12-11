import { musicCreationContract, musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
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
} from './AudioProtocolTransport'
import type {
  AudioProviderAdapter,
  AudioProviderExecutionInput,
  NormalizedAudioProviderResult,
} from './AudioProviderAdapter'

export class BailianFunMusicAdapter implements AudioProviderAdapter {
  readonly adapterId = 'bailian.fun-music' as const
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
      ['fun-music-v1', 'fun-music-preview'],
      'endpoint.bailian-audio.v1',
      'bailian',
    )
    noReferences(request)
    const contract = musicCreationContract(this.adapterId, request.model.upstreamModel)!
    const creation = creationOf(request, 'music')
    const values = parameters(request, 'bailian_fun_music_v1')
    const format = formatOf(values)
    if (
      values.gender !== undefined &&
      (request.model.upstreamModel !== 'fun-music-v1' || !['female', 'male'].includes(String(values.gender)))
    )
      throw new TypeError('Fun-Music gender is invalid.')
    if (
      typeof creation.instrumental !== 'boolean' ||
      !contract.musicInputModes.some((mode) => mode === creation.musicInputMode)
    )
      throw new TypeError('Fun-Music creation content is invalid.')
    const prompt = request.input.prompt
    const lyrics = creation.lyrics
    if (
      typeof prompt !== 'string' ||
      prompt.length > 9999 ||
      (!musicDescriptionIsDormant('bailian_fun_music_v1', request.model.upstreamModel, creation) && prompt.length > contract.promptMax) ||
      ((creation.musicInputMode !== 'lyrics' || creation.instrumental) && !prompt.trim()) ||
      (request.model.upstreamModel === 'fun-music-preview' && !prompt.trim())
    )
      throw new TypeError('Fun-Music description is invalid.')
    const useLyrics = creation.musicInputMode === 'lyrics' && creation.instrumental === false
    // Non-streaming documented limits: Chinese 5-350 characters, English 5-2000.
    // Mixed-language lyrics take the conservative Chinese bound.
    if (
      useLyrics &&
      (typeof lyrics !== 'string' || lyrics.length < contract.lyricsMin || lyrics.length > (/\p{Script=Han}/u.test(lyrics) ? contract.hanLyricsMax! : contract.lyricsMax))
    )
      throw new TypeError('Fun-Music lyrics are invalid.')
    const payload = await jsonResponse(
      this.options.httpClient,
      request,
      operationUrl(endpoint, '/api/v1/services/audio/music/generation'),
      apiKey,
      {
        model: request.model.upstreamModel,
        input: {
          ...(useLyrics
            ? { ...(request.model.upstreamModel === 'fun-music-preview' ? { prompt } : {}), lyrics }
            : { prompt }),
          is_instrumental: creation.instrumental,
          ...(!creation.instrumental && values.gender !== undefined ? { gender: values.gender } : {}),
          format,
        },
      },
    )
    // Non-streaming music returns a signed URL and final stop marker.
    return bailianAudioResult(
      this.options.downloadClient ?? createBailianAudioDownloadClient(),
      request,
      payload,
      format,
    )
  }
}
