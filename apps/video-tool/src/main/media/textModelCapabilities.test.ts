import { describe, expect, it } from 'vitest'

import { normalizeTextModelCapabilityInput, resolveTextConnectionDefaults, resolveTextModelCapabilities, resolveTextInputPolicy } from './textModelCapabilities'
import { textGenerationInputLimits } from '@hoodmagic/video-core'
import { MediaConfigurationV5CatalogValidator } from './MediaConfigurationV5CatalogValidator'
import { builtInEndpointSchemas } from './registry/builtInProviderSchemas'
import type { ProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'

describe('resolveTextModelCapabilities', () => {
  it('uses explicit catalog capabilities without inspecting the model name', () => {
    expect(
      resolveTextModelCapabilities('gpt-5-compatible-proxy', {
        textToText: true,
        tokenParameter: 'max_tokens',
        supportsTemperature: true,
        supportsImageInput: true,
        maxInputChars: 8_000,
      }),
    ).toEqual({
      tokenParameter: 'max_tokens',
      supportsTemperature: true,
      supportsImageInput: true,
      maxInputChars: 8_000,
      source: 'catalog',
    })
  })

  it('uses conservative defaults for pre-capability catalog records without model-name inference', () => {
    expect(resolveTextModelCapabilities('gpt-5.5', { textToText: true })).toMatchObject({
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
      supportsImageInput: false,
      source: 'legacy_inference',
    })
    expect(resolveTextModelCapabilities('gpt-compatible', { textToText: true })).toMatchObject({
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
      supportsImageInput: false,
      source: 'legacy_inference',
    })
  })

  it('normalizes explicit persisted capabilities and rejects unknown or unsafe fields', () => {
    expect(normalizeTextModelCapabilityInput({ textToText: true })).toEqual({
      textToText: true,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
    })
    expect(
      normalizeTextModelCapabilityInput({
        textToText: true,
        tokenParameter: 'max_tokens',
        supportsTemperature: true,
        supportsImageInput: true,
        maxInputChars: 8_000,
      }),
    ).toEqual({
      textToText: true,
      tokenParameter: 'max_tokens',
      supportsTemperature: true,
      supportsImageInput: true,
      maxInputChars: 8_000,
    })
    expect(normalizeTextModelCapabilityInput({ textToText: true, extra: true })).toBeUndefined()
    expect(normalizeTextModelCapabilityInput({ textToText: true, maxInputChars: 0 })).toBeUndefined()
  })

  it('normalizes Responses capabilities to max_output_tokens without changing legacy Chat defaults', () => {
    expect(
      normalizeTextModelCapabilityInput({
        textToText: true,
        protocol: 'responses',
        supportsTemperature: false,
      }),
    ).toEqual({
      textToText: true,
      protocol: 'responses',
      tokenParameter: 'max_output_tokens',
      supportsTemperature: false,
    })
    expect(
      normalizeTextModelCapabilityInput({
        textToText: true,
        protocol: 'responses',
        tokenParameter: 'max_tokens',
        supportsTemperature: false,
      }),
    ).toBeUndefined()
    expect(
      resolveTextModelCapabilities('new-responses-model', {
        textToText: true,
        protocol: 'responses',
      }),
    ).toMatchObject({
      protocol: 'responses',
      tokenParameter: 'max_output_tokens',
    })
  })
})

describe('Main text input policy', () => {
  it('uses the smallest application, exact model and connection output ceiling for display and dispatch', () => {
    const capabilities = resolveTextModelCapabilities('gpt-6.1-sol', { textToText: true, protocol: 'responses', tokenParameter: 'max_output_tokens', supportsTemperature: false, maxOutputTokens: 12000 }, { textOutputTokenLimit: '9000' })
    expect(resolveTextInputPolicy('gpt-6.1-sol', capabilities, { adapterId: 'openai.chat-completions' }).parameters)
      .toMatchObject({ maxOutputTokens: 9000, defaultMaxTokens: 9000, supportsTemperature: false, includesReasoningTokens: true, limitSource: 'connection' })
    expect(resolveTextInputPolicy('gpt-6.1-sol', { ...capabilities, connectionMaxOutputTokens: 20000 }, { adapterId: 'openai.chat-completions' }).parameters)
      .toMatchObject({ maxOutputTokens: 12000, defaultMaxTokens: 12000, limitSource: 'model' })
    expect(resolveTextInputPolicy('gpt-6.1-sol', { supportsTemperature: false, maxOutputTokens: 128000 }, { adapterId: 'openai.chat-completions', connectionMaxOutputTokens: 64000 }).parameters)
      .toMatchObject({ maxOutputTokens: 32768, defaultMaxTokens: 32768, limitSource: 'application' })
    expect(resolveTextInputPolicy('unknown-compatible', { maxOutputTokens: 32768 }, { adapterId: 'thirdparty.openai-compatible-text' }).parameters)
      .toMatchObject({ maxOutputTokens: 4096, defaultMaxTokens: 4096, limitSource: 'conservative' })
    for (const value of ['-1', '1.5', 'abc', '1000001', 0]) expect(() => resolveTextConnectionDefaults({ textOutputTokenLimit: value })).toThrow()
    expect(normalizeTextModelCapabilityInput({ textToText: true, maxOutputTokens: 2048 })).toMatchObject({ maxOutputTokens: 2048 })
    expect(normalizeTextModelCapabilityInput({ textToText: true, maxOutputTokens: 1.5 })).toBeUndefined()
    const validator = new MediaConfigurationV5CatalogValidator({} as ProviderCapabilityRegistry), schema = builtInEndpointSchemas().find(item => item.id === 'endpoint.openai-compatible.v1')!
    expect(validator.validateEndpointConfig(schema, { baseUrl: 'https://fixture.invalid/v1', textOutputTokenLimit: '9000' })).toMatchObject({ textOutputTokenLimit: '9000' })
    for (const value of ['0', '1.5', '-1', '1000001', 'unbounded']) expect(() => validator.validateEndpointConfig(schema, { baseUrl: 'https://fixture.invalid/v1', textOutputTokenLimit: value })).toThrow('endpoint_schema_invalid')
  })
  it('projects the executable visual path and distinguishes derived frames from native video/audio', () => {
    const policy = resolveTextInputPolicy('gpt-6-astra', { supportsImageInput: true }, { protocol: 'responses' })
    expect(policy).toMatchObject({
      accountValidation: 'unverified',
      acceptedMediaKinds: ['image', 'video'],
      image: { mode: 'native', representation: 'input_image', transport: 'inline-data-url' },
      video: { mode: 'frame-analysis', timestamped: true, includesAudio: false, maxSampledFrames: 8,
        maxBytes: 200 * 1024 * 1024, maxSampledDurationSeconds: 120, maxReferences: 4 },
      audio: { mode: 'transcription-required', configurationTarget: 'providers' },
      videoAudio: { mode: 'transcription-required' },
    })
    expect(policy.video.maxBytes).toBeLessThanOrEqual(textGenerationInputLimits.maxVideoBytes)
    expect(policy.video.maxSampledDurationSeconds).toBeLessThanOrEqual(textGenerationInputLimits.maxVideoSampleSeconds)
    expect(policy.mixedInputs.maxTotalReferences).toBe(textGenerationInputLimits.maxAttachments)
    expect(Object.isFrozen(policy)).toBe(true)
    expect(Object.isFrozen(policy.video)).toBe(true)
  })

  it('does not grant image/video from a known name, directory name, or audio generation capability', () => {
    for (const upstreamModel of ['gpt-6-astra', 'gpt-image-2.5-flare', 'seed-audio-1.0', 'unreviewed-model']) {
      expect(resolveTextInputPolicy(upstreamModel, { textToText: true }, { basicCompatible: true })).toMatchObject({
        source: 'basic-compatible', acceptedMediaKinds: [],
        image: { mode: 'blocked', maxReferences: 0 },
        video: { mode: 'blocked', maxReferences: 0 },
        markdown: { mode: 'text-context' },
        audio: { mode: 'transcription-required' },
      })
    }
  })

  it('projects exact Bailian parameter contracts without widening unknown or compatible connections', () => {
    const input = { textToText: true, supportsImageInput: true }
    expect(resolveTextInputPolicy('qwen-audio-turbo', input, { adapterId: 'bailian.dashscope' }).parameters)
      .toMatchObject({ maxOutputTokens: 1500, defaultMaxTokens: 1500, temperatureMaxExclusive: 2 })
    expect(resolveTextInputPolicy('qwen-audio-turbo-latest', input, { adapterId: 'bailian.dashscope' }).parameters)
      .toMatchObject({ maxOutputTokens: 2048, defaultMaxTokens: 2048, temperatureMaxExclusive: 2 })
    for (const adapterId of ['bailian.chat-completions', 'bailian.responses', 'bailian.anthropic']) {
      expect(resolveTextInputPolicy('qwen3.6-plus', input, { adapterId }).parameters)
        .toMatchObject({ maxOutputTokens: 32768, defaultMaxTokens: 4096, temperatureMaxExclusive: 2 })
    }
    expect(resolveTextInputPolicy('qwen-audio-turbo', input, { adapterId: 'bailian.unreviewed' }).parameters).toMatchObject({ maxOutputTokens: 4096, limitSource: 'conservative' })
    expect(resolveTextInputPolicy('qwen-audio-turbo', input, { adapterId: 'bailian.dashscope', basicCompatible: true }).parameters).toMatchObject({ maxOutputTokens: 4096, limitSource: 'conservative' })
  })

  it('keeps exact output ceilings and region notices separate from unknown and compatible models', () => {
    const input = { textToText: true }
    for (const model of ['qwen3.5-397b-a17b', 'qwen3.5-122b-a10b', 'qwen3.5-27b', 'qwen3.5-35b-a3b']) {
      expect(resolveTextInputPolicy(model, input, { adapterId: 'bailian.dashscope' }).parameters?.maxOutputTokens).toBe(8192)
    }
    expect(resolveTextInputPolicy('qwen-max', input, { adapterId: 'bailian.chat-completions' }).parameters?.maxOutputTokens).toBe(4096)
    for (const adapterId of ['bailian.chat-completions', 'bailian.dashscope']) {
      expect(resolveTextInputPolicy('qwen-plus-character-ja', input, { adapterId }).regionRestriction).toBe('singapore')
    }
    expect(resolveTextInputPolicy('qwen-audio-turbo', input, { adapterId: 'bailian.dashscope' }).regionRestriction).toBe('beijing')
    for (const adapterId of ['bailian.responses', 'thirdparty.openai-compatible-text', 'bailian.unreviewed']) {
      expect(resolveTextInputPolicy('qwen-plus-character-ja', input, { adapterId }).regionRestriction).toBeUndefined()
    }
    expect(resolveTextInputPolicy('qwen-plus-character-ja', input, { adapterId: 'bailian.dashscope', basicCompatible: true }).regionRestriction).toBeUndefined()
  })

  it('marks only the exact Google legacy models and official adapter as account restricted', () => {
    const input = { textToText: true }
    for (const model of ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro']) {
      expect(resolveTextInputPolicy(model, input, { adapterId: 'google.gemini-text' }).accountRestriction)
        .toBe('existing-active-users-only')
      expect(resolveTextInputPolicy(model, input, { adapterId: 'thirdparty.openai-compatible-text' }).accountRestriction).toBeUndefined()
    }
    expect(resolveTextInputPolicy('gemini-3.8-flash', input, { adapterId: 'google.gemini-text' }).accountRestriction).toBeUndefined()
    expect(resolveTextInputPolicy('gemini-2.5-pro', input, { adapterId: 'google.gemini-text', basicCompatible: true }).accountRestriction).toBeUndefined()
  })

  it('keeps the stricter documented Ark inline-image limit without imposing it on another connection', () => {
    const input = { textToText: true, supportsImageInput: true }
    expect(resolveTextInputPolicy('doubao-seed-2-1-pro-260628', input,
      { adapterId: 'volcengine.ark-chat-completions' }).image.maxBytes).toBeLessThan(10 * 1024 * 1024)
    expect(resolveTextInputPolicy('gpt-6-sol', input, { adapterId: 'openai.chat-completions' }).image.maxBytes)
      .toBe(20 * 1024 * 1024)
  })
})
