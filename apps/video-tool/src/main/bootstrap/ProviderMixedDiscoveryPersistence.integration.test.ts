import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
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
import * as atomicJson from '../persistence/atomicJson'
import { VideoToolDataStore } from '../videoToolDataStore'
import { createMainProviderModelDiscoveryService } from './MainProviderModelDiscoveryComposition'

it('isolates MiniMax previews, rejects H3 and restores speech and image selections after a failed write and retry', async () => {
  const root = resolve(process.cwd(), '../../tmp/provider-mixed-discovery')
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
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => store,
    getMediaConfigurationV5Service: () => service,
    registry,
    modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(input.modelPresets)),
    createDefaultCatalog: createDefaultProviderConfigurationV5,
  })
  const facade = new ProviderInstallationService({
    mediaConfigurationV5Service: service,
    providerModelDiscoveryService: discovery,
  })
  const { registryFingerprint } = await facade.listProviderDefinitions()
  await facade.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'minimax',
    connectionKind: 'official',
    url: 'https://api.minimax.cn/v1',
    apiKey: 'local-test-placeholder',
  })
  const providers = await facade.listProviderInstallations()
  const image = providers.find(item => item.serviceScope === 'minimax.language-image-legacy')!
  const speech = providers.find(item => item.serviceScope === 'minimax.speech')!
  const video = providers.find(item => item.serviceScope === 'minimax.video')!
  const preview = await facade.previewProviderModels({ providerInstallationId: speech.id })
  const videoPreview = await facade.previewProviderModels({ providerInstallationId: video.id })
  const imagePreview = await facade.previewProviderModels({ providerInstallationId: image.id })
  expect(preview.items.some(item => item.upstreamModel.includes('H3'))).toBe(false)
  expect(videoPreview.items.some(item => item.upstreamModel.startsWith('speech-'))).toBe(false)
  const selected = preview.items.find(model => model.upstreamModel === 'speech-2.8-hd')!
  const selectedVideo = videoPreview.items.find(model => model.upstreamModel === 'MiniMax-H3')!
  const selectedImage = imagePreview.items.find(model => model.upstreamModel === 'image-01')!
  expect(selected).toMatchObject({ supportState: 'supported', mediaKind: 'audio' })
  expect(selectedImage).toMatchObject({ supportState: 'supported', mediaKind: 'image' })
  expect(selectedVideo).toMatchObject({
    supportState: 'unsupported', reasonCode: 'model_operation_contract_missing', allowedTemplates: [],
  })
  const request = {
    registryFingerprint,
    providerInstallationId: speech.id,
    previewToken: preview.previewToken,
    selectedModelIds: [selected.id],
  }
  const imageRequest = {
    registryFingerprint,
    providerInstallationId: image.id,
    previewToken: imagePreview.previewToken,
    selectedModelIds: [selectedImage.id],
  }
  const before = await readFile(store.dataPath, 'utf8')
  const beforeData = await store.readStrict()
  const beforeBindings = [...bindings]
  await expect(facade.addSelectedProviderModels({ ...request, selectedModelIds: [selectedImage.id] }))
    .rejects.toThrow('provider_model_selection_invalid')
  await expect(facade.addSelectedProviderModels({
    registryFingerprint,
    providerInstallationId: video.id,
    previewToken: videoPreview.previewToken,
    selectedModelIds: [selectedVideo.id],
  })).rejects.toThrow('provider_model_selection_invalid')
  expect(await readFile(store.dataPath, 'utf8')).toBe(before)
  const write = vi
    .spyOn(atomicJson, 'atomicWriteJson')
    .mockRejectedValueOnce(new Error('fixture disk publication failed'))
  try {
    await expect(facade.addSelectedProviderModels(request)).rejects.toThrow('fixture disk publication failed')
    expect(write).toHaveBeenCalledTimes(1)
    expect(await readFile(store.dataPath, 'utf8')).toBe(before)
    const failed = await new VideoToolDataStore(store.dataPath).readStrict()
    expect(failed.providerConfigurationV5).toEqual(beforeData.providerConfigurationV5)
    expect(failed.providerModelDiscoveryV1).toEqual(beforeData.providerModelDiscoveryV1)
    expect(failed.providerConfigurationV5?.mediaModelConfigs).toEqual([])
  } finally {
    write.mockRestore()
  }
  const added = await facade.addSelectedProviderModels(request)
  expect(added.addedCount).toBe(1)
  expect((await facade.addSelectedProviderModels(imageRequest)).addedCount).toBe(1)
  const saved = await store.readStrict()
  expect(saved.providerConfigurationV5?.mediaModelConfigs.map((model) => model.upstreamModel).sort()).toEqual(
    ['image-01', 'speech-2.8-hd'],
  )
  expect(
    saved.providerModelDiscoveryV1?.models.filter(model => model.modelConfigId).map(model => model.upstreamModel).sort(),
  ).toEqual(['image-01', 'speech-2.8-hd'])
  expect([...bindings]).toEqual(beforeBindings)
  const restarted = await new VideoToolDataStore(store.dataPath).readStrict()
  expect(restarted.providerConfigurationV5).toEqual(saved.providerConfigurationV5)
  expect(restarted.providerModelDiscoveryV1).toEqual(saved.providerModelDiscoveryV1)
  expect((await facade.addSelectedProviderModels(request)).addedCount).toBe(1)
  expect((await store.readStrict()).providerConfigurationV5?.mediaModelConfigs).toHaveLength(2)
})
