import { describe, expect, it } from 'vitest'
import { execution, fakeClient } from './AudioProtocolTestFixtures'
import { MiniMaxCoverPreprocessService } from './MiniMaxCoverPreprocessService'

const request = () =>
  execution('minimax.music', 'music-cover', 'minimax_music_v1', {
    prompt: 'A quiet acoustic version',
    references: [{ id: 'ref1' }],
    creation: { intent: 'music', instrumental: false, musicInputMode: 'description' },
  })

describe('MiniMax cover preprocessing contract', () => {
  it('resolves one audio reference, returns bounded transient feature and ASR lyrics', async () => {
    const fixture = fakeClient({
      base_resp: { status_code: 0 },
      cover_feature_id: 'a1b2c3d4e5f67890abcdef1234567890',
      formatted_lyrics: '[Verse]\nFirst line',
      audio_duration: 90,
    })
    const service = new MiniMaxCoverPreprocessService({
      httpClient: fixture.httpClient,
      resolveReferences: async () => [
        {
          id: 'ref1',
          mediaKind: 'audio',
          format: 'mp3',
          mimeType: 'audio/mpeg',
          sizeBytes: 1024,
          durationMs: 90_000,
          transport: { kind: 'base64', data: 'AA==' },
        },
      ],
    })
    const result = await service.preprocess(request())
    expect(fixture.requests[0]?.url.pathname).toBe('/v1/music_cover_preprocess')
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      model: 'music-cover',
      audio_base64: 'AA==',
    })
    expect(result).toEqual({
      coverFeatureId: 'a1b2c3d4e5f67890abcdef1234567890',
      formattedLyrics: '[Verse]\nFirst line',
      audioDurationSeconds: 90,
    })
  })

  it('fails closed on too-short reference and malformed feature id', async () => {
    const fixture = fakeClient({ base_resp: { status_code: 0 }, cover_feature_id: 'raw secret' })
    const resolver = async () => [
      {
        id: 'ref1',
        mediaKind: 'audio' as const,
        format: 'wav' as const,
        mimeType: 'audio/wav' as const,
        sizeBytes: 1024,
        durationMs: 6000,
        transport: { kind: 'url' as const, url: 'https://example.com/song.wav' },
      },
    ]
    const service = new MiniMaxCoverPreprocessService({
      httpClient: fixture.httpClient,
      resolveReferences: resolver,
    })
    await expect(service.preprocess(request())).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR' })
    const short = new MiniMaxCoverPreprocessService({
      httpClient: fixture.httpClient,
      resolveReferences: async () => [
        {
          id: 'ref1',
          mediaKind: 'audio',
          format: 'wav',
          mimeType: 'audio/wav',
          sizeBytes: 1024,
          durationMs: 5999,
          transport: { kind: 'url', url: 'https://example.com/song.wav' },
        },
      ],
    })
    await expect(short.preprocess(request())).rejects.toThrow(/reference/)
    expect(fixture.requests).toHaveLength(1)
  })
})
