import { createProviderInstallationSettingsApi } from '../../renderer/src/components/settings/ProviderInstallationSettingsContracts'
import { thirdPartyOperationUrl } from '@hoodmagic/provider-adapters'
import { OpenAiTextProviderGateway } from '../features/generation/text/TextProviderGateway'
import { resolveTextModelCapabilities } from '../media/textModelCapabilities'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultProviderConfigurationV5, parseProviderConfigurationV5 } from '@hoodmagic/storage'
import { expect, it, vi } from 'vitest'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import type { CredentialBindingStore } from '../media/mediaConfigurationV5Contracts'
import { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { ProviderGenerationAdapterRegistry } from '../media/runtime/ProviderGenerationAdapterRegistry'
import { VideoToolDataStore } from '../videoToolDataStore'
import { createMainProviderModelDiscoveryService } from './MainProviderModelDiscoveryComposition'

it('isolates relay models from official video admission, resolves exact transports and retains defaults across restart', async () => {
  const root = resolve(process.cwd(), '../../tmp/third-party-discovery')
  await mkdir(root, { recursive: true })
  const folder = await mkdtemp(join(root, 'run-'))
  const store = new VideoToolDataStore(join(folder, 'data.json'))
  const bindings = new Map<string, Readonly<Record<string, string>>>()
  const credentialStore: CredentialBindingStore = {
    replaceBinding: async (id, _schema, values) => {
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
  const input = createBuiltInProviderCapabilityRegistryInput()
  const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations ?? [])
  runtimeAdapterRegistry.activateAllForTest()
  const registry = createProviderCapabilityRegistry({
    ...input,
    runtimeAdapterRegistry,
    runtimeAdapterRegistrations: runtimeAdapterRegistry.list(),
  })
  const service = new MediaConfigurationV5Service({
    registry,
    credentialStore,
    catalogStore: {
      read: async () =>
        parseProviderConfigurationV5(
          (await store.readStrict()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
        ),
      transact: async (mutator) =>
        parseProviderConfigurationV5(
          (
            await store.transact(async (data) => ({
              ...data,
              providerConfigurationV5: parseProviderConfigurationV5(
                await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()),
              ),
            }))
          ).providerConfigurationV5,
        ),
    },
  })
  let directoryMode: 'models' | 'empty' | 'failed' = 'models'
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => store,
    getMediaConfigurationV5Service: () => service,
    registry,
    modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(input.modelPresets)),
    createDefaultCatalog: createDefaultProviderConfigurationV5,
    providerFetch: async () => directoryMode === 'failed' ? new Response('{}', {status:503}) : directoryMode === 'empty' ? new Response(JSON.stringify({data:[]}), {status:200}) :
      new Response(
        JSON.stringify({
          data: [
            { id: 'doubao-seedance-2-0-fast-260128' },
            { id: 'MiniMax-H3' },
            { id: 'wan3.0-video' },
            { id: 'gemini-3-pro-image-preview' },
            { id: 'speech-2.8-hd' },
          ],
        }),
        { status: 200 },
      ),
  })
  const facade = new ProviderInstallationService({
    mediaConfigurationV5Service: service,
    providerModelDiscoveryService: discovery,
  })
  const { registryFingerprint, protocolOptions, setupTemplates } = await facade.listProviderDefinitions()
  expect(protocolOptions?.find(option => option.id === 'third-party-compatible')).toMatchObject({mediaKinds:expect.arrayContaining(['text','image','video','audio'])})
  expect(setupTemplates?.some(option => option.id === 'third-party-compatible')).toBe(false)
  const settingsApi = createProviderInstallationSettingsApi({listProviderInstallationDefinitions:()=>facade.listProviderDefinitions()}, 'zh')
  const rendererDefinitions = await settingsApi.listProviderDefinitions()
  expect(rendererDefinitions.find(definition => definition.id === 'third-party-compatible')).toMatchObject({compatibleProtocol:true,officialSetup:false})
  expect(rendererDefinitions.filter(definition => definition.compatibleProtocol).some(definition => definition.id === 'third-party-compatible')).toBe(true)
  const installation = await facade.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'third-party-compatible',
    connectionKind: 'custom',
    url: 'https://relay.example/proxy/team/v1',
    apiKey: 'local-test-placeholder',
  })
  const preview = await facade.previewProviderModels({ providerInstallationId: installation.id })
  const selected = preview.items.filter(row => row.supportState === 'supported')
  expect(selected.map(row => row.upstreamModel).sort()).toEqual(['gemini-3-pro-image-preview', 'speech-2.8-hd'])
  const seedance = 'doubao-seedance-2-0-fast-260128'
  const blocked = preview.items.filter(row => row.supportState === 'unsupported')
  expect(blocked.map(row => row.upstreamModel).sort()).toEqual(['MiniMax-H3', seedance, 'wan3.0-video'])
  for (const row of blocked) {
    expect(row).toMatchObject({ reasonCode: 'model_operation_contract_missing', allowedTemplates: [], alreadyAdded: false })
  }
  expect(preview.items.every((row) => row.catalogSource === 'remote')).toBe(true)
  const beforeSelection = await store.readStrict()
  await expect(facade.addSelectedProviderModels({
    registryFingerprint,
    providerInstallationId: installation.id,
    previewToken: preview.previewToken,
    selectedModelIds: preview.items.map(row => row.id),
  })).rejects.toThrow('provider_model_selection_invalid')
  const rejected = await store.readStrict()
  expect(rejected.providerConfigurationV5).toEqual(beforeSelection.providerConfigurationV5)
  expect(rejected.providerModelDiscoveryV1).toEqual(beforeSelection.providerModelDiscoveryV1)
  expect(
    (
      await facade.addSelectedProviderModels({
        registryFingerprint,
        providerInstallationId: installation.id,
        previewToken: preview.previewToken,
        selectedModelIds: selected.map((row) => row.id),
      })
    ).addedCount,
  ).toBe(2)
  expect(
    (await facade.listProviderDefinitions()).definitions
      .find((definition) => definition.id === 'third-party-compatible')
      ?.manualTemplates?.some((template) => template.id === 'openai-compatible-text-v1'),
  ).toBe(true)
  for (const upstreamModel of ['deepseek-v4-pro', 'qwen3.8-max', 'doubao-seed-2-1-pro-260628']) {
    await facade.addManagedModel({
      registryFingerprint,
      providerInstallationId: installation.id,
      upstreamModel,
      templateId: 'openai-compatible-text-v1',
    })
  }
  // The same Seedance ID is runnable only with the reviewed official binding.
  const ark = await facade.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'volcengine',
    connectionKind: 'official',
    connectionScope: 'volcengine.ark-language-image-video',
    url: 'https://ark.cn-beijing.volces.com/api/v3',
    apiKey: 'local-ark-placeholder',
  })
  const videoModel = await facade.addManagedModel({
    registryFingerprint, providerInstallationId: ark.id, upstreamModel: seedance,
  })
  const savedModels = (await store.readStrict()).providerConfigurationV5!.mediaModelConfigs
  expect(savedModels.filter(model => model.mediaKind === 'video').map(model => model.id)).toEqual([videoModel.id])
  const rendererCatalog = await service.listRendererGenerationRuntimeCatalog()
  expect(rendererCatalog.models.filter(model => model.mediaKind === 'video')).toMatchObject([{
    modelConfigId: videoModel.id,
    capabilities: {
      operations: { reference: 'ready', edit: 'unsupported', extend: 'unsupported', last_frame: 'unsupported' },
      outputFormats: ['mp4'], supportsAudio: true,
    },
  }])
  const speechProjection = rendererCatalog.models.find(model => model.modelConfigId === savedModels.find(saved=>saved.upstreamModel === 'speech-2.8-hd')!.id)!
  expect(speechProjection).toMatchObject({mediaKind:'audio',capabilities:{maxInputChars:9999}})
  const imageModel = savedModels.find(model => model.upstreamModel === 'gemini-3-pro-image-preview')!
  const speechModel = savedModels.find((model) => model.upstreamModel === 'speech-2.8-hd')!
  await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: imageModel.id })
  await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'video', modelConfigId: videoModel.id })
  await facade.setDefaultManagedModel({
    registryFingerprint,
    mediaKind: 'audio',
    audioIntent: 'speech',
    modelConfigId: speechModel.id,
  })
  expect((await service.listRuntimeCatalog()).defaults.defaultVideoModelId).toBe(videoModel.id)
  expect((await service.listRuntimeCatalog()).defaults.defaultSpeechModelId).toBe(speechModel.id)
  const basicTextModel = savedModels.find((model) => model.upstreamModel === 'deepseek-v4-pro')!
  const textBinding = await service.resolveRuntimeBinding(basicTextModel.id, 'text')
  expect(textBinding.capabilityValues).toMatchObject({
    supportsImageInput: false,
    supportsTemperature: false,
    tokenParameter: 'max_tokens',
  })
  const post = vi.fn(async () => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(
      JSON.stringify({ choices: [{ message: { content: 'Synthetic relay text result' } }] }),
    ),
    elapsedMs: 1,
  }))
  const gateway = new OpenAiTextProviderGateway({
    httpClient: { request: post },
    resolveBinding: async () => ({
      modelConfigId: textBinding.modelConfigId,
      providerProfileId: textBinding.providerProfileId,
      providerConnectionId: textBinding.providerConnectionId,
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      upstreamModel: textBinding.upstreamModel,
      baseUrl: thirdPartyOperationUrl(textBinding.transport!.endpoint, '/v1'),
      apiKey: textBinding.credentials.apiKey!,
      accountScope: textBinding.providerConnectionId,
      capabilities: resolveTextModelCapabilities(textBinding.upstreamModel, textBinding.capabilityValues as never),
    }),
  })
  const textResult = await gateway.generate(
    {
      runId: 'synthetic-third-party-text',
      providerId: textBinding.providerProfileId,
      model: textBinding.upstreamModel,
      runtimeBinding: {
        modelConfigId: textBinding.modelConfigId,
        providerProfileId: textBinding.providerProfileId,
        providerConnectionId: textBinding.providerConnectionId,
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: textBinding.upstreamModel,
      },
      messages: [{ role: 'user', content: 'Return one word' }],
      temperature: 0.6,
      maxTokens: 8,
      effectiveConfiguration: {},
    },
    new AbortController().signal,
  )
  expect(textResult.text).toBe('Synthetic relay text result')
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({ url: new URL('https://relay.example/proxy/team/v1/chat/completions'), method: 'POST' }),
  )
  const data = await store.readStrict()
  const models = data.providerConfigurationV5!.mediaModelConfigs
  for (const model of models) {
    const binding = await service.resolveRuntimeBinding(model.id, model.mediaKind)
    if (model.id === videoModel.id) {
      expect(binding).toMatchObject({
        providerDefinitionId: 'volcengine', upstreamModel: seedance, adapterId: 'volcengine.seedance',
        transport: { endpoint: 'https://ark.cn-beijing.volces.com/api/v3', headers: { Authorization: 'Bearer local-ark-placeholder' } },
      })
      continue
    }
    expect(binding.providerDefinitionId).toBe('third-party-compatible')
    expect(binding.transport?.headers.Authorization).toBe('Bearer local-test-placeholder')
    expect(binding.transport?.endpoint).toBe('https://relay.example/proxy/team/v1')
  }
  const stalePreview = await facade.previewProviderModels({ providerInstallationId: installation.id })
  await facade.upsertProviderInstallation({
    registryFingerprint,
    providerInstallationId: installation.id,
    url: 'https://relay.example/proxy/team/v1beta',
  })
  await expect(
    facade.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: stalePreview.previewToken,
      selectedModelIds: stalePreview.items.filter((row) => row.supportState === 'supported').map((row) => row.id),
    }),
  ).rejects.toThrow('provider_model_discovery_target_changed')
  expect((await service.listRuntimeCatalog()).defaults.defaultVideoModelId).toBe(videoModel.id)
  const refreshed = await facade.previewProviderModels({ providerInstallationId: installation.id })
  expect(refreshed.items.filter(row => row.supportState === 'unsupported').map(row => row.upstreamModel).sort())
    .toEqual(['MiniMax-H3', seedance, 'wan3.0-video'])
  expect(refreshed.items.filter(row => row.alreadyAdded).map(row => row.upstreamModel).sort())
    .toEqual(['gemini-3-pro-image-preview', 'speech-2.8-hd'])
  const beforeEmpty = (await store.readStrict()).providerConfigurationV5
  directoryMode = 'empty'
  const emptyPreview = await facade.previewProviderModels({providerInstallationId:installation.id})
  expect(emptyPreview.items).toEqual([])
  expect(emptyPreview.state).toBe('succeeded')
  expect((await store.readStrict()).providerConfigurationV5).toEqual(beforeEmpty)
  expect((await service.listRuntimeCatalog()).defaults.defaultImageModelId).toBe(imageModel.id)
  expect((await service.listRuntimeCatalog()).defaults.defaultVideoModelId).toBe(videoModel.id)
  directoryMode = 'failed'
  const failedPreview = await facade.previewProviderModels({providerInstallationId:installation.id})
  expect(failedPreview.items).toEqual([])
  expect(failedPreview.state).toBe('failed')
  expect((await store.readStrict()).providerConfigurationV5).toEqual(beforeEmpty)
  expect((await service.listRuntimeCatalog()).defaults.defaultSpeechModelId).toBe(speechModel.id)
  const afterUpdate = await store.readStrict()
  const restarted = await new VideoToolDataStore(store.dataPath).readStrict()
  expect(restarted.providerConfigurationV5).toEqual(afterUpdate.providerConfigurationV5)
  expect(restarted.providerConfigurationV5?.defaults).toMatchObject({
    defaultImageModelId: imageModel.id, defaultVideoModelId: videoModel.id, defaultSpeechModelId: speechModel.id,
  })
  expect(restarted.providerModelDiscoveryV1).toEqual(afterUpdate.providerModelDiscoveryV1)
})
