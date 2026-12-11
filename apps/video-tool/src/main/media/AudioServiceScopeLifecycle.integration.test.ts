import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { expect, it } from 'vitest'
import { createMainProviderModelDiscoveryService } from '../bootstrap/MainProviderModelDiscoveryComposition'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './discovery/ModelSupportRegistry'
import { ProviderInstallationService } from './installations/ProviderInstallationService'
import {
  type CredentialBindingStore,
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
} from './mediaConfigurationV5Service'
import { planAudioServiceScopeMigration } from './providerAudioServiceScopeMigration'
import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'

const emptyCatalog = (): ProviderConfigurationV5Catalog => ({
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
})

// Credential vault is synthetic. Installation, discovery, catalog validation and
// Main binding use production services and persist to disk for service restart checks.
const buildConfiguration = async (directory: string) => {
  const path = join(directory, 'configuration.json')
  let data = (await readFile(path, 'utf8')
    .then(JSON.parse)
    .catch(() => ({
      providerConfigurationV5: emptyCatalog(),
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }))) as {
    providerConfigurationV5: ProviderConfigurationV5Catalog
    providerModelDiscoveryV1: ReturnType<typeof createDefaultProviderModelDiscoveryV1>
  }
  const dataStore = {
    read: async () => structuredClone(data),
    transact: async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
      data = await mutator(structuredClone(data))
      await writeFile(path, JSON.stringify(data))
      return structuredClone(data)
    },
  }
  const credentialsPath = join(directory, 'synthetic-credentials.json')
  const credentials = (await readFile(credentialsPath, 'utf8')
    .then(JSON.parse)
    .catch(() => ({}))) as Record<string, { schema: string; values: Record<string, string> }>
  const credentialStore: CredentialBindingStore = {
    replaceBinding: async (id, schema, values) => {
      credentials[id] = {
        schema: schema.id,
        values: Object.fromEntries(
          Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        ),
      }
      await writeFile(credentialsPath, JSON.stringify(credentials))
    },
    getBinding: async (id, schema) => {
      if (credentials[id]?.schema !== schema.id) throw new Error('credential schema mismatch')
      return credentials[id]?.values
    },
    bindingStatus: async (id, schema) => {
      const fields = schema.fields.map((field) => ({
        fieldKey: field.key,
        configured: credentials[id]?.schema === schema.id && Boolean(credentials[id]?.values[field.key]),
      }))
      const complete = schema.fields.every(
        (field) => !field.required || fields.find((item) => item.fieldKey === field.key)?.configured,
      )
      return { schemaId: schema.id, fields, complete, usable: complete }
    },
    deleteBinding: async (id) => {
      delete credentials[id]
      await writeFile(credentialsPath, JSON.stringify(credentials))
    },
  }
  const registry = createBuiltInProviderCapabilityRegistry()
  const service = new MediaConfigurationV5Service({
    registry,
    credentialStore,
    catalogStore: {
      read: async () => (await dataStore.read()).providerConfigurationV5,
      transact: async (mutator) =>
        (
          await dataStore.transact(async (current) => ({
            ...current,
            providerConfigurationV5: await mutator(current.providerConfigurationV5),
          }))
        ).providerConfigurationV5,
    },
  })
  const discovery = createMainProviderModelDiscoveryService({
    getDataStore: () => dataStore as never,
    getMediaConfigurationV5Service: () => service,
    registry,
    modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list())),
    createDefaultCatalog: emptyCatalog,
  })
  const installations = new ProviderInstallationService({
    mediaConfigurationV5Service: service,
    providerModelDiscoveryService: discovery,
  })
  return { service, installations, dataStore }
}

const newDirectory = async () => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, 'audio-service-scope-'))
}

it('persists Audio/Music preview selections and intent defaults through restart, with independent Main bindings', async () => {
  const directory = await newDirectory()
  let config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  const create = (connectionScope: string) =>
    config.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'bailian',
      connectionKind: 'official',
      connectionScope,
      url: 'https://dashscope.aliyuncs.com/api/v1',
      apiKey: 'test-scope-only',
    })
  const audio = await create('bailian.audio')
  const music = await create('bailian.music')
  const audioPreview = await config.installations.previewProviderModels({ providerInstallationId: audio.id })
  const musicPreview = await config.installations.previewProviderModels({ providerInstallationId: music.id })
  expect(audioPreview.items.map((item) => item.upstreamModel)).toEqual(
    expect.arrayContaining(['qwen-audio-3.1-tts-next']),
  )
  expect(audioPreview.items.every((item) => !item.upstreamModel.startsWith('fun-music'))).toBe(true)
  expect(musicPreview.items.map((item) => item.upstreamModel).sort()).toEqual(['fun-music-preview', 'fun-music-v1'])
  expect((await config.dataStore.read()).providerConfigurationV5.mediaModelConfigs).toHaveLength(0)
  for (const [installation, preview, upstreamModel, intent] of [
    [audio, audioPreview, 'qwen-audio-3.1-tts-next', 'speech'],
    [music, musicPreview, 'fun-music-v1', 'music'],
  ] as const) {
    const item = preview.items.find((value) => value.upstreamModel === upstreamModel)!
    const added = await config.installations.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: preview.previewToken,
      selectedModelIds: [item.id],
    })
    expect(added.addedCount).toBe(1)
    expect(added.models[0]).toMatchObject({
      mediaKind: 'audio',
      audioIntent: intent,
      lifecycle: 'managed',
      enabled: true,
      runtimeReadiness: 'ready',
      availability: 'available',
    })
    await config.installations.setDefaultManagedModel({
      registryFingerprint,
      mediaKind: 'audio',
      audioIntent: intent,
      modelConfigId: added.models[0]!.id,
    })
  }
  await expect(
    config.installations.addManagedModel({
      registryFingerprint,
      providerInstallationId: audio.id,
      upstreamModel: 'fun-music-preview',
    }),
  ).rejects.toThrow()
  const saved = (await config.dataStore.read()).providerConfigurationV5
  config = await buildConfiguration(directory)
  expect((await config.service.listRuntimeCatalog()).defaults).toEqual(saved.defaults)
  expect(await config.installations.listProviderInstallations()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: audio.id, serviceScope: 'bailian.audio' }),
      expect.objectContaining({ id: music.id, serviceScope: 'bailian.music' }),
    ]),
  )
  for (const model of saved.mediaModelConfigs) {
    const binding = await config.service.resolveRuntimeBinding(model.id, 'audio')
    expect(binding).toMatchObject({
      adapterId: model.adapterId,
      upstreamModel: model.upstreamModel,
      credentials: { apiKey: 'test-scope-only' },
    })
  }
  expect(
    await config.installations.testProviderInstallation({ registryFingerprint, providerInstallationId: audio.id }),
  ).toMatchObject({ state: 'unsupported' })
})

it('migrates old Bailian music atomically and idempotently without changing model/default IDs or enabled state', async () => {
  const directory = await newDirectory()
  let config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  const audio = await config.installations.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'bailian',
    connectionKind: 'official',
    connectionScope: 'bailian.audio',
    url: 'https://dashscope.aliyuncs.com/api/v1',
    apiKey: 'test-migration-only',
  })
  const speech = await config.installations.addManagedModel({
    registryFingerprint,
    providerInstallationId: audio.id,
    upstreamModel: 'qwen-audio-3.0-tts-plus',
  })
  const saved = (await config.dataStore.read()).providerConfigurationV5
  const connection = saved.providerConnections[0]!
  const preset = createBuiltInProviderCapabilityRegistry()
    .modelPresets.list()
    .find((item) => item.upstreamModel === 'fun-music-v1')!
  const legacyMusic = {
    id: 'legacy-music-model',
    providerConnectionId: connection.id,
    mediaKind: 'audio' as const,
    label: 'My retained music',
    upstreamModel: preset.upstreamModel,
    adapterId: preset.adapterId,
    contractVersion: 1 as const,
    capabilitySchemaId: preset.capabilitySchemaId,
    capabilityValues: preset.capabilityValues,
    enabled: false,
  }
  await config.dataStore.transact((data) => ({
    ...data,
    providerConfigurationV5: {
      ...saved,
      providerProfiles: saved.providerProfiles.map((item) => ({ ...item, enabled: false })),
      mediaModelConfigs: [...saved.mediaModelConfigs, legacyMusic],
      defaults: { defaultMusicModelId: legacyMusic.id, defaultAudioModelId: legacyMusic.id },
    },
  }))
  config = await buildConfiguration(directory)
  await config.service.listRuntimeCatalog()
  const migrated = (await config.dataStore.read()).providerConfigurationV5
  expect(migrated.providerProfiles).toHaveLength(2)
  expect(migrated.providerProfiles.every((item) => !item.enabled)).toBe(true)
  expect(migrated.mediaModelConfigs.find((item) => item.id === speech.id)?.providerConnectionId).toBe(connection.id)
  const music = migrated.mediaModelConfigs.find((item) => item.id === legacyMusic.id)!
  expect(music).toMatchObject({ id: legacyMusic.id, label: legacyMusic.label, enabled: false })
  expect(migrated.defaults).toEqual({ defaultMusicModelId: legacyMusic.id, defaultAudioModelId: legacyMusic.id })
  expect(music.providerConnectionId).not.toBe(connection.id)
  expect(planAudioServiceScopeMigration(migrated).catalog).toBe(migrated)
  config = await buildConfiguration(directory)
  await config.service.listRuntimeCatalog()
  expect((await config.dataStore.read()).providerConfigurationV5).toEqual(migrated)
})

it('migrates legacy MiniMax mixed connections before discovery and refuses H3 manual admission in Speech', async () => {
  const directory = await newDirectory()
  const config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  await config.installations.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'minimax',
    connectionKind: 'official',
    url: 'https://api.minimax.cn',
    apiKey: 'test-minimax-only',
  })
  const speech = (await config.installations.listProviderInstallations()).find(
    (item) => item.serviceScope === 'minimax.speech',
  )!
  expect(speech).toBeDefined()
  const preview = await config.installations.previewProviderModels({ providerInstallationId: speech.id })
  expect(preview.items.length).toBeGreaterThan(0)
  expect(
    preview.items.every(
      (item) =>
        item.mediaKind === 'audio' && !item.upstreamModel.includes('H3') && !item.upstreamModel.startsWith('music'),
    ),
  ).toBe(true)
  await expect(
    config.installations.addManagedModel({
      registryFingerprint,
      providerInstallationId: speech.id,
      upstreamModel: 'MiniMax-H3',
    }),
  ).rejects.toThrow()
})

it('leaves the old catalog intact when music migration publication fails, then retries with the same identities', async () => {
  const directory = await newDirectory()
  const config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  await config.installations.upsertProviderInstallation({
    registryFingerprint,
    providerDefinitionId: 'bailian',
    connectionKind: 'official',
    connectionScope: 'bailian.audio',
    url: 'https://dashscope.aliyuncs.com/api/v1',
    apiKey: 'test-retry-only',
  })
  const saved = (await config.dataStore.read()).providerConfigurationV5
  const preset = createBuiltInProviderCapabilityRegistry()
    .modelPresets.list()
    .find((item) => item.upstreamModel === 'fun-music-v1')!
  const legacy = {
    ...saved,
    mediaModelConfigs: [
      {
        id: 'retry-music',
        providerConnectionId: saved.providerConnections[0]!.id,
        mediaKind: 'audio' as const,
        label: 'Retained',
        upstreamModel: preset.upstreamModel,
        adapterId: preset.adapterId,
        contractVersion: 1 as const,
        capabilitySchemaId: preset.capabilitySchemaId,
        capabilityValues: preset.capabilityValues,
        enabled: true,
      },
    ],
    defaults: { defaultMusicModelId: 'retry-music' },
  }
  await config.dataStore.transact((data) => ({ ...data, providerConfigurationV5: legacy }))
  const before = await readFile(join(directory, 'configuration.json'), 'utf8')
  const originalTransact = config.dataStore.transact
  config.dataStore.transact = async () => {
    throw new Error('controlled publication failure')
  }
  await expect(config.service.listRuntimeCatalog()).rejects.toThrow('media_configuration_storage_failed')
  expect(await readFile(join(directory, 'configuration.json'), 'utf8')).toBe(before)
  config.dataStore.transact = originalTransact
  await config.service.listRuntimeCatalog()
  const migrated = (await config.dataStore.read()).providerConfigurationV5
  expect(migrated).toEqual(planAudioServiceScopeMigration(legacy).catalog)
  const restarted = await buildConfiguration(directory)
  expect(await restarted.service.resolveRuntimeBinding('retry-music', 'audio')).toMatchObject({
    credentials: { apiKey: 'test-retry-only' },
    adapterId: 'bailian.fun-music',
  })
  expect((await restarted.dataStore.read()).providerConfigurationV5).toEqual(migrated)
})

it('does not redirect migrated legacy Music to an existing Music service with a different key', async () => {
  const directory = await newDirectory()
  const config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  const create = (connectionScope: string, apiKey: string) =>
    config.installations.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'bailian',
      connectionKind: 'official',
      connectionScope,
      url: 'https://dashscope.aliyuncs.com/api/v1',
      apiKey,
    })
  await create('bailian.audio', 'test-original-audio')
  const music = await create('bailian.music', 'test-existing-music')
  const existing = await config.installations.addManagedModel({
    registryFingerprint,
    providerInstallationId: music.id,
    upstreamModel: 'fun-music-v1',
  })
  const saved = (await config.dataStore.read()).providerConfigurationV5
  const audioConnection = saved.providerConnections.find((item) => item.slotId === 'audio-generation')!
  const existingMusic = saved.mediaModelConfigs.find((item) => item.id === existing.id)!
  await config.dataStore.transact((data) => ({
    ...data,
    providerConfigurationV5: {
      ...saved,
      providerConnections: saved.providerConnections.map((item) => ({
        ...item,
        providerProfileId: audioConnection.providerProfileId,
      })),
      providerProfiles: saved.providerProfiles.filter((item) => item.id === audioConnection.providerProfileId),
      mediaModelConfigs: [
        ...saved.mediaModelConfigs,
        { ...existingMusic, id: 'legacy-other-key-music', providerConnectionId: audioConnection.id },
      ],
    },
  }))
  const retained = await config.service.resolveRuntimeBinding(existing.id, 'audio')
  const migrated = await config.service.resolveRuntimeBinding('legacy-other-key-music', 'audio')
  expect(retained.credentials).toEqual({ apiKey: 'test-existing-music' })
  expect(migrated.credentials).toEqual({ apiKey: 'test-original-audio' })
  expect(migrated.providerConnectionId).not.toBe(retained.providerConnectionId)
  const result = (await config.dataStore.read()).providerConfigurationV5
  expect(new Set(result.providerConnections.map((item) => item.providerProfileId)).size).toBe(3)
  expect(planAudioServiceScopeMigration(result).catalog).toBe(result)
})

it('keeps Seed TTS and Seed Audio credentials, defaults and exact bindings independent from Ark across edit and restart', async () => {
  const directory = await newDirectory()
  let config = await buildConfiguration(directory)
  const { registryFingerprint } = await config.installations.listProviderDefinitions()
  const installed: Array<{ id: string; modelId: string; key: string; scope: string }> = []
  for (const [scope, upstreamModel, key] of [
    ['volcengine.seed-tts', 'seed-tts-2.0', 'synthetic-tts-key'],
    ['volcengine.seed-audio', 'seed-audio-1.0', 'synthetic-audio-key'],
  ] as const) {
    const provider = await config.installations.upsertProviderInstallation({ registryFingerprint,
      providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: scope,
      url: 'https://openspeech.bytedance.com', apiKey: key })
    const added = await config.installations.addManagedModel({ registryFingerprint, providerInstallationId: provider.id, upstreamModel })
    installed.push({ id: provider.id, modelId: added.id, key, scope })
  }
  const ark = await config.installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine',
    connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey: 'synthetic-ark-key' })
  for (const item of installed) {
    await config.installations.upsertProviderInstallation({ registryFingerprint, providerInstallationId: item.id,
      displayName: item.scope, credentialUpdates: { apiKey: { action: 'unchanged' } } })
    expect(await config.service.resolveRuntimeBinding(item.modelId, 'audio')).toMatchObject({ adapterId: item.scope, credentials: { apiKey: item.key } })
  }
  const selected = installed[0]!
  await config.installations.upsertProviderInstallation({ registryFingerprint, providerInstallationId: selected.id,
    credentialUpdates: { apiKey: { action: 'replace', value: 'synthetic-rotated-tts' } } })
  selected.key = 'synthetic-rotated-tts'
  for (const item of installed) {
    await config.installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio',
      audioIntent: 'speech', modelConfigId: item.modelId })
  }
  config = await buildConfiguration(directory)
  for (const item of installed) {
    const resolved = await config.service.resolveRuntimeBinding(item.modelId, 'audio')
    expect(resolved).toMatchObject({ adapterId: item.scope, credentials: { apiKey: item.key }, endpointConfig: { baseUrl: 'https://openspeech.bytedance.com' } })
    expect(JSON.stringify(resolved)).not.toContain('synthetic-ark-key')
  }
  const defaults = (await config.service.listRuntimeCatalog()).defaults
  expect(defaults.defaultSpeechModelId).toBe(installed[1]!.modelId)
  expect(defaults.defaultSoundModelId).toBeUndefined()
  const editor = await config.installations.getProviderInstallationEditorData({ providerInstallationId: ark.id })
  expect(editor.fieldStatuses.find((field) => field.key === 'apiKey')?.configured).toBe(true)
})
