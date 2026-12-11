import { describe, expect, it } from 'vitest'

import {
  createBuiltInProviderCapabilityRegistry,
  createBuiltInProviderCapabilityRegistryInput,
} from './builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry, ProviderCapabilityRegistryError } from './ProviderCapabilityRegistry'
import { validateEndpointSchema } from './RegistryValidation'

describe('ProviderCapabilityRegistry', () => {
  it('boots the built-in registry with the reviewed optional bounded connection token cap', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const schema = registry.endpointSchemas.get('endpoint.openai-compatible.v1')!
    expect(schema.fields.find(field => field.key === 'textOutputTokenLimit')).toEqual({
      key: 'textOutputTokenLimit', labelKey: 'endpoint.textOutputTokenLimit', control: 'text',
      required: false, maxLength: 7, advanced: true,
    })
    expect(() => validateEndpointSchema(schema)).not.toThrow()
  })

  it('rejects unreviewed, unbounded or mandatory connection token cap editors', () => {
    const schema = createBuiltInProviderCapabilityRegistryInput().endpointSchemas.find(item => item.id === 'endpoint.openai-compatible.v1')!
    const field = schema.fields.find(item => item.key === 'textOutputTokenLimit')!
    for (const override of [
      { key: 'arbitraryParameter' }, { maxLength: 8 }, { required: true },
      { control: 'select' as const, options: [{ value: '1', labelKey: 'capability.one' }] },
    ]) {
      expect(() => validateEndpointSchema({ ...schema, fields: schema.fields.map(item => item.key === field.key ? { ...field, ...override } : item) })).toThrow(ProviderCapabilityRegistryError)
    }
    const { advanced: _advanced, ...nonAdvanced } = field
    expect(() => validateEndpointSchema({ ...schema, fields: schema.fields.map(item => item.key === field.key ? nonAdvanced : item) })).toThrow(ProviderCapabilityRegistryError)
    expect(() => validateEndpointSchema({ ...schema, id: 'endpoint.unreviewed.v1' })).toThrow(ProviderCapabilityRegistryError)
  })

  it('registers exact Image 2.5 aliases and dated snapshots from the supplied native API documents', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    for (const model of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare-2026-09-08', 'gpt-image-2.5-sunburst-2026-09-08']) {
      expect(registry.modelPresets.get(`preset.openai-compatible.${model}.v1`)).toMatchObject({
        upstreamModel: model,
        adapterId: 'openai.images',
        evidence: { sourceKind: 'official_documentation', sourceId: 'local-openai-create-image-and-create-image-edit-2026-09-14' },
        capabilityValues: {
          supportedSizes: expect.arrayContaining(['1536x2048', '2048x1536']),
          referenceImage: true,
          maskedEdit: true,
        },
      })
    }
    expect(registry.modelPresets.get('preset.openai-compatible.gpt-image-2.5.v1')).toBeUndefined()
    expect(registry.modelPresets.get('preset.google.gemini-3.1-flash-image-preview.v1')).toBeUndefined()
  })
  it('registers only the reviewed V1 active adapter contracts and presets', () => {
    const registry = createBuiltInProviderCapabilityRegistry()

    expect(registry.adapters.list().map((adapter) => `${adapter.adapterId}@${adapter.contractVersion}`).sort()).toEqual([
      'minimax.responses@1', 'minimax.anthropic@1', 'kling.image-expand@1', 'kling.subject-completion@1',
      'bailian.chat-completions@1', 'bailian.responses@1', 'bailian.anthropic@1', 'bailian.dashscope@1',
      'bailian.fun-music@1',
      'bailian.images@1',
      'bailian.minimax-speech@1',
      'bailian.qwen-audio@1',
      'bailian.speech-synthesizer@1',
      'bailian.wan@1',
      'deepseek.chat-completions@1',
      'google.gemini-images@1', 'google.gemini-text@1',
      'google.gemini-interactions@1',
      'google.lyria@1',
      'google.tts@1',
      'google.video@1',
      'kling.images@1',
      'kling.text-to-audio@1',
      'kling.video-to-audio@1',
      'kling.video@1',
      'minimax.chat-completions@1',
      'minimax.h3@1',
      'minimax.images@1',
      'minimax.music@1',
      'minimax.speech@1',
      'openai.chat-completions@1',
      'openai.images@1',
      'volcengine.ark-chat-completions@1',
      'volcengine.ark-images@1',
      'volcengine.seed-audio@1',
      'volcengine.seed-tts@1',
      'volcengine.seedance@1',
    ].sort())
    expect(registry.credentialSchemas.list().map((schema) => schema.id)).toEqual([
      'credential.google-api-key.v1',
      'credential.minimax-bearer.v1',
      'credential.openai-bearer.v1',
      'credential.volcengine-ark.v1',
      'credential.volcengine-seed-audio.v1',
    ])
    expect(
      registry.endpointSchemas
        .list()
        .map((schema) => schema.mode)
        .sort(),
    ).toEqual([
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'custom_base_url',
      'fixed_official',
      'regional_official',
    ])
    expect(registry.modelPresets.list().filter(preset => preset.providerDefinitionId !== 'third-party-compatible').map((preset) => preset.upstreamModel).sort()).toEqual(expect.arrayContaining([
      'qwen3.8-max', 'wan3.0-video', 'wan3.0-video-prime', 'deepseek-v4-pro', 'deepseek-flash',
      'qwen-audio-3.0-tts-plus', 'qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-flash',
      'qwen-audio-3.1-tts-next', 'fun-music-v1', 'fun-music-preview',
      'seed-tts-2.0', 'music-3.0', 'music-2.6', 'music-cover',
      'gemini-2.5-flash-image', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-image', 'gemini-3-pro-image-preview', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'image-01', 'MiniMax-M3', 'MiniMax-H3', 'MiniMax-H3-Max', 'speech-2.8-hd', 'speech-2.8-turbo',
      'gpt-5.5', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol',
      'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2',
      'gpt-image-2.5-flare-2026-09-08', 'gpt-image-2.5-sunburst-2026-09-08',
      'doubao-seed-2-1-pro-260628', 'doubao-seed-2-1-turbo-260628', 'doubao-seedream-5-0-pro-260628',
      'doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128', 'seed-audio-1.0',
      'doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-5-260628',
    ].sort()))
    const seedancePresets = registry.modelPresets.list().filter((preset) => preset.adapterId.endsWith('.seedance') && preset.providerDefinitionId === 'volcengine')
    expect(seedancePresets).toHaveLength(7)
    expect(
      registry.adapters.list().every((adapter) => registry.hasExecutor(adapter.adapterId, adapter.contractVersion)),
    ).toBe(true)

    const serialized = JSON.stringify(registry.toPublicManifest())
    expect(serialized).not.toContain('hoodmagic')
    expect(serialized).not.toContain('moyu.')
    expect(serialized).toContain('minimax.h3')
    expect(serialized).not.toContain('hoodmagic-openai-video')
    expect(serialized).not.toContain('openai-speech')
    expect(serialized).not.toContain('hoodmagic-speech')
  })

  it('keeps MiniMax text/image and adds separate video/speech slots', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    expect(registry.providerDefinitions.get('minimax')?.connectionSlots).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        mediaKinds: ['text'],
        allowedAdapterIds: ['minimax.chat-completions', 'minimax.responses', 'minimax.anthropic'],
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        mediaKinds: ['image'],
        allowedAdapterIds: ['minimax.images'],
      }),
      expect.objectContaining({ slotId: 'video-generation', allowedAdapterIds: ['minimax.h3'] }),
      expect.objectContaining({ slotId: 'audio-generation', allowedAdapterIds: ['minimax.speech'] }),
      expect.objectContaining({ slotId: 'music-generation', allowedAdapterIds: ['minimax.music'] }),
    ])
    expect(registry.modelPresets.get('preset.minimax.m3.v1')).toMatchObject({
      adapterId: 'minimax.chat-completions',
      upstreamModel: 'MiniMax-M3',
    })
    expect(registry.modelPresets.get('preset.minimax.image-01.v1')).toMatchObject({
      adapterId: 'minimax.images',
      upstreamModel: 'image-01',
    })
  })

  it('binds Ark text and image adapters to reviewed builtin presets', () => {
    const registry = createBuiltInProviderCapabilityRegistry()

    expect(registry.providerDefinitions.get('volcengine')?.connectionSlots).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          slotId: 'text-generation',
          allowedAdapterIds: ['volcengine.ark-chat-completions'],
        }),
        expect.objectContaining({
          slotId: 'image-generation',
          allowedAdapterIds: ['volcengine.ark-images'],
        }),
      ]),
    )
    expect(registry.modelPresets.get('preset.volcengine.ark-seed-2.1-turbo.260628.v1')).toMatchObject({
      adapterId: 'volcengine.ark-chat-completions',
      upstreamModel: 'doubao-seed-2-1-turbo-260628',
      evidence: { sourceKind: 'official_documentation' },
    })
    expect(registry.modelPresets.get('preset.volcengine.ark-seedream-5.0-pro.260628.v1')).toMatchObject({
      adapterId: 'volcengine.ark-images',
      upstreamModel: 'doubao-seedream-5-0-pro-260628',
      capabilityValues: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: false,
        supportedSizes: expect.arrayContaining(['1024x1024', '1728x2304', '2560x1440']),
      },
      evidence: { sourceKind: 'official_documentation' },
    })
  })

  it('admits reviewed official video runtimes while keeping HoodMagic retired', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    expect(registry.providerDefinitions.get('hoodmagic')).toBeUndefined()
    expect(registry.adapters.list().filter(a => a.mediaKind === 'video').map(a => a.adapterId)).toEqual(['bailian.wan', 'google.video', 'kling.video', 'minimax.h3', 'volcengine.seedance'])
    expect(registry.hasExecutor('hoodmagic.seedance', 1)).toBe(false)
    expect(registry.hasExecutor('moyu.video', 1)).toBe(false)
    for (const id of ['bailian.wan', 'google.video', 'kling.video', 'minimax.h3', 'volcengine.seedance']) expect(registry.hasExecutor(id, 1)).toBe(true)
  })

  it('declares reviewed fixed image sizes and same-tier defaults for gpt-image-2', () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const image = registry.modelPresets.list().find((preset) => preset.id === 'preset.openai-compatible.gpt-image-2.v1')

    expect(image?.capabilityValues).toMatchObject({
      supportedSizes: expect.arrayContaining(['1536x2048', '1024x1024']),
      defaultSize2k: '2048x1152',
    })
    expect(image?.capabilityValues.supportedSizes).not.toContain('3840x3840')
    expect(image?.capabilityValues.defaultSize4k).toBe('3840x2160')
    expect(image?.capabilityValues.supportedSizes).toContain('2160x2160')
    expect(image?.capabilityValues.sizingRevision).toBe('gpt-image-product-2026-09-10')
    expect(registry.modelCapabilitySchemas.get('capability.openai.images.v1')?.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'supportedSizes', valueType: 'string_array' }),
        expect.objectContaining({ key: 'defaultSize2k', valueType: 'string' }),
        expect.objectContaining({ key: 'defaultSize4k', valueType: 'string' }),
      ]),
    )
  })

  it('creates one deterministic, deeply frozen safe manifest projection', () => {
    const first = createBuiltInProviderCapabilityRegistry().toPublicManifest()
    const second = createBuiltInProviderCapabilityRegistry().toPublicManifest()
    const firstProviderDefinition = first.providerDefinitions[0]

    expect(first.registryFingerprint).toBe(second.registryFingerprint)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.providerDefinitions)).toBe(true)
    expect(Object.isFrozen(firstProviderDefinition)).toBe(true)
    if (!firstProviderDefinition) throw new Error('Expected a built-in provider definition.')
    expect(() => Reflect.apply(Array.prototype.push, first.providerDefinitions, [firstProviderDefinition])).toThrow()

    const serialized = JSON.stringify(first)
    expect(serialized).not.toMatch(/https?:\/\//iu)
    expect(serialized).not.toContain('credential-binding')
    expect(serialized).not.toContain('authorization')
    expect(serialized).not.toContain('/private/path')
    expect(serialized).not.toContain('base64')
    expect(serialized).not.toContain('signed-url')
    expect(serialized).not.toContain('raw-provider-response')
    expect(serialized).not.toContain('resolverId')
    expect(first.endpointSchemas.every((schema) => !('resolverId' in schema))).toBe(true)
  })

  it('marks adapter contracts unavailable when Main has not registered a real runtime adapter', () => {
    const input = createBuiltInProviderCapabilityRegistryInput()
    const registry = createProviderCapabilityRegistry({
      ...input,
      runtimeAdapterRegistrations: (input.runtimeAdapterRegistrations ?? []).filter(
        (registration) => registration.adapterId !== 'volcengine.seed-audio',
      ),
    })

    expect(registry.hasExecutor('volcengine.seed-audio', 1)).toBe(false)
    expect(registry.protocolAvailability.require('volcengine.seed-audio', 1)).toMatchObject({
      generationRuntimeRegistered: false,
      surfaces: {
        canvas: { state: 'unavailable', reasonCode: 'adapter_runtime_missing' },
      },
    })
  })

  it('does not let a declared adapter become executable before Main activates its concrete registration', () => {
    const input = createBuiltInProviderCapabilityRegistryInput()
    const registry = createProviderCapabilityRegistry(input)

    expect(registry.hasExecutor('volcengine.seed-audio', 1)).toBe(false)
    expect(registry.protocolAvailability.require('volcengine.seed-audio', 1)).toMatchObject({
      generationRuntimeRegistered: false,
      surfaces: {
        canvas: { state: 'unavailable', reasonCode: 'adapter_runtime_not_initialized' },
      },
    })

    registry.runtimeAdapters.activateRuntime('main.runtime.volcengine.seed-audio.v1', {
      surface: 'canvas',
      runtime: Object.freeze({ kind: 'test-audio-runtime' }),
    })

    expect(registry.hasExecutor('volcengine.seed-audio', 1)).toBe(true)
    expect(registry.protocolAvailability.require('volcengine.seed-audio', 1)).toMatchObject({
      generationRuntimeRegistered: false,
      surfaces: { canvas: { state: 'ready' }, chat: { state: 'unavailable' } },
    })
  })

  it('keeps Chat and Canvas readiness isolated until each concrete surface runtime is active', () => {
    const runtime = Object.freeze({ kind: 'test-image-chat-runtime' })
    const registry = createProviderCapabilityRegistry(createBuiltInProviderCapabilityRegistryInput())

    registry.runtimeAdapters.activateRuntime('main.runtime.openai.images.v1', {
      surface: 'chat',
      runtime,
    })

    expect(registry.runtimeAdapters.getActiveRuntime('openai.images', 1, 'chat')).toBe(runtime)
    expect(registry.runtimeAdapters.getActiveRuntime('openai.images', 1, 'canvas')).toBeUndefined()
    expect(registry.protocolAvailability.require('openai.images', 1)).toMatchObject({
      generationRuntimeRegistered: false,
      surfaces: {
        chat: { state: 'ready' },
        canvas: { state: 'unavailable', reasonCode: 'adapter_runtime_not_initialized' },
      },
    })
    expect(() => registry.runtimeAdapters.require('openai.images', 1, 'image', 'canvas')).toThrow(
      'The selected provider runtime adapter is unavailable.',
    )
  })

  it('fails closed when an adapter points at an unknown endpoint schema', () => {
    const input = createBuiltInProviderCapabilityRegistryInput()
    const [firstAdapter, ...remainingAdapters] = input.adapterDefinitions

    if (!firstAdapter) throw new Error('Expected a built-in adapter definition.')
    expect(() =>
      createProviderCapabilityRegistry({
        ...input,
        adapterDefinitions: [
          {
            ...firstAdapter,
            endpointSchemaIds: ['endpoint.unknown.v1'],
          },
          ...remainingAdapters,
        ],
      }),
    ).toThrow(ProviderCapabilityRegistryError)
  })

  it('rejects preset capability values outside the declared capability schema', () => {
    const input = createBuiltInProviderCapabilityRegistryInput()
    const [firstPreset, ...remainingPresets] = input.modelPresets

    if (!firstPreset) throw new Error('Expected a built-in model preset.')
    expect(() =>
      createProviderCapabilityRegistry({
        ...input,
        modelPresets: [
          {
            ...firstPreset,
            capabilityValues: {
              ...firstPreset.capabilityValues,
              unregisteredCapability: true,
            },
          },
          ...remainingPresets,
        ],
      }),
    ).toThrow(ProviderCapabilityRegistryError)
  })

  it('rejects custom endpoints for official provider definitions', () => {
    const input = createBuiltInProviderCapabilityRegistryInput()
    const volcengine = input.providerDefinitions.find((provider) => provider.id === 'volcengine')
    const volcengineSeedance = input.adapterDefinitions.find((adapter) => adapter.adapterId === 'volcengine.seedance')

    if (!volcengine || !volcengineSeedance) throw new Error('Expected built-in Volcengine definitions.')
    expect(() =>
      createProviderCapabilityRegistry({
        ...input,
        providerDefinitions: input.providerDefinitions.map((provider) =>
          provider.id !== volcengine.id
            ? provider
            : (() => {
                const { allowsCustomBaseUrl: _allowsCustomBaseUrl, ...officialProvider } = provider
                return {
                  ...officialProvider,
                  connectionSlots: provider.connectionSlots.map((slot) =>
                    slot.slotId !== 'video-generation'
                      ? slot
                      : { ...slot, endpointSchemaId: 'endpoint.openai-compatible.v1' },
                  ),
                }
              })(),
        ),
        adapterDefinitions: input.adapterDefinitions.map((adapter) =>
          adapter.adapterId !== volcengineSeedance.adapterId
            ? adapter
            : { ...adapter, endpointSchemaIds: ['endpoint.openai-compatible.v1'] },
        ),
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'provider_connection_slot_custom_endpoint_not_allowed',
      }),
    )
  })
})
