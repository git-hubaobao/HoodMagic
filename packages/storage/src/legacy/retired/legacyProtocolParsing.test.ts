import { describe, expect, test } from 'vitest'

import {
  classifyLegacyModelProtocol,
  createRetiredModelBinding,
  isRetiredLegacyProtocol,
  parseRetainedLegacyProtocol,
  retainedLegacyProtocolAliases,
  retiredLegacyProtocols,
} from './legacyProtocolParsing'

describe('legacy protocol parsing', () => {
  test('maps only the five retained legacy protocol strings to their V5 adapter bindings', () => {
    expect(retainedLegacyProtocolAliases).toEqual({
      'openai-llm': 'openai.chat-completions',
      'openai-images': 'openai.images',
      'volcengine-seedance': 'volcengine.seedance',
      'hoodmagic-seedance': 'hoodmagic.seedance',
      'volcengine-audio-generation': 'volcengine.seed-audio',
    })

    expect(parseRetainedLegacyProtocol('openai-llm')).toEqual({
      protocol: 'openai-llm',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
    })
    expect(parseRetainedLegacyProtocol('openai-images')).toEqual({
      protocol: 'openai-images',
      adapterId: 'openai.images',
      contractVersion: 1,
    })
    expect(parseRetainedLegacyProtocol('volcengine-seedance')).toEqual({
      protocol: 'volcengine-seedance',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
    })
    expect(parseRetainedLegacyProtocol('hoodmagic-seedance')).toEqual({
      protocol: 'hoodmagic-seedance',
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
    })
    expect(parseRetainedLegacyProtocol('volcengine-audio-generation')).toEqual({
      protocol: 'volcengine-audio-generation',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
    })
  })

  test('does not map retired, padded, case-shifted, or unknown protocol values', () => {
    expect(parseRetainedLegacyProtocol('hoodmagic-openai-video')).toBeUndefined()
    expect(parseRetainedLegacyProtocol('openai-speech')).toBeUndefined()
    expect(parseRetainedLegacyProtocol('hoodmagic-speech')).toBeUndefined()
    expect(parseRetainedLegacyProtocol(' openai-llm')).toBeUndefined()
    expect(parseRetainedLegacyProtocol('OPENAI-LLM')).toBeUndefined()
    expect(parseRetainedLegacyProtocol('unreviewed-provider')).toBeUndefined()
    expect(parseRetainedLegacyProtocol({ protocol: 'openai-llm' })).toBeUndefined()
  })

  test('recognizes the exact retired protocol set and classifies it with the stable reason code', () => {
    expect([...retiredLegacyProtocols].sort()).toEqual(['hoodmagic-openai-video', 'openai-speech', 'hoodmagic-speech', 'moyu.chat-completions', 'moyu.anthropic', 'moyu.gemini-text', 'moyu.images', 'moyu.seedream-images', 'moyu.async-images', 'moyu.video', 'moyu.seed-audio', 'moyu.mureka'].sort())
    for (const protocol of retiredLegacyProtocols) expect(classifyLegacyModelProtocol(protocol)).toEqual({ state: 'retired', reasonCode: 'model_protocol_retired', retiredProtocol: protocol })
    expect(isRetiredLegacyProtocol('openai-speech')).toBe(true)
    expect(isRetiredLegacyProtocol('openai-speech ')).toBe(false)
    expect(isRetiredLegacyProtocol('volcengine-audio-generation')).toBe(false)

    expect(classifyLegacyModelProtocol('hoodmagic-openai-video')).toEqual({
      state: 'retired',
      reasonCode: 'model_protocol_retired',
      retiredProtocol: 'hoodmagic-openai-video',
    })
    expect(classifyLegacyModelProtocol('openai-llm')).toEqual({ state: 'retained' })
    expect(classifyLegacyModelProtocol('unreviewed-provider')).toEqual({ state: 'unsupported' })
  })

  test('constructs a bounded V5 tombstone only for valid retired audio or video model records', () => {
    expect(
      createRetiredModelBinding({
        id: 'legacy-audio-model',
        mediaKind: 'audio',
        label: 'Historic narration',
        protocol: 'openai-speech',
      }),
    ).toEqual({
      modelConfigId: 'legacy-audio-model',
      mediaKind: 'audio',
      retiredProtocol: 'openai-speech',
      label: 'Historic narration',
      retiredAtDataVersion: 5,
    })

    expect(
      createRetiredModelBinding({
        id: 'legacy-video-model',
        mediaKind: 'video',
        label: 'Historic video',
        protocol: 'hoodmagic-openai-video',
      }),
    ).toEqual({
      modelConfigId: 'legacy-video-model',
      mediaKind: 'video',
      retiredProtocol: 'hoodmagic-openai-video',
      label: 'Historic video',
      retiredAtDataVersion: 5,
    })
  })

  test('rejects malformed, non-retired, unsupported-media, and oversized tombstone candidates', () => {
    expect(
      createRetiredModelBinding({
        id: 'active-audio-model',
        mediaKind: 'audio',
        label: 'Active audio',
        protocol: 'volcengine-audio-generation',
      }),
    ).toBeUndefined()
    expect(
      createRetiredModelBinding({
        id: 'text-model',
        mediaKind: 'text',
        label: 'Historic text',
        protocol: 'openai-speech',
      }),
    ).toBeUndefined()
    expect(
      createRetiredModelBinding({
        id: '',
        mediaKind: 'audio',
        label: 'Historic audio',
        protocol: 'openai-speech',
      }),
    ).toBeUndefined()
    expect(
      createRetiredModelBinding({
        id: 'legacy-audio-model',
        mediaKind: 'audio',
        label: 'x'.repeat(201),
        protocol: 'openai-speech',
      }),
    ).toBeUndefined()
    expect(createRetiredModelBinding(null)).toBeUndefined()
  })
})
