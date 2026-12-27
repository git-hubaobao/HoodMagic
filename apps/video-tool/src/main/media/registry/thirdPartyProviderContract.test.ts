import { describe, expect, it } from 'vitest'
import { createBuiltInProviderCapabilityRegistry } from './builtInProviderCapabilityRegistry'
import { createBuiltInModelSupportDescriptors, findExactProtocolDescriptor, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import { GenerationModelResolver } from '../runtime/GenerationModelResolver'
import { ProviderProtocolAvailabilityMatrix } from '../runtime/ProviderProtocolAvailabilityMatrix'
import { ProviderGenerationAdapterRegistry } from '../runtime/ProviderGenerationAdapterRegistry'
import { createBuiltInProviderGenerationAdapterRegistrations } from '../runtime/builtInProviderGenerationAdapters'
import { builtInAdapterDefinitions } from './builtInProviderDefinitions'
import {
  resolveProviderInstallationConnectionScopeForUrl,
  isRunnableVideoConnection,
} from '../installations/ProviderInstallationConnectionScopes'

describe('third party multi-vendor connection contract', () => {
  it.each(['gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol'])(
    'admits only the exact %s text/image client mapping without implying native audio/video or account validation',
    upstreamModel => {
      const presets = createBuiltInProviderCapabilityRegistry().modelPresets.list()
      for (const provider of ['openai-compatible', 'third-party-compatible']) {
        const preset = presets.find(item => item.providerDefinitionId === provider && item.upstreamModel === upstreamModel)!
        expect(preset).toMatchObject({
          mediaKind: 'text', adapterId: 'openai.chat-completions',
          capabilityValues: { textToText: true, supportsImageInput: true, tokenParameter: 'max_completion_tokens',
            supportsTemperature: false },
        })
        expect(preset.capabilityValues).not.toHaveProperty('supportsAudioInput')
        expect(preset.capabilityValues).not.toHaveProperty('supportsVideoInput')
        expect(presets.some(item => item.upstreamModel === `${upstreamModel}-unreviewed`)).toBe(false)
      }
    })
  it.each(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'])(
    'maps %s solely to the image adapter and preserves the third-party multipart edit contract', upstreamModel => {
      const registry = createBuiltInProviderCapabilityRegistry()
      const presets = registry.modelPresets.list()
      expect(presets.filter(item => item.providerDefinitionId === 'third-party-compatible' && item.upstreamModel === upstreamModel))
        .toEqual([expect.objectContaining({
          mediaKind: 'image', adapterId: 'openai.images',
          capabilityValues: expect.objectContaining({ textToImage: true, referenceImage: true, imageEditEncoding: 'multipart' }),
        })])
      expect(presets.filter(item => item.upstreamModel === upstreamModel).every(item => item.mediaKind === 'image')).toBe(true)
      expect(presets.some(item => item.upstreamModel === 'gpt-image-1' || item.upstreamModel === 'gpt-image-1.5')).toBe(false)
      expect(presets.some(item => item.providerDefinitionId === 'third-party-compatible' &&
        item.upstreamModel === `${upstreamModel}-2026-09-08`)).toBe(false)
    })
  it.each(['deepseek-v4-pro', 'qwen3.8-max', 'doubao-seed-2-1-pro-260628'])('retains reviewed basic text operation for %s without inheriting multimodal inputs', upstreamModel => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const support = new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list()))
    expect(support.matchRuntime({ providerDefinitionId: 'third-party-compatible', upstreamModel, adapterId: 'openai.chat-completions', mediaKind: 'text' })).toMatchObject({
      capabilityValues: { textToText: true, supportsImageInput: false, maxInputChars: 32_000, tokenParameter: 'max_tokens', supportsTemperature: false },
    })
    const runtimes = new ProviderGenerationAdapterRegistry(createBuiltInProviderGenerationAdapterRegistrations())
    runtimes.activateAllForTest()
    const resolver = new GenerationModelResolver(support.list(), new ProviderProtocolAvailabilityMatrix(builtInAdapterDefinitions(), runtimes))
    expect(resolver.resolve({ id: 'old-profile', providerDefinitionId: 'third-party-compatible', name: 'Existing relay', enabled: true }, {
      id: 'old-text-binding', providerConnectionId: 'old-connection', upstreamModel, mediaKind: 'text', adapterId: 'openai.chat-completions', contractVersion: 1,
      capabilitySchemaId: 'capability.openai.chat-completions.v1', label: 'Saved text', enabled: true,
      templateId: 'openai-compatible-text-v1', templateVersion: 1,
      capabilityValues: { textToText: true, supportsImageInput: false, maxInputChars: 32_000, tokenParameter: 'max_tokens', supportsTemperature: false },
    })).toMatchObject({ supported: true, surfaces: { canvas: { state: 'ready' } } })
  })
  it('retains generic reviewed contracts without any active retired vendor adapters', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const definition = registry.providerDefinitions.get('third-party-compatible')
    expect(definition).toBeDefined()
    const support = new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list()))
    for (const upstreamModel of [
      'doubao-seedance-2-0-fast-260128',
      'MiniMax-H3',
      'wan3.0-video',
      'gemini-3-pro-image-preview',
    ]) {
      const identity = { providerDefinitionId: 'third-party-compatible', upstreamModel }
      expect(findExactProtocolDescriptor(support.list(), identity)).toBeDefined()
      if (upstreamModel === 'gemini-3-pro-image-preview') expect(support.match(identity)).toBeDefined()
      else expect(support.match(identity)).toBeUndefined()
    }
    expect(support.match({ providerDefinitionId: 'third-party-compatible', upstreamModel: 'doubao-seedance-2.5' })).toBeUndefined()
    expect(registry.modelPresets.list().some(preset => preset.adapterId.startsWith('moyu.'))).toBe(false)
    expect(builtInAdapterDefinitions().some(adapter => adapter.adapterId.startsWith('moyu.'))).toBe(false)
    expect(findExactProtocolDescriptor(support.list(), { providerDefinitionId: 'third-party-compatible', upstreamModel: 'MiniMax-H3' })).toMatchObject({ adapterId: 'minimax.h3' })
    expect(
      support.match({ providerDefinitionId: 'third-party-compatible', upstreamModel: 'speech-2.8-hd' }),
    ).toBeDefined()
    expect(
      resolveProviderInstallationConnectionScopeForUrl('third-party-compatible', 'https://relay.example/proxy/team/v1')
        ?.id,
    ).toBe('third-party.multimedia')
    expect(
      isRunnableVideoConnection(
        { providerDefinitionId: 'third-party-compatible', connectionKind: 'custom' },
        {
          endpointSchemaId: 'endpoint.openai-compatible.v1',
          endpointConfig: { baseUrl: 'https://relay.example/proxy/v1' },
        },
      ),
    ).toBe(false)
    expect(
      isRunnableVideoConnection(
        { providerDefinitionId: 'volcengine', connectionKind: 'custom' },
        {
          endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
          endpointConfig: { baseUrl: 'https://relay.example/v1' },
        },
      ),
    ).toBe(false)
  })
})
