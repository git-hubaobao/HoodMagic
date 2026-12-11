import { describe, expect, it } from 'vitest'
import { execution, fakeClient, minimaxResponse } from './AudioProtocolTestFixtures'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'

const request = (model: 'music-3.0' | 'music-2.6' | 'music-cover', input: Record<string, unknown>) =>
  execution('minimax.music', model, 'minimax_music_v1', input)

describe('MiniMax Music HTTP contract (historical entitled accounts only)', () => {
  it.each(['music-3.0', 'music-2.6'] as const)('makes a non-streaming %s automatic-lyrics request', async (model) => {
    const fixture = fakeClient(minimaxResponse)
    const result = await new MiniMaxMusicAdapter({ httpClient: fixture.httpClient }).execute(
      request(model, {
        prompt: 'A quiet song by the sea',
        creation: {
          intent: 'music',
          instrumental: false,
          musicInputMode: 'auto_lyrics',
        },
      }),
    )
    expect(fixture.requests[0]?.url.pathname).toBe('/v1/music_generation')
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      model,
      prompt: 'A quiet song by the sea',
      lyrics_optimizer: true,
      is_instrumental: false,
      stream: false,
      output_format: 'hex',
      audio_setting: { format: 'mp3' },
    })
    expect(result).toMatchObject({ mode: 'immediate', providerDurationMs: 1250 })
  })

  it('validates cover reference and maps exactly one source URL', async () => {
    const fixture = fakeClient(minimaxResponse)
    const adapter = new MiniMaxMusicAdapter({
      httpClient: fixture.httpClient,
      resolveReferences: async () => [
        {
          id: 'ref1',
          mediaKind: 'audio',
          format: 'mp3',
          mimeType: 'audio/mpeg',
          sizeBytes: 1024,
          durationMs: 6000,
          transport: { kind: 'url', url: 'https://example.com/song.mp3' },
        },
      ],
    })
    await adapter.execute(
      request('music-cover', {
        prompt: 'Perform this as a quiet acoustic ballad',
        references: [{ id: 'ref1' }],
        creation: { intent: 'music', instrumental: false, musicInputMode: 'description' },
      }),
    )
    expect(JSON.parse(fixture.requests[0]?.body as string)).toMatchObject({
      model: 'music-cover',
      audio_url: 'https://example.com/song.mp3',
    })
  })

  it('rejects out-of-range cover lyrics and non-terminal hex without exposing response', async () => {
    const fixture = fakeClient({ ...minimaxResponse, data: { audio: 'not-hex', status: 1 } })
    const adapter = new MiniMaxMusicAdapter({ httpClient: fixture.httpClient })
    await expect(
      adapter.execute(
        request('music-3.0', {
          prompt: '',
          creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: 'A line of music' },
        }),
      ),
    ).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR', message: 'audio_result_invalid' })
    await expect(
      adapter.execute(
        request('music-cover', {
          prompt: 'Perform this as a quiet acoustic ballad',
          references: [{ id: 'ref1' }],
          creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: 'short' },
        }),
      ),
    ).rejects.toThrow(/lyrics/)
  })
})

it('rejects missing feature lyrics before consuming a confirmed session', async () => {
  const fixture = fakeClient(minimaxResponse)
  const sessions = new MiniMaxCoverSession()
  const references = [{ mediaKind: 'audio', contentHash: 'a'.repeat(64), source: { kind: 'asset', assetId: 'ref1' } }]
  const identity = {
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    modelConfigId: 'audio-model',
    providerConnectionId: 'connection',
    reference: MiniMaxCoverSession.reference(references)!,
  }
  sessions.save(identity, 'fixture_feature_identifier')
  sessions.confirm(identity, 1)
  const input = {
    ...request('music-cover', {
      prompt: 'Perform this as a quiet acoustic ballad',
      references,
      creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics' },
    }),
    nodeId: 'node-1',
    workflowRevision: 1,
  }
  const adapter = new MiniMaxMusicAdapter({ httpClient: fixture.httpClient, coverSessions: sessions })
  await expect(adapter.execute(input)).rejects.toThrow(/lyrics/)
  expect(fixture.requests).toHaveLength(0)
  await adapter.execute({
    ...input,
    input: {
      ...input.input,
      creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: 'A sufficiently long lyric' },
    },
  })
  expect(JSON.parse(fixture.requests[0]!.body as string).cover_feature_id).toBe('fixture_feature_identifier')
})

it.each(['music-3.0', 'music-2.6'] as const)('compiles %s description into the built-in lyrics optimizer', async (model) => {
  const fixture = fakeClient(minimaxResponse)
  await new MiniMaxMusicAdapter({ httpClient: fixture.httpClient }).execute(request(model, { prompt: 'A quiet song', creation: { intent: 'music', instrumental: false, musicInputMode: 'description' } }))
  expect(fixture.requests).toHaveLength(1)
  expect(JSON.parse(fixture.requests[0]!.body as string)).toMatchObject({ lyrics_optimizer: true, prompt: 'A quiet song', is_instrumental: false })
  expect(JSON.parse(fixture.requests[0]!.body as string)).not.toHaveProperty('lyrics')
})
