import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderModelDiscoveryV1,
  isProviderModelDiscoveryRemoved,
} from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'
import type {
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
} from '../../credentials/credentialStore'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog } from '../mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../registry/ProviderCapabilityRegistry'
import { ProviderGenerationAdapterRegistry } from '../runtime/ProviderGenerationAdapterRegistry'
import { ProviderInstallationService } from './ProviderInstallationService'
import { resolveTextExecutionBinding } from '../../features/generation/text/TextExecutionBinding'

const privateBaseUrl = 'https://private.provider.example.test/api/v1'
const privateCredential = 'private-api-key-must-never-be-returned'
const rotatedPrivateCredential = 'test-replacement-private-api-key'

const copy = <T>(value: T): T => structuredClone(value)

class MemoryCatalogStore {
  catalog: ProviderConfigurationV5Catalog = {
    version: 5,
    providerProfiles: [],
    providerConnections: [],
    mediaModelConfigs: [],
    retiredModelBindings: [],
    defaults: {},
  }

  async read(): Promise<ProviderConfigurationV5Catalog> {
    return copy(this.catalog)
  }

  async transact(
    mutator: (
      catalog: ProviderConfigurationV5Catalog,
    ) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>,
  ): Promise<ProviderConfigurationV5Catalog> {
    this.catalog = copy(await mutator(copy(this.catalog)))
    return copy(this.catalog)
  }
}

class MemoryCredentialStore {
  readonly bindings = new Map<string, Readonly<Record<string, string>>>()
  readonly schemas = new Map<string, CredentialBindingSchema>()
  failReplaceForBindingId: string | undefined
  afterReplace: ((bindingId: string) => void | Promise<void>) | undefined

  async replaceBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
    values: CredentialBindingValues,
  ): Promise<void> {
    if (bindingId === this.failReplaceForBindingId) throw new Error('credential replacement failed')
    if (schema.fields.some((field) => field.required && values[field.key] === undefined))
      throw new Error('incomplete credential envelope')
    this.schemas.set(bindingId, schema)
    this.bindings.set(
      bindingId,
      Object.fromEntries(
        Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      ),
    )
    await this.afterReplace?.(bindingId)
  }

  async getBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
  ): Promise<Readonly<Record<string, string>> | undefined> {
    if (this.schemas.get(bindingId)?.id !== schema.id) throw new Error('schema mismatch')
    return this.bindings.get(bindingId)
  }

  async bindingStatus(bindingId: string, schema: CredentialBindingSchema): Promise<CredentialBindingStatus> {
    if (this.schemas.get(bindingId)?.id !== schema.id) throw new Error('schema mismatch')
    const values = this.bindings.get(bindingId)
    const fields = schema.fields.map((field) => ({
      fieldKey: field.key,
      configured: values?.[field.key] !== undefined,
    }))
    const complete = schema.fields.every((field) => !field.required || values?.[field.key] !== undefined)
    return { schemaId: schema.id, fields, complete, usable: complete }
  }

  async deleteBinding(bindingId: string): Promise<void> {
    this.schemas.delete(bindingId)
    this.bindings.delete(bindingId)
  }
}

const createInstallationRegistry = (includeBailian = false, includeKling = false) => {
  const input = createBuiltInProviderCapabilityRegistryInput()
  const providerDefinitionIds = new Set(['openai-compatible', 'volcengine', 'minimax'])
  if (includeBailian) providerDefinitionIds.add('bailian')
  if (includeKling) providerDefinitionIds.add('kling')
  const providerDefinitions = input.providerDefinitions.filter((definition) => providerDefinitionIds.has(definition.id))
  const adapterIds = new Set(
    providerDefinitions.flatMap((definition) => definition.connectionSlots.flatMap((slot) => slot.allowedAdapterIds)),
  )
  const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(
    (input.runtimeAdapterRegistrations ?? []).filter((registration) => adapterIds.has(registration.adapterId)),
  )
  runtimeAdapterRegistry.activateAllForTest()
  return createProviderCapabilityRegistry({
    ...input,
    providerDefinitions,
    adapterDefinitions: input.adapterDefinitions.filter((adapter) => adapterIds.has(adapter.adapterId)).map(adapter => ({ ...adapter,
      supportedProviderDefinitionIds: adapter.supportedProviderDefinitionIds.filter(id => providerDefinitionIds.has(id)),
      modelPolicy: adapter.modelPolicy.mode === 'compatible_custom_model' ? adapter.modelPolicy : { ...adapter.modelPolicy, presetIds: adapter.modelPolicy.presetIds.filter(id => input.modelPresets.some(preset => preset.id === id && providerDefinitionIds.has(preset.providerDefinitionId))) },
    })),
    modelPresets: input.modelPresets.filter(
      (preset) => providerDefinitionIds.has(preset.providerDefinitionId) && adapterIds.has(preset.adapterId),
    ),
    runtimeAdapterRegistrations: runtimeAdapterRegistry.list(),
    runtimeAdapterRegistry,
  })
}

const createFacade = (includeBailian = false, includeKling = false) => {
  const catalogStore = new MemoryCatalogStore()
  const credentialStore = new MemoryCredentialStore()
  const discoveryState = { value: createDefaultProviderModelDiscoveryV1() }
  const ids = [
    'internal-profile-volcengine',
    'internal-connection-video',
    'internal-binding-video',
    'internal-connection-audio',
    'internal-binding-audio',
    'internal-profile-hoodmagic',
    'internal-connection-hoodmagic',
    'internal-binding-hoodmagic',
  ]
  let unplannedId = 0
  const mediaConfigurationV5Service = new MediaConfigurationV5Service({
    catalogStore,
    credentialStore,
    registry: createInstallationRegistry(includeBailian, includeKling),
    createId: () => ids.shift() ?? `unplanned-internal-id-${++unplannedId}`,
  })
  return {
    catalogStore,
    credentialStore,
    mediaConfigurationV5Service,
    discoveryState,
    facade: new ProviderInstallationService({
      mediaConfigurationV5Service,
      providerModelDiscoveryService: {
        listDiscoveryState: async () => structuredClone(discoveryState.value),
        syncProviderModels: async () => {
          throw new Error('not used')
        },
      },
    }),
  }
}

describe('ProviderInstallationService', () => {
  it.each([
    'model_support_evidence_missing',
    'model_support_evidence_conflict',
  ])('classifies retained %s models as unsupported instead of incomplete credentials', async reasonCode => {
    const { catalogStore, facade } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl, apiKey: privateCredential,
    })
    const added = await facade.addManagedModel({
      registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'gpt-5.5',
    })
    catalogStore.catalog = {
      ...catalogStore.catalog,
      mediaModelConfigs: catalogStore.catalog.mediaModelConfigs.map(model => model.id !== added.id ? model : ({
        ...model,
        ...(reasonCode === 'model_support_evidence_missing'
          ? { upstreamModel: 'unreviewed-retained-text-model' }
          : { capabilityValues: { ...model.capabilityValues, textToText: false } }),
      })),
    }
    const listed = (await facade.listManagedModels()).find(model => model.id === added.id)
    expect(listed).toMatchObject({
      availability: 'not_supported', supportState: 'unsupported',
      runtimeReadiness: 'unavailable', reasonCode, enabled: true, isDefault: false,
    })
    await expect(facade.setDefaultManagedModel({
      registryFingerprint, mediaKind: 'text', modelConfigId: added.id,
    })).rejects.toThrow()
    expect(catalogStore.catalog.defaults.defaultTextModelId).toBeUndefined()
  })

  it('selects the first ready model, keeps a manual choice and falls back after disabling it', async () => {
    const { facade, catalogStore, mediaConfigurationV5Service } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind:'custom',
      url:privateBaseUrl, apiKey:privateCredential,
    })
    const add = (upstreamModel:string) => facade.addManagedModel({
      registryFingerprint, providerInstallationId:installation.id, upstreamModel, templateId:'openai-compatible-text-v1',
    })
    const check = async (id:string) => {
      expect((await facade.listManagedModels()).filter(m=>m.isDefault).map(m=>m.id)).toEqual([id])
      expect((await mediaConfigurationV5Service.listRendererGenerationRuntimeCatalog()).defaults.text).toBe(id)
    }
    const first = await add('Org/Z-Text')
    const second = await add('Org/B-Text')
    await check(first.id)
    expect(catalogStore.catalog.defaults).toEqual({})
    await facade.setDefaultManagedModel({registryFingerprint,mediaKind:'text',modelConfigId:second.id})
    await add('Org/A-Text')
    await check(second.id)
    await facade.setManagedModelEnabled({registryFingerprint,modelConfigId:second.id,enabled:false})
    await check(first.id)
  })

  it('roundtrips connection defaults through URL/key, advanced-only save, rename, rotation and restart', async () => {
    const { facade, catalogStore, credentialStore, mediaConfigurationV5Service } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
      url: privateBaseUrl, apiKey: privateCredential,
      endpointValues: { textProtocol: 'responses', chatTokenParameter: 'max_tokens', textOutputTokenLimit: '12000' },
    })
    const model = await facade.addManagedModel({
      registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'Org/New-Protocol.Text',
      templateId: 'openai-compatible-text-v1',
    })
    const initial = resolveTextExecutionBinding(await mediaConfigurationV5Service.resolveRuntimeBinding(model.id, 'text'))
    expect(initial.executionScope).toMatchObject({ protocol: 'responses', tokenParameter: 'max_output_tokens' })
    expect(initial.capabilities.connectionMaxOutputTokens).toBe(12000)
    expect((await facade.getProviderInstallationEditorData({ providerInstallationId: installation.id })).editableValues)
      .toEqual({ baseUrl: privateBaseUrl, textProtocol: 'responses', chatTokenParameter: 'max_tokens', textOutputTokenLimit: '12000' })
    await facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id, displayName: 'Renamed',
    })
    expect(resolveTextExecutionBinding(await mediaConfigurationV5Service.resolveRuntimeBinding(model.id, 'text')).snapshot).toEqual(initial.snapshot)
    await facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id,
      endpointValues: { textProtocol: 'chat-completions', textOutputTokenLimit: '2048' },
    })
    const changed = resolveTextExecutionBinding(await mediaConfigurationV5Service.resolveRuntimeBinding(model.id, 'text'))
    expect(changed.executionScope).toMatchObject({ protocol: 'chat-completions', tokenParameter: 'max_tokens' })
    expect(changed.executionScope.accountRevision).toBe(initial.executionScope.accountRevision)
    expect(changed.capabilities.connectionMaxOutputTokens).toBe(2048)
    expect((await mediaConfigurationV5Service.listRuntimeCatalog()).mediaModelConfigs.find(item => item.id === model.id)?.textInputPolicy?.parameters?.maxOutputTokens).toBe(2048)
    await expect(facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id, endpointValues: { textProtocol: 'auto' },
    })).rejects.toThrow()
    expect(resolveTextExecutionBinding(await mediaConfigurationV5Service.resolveRuntimeBinding(model.id, 'text')).snapshot).toEqual(changed.snapshot)
    await facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id, apiKey: rotatedPrivateCredential,
    })
    const restarted = new MediaConfigurationV5Service({ catalogStore, credentialStore, registry: createInstallationRegistry() })
    const rotated = resolveTextExecutionBinding(await restarted.resolveRuntimeBinding(model.id, 'text'))
    expect(rotated.executionScope.protocol).toBe('chat-completions')
    expect(rotated.executionScope.tokenParameter).toBe('max_tokens')
    expect(rotated.executionScope.accountRevision).not.toBe(changed.executionScope.accountRevision)
    expect(rotated.executionScope.evidenceScope).not.toBe(changed.executionScope.evidenceScope)
    expect(rotated.capabilities.connectionMaxOutputTokens).toBe(2048)
    expect(await restarted.getProviderEditorValues(rotated.snapshot.providerProfileId)).toMatchObject({ textOutputTokenLimit: '2048' })
    expect(JSON.stringify(rotated.snapshot)).not.toContain(rotatedPrivateCredential)
    for (const textOutputTokenLimit of ['0', '-1', '2.5', 'unbounded']) await expect(facade.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { textOutputTokenLimit } })).rejects.toThrow()
    await facade.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { textOutputTokenLimit: '' } })
    expect((await mediaConfigurationV5Service.resolveRuntimeBinding(model.id, 'text')).endpointConfig).not.toHaveProperty('textOutputTokenLimit')
    const stored = catalogStore.catalog.mediaModelConfigs.find((item) => item.id === model.id)!
    const explicit = await restarted.createMediaModel({
      providerProfileId: rotated.snapshot.providerProfileId,
      providerConnectionId: rotated.snapshot.providerConnectionId,
      adapterId: stored.adapterId,
      upstreamModel: 'Org/Explicit-Responses.Text',
      templateId: 'openai-compatible-text-v1',
      capabilityValues: { protocol: 'responses' },
    })
    expect(resolveTextExecutionBinding(await restarted.resolveRuntimeBinding(explicit.id, 'text')).executionScope)
      .toMatchObject({ protocol: 'responses', tokenParameter: 'max_output_tokens' })
    await expect(restarted.createMediaModel({
      providerProfileId: rotated.snapshot.providerProfileId,
      providerConnectionId: rotated.snapshot.providerConnectionId,
      adapterId: stored.adapterId, upstreamModel: 'Org/Forged.Text',
      templateId: 'openai-compatible-text-v1', capabilityValues: { protocol: 'responses', supportsImageInput: true },
    })).rejects.toThrow()
  })
  it('preserves an explicit new text model through default, disable, restore, credential rotation and a fresh service', async () => {
    const { facade, catalogStore, credentialStore, discoveryState } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'custom',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    await expect(facade.addManagedModel({
      registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'Org/New-Text.2026',
    })).rejects.toThrow('provider_installation_model_not_supported')
    const model = await facade.addManagedModel({
      registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel: 'Org/New-Text.2026',
      displayName: 'My retained text',
      templateId: 'openai-compatible-text-v1',
    })
    expect(model).toMatchObject({
      upstreamModel: 'Org/New-Text.2026', textCompatibility: 'unverified', enabled: true,
      mediaKind: 'text', supportState: 'supported', runtimeReadiness: 'ready',
    })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id })
    expect(catalogStore.catalog.defaults.defaultTextModelId).toBe(model.id)
    await facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: model.id, enabled: false })
    expect(catalogStore.catalog.defaults.defaultTextModelId).toBeUndefined()
    await expect(facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id }))
      .rejects.toThrow()
    await facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: model.id, enabled: true })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id })
    await facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id,
      url: 'https://rotated.provider.example.test/v1', apiKey: rotatedPrivateCredential,
    })
    const beforeRestart = structuredClone(catalogStore.catalog)
    const restarted = new ProviderInstallationService({
      mediaConfigurationV5Service: new MediaConfigurationV5Service({
        catalogStore, credentialStore, registry: createInstallationRegistry(),
      }),
      providerModelDiscoveryService: {
        listDiscoveryState: async () => structuredClone(discoveryState.value),
        syncProviderModels: async () => { throw new Error('Generation and sync are not part of restart') },
      },
    })
    expect((await restarted.listManagedModels()).find(item => item.id === model.id)).toMatchObject({
      upstreamModel: 'Org/New-Text.2026', displayName: 'My retained text', enabled: true, isDefault: true,
      textCompatibility: 'unverified', runtimeReadiness: 'ready',
    })
    expect(catalogStore.catalog).toEqual(beforeRestart)
    expect(catalogStore.catalog.mediaModelConfigs[0]).toMatchObject({
      templateId: 'openai-compatible-text-v1', templateVersion: 1,
      capabilityValues: { textToText: true, supportsImageInput: false, supportsTemperature: false },
    })
  })

  it('returns only safe editor URLs and retains credentials through rename, replacement and explicit clear', async () => {
    const { facade, catalogStore, credentialStore } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'custom',
      displayName: 'A',
      url: privateBaseUrl,
      credentialUpdates: { apiKey: { action: 'replace', value: privateCredential } },
    })
    const editor = await facade.getProviderInstallationEditorData({ providerInstallationId: provider.id })
    expect(editor.editableValues).toEqual({ baseUrl: privateBaseUrl })
    expect(JSON.stringify(editor)).not.toContain(privateCredential)
    const bindingIds = catalogStore.catalog.providerConnections.map((item) => item.credentialBindingId)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      displayName: 'A renamed',
      credentialUpdates: { apiKey: { action: 'unchanged' } },
    })
    expect(catalogStore.catalog.providerConnections.map((item) => item.credentialBindingId)).toEqual(bindingIds)
    expect(bindingIds.every((id) => credentialStore.bindings.get(id)?.apiKey === privateCredential)).toBe(true)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      credentialUpdates: { apiKey: { action: 'replace', value: rotatedPrivateCredential } },
    })
    expect(
      catalogStore.catalog.providerConnections.every(
        (item) => credentialStore.bindings.get(item.credentialBindingId)?.apiKey === rotatedPrivateCredential,
      ),
    ).toBe(true)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      credentialUpdates: { apiKey: { action: 'clear' } },
    })
    const cleared = await facade.getProviderInstallationEditorData({ providerInstallationId: provider.id })
    expect(cleared.fieldStatuses.find((item) => item.key === 'apiKey')?.configured).toBe(false)
    expect(cleared.editableValues).toEqual({ baseUrl: privateBaseUrl })
  })

  it('never turns masked or empty input into a replacement credential', async () => {
    const { facade } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    for (const value of ['', '   ', '••••••••', '********']) {
      await expect(
        facade.upsertProviderInstallation({
          registryFingerprint,
          providerDefinitionId: 'openai-compatible',
          url: privateBaseUrl,
          credentialUpdates: { apiKey: { action: 'replace', value } },
        }),
      ).rejects.toThrow('provider_installation_invalid')
    }
  })

  it('does not project a partial redaction of a credential-bearing legacy URL', async () => {
    const { facade, catalogStore } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    catalogStore.catalog = {
      ...catalogStore.catalog,
      providerConnections: catalogStore.catalog.providerConnections.map((item) => ({
        ...item,
        endpointConfig: { baseUrl: 'https://user:secret@example.test/v1?key=private' },
      })),
    }
    await expect(facade.getProviderInstallationEditorData({ providerInstallationId: provider.id })).rejects.toThrow(
      'endpoint_schema_invalid',
    )
  })

  it('adds an exact reviewed OpenAI ID as an enabled manual model on the text connection', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    const model = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel: 'gpt-5.5',
    })

    expect(model).toMatchObject({
      providerInstallationId: installation.id,
      mediaKind: 'text',
      upstreamModel: 'gpt-5.5',
      enabled: true,
      catalogSource: 'manual',
      supportState: 'supported',
      isDefault: true,
    })
    const stored = catalogStore.catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id)
    const connection = catalogStore.catalog.providerConnections.find(
      (candidate) => candidate.id === stored?.providerConnectionId,
    )
    expect(stored).toMatchObject({
      adapterId: 'openai.chat-completions',
      upstreamModel: 'gpt-5.5',
      enabled: true,
    })
    expect(connection?.slotId).toBe('text-generation')
    expect(catalogStore.catalog.defaults.defaultTextModelId).toBeUndefined()
  })

  it('keeps a manual H3 model unavailable on a nonofficial endpoint while retaining other media', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const minimax = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const volcVideo = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: 'https://ark.cn-beijing.volces.com',
      apiKey: 'video-api-key',
    })
    const volcAudio = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: 'https://openspeech.bytedance.com',
      apiKey: 'audio-api-key',
    })

    await expect(
      facade.addManagedModel({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: minimax.id,
        upstreamModel: 'MiniMax-H3',
      }),
    ).rejects.toThrow('provider_installation_model_runtime_unavailable')
    const image = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: minimax.id,
      upstreamModel: 'image-01',
    })
    const video = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: volcVideo.id,
      upstreamModel: 'doubao-seedance-2-0-260128',
    })
    const audio = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: volcAudio.id,
      upstreamModel: 'seed-audio-1.0',
    })

    expect([image, video, audio].map((model) => [model.mediaKind, model.enabled, model.catalogSource])).toEqual([
      ['image', true, 'manual'],
      ['video', true, 'manual'],
      ['audio', true, 'manual'],
    ])
    const slotsByModelId = new Map(
      catalogStore.catalog.mediaModelConfigs.map((model) => [
        model.id,
        catalogStore.catalog.providerConnections.find((connection) => connection.id === model.providerConnectionId)
          ?.slotId,
      ]),
    )
    expect(slotsByModelId.get(image.id)).toBe('image-generation')
    expect(slotsByModelId.get(video.id)).toBe('video-generation')
    expect(slotsByModelId.get(audio.id)).toBe('audio-generation')
  })

  it('rejects unknown and prefix-only manual models without creating an arbitrary template', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    for (const upstreamModel of ['gpt-5.5-preview', 'gpt-image-2-custom', 'unknown-model']) {
      await expect(
        facade.addManagedModel({
          registryFingerprint: definitions.registryFingerprint,
          providerInstallationId: installation.id,
          upstreamModel,
        }),
      ).rejects.toMatchObject({ code: 'provider_installation_model_not_supported' })
    }
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([])
  })

  it('rejects duplicate and tombstoned manual identities without reviving a model or changing its ID', async () => {
    const { catalogStore, discoveryState, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const created = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel: 'gpt-5.5',
    })
    await expect(
      facade.addManagedModel({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: installation.id,
        upstreamModel: 'gpt-5.5',
      }),
    ).rejects.toMatchObject({ code: 'provider_installation_model_duplicate' })
    expect(catalogStore.catalog.mediaModelConfigs.map((model) => model.id)).toEqual([created.id])

    const stored = catalogStore.catalog.mediaModelConfigs[0]
    if (!stored) throw new Error('Manual model was not retained.')
    discoveryState.value = addProviderModelDiscoveryRemoval(
      discoveryState.value,
      {
        providerInstallationId: installation.id,
        providerConnectionId: stored.providerConnectionId,
        adapterId: stored.adapterId,
        contractVersion: stored.contractVersion,
        upstreamModel: stored.upstreamModel,
      },
      '2026-09-08T00:00:00.000Z',
    )
    catalogStore.catalog = { ...catalogStore.catalog, mediaModelConfigs: [] }
    await expect(
      facade.addManagedModel({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: installation.id,
        upstreamModel: 'gpt-5.5',
      }),
    ).rejects.toMatchObject({ code: 'provider_installation_model_removed' })
    expect(catalogStore.catalog.mediaModelConfigs).toEqual([])
  })

  it('keeps existing MiniMax text/image and legacy Volcengine media readable while preserving identities during URL/key rotation', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    catalogStore.catalog = {
      version: 5,
      providerProfiles: [
        { id: 'legacy-volcengine', providerDefinitionId: 'volcengine', name: 'Volcengine', enabled: true },
        { id: 'legacy-minimax', providerDefinitionId: 'minimax', name: 'MiniMax', enabled: true },
      ],
      providerConnections: [
        {
          id: 'legacy-video-connection',
          providerProfileId: 'legacy-volcengine',
          slotId: 'video-generation',
          endpointSchemaId: 'endpoint.volcengine-ark.v1',
          endpointConfig: { region: 'cn-beijing' },
          credentialSchemaId: 'credential.volcengine-ark.v1',
          credentialBindingId: 'legacy-video-binding',
          enabled: true,
        },
        {
          id: 'legacy-audio-connection',
          providerProfileId: 'legacy-volcengine',
          slotId: 'audio-generation',
          endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
          endpointConfig: {},
          credentialSchemaId: 'credential.volcengine-seed-audio.v1',
          credentialBindingId: 'legacy-audio-binding',
          enabled: true,
        },
        {
          id: 'legacy-minimax-connection',
          providerProfileId: 'legacy-minimax',
          slotId: 'text-generation',
          endpointSchemaId: 'endpoint.minimax-h3.v1',
          endpointConfig: { baseUrl: 'https://legacy.minimax.example.test/v1' },
          credentialSchemaId: 'credential.minimax-bearer.v1',
          credentialBindingId: 'legacy-minimax-binding',
          enabled: true,
        },
        {
          id: 'legacy-minimax-image-connection',
          providerProfileId: 'legacy-minimax',
          slotId: 'image-generation',
          endpointSchemaId: 'endpoint.minimax-h3.v1',
          endpointConfig: { baseUrl: 'https://legacy.minimax.example.test/v1' },
          credentialSchemaId: 'credential.minimax-bearer.v1',
          credentialBindingId: 'legacy-minimax-image-binding',
          enabled: true,
        },
      ],
      mediaModelConfigs: [
        {
          id: 'legacy-volcengine-video-model',
          providerConnectionId: 'legacy-video-connection',
          mediaKind: 'video',
          label: 'Seedance 2.0',
          upstreamModel: 'doubao-seedance-2-0-260128',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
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
          enabled: true,
        },
        {
          id: 'legacy-volcengine-audio-model',
          providerConnectionId: 'legacy-audio-connection',
          mediaKind: 'audio',
          label: 'Seed Audio',
          upstreamModel: 'seed-audio-1.0',
          adapterId: 'volcengine.seed-audio',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
          capabilityValues: {
            operation: 'audio_generation',
            maxInputChars: 3000,
            maxOutputDurationSeconds: 120,
            maxImageReferences: 0,
            maxAudioReferences: 3,
            allowsMixedReferences: false,
          },
          enabled: false,
        },
        {
          id: 'legacy-minimax-text-model',
          providerConnectionId: 'legacy-minimax-connection',
          mediaKind: 'text',
          label: 'MiniMax M3',
          upstreamModel: 'MiniMax-M3',
          adapterId: 'minimax.chat-completions',
          contractVersion: 1,
          capabilitySchemaId: 'capability.minimax.chat-completions.v1',
          capabilityValues: {
            textToText: true,
            supportsImageInput: true,
            tokenParameter: 'max_completion_tokens',
            supportsTemperature: true,
          },
          enabled: true,
        },
      ],
      retiredModelBindings: [],
      defaults: {
        defaultVideoModelId: 'legacy-volcengine-video-model',
        defaultAudioModelId: 'legacy-volcengine-audio-model',
      },
    }
    for (const [bindingId, schemaId] of [
      ['legacy-video-binding', 'credential.volcengine-ark.v1'],
      ['legacy-audio-binding', 'credential.volcengine-seed-audio.v1'],
      ['legacy-minimax-binding', 'credential.minimax-bearer.v1'],
      ['legacy-minimax-image-binding', 'credential.minimax-bearer.v1'],
    ] as const) {
      credentialStore.schemas.set(bindingId, {
        id: schemaId,
        version: 1,
        fields: [
          {
            key: 'apiKey',
            storageClass: 'encrypted',
            required: true,
            minLength: 1,
            maxLength: 16_384,
          },
        ],
      })
      credentialStore.bindings.set(bindingId, { apiKey: privateCredential })
    }

    const before = structuredClone(catalogStore.catalog)
    const installations = await facade.listProviderInstallations()
    expect(installations.find((installation) => installation.providerDefinitionId === 'volcengine')).toMatchObject({
      providerDefinitionId: 'volcengine',
      configurationStatus: { state: 'ready' },
    })
    const minimax = installations.find((installation) => installation.providerDefinitionId === 'minimax')
    expect(minimax).toMatchObject({
      providerDefinitionId: 'minimax',
      configurationStatus: { state: 'ready' },
    })
    if (!minimax) throw new Error('Legacy MiniMax installation was not projected.')

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: (await facade.listProviderDefinitions()).registryFingerprint,
        providerInstallationId: minimax.id,
        displayName: 'Renamed MiniMax',
      }),
    ).resolves.toMatchObject({
      id: minimax.id,
      displayName: 'Renamed MiniMax',
    })

    expect(catalogStore.catalog.providerConnections).toEqual(before.providerConnections)
    expect(catalogStore.catalog.mediaModelConfigs).toEqual(before.mediaModelConfigs)
    expect(catalogStore.catalog.defaults).toEqual({})

    const rotatedMiniMaxUrl = 'https://rotated.minimax.example.test/v1'
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: (await facade.listProviderDefinitions()).registryFingerprint,
        providerInstallationId: minimax.id,
        url: rotatedMiniMaxUrl,
        apiKey: rotatedPrivateCredential,
      }),
    ).resolves.toMatchObject({
      id: minimax.id,
      displayName: 'Renamed MiniMax',
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerConnections).toContainEqual(
      expect.objectContaining({
        id: 'legacy-minimax-connection',
        endpointConfig: { baseUrl: rotatedMiniMaxUrl },
      }),
    )
    expect(catalogStore.catalog.mediaModelConfigs).toContainEqual(
      expect.objectContaining({
        id: 'legacy-minimax-text-model',
        providerConnectionId: 'legacy-minimax-connection',
      }),
    )
    expect(catalogStore.catalog.defaults).toEqual({})
    expect(catalogStore.catalog.providerProfiles).toEqual([
      expect.objectContaining({ id: 'legacy-volcengine', name: 'Volcengine' }),
      expect.objectContaining({ id: 'legacy-minimax', name: 'Renamed MiniMax' }),
    ])
  })

  it('omits HoodMagic-SD2 and rejects attempts to create it without saving credentials', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()

    expect(definitions.definitions.map((definition) => definition.id)).not.toContain('hoodmagic')
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerDefinitionId: 'hoodmagic',
        url: privateBaseUrl,
        apiKey: privateCredential,
      }),
    ).rejects.toMatchObject({ code: 'provider_installation_definition_not_found' })
    expect(catalogStore.catalog.providerProfiles).toEqual([])
    expect(catalogStore.catalog.providerConnections).toEqual([])
    expect(credentialStore.bindings.size).toBe(0)
  })

  it('maps one OpenAI URL and API key to its verified language and image contracts with a generated name', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    expect(installation).toMatchObject({
      displayName: 'OpenAI 1',
      providerDefinitionId: 'openai-compatible',
      mediaKinds: ['text', 'image'],
    })
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        credentialSchemaId: 'credential.openai-bearer.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        credentialSchemaId: 'credential.openai-bearer.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
    ])
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: privateCredential },
      { apiKey: privateCredential },
    ])
    expect(JSON.stringify({ installation, definitions })).not.toContain(privateBaseUrl)
    expect(JSON.stringify({ installation, definitions })).not.toContain(privateCredential)
  })

  it('keeps a legacy explicit scope only when it matches the Main-selected URL contract', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionScope: 'openai.language-image',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    expect(installation).toMatchObject({
      providerDefinitionId: 'openai-compatible',
      mediaKinds: ['text', 'image'],
    })
    expect(catalogStore.catalog.providerConnections.map((connection) => connection.slotId)).toEqual([
      'text-generation',
      'image-generation',
    ])
  })

  it('routes a Volcengine Ark-compatible relay to its reviewed language, image, and video contract only', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    expect(definitions.definitions.find((definition) => definition.id === 'volcengine')).toMatchObject({
      connectionScopes: [
        {
          id: 'volcengine.ark-language-image-video',
          mediaKinds: ['text', 'image', 'video'],
        },
        {
          id: 'volcengine.seed-audio',
          mediaKinds: ['audio'],
        },
        {
          id: 'volcengine.seed-tts',
          mediaKinds: ['audio'],
        },
      ],
    })

    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    expect(installation).toMatchObject({
      providerDefinitionId: 'volcengine',
      mediaKinds: ['text', 'image', 'video'],
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({ slotId: 'text-generation', endpointConfig: { baseUrl: privateBaseUrl } }),
      expect.objectContaining({ slotId: 'image-generation', endpointConfig: { baseUrl: privateBaseUrl } }),
      expect.objectContaining({ slotId: 'video-generation', endpointConfig: { baseUrl: privateBaseUrl } }),
    ])
    expect(
      catalogStore.catalog.providerConnections.some((connection) => connection.slotId === 'audio-generation'),
    ).toBe(false)
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
    ])
  })

  it('accepts the supported full Volcengine base URL setup while rejecting retired region input', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()

    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      displayName: 'B15-compatible Volcengine',
      endpointValues: { baseUrl: privateBaseUrl },
      writeOnlySecretValues: { apiKey: privateCredential },
    })

    expect(installation).toMatchObject({
      providerDefinitionId: 'volcengine',
      displayName: 'B15-compatible Volcengine',
      mediaKinds: ['text', 'image', 'video', 'audio'],
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({
        slotId: 'video-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({
        slotId: 'audio-generation',
        endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
    ])
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
    ])

    const catalogBeforeRejectedInput = structuredClone(catalogStore.catalog)
    const credentialsBeforeRejectedInput = [...credentialStore.bindings.entries()]
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerDefinitionId: 'volcengine',
        displayName: 'Retired region fixture',
        endpointValues: { region: 'cn-beijing' },
        writeOnlySecretValues: { apiKey: privateCredential },
      }),
    ).rejects.toMatchObject({ code: 'provider_installation_invalid' })
    expect(catalogStore.catalog).toEqual(catalogBeforeRejectedInput)
    expect([...credentialStore.bindings.entries()]).toEqual(credentialsBeforeRejectedInput)
  })

  it('binds an official Ark URL/key pair to language, image, and video while retaining Seed Audio separately', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const videoUrl = 'https://ark.cn-beijing.volces.com/v1'
    const videoKey = 'video-api-key'
    const audioUrl = 'https://openspeech.bytedance.com/'
    const audioKey = 'audio-api-key'

    const video = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: videoUrl,
      apiKey: videoKey,
    })
    const audio = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: audioUrl,
      apiKey: audioKey,
    })

    expect(video).toMatchObject({
      displayName: 'Volcengine 1',
      mediaKinds: ['text', 'image', 'video'],
      configurationStatus: { state: 'ready' },
    })
    expect(audio).toMatchObject({
      displayName: 'Volcengine Seed Audio 1',
      mediaKinds: ['audio'],
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: videoUrl },
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: videoUrl },
      }),
      expect.objectContaining({
        slotId: 'video-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
        endpointConfig: { baseUrl: videoUrl },
      }),
      expect.objectContaining({
        slotId: 'audio-generation',
        endpointSchemaId: 'endpoint.volcengine-seed-audio-url.v1',
        endpointConfig: { baseUrl: 'https://openspeech.bytedance.com' },
      }),
    ])
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: videoKey },
      { apiKey: videoKey },
      { apiKey: videoKey },
      { apiKey: audioKey },
    ])
  })

  it('rejects a Volcengine cross-scope update without publishing either URL or credential change', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const video = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: 'https://ark.cn-beijing.volces.com',
      apiKey: privateCredential,
    })
    const beforeCatalog = structuredClone(catalogStore.catalog)
    const beforeBindings = [...credentialStore.bindings.entries()]

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: video.id,
        connectionScope: 'volcengine.seed-audio',
        url: 'https://openspeech.bytedance.com',
        apiKey: rotatedPrivateCredential,
      }),
    ).rejects.toMatchObject({ code: 'provider_installation_url_key_unsupported' })

    expect(catalogStore.catalog).toEqual(beforeCatalog)
    expect([...credentialStore.bindings.entries()]).toEqual(beforeBindings)
  })

  it('retains the reviewed Volcengine Ark scope when its URL/key pair is rotated to a compatible relay', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'volcengine',
      url: 'https://ark.cn-beijing.volces.com',
      apiKey: privateCredential,
    })
    const beforeConnectionIds = catalogStore.catalog.providerConnections.map((connection) => connection.id)

    await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      url: 'https://replacement.provider.example.test/ark',
      apiKey: rotatedPrivateCredential,
    })
    expect(catalogStore.catalog.providerConnections.map((connection) => connection.id)).toEqual(beforeConnectionIds)
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        endpointConfig: { baseUrl: 'https://replacement.provider.example.test/ark' },
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        endpointConfig: { baseUrl: 'https://replacement.provider.example.test/ark' },
      }),
      expect.objectContaining({
        slotId: 'video-generation',
        endpointConfig: { baseUrl: 'https://replacement.provider.example.test/ark' },
      }),
    ])
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: rotatedPrivateCredential },
      { apiKey: rotatedPrivateCredential },
      { apiKey: rotatedPrivateCredential },
    ])
  })

  it('separates the legacy MiniMax multimedia setup into independent service instances', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })

    expect(installation).toMatchObject({
      displayName: 'MiniMax 1',
      providerDefinitionId: 'minimax',
      mediaKinds: ['text', 'image'],
      serviceScope: 'minimax.language-image-legacy',
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerConnections).toEqual([
      expect.objectContaining({
        slotId: 'text-generation',
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        credentialSchemaId: 'credential.minimax-bearer.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        credentialSchemaId: 'credential.minimax-bearer.v1',
        endpointConfig: { baseUrl: privateBaseUrl },
      }),
      expect.objectContaining({ slotId: 'video-generation' }),
      expect.objectContaining({ slotId: 'audio-generation' }),
    ])
    expect((await facade.listProviderInstallations()).map(item => item.serviceScope)).toEqual([
      'minimax.language-image-legacy', 'minimax.video', 'minimax.speech',
    ])
    expect([...credentialStore.bindings.values()]).toEqual([
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
      { apiKey: privateCredential },
    ])
  })

  it('keeps slot, connection, model, enabled, and default identities stable when a URL/key installation is rotated', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const model = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel: 'gpt-5.5',
    })
    await facade.setManagedModelEnabled({
      registryFingerprint: definitions.registryFingerprint,
      modelConfigId: model.id,
      enabled: true,
    })
    await facade.setDefaultManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      mediaKind: 'text',
      modelConfigId: model.id,
    })
    const beforeConnections = structuredClone(catalogStore.catalog.providerConnections)
    const beforeModel = structuredClone(
      catalogStore.catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id),
    )

    await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      url: 'https://rotated.provider.example.test/v1',
      apiKey: rotatedPrivateCredential,
    })

    expect(catalogStore.catalog.providerConnections.map((connection) => [connection.id, connection.slotId])).toEqual(
      beforeConnections.map((connection) => [connection.id, connection.slotId]),
    )
    expect(catalogStore.catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id)).toEqual(beforeModel)
    expect(catalogStore.catalog.defaults).toEqual({ defaultTextModelId: model.id })
  })

  it('retains saved URL/key state, defaults, and tombstones when the later model sync fails', async () => {
    const { catalogStore, credentialStore, discoveryState, mediaConfigurationV5Service } = createFacade()
    const definitions = await mediaConfigurationV5Service.listProviderCapabilityManifest()
    const failure = {
      providerInstallationId: 'provider-profile-internal-profile-volcengine',
      state: 'failed' as const,
      discoveredCount: 0,
      supportedCount: 0,
      unsupportedCount: 0,
      addedCount: 0,
      updatedCount: 0,
      withdrawnCount: 0,
      completedAt: '2026-09-08T00:00:00.000Z',
      reasonCodes: ['provider_model_discovery_failed'],
    }
    const facade = new ProviderInstallationService({
      mediaConfigurationV5Service,
      providerModelDiscoveryService: {
        listDiscoveryState: async () => structuredClone(discoveryState.value),
        syncProviderModels: async (providerInstallationId) => ({ ...failure, providerInstallationId }),
      },
    })
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const model = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel: 'gpt-5.5',
    })
    await facade.setManagedModelEnabled({
      registryFingerprint: definitions.registryFingerprint,
      modelConfigId: model.id,
      enabled: true,
    })
    await facade.setDefaultManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      mediaKind: 'text',
      modelConfigId: model.id,
    })
    const stored = catalogStore.catalog.mediaModelConfigs.find((candidate) => candidate.id === model.id)
    if (!stored) throw new Error('Expected stored model before sync failure.')
    discoveryState.value = addProviderModelDiscoveryRemoval(
      discoveryState.value,
      {
        providerInstallationId: installation.id,
        providerConnectionId: stored.providerConnectionId,
        adapterId: stored.adapterId,
        contractVersion: stored.contractVersion,
        upstreamModel: stored.upstreamModel,
      },
      '2026-09-08T00:00:00.000Z',
    )

    await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      url: 'https://saved.provider.example.test/v1',
      apiKey: rotatedPrivateCredential,
    })
    await expect(facade.syncProviderModels({ providerInstallationId: installation.id })).resolves.toEqual({
      ...failure,
      providerInstallationId: installation.id,
    })

    expect(catalogStore.catalog.providerConnections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ endpointConfig: { baseUrl: 'https://saved.provider.example.test/v1' } }),
      ]),
    )
    expect([...credentialStore.bindings.values()]).toContainEqual({ apiKey: rotatedPrivateCredential })
    expect(catalogStore.catalog.mediaModelConfigs).toContainEqual(
      expect.objectContaining({ id: model.id, enabled: true }),
    )
    expect(catalogStore.catalog.defaults).toEqual({ defaultTextModelId: model.id })
    expect(
      isProviderModelDiscoveryRemoved(discoveryState.value, {
        providerInstallationId: installation.id,
        providerConnectionId: stored.providerConnectionId,
        adapterId: stored.adapterId,
        contractVersion: stored.contractVersion,
        upstreamModel: stored.upstreamModel,
      }),
    ).toBe(true)
  })

  it('compensates a failed fresh automatically-routed Volcengine installation by removing its profile, connection, and credential binding', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    credentialStore.failReplaceForBindingId = 'internal-binding-video'

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerDefinitionId: 'volcengine',
        url: 'https://ark.cn-beijing.volces.com',
        apiKey: privateCredential,
      }),
    ).rejects.toThrow('credential_operation_failed')

    expect(catalogStore.catalog.providerProfiles).toEqual([])
    expect(catalogStore.catalog.providerConnections).toEqual([])
    expect(credentialStore.bindings.size).toBe(0)
    expect(credentialStore.schemas.size).toBe(0)
  })

  it('does not publish a URL/key update when preparing a replacement credential fails', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const beforeCatalog = structuredClone(catalogStore.catalog)
    const beforeBindings = [...credentialStore.bindings.entries()]
    credentialStore.afterReplace = () => {
      throw new Error('credential replacement failed')
    }

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: installation.id,
        url: 'https://different.provider.example.test/v1',
        apiKey: rotatedPrivateCredential,
      }),
    ).rejects.toThrow('credential_operation_failed')

    expect(catalogStore.catalog).toEqual(beforeCatalog)
    expect([...credentialStore.bindings.entries()]).toEqual(beforeBindings)
  })

  it('rejects a concurrent URL/key edit without overwriting the newer endpoint or retaining replacement credentials', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      url: privateBaseUrl,
      apiKey: privateCredential,
    })
    const beforeBindings = [...credentialStore.bindings.entries()]
    let interleaved = false
    credentialStore.afterReplace = () => {
      if (interleaved) return
      interleaved = true
      const connection = catalogStore.catalog.providerConnections.find(
        (candidate) => candidate.slotId === 'text-generation',
      )
      if (!connection) throw new Error('Expected text connection.')
      catalogStore.catalog = {
        ...catalogStore.catalog,
        providerConnections: catalogStore.catalog.providerConnections.map((candidate) =>
          candidate.id === connection.id
            ? { ...candidate, endpointConfig: { baseUrl: 'https://newer.provider.example.test/v1' } }
            : candidate,
        ),
      }
    }

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: installation.id,
        url: 'https://stale.provider.example.test/v1',
        apiKey: rotatedPrivateCredential,
      }),
    ).rejects.toMatchObject({ code: 'provider_configuration_conflict' })

    expect(interleaved).toBe(true)
    expect(catalogStore.catalog.providerConnections).toContainEqual(
      expect.objectContaining({
        slotId: 'text-generation',
        endpointConfig: { baseUrl: 'https://newer.provider.example.test/v1' },
      }),
    )
    expect([...credentialStore.bindings.entries()]).toEqual(beforeBindings)
  })

  it('updates an existing installation endpoint without changing model config identities', async () => {
    const { catalogStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      displayName: 'Custom MiniMax',
      endpointValues: { baseUrl: privateBaseUrl },
      writeOnlySecretValues: { apiKey: privateCredential },
    })
    const connectionId = catalogStore.catalog.providerConnections[0]?.id
    expect(connectionId).toBeTruthy()
    const modelConfigId = 'preserved-model-config-id'
    catalogStore.catalog = {
      ...catalogStore.catalog,
      mediaModelConfigs: [
        ...catalogStore.catalog.mediaModelConfigs,
        {
          id: modelConfigId,
          providerConnectionId: connectionId as string,
          mediaKind: 'text',
          label: 'Existing text model',
          upstreamModel: 'MiniMax-M3',
          adapterId: 'minimax.chat-completions',
          contractVersion: 1,
          capabilitySchemaId: 'capability.minimax.chat-completions.v1',
          capabilityValues: {
            textToText: true,
            supportsImageInput: true,
            tokenParameter: 'max_completion_tokens',
            supportsTemperature: true,
          },
          enabled: false,
        },
      ],
    }

    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: installation.id,
        providerDefinitionId: 'minimax',
        displayName: 'Custom MiniMax',
        endpointValues: { baseUrl: 'https://different.example.test/v1' },
      }),
    ).resolves.toMatchObject({
      id: installation.id,
    })
    expect(catalogStore.catalog.providerConnections).toHaveLength(4)
    expect(catalogStore.catalog.providerConnections[0]?.id).toBe(connectionId)
    expect(catalogStore.catalog.mediaModelConfigs.map((model) => model.id)).toContain(modelConfigId)
  })

  it('renames an existing installation without resending its definition, protocol, endpoint, or API key', async () => {
    const { catalogStore, credentialStore, facade } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      displayName: 'Original MiniMax',
      endpointValues: { baseUrl: privateBaseUrl },
      writeOnlySecretValues: { apiKey: privateCredential },
    })
    const connection = catalogStore.catalog.providerConnections[0]
    expect(connection).toBeTruthy()
    const originalBindings = [...credentialStore.bindings.entries()]

    const updated = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      displayName: 'Renamed MiniMax',
    })

    expect(updated).toMatchObject({
      id: installation.id,
      displayName: 'Renamed MiniMax',
      configurationStatus: { state: 'ready' },
    })
    expect(catalogStore.catalog.providerProfiles[0]?.name).toBe('Renamed MiniMax')
    expect(catalogStore.catalog.providerConnections[0]).toMatchObject({
      id: connection?.id,
      endpointConfig: { baseUrl: privateBaseUrl },
    })
    expect([...credentialStore.bindings.entries()]).toEqual(originalBindings)
  })

  it('projects the latest redacted model synchronization state on the installation card', async () => {
    const { facade, mediaConfigurationV5Service } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'minimax',
      displayName: 'Synced MiniMax',
      endpointValues: { baseUrl: privateBaseUrl },
      writeOnlySecretValues: { apiKey: privateCredential },
    })
    const facadeWithDiscovery = new ProviderInstallationService({
      mediaConfigurationV5Service,
      providerModelDiscoveryService: {
        listDiscoveryState: async () => ({
          version: 1,
          providers: [
            {
              providerInstallationId: installation.id,
              strategy: 'builtin',
              lastSyncState: 'partial',
              completedAt: '2026-09-05T00:00:00.000Z',
              reasonCodes: ['provider_model_discovery_failed'],
            },
          ],
          models: [],
        }),
        syncProviderModels: async () => {
          throw new Error('not used')
        },
      },
    })

    await expect(facadeWithDiscovery.listProviderInstallations()).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: installation.id,
        lastSync: {
          state: 'partial',
          completedAt: '2026-09-05T00:00:00.000Z',
          reasonCodes: ['provider_model_discovery_failed'],
        },
      }),
    ]))
  })
})

describe('reviewed audio service installations', () => {
  it('keeps video and text sound defaults independent across save, restart and disabling', async () => {
    const { catalogStore, credentialStore, facade } = createFacade(false, true)
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'kling',
      connectionKind: 'official', url: 'https://api-beijing.klingai.com', apiKey: privateCredential })
    const video = await facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'kling-video-to-audio' })
    const text = await facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'kling-text-to-audio' })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'video_to_sound', modelConfigId: video.id })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'text_to_sound', modelConfigId: text.id })
    expect(catalogStore.catalog.defaults).toMatchObject({ defaultVideoToSoundModelId: video.id, defaultTextToSoundModelId: text.id })
    expect(catalogStore.catalog.defaults.defaultSpeechModelId).toBeUndefined()
    expect(catalogStore.catalog.defaults.defaultMusicModelId).toBeUndefined()
    const restarted = new MediaConfigurationV5Service({ catalogStore, credentialStore, registry: createInstallationRegistry(false, true) })
    expect((await restarted.listRuntimeCatalog()).defaults).toMatchObject({ defaultVideoToSoundModelId: video.id, defaultTextToSoundModelId: text.id })
    await expect(facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'sound', modelConfigId: video.id })).rejects.toThrow()
    await facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: video.id, enabled: false })
    expect(catalogStore.catalog.defaults.defaultVideoToSoundModelId).toBeUndefined()
    expect(catalogStore.catalog.defaults.defaultTextToSoundModelId).toBe(text.id)
  })

  it.each([
    ['bailian', 'bailian.music', 'https://dashscope.aliyuncs.com/api/v1', 'fun-music-v1', 'bailian.fun-music', 'music-generation', 'music', 'defaultMusicModelId'],
    ['bailian', 'bailian.audio', 'https://dashscope.aliyuncs.com/api/v1', 'qwen-audio-3.1-tts-next', 'bailian.qwen-audio', 'audio-generation', 'speech', 'defaultSpeechModelId'],
    ['minimax', 'minimax.music', 'https://api.minimax.cn', 'music-3.0', 'minimax.music', 'music-generation', 'music', 'defaultMusicModelId'],
    ['minimax', 'minimax.music', 'https://api.minimax.cn', 'music-cover', 'minimax.music', 'music-generation', 'music', 'defaultMusicModelId'],
    ['volcengine', 'volcengine.seed-tts', 'https://openspeech.bytedance.com', 'seed-tts-2.0', 'volcengine.seed-tts', 'speech-generation', 'speech', 'defaultSpeechModelId'],
  ] as const)('%s %s offers an explicit model/default audio path', async (providerDefinitionId, connectionScope, url, upstreamModel, adapterId, slotId, intent, defaultKey) => {
    const { catalogStore, facade } = createFacade(providerDefinitionId === 'bailian')
    const definitions = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId,
      connectionScope,
      url,
      apiKey: privateCredential,
    })
    expect(installation.mediaKinds).toContain('audio')
    const model = await facade.addManagedModel({
      registryFingerprint: definitions.registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel,
    })
    expect(model).toMatchObject({ mediaKind: 'audio', upstreamModel, supportState: 'supported' })
    const stored = catalogStore.catalog.mediaModelConfigs.find((item) => item.id === model.id)
    expect(stored?.adapterId).toBe(adapterId)
    expect(catalogStore.catalog.providerConnections.find((item) => item.id === stored?.providerConnectionId)?.slotId).toBe(slotId)
    await facade.setDefaultManagedModel({
      registryFingerprint: definitions.registryFingerprint, mediaKind: 'audio', audioIntent: intent, modelConfigId: model.id,
    })
    expect(catalogStore.catalog.defaults.defaultAudioModelId).toBe(model.id)
    expect(catalogStore.catalog.defaults[defaultKey]).toBe(model.id)
    expect((await facade.listManagedModels()).find((candidate) => candidate.id === model.id))
      .toMatchObject({ audioIntent: intent, isDefault: true })
  })
})

describe('official setup and explicit connection kind', () => {
  it('projects three official templates without writing profiles and preserves independent custom instances', async () => {
    const { facade, catalogStore } = createFacade()
    const definitions = await facade.listProviderDefinitions()
    expect(definitions.setupTemplates?.map((item) => item.id).sort()).toEqual([
      'minimax',
      'openai-compatible',
      'volcengine',
    ])
    expect(definitions.setupTemplates?.find((item) => item.id === 'openai-compatible')?.officialUrlPreset).toBe(
      'https://api.openai.com/v1',
    )
    expect(
      definitions.protocolOptions?.every((item) =>
        item.mediaKinds.every((kind) => kind === 'text' || kind === 'image'),
      ),
    ).toBe(true)
    expect(catalogStore.catalog.providerProfiles).toHaveLength(0)
    const official = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'official',
      url: 'https://api.openai.com/v1',
      apiKey: privateCredential,
    })
    const custom = await facade.upsertProviderInstallation({
      registryFingerprint: definitions.registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'custom',
      url: privateBaseUrl,
      apiKey: rotatedPrivateCredential,
    })
    expect(official.connectionKind).toBe('official')
    expect(custom.connectionKind).toBe('custom')
    expect(official.id).not.toBe(custom.id)
    expect(catalogStore.catalog.providerProfiles.map((profile) => profile.connectionKind)).toEqual([
      'official',
      'custom',
    ])
    expect(catalogStore.catalog.mediaModelConfigs).toHaveLength(0)
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint: definitions.registryFingerprint,
        providerInstallationId: official.id,
        url: privateBaseUrl,
      }),
    ).rejects.toThrow('provider_installation_url_key_unsupported')
    expect((await facade.listProviderInstallations()).map((item) => item.connectionKind)).toEqual([
      'official',
      'custom',
    ])
  })
})

describe('explicit MiniMax service supplementation', () => {
  it('adds video idempotently with a Main-only saved key and preserves original configuration', async () => {
    const { facade, catalogStore, credentialStore } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'minimax',
      connectionKind: 'official',
      url: 'https://api.minimax.cn',
      apiKey: privateCredential,
    })
    catalogStore.catalog = {
      ...catalogStore.catalog,
      providerConnections: catalogStore.catalog.providerConnections.filter((item) =>
        ['text-generation', 'image-generation'].includes(item.slotId),
      ),
    }
    const original = copy(catalogStore.catalog)
    const result = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      addService: 'video',
    })
    expect(result.id).toBe(provider.id)
    expect(result.mediaKinds).toContain('video')
    expect(JSON.stringify(result)).not.toContain(privateCredential)
    expect(catalogStore.catalog.providerConnections.slice(0, 2)).toEqual(original.providerConnections)
    expect(catalogStore.catalog.providerProfiles).toEqual(original.providerProfiles)
    expect(catalogStore.catalog.defaults).toEqual(original.defaults)
    const video = catalogStore.catalog.providerConnections.find((item) => item.slotId === 'video-generation')
    if (!video) throw new Error('video service missing')
    expect(credentialStore.bindings.get(video.credentialBindingId)?.apiKey).toBe(privateCredential)
    const after = copy(catalogStore.catalog)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      addService: 'video',
    })
    expect(catalogStore.catalog).toEqual(after)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      url: 'https://api.minimax.cn/v1',
    })
    expect(catalogStore.catalog.providerConnections.map((item) => item.slotId)).toEqual(
      after.providerConnections.map((item) => item.slotId),
    )
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      addService: 'audio',
      apiKey: rotatedPrivateCredential,
    })
    const audio = catalogStore.catalog.providerConnections.find((item) => item.slotId === 'audio-generation')
    if (!audio) throw new Error('speech service missing')
    expect(credentialStore.bindings.get(audio.credentialBindingId)?.apiKey).toBe(rotatedPrivateCredential)
    expect(credentialStore.bindings.get(video.credentialBindingId)?.apiKey).toBe(privateCredential)
  })

  it('reclaims the new service key when publication fails and leaves the installation unchanged', async () => {
    const { facade, catalogStore, credentialStore } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'minimax',
      connectionKind: 'official',
      url: 'https://api.minimax.cn',
      apiKey: privateCredential,
    })
    catalogStore.catalog = {
      ...catalogStore.catalog,
      providerConnections: catalogStore.catalog.providerConnections.filter((item) =>
        ['text-generation', 'image-generation'].includes(item.slotId),
      ),
    }
    const before = copy(catalogStore.catalog)
    const bindingIds = [...credentialStore.bindings.keys()]
    catalogStore.transact = async () => {
      throw new Error('injected disk failure')
    }
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint,
        providerInstallationId: provider.id,
        addService: 'video',
        apiKey: rotatedPrivateCredential,
      }),
    ).rejects.toThrow('media_configuration_storage_failed')
    expect(catalogStore.catalog).toEqual(before)
    expect([...credentialStore.bindings.keys()]).toEqual(bindingIds)
  })

  it('keeps disabled service and rejects custom provider supplementation', async () => {
    const { facade, catalogStore } = createFacade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'minimax',
      connectionKind: 'official',
      url: 'https://api.minimax.cn',
      apiKey: privateCredential,
    })
    catalogStore.catalog = {
      ...catalogStore.catalog,
      providerConnections: catalogStore.catalog.providerConnections.map((item) =>
        item.slotId === 'video-generation' ? { ...item, enabled: false } : item,
      ),
    }
    const original = copy(catalogStore.catalog)
    await facade.upsertProviderInstallation({
      registryFingerprint,
      providerInstallationId: provider.id,
      addService: 'video',
    })
    expect(catalogStore.catalog).toEqual(original)
    catalogStore.catalog = {
      ...catalogStore.catalog,
      providerProfiles: catalogStore.catalog.providerProfiles.map((item) => ({ ...item, connectionKind: 'custom' })),
    }
    await expect(
      facade.upsertProviderInstallation({
        registryFingerprint,
        providerInstallationId: provider.id,
        addService: 'video',
      }),
    ).rejects.toThrow('provider_connection_contract_mismatch')
  })
})

