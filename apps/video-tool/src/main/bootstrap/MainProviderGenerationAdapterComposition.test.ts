import { describe, expect, it } from 'vitest'

import { createMainProviderGenerationAdapterRegistry } from './MainProviderGenerationAdapterComposition'

describe('createMainProviderGenerationAdapterRegistry', () => {
  it('registers the reviewed live Main composition contracts with their actual surfaces', () => {
    const registry = createMainProviderGenerationAdapterRegistry()

    expect(
      registry.list().map((registration) => ({
        adapterId: registration.adapterId,
        mediaKind: registration.mediaKind,
        surfaces: registration.supportedSurfaces,
        runtimeRegistrationKey: registration.runtimeRegistrationKey,
      })).sort((a, b) => a.adapterId.localeCompare(b.adapterId)),
    ).toEqual([
      ...([
        ['google.gemini-text', 'text'], ['bailian.responses', 'text'],
        ['bailian.anthropic', 'text'], ['bailian.dashscope', 'text'],
        ['minimax.responses', 'text'], ['minimax.anthropic', 'text'],
        ['kling.image-expand', 'image'], ['kling.subject-completion', 'image'],
        ['bailian.images', 'image'], ['kling.images', 'image'], ['google.video', 'video'], ['kling.video', 'video'], ['google.tts', 'audio'], ['google.lyria', 'audio'], ['kling.text-to-audio', 'audio'],
        ['kling.video-to-audio', 'audio'], ['bailian.minimax-speech', 'audio'],
        ] as const).map(([adapterId, mediaKind]) => ({
        adapterId, mediaKind, surfaces: mediaKind === 'text' ? ['canvas'] : ['chat', 'canvas'],
        runtimeRegistrationKey: `main.runtime.${adapterId}.v1`,
      })),
      { adapterId: 'bailian.chat-completions', mediaKind: 'text', surfaces: ['canvas'], runtimeRegistrationKey: 'main.workflow.text.bailian-chat-completions.v1' },
      { adapterId: 'bailian.fun-music', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.bailian-fun-music.v1' },
      { adapterId: 'bailian.qwen-audio', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.bailian-qwen-audio.v1' },
      { adapterId: 'bailian.speech-synthesizer', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.bailian-speech-synthesizer.v1' },
      { adapterId: 'bailian.wan', mediaKind: 'video', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.video.bailian-wan.v1' },
      { adapterId: 'deepseek.chat-completions', mediaKind: 'text', surfaces: ['canvas'], runtimeRegistrationKey: 'main.workflow.text.deepseek-chat-completions.v1' },
      { adapterId: 'google.gemini-images', mediaKind: 'image', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.image.google-gemini-images.v1' },
      { adapterId: 'google.gemini-interactions', mediaKind: 'image', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.image.google-gemini-interactions.v1' },
      {
        adapterId: 'minimax.chat-completions',
        mediaKind: 'text',
        surfaces: ['canvas'],
        runtimeRegistrationKey: 'main.workflow.text.minimax-chat-completions.v1',
      },
      {
        adapterId: 'minimax.h3', mediaKind: 'video', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.video.minimax-h3.v1',
      },
      {
        adapterId: 'minimax.images',
        mediaKind: 'image',
        surfaces: ['chat', 'canvas'],
        runtimeRegistrationKey: 'main.image.minimax-images.v1',
      },
      { adapterId: 'minimax.music', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.minimax-music.v1' },
      {
        adapterId: 'minimax.speech', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.minimax-speech.v1',
      },
      {
        adapterId: 'openai.chat-completions',
        mediaKind: 'text',
        surfaces: ['canvas'],
        runtimeRegistrationKey: 'main.workflow.text.openai-chat-completions.v1',
      },
      {
        adapterId: 'openai.images',
        mediaKind: 'image',
        surfaces: ['chat', 'canvas'],
        runtimeRegistrationKey: 'main.image.openai-images.v1',
      },
      {
        adapterId: 'volcengine.ark-chat-completions',
        mediaKind: 'text',
        surfaces: ['canvas'],
        runtimeRegistrationKey: 'main.workflow.text.volcengine-ark-chat-completions.v1',
      },
      {
        adapterId: 'volcengine.ark-images',
        mediaKind: 'image',
        surfaces: ['chat', 'canvas'],
        runtimeRegistrationKey: 'main.image.volcengine-ark-images.v1',
      },
      {
        adapterId: 'volcengine.seed-audio',
        mediaKind: 'audio',
        surfaces: ['chat', 'canvas'],
        runtimeRegistrationKey: 'main.audio.volcengine-seed-audio.v1',
      },
      { adapterId: 'volcengine.seed-tts', mediaKind: 'audio', surfaces: ['chat', 'canvas'], runtimeRegistrationKey: 'main.audio.volcengine-seed-tts.v1' },
      {
        adapterId: 'volcengine.seedance',
        mediaKind: 'video',
        surfaces: ['chat', 'canvas'],
        runtimeRegistrationKey: 'main.video.volcengine-seedance.v1',
      },
    ].sort((a, b) => a.adapterId.localeCompare(b.adapterId)))
    expect(() => registry.require('openai.chat-completions', 1, 'text', 'chat')).toThrow(
      'The selected provider runtime adapter is unavailable.',
    )
  })

  it('rejects metadata-only runtime activation and requires each surface execution contract', () => {
    const registry = createMainProviderGenerationAdapterRegistry()

    expect(() =>
      registry.activateRuntime('main.image.openai-images.v1', {
        surface: 'chat',
        runtime: Object.freeze({}),
      }),
    ).toThrow('does not expose the required chat execution contract')

    expect(() =>
      registry.activateRuntime('main.image.openai-images.v1', {
        surface: 'chat',
        runtime: Object.freeze({ prepare: async () => undefined, execute: async () => undefined }),
      }),
    ).not.toThrow()
  })

  it('cannot activate the retired SD2 runtime', () => {
    const registry = createMainProviderGenerationAdapterRegistry()

    for (const registrationKey of ['main.video.hoodmagic-seedance.v1']) {
      expect(() =>
        registry.activateRuntime(registrationKey, {
          surface: 'chat',
          runtime: { createTask: async () => undefined },
        }),
      ).toThrow('is unavailable')
    }
  })
})
