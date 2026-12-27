import { describe, expect, it } from 'vitest'

import { createBuiltInProviderCapabilityRegistry } from '../registry/builtInProviderCapabilityRegistry'
import { createBuiltInProviderTransportBindingResolver } from './ProviderTransportBindingResolver'

const resolver = () => createBuiltInProviderTransportBindingResolver(createBuiltInProviderCapabilityRegistry())

describe('ProviderTransportBindingResolver', () => {
  it('checks independent speech roots before compiling credentials from a stored connection', () => {
    const transport = resolver()
    for (const [adapterId, endpointSchemaId, credentialSchemaId, root, wrong] of [
      ['volcengine.seed-tts', 'endpoint.volcengine-seed-tts-url.v1', 'credential.volcengine-seed-audio.v1',
        'https://openspeech.bytedance.com/', 'https://ark.cn-beijing.volces.com/api/v3'],
      ['bailian.speech-synthesizer', 'endpoint.bailian-audio.v1', 'credential.openai-bearer.v1',
        'https://dashscope.aliyuncs.com/api/v1', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
    ] as const) {
      const resolve = (baseUrl: string) => transport.resolve({ adapterId, contractVersion: 1, endpointSchemaId,
        credentialSchemaId, credentials: { apiKey: 'fixture-key' }, endpointConfig: { baseUrl } })
      expect(resolve(root).endpoint).toBe(root)
      for (const baseUrl of [wrong, 'https://relay.example.test', root + '/operation'])
        expect(() => resolve(baseUrl)).toThrow()
    }
  })

  it('keeps Kling and Bailian image credentials on reviewed official roots', () => {
    const transport = resolver()
    const kling = {
      adapterId: 'kling.video', contractVersion: 1 as const,
      endpointSchemaId: 'endpoint.kling.v1',
      credentialSchemaId: 'credential.openai-bearer.v1',
      credentials: { apiKey: 'fixture-key' },
    }
    expect(transport.resolve({ ...kling, endpointConfig: { baseUrl: 'https://api-beijing.klingai.com/' } })).toMatchObject({
      endpoint: 'https://api-beijing.klingai.com/', headers: { Authorization: 'Bearer fixture-key' },
    })
    for (const baseUrl of ['https://relay.example.test', 'https://api-beijing.klingai.com:444', 'https://api-beijing.klingai.com/v1/videos']) {
      expect(() => transport.resolve({ ...kling, endpointConfig: { baseUrl } })).toThrow()
    }
    const image = { ...kling, adapterId: 'bailian.images', endpointSchemaId: 'endpoint.bailian-image.v1' }
    expect(transport.resolve({ ...image, endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1' } }).endpoint).toBe('https://dashscope.aliyuncs.com/api/v1')
    expect(() => transport.resolve({ ...image, endpointConfig: { baseUrl: 'https://relay.example.test/api/v1' } })).toThrow()
    expect(() => transport.resolve({ ...image, endpointConfig: { baseUrl: 'https://workspace.cn-hongkong.maas.aliyuncs.com/api/v1' } })).toThrow()
    expect(() => transport.resolve({ ...image, endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1/services/images' } })).toThrow()
  })

  it('keeps Google official native authentication separate from OpenAI bearer headers', () => {
    expect(
      resolver().resolve({
        adapterId: 'google.gemini-images',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.google-gemini.v1',
        endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
        credentialSchemaId: 'credential.google-api-key.v1',
        credentials: { apiKey: 'test-google-key' },
      }),
    ).toMatchObject({
      endpoint: 'https://generativelanguage.googleapis.com/v1beta',
      headers: { 'x-goog-api-key': 'test-google-key' },
      authenticationStrategyId: 'auth.google-api-key.v1',
    })
  })
  it('resolves reviewed custom, regional, and fixed endpoint schemas only in Main', () => {
    const transport = resolver()

    expect(
      transport.resolve({
        adapterId: 'openai.images',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: 'https://images.example.test/v1/' },
        credentialSchemaId: 'credential.openai-bearer.v1',
        credentials: { apiKey: 'top-secret' },
      }),
    ).toEqual({
      endpoint: 'https://images.example.test/v1',
      headers: { Authorization: 'Bearer top-secret' },
      endpointResolverId: 'resolver.openai-compatible.custom-base-url.v1',
      authenticationStrategyId: 'auth.bearer.v1',
    })

    expect(
      transport.resolve({
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.volcengine-ark.v1',
        endpointConfig: { region: 'cn-beijing' },
        credentialSchemaId: 'credential.volcengine-ark.v1',
        credentials: { apiKey: 'ark-secret' },
      }),
    ).toMatchObject({
      endpoint: 'https://ark.cn-beijing.volces.com/',
      headers: { Authorization: 'Bearer ark-secret' },
      endpointResolverId: 'resolver.volcengine-ark.region.v1',
    })

    expect(
      transport.resolve({
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
        endpointConfig: {},
        credentialSchemaId: 'credential.volcengine-seed-audio.v1',
        credentials: { apiKey: 'audio-secret' },
      }),
    ).toMatchObject({
      endpoint: 'https://openspeech.bytedance.com/',
      headers: { 'X-Api-Key': 'audio-secret' },
      endpointResolverId: 'resolver.volcengine-seed-audio.fixed-official.v1',
      authenticationStrategyId: 'auth.x-api-key.v1',
    })

    expect(
      transport.resolve({
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
        endpointConfig: { baseUrl: 'https://relay.hoodmagic.example/volcengine/seed-audio/v1/' },
        credentialSchemaId: 'credential.volcengine-seed-audio.v1',
        credentials: { apiKey: 'relay-audio-secret' },
      }),
    ).toEqual({
      endpoint: 'https://relay.hoodmagic.example/volcengine/seed-audio/v1',
      headers: { 'X-Api-Key': 'relay-audio-secret' },
      endpointResolverId: 'resolver.volcengine-seed-audio-url.custom-base-url.v1',
      authenticationStrategyId: 'auth.x-api-key.v1',
    })

    expect(
      transport.resolve({
        adapterId: 'minimax.images',
        contractVersion: 1,
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        endpointConfig: { baseUrl: 'https://api.minimax.cn/' },
        credentialSchemaId: 'credential.minimax-bearer.v1',
        credentials: { apiKey: 'minimax-secret' },
      }),
    ).toEqual({
      endpoint: 'https://api.minimax.cn/',
      headers: { Authorization: 'Bearer minimax-secret' },
      endpointResolverId: 'resolver.minimax-h3.custom-base-url.v1',
      authenticationStrategyId: 'auth.bearer.v1',
    })
  })

  it.each([
    ['hoodmagic.seedance', 'endpoint.hoodmagic-seedance.v1', 'credential.hoodmagic-bearer.v1'],
  ])('rejects the removed %s video transport', (adapterId, endpointSchemaId, credentialSchemaId) => {
    expect(() =>
      resolver().resolve({
        adapterId,
        contractVersion: 1,
        endpointSchemaId,
        endpointConfig: { baseUrl: 'https://removed-provider.example.test/v1' },
        credentialSchemaId,
        credentials: { apiKey: 'removed-provider-secret' },
      }),
    ).toThrow('Provider transport binding does not match the adapter contract.')
  })

  it('fails closed for mismatched contracts, unsafe custom endpoints, and malformed credentials', () => {
    const transport = resolver()
    const input = {
      adapterId: 'openai.images',
      contractVersion: 1 as const,
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://images.example.test/v1' },
      credentialSchemaId: 'credential.openai-bearer.v1',
      credentials: { apiKey: 'top-secret' },
    }

    expect(() =>
      transport.resolve({
        ...input,
        endpointConfig: { baseUrl: 'http://127.0.0.1:8080' },
      }),
    ).toThrow('Custom provider endpoint is invalid.')
    expect(() =>
      transport.resolve({
        ...input,
        credentialSchemaId: 'credential.volcengine-ark.v1',
      }),
    ).toThrow('Provider transport binding does not match the adapter contract.')
    expect(() =>
      transport.resolve({
        ...input,
        credentials: { apiKey: 'secret\r\ninjected' },
      }),
    ).toThrow('Provider API key is invalid.')
  })
})
