import { createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog } from '../mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistry } from '../registry/builtInProviderCapabilityRegistry'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import { createOpenAiModelDiscoveryAdapters } from '../discovery/OpenAiModelDiscoveryAdapter'
import { ProviderModelDiscoveryAdapterRegistry } from '../discovery/ProviderModelDiscoveryAdapterRegistry'
import { ProviderModelDiscoveryService } from '../discovery/ProviderModelDiscoveryService'
import { REVIEWED_GPT_TEXT_MODELS } from '../textModelCapabilities'
import { ProviderInstallationService } from './ProviderInstallationService'
import { toProviderInstallationPublicId } from './ProviderInstallationProjection'
import type { CredentialBindingSchema, CredentialBindingValues } from '../../credentials/credentialStore'
import { resolveTextExecutionBinding } from '../../features/generation/text/TextExecutionBinding'

const imageModels = ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']
const targets = [...REVIEWED_GPT_TEXT_MODELS, ...imageModels]
const fixtureUrl = 'https://relay.example.test/proxy/v1'
const fixtureKey = 'test-only-credential-never-leaves-main'

const fixture = () => {
  const registry = createBuiltInProviderCapabilityRegistry()
  let catalog: ProviderConfigurationV5Catalog = {
    version: 5, providerProfiles: [], providerConnections: [], mediaModelConfigs: [], retiredModelBindings: [], defaults: {},
  }
  let discovery = createDefaultProviderModelDiscoveryV1()
  // Serialization on every transaction verifies persistence compatibility.
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
  const catalogStore = {
    read: async () => clone(catalog),
    transact: async (mutator: (value: ProviderConfigurationV5Catalog) =>
      ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>) => {
      catalog = clone(await mutator(clone(catalog)))
      return clone(catalog)
    },
  }
  const values = new Map<string, Readonly<Record<string, string>>>()
  const credentialStore = {
    replaceBinding: async (id: string, _schema: CredentialBindingSchema, input: CredentialBindingValues) => {
      values.set(id, Object.fromEntries(Object.entries(input).filter((entry): entry is [string, string] =>
        typeof entry[1] === 'string')))
    },
    getBinding: async (id: string) => values.get(id),
    bindingStatus: async (id: string, schema: CredentialBindingSchema) => {
      const fields = schema.fields.map(field => ({ fieldKey: field.key, configured: typeof values.get(id)?.[field.key] === 'string' }))
      const complete = schema.fields.every(field => !field.required || fields.find(item => item.fieldKey === field.key)?.configured)
      return { schemaId: schema.id, fields, complete, usable: complete }
    },
    deleteBinding: async (id: string) => { values.delete(id) },
  }
  let id = 0
  const mediaService = () => new MediaConfigurationV5Service({
    registry, catalogStore, credentialStore, createId: () => `model-slice-${++id}`,
  })
  const directoryFetch = vi.fn(async () => Response.json({
    data: [...targets, 'gpt-reserve', 'gpt-image-1', 'gpt-image-1.5'].map(model => ({ id: model })),
  }))
  const discoveryService = () => new ProviderModelDiscoveryService({
    supportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list())),
    discoveryAdapters: new ProviderModelDiscoveryAdapterRegistry(createOpenAiModelDiscoveryAdapters(directoryFetch,
      async () => ({ endpoint: fixtureUrl, headers: { Authorization: `Bearer ${fixtureKey}` } }))),
    installationResolver: {
      resolve: async (publicId: string) => {
        const providerProfile = catalog.providerProfiles.find(profile => toProviderInstallationPublicId(profile.id) === publicId)
        if (!providerProfile) return undefined
        const definition = registry.providerDefinitions.get(providerProfile.providerDefinitionId)!
        return {
          providerInstallationId: publicId, providerProfile,
          connections: catalog.providerConnections.filter(connection => connection.providerProfileId === providerProfile.id)
            .map(connection => ({
              connection, discoveryAdapterId: 'remote.openai.chat-completions.models.v1',
              generationAdapterIds: definition.connectionSlots.find(slot => slot.slotId === connection.slotId)!.allowedAdapterIds,
              endpointConfigured: true, credentialConfigured: true,
            })),
        }
      },
    },
    persistence: {
      read: async () => clone(discovery),
      transact: async mutator => {
        const next = await mutator({ catalog: clone(catalog), discovery: clone(discovery) })
        catalog = clone(next.catalog)
        discovery = clone(next.discovery)
        return clone(next)
      },
    },
    createModelConfigId: () => `discovered-${++id}`,
    now: () => '2026-10-15T00:00:00.000+08:00',
  })
  const facade = (media = mediaService(), service = discoveryService()) => new ProviderInstallationService({
    mediaConfigurationV5Service: media, providerModelDiscoveryService: service,
  })
  return { facade, mediaService, directoryFetch, snapshot: () => clone(catalog) }
}

describe('exact text and Image 2.5 configuration through real Main services', () => {
  it.each(['openai-compatible', 'third-party-compatible'])(
    '%s discovers candidates, adds only selections, retains defaults and survives service recreation',
    async providerDefinitionId => {
      const f = fixture()
      const facade = f.facade()
      const { registryFingerprint } = await facade.listProviderDefinitions()
      const installation = await facade.upsertProviderInstallation({
        registryFingerprint, providerDefinitionId, connectionKind: 'custom',
        url: fixtureUrl, apiKey: fixtureKey, endpointValues: { textProtocol: 'responses' },
      })
      const preview = await facade.previewProviderModels({ providerInstallationId: installation.id })
      const supported = preview.items.filter(item => item.supportState === 'supported')
      expect(supported.map(item => item.upstreamModel).sort()).toEqual([...targets].sort())
      expect(f.snapshot().mediaModelConfigs).toEqual([])
      for (const item of supported) {
        expect(item.mediaKind).toBe(imageModels.includes(item.upstreamModel) ? 'image' : 'text')
        expect(item.alreadyAdded).toBe(false)
      }
      const selected = supported.filter(item => ['gpt-6-astra', ...imageModels].includes(item.upstreamModel))
      const result = await facade.addSelectedProviderModels({
        registryFingerprint, providerInstallationId: installation.id,
        previewToken: preview.previewToken, selectedModelIds: selected.map(item => item.id),
      })
      expect(result.addedCount).toBe(3)
      expect(result.models).toHaveLength(3)
      const text = result.models.find(model => model.upstreamModel === 'gpt-6-astra')!
      const image = result.models.find(model => model.upstreamModel === imageModels[1])!
      await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: text.id })
      await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: image.id })
      const recreated = f.facade()
      const models = await recreated.listManagedModels()
      expect(models.find(model => model.id === text.id)).toMatchObject({
        isDefault: true, mediaKind: 'text',
        textInputPolicy: { accountValidation: 'unverified', image: { mode: 'native', representation: 'input_image' },
          video: { mode: 'frame-analysis', includesAudio: false }, audio: { mode: 'transcription-required' } },
      })
      expect(models.find(model => model.id === image.id)).toMatchObject({ isDefault: true, mediaKind: 'image' })
      expect(models.filter(model => model.mediaKind === 'image').every(model => model.surfaces?.includes('chat') && model.surfaces.includes('canvas')))
        .toBe(true)
      const nextPreview = await recreated.previewProviderModels({ providerInstallationId: installation.id })
      expect(nextPreview.items.filter(item => item.alreadyAdded).map(item => item.upstreamModel).sort())
        .toEqual(selected.map(item => item.upstreamModel).sort())
      expect(JSON.stringify(models)).not.toContain(fixtureKey)
      expect(JSON.stringify(models)).not.toContain(fixtureUrl)
      expect(f.directoryFetch.mock.calls.length).toBeGreaterThan(0)
      expect(f.snapshot().defaults).toEqual({ defaultTextModelId: text.id, defaultImageModelId: image.id })
      await expect(recreated.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: image.id }))
        .rejects.toThrow()
    })

  it.each(REVIEWED_GPT_TEXT_MODELS)('manually adds and persists exact %s with both configured text protocols', async upstreamModel => {
    const f = fixture()
    const facade = f.facade()
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'third-party-compatible',
      url: fixtureUrl, apiKey: fixtureKey,
    })
    const added = await facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
    expect(added.mediaKind).toBe('text')
    expect(added.textInputPolicy?.image.representation).toBe('image_url')
    await facade.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: added.id })
    await facade.upsertProviderInstallation({
      registryFingerprint, providerInstallationId: installation.id, endpointValues: { textProtocol: 'responses' },
    })
    const recreated = f.facade()
    expect((await recreated.listManagedModels()).find(item => item.id === added.id)).toMatchObject({
      isDefault: true, upstreamModel, textInputPolicy: { image: { representation: 'input_image' } },
    })
    const runtime = await f.mediaService().resolveRuntimeBinding(added.id, 'text')
    expect(runtime.endpointConfig.textProtocol).toBe('responses')
    expect(runtime.upstreamModel).toBe(upstreamModel)
    const explicitRestriction = resolveTextExecutionBinding({
      ...runtime, capabilityValues: { ...runtime.capabilityValues, supportsImageInput: false },
    })
    expect(explicitRestriction.capabilities.supportsImageInput).toBe(false)
    expect(resolveTextExecutionBinding(runtime).capabilities.supportsImageInput).toBe(true)
    expect(explicitRestriction.executionScope.evidenceScope)
      .not.toBe(resolveTextExecutionBinding(runtime).executionScope.evidenceScope)
    expect(f.directoryFetch).not.toHaveBeenCalled()
  })
})
