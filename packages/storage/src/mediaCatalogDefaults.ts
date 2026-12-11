import type { MediaCatalogDefaults, MediaKind, MediaProviderProfile } from '@hoodmagic/image-core'
import type { V4MediaCatalogDefaults, V5MediaCatalogDefaults } from './providerConfigurationV5Contracts'

type ProviderConfigurationV5DefaultsSource = Readonly<{
  mediaModelConfigs: readonly Readonly<{
    id: string
    mediaKind: MediaKind
    adapterId?: string
  }>[]
  defaults: V5MediaCatalogDefaults
}>

const audioIntentFor = (adapterId: string | undefined): 'speech' | 'music' | 'video_to_sound' | 'text_to_sound' | undefined =>
  adapterId === 'bailian.minimax-speech' || adapterId === 'minimax.speech-async' || adapterId === 'google.tts' || adapterId === 'moyu.seed-audio' || adapterId === 'minimax.speech' || adapterId === 'bailian.speech-synthesizer' || adapterId === 'volcengine.seed-tts'
    ? 'speech'
    : adapterId === 'volcengine.seed-audio' || adapterId === 'bailian.qwen-audio'
      ? 'speech'
      : adapterId === 'google.lyria' || adapterId === 'moyu.mureka' || adapterId === 'minimax.music' || adapterId === 'bailian.fun-music'
        ? 'music'
        : adapterId === 'kling.video-to-audio' ? 'video_to_sound'
          : adapterId === 'kling.text-to-audio' ? 'text_to_sound' : undefined

export const reconcileMediaCatalogDefaults = (
  profiles: readonly MediaProviderProfile[],
  defaults: MediaCatalogDefaults,
): MediaCatalogDefaults => {
  const isRetainedModel = (id: string | undefined, mediaKind: MediaKind): boolean =>
    Boolean(
      id &&
        profiles.some((profile) =>
          profile.modelConfigs.some((model) => model.id === id && model.mediaKind === mediaKind),
        ),
    )
  return {
    ...(isRetainedModel(defaults.defaultTextModelId, 'text')
      ? { defaultTextModelId: defaults.defaultTextModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultImageModelId, 'image')
      ? { defaultImageModelId: defaults.defaultImageModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultVideoModelId, 'video')
      ? { defaultVideoModelId: defaults.defaultVideoModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultAudioModelId, 'audio')
      ? { defaultAudioModelId: defaults.defaultAudioModelId }
      : {}),
  }
}

/**
 * Retired bindings are intentionally absent from the active model collection,
 * so their stable historical ids cannot remain defaults.
 */
export const reconcileProviderConfigurationV5Defaults = (
  catalog: ProviderConfigurationV5DefaultsSource,
): V5MediaCatalogDefaults => {
  const isRetainedModel = (id: string | undefined, mediaKind: MediaKind): boolean => {
    if (!id) {
      return false
    }
    const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === id)
    return model?.mediaKind === mediaKind
  }
  const isRetainedIntent = (id: string | undefined, intent: 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'): boolean =>
    Boolean(id && catalog.mediaModelConfigs.some(model =>
      model.id === id && model.mediaKind === 'audio' && audioIntentFor(model.adapterId) === intent))

  const speechDefault = [catalog.defaults.defaultSpeechModelId, catalog.defaults.defaultSoundModelId, catalog.defaults.defaultAudioModelId].find(id => isRetainedIntent(id, 'speech'))
  return {
    ...(isRetainedModel(catalog.defaults.defaultTextModelId, 'text')
      ? { defaultTextModelId: catalog.defaults.defaultTextModelId }
      : {}),
    ...(isRetainedModel(catalog.defaults.defaultImageModelId, 'image')
      ? { defaultImageModelId: catalog.defaults.defaultImageModelId }
      : {}),
    ...(isRetainedModel(catalog.defaults.defaultVideoModelId, 'video')
      ? { defaultVideoModelId: catalog.defaults.defaultVideoModelId }
      : {}),
    ...(isRetainedModel(catalog.defaults.defaultAudioModelId, 'audio')
      ? { defaultAudioModelId: catalog.defaults.defaultAudioModelId }
      : {}),
    ...(isRetainedIntent(catalog.defaults.defaultVideoToSoundModelId, 'video_to_sound')
      ? { defaultVideoToSoundModelId: catalog.defaults.defaultVideoToSoundModelId } : {}),
    ...(isRetainedIntent(catalog.defaults.defaultTextToSoundModelId, 'text_to_sound')
      ? { defaultTextToSoundModelId: catalog.defaults.defaultTextToSoundModelId } : {}),
    ...(speechDefault ? { defaultSpeechModelId: speechDefault } : {}),
    ...(isRetainedIntent(catalog.defaults.defaultMusicModelId, 'music')
      ? { defaultMusicModelId: catalog.defaults.defaultMusicModelId } : {}),
  }
}
