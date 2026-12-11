import { describe, expect, it } from 'vitest'
import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'
describe('two-mode defaults migration', () => {
  it('retains hosted MiniMax speech independently from music and legacy sound defaults', () => {
    const models = [
      { id: 'hosted', mediaKind: 'audio' as const, adapterId: 'bailian.minimax-speech' },
      { id: 'foreign', mediaKind: 'audio' as const, adapterId: 'unreviewed.speech' },
      { id: 'music', mediaKind: 'audio' as const, adapterId: 'moyu.mureka' },
    ]
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs: models, defaults: {
      defaultSpeechModelId: 'hosted', defaultMusicModelId: 'music',
    } })).toEqual({ defaultSpeechModelId: 'hosted', defaultMusicModelId: 'music' })
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs: models, defaults: {
      defaultSpeechModelId: 'foreign', defaultMusicModelId: 'hosted',
    } })).toEqual({})
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs: models, defaults: {
      defaultSoundModelId: 'hosted',
    } })).toEqual({ defaultSpeechModelId: 'hosted' })
  })
  const mediaModelConfigs = [{ id: 'speech', mediaKind: 'audio' as const, adapterId: 'minimax.speech' },
    { id: 'old-sound', mediaKind: 'audio' as const, adapterId: 'bailian.qwen-audio' },
    { id: 'music', mediaKind: 'audio' as const, adapterId: 'minimax.music' }]
  it('preserves valid speech first, then migrates reviewed sound, then generic speech', () => {
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs, defaults: { defaultSpeechModelId: 'speech', defaultSoundModelId: 'old-sound', defaultMusicModelId: 'music' } })).toEqual({ defaultSpeechModelId: 'speech', defaultMusicModelId: 'music' })
    const migrated = reconcileProviderConfigurationV5Defaults({ mediaModelConfigs, defaults: { defaultSpeechModelId: 'missing', defaultSoundModelId: 'old-sound', defaultAudioModelId: 'music' } })
    expect(migrated).toEqual({ defaultSpeechModelId: 'old-sound', defaultAudioModelId: 'music' })
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs, defaults: migrated })).toEqual(migrated)
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs, defaults: { defaultSoundModelId: 'missing', defaultAudioModelId: 'speech' } }).defaultSpeechModelId).toBe('speech')
    expect(reconcileProviderConfigurationV5Defaults({ mediaModelConfigs, defaults: { defaultSoundModelId: 'missing', defaultAudioModelId: 'music' } }).defaultSpeechModelId).toBeUndefined()
  })
})
