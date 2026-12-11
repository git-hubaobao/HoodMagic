import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { activeProviderAdapterTargets, parseProviderConfigurationV5, type V5ProviderCatalog } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'
import { VideoToolDataStore } from '../../videoToolDataStore'
import type { CredentialBindingStore } from '../mediaConfigurationV5Contracts'
import { MediaConfigurationV5Service } from '../mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../registry/builtInProviderCapabilityRegistry'
import { builtInAdapterDefinitions } from '../registry/builtInProviderDefinitions'
import { builtInModelPresets } from '../registry/builtInProviderPresets'
import { createProviderCapabilityRegistry } from '../registry/ProviderCapabilityRegistry'
import { ProviderGenerationAdapterRegistry } from '../runtime/ProviderGenerationAdapterRegistry'
import { ProviderInstallationService } from './ProviderInstallationService'

const catalogFor = (adapterId: string): V5ProviderCatalog => {
  const target = activeProviderAdapterTargets.find((target) => target.adapterId === adapterId)
  if (!target) throw new Error(`Missing storage target ${adapterId}`)
  const presets = builtInModelPresets().filter((preset) => preset.adapterId === adapterId)
  const models = presets.map((preset, index) => ({
    id: `model-${index}`,
    providerConnectionId: 'connection',
    mediaKind: preset.mediaKind,
    label: preset.labelKey,
    upstreamModel: preset.upstreamModel,
    adapterId: preset.adapterId,
    contractVersion: preset.contractVersion,
    capabilitySchemaId: preset.capabilitySchemaId,
    capabilityValues: preset.capabilityValues,
    enabled: true,
  }))
  return parseProviderConfigurationV5({
    version: 5,
    providerProfiles: [
      {
        id: 'profile',
        providerDefinitionId: target.providerDefinitionId,
        name: 'Fixture',
        enabled: true,
        connectionKind: 'official',
      },
    ],
    providerConnections: [
      {
        id: 'connection',
        providerProfileId: 'profile',
        slotId: target.slotId,
        endpointSchemaId: target.endpointSchemaId,
        credentialSchemaId: target.credentialSchemaId,
        endpointConfig: { baseUrl: 'https://fixture.example.test/v1' },
        credentialBindingId: 'fixture-binding',
        enabled: true,
      },
    ],
    mediaModelConfigs: models,
    retiredModelBindings: [],
    defaults: models[0]
      ? { [`default${target.mediaKind.charAt(0).toUpperCase()}${target.mediaKind.slice(1)}ModelId`]: models[0].id }
      : {},
  })
}

const newStore = async () => {
  const root = resolve(process.cwd(), '../../tmp/provider-contract-integration')
  await mkdir(root, { recursive: true })
  const folder = await mkdtemp(join(root, 'run-'))
  return new VideoToolDataStore(join(folder, 'data.json'))
}

describe('production provider storage contracts', () => {
  it('covers every Main registered adapter and preset with a finite storage target', () => {
    for (const adapter of builtInAdapterDefinitions()) {
      expect(
        activeProviderAdapterTargets.some(
          (target) =>
            target.adapterId === adapter.adapterId &&
            adapter.supportedProviderDefinitionIds.includes(target.providerDefinitionId) &&
            adapter.supportedConnectionSlotIds.includes(target.slotId) &&
            adapter.endpointSchemaIds.includes(target.endpointSchemaId) &&
            adapter.credentialSchemaIds.includes(target.credentialSchemaId) &&
            adapter.capabilitySchemaId === target.capabilitySchemaId &&
            adapter.mediaKind === target.mediaKind,
        ),
        adapter.adapterId,
      ).toBe(true)
    }
    for (const preset of builtInModelPresets()) {
      expect(
        activeProviderAdapterTargets.some(
          (target) =>
            target.adapterId === preset.adapterId &&
            target.providerDefinitionId === preset.providerDefinitionId &&
            target.mediaKind === preset.mediaKind &&
            target.capabilitySchemaId === preset.capabilitySchemaId,
        ),
        preset.id,
      ).toBe(true)
    }
  })

  it.each([
    'bailian.chat-completions', 'bailian.wan', 'deepseek.chat-completions',
    'minimax.speech', 'minimax.h3', 'bailian.speech-synthesizer',
    'bailian.qwen-audio', 'bailian.fun-music', 'volcengine.seed-tts', 'minimax.music',
  ])(
    'persists all reviewed %s presets and default through production JSON save, sanitizer, reopen and resave',
    async (adapterId) => {
      const store = await newStore()
      const catalog = catalogFor(adapterId)
      expect(catalog.mediaModelConfigs.length).toBeGreaterThan(0)
      await store.transact((data) => ({ ...data, providerConfigurationV5: catalog }))
      const persisted = JSON.parse(await readFile(store.dataPath, 'utf8'))
      expect(persisted.providerConfigurationV5).toEqual(catalog)
      const reopened = new VideoToolDataStore(store.dataPath)
      expect((await reopened.readStrict()).providerConfigurationV5).toEqual(catalog)
      await reopened.transact((data) => data)
      expect((await new VideoToolDataStore(store.dataPath).readStrict()).providerConfigurationV5).toEqual(catalog)
    },
  )

  it('migrates legacy sound defaults while preserving preferred speech and independent music defaults across production JSON reopen and rejects wrong-intent storage', async () => {
    const branches = [
      ['minimax.speech', 'defaultSpeechModelId'],
      ['bailian.qwen-audio', 'defaultSoundModelId'],
      ['bailian.fun-music', 'defaultMusicModelId'],
    ] as const
    const sources = branches.map(([adapterId], index) => {
      const catalog = catalogFor(adapterId)
      const prefix = `mode-${index}`
      return {
        profiles: catalog.providerProfiles.map((profile) => ({ ...profile, id: `${prefix}-profile` })),
        connections: catalog.providerConnections.map((connection) => ({
          ...connection, id: `${prefix}-connection`, providerProfileId: `${prefix}-profile`,
          credentialBindingId: `${prefix}-binding`,
        })),
        models: catalog.mediaModelConfigs.map((model, modelIndex) => ({
          ...model, id: `${prefix}-model-${modelIndex}`, providerConnectionId: `${prefix}-connection`,
        })),
      }
    })
    const defaults = Object.fromEntries(branches.map(([, key], index) => [key, sources[index]!.models[0]!.id]))
    const catalog = parseProviderConfigurationV5({
      version: 5,
      providerProfiles: sources.flatMap((source) => source.profiles),
      providerConnections: sources.flatMap((source) => source.connections),
      mediaModelConfigs: sources.flatMap((source) => source.models),
      retiredModelBindings: [],
      defaults: { ...defaults, defaultAudioModelId: sources[1]!.models[0]!.id },
    })
    expect(catalog.defaults.defaultSoundModelId).toBeUndefined()
    expect(catalog.defaults.defaultSpeechModelId).toBe(sources[0]!.models[0]!.id)
    const store = await newStore()
    await store.transact((data) => ({ ...data, providerConfigurationV5: catalog }))
    expect((await new VideoToolDataStore(store.dataPath).readStrict()).providerConfigurationV5?.defaults)
      .toEqual(catalog.defaults)
    expect(() => parseProviderConfigurationV5({
      ...catalog,
      defaults: { ...catalog.defaults, defaultMusicModelId: sources[0]!.models[0]!.id },
    })).toThrow()
  })

  it.each([
    'adapterId',
    'capabilitySchemaId',
    'mediaKind',
    'credentialSchemaId',
    'endpointSchemaId',
    'slotId',
    'providerDefinitionId',
  ])('rejects invalid %s without publishing a partial mixed selection or damaging existing JSON', async (field) => {
    const store = await newStore()
    const baseline = catalogFor('minimax.h3')
    await store.transact((data) => ({ ...data, providerConfigurationV5: baseline }))
    const before = await readFile(store.dataPath, 'utf8')
    const invalid = structuredClone(baseline) as unknown as {
      providerProfiles: Record<string, unknown>[]
      providerConnections: Record<string, unknown>[]
      mediaModelConfigs: Record<string, unknown>[]
    }
    if (['adapterId', 'capabilitySchemaId', 'mediaKind'].includes(field)) {
      invalid.mediaModelConfigs.push({
        ...invalid.mediaModelConfigs[0],
        id: 'bad-selection',
        [field]: field === 'mediaKind' ? 'audio' : 'unknown.contract',
      })
    } else if (field === 'providerDefinitionId') (invalid.providerProfiles[0] ?? {})[field] = 'deepseek'
    else
      (invalid.providerConnections[0] ?? {})[field] =
        field === 'slotId'
          ? 'text-generation'
          : field === 'credentialSchemaId'
            ? 'credential.openai-bearer.v1'
            : 'endpoint.openai-compatible.v1'
    await expect(
      store.transact((data) => ({ ...data, providerConfigurationV5: invalid as unknown as V5ProviderCatalog })),
    ).rejects.toThrow()
    expect(await readFile(store.dataPath, 'utf8')).toBe(before)
    expect((await new VideoToolDataStore(store.dataPath).readStrict()).providerConfigurationV5).toEqual(baseline)
  })

  it('rejects unknown adapters and illegal empty connection bindings before Main can cast them', () => {
    const catalog = catalogFor('bailian.wan')
    expect(() =>
      parseProviderConfigurationV5({
        ...catalog,
        providerConnections: catalog.providerConnections.map((connection) => ({
          ...connection,
          slotId: 'text-generation',
        })),
        mediaModelConfigs: [],
        defaults: {},
      }),
    ).toThrow()
    expect(() =>
      parseProviderConfigurationV5({
        ...catalog,
        mediaModelConfigs: catalog.mediaModelConfigs.map((model) => ({ ...model, adapterId: 'future.unknown' })),
      }),
    ).toThrow()
  })
  it('rolls back newly prepared credentials when a production transaction rejects publication', async () => {
    const store = await newStore()
    const baseline = catalogFor('minimax.h3')
    await store.transact((data) => ({ ...data, providerConfigurationV5: baseline }))
    const before = await readFile(store.dataPath, 'utf8')
    const bindings = new Map<string, Readonly<Record<string, string>>>([
      ['fixture-binding', { apiKey: 'test-existing-placeholder' }],
    ])
    let preparedBindings = 0
    const credentialStore: CredentialBindingStore = {
      replaceBinding: async (id, _schema, values) => {
        preparedBindings += 1
        bindings.set(
          id,
          Object.fromEntries(
            Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          ),
        )
      },
      getBinding: async (id) => bindings.get(id),
      deleteBinding: async (id) => {
        bindings.delete(id)
      },
      bindingStatus: async (id, schema) => ({
        schemaId: schema.id,
        fields: schema.fields.map((field) => ({
          fieldKey: field.key,
          configured: bindings.get(id)?.[field.key] !== undefined,
        })),
        complete: bindings.has(id),
        usable: bindings.has(id),
      }),
    }
    let failPublication = false
    const input = createBuiltInProviderCapabilityRegistryInput()
    const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations ?? [])
    runtimeAdapterRegistry.activateAllForTest()
    const service = new MediaConfigurationV5Service({
      registry: createProviderCapabilityRegistry({
        ...input,
        runtimeAdapterRegistry,
        runtimeAdapterRegistrations: runtimeAdapterRegistry.list(),
      }),
      credentialStore,
      catalogStore: {
        read: async () => parseProviderConfigurationV5((await store.readStrict()).providerConfigurationV5),
        transact: async (mutator) =>
          parseProviderConfigurationV5(
            (
              await store.transact(async (data) => {
                const next = await mutator(parseProviderConfigurationV5(data.providerConfigurationV5))
                if (failPublication && preparedBindings > 0) throw new Error('fixture publication failure')
                return { ...data, providerConfigurationV5: parseProviderConfigurationV5(next) }
              })
            ).providerConfigurationV5,
          ),
      },
    })
    const facade = new ProviderInstallationService({ mediaConfigurationV5Service: service })
    const { registryFingerprint } = await facade.listProviderDefinitions()
    failPublication = true
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint,
        providerDefinitionId: 'bailian',
        connectionKind: 'official',
        connectionScope: 'bailian.video',
        url: 'https://dashscope.aliyuncs.com/api/v1',
        apiKey: 'fixture-placeholder',
      }),
    ).rejects.toThrow('media_configuration_storage_failed')
    expect(await readFile(store.dataPath, 'utf8')).toBe(before)
    expect(preparedBindings).toBeGreaterThan(0)
    expect([...bindings]).toEqual([['fixture-binding', { apiKey: 'test-existing-placeholder' }]])
  })
})
