import { describe, expect, it } from 'vitest'

import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'

describe('ProviderCapabilityRegistry public manifest', () => {
  it('publishes Main-owned capabilities without credential or endpoint values', () => {
    const manifest = createBuiltInProviderCapabilityRegistry().toPublicManifest()

    expect(manifest.adapters.map((adapter) => adapter.adapterId)).toEqual([
      'bailian.anthropic',
      'bailian.chat-completions',
      'bailian.dashscope',
      'bailian.fun-music',
      'bailian.images',
      'bailian.minimax-speech',
      'bailian.qwen-audio',
      'bailian.responses',
      'bailian.speech-synthesizer',
      'bailian.wan',
      'deepseek.chat-completions',
      'google.gemini-images',
      'google.gemini-interactions',
      'google.gemini-text',
      'google.lyria',
      'google.tts',
      'google.video',
      'kling.image-expand',
      'kling.images',
      'kling.subject-completion',
      'kling.text-to-audio',
      'kling.video-to-audio',
      'kling.video',
      'minimax.anthropic',
      'minimax.chat-completions',
      'minimax.h3',
      'minimax.images',
      'minimax.music',
      'minimax.responses',
      'minimax.speech',
      'openai.chat-completions',
      'openai.images',
      'volcengine.ark-chat-completions',
      'volcengine.ark-images',
      'volcengine.seed-audio',
      'volcengine.seed-tts',
      'volcengine.seedance',
    ])
    expect(manifest.providerDefinitions.map((provider) => provider.id)).not.toContain('hoodmagic')
    expect(manifest.providerDefinitions.map((provider) => provider.id)).toContain('third-party-compatible')
    expect(manifest.adapters.some((adapter) => adapter.adapterId.startsWith('moyu.'))).toBe(false)
    expect(manifest.adapters.filter((adapter) => adapter.mediaKind === 'video')).toEqual([
      expect.objectContaining({ adapterId: 'bailian.wan' }),
      expect.objectContaining({ adapterId: 'google.video' }),
      expect.objectContaining({ adapterId: 'kling.video' }),
      expect.objectContaining({ adapterId: 'minimax.h3' }),
      expect.objectContaining({ adapterId: 'volcengine.seedance' }),
    ])
    expect(JSON.stringify(manifest)).not.toContain('credentialBindingId')
    expect(JSON.stringify(manifest)).not.toContain('resolverId')
    expect(JSON.stringify(manifest)).not.toContain('https://')
  })
})
