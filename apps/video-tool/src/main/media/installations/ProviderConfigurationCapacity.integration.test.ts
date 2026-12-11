import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { activeProviderAdapterTargets, createDefaultProviderConfigurationV5, parseProviderConfigurationV5, type V5ProviderCatalog } from '@hoodmagic/storage'
import { describe, expect, it } from 'vitest'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { createMainProviderModelDiscoveryService } from '../../bootstrap/MainProviderModelDiscoveryComposition'
import { safeHandler } from '../../images/registerImageIpcSafety'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import type { CredentialBindingStore } from '../mediaConfigurationV5Contracts'
import { MediaConfigurationV5Service } from '../mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../registry/builtInProviderCapabilityRegistry'
import { builtInModelPresets } from '../registry/builtInProviderPresets'
import { createProviderCapabilityRegistry } from '../registry/ProviderCapabilityRegistry'
import { ProviderGenerationAdapterRegistry } from '../runtime/ProviderGenerationAdapterRegistry'
import { ProviderInstallationService } from './ProviderInstallationService'

const baselineCatalog = (profiles: number, models: number): V5ProviderCatalog => {
  const target = activeProviderAdapterTargets.find(item => item.adapterId === 'minimax.h3')!
  const preset = builtInModelPresets().find(item => item.adapterId === 'minimax.h3' && item.upstreamModel === 'MiniMax-H3')!
  return parseProviderConfigurationV5({
    version: 5,
    providerProfiles: Array.from({ length: profiles }, (_, index) => ({
      id: `capacity-profile-${index}`, providerDefinitionId: 'minimax', connectionKind: 'official',
      name: `Capacity fixture ${index}`, enabled: true,
    })),
    providerConnections: [{
      id: 'capacity-connection', providerProfileId: 'capacity-profile-0', slotId: target.slotId,
      endpointSchemaId: target.endpointSchemaId, credentialSchemaId: target.credentialSchemaId,
      endpointConfig: { baseUrl: 'https://api.minimax.cn/v1' }, credentialBindingId: 'capacity-binding', enabled: true,
    }],
    mediaModelConfigs: Array.from({ length: models }, (_, index) => ({
      id: `capacity-model-${index}`, providerConnectionId: 'capacity-connection', mediaKind: preset.mediaKind,
      label: `Capacity model ${index}`, upstreamModel: preset.upstreamModel, adapterId: preset.adapterId,
      contractVersion: preset.contractVersion, capabilitySchemaId: preset.capabilitySchemaId,
      capabilityValues: preset.capabilityValues, enabled: true,
    })),
    retiredModelBindings: [], defaults: { defaultVideoModelId: 'capacity-model-0' },
  })
}

const fixture = async (profiles = 1, models = 1) => {
  const root = resolve(process.cwd(), '../../tmp/provider-capacity-integration')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'run-'))
  const store = new VideoToolDataStore(join(directory, 'data.json'))
  await store.transact(data => ({ ...data, providerConfigurationV5: baselineCatalog(profiles, models) }))
  const bindings = new Map<string, Readonly<Record<string, string>>>([['capacity-binding', { apiKey: 'synthetic-existing' }]])
  let credentialWrites = 0
  let afterCredentialWrite: (() => Promise<void>) | undefined
  let publicationFailure: Error | undefined
  const credentialStore: CredentialBindingStore = {
    replaceBinding: async (id, _schema, values) => {
      credentialWrites += 1
      bindings.set(id, Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string')))
      await afterCredentialWrite?.()
    },
    deleteBinding: async id => { bindings.delete(id) },
    getBinding: async id => bindings.get(id),
    bindingStatus: async (id, schema) => ({
      schemaId: schema.id,
      fields: schema.fields.map(field => ({ fieldKey: field.key, configured: bindings.get(id)?.[field.key] !== undefined })),
      complete: bindings.has(id), usable: bindings.has(id),
    }),
  }
  const input = createBuiltInProviderCapabilityRegistryInput()
  const runtimeAdapterRegistry = new ProviderGenerationAdapterRegistry(input.runtimeAdapterRegistrations ?? [])
  runtimeAdapterRegistry.activateAllForTest()
  const registry = createProviderCapabilityRegistry({ ...input, runtimeAdapterRegistry, runtimeAdapterRegistrations: runtimeAdapterRegistry.list() })
  const service = new MediaConfigurationV5Service({
    registry,
    credentialStore,
    catalogStore: {
      read: async () => parseProviderConfigurationV5((await store.readStrict()).providerConfigurationV5),
      transact: async mutator => parseProviderConfigurationV5((await store.transact(async data => {
        const next = await mutator(parseProviderConfigurationV5(data.providerConfigurationV5))
        if (publicationFailure) throw publicationFailure
        return { ...data, providerConfigurationV5: parseProviderConfigurationV5(next) }
      })).providerConfigurationV5),
    },
  })
  const facade = new ProviderInstallationService({ mediaConfigurationV5Service: service })
  return { store, service, facade, bindings, registry, input, credentialWrites: () => credentialWrites,
    onCredentialWrite: (effect: () => Promise<void>) => { afterCredentialWrite = effect },
    failPublication: (error: Error) => { publicationFailure = error } }
}

describe('provider configuration capacity admission and atomic storage', () => {
  it('classifies finite profile/model array capacity without treating malformed input as capacity', () => {
    const catalog = baselineCatalog(100, 1)
    expect(catalog.providerProfiles).toHaveLength(100)
    expect(() => parseProviderConfigurationV5({ ...catalog, providerProfiles: [...catalog.providerProfiles, { ...catalog.providerProfiles[0], id: 'extra' }] }))
      .toThrowError(expect.objectContaining({ reasonCode: 'provider_profile_capacity_exceeded' }))
    const models = baselineCatalog(1, 1000)
    expect(models.mediaModelConfigs).toHaveLength(1000)
    expect(() => parseProviderConfigurationV5({ ...models, mediaModelConfigs: [...models.mediaModelConfigs, { ...models.mediaModelConfigs[0], id: 'extra-model' }] }))
      .toThrowError(expect.objectContaining({ reasonCode: 'media_model_capacity_exceeded' }))
    expect(() => parseProviderConfigurationV5({ ...catalog, providerProfiles: 'not-an-array' }))
      .toThrowError(expect.objectContaining({ reasonCode: 'invalid_provider_configuration' }))
  })

  it('rejects the 101st public installation before preparing credentials and preserves bytes/list/revisions', async () => {
    const f = await fixture(100)
    const { registryFingerprint } = await f.facade.listProviderDefinitions()
    const beforeList = await f.facade.listProviderInstallations()
    const beforeCatalog = await f.service.listRuntimeCatalog()
    const before = await readFile(f.store.dataPath, 'utf8')
    await expect(f.facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
      displayName: 'Capacity rejection fixture', url: 'https://capacity.invalid/v1', apiKey: 'synthetic-capacity-key',
    })).rejects.toMatchObject({ name: 'MediaConfigurationV5ServiceError', code: 'provider_profile_capacity_exceeded' })
    expect(f.credentialWrites()).toBe(0)
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(before)
    expect(await f.facade.listProviderInstallations()).toEqual(beforeList)
    expect(await f.service.listRuntimeCatalog()).toEqual(beforeCatalog)
    expect(beforeCatalog.providerProfiles).toHaveLength(100)
    expect([...f.bindings]).toEqual([['capacity-binding', { apiKey: 'synthetic-existing' }]])
    await expect(f.service.createProviderProfile({ providerDefinitionId: 'minimax', name: 'Direct extra', registryFingerprint }))
      .rejects.toMatchObject({ code: 'provider_profile_capacity_exceeded' })
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(before)
    await f.service.renameProviderProfile('capacity-profile-0', 'Existing profile remains editable', registryFingerprint)
    expect((await f.service.listRuntimeCatalog()).providerProfiles).toHaveLength(100)
  })

  it('rejects a 1001st model through production Main without changing bytes/model list or credentials', async () => {
    const f = await fixture(1, 1000)
    const { registryFingerprint } = await f.facade.listProviderDefinitions()
    const beforeList = await f.facade.listProviderInstallations()
    const before = await readFile(f.store.dataPath, 'utf8')
    const preset = builtInModelPresets().find(item => item.adapterId === 'minimax.h3' && item.upstreamModel === 'MiniMax-Hailuo-2.3')!
    await expect(f.service.createMediaModelFromPreset('capacity-connection', preset.id, true, registryFingerprint))
      .rejects.toMatchObject({ name: 'MediaConfigurationV5ServiceError', code: 'media_model_capacity_exceeded' })
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(before)
    expect(await f.facade.listProviderInstallations()).toEqual(beforeList)
    expect((await f.service.listRuntimeCatalog()).mediaModelConfigs).toHaveLength(1000)
    expect(f.credentialWrites()).toBe(0)
  }, 20_000)

  it('preserves model capacity through production discovery and safe IPC instead of collapsing it to a generic error', async () => {
    const f = await fixture(1, 1000)
    let networkCalls = 0
    const discovery = createMainProviderModelDiscoveryService({
      getDataStore: () => f.store,
      getMediaConfigurationV5Service: () => f.service,
      registry: f.registry,
      modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(f.input.modelPresets)),
      createDefaultCatalog: createDefaultProviderConfigurationV5,
      providerFetch: async () => { networkCalls += 1; throw new Error('Unexpected network request') },
    })
    const facade = new ProviderInstallationService({ mediaConfigurationV5Service: f.service, providerModelDiscoveryService: discovery })
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const beforeList = await facade.listProviderInstallations()
    const provider = beforeList.find(item => item.modelCount === 1000)!
    const before = await readFile(f.store.dataPath, 'utf8')
    const handler = safeHandler(async () => facade.addManagedModel({
      registryFingerprint, providerInstallationId: provider.id, upstreamModel: 'MiniMax-Hailuo-2.3',
    }))
    await expect(handler(undefined)).rejects.toMatchObject({
      name: 'MediaConfigurationV5ServiceError', code: 'media_model_capacity_exceeded', message: 'media_model_capacity_exceeded',
    })
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(before)
    expect(await facade.listProviderInstallations()).toEqual(beforeList)
    expect((await f.service.listRuntimeCatalog()).mediaModelConfigs).toHaveLength(1000)
    expect(f.credentialWrites()).toBe(0)
    expect(networkCalls).toBe(0)
  }, 20_000)

  it('rechecks capacity at atomic publication after another writer fills the final slot and reclaims only unpublished credentials', async () => {
    const f = await fixture(99)
    const { registryFingerprint } = await f.facade.listProviderDefinitions()
    let racedBytes: string | undefined
    f.onCredentialWrite(async () => {
      if (racedBytes !== undefined) return
      await f.store.transact(data => ({ ...data, providerConfigurationV5: parseProviderConfigurationV5({
        ...data.providerConfigurationV5!, providerProfiles: [...data.providerConfigurationV5!.providerProfiles, {
          id: 'concurrent-profile', providerDefinitionId: 'minimax', connectionKind: 'official', name: 'Concurrent writer', enabled: true,
        }],
      }) }))
      racedBytes = await readFile(f.store.dataPath, 'utf8')
    })
    await expect(f.facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
      displayName: 'Racing capacity fixture', url: 'https://capacity.invalid/v1', apiKey: 'synthetic-capacity-key',
    })).rejects.toMatchObject({ code: 'provider_profile_capacity_exceeded' })
    expect(f.credentialWrites()).toBeGreaterThan(0)
    expect(racedBytes).toBeDefined()
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(racedBytes)
    const catalog = await f.service.listRuntimeCatalog()
    expect(catalog.providerProfiles).toHaveLength(100)
    expect(catalog.providerProfiles.some(profile => profile.id === 'concurrent-profile')).toBe(true)
    expect([...f.bindings]).toEqual([['capacity-binding', { apiKey: 'synthetic-existing' }]])
  })

  it('keeps unrelated storage failures generic even when their message resembles a capacity code', async () => {
    const f = await fixture()
    const before = await readFile(f.store.dataPath, 'utf8')
    f.failPublication(new Error('provider_profile_capacity_exceeded network_timeout'))
    await expect(f.service.createProviderProfile({ providerDefinitionId: 'minimax', name: 'Unpublished' }))
      .rejects.toMatchObject({ code: 'media_configuration_storage_failed' })
    expect(await readFile(f.store.dataPath, 'utf8')).toBe(before)
    await expect(safeHandler(async () => { throw new Error('media_model_capacity_exceeded network_timeout') })(undefined))
      .rejects.toThrow('Image operation failed.')
  })
})
