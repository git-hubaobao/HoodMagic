import { describe, expect, it } from 'vitest'
import { execution, fakeClient } from './AudioProtocolTestFixtures'
import { MiniMaxLyricsService } from './MiniMaxLyricsService'

const request = () =>
  execution('minimax.music', 'music-3.0', 'minimax_music_v1', {
    prompt: 'A summer song',
    creation: { intent: 'music', instrumental: false, musicInputMode: 'auto_lyrics' },
  })

describe('MiniMax independent lyrics text contract', () => {
  it('writes a song using the separate endpoint without returning audio', async () => {
    const fixture = fakeClient({
      base_resp: { status_code: 0 },
      lyrics: '[Verse]\nSunrise',
      song_title: 'Summer',
      style_tags: 'Folk',
    })
    const result = await new MiniMaxLyricsService({ httpClient: fixture.httpClient }).generate(request(), {
      mode: 'write_full_song',
      prompt: 'A summer song',
    })
    expect(fixture.requests[0]?.url.pathname).toBe('/v1/lyrics_generation')
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      mode: 'write_full_song',
      prompt: 'A summer song',
    })
    expect(result).toEqual({ lyrics: '[Verse]\nSunrise', songTitle: 'Summer', styleTags: 'Folk' })
  })

  it('allows edit of existing lyrics, rejects mismatched modes before submission', async () => {
    const fixture = fakeClient({ base_resp: { status_code: 0 }, lyrics: 'A newly edited verse' })
    const service = new MiniMaxLyricsService({ httpClient: fixture.httpClient })
    await service.generate(request(), { mode: 'edit', prompt: 'Continue', lyrics: 'An existing verse' })
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      mode: 'edit',
      prompt: 'Continue',
      lyrics: 'An existing verse',
    })
    await expect(service.generate(request(), { mode: 'edit', lyrics: '' })).rejects.toThrow(/invalid/)
    await expect(service.generate(request(), { mode: 'write_full_song', lyrics: 'not for this mode' })).rejects.toThrow(
      /invalid/,
    )
    expect(fixture.requests).toHaveLength(1)
  })

  it('maps provider errors without leaking raw messages or manufacturing audio', async () => {
    const fixture = fakeClient({ base_resp: { status_code: 1004, status_msg: 'private-secret' } })
    await expect(
      new MiniMaxLyricsService({ httpClient: fixture.httpClient }).generate(request(), {
        mode: 'write_full_song',
      }),
    ).rejects.toMatchObject({ code: 'AUTH_INVALID', message: 'audio_provider_rejected' })
  })
})
