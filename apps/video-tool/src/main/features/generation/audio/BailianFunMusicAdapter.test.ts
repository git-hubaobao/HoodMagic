import { describe, expect, it } from 'vitest'
import { bailianResponse, execution, fakeClient } from './AudioProtocolTestFixtures'
import { BailianFunMusicAdapter } from './BailianFunMusicAdapter'

const request = (model: 'fun-music-v1' | 'fun-music-preview', input: Record<string, unknown>) =>
  execution('bailian.fun-music', model, 'bailian_fun_music_v1', input)

describe('Bailian Fun-Music non-streaming contract', () => {
  it('sends lyrics without a shadow prompt and downloads audio', async () => {
    const fixture = fakeClient(bailianResponse)
    const result = await new BailianFunMusicAdapter({
      httpClient: fixture.httpClient,
      downloadClient: fixture.httpClient,
    }).execute(
      request('fun-music-v1', {
        prompt: 'Dormant description '.repeat(120),
        creation: {
          intent: 'music',
          instrumental: false,
          musicInputMode: 'lyrics',
          lyrics: 'The long summer song',
        },
      }),
    )
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      model: 'fun-music-v1',
      input: { lyrics: 'The long summer song', is_instrumental: false, format: 'mp3' },
    })
    expect(fixture.requests.map((r) => r.method)).toEqual(['POST'])
    expect(result.mode).toBe('remote_audio')
  })

  it('sends instrumental description and rejects preview lyrics-only', async () => {
    const fixture = fakeClient(bailianResponse)
    const adapter = new BailianFunMusicAdapter({
      httpClient: fixture.httpClient,
      downloadClient: fixture.httpClient,
    })
    await adapter.execute(
      request('fun-music-preview', {
        prompt: 'A piano étude',
        creation: {
          intent: 'music',
          instrumental: true,
          musicInputMode: 'description',
        },
      }),
    )
    expect(JSON.parse(fixture.requests[0]?.body as string).input).toEqual({
      prompt: 'A piano étude',
      is_instrumental: true,
      format: 'mp3',
    })
    await expect(
      adapter.execute(
        request('fun-music-preview', {
          prompt: '',
          creation: {
            intent: 'music',
            instrumental: false,
            musicInputMode: 'lyrics',
            lyrics: 'Verse five',
          },
        }),
      ),
    ).rejects.toThrow(/description/)
    await adapter.execute(
      request('fun-music-preview', {
        prompt: 'Summer folk',
        creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: 'Verse five' },
      }),
    )
    expect(JSON.parse(fixture.requests[1]?.body as string).input).toEqual({
      prompt: 'Summer folk',
      lyrics: 'Verse five',
      is_instrumental: false,
      format: 'mp3',
    })
  })

  it('rejects incomplete provider output and alien references', async () => {
    const fixture = fakeClient({ output: { finish_reason: null } })
    const adapter = new BailianFunMusicAdapter({ httpClient: fixture.httpClient })
    const input = {
      prompt: 'A gentle waltz',
      creation: {
        intent: 'music',
        instrumental: false,
        musicInputMode: 'description',
      },
    }
    await expect(adapter.execute(request('fun-music-v1', input))).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      message: 'audio_result_invalid',
    })
    await expect(
      adapter.execute(
        request('fun-music-v1', {
          ...input,
          references: [{ id: 'ref1' }],
        }),
      ),
    ).rejects.toThrow(/references/)
  })

  it('rejects Chinese non-streaming lyrics longer than 350 before making a paid request', async () => {
    const fixture = fakeClient(bailianResponse)
    const adapter = new BailianFunMusicAdapter({ httpClient: fixture.httpClient })
    await expect(
      adapter.execute(
        request('fun-music-v1', {
          prompt: '',
          creation: {
            intent: 'music',
            instrumental: false,
            musicInputMode: 'lyrics',
            lyrics: '歌'.repeat(351),
          },
        }),
      ),
    ).rejects.toThrow(/lyrics/)
    expect(fixture.requests).toHaveLength(0)
  })
})

it.each(['female', 'male'])('sends %s only for vocal v1 and strips dormant lyrics in instrumental mode', async (gender) => {
  const fixture = fakeClient(bailianResponse)
  const adapter = new BailianFunMusicAdapter({ httpClient: fixture.httpClient })
  for (const instrumental of [false, true]) {
    await adapter.execute(
      request('fun-music-v1', {
        prompt: 'Quiet evening',
        parameterState: { schemaId: 'bailian_fun_music_v1', values: { format: 'mp3', gender } },
        creation: { intent: 'music', instrumental, musicInputMode: 'lyrics', lyrics: 'A quiet evening song' },
      }),
    )
  }
  expect(JSON.parse(fixture.requests[0]!.body as string).input).toEqual({
    lyrics: 'A quiet evening song',
    gender,
    is_instrumental: false,
    format: 'mp3',
  })
  expect(JSON.parse(fixture.requests[1]!.body as string).input).toEqual({
    prompt: 'Quiet evening',
    is_instrumental: true,
    format: 'mp3',
  })
  await expect(
    adapter.execute(
      request('fun-music-preview', {
        prompt: 'Quiet evening',
        parameterState: { schemaId: 'bailian_fun_music_v1', values: { format: 'mp3', gender: 'female' } },
        creation: { intent: 'music', instrumental: false, musicInputMode: 'description' },
      }),
    ),
  ).rejects.toThrow(/gender/)
  expect(fixture.requests).toHaveLength(2)
})
