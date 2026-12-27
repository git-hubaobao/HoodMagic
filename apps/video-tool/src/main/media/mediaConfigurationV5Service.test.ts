import { describe, expect, it, vi } from 'vitest'
import { OpenAiTextProviderGateway } from '../features/generation/text/TextProviderGateway'
import { resolveTextModelCapabilities } from './textModelCapabilities'
import type {
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
} from '../credentials/credentialStore'
import type { ModelSupportDescriptor } from './discovery/ModelSupportRegistry'
import { ProviderInstallationService } from './installations/ProviderInstallationService'
import {
  MediaConfigurationV5Service,
  MediaConfigurationV5ServiceError,
  type ProviderConfigurationMutationGuard,
  type ProviderConfigurationV5Catalog,
  type ProviderConnectionTestExecutor,
  type ProviderModelDiscoveryReadinessResolver,
} from './mediaConfigurationV5Service'
import {
  createBuiltInProviderCapabilityRegistry,
  createBuiltInProviderCapabilityRegistryInput,
} from './registry/builtInProviderCapabilityRegistry'
import { OFFICIAL_OPENAI_IMAGE_SIZES } from './registry/builtInProviderPresets'
import {
  createProviderCapabilityRegistry,
  type ProviderCapabilityRegistry,
} from './registry/ProviderCapabilityRegistry'
import { additionalOfficialSeedancePresets, standardSeedanceValues } from './registry/volcengineVideoContract'

const privateBaseUrl = 'https://private.provider.example.test/v1'
const privateCredential = 'credential-value-that-must-not-be-projected'
const rotatedPrivateCredential = 'replacement-credential-value-that-must-not-be-projected'

const clone = <T>(value: T): T => structuredClone(value)

const assertNoRendererTopology = (value: unknown): void => {
  if (!value || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) {
    expect([
      'providerProfiles',
      'providerConnections',
      'providerProfileId',
      'providerConnectionId',
      'providerDefinitionId',
      'slotId',
      'adapterId',
      'contractVersion',
      'capabilitySchemaId',
      'upstreamModel',
      'endpoint',
      'credential',
      'configurationStatus',
    ]).not.toContain(key)
    assertNoRendererTopology(entry)
  }
}

class MemoryCatalogStore {
  catalog: ProviderConfigurationV5Catalog

  constructor(
    catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [],
      providerConnections: [],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    },
  ) {
    this.catalog = clone(catalog)
  }

  async read(): Promise<ProviderConfigurationV5Catalog> {
    return clone(this.catalog)
  }

  async transact(
    mutator: (
      catalog: ProviderConfigurationV5Catalog,
    ) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>,
  ): Promise<ProviderConfigurationV5Catalog> {
    this.catalog = clone(await mutator(clone(this.catalog)))
    return clone(this.catalog)
  }
}

class MemoryCredentialStore {
  readonly bindings = new Map<string, Readonly<Record<string, string>>>()
  readonly schemas = new Map<string, CredentialBindingSchema>()
  readonly replacementCalls: Array<{
    bindingId: string
    values: CredentialBindingValues
  }> = []
  readonly deletedBindingIds: string[] = []
  getBindingCalls = 0

  async replaceBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
    values: CredentialBindingValues,
  ): Promise<void> {
    this.schemas.set(bindingId, schema)
    this.bindings.set(
      bindingId,
      Object.fromEntries(
        Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      ),
    )
    this.replacementCalls.push({ bindingId, values })
  }

  async getBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
  ): Promise<Readonly<Record<string, string>> | undefined> {
    this.getBindingCalls += 1
    if (this.schemas.get(bindingId)?.id !== schema.id) {
      throw new Error('schema mismatch')
    }
    return this.bindings.get(bindingId)
  }

  async bindingStatus(bindingId: string, schema: CredentialBindingSchema): Promise<CredentialBindingStatus> {
    if (this.schemas.has(bindingId) && this.schemas.get(bindingId)?.id !== schema.id) {
      throw new Error('schema mismatch')
    }
    const values = this.bindings.get(bindingId)
    const fields = schema.fields.map((field) => ({
      fieldKey: field.key,
      configured: values?.[field.key] !== undefined,
    }))
    const complete = schema.fields.every((field) => !field.required || values?.[field.key] !== undefined)
    return {
      schemaId: schema.id,
      fields,
      complete,
      usable: complete,
    }
  }

  async deleteBinding(bindingId: string, schema: CredentialBindingSchema): Promise<void> {
    if (this.schemas.has(bindingId) && this.schemas.get(bindingId)?.id !== schema.id) {
      throw new Error('schema mismatch')
    }
    this.deletedBindingIds.push(bindingId)
    this.schemas.delete(bindingId)
    this.bindings.delete(bindingId)
  }
}

const createService = (
  catalogStore = new MemoryCatalogStore(),
  credentialStore = new MemoryCredentialStore(),
  ids = [
    'profile-volcengine',
    'connection-seed-audio',
    'binding-seed-audio',
    'model-seed-audio',
    'binding-seed-audio-replacement',
    'profile-openai',
    'connection-openai-text',
    'binding-openai-text',
    'model-openai-text',
  ],
  registry: ProviderCapabilityRegistry = createBuiltInProviderCapabilityRegistry(),
  connectionTestExecutors: readonly ProviderConnectionTestExecutor[] = [],
  modelDiscoveryReadinessResolver?: ProviderModelDiscoveryReadinessResolver,
  modelSupportDescriptors?: readonly ModelSupportDescriptor[],
  configurationMutationGuard?: ProviderConfigurationMutationGuard,
) => {
  const availableIds = [...ids]
  return {
    catalogStore,
    credentialStore,
    service: new MediaConfigurationV5Service({
      catalogStore,
      credentialStore,
      registry,
      connectionTestExecutors,
      ...(modelDiscoveryReadinessResolver === undefined ? {} : { modelDiscoveryReadinessResolver }),
      ...(modelSupportDescriptors === undefined ? {} : { modelSupportDescriptors }),
      ...(configurationMutationGuard === undefined ? {} : { configurationMutationGuard }),
      createId: () => availableIds.shift() ?? 'unplanned-id',
    }),
  }
}

const createOpenAiProbeRegistry = (): ProviderCapabilityRegistry => {
  const input = createBuiltInProviderCapabilityRegistryInput()
  return createProviderCapabilityRegistry({
    ...input,
    adapterDefinitions: input.adapterDefinitions.map((adapter) =>
      adapter.adapterId === 'openai.chat-completions'
        ? {
            ...adapter,
            connectionTestSupport: { mode: 'non_billable_probe' as const },
          }
        : adapter,
    ),
  })
}


describe('per-projection discovery snapshots', () => {
  const setupProjection = async () => {
    let readiness: 'ready' | 'unavailable' = 'ready'
    let pauseFirst: (() => Promise<void>) | undefined
    const direct = vi.fn<ProviderModelDiscoveryReadinessResolver>(async () => ({ state: 'ready' }))
    const captureSnapshot = vi.fn(async (): Promise<ProviderModelDiscoveryReadinessResolver> => {
      const captured = readiness
      const pause = pauseFirst
      pauseFirst = undefined
      if (pause) await pause()
      return async () => captured === 'ready' ? { state: 'ready' } :
        { state: 'unavailable', reasonCode: 'model_support_evidence_conflict' }
    })
    const resolver = Object.assign(direct, { captureSnapshot })
    const registry = createBuiltInProviderCapabilityRegistry()
    const setup = createService(undefined, undefined, ['profile', 'connection', 'binding', 'model'], registry, [], resolver)
    const profile = await setup.service.createProviderProfile({ providerDefinitionId: 'minimax', name: 'Snapshot fixture' })
    const connection = await setup.service.createProviderConnection({
      providerProfileId: profile.id, slotId: 'audio-generation',
      endpointConfig: { baseUrl: 'https://api.minimax.io' }, credentialValues: { apiKey: privateCredential },
    })
    const preset = registry.modelPresets.list().find(item => item.adapterId === 'minimax.speech')!
    await setup.service.createMediaModelFromPreset(connection.id, preset.id)
    const model = setup.catalogStore.catalog.mediaModelConfigs[0]!
    setup.catalogStore.catalog = { ...setup.catalogStore.catalog,
      mediaModelConfigs: Array.from({ length: 12 }, (_, index) => ({ ...model, id: 'snapshot-model-' + index })),
      defaults: { defaultAudioModelId: 'snapshot-model-0', defaultSpeechModelId: 'snapshot-model-0' },
    }
    captureSnapshot.mockClear()
    direct.mockClear()
    return { ...setup, registry, captureSnapshot, direct,
      setReadiness: (value: typeof readiness) => { readiness = value },
      pause: (value: () => Promise<void>) => { pauseFirst = value },
    }
  }

  it('reads discovery once per catalog projection and observes changes on the next call', async () => {
    const f = await setupProjection()
    const first = await f.service.listRuntimeCatalog()
    expect(f.captureSnapshot).toHaveBeenCalledTimes(1)
    expect(f.direct).not.toHaveBeenCalled()
    expect(first.mediaModelConfigs.every(model => model.runtimeReadiness.state === 'ready')).toBe(true)
    f.setReadiness('unavailable')
    const second = await f.service.listRendererGenerationRuntimeCatalog()
    expect(f.captureSnapshot).toHaveBeenCalledTimes(2)
    expect(second.models.every(model => model.readiness === 'unavailable')).toBe(true)
    expect(second.defaults).toEqual({})
    f.setReadiness('ready')
    const third = await f.service.listRuntimeCatalog()
    expect(f.captureSnapshot).toHaveBeenCalledTimes(3)
    expect(third.mediaModelConfigs.every(model => model.runtimeReadiness.state === 'ready')).toBe(true)
    expect(third.defaults.defaultAudioModelId).toBe('snapshot-model-0')
  })

  it('keeps concurrent projection snapshots isolated rather than overwriting service state', async () => {
    const f = await setupProjection()
    let entered!: () => void
    const started = new Promise<void>(resolve => { entered = resolve })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    f.pause(async () => { entered(); await gate })
    const first = f.service.listRuntimeCatalog()
    await started
    f.setReadiness('unavailable')
    const second = await f.service.listRuntimeCatalog()
    release()
    const previous = await first
    expect(f.captureSnapshot).toHaveBeenCalledTimes(2)
    expect(previous.mediaModelConfigs.every(model => model.runtimeReadiness.state === 'ready')).toBe(true)
    expect(second.mediaModelConfigs.every(model => model.runtimeReadiness.state === 'unavailable')).toBe(true)
    expect(second.defaults).toEqual({})
  })

  it('does not cache connection credentials, disabled models or changed exact-model evidence', async () => {
    const f = await setupProjection()
    await f.service.listRuntimeCatalog()
    const saved = clone(f.catalogStore.catalog)
    f.catalogStore.catalog = { ...saved, mediaModelConfigs: saved.mediaModelConfigs.map((model, index) =>
      index === 0 ? { ...model, enabled: false } : index === 1 ? { ...model, upstreamModel: 'unreviewed-speech' } : model) }
    const altered = await f.service.listRuntimeCatalog()
    expect(altered.mediaModelConfigs[0]?.runtimeReadiness.state).toBe('unavailable')
    expect(altered.mediaModelConfigs[1]?.runtimeReadiness.state).toBe('unavailable')
    f.credentialStore.bindings.clear()
    const revoked = await f.service.listRuntimeCatalog()
    expect(revoked.mediaModelConfigs.every(model => model.runtimeReadiness.state === 'unavailable')).toBe(true)
    f.catalogStore.catalog = { ...saved, mediaModelConfigs: [] , defaults: {} }
    expect((await f.service.listRuntimeCatalog()).mediaModelConfigs).toEqual([])
  })

  it('fails closed when snapshot capture fails instead of reusing earlier readiness', async () => {
    const f = await setupProjection()
    await f.service.listRuntimeCatalog()
    f.captureSnapshot.mockRejectedValueOnce(new Error('synthetic discovery read failure'))
    await expect(f.service.listRuntimeCatalog()).rejects.toMatchObject({ code: 'media_configuration_storage_failed' })
  })
})

describe('MediaConfigurationV5Service', () => {
  it('keeps an unknown restored audio binding in settings without crashing the generation catalog', async () => {
    const { service, catalogStore } = createService()
    const profile = await service.createProviderProfile({ providerDefinitionId: 'minimax', name: 'Old audio' })
    const connection = await service.createProviderConnection({ providerProfileId: profile.id, slotId: 'audio-generation', endpointConfig: { baseUrl: 'https://api.minimax.io' }, credentialValues: { apiKey: privateCredential } })
    const preset = (await service.listProviderCapabilityManifest()).modelPresets.find(item => item.adapterId === 'minimax.speech' && item.providerDefinitionId === 'minimax')!
    await service.createMediaModelFromPreset(connection.id, preset.id)
    catalogStore.catalog = { ...catalogStore.catalog, mediaModelConfigs: catalogStore.catalog.mediaModelConfigs.map(model => ({ ...model, upstreamModel: 'neutral-unreviewed-audio' })) }
    const before = clone(catalogStore.catalog)
    const settings = await service.listRuntimeCatalog()
    expect(settings.mediaModelConfigs[0]).toMatchObject({ upstreamModel: 'neutral-unreviewed-audio', runtimeReadiness: { state: 'unavailable' } })
    const runtime = await service.listRendererGenerationRuntimeCatalog()
    expect(runtime.models.every(item => item.readiness === 'unavailable')).toBe(true)
    expect(catalogStore.catalog).toEqual(before)
  })
  it('quarantines restored mixed old text bindings without changing IDs, enabled flags or default preferences on disk across restarts', async () => {
    const setup = createService(undefined, undefined, ['p', 'c', 'k'])
    const profile = await setup.service.createProviderProfile({ providerDefinitionId: 'third-party-compatible', name: 'Retained relay' })
    const connection = await setup.service.createProviderConnection({ providerProfileId: profile.id, slotId: 'text-generation', endpointConfig: { baseUrl: privateBaseUrl }, credentialValues: { apiKey: privateCredential } })
    const good = setup.service.listProviderCapabilityManifest().then(manifest => manifest.modelPresets.find(p => p.providerDefinitionId === 'third-party-compatible' && p.mediaKind === 'text' && p.adapterId === 'openai.chat-completions')!)
    const preset = await good
    const ids = ['gemini-3-pro-image-preview', 'doubao-seedance-2-0-260128', 'speech-2.8-hd', 'music-2.5', 'neutral-7f91', 'embedding-neutral', 'disabled-neutral']
    setup.catalogStore.catalog = { ...setup.catalogStore.catalog, mediaModelConfigs: [...ids.map((upstreamModel, index) => ({
      id: `old-${index}`, providerConnectionId: connection.id, mediaKind: 'text' as const, label: upstreamModel, upstreamModel,
      adapterId: 'openai.chat-completions', contractVersion: 1 as const, capabilitySchemaId: 'capability.openai.chat-completions.v1',
      capabilityValues: { textToText: true }, templateId: 'openai-compatible-text-v1', templateVersion: 1 as const, enabled: index !== 6,
    })), { id: 'valid', providerConnectionId: connection.id, mediaKind: 'text', label: 'Kept reviewed text', upstreamModel: preset.upstreamModel,
      adapterId: preset.adapterId, contractVersion: 1, capabilitySchemaId: preset.capabilitySchemaId, capabilityValues: preset.capabilityValues,
      templateId: 'openai-compatible-text-v1', templateVersion: 1, enabled: true }], defaults: { defaultTextModelId: 'old-0' } }
    const before = clone(setup.catalogStore.catalog)
    const submitHttp = vi.fn(async () => ({ status: 200, headers: {}, body: new TextEncoder().encode('{"choices":[{"message":{"content":"unreachable"}}]}'), elapsedMs: 1 }))
    for (let restart = 0; restart < 2; restart++) {
      const { service } = createService(setup.catalogStore, setup.credentialStore)
      const gateway = new OpenAiTextProviderGateway({ httpClient: { request: submitHttp }, resolveBinding: async snapshot => {
        const binding = await service.resolveRuntimeBinding(snapshot.modelConfigId, 'text')
        return { modelConfigId: binding.modelConfigId, providerProfileId: binding.providerProfileId,
          providerConnectionId: binding.providerConnectionId, adapterId: 'openai.chat-completions', contractVersion: 1,
          upstreamModel: binding.upstreamModel, baseUrl: binding.transport!.endpoint, apiKey: binding.credentials.apiKey!,
          accountScope: binding.providerConnectionId, capabilities: resolveTextModelCapabilities(binding.upstreamModel, binding.capabilityValues as Parameters<typeof resolveTextModelCapabilities>[1]) }
      } })
      const projected = await service.listRuntimeCatalog()
      expect(projected.defaults.defaultTextModelId).toBe('valid')
      expect(projected.mediaModelConfigs.find(m => m.id === 'valid')?.runtimeReadiness.state).toBe('ready')
      expect(projected.mediaModelConfigs.filter(m => m.id !== 'valid').every(m => m.runtimeReadiness.state === 'unavailable')).toBe(true)
      for (const model of before.mediaModelConfigs.filter(m => m.id !== 'valid')) {
        await expect(gateway.generate({ runId: `blocked-${model.id}`, providerId: profile.id, model: model.upstreamModel,
          runtimeBinding: { modelConfigId: model.id, providerProfileId: profile.id, providerConnectionId: connection.id,
            adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: model.upstreamModel },
          messages: [{ role: 'user', content: 'Must not submit' }], maxTokens: 1, effectiveConfiguration: {} },
          new AbortController().signal)).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
        await expect(service.setDefaultMediaModel('text', model.id)).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
        await expect(service.setMediaModelEnabled(profile.id, model.id, true)).rejects.toMatchObject({ code: 'model_policy_invalid' })
      }
      expect(setup.catalogStore.catalog).toEqual(before)
    }
    expect(submitHttp).not.toHaveBeenCalled()
  })
  it('does not mark a known preset ready until reviewed discovery admits its exact model binding', async () => {
    const { service } = createService(undefined, undefined, undefined, undefined, undefined, async () => ({
      state: 'unavailable',
      reasonCode: 'model_discovery_required',
    }))
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seed-audio',
      modelPresetId: 'preset.volcengine.seed-audio-1.0.v1',
    })

    const catalog = await service.listRuntimeCatalog()

    expect(catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id)).toMatchObject({
      runtimeReadiness: { state: 'unavailable', reasonCode: 'model_discovery_required' },
      surfaceAvailability: {
        chat: { state: 'unavailable', reasonCode: 'model_discovery_required' },
        canvas: { state: 'unavailable', reasonCode: 'model_discovery_required' },
      },
    })
  })

  it('projects a safe manifest and runtime catalog while keeping status facts independent', async () => {
    const { service } = createService()
    const manifest = await service.listProviderCapabilityManifest()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seed-audio',
      modelPresetId: 'preset.volcengine.seed-audio-1.0.v1',
    })

    const catalog = await service.listRuntimeCatalog()
    const serialized = JSON.stringify({ manifest, catalog })
    const catalogModel = catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id)
    const catalogConnection = catalog.providerConnections.find((candidate) => candidate.id === connection.id)

    expect(manifest.registryFingerprint).toHaveLength(64)
    expect(catalogModel).toMatchObject({
      buildStatus: { state: 'supported' },
      configurationStatus: { state: 'complete' },
      connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
      runtimeReadiness: { state: 'ready' },
      surfaceAvailability: {
        chat: { state: 'ready' },
        canvas: { state: 'ready' },
      },
    })
    expect(catalogConnection).toMatchObject({
      endpoint: { status: 'configured' },
      credential: { complete: true, usable: true, fields: [{ fieldKey: 'apiKey', configured: true }] },
    })
    expect(serialized).not.toContain(privateCredential)
    expect(serialized).not.toContain('binding-seed-audio')
    expect(serialized).not.toContain('credentialBindingId')
    expect(serialized).not.toContain('endpointConfig')
    expect(serialized).not.toContain('resolverId')
  })

  it('projects only opaque modelConfigId, display, safe capabilities, and final readiness to Renderer', async () => {
    const { service } = createService()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seed-audio',
      modelPresetId: 'preset.volcengine.seed-audio-1.0.v1',
    })
    await service.setDefaultMediaModel('audio', model.id)

    const catalog = await service.listRendererGenerationRuntimeCatalog()
    const audio = catalog.models.find((candidate) => candidate.modelConfigId === model.id)

    expect(catalog).toMatchObject({
      schemaVersion: 1,
      defaults: { audio: model.id },
    })
    expect(audio).toEqual({
      modelConfigId: model.id,
      mediaKind: 'audio',
      display: { groupLabel: 'Volcengine account', modelLabel: 'model.volcengine.seedAudio10' },
      capabilities: { audioIntent: 'speech', canListVoices: true, supportsVoiceClone: true, supportsVoiceDesign: true, referencePolicy: expect.objectContaining({ acceptedMedia: ['image', 'audio'], maxByMedia: { image: 1, audio: 3 }, allowsMixedMedia: false }), promptReferenceMode: 'ordered_audio_mentions', maxInputChars: 3000, parameterSchema: expect.objectContaining({ schemaId: 'volcengine_seed_audio_v1', modelConfigId: model.id, controls: expect.any(Array) }) },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    })
    assertNoRendererTopology(catalog)
    const serialized = JSON.stringify(catalog)
    expect(serialized).not.toContain(profile.id)
    expect(serialized).not.toContain(connection.id)
    expect(serialized).not.toContain(privateCredential)
  })

  it('projects reviewed image-2 sizes to Canvas without exposing provider topology', async () => {
    const { service } = createService(undefined, undefined, [
      'profile-openai',
      'connection-openai-image',
      'binding-openai-image',
      'model-openai-image',
    ])
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Compatible image account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'image-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'openai.images',
      modelPresetId: 'preset.openai-compatible.gpt-image-2.v1',
    })

    const catalog = await service.listRendererGenerationRuntimeCatalog()
    const image = catalog.models.find((candidate) => candidate.modelConfigId === model.id)

    expect(image).toMatchObject({
      modelConfigId: model.id,
      mediaKind: 'image',
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
      capabilities: expect.objectContaining({
        supportedSizes: [...OFFICIAL_OPENAI_IMAGE_SIZES],
        defaultSize2k: '2048x1152',
      }),
    })
    assertNoRendererTopology(catalog)
    expect(JSON.stringify(catalog)).not.toContain(privateCredential)
  })

  it('binds an independent official Google image account to both surfaces without exposing its key', async () => {
    const { service } = createService(undefined, undefined, [
      'profile-google',
      'connection-google',
      'binding-google',
      'model-google',
    ])
    const profile = await service.createProviderProfile({ providerDefinitionId: 'google', name: 'Google official' })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'image-generation',
      endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'google.gemini-images',
      modelPresetId: 'preset.google.gemini-3-pro-image-preview.v1',
    })
    const binding = await service.resolveRuntimeBinding(model.id, 'image')
    expect(binding).toMatchObject({
      adapterId: 'google.gemini-images',
      credentials: { apiKey: privateCredential },
      endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    })
    const catalog = await service.listRendererGenerationRuntimeCatalog()
    expect(catalog.models.find((candidate) => candidate.modelConfigId === model.id)).toMatchObject({
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
      capabilities: {
        supportedSizes: expect.arrayContaining(['896x1200', '1200x896', '1792x2400', '2400x1792', '3584x4800', '4800x3584']),
        maxOutputCount: 1,
        maxReferenceImages: 14,
        maskedEdit: false,
        supportedQualities: [],
        supportedFormats: [],
      },
    })
    assertNoRendererTopology(catalog)
    expect(JSON.stringify(catalog)).not.toContain(privateCredential)
    expect(JSON.stringify(catalog)).not.toContain('generativelanguage.googleapis.com')
  })

  it('rejects the removed HoodMagic provider before persisting a profile or credentials', async () => {
    const { service, catalogStore, credentialStore } = createService()

    await expect(
      service.createProviderProfile({
        providerDefinitionId: 'hoodmagic',
        name: 'Removed SD2 account',
      }),
    ).rejects.toMatchObject({ code: 'provider_definition_not_found' })

    expect(catalogStore.catalog.providerProfiles).toEqual([])
    expect(credentialStore.replacementCalls).toEqual([])
  })

  it('projects reviewed Volcengine video capabilities to Renderer without provider topology', async () => {
    const { service } = createService(undefined, undefined, [
      'profile-volcengine',
      'connection-volcengine-video',
      'binding-volcengine-video',
      'model-volcengine-video',
    ])
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine video account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'video-generation',
      endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seedance',
      modelPresetId: 'preset.volcengine.seedance-2.0.260128.v1',
    })

    const catalog = await service.listRendererGenerationRuntimeCatalog()
    const video = catalog.models.find((candidate) => candidate.modelConfigId === model.id)

    expect(video).toMatchObject({
      modelConfigId: model.id,
      mediaKind: 'video',
      display: { groupLabel: 'Volcengine video account', modelLabel: 'model.volcengine.seedance2' },
      capabilities: {
        supportedResolutions: ['480p', '720p', '1080p', '4k'],
        supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
        durationMin: 4,
        durationMax: 15,
        allowSmartDuration: true,
        supportsAudio: true,
        supportsWebSearch: true,
        supportsLastFrame: true,
        supportsOmniReference: true,
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
      },
      readiness: 'ready',
      surfaces: { chat: 'not_applicable', canvas: 'ready' },
    })
    assertNoRendererTopology(catalog)
    const serialized = JSON.stringify(catalog)
    expect(serialized).not.toContain(privateCredential)
    expect(serialized).not.toContain(privateBaseUrl)
  })

  it('preserves image model configuration while allowing official MiniMax video connections', async () => {
    const { service, catalogStore } = createService(undefined, undefined, [
      'profile-minimax',
      'connection-minimax-image',
      'binding-minimax-image',
      'model-minimax-image',
      'binding-minimax-image-2',
      'model-minimax-image-2',
    ])
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'minimax',
      name: 'MiniMax image account',
    })
    await expect(
      service.createProviderConnection({
        providerProfileId: profile.id,
        slotId: 'video-generation',
        endpointConfig: { baseUrl: 'https://api.minimax.cn' },
        credentialValues: { apiKey: privateCredential },
      }),
    ).resolves.toMatchObject({ slotId: 'video-generation' })
    expect(catalogStore.catalog.providerConnections).toHaveLength(1)
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'image-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'minimax.images',
      modelPresetId: 'preset.minimax.image-01.v1',
    })

    const catalog = await service.listRendererGenerationRuntimeCatalog()
    const image = catalog.models.find((candidate) => candidate.modelConfigId === model.id)

    expect(image).toMatchObject({
      mediaKind: 'image',
      display: { groupLabel: 'MiniMax image account', modelLabel: 'model.minimax.image01' },
    })
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({ id: model.id, adapterId: 'minimax.images', upstreamModel: 'image-01' }),
    ])
    expect(catalog.models.some((candidate) => candidate.mediaKind === 'video')).toBe(false)
    assertNoRendererTopology(catalog)
    expect(JSON.stringify(catalog)).not.toContain(privateCredential)
    expect(JSON.stringify(catalog)).not.toContain(privateBaseUrl)
  })

  it('uses Registry endpoint schemas for reviewed Volcengine URL slots', async () => {
    const { service } = createService()
    const volcengine = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })

    await expect(
      service.createProviderConnection({
        providerProfileId: volcengine.id,
        slotId: 'audio-generation',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
    ).resolves.toMatchObject({ endpoint: { status: 'configured' } })
    await expect(
      service.createProviderConnection({
        providerProfileId: volcengine.id,
        slotId: 'video-generation',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
    ).resolves.toMatchObject({ endpoint: { status: 'configured' } })
    await expect(
      service.createProviderConnection({
        providerProfileId: volcengine.id,
        slotId: 'video-generation',
        endpointConfig: { region: 'cn-beijing' },
      }),
    ).rejects.toMatchObject({ code: 'endpoint_schema_invalid' })

    const { service: customService } = createService(new MemoryCatalogStore(), new MemoryCredentialStore(), [
      'profile-openai',
      'connection-openai',
      'binding-openai',
      'model-openai',
    ])
    const compatible = await customService.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Compatible account',
    })
    const customConnection = await customService.createProviderConnection({
      providerProfileId: compatible.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: ` ${privateBaseUrl}/ ` },
    })
    await expect(customService.createMediaModel({
      providerProfileId: compatible.id,
      providerConnectionId: customConnection.id,
      adapterId: 'openai.chat-completions',
      upstreamModel: 'gpt-compatible-1',
      capabilityValues: { textToText: true },
    })).rejects.toMatchObject({ code: 'model_policy_invalid' })
    const customCatalog = await customService.listRuntimeCatalog()
    expect(customCatalog.providerConnections).toContainEqual(
      expect.objectContaining({
        id: customConnection.id,
        endpoint: { status: 'configured' },
      }),
    )
    expect(JSON.stringify(customCatalog)).not.toContain(privateBaseUrl)
  })

  it('enforces credential schemas, model policies, and profile ownership before persistence', async () => {
    const { service, catalogStore, credentialStore } = createService()
    const volcengine = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })

    await expect(
      service.createProviderConnection({
        providerProfileId: volcengine.id,
        slotId: 'audio-generation',
        endpointConfig: { baseUrl: privateBaseUrl },
        credentialValues: { apiKey: 'valid', unexpected: 'reject' },
      }),
    ).rejects.toMatchObject({ code: 'credential_schema_invalid' })

    const connection = await service.createProviderConnection({
      providerProfileId: volcengine.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    await expect(
      service.createMediaModel({
        providerProfileId: volcengine.id,
        providerConnectionId: connection.id,
        adapterId: 'volcengine.seed-audio',
        upstreamModel: 'unregistered-upstream-model',
      }),
    ).rejects.toMatchObject({ code: 'model_policy_invalid' })

    const otherProfile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Other account',
    })
    await expect(
      service.createMediaModel({
        providerProfileId: otherProfile.id,
        providerConnectionId: connection.id,
        adapterId: 'volcengine.seed-audio',
        modelPresetId: 'preset.volcengine.seed-audio-1.0.v1',
      }),
    ).rejects.toMatchObject({ code: 'provider_connection_profile_mismatch' })

    expect(catalogStore.catalog.mediaModelConfigs).toHaveLength(0)
    expect(credentialStore.replacementCalls).toHaveLength(1)
  })

  it('replaces bindings atomically, preserves unavailable default identity, and resolves secrets only for ready models', async () => {
    const { service, credentialStore, catalogStore } = createService()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seed-audio',
      modelPresetId: 'preset.volcengine.seed-audio-1.0.v1',
    })

    await service.setDefaultMediaModel('audio', model.id)
    const binding = await service.resolveRuntimeBinding(model.id, 'audio')
    expect(binding.credentials).toEqual({ apiKey: privateCredential })
    expect(binding.endpointConfig).toEqual({ baseUrl: privateBaseUrl })

    await service.replaceProviderConnectionCredentials(profile.id, connection.id, {
      apiKey: 'replacement-secret',
    })
    expect(credentialStore.deletedBindingIds).toContain('binding-seed-audio')

    await service.setProviderConnectionEnabled(profile.id, connection.id, false)
    await expect(service.resolveRuntimeBinding(model.id, 'audio')).rejects.toMatchObject({
      code: 'model_runtime_unavailable',
    })
    expect(catalogStore.catalog.defaults.defaultAudioModelId).toBe(model.id)
    expect((await service.listRuntimeCatalog()).defaults).toEqual({})
    await expect(service.listRuntimeCatalog()).resolves.toMatchObject({
      mediaModelConfigs: [
        expect.objectContaining({
          id: model.id,
          configurationStatus: { state: 'invalid', reasonCodes: ['provider_connection_disabled'] },
          runtimeReadiness: { state: 'unavailable', reasonCode: 'provider_connection_disabled' },
        }),
      ],
    })
  })

  it('rejects a destructive configuration mutation before publishing a partial catalog', async () => {
    const guard: ProviderConfigurationMutationGuard = {
      assertMutationAllowed: async () => {
        throw new MediaConfigurationV5ServiceError('provider_configuration_in_flight')
      },
    }
    const { service, catalogStore } = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      guard,
    )
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModelFromPreset(connection.id, 'preset.volcengine.seed-audio-1.0.v1')

    await expect(service.setMediaModelEnabled(profile.id, model.id, false)).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({
        id: model.id,
        enabled: true,
      }),
    ])
  })

  it('rejects destructive profile, connection, credential, and model writes without publishing partial state', async () => {
    let blockMutations = false
    const guard: ProviderConfigurationMutationGuard = {
      assertMutationAllowed: async () => {
        if (blockMutations) throw new MediaConfigurationV5ServiceError('provider_configuration_in_flight')
      },
    }
    const { service, catalogStore, credentialStore } = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      guard,
    )
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModelFromPreset(connection.id, 'preset.volcengine.seed-audio-1.0.v1')
    const beforeCatalog = structuredClone(catalogStore.catalog)
    const beforeBindings = [...credentialStore.bindings.entries()]
    blockMutations = true

    await expect(service.setProviderProfileEnabled(profile.id, false)).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
    await expect(
      service.updateProviderConnectionEndpoint(profile.id, connection.id, {
        baseUrl: 'https://replacement.provider.example.test/v1',
      }),
    ).rejects.toMatchObject({ code: 'provider_configuration_in_flight' })
    await expect(
      service.replaceProviderConnectionCredentials(profile.id, connection.id, {
        apiKey: rotatedPrivateCredential,
      }),
    ).rejects.toMatchObject({ code: 'provider_configuration_in_flight' })
    await expect(service.setMediaModelEnabled(profile.id, model.id, false)).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })

    expect(catalogStore.catalog).toEqual(beforeCatalog)
    expect([...credentialStore.bindings.entries()]).toEqual(beforeBindings)
  })

  it('never allows retired protocol text in an active public projection', async () => {
    const { service } = createService()
    const serialized = JSON.stringify({
      manifest: await service.listProviderCapabilityManifest(),
      catalog: await service.listRuntimeCatalog(),
    })

    expect(serialized).not.toContain('openai-speech')
    expect(serialized).not.toContain('hoodmagic-speech')
    expect(serialized).not.toContain('hoodmagic-openai-video')
  })

  it('returns stable V5 service errors without exposing credential values', async () => {
    const { service } = createService()

    await expect(service.resolveRuntimeBinding('missing-model', 'audio')).rejects.toBeInstanceOf(
      MediaConfigurationV5ServiceError,
    )
    await expect(service.resolveRuntimeBinding('missing-model', 'audio')).rejects.toMatchObject({
      code: 'media_model_not_found',
    })
  })

  it('enables models only under their owning profile and clears a default when its model is disabled', async () => {
    const { service } = createService()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    const model = await service.createMediaModelFromPreset(connection.id, 'preset.volcengine.seed-audio-1.0.v1')

    await service.setDefaultMediaModel('audio', model.id)
    const disabled = await service.setMediaModelEnabled(profile.id, model.id, false)
    expect(disabled).toMatchObject({
      enabled: false,
      configurationStatus: { state: 'complete' },
      runtimeReadiness: { state: 'unavailable', reasonCode: 'model_disabled' },
    })
    await expect(service.setDefaultMediaModel('audio', model.id)).rejects.toMatchObject({
      code: 'model_runtime_unavailable',
    })
    await expect(service.listRuntimeCatalog()).resolves.toMatchObject({
      defaults: {},
    })

    const otherProfile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Other account',
    })
    await expect(service.setMediaModelEnabled(otherProfile.id, model.id, true)).rejects.toMatchObject({
      code: 'provider_connection_profile_mismatch',
    })

    const enabled = await service.setMediaModelEnabled(profile.id, model.id, true)
    expect(enabled.runtimeReadiness).toEqual({ state: 'ready' })
    await expect(service.setDefaultMediaModel('audio', model.id)).resolves.toEqual({
      defaultAudioModelId: model.id,
      defaultSpeechModelId: model.id,
    })
  })

  it('consolidates legacy sound into speech while keeping music defaults independent, validates intent, and projects a legacy audio default only to its reviewed mode', async () => {
    const store = new MemoryCatalogStore()
    const { service } = createService(
      store, new MemoryCredentialStore(),
      ['volc-profile', 'volc-connection', 'volc-binding', 'sound-model',
        'minimax-profile', 'speech-connection', 'speech-binding', 'speech-model',
        'music-connection', 'music-binding', 'music-model'],
    )
    const volc = await service.createProviderProfile({ providerDefinitionId: 'volcengine', name: 'Volcengine' })
    const soundConnection = await service.createProviderConnection({
      providerProfileId: volc.id, slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl }, credentialValues: { apiKey: privateCredential },
    })
    const sound = await service.createMediaModelFromPreset(soundConnection.id, 'preset.volcengine.seed-audio-1.0.v1')
    const minimax = await service.createProviderProfile({ providerDefinitionId: 'minimax', name: 'MiniMax' })
    const speechConnection = await service.createProviderConnection({
      providerProfileId: minimax.id, slotId: 'audio-generation',
      endpointConfig: { baseUrl: 'https://api.minimax.cn' },
      credentialValues: { apiKey: privateCredential },
    })
    const speech = await service.createMediaModelFromPreset(speechConnection.id, 'preset.minimax.speech-2.8-hd.v1')
    const musicConnection = await service.createProviderConnection({
      providerProfileId: minimax.id, slotId: 'music-generation',
      endpointConfig: { baseUrl: 'https://api.minimax.cn' },
      credentialValues: { apiKey: privateCredential },
    })
    const music = await service.createMediaModelFromPreset(musicConnection.id, 'preset.minimax.music-3.0.v1')
    const cover = await service.createMediaModelFromPreset(musicConnection.id, 'preset.minimax.music-cover.v1')

    await expect(service.setDefaultMediaModel('audio', speech.id, undefined, 'music')).rejects.toMatchObject({
      code: 'media_model_kind_mismatch',
    })
    await service.setDefaultMediaModel('audio', speech.id, undefined, 'speech')
    await service.setDefaultMediaModel('audio', sound.id, undefined, 'sound')
    await service.setDefaultMediaModel('audio', music.id, undefined, 'music')
    expect(store.catalog.defaults).toEqual({
      defaultAudioModelId: music.id,
      defaultSpeechModelId: sound.id,
      defaultMusicModelId: music.id,
    })
    expect((await service.listRendererGenerationRuntimeCatalog()).defaults).toMatchObject({
      audio: music.id, speech: sound.id, music: music.id,
    })

    expect((await service.listRendererGenerationRuntimeCatalog()).models.find(item => item.modelConfigId === music.id)?.capabilities).toMatchObject({ lyricsUsesDescription: true, supportsInstrumental: true, supportsCoverPreprocess: false })
    expect((await service.listRendererGenerationRuntimeCatalog()).models.find(item => item.modelConfigId === cover.id)?.capabilities).toMatchObject({ supportsCoverPreprocess: true, supportsInstrumental: false })

    await service.setDefaultMediaModel('audio', undefined, undefined, 'music')
    expect(store.catalog.defaults).toEqual({
      defaultSpeechModelId: sound.id,
    })
    // V5 catalogs saved before mode defaults still have a single audio key.
    store.catalog = { ...store.catalog, defaults: { defaultAudioModelId: sound.id } }
    expect((await service.listRendererGenerationRuntimeCatalog()).defaults).toEqual({ audio: sound.id, speech: sound.id, music: music.id })
    await service.setDefaultMediaModel('audio', undefined, undefined, 'sound')
    expect(store.catalog.defaults).toEqual({})
    store.catalog = { ...store.catalog, defaults: { defaultAudioModelId: sound.id } }
    await service.setMediaModelEnabled(volc.id, sound.id, false)
    expect(store.catalog.defaults).toEqual({})
  })

  it('requires current Registry identity on opted-in mutations and keeps custom models within compatible policy', async () => {
    const { service } = createService()
    const fingerprint = (await service.listProviderCapabilityManifest()).registryFingerprint
    await expect(
      service.createProviderProfile({
        providerDefinitionId: 'volcengine',
        name: 'Volcengine account',
        registryFingerprint: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'registry_fingerprint_stale' })
    await expect(
      service.createProviderProfile({
        providerDefinitionId: 'volcengine',
        name: 'Volcengine account',
        registryFingerprint: 'not-a-fingerprint',
      }),
    ).rejects.toMatchObject({ code: 'registry_fingerprint_invalid' })

    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Compatible account',
      registryFingerprint: fingerprint,
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
      registryFingerprint: fingerprint,
    })
    await expect(
      service.createMediaModel({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'openai.chat-completions',
        upstreamModel: 'compatible-custom-1',
        capabilityValues: { textToText: true, apiKey: privateCredential },
        registryFingerprint: fingerprint,
      }),
    ).rejects.toMatchObject({ code: 'model_capability_invalid' })
    await expect(
      service.createMediaModel({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'openai.chat-completions',
        upstreamModel: 'compatible-custom-1',
        capabilityValues: { textToText: true },
        registryFingerprint: fingerprint,
      }),
    ).rejects.toMatchObject({ code: 'model_policy_invalid' })
  })

  it('uses the same reviewed support descriptor for runtime readiness that discovery uses for admission', async () => {
    const modelSupportDescriptors: readonly ModelSupportDescriptor[] = [
      {
        id: 'support.b14.fake.text.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['b14-text-model'],
        modelFamily: 'b14-fake-text-v1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        mediaKind: 'text',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: {
          textToText: true,
          supportsImageInput: false,
          maxInputChars: 8_192,
          tokenParameter: 'max_completion_tokens',
        },
        requiredSurfaces: ['canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-local-fake-provider-contract',
          verifiedAt: '2026-09-04',
          contractRevision: 'b14_fake_provider_v1',
        },
      },
    ]
    const { service } = createService(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      modelSupportDescriptors,
    )
    const fingerprint = (await service.listProviderCapabilityManifest()).registryFingerprint
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'B14 fake provider',
      registryFingerprint: fingerprint,
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
      registryFingerprint: fingerprint,
    })

    await expect(
      service.createMediaModel({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'openai.chat-completions',
        upstreamModel: 'b14-text-model',
        capabilityValues: {
          textToText: true,
          supportsImageInput: false,
          maxInputChars: 8_192,
          tokenParameter: 'max_completion_tokens',
        },
        registryFingerprint: fingerprint,
      }),
    ).resolves.toMatchObject({
      runtimeReadiness: { state: 'ready' },
      surfaceAvailability: {
        chat: { state: 'not_applicable' },
        canvas: { state: 'ready' },
      },
    })
    await expect(service.listRuntimeCatalog()).resolves.toMatchObject({
      mediaModelConfigs: [
        {
          mediaKind: 'text',
          capabilityValues: { tokenParameter: 'max_completion_tokens' },
        },
      ],
    })
  })

  it('does not re-enter discovery readiness while persisting an already-validated default model', async () => {
    let readinessCalls = 0
    const modelSupportDescriptors: readonly ModelSupportDescriptor[] = [
      {
        id: 'support.default-ready.text.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['default-ready-text-model'],
        modelFamily: 'default-ready-text-v1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        mediaKind: 'text',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: { textToText: true },
        requiredSurfaces: ['canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'default-ready-fake-provider-contract',
          verifiedAt: '2026-09-04',
          contractRevision: 'default_ready_fake_provider_v1',
        },
      },
    ]
    const { service } = createService(
      undefined,
      undefined,
      ['profile-openai', 'connection-openai-text', 'binding-openai-text', 'model-openai-text'],
      undefined,
      undefined,
      async () => {
        readinessCalls += 1
        return { state: 'ready' }
      },
      modelSupportDescriptors,
    )
    const fingerprint = (await service.listProviderCapabilityManifest()).registryFingerprint
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Default-ready provider',
      registryFingerprint: fingerprint,
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
      registryFingerprint: fingerprint,
    })
    const model = await service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'openai.chat-completions',
      upstreamModel: 'default-ready-text-model',
      capabilityValues: { textToText: true },
      registryFingerprint: fingerprint,
    })

    const callsBeforeDefault = readinessCalls
    await expect(service.setDefaultMediaModel('text', model.id, fingerprint)).resolves.toEqual({
      defaultTextModelId: model.id,
    })
    expect(readinessCalls - callsBeforeDefault).toBe(1)
  })

  it('keeps a discovered compatible text and image catalog valid while installing a later official provider', async () => {
    const modelSupportDescriptors: readonly ModelSupportDescriptor[] = [
      {
        id: 'support.b14.fake.text.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['b14-text-model'],
        modelFamily: 'b14-fake-text-v1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        mediaKind: 'text',
        capabilitySchemaId: 'capability.openai.chat-completions.v1',
        capabilityValues: { textToText: true, supportsImageInput: false, maxInputChars: 8_192 },
        requiredSurfaces: ['canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-local-fake-provider-contract',
          verifiedAt: '2026-09-04',
          contractRevision: 'b14_fake_provider_v1',
        },
      },
      {
        id: 'support.b14.fake.image.v1',
        providerDefinitionId: 'openai-compatible',
        upstreamModelIds: ['b14-image-model'],
        modelFamily: 'b14-fake-image-v1',
        adapterId: 'openai.images',
        contractVersion: 1,
        mediaKind: 'image',
        capabilitySchemaId: 'capability.openai.images.v1',
        capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false },
        requiredSurfaces: ['chat', 'canvas'],
        evidence: {
          sourceKind: 'captured_contract',
          sourceId: 'b14-local-fake-provider-contract',
          verifiedAt: '2026-09-04',
          contractRevision: 'b14_fake_provider_v1',
        },
      },
    ]
    const { service } = createService(
      undefined,
      undefined,
      [
        'profile-openai',
        'connection-openai-text',
        'binding-openai-text',
        'connection-openai-image',
        'binding-openai-image',
        'model-openai-text',
        'model-openai-image',
        'profile-volcengine',
        'connection-volcengine-text',
        'binding-volcengine-text',
        'connection-volcengine-image',
        'binding-volcengine-image',
        'connection-volcengine-video',
        'binding-volcengine-video',
      ],
      undefined,
      undefined,
      undefined,
      modelSupportDescriptors,
    )
    const fingerprint = (await service.listProviderCapabilityManifest()).registryFingerprint
    const compatible = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'B14 compatible provider',
      registryFingerprint: fingerprint,
    })
    const text = await service.createProviderConnection({
      providerProfileId: compatible.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
      registryFingerprint: fingerprint,
    })
    const image = await service.createProviderConnection({
      providerProfileId: compatible.id,
      slotId: 'image-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
      registryFingerprint: fingerprint,
    })
    await service.createMediaModel({
      providerProfileId: compatible.id,
      providerConnectionId: text.id,
      adapterId: 'openai.chat-completions',
      upstreamModel: 'b14-text-model',
      capabilityValues: { textToText: true, supportsImageInput: false, maxInputChars: 8_192 },
      registryFingerprint: fingerprint,
    })
    await service.createMediaModel({
      providerProfileId: compatible.id,
      providerConnectionId: image.id,
      adapterId: 'openai.images',
      upstreamModel: 'b14-image-model',
      capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false },
      registryFingerprint: fingerprint,
    })

    const facade = new ProviderInstallationService({ mediaConfigurationV5Service: service })
    await expect(
      facade.upsertProviderInstallation({
        providerDefinitionId: 'volcengine',
        displayName: 'B14 Volcengine provider',
        url: 'https://ark.cn-beijing.volces.com',
        apiKey: privateCredential,
        registryFingerprint: fingerprint,
      }),
    ).resolves.toMatchObject({
      providerDefinitionId: 'volcengine',
      configurationStatus: { state: 'ready' },
    })
  })

  it('returns unsupported for Seed Audio without reading Main-only credentials', async () => {
    const { service, credentialStore } = createService()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'volcengine',
      name: 'Volcengine account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'audio-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
    })

    await expect(
      service.executeProviderConnectionTest({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
      }),
    ).resolves.toEqual({
      state: 'unsupported',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      mediaKind: 'audio',
      reasonCode: 'connection_test_not_supported',
    })
    expect(credentialStore.getBindingCalls).toBe(0)
  })

  it('dispatches only Registry-declared non-billable probes and projects no private connection data', async () => {
    const capturedBindings: unknown[] = []
    const executor: ProviderConnectionTestExecutor = {
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      execute: async (binding) => {
        capturedBindings.push(binding)
        return { succeeded: true }
      },
    }
    const { service, credentialStore } = createService(
      new MemoryCatalogStore(),
      new MemoryCredentialStore(),
      ['profile-openai', 'connection-openai', 'binding-openai'],
      createOpenAiProbeRegistry(),
      [executor],
    )
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Compatible account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'text-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })

    const result = await service.executeProviderConnectionTest({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
    })

    expect(result).toEqual({
      state: 'succeeded',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      mediaKind: 'text',
    })
    expect(capturedBindings).toHaveLength(1)
    expect(JSON.stringify(result)).not.toContain(privateCredential)
    expect(JSON.stringify(result)).not.toContain(privateBaseUrl)
    expect(credentialStore.getBindingCalls).toBe(1)
  })

  it('does not execute billable adapters before an explicit confirmation lifecycle exists', async () => {
    const { service, credentialStore } = createService()
    const profile = await service.createProviderProfile({
      providerDefinitionId: 'openai-compatible',
      name: 'Compatible account',
    })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'image-generation',
      endpointConfig: { baseUrl: privateBaseUrl },
      credentialValues: { apiKey: privateCredential },
    })

    await expect(
      service.executeProviderConnectionTest({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'openai.images',
        contractVersion: 1,
      }),
    ).resolves.toEqual({
      state: 'confirmation_required',
      adapterId: 'openai.images',
      contractVersion: 1,
      mediaKind: 'image',
      confirmationCopyKey: 'provider.connectionTest.openaiImages.confirmation',
    })
    expect(credentialStore.getBindingCalls).toBe(0)
  })
})

describe('default selection connection snapshot', () => {
  it.each(['disable', 'url', 'credential'] as const)(
    'rejects concurrent %s changes before default publication',
    async (change) => {
      const { service, catalogStore } = createService(undefined, undefined, [
        'profile-openai',
        'connection-image',
        'binding-image',
        'model-image',
      ])
      const profile = await service.createProviderProfile({
        providerDefinitionId: 'openai-compatible',
        name: 'Account',
      })
      const connection = await service.createProviderConnection({
        providerProfileId: profile.id,
        slotId: 'image-generation',
        endpointConfig: { baseUrl: 'https://api.openai.com/v1' },
        credentialValues: { apiKey: privateCredential },
      })
      const model = await service.createMediaModel({
        providerProfileId: profile.id,
        providerConnectionId: connection.id,
        adapterId: 'openai.images',
        modelPresetId: 'preset.openai-compatible.gpt-image-2.v1',
        enabled: true,
      })
      const original = catalogStore.transact.bind(catalogStore)
      catalogStore.transact = async (mutator) => {
        catalogStore.catalog = {
          ...catalogStore.catalog,
          providerProfiles: catalogStore.catalog.providerProfiles.map((item) =>
            change === 'disable' ? { ...item, enabled: false } : item,
          ),
          providerConnections: catalogStore.catalog.providerConnections.map((item) =>
            change === 'url'
              ? { ...item, endpointConfig: { baseUrl: 'https://changed.example.test/v1' } }
              : change === 'credential'
                ? { ...item, credentialBindingId: 'replacement-binding' }
                : item,
          ),
        }
        return original(mutator)
      }
      await expect(service.setDefaultMediaModel('image', model.id)).rejects.toMatchObject({
        code: 'model_runtime_unavailable',
      })
      expect(catalogStore.catalog.defaults.defaultImageModelId).toBeUndefined()
    },
  )
})

it('persists the recognized legacy image capability upgrade once and restores its new square projection after service restart', async () => {
  const { service, catalogStore, credentialStore } = createService(undefined, undefined, [
    'profile-image',
    'connection-image',
    'binding-image',
    'model-image',
  ])
  const profile = await service.createProviderProfile({
    providerDefinitionId: 'openai-compatible',
    name: 'Image account',
  })
  const connection = await service.createProviderConnection({
    providerProfileId: profile.id,
    slotId: 'image-generation',
    endpointConfig: { baseUrl: privateBaseUrl },
    credentialValues: { apiKey: privateCredential },
  })
  const model = await service.createMediaModel({
    providerProfileId: profile.id,
    providerConnectionId: connection.id,
    adapterId: 'openai.images',
    modelPresetId: 'preset.openai-compatible.gpt-image-2.v1',
  })
  await service.setDefaultMediaModel('image', model.id)
  catalogStore.catalog = {
    ...catalogStore.catalog,
    mediaModelConfigs: catalogStore.catalog.mediaModelConfigs.map((entry) => ({
      ...entry,
      catalogSource: 'hybrid' as const,
      capabilityValues: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: true,
        supportedSizes: [
          '1024x1024',
          '1536x1024',
          '1024x1536',
          '2016x864',
          '2048x1152',
          '2016x1344',
          '2048x1536',
          '1536x2048',
          '1344x2016',
          '1152x2048',
        ],
        defaultSize2k: '2048x1152',
      },
    })),
  }
  const originalConnections = clone(catalogStore.catalog.providerConnections)
  const first = await service.listRendererGenerationRuntimeCatalog()
  const image = first.models.find((entry) => entry.modelConfigId === model.id)
  expect(image).toMatchObject({
    capabilities: {
      maxReferenceImages: 16,
      sizeSelections: expect.arrayContaining([
        {
          aspectRatio: '1:1',
          resolutionTier: '4k',
          size: '2160x2160',
          width: 2160,
          height: 2160,
          available: true,
          experimental: true,
          atModelLimit: false,
        },
      ]),
    },
  })
  expect(catalogStore.catalog.mediaModelConfigs[0]?.capabilityValues.sizingRevision).toBe(
    'gpt-image-product-2026-09-10',
  )
  expect(catalogStore.catalog.providerConnections).toEqual(originalConnections)
  const restarted = createService(catalogStore, credentialStore).service
  expect(await restarted.listRendererGenerationRuntimeCatalog()).toEqual(first)
  expect(first.defaults.image).toBe(model.id)
  expect(credentialStore.replacementCalls).toHaveLength(1)
})

it('upgrades a saved official SD2 on first catalog read and preserves its binding across a second startup', async () => {
  const { service, catalogStore, credentialStore } = createService()
  const profile = await service.createProviderProfile({
    providerDefinitionId: 'volcengine',
    name: 'Saved video account',
  })
  const connection = await service.createProviderConnection({
    providerProfileId: profile.id,
    slotId: 'video-generation',
    endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
    credentialValues: { apiKey: privateCredential },
  })
  const model = await service.createMediaModel({
    providerProfileId: profile.id,
    providerConnectionId: connection.id,
    adapterId: 'volcengine.seedance',
    modelPresetId: 'preset.volcengine.seedance-2.0.260128.v1',
  })
  await service.setDefaultMediaModel('video', model.id)
  catalogStore.catalog = {
    ...catalogStore.catalog,
    mediaModelConfigs: catalogStore.catalog.mediaModelConfigs.map((entry) => ({
      ...entry,
      catalogSource: 'builtin' as const,
      capabilityValues: {
        supportedResolutions: ['720p'],
        supportedRatios: ['adaptive'],
        durationMin: 5,
        durationMax: 5,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: true,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
    })),
  }
  const before = clone(catalogStore.catalog)
  const transactions = vi.spyOn(catalogStore, 'transact')
  const first = await service.listRendererGenerationRuntimeCatalog()
  expect(first.models.find((entry) => entry.modelConfigId === model.id)).toMatchObject({
    capabilities: {
      supportedResolutions: ['480p', '720p', '1080p', '4k'],
      durationMin: 4,
      durationMax: 15,
      allowSmartDuration: true,
      supportsFirstLastFrame: true,
      supportsWatermark: true,
      supportsSeed: false,
    },
    surfaces: { chat: 'not_applicable', canvas: 'ready' },
  })
  expect(catalogStore.catalog.mediaModelConfigs[0]?.capabilityValues).toEqual(standardSeedanceValues())
  expect(catalogStore.catalog.providerConnections).toEqual(before.providerConnections)
  expect(catalogStore.catalog.providerProfiles).toEqual(before.providerProfiles)
  expect(catalogStore.catalog.defaults).toEqual(before.defaults)
  expect(transactions).toHaveBeenCalledTimes(1)
  const restarted = createService(catalogStore, credentialStore).service
  expect(await restarted.listRendererGenerationRuntimeCatalog()).toEqual(first)
  expect(transactions).toHaveBeenCalledTimes(1)
  expect(first.defaults.video).toBe(model.id)
  expect(credentialStore.replacementCalls).toHaveLength(1)
})

it.each([
  ['preset.volcengine.seedance-2.0.260128.v1', ['480p', '720p', '1080p', '4k'], 15, true, true, false],
  ['preset.volcengine.seedance-1.5-pro.251215.v1', ['480p', '720p', '1080p'], 12, false, false, true],
] as const)(
  'preserves the exact %s protocol, but exposes only product-qualified video to Canvas',
  async (preset, resolutions, durationMax, omni, search, seed) => {
    const { service } = createService()
    const profile = await service.createProviderProfile({ providerDefinitionId: 'volcengine', name: 'Official' })
    const connection = await service.createProviderConnection({
      providerProfileId: profile.id,
      slotId: 'video-generation',
      endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
      credentialValues: { apiKey: privateCredential },
    })
    const capabilities = {
        supportedResolutions: resolutions,
        durationMin: 4,
        durationMax,
        allowSmartDuration: true,
        supportsAudio: true,
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        supportsLastFrame: true,
        supportsWatermark: true,
        supportsOmniReference: omni,
        supportsWebSearch: search,
        supportsSeed: seed,
      }
    const add = () => service.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: 'volcengine.seedance',
      modelPresetId: preset,
    })
    if (!omni) {
      expect(additionalOfficialSeedancePresets().find(item => item.id === preset)?.capabilityValues).toMatchObject(capabilities)
      await expect(add()).rejects.toMatchObject({ code: 'model_policy_invalid' })
      const catalog = await service.listRendererGenerationRuntimeCatalog()
      expect(catalog.defaults.video).toBeUndefined()
      expect(catalog.models).toEqual([])
      assertNoRendererTopology(catalog)
      return
    }
    const model = await add()
    await service.setDefaultMediaModel('video', model.id)
    const catalog = await service.listRendererGenerationRuntimeCatalog()
    expect(catalog.models.find((entry) => entry.modelConfigId === model.id)).toMatchObject({
      capabilities,
      readiness: 'ready',
      surfaces: { chat: 'not_applicable', canvas: 'ready' },
    })
    expect(catalog.defaults.video).toBe(model.id)
    assertNoRendererTopology(catalog)
  },
)





describe('Main-only read-only runtime binding inspection', () => {
  const setup = async () => {
    const f = createService(undefined, undefined, ['profile', 'connection', 'binding', 'model'])
    const profile = await f.service.createProviderProfile({ providerDefinitionId: 'volcengine', name: 'Inspection account' })
    const connection = await f.service.createProviderConnection({ providerProfileId: profile.id, slotId: 'audio-generation', endpointConfig: { baseUrl: privateBaseUrl }, credentialValues: { apiKey: privateCredential } })
    await f.service.createMediaModel({ providerProfileId: profile.id, providerConnectionId: connection.id, adapterId: 'volcengine.seed-audio', modelPresetId: 'preset.volcengine.seed-audio-1.0.v1' })
    const original = f.catalogStore.catalog.mediaModelConfigs[0]!
    f.catalogStore.catalog = { ...f.catalogStore.catalog, mediaModelConfigs: Array.from({ length: 40 }, (_, i) => ({ ...original, id: 'inspection-' + i })), defaults: {} }
    return f
  }
  it('reads one catalog and one credential binding for forty ready models instead of resolving every full catalog', async () => {
    const f = await setup(), read = vi.spyOn(f.catalogStore, 'read'), transact = vi.spyOn(f.catalogStore, 'transact'), status = vi.spyOn(f.credentialStore, 'bindingStatus')
    f.credentialStore.getBindingCalls = 0
    const snapshot = await f.service.inspectRuntimeBindings('audio')
    expect(snapshot.bindings.size).toBe(40)
    expect(read).toHaveBeenCalledTimes(1)
    expect(status).toHaveBeenCalledTimes(1)
    expect(f.credentialStore.getBindingCalls).toBe(1)
    expect(transact).not.toHaveBeenCalled()
    expect(JSON.stringify(snapshot.catalog)).not.toContain(privateCredential)
    expect(JSON.stringify(snapshot.catalog)).not.toContain(privateBaseUrl)
    expect(snapshot.bindings.get('inspection-39')?.credentials).toEqual({ apiKey: privateCredential })
  })
  it('shares only unfinished exact-configuration catalog inspection and keeps changed configuration independent', async () => {
    const f = await setup(), status = f.credentialStore.bindingStatus.bind(f.credentialStore)
    let release!: () => void, entered!: () => void
    const hold = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
    const spy = vi.spyOn(f.credentialStore, 'bindingStatus').mockImplementationOnce(async (...args) => { entered(); await hold; return status(...args) })
    const reads = Array.from({ length: 8 }, () => f.service.inspectRuntimeBindings('audio'))
    await started
    await Promise.resolve(); await Promise.resolve()
    expect(spy).toHaveBeenCalledTimes(1)
    f.catalogStore.catalog = { ...f.catalogStore.catalog, mediaModelConfigs: f.catalogStore.catalog.mediaModelConfigs.map(model => ({ ...model, enabled: false })) }
    const changed = await f.service.inspectRuntimeBindings('audio')
    expect(changed.bindings.size).toBe(0)
    release()
    const previous = await Promise.all(reads)
    expect(previous.every(snapshot => snapshot === previous[0])).toBe(true)
    expect(previous[0]!.bindings.size).toBe(40)
    const calls = spy.mock.calls.length
    expect((await f.service.inspectRuntimeBindings('audio')).bindings.size).toBe(0)
    expect(spy.mock.calls.length).toBe(calls + 1)
  })
  it('uses the same exact binding as execution and observes changed credentials and metadata on the next inspection', async () => {
    const f = await setup(), first = await f.service.inspectRuntimeBindings('audio')
    expect(first.bindings.get('inspection-0')).toEqual(await f.service.resolveRuntimeBinding('inspection-0', 'audio'))
    const connection = f.catalogStore.catalog.providerConnections[0]!
    f.credentialStore.bindings.set(connection.credentialBindingId, { apiKey: rotatedPrivateCredential })
    f.catalogStore.catalog = { ...f.catalogStore.catalog, mediaModelConfigs: f.catalogStore.catalog.mediaModelConfigs.map(model => model.id === 'inspection-0' ? { ...model, label: 'Updated identity' } : model) }
    const second = await f.service.inspectRuntimeBindings('audio')
    expect(second.bindings.get('inspection-0')?.credentials).toEqual({ apiKey: rotatedPrivateCredential })
    expect(second.catalog.mediaModelConfigs[0]?.label).toBe('Updated identity')
    expect(first.bindings.get('inspection-0')?.credentials).toEqual({ apiKey: privateCredential })
    expect(await f.service.resolveRuntimeBinding('inspection-0', 'audio')).toEqual(second.bindings.get('inspection-0'))
  })
  it('never grants a binding to disabled, unavailable or differently typed models and isolates credential failure', async () => {
    const f = await setup()
    f.catalogStore.catalog = { ...f.catalogStore.catalog, mediaModelConfigs: f.catalogStore.catalog.mediaModelConfigs.map((model, i) => i === 0 ? { ...model, enabled: false } : model) }
    expect((await f.service.inspectRuntimeBindings('text')).bindings.size).toBe(0)
    const good = await f.service.inspectRuntimeBindings('audio')
    expect(good.bindings.size).toBe(39); expect(good.bindings.has('inspection-0')).toBe(false)
    vi.spyOn(f.credentialStore, 'getBinding').mockRejectedValue(new Error('credential store unavailable'))
    const unavailable = await f.service.inspectRuntimeBindings('audio')
    expect(unavailable.bindings.size).toBe(0); expect(unavailable.catalog.mediaModelConfigs).toHaveLength(40)
    await expect(f.service.resolveRuntimeBinding('inspection-1', 'audio')).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
  })
})

describe('V5 video write and default admission', () => {
  const preset = 'preset.volcengine.seedance-2.0.260128.v1'
  const official = 'https://ark.cn-beijing.volces.com/api/v3'
  const relay = 'https://relay.invalid/api/v3'
  async function setup(baseUrl = official) {
    const fixture = createService()
    const profile = await fixture.service.createProviderProfile({ providerDefinitionId: 'volcengine', name: 'Test Ark' })
    const connection = await fixture.service.createProviderConnection({
      providerProfileId: profile.id, slotId: 'video-generation', endpointConfig: { baseUrl },
      credentialValues: { apiKey: privateCredential },
    })
    return { ...fixture, profile, connection }
  }

  it('rejects manual preset saves on a relay, including disabled rows, before publication', async () => {
    const { service, catalogStore, connection } = await setup(relay)
    for (const enabled of [true, false]) {
      await expect(service.createMediaModelFromPreset(connection.id, preset, enabled))
        .rejects.toMatchObject({ code: 'model_policy_invalid' })
    }
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([])
  })

  it('rechecks the service scope at save time if the endpoint changed after validation', async () => {
    const { service, catalogStore, connection } = await setup()
    const transact = catalogStore.transact.bind(catalogStore)
    vi.spyOn(catalogStore, 'transact').mockImplementationOnce(mutator => {
      catalogStore.catalog = { ...catalogStore.catalog, providerConnections: catalogStore.catalog.providerConnections.map(
        item => ({ ...item, endpointConfig: { baseUrl: relay } }),
      ) }
      return transact(mutator)
    })
    await expect(service.createMediaModelFromPreset(connection.id, preset)).rejects.toMatchObject({ code: 'model_policy_invalid' })
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([])
  })

  it('refuses re-enabling a saved binding after the official endpoint is replaced', async () => {
    const { service, catalogStore, profile, connection } = await setup()
    const model = await service.createMediaModelFromPreset(connection.id, preset, false)
    await service.updateProviderConnectionEndpoint(profile.id, connection.id, { baseUrl: relay })
    await expect(service.setMediaModelEnabled(profile.id, model.id, true)).rejects.toMatchObject({ code: 'model_policy_invalid' })
    expect(catalogStore.catalog.mediaModelConfigs[0]?.enabled).toBe(false)
  })

  it('hides a temporarily uncredentialed default without rewriting the stored preference', async () => {
    const { service, catalogStore, credentialStore, connection } = await setup()
    const model = await service.createMediaModelFromPreset(connection.id, preset)
    await service.setDefaultMediaModel('video', model.id)
    const restarted = createService(catalogStore).service
    expect((await restarted.listRuntimeCatalog()).defaults.defaultVideoModelId).toBeUndefined()
    expect((await restarted.listRendererGenerationRuntimeCatalog()).defaults.video).toBeUndefined()
    await expect(restarted.setDefaultMediaModel('video', model.id)).rejects.toMatchObject({ code: 'model_runtime_unavailable' })
    expect(catalogStore.catalog.defaults.defaultVideoModelId).toBe(model.id)
    expect((await createService(catalogStore, credentialStore).service.listRuntimeCatalog()).defaults.defaultVideoModelId).toBe(model.id)
  })
})
