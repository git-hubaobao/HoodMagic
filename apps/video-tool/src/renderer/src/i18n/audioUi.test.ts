import { describe, expect, it } from 'vitest'
import { audioControlLabel, audioOptionLabel, audioSummary } from './audioUi'

describe('audio presentation', () => {
  it('localizes schema labels without leaking internal translation keys', () => {
    for (const key of [
      'voiceId',
      'format',
      'sampleRate',
      'speed',
      'volume',
      'pitch',
      'speechRate',
      'loudnessRate',
      'pitchRate',
      'enableSubtitle',
    ]) {
      expect(audioControlLabel(key, `audio.parameter.${key}`, 'zh')).not.toContain('audio.parameter.')
      expect(audioControlLabel(key, `audio.parameter.${key}`, 'en')).not.toMatch(/[\u4e00-\u9fff]/u)
    }
  })
  it('shows system names, preserves custom names and keeps the short summary independent of other numeric controls', () => {
    const voice = { value: 'male-qn-qingse', label: '青涩青年音色' }
    expect(audioOptionLabel('voiceId', voice, 'en')).toBe('Youthful Man')
    expect(audioOptionLabel('voiceId', { value: 'my-private-voice', label: '我的音色' }, 'en')).toBe('我的音色')
    expect(audioOptionLabel('voiceId', { value: 'male-qn-qingse', label: '我的定制音色', kind: 'cloned' }, 'en')).toBe(
      '我的定制音色',
    )
    const controls = [
      { key: 'voiceId', label: '音色', kind: 'select' as const, options: [voice], defaultValue: voice.value },
      {
        key: 'format',
        label: 'format',
        kind: 'select' as const,
        options: [{ value: 'mp3', label: 'mp3' }],
        defaultValue: 'mp3',
      },
      { key: 'speed', label: 'speed', kind: 'slider' as const, defaultValue: 1, min: 0.5, max: 2, step: 0.1 },
    ]
    const values = { voiceId: voice.value, format: 'mp3', speed: 1, sampleRate: 32000, volume: 1, pitch: 0 }
    expect(audioSummary(controls, values, 'zh')).toBe('青涩青年 · MP3 · 1×')
    expect(audioSummary(controls, values, 'en')).toBe('Youthful Man · MP3 · 1×')
    expect(values.voiceId).toBe('male-qn-qingse')
    expect(audioOptionLabel('voiceId', { value: '__voice_unavailable__', label: '无可用音色' }, 'en')).toBe(
      'No available voice',
    )
  })
})
