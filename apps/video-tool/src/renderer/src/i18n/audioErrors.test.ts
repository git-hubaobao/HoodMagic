import { describe, expect, it } from 'vitest'
import { audioErrorMessage } from './audioErrors'

describe('safe audio diagnostics', () => {
  it.each([
    'audio_configuration_invalid',
    'audio_parameters_invalid',
    'audio_preparation_failed',
    'audio_provider_auth_invalid',
    'audio_provider_rate_limited',
    'audio_provider_rejected',
    'audio_music_access_restricted',
    'audio_provider_balance_insufficient',
    'audio_result_invalid',
    'audio_result_save_failed',
    'submission_unknown',
  ])('localizes %s in both languages', (code) => {
    const zh = audioErrorMessage({ code, message: 'Bearer secret https://private.invalid' }, 'zh')
    const en = audioErrorMessage({ code }, 'en')
    expect(zh).toMatch(/[\u4e00-\u9fff]/u)
    expect(en).not.toMatch(/[\u4e00-\u9fff]/u)
    expect(zh).not.toMatch(/Bearer|secret|private/u)
    expect(en).toBeTruthy()
  })
  it('recognizes bridge messages and keeps unknown failures generic', () => {
    expect(audioErrorMessage(new Error('canvas_generation_error:audio_parameters_invalid'), 'en')).toContain(
      'parameters',
    )
    expect(audioErrorMessage(new Error('Bearer secret'), 'en', true)).not.toContain('secret')
  })
})
