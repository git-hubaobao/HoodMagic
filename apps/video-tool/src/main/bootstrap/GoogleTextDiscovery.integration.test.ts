import { describe, expect, it, vi } from 'vitest'
import { createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { createMainProviderModelDiscoveryService } from './MainProviderModelDiscoveryComposition'
import { createBuiltInProviderCapabilityRegistry } from '../media/registry/builtInProviderCapabilityRegistry'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { ProviderConfigurationV5Catalog } from '../media/mediaConfigurationV5Contracts'
import { GOOGLE_TEXT_MODELS } from '../media/registry/googleNativeTextContract'

describe('Google official text discovery admission', () => {
  it('uses native models list, admits reviewed text only, and persists protocol identities without generation', async () => {
    const registry = createBuiltInProviderCapabilityRegistry()
    const catalog: ProviderConfigurationV5Catalog = {
      version: 5, providerProfiles: [{ id: 'google-text-profile', providerDefinitionId: 'google', name: 'Google', enabled: true }],
      providerConnections: [{
        id: 'google-text-connection', providerProfileId: 'google-text-profile', slotId: 'text-generation',
        endpointSchemaId: 'endpoint.google-gemini.v1', endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com' },
        credentialSchemaId: 'credential.google-api-key.v1', credentialBindingId: 'synthetic-key', enabled: true,
      }], mediaModelConfigs: [], retiredModelBindings: [], defaults: {},
    }
    let data = { providerConfigurationV5: catalog, providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1() }
    const store = { read: async () => data, transact: async (mutate: (value: typeof data) => typeof data | Promise<typeof data>) => { data = await mutate(data); return data } }
    const providerFetch = vi.fn(async (url: URL | RequestInfo, init?: RequestInit) => {
      expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000')
      expect(init?.method).toBe('GET')
      return Response.json({ models: [...GOOGLE_TEXT_MODELS, 'gemini-unreviewed', 'gemini-3.1-flash-image'].map(model => ({ name: 'models/' + model })) })
    })
    const transport = vi.fn(async (_profile: string, _connection: string, adapterId: string) => {
      expect(adapterId).toBe('google.gemini-text')
      return { endpoint: 'https://generativelanguage.googleapis.com', headers: { 'x-goog-api-key': 'synthetic-fixture-only' } }
    })
    const service = createMainProviderModelDiscoveryService({
      registry, modelSupportRegistry: new ModelSupportRegistry(createBuiltInModelSupportDescriptors(registry.modelPresets.list())),
      getDataStore: () => store as never, createDefaultCatalog: () => catalog, providerFetch,
      getMediaConfigurationV5Service: () => ({
        listRuntimeCatalog: async () => ({ providerConnections: [{ id: 'google-text-connection', endpoint: { status: 'configured' }, credential: { complete: true, usable: true } }] }),
        resolveProviderConnectionTransport: transport,
      }) as never,
    })
    const result = await service.syncProviderModels(toProviderInstallationPublicId('google-text-profile'))
    expect(result.state).toBe('succeeded')
    expect(providerFetch).toHaveBeenCalledTimes(1)
    expect(data.providerConfigurationV5.mediaModelConfigs.map(model => model.upstreamModel).sort()).toEqual([...GOOGLE_TEXT_MODELS].sort())
    expect(data.providerConfigurationV5.mediaModelConfigs.every(model => model.adapterId === 'google.gemini-text' && model.mediaKind === 'text' && !model.enabled)).toBe(true)
    expect(JSON.stringify(data)).not.toContain('synthetic-fixture-only')
    expect(data.providerModelDiscoveryV1.models.find(model => model.upstreamModel === 'gemini-unreviewed')?.supported).toBe(false)
    expect(data.providerModelDiscoveryV1.models.find(model => model.upstreamModel === 'gemini-3.1-flash-image')).toBeUndefined()
  })
})
