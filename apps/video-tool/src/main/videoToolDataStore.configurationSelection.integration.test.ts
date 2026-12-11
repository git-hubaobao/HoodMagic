import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDefaultProviderConfigurationV5, parseProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import type { ProviderHttpRequest } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMainCoreModelDiscoveryReadinessResolver } from './bootstrap/MainCoreRuntimeSupport'
import { createMainProviderModelDiscoveryService } from './bootstrap/MainProviderModelDiscoveryComposition'
import type {
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
} from './credentials/credentialStore'
import { OpenAiTextProviderGateway } from './features/generation/text/TextProviderGateway'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from './media/installations/ProviderInstallationService'
import {
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
  type ProviderConfigurationV5CatalogStore,
} from './media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from './media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from './media/registry/ProviderCapabilityRegistry'
import { ProviderGenerationAdapterRegistry } from './media/runtime/ProviderGenerationAdapterRegistry'
import { resolveTextModelCapabilities } from './media/textModelCapabilities'
import { VideoToolDataStore } from './videoToolDataStore'

const testRoot = fileURLToPath(new URL('../../../../tmp/', import.meta.url))
const temporaryDirectories: string[] = []

class MemoryCredentialBindingStore {
  private readonly bindings = new Map<string, Readonly<Record<string, string>>>()
  private readonly schemas = new Map<string, CredentialBindingSchema>()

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
  }

  async getBinding(
    bindingId: string,
    schema: CredentialBindingSchema,
  ): Promise<Readonly<Record<string, string>> | undefined> {
    if (this.schemas.get(bindingId)?.id !== schema.id) throw new Error('schema mismatch')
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
    this.schemas.delete(bindingId)
    this.bindings.delete(bindingId)
  }
}

const createCatalogStore = (dataStore: VideoToolDataStore): ProviderConfigurationV5CatalogStore => ({
  read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
  transact: async (mutator) => {
    let catalog: ProviderConfigurationV5Catalog | undefined
    await dataStore.transact(async (data) => {
      const next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
      catalog = next
      return {
        ...data,
        providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']>,
      }
    })
    if (!catalog) throw new Error('Provider configuration transaction did not publish a catalog.')
    return catalog
  },
})

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('production configuration selection and manual text integration', () => {
  it('persists speech then video-to-sound defaults through the production parser and a real store restart', async () => {
    await mkdir(testRoot, { recursive: true })
    const directory = await mkdtemp(`${testRoot}audio-default-selection-`)
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const credentialStore = new MemoryCredentialBindingStore()
    const input = createBuiltInProviderCapabilityRegistryInput()
    const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations ?? [])
    runtimeAdapterRegistry.activateAllForTest()
    const registry = createProviderCapabilityRegistry({
      ...input, runtimeAdapterRegistry, runtimeAdapterRegistrations: runtimeAdapterRegistry.list(),
    })
    const modelSupports = createBuiltInModelSupportDescriptors(input.modelPresets)
    const create = (dataStore: VideoToolDataStore) => {
      const base = createCatalogStore(dataStore)
      const service = new MediaConfigurationV5Service({
        catalogStore: {
          read: base.read,
          transact: (mutator) => base.transact(async (current) => parseProviderConfigurationV5(await mutator(current))),
        },
        credentialStore, registry, modelSupportDescriptors: modelSupports,
        modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
      })
      const discovery = createMainProviderModelDiscoveryService({
        getDataStore: () => dataStore, getMediaConfigurationV5Service: () => service,
        registry, modelSupportRegistry: new ModelSupportRegistry(modelSupports),
        createDefaultCatalog: createDefaultProviderConfigurationV5,
      })
      return { service, facade: new ProviderInstallationService({
        mediaConfigurationV5Service: service, providerModelDiscoveryService: discovery,
      }) }
    }
    const dataStore = new VideoToolDataStore(dataPath)
    const { facade, service } = create(dataStore)
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const speechProvider = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official',
      connectionScope: 'minimax.speech', url: 'https://api.minimax.cn/v1',
      apiKey: 'test-workspace-key',
    })
    const soundProvider = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'kling', connectionKind: 'official',
      url: 'https://api-beijing.klingai.com', apiKey: 'test-workspace-key',
    })
    const speech = await facade.addManagedModel({
      registryFingerprint, providerInstallationId: speechProvider.id, upstreamModel: 'speech-2.8-hd',
    })
    const sound = await facade.addManagedModel({
      registryFingerprint, providerInstallationId: soundProvider.id, upstreamModel: 'kling-video-to-audio',
    })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'speech', modelConfigId: speech.id })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'video_to_sound', modelConfigId: sound.id })
    const expected = { defaultAudioModelId: sound.id, defaultSpeechModelId: speech.id, defaultVideoToSoundModelId: sound.id }
    expect((await dataStore.read()).providerConfigurationV5?.defaults).toEqual(expected)
    const reopenedStore = new VideoToolDataStore(dataPath)
    const reopened = create(reopenedStore)
    expect((await reopenedStore.read()).providerConfigurationV5?.defaults).toEqual(expected)
    expect((await reopened.service.listRuntimeCatalog()).defaults).toEqual((await service.listRuntimeCatalog()).defaults)
    // Semantic equality must not depend on property insertion order, including a later explicit clear.
    await reopened.facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'speech' })
    expect((await reopenedStore.read()).providerConfigurationV5?.defaults).toEqual({ defaultAudioModelId: sound.id, defaultVideoToSoundModelId: sound.id })
    await reopened.facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'video_to_sound' })
    expect((await reopenedStore.read()).providerConfigurationV5?.defaults).toEqual({})
  })

  it('saves, manually adds, enables, defaults, executes a mock request and reopens the real persisted catalog', async () => {
    await mkdir(testRoot, { recursive: true })
    const directory = await mkdtemp(`${testRoot}configuration-selection-integration-`)
    temporaryDirectories.push(directory)
    const dataPath = join(directory, 'data.json')
    const credentialStore = new MemoryCredentialBindingStore()
    const input = createBuiltInProviderCapabilityRegistryInput()
    const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations ?? [])
    runtimeAdapterRegistry.activateAllForTest()
    const registry = createProviderCapabilityRegistry({
      ...input,
      runtimeAdapterRegistry,
      runtimeAdapterRegistrations: runtimeAdapterRegistry.list(),
    })
    const modelSupports = [...createBuiltInModelSupportDescriptors(input.modelPresets), {
      id: 'support.synthetic.exact-custom-text', providerDefinitionId: 'openai-compatible',
      upstreamModelIds: ['组织/Model-保留大小写-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
      modelFamily: 'synthetic-custom-text', adapterId: 'openai.chat-completions', contractVersion: 1 as const,
      mediaKind: 'text' as const, capabilitySchemaId: 'capability.openai.chat-completions.v1',
      capabilityValues: { textToText: true, supportsImageInput: false, maxInputChars: 32000, tokenParameter: 'max_tokens', supportsTemperature: false },
      requiredSurfaces: ['canvas'] as const,
      evidence: { sourceKind: 'captured_contract' as const, sourceId: 'local-mock-text-contract', verifiedAt: '2026-09-29', contractRevision: 'v1' },
    }]
    const supportRegistry = new ModelSupportRegistry(modelSupports)
    let nextId = 0
    const create = (dataStore: VideoToolDataStore) => {
      const service = new MediaConfigurationV5Service({
        catalogStore: createCatalogStore(dataStore),
        credentialStore,
        registry,
        modelSupportDescriptors: modelSupports,
        modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
        createId: () => `integration-${++nextId}`,
      })
      const discovery = createMainProviderModelDiscoveryService({
        getDataStore: () => dataStore,
        getMediaConfigurationV5Service: () => service,
        registry,
        modelSupportRegistry: supportRegistry,
        createDefaultCatalog: createDefaultProviderConfigurationV5,
      })
      return {
        service,
        discovery,
        facade: new ProviderInstallationService({
          mediaConfigurationV5Service: service,
          providerModelDiscoveryService: discovery,
        }),
      }
    }
    const dataStore = new VideoToolDataStore(dataPath)
    const { service, facade } = create(dataStore)
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const provider = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      displayName: 'Independent custom service',
      url: 'https://example.test/v1',
      apiKey: 'test-key',
    })
    expect(await facade.listManagedModels()).toHaveLength(0)
    const model = await facade.addManagedModel({
      registryFingerprint,
      providerInstallationId: provider.id,
      upstreamModel:
        '组织/Model-保留大小写-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      displayName: 'My text',
      templateId: 'openai-compatible-text-v1',
    })
    expect(model).toMatchObject({
      enabled: true,
      runtimeReadiness: 'ready',
      catalogSource: 'manual',
      displayName: 'My text',
    })
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id })
    const runtime = await service.resolveRuntimeBinding(model.id, 'text')
    expect(runtime.upstreamModel).toBe(
      '组织/Model-保留大小写-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    )
    const requestHttp = vi.fn(async (_request: ProviderHttpRequest) => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(
        JSON.stringify({
          model: runtime.upstreamModel,
          choices: [{ message: { role: 'assistant', content: 'Mock generation result' } }],
        }),
      ),
      elapsedMs: 1,
    }))
    if (!runtime.transport || !runtime.credentials.apiKey) throw new Error('Missing runtime transport')
    const endpoint = runtime.transport.endpoint
    const apiKey = runtime.credentials.apiKey
    const gateway = new OpenAiTextProviderGateway({
      httpClient: { request: requestHttp },
      resolveBinding: async () => ({
        modelConfigId: runtime.modelConfigId,
        providerProfileId: runtime.providerProfileId,
        providerConnectionId: runtime.providerConnectionId,
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: runtime.upstreamModel,
        baseUrl: endpoint,
        apiKey,
        accountScope: runtime.providerConnectionId,
        capabilities: resolveTextModelCapabilities(
          runtime.upstreamModel,
          runtime.capabilityValues as Parameters<typeof resolveTextModelCapabilities>[1],
        ),
      }),
    })
    const result = await gateway.generate(
      {
        runId: 'integration-run',
        providerId: runtime.providerProfileId,
        model: runtime.upstreamModel,
        runtimeBinding: {
          modelConfigId: model.id,
          providerProfileId: runtime.providerProfileId,
          providerConnectionId: runtime.providerConnectionId,
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
          upstreamModel: runtime.upstreamModel,
        },
        messages: [{ role: 'user', content: 'Hello' }],
        maxTokens: 64,
        effectiveConfiguration: {},
      },
      new AbortController().signal,
    )
    expect(result.text).toBe('Mock generation result')
    expect(JSON.parse(String(requestHttp.mock.calls[0]?.[0]?.body))).toMatchObject({
      model:
        '组织/Model-保留大小写-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      max_tokens: 64,
    })
    const stored = await dataStore.read()
    expect(stored.providerModelDiscoveryV1?.models ?? []).toHaveLength(0)
    expect(stored.providerConfigurationV5?.mediaModelConfigs[0]).toMatchObject({
      templateId: 'openai-compatible-text-v1',
      templateVersion: 1,
      catalogSource: 'manual',
    })
    const reopened = create(new VideoToolDataStore(dataPath))
    const models = await reopened.facade.listManagedModels()
    expect(models).toEqual(await facade.listManagedModels())
    expect((await reopened.service.resolveRuntimeBinding(model.id, 'text')).upstreamModel).toBe(runtime.upstreamModel)
    expect((await reopened.service.listRendererGenerationRuntimeCatalog()).defaults.text).toBe(model.id)
    await reopened.facade.renameManagedModel({
      registryFingerprint,
      modelConfigId: model.id,
      displayName: 'Retained after restart',
    })
    expect((await reopened.facade.listManagedModels())[0]?.displayName).toBe('Retained after restart')
    const second = await reopened.facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      displayName: 'Second independent instance',
      url: 'https://second.example.test/v1',
      apiKey: 'second-test-key',
    })
    const secondModel = await reopened.facade.addManagedModel({
      registryFingerprint,
      providerInstallationId: second.id,
      upstreamModel:
        '组织/Model-保留大小写-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
      templateId: 'openai-compatible-text-v1',
    })
    expect(secondModel.id).not.toBe(model.id)
    const secondBinding = await reopened.service.resolveRuntimeBinding(secondModel.id, 'text')
    expect(secondBinding.providerConnectionId).not.toBe(runtime.providerConnectionId)
    expect(secondBinding.credentials.apiKey).toBe('second-test-key')
    expect((await reopened.service.listRendererGenerationRuntimeCatalog()).defaults.text).toBe(model.id)
    await reopened.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: secondModel.id, enabled: false })
    expect((await reopened.facade.listManagedModels()).find((item) => item.id === secondModel.id)?.enabled).toBe(false)
    await reopened.facade.setManagedModelEnabled({ registryFingerprint, modelConfigId: secondModel.id, enabled: true })
    expect(
      (await reopened.facade.listManagedModels()).find((item) => item.id === secondModel.id)?.runtimeReadiness,
    ).toBe('ready')
  })
})
