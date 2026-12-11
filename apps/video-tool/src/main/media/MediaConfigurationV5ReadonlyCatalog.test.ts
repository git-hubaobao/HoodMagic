import { describe, expect, it, vi } from 'vitest'
import type { CredentialBindingStore, ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'
import { MediaConfigurationV5Service } from './mediaConfigurationV5Service'
import { createBuiltInModelSupportDescriptors } from './discovery/ModelSupportRegistry'
import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'

const legacyMusicFixture = (malformed = false) => {
  const registry = createBuiltInProviderCapabilityRegistry()
  const descriptors = createBuiltInModelSupportDescriptors(registry.modelPresets.list())
  const text = descriptors.find(value => value.providerDefinitionId === 'volcengine' && value.upstreamModelIds.includes('doubao-seed-2-1-pro-260628'))!
  const music = registry.modelPresets.list().find(value => value.upstreamModel === 'fun-music-v1')!
  const audio = registry.providerDefinitions.get('bailian')!.connectionSlots.find(value => value.slotId === 'audio-generation')!
  let catalog: ProviderConfigurationV5Catalog = {
    version: 5, providerProfiles: [
      { id: 'text-profile', providerDefinitionId: 'volcengine', name: 'Text profile', enabled: true },
      { id: 'legacy-audio-profile', providerDefinitionId: 'bailian', name: 'Legacy audio profile', enabled: true },
    ],
    providerConnections: [
      { id: 'text-connection', providerProfileId: 'text-profile', slotId: 'text-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1', endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
        credentialSchemaId: 'credential.volcengine-ark.v1', credentialBindingId: 'text-binding', enabled: true },
      { id: 'old-audio-connection', providerProfileId: 'legacy-audio-profile', slotId: 'audio-generation',
        endpointSchemaId: audio.endpointSchemaId, endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1' },
        credentialSchemaId: audio.credentialSchemaId, credentialBindingId: 'old-audio-binding', enabled: true },
    ],
    mediaModelConfigs: [
      { id: 'text-model', providerConnectionId: 'text-connection', mediaKind: 'text', label: 'Text',
        upstreamModel: 'doubao-seed-2-1-pro-260628', adapterId: text.adapterId, contractVersion: 1,
        capabilitySchemaId: text.capabilitySchemaId, capabilityValues: text.capabilityValues, enabled: true },
      { id: 'old-music-model', providerConnectionId: 'old-audio-connection', mediaKind: 'audio', label: 'Saved music',
        upstreamModel: music.upstreamModel, adapterId: music.adapterId, contractVersion: 1,
        capabilitySchemaId: music.capabilitySchemaId, capabilityValues: malformed ? { invalid: true } : music.capabilityValues, enabled: true },
    ],
    retiredModelBindings: [], defaults: { defaultTextModelId: 'text-model', defaultMusicModelId: 'old-music-model' },
  }
  const transact = vi.fn(async (mutator: (current: ProviderConfigurationV5Catalog) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>) => {
    catalog = await mutator(structuredClone(catalog))
    return structuredClone(catalog)
  })
  const credentials = {
    getBinding: vi.fn(async () => ({ apiKey: 'synthetic-local-only' })), replaceBinding: vi.fn(), deleteBinding: vi.fn(),
    bindingStatus: vi.fn(async (_id: string, schema: { id: string; fields: readonly { key: string }[] }) => ({
      schemaId: schema.id, fields: schema.fields.map(field => ({ fieldKey: field.key, configured: true })), complete: true, usable: true,
    })),
  }
  const open = () => new MediaConfigurationV5Service({
    catalogStore: { read: async () => structuredClone(catalog), transact },
    credentialStore: credentials as unknown as CredentialBindingStore, registry, modelSupportDescriptors: descriptors,
  })
  return { open, transact, credentials, read: () => structuredClone(catalog) }
}

describe('reference-save runtime catalog reads', () => {
  it('isolates a recognized pending legacy music migration without inventing a credential binding or blocking unrelated text', async () => {
    const f = legacyMusicFixture(), before = f.read(), service = f.open()
    const projection = await service.listRuntimeCatalog({ persistUpgrades: false })
    expect(projection.mediaModelConfigs.map(model => model.id)).toEqual(['text-model'])
    expect(projection.defaults).toMatchObject({ defaultTextModelId: 'text-model' })
    expect(projection.defaults.defaultMusicModelId).toBeUndefined()
    expect(projection.providerConnections.map(connection => connection.id)).toEqual(before.providerConnections.map(connection => connection.id))
    expect(projection.providerProfiles.map(profile => profile.id)).toEqual(before.providerProfiles.map(profile => profile.id))
    expect(f.read()).toEqual(before)
    expect(f.transact).not.toHaveBeenCalled()
    expect(f.credentials.getBinding).not.toHaveBeenCalled()
    expect(f.credentials.replaceBinding).not.toHaveBeenCalled()
    expect(f.credentials.deleteBinding).not.toHaveBeenCalled()
    expect(f.credentials.bindingStatus.mock.calls.every(([id]) => before.providerConnections.some(connection => connection.credentialBindingId === id))).toBe(true)
    // The formal path still performs the existing migration, after which even
    // a fresh readonly service exposes the music model with its real binding.
    await service.listRuntimeCatalog()
    expect(f.transact).toHaveBeenCalledOnce()
    expect(f.credentials.replaceBinding).toHaveBeenCalledOnce()
    const migrated = f.read(), moved = migrated.mediaModelConfigs.find(model => model.id === 'old-music-model')!
    expect(migrated.providerConnections.find(connection => connection.id === moved.providerConnectionId)?.slotId).toBe('music-generation')
    expect((await f.open().listRuntimeCatalog({ persistUpgrades: false })).mediaModelConfigs.map(model => model.id)).toEqual(['text-model', 'old-music-model'])
    expect(f.transact).toHaveBeenCalledOnce()
  })
  it('still rejects a malformed model inside a recognized pending audio migration', async () => {
    const f = legacyMusicFixture(true), before = f.read()
    await expect(f.open().listRuntimeCatalog({ persistUpgrades: false })).rejects.toThrow('model_capability_invalid')
    expect(f.transact).not.toHaveBeenCalled()
    expect(f.credentials.replaceBinding).not.toHaveBeenCalled()
    expect(f.read()).toEqual(before)
  })
  it('projects pure capability upgrades without writing catalog, credentials, defaults or deletion markers', async () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const descriptors = createBuiltInModelSupportDescriptors(registry.modelPresets.list())
    const upstreamModel = 'doubao-seed-2-1-pro-260628'
    const descriptor = descriptors.find(value => value.providerDefinitionId === 'volcengine' && value.upstreamModelIds.includes(upstreamModel))!
    const { supportsImageInput: _image, ...legacyCapabilities } = descriptor.capabilityValues
    let catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [{ id: 'profile', providerDefinitionId: 'volcengine', name: 'Saved profile', enabled: true }],
      providerConnections: [{ id: 'connection', providerProfileId: 'profile', slotId: 'text-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1', endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
        credentialSchemaId: 'credential.volcengine-ark.v1', credentialBindingId: 'binding', enabled: true }],
      mediaModelConfigs: [{ id: 'saved-model', providerConnectionId: 'connection', mediaKind: 'text', label: 'Saved model',
        upstreamModel, adapterId: descriptor.adapterId, contractVersion: 1, capabilitySchemaId: descriptor.capabilitySchemaId,
        capabilityValues: legacyCapabilities, enabled: true }],
      retiredModelBindings: [], defaults: { defaultTextModelId: 'saved-model' },
    }
    const before = structuredClone(catalog)
    const transact = vi.fn(async (mutator: (current: ProviderConfigurationV5Catalog) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>) => {
      catalog = await mutator(structuredClone(catalog))
      return structuredClone(catalog)
    })
    const credentials = {
      getBinding: vi.fn(async () => undefined), replaceBinding: vi.fn(), deleteBinding: vi.fn(),
      bindingStatus: vi.fn(async () => ({ schemaId: 'credential.volcengine-ark.v1', fields: [], complete: false, usable: false })),
    }
    const service = new MediaConfigurationV5Service({
      catalogStore: { read: async () => structuredClone(catalog), transact },
      credentialStore: credentials as unknown as CredentialBindingStore, registry, modelSupportDescriptors: descriptors,
    })
    const projection = await service.listRuntimeCatalog({ persistUpgrades: false })
    expect(projection.mediaModelConfigs[0]?.capabilityValues.supportsImageInput).toBe(true)
    expect(transact).not.toHaveBeenCalled()
    expect(credentials.replaceBinding).not.toHaveBeenCalled()
    expect(credentials.deleteBinding).not.toHaveBeenCalled()
    expect(catalog).toEqual(before)
    // Normal settings/startup reads retain the established upgrade behavior.
    await service.listRuntimeCatalog()
    expect(transact).toHaveBeenCalledOnce()
    expect(catalog.mediaModelConfigs[0]?.capabilityValues.supportsImageInput).toBe(true)
  })
})
