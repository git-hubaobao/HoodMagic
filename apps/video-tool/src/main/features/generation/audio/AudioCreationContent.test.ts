import { describe, expect, it } from 'vitest'
import { freezeAudioCreation, parseFrozenAudioCreation } from './AudioCreationContent'

describe('immutable audio creation content', () => {
  const longLyrics = '[Verse]\n' + 'The road is bright tonight\n'.repeat(65)

  it('keeps long lyrics outside short parameter fields, and survives JSON persistence', () => {
    const frozen = freezeAudioCreation({
      audioIntent: 'music',
      audioContent: {
        lyrics: longLyrics,
        instrumental: false,
        musicInputMode: 'lyrics',
        modePrompts: { speech: 'older draft', sound: 'rain', music: 'jazz' },
      },
    }, 'bailian.fun-music', '')
    expect(JSON.stringify(frozen)).not.toContain('older draft')
    expect(parseFrozenAudioCreation(JSON.parse(JSON.stringify(frozen)), 'bailian.fun-music', '')).toEqual(frozen)
    expect(frozen.lyrics).toBe(longLyrics)
  })

  it('preserves dormant lyrics without sending them for instrumental music', () => {
    const frozen = freezeAudioCreation({
      audioIntent: 'music',
      audioContent: { lyrics: longLyrics, instrumental: true, musicInputMode: 'lyrics' },
    }, 'bailian.fun-music', 'A gentle instrumental')
    expect(frozen).toEqual({ intent: 'music', instrumental: true, musicInputMode: 'lyrics' })
  })

  it('rejects forged cross-mode payloads and model-specific lyric limits', () => {
    expect(() => freezeAudioCreation({ audioIntent: 'speech' }, 'bailian.fun-music', 'x')).toThrow('mode')
    expect(() => freezeAudioCreation({
      audioIntent: 'speech',
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description', speechInstruction: 'whisper' },
    }, 'bailian.speech-synthesizer', 'Read this')).toThrow('does not support instruction')
    expect(() => freezeAudioCreation({
      audioIntent: 'music',
      audioContent: { lyrics: 'a'.repeat(3501), instrumental: false, musicInputMode: 'lyrics' },
    }, 'minimax.music', '')).toThrow('1–3500')
    expect(() => freezeAudioCreation({
      audioIntent: 'music',
      audioContent: { lyrics: '星光'.repeat(176), instrumental: false, musicInputMode: 'lyrics' },
    }, 'bailian.fun-music', '')).toThrow('Fun-Music lyrics')
    expect(() => freezeAudioCreation({
      audioIntent: 'music',
      audioContent: { lyrics: 'Five lines of music', instrumental: false, musicInputMode: 'lyrics' },
    }, 'bailian.fun-music', '', 'fun-music-preview')).toThrow('requires a description')
    expect(freezeAudioCreation({
      audioIntent: 'music',
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' },
    }, 'minimax.music', 'Make a cover with me', 'music-cover')).toMatchObject({ intent: 'music' })
    expect(() => parseFrozenAudioCreation({ intent: 'sound', lyrics: 'injected' },
      'volcengine.seed-audio', 'rain')).toThrow('incompatible')
  })
})

it('reads old reviewed sound snapshots without changing their persisted representation', () => {
  const old = { intent: 'sound' }; const before = JSON.stringify(old)
  expect(parseFrozenAudioCreation(old, 'volcengine.seed-audio', 'Hello')).toEqual({ intent: 'speech' })
  expect(parseFrozenAudioCreation(old, 'bailian.qwen-audio', 'Hello')).toEqual({ intent: 'speech' })
  expect(JSON.stringify(old)).toBe(before)
  expect(() => parseFrozenAudioCreation(old, 'minimax.speech', 'Hello')).toThrow()
  expect(() => freezeAudioCreation({ audioIntent: 'sound' }, 'volcengine.seed-audio', 'Hello')).toThrow()
})

it('does not validate dormant Fun-Music v1 description against active provider text limits', () => {
  const data = { audioIntent: 'music' as const, audioContent: { lyrics: 'A valid verse', instrumental: false, musicInputMode: 'lyrics' as const } }
  expect(freezeAudioCreation(data, 'bailian.fun-music', 'old draft '.repeat(250), 'fun-music-v1')).toMatchObject({ lyrics: 'A valid verse' })
  expect(() => freezeAudioCreation(data, 'bailian.fun-music', 'old draft '.repeat(250), 'fun-music-preview')).toThrow()
})

it.each(['music-3.0', 'music-2.6'])('freezes %s vocal descriptions without a separate lyrics request', (model) => {
  const frozen = freezeAudioCreation({ audioIntent: 'music', audioContent: { lyrics: 'dormant', instrumental: false, musicInputMode: 'description' } }, 'minimax.music', 'A quiet song', model)
  expect(frozen).toEqual({ intent: 'music', instrumental: false, musicInputMode: 'description' })
})
