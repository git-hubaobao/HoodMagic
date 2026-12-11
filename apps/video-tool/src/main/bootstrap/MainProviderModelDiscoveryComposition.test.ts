import { googleGeminiProviderDefinition, googleGeminiImagePresets, googleGeminiInteractionsPresets } from '../media/registry/googleGeminiImageContract'
import { createBuiltInModelSupportDescriptors } from '../media/discovery/ModelSupportRegistry'
import { createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import { createB14PackageTestModelSupportDescriptors } from '../media/discovery/B14PackageTestModelSupportDescriptorFactory'
import { type ModelSupportDescriptor, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { ProviderConfigurationV5Catalog } from '../media/mediaConfigurationV5Contracts'
import type { ProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { createMainProviderModelDiscoveryService } from './MainProviderModelDiscoveryComposition'

const supportDescriptor = (providerDefinitionId: string, upstreamModel: string): ModelSupportDescriptor => ({
  id: `support.${providerDefinitionId}.${upstreamModel}`,
  providerDefinitionId,
  upstreamModelIds: [upstreamModel],
  modelFamily: upstreamModel,
  adapterId: 'openai.images',
  contractVersion: 1,
  mediaKind: 'image',
  capabilitySchemaId: 'capability.openai.images.v1',
  capabilityValues: { textToImage: true },
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'captured_contract',
    sourceId: `contract.${providerDefinitionId}`,
    verifiedAt: '2026-09-01T00:00:00.000Z',
    contractRevision: 'revision-1',
  },
})

const miniMaxTextDescriptor: ModelSupportDescriptor = {
  id: 'support.minimax.m3',
  providerDefinitionId: 'minimax',
  upstreamModelIds: ['MiniMax-M3'],
  modelFamily: 'MiniMax-M3',
  adapterId: 'minimax.chat-completions',
  contractVersion: 1,
  mediaKind: 'text',
  capabilitySchemaId: 'capability.minimax.chat-completions.v1',
  capabilityValues: { textToText: true },
  requiredSurfaces: ['canvas'],
  evidence: {
    sourceKind: 'official_documentation',
    sourceId: 'minimax-openai-chat-completions',
    verifiedAt: '2026-09-08T00:00:00.000Z',
    contractRevision: 'v1-chat-completions',
  },
}

const miniMaxImageDescriptor: ModelSupportDescriptor = {
  ...miniMaxTextDescriptor,
  id: 'support.minimax.image-01',
  upstreamModelIds: ['image-01'],
  modelFamily: 'image-01',
  adapterId: 'minimax.images',
  mediaKind: 'image',
  capabilitySchemaId: 'capability.minimax.images.v1',
  capabilityValues: { textToImage: true, referenceImage: false, maskedEdit: false },
  requiredSurfaces: ['chat', 'canvas'],
}

describe('createMainProviderModelDiscoveryService', () => {
  it('isolates builtin candidates by provider and publishes catalog plus discovery in one transaction', async () => {
    const catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [
        {
          id: 'profile-a',
          providerDefinitionId: 'openai-compatible',
          name: 'Provider A',
          enabled: true,
        },
      ],
      providerConnections: [
        {
          id: 'connection-a',
          providerProfileId: 'profile-a',
          slotId: 'image-generation',
          endpointSchemaId: 'endpoint.openai-compatible.v1',
          endpointConfig: {},
          credentialSchemaId: 'credential.openai-bearer.v1',
          credentialBindingId: 'binding-a',
          enabled: true,
        },
      ],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    }
    let data = {
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }
    const transact = vi.fn(async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
      data = await mutator(data)
      return data
    })
    const dataStore = {
      read: vi.fn(async () => data),
      transact,
    }
    const registry = {
      providerDefinitions: {
        get: (providerDefinitionId: string) =>
          providerDefinitionId === 'openai-compatible'
            ? {
                id: 'openai-compatible',
                connectionSlots: [
                  {
                    slotId: 'image-generation',
                    allowedAdapterIds: ['openai.images'],
                  },
                ],
              }
            : undefined,
      },
    } as unknown as ProviderCapabilityRegistry
    const service = createMainProviderModelDiscoveryService({
      getDataStore: () => dataStore as never,
      getMediaConfigurationV5Service: () =>
        ({
          listRuntimeCatalog: async () => ({
            providerConnections: [
              {
                id: 'connection-a',
                endpoint: { status: 'configured' },
                credential: { complete: true, usable: true },
              },
            ],
          }),
        }) as never,
      registry,
      modelSupportRegistry: new ModelSupportRegistry([
        supportDescriptor('openai-compatible', 'provider-a-model'),
        supportDescriptor('minimax', 'provider-b-model'),
      ]),
      createDefaultCatalog: () => catalog,
    })

    await expect(service.syncProviderModels(toProviderInstallationPublicId('profile-a'))).resolves.toMatchObject({
      state: 'succeeded',
      discoveredCount: 1,
      supportedCount: 1,
      unsupportedCount: 0,
      addedCount: 1,
    })
    expect(transact).toHaveBeenCalledTimes(1)
    expect(data.providerConfigurationV5.mediaModelConfigs).toEqual([
      expect.objectContaining({ upstreamModel: 'provider-a-model' }),
    ])
    expect(data.providerModelDiscoveryV1.models).toEqual([
      expect.objectContaining({
        providerInstallationId: toProviderInstallationPublicId('profile-a'),
        upstreamModel: 'provider-a-model',
        supported: true,
      }),
    ])
  })

  it('discovers MiniMax text and image once per URL/key scope while retaining H3 only as an unsupported candidate', async () => {
    const catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [
        {
          id: 'minimax-profile',
          providerDefinitionId: 'minimax',
          name: 'MiniMax',
          enabled: true,
        },
      ],
      providerConnections: [
        {
          id: 'minimax-text-connection',
          providerProfileId: 'minimax-profile',
          slotId: 'text-generation',
          endpointSchemaId: 'endpoint.minimax-h3.v1',
          endpointConfig: { baseUrl: 'https://relay.example.test/minimax/v1' },
          credentialSchemaId: 'credential.minimax-bearer.v1',
          credentialBindingId: 'minimax-key',
          enabled: true,
        },
        {
          id: 'minimax-image-connection',
          providerProfileId: 'minimax-profile',
          slotId: 'image-generation',
          endpointSchemaId: 'endpoint.minimax-h3.v1',
          endpointConfig: { baseUrl: 'https://relay.example.test/minimax/v1' },
          credentialSchemaId: 'credential.minimax-bearer.v1',
          credentialBindingId: 'minimax-key',
          enabled: true,
        },
      ],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    }
    let data = {
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }
    const dataStore = {
      read: vi.fn(async () => data),
      transact: vi.fn(async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
        data = await mutator(data)
        return data
      }),
    }
    const providerFetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            object: 'list',
            data: [{ id: 'MiniMax-M3' }, { id: 'image-01' }, { id: 'MiniMax-H3' }, { id: 'unadapted-model' }],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
    )
    const resolveProviderConnectionTransport = vi.fn(async () => ({
      endpoint: 'https://relay.example.test/minimax/v1',
      headers: { Authorization: 'Bearer minimax-test-key' },
    }))
    const registry = {
      providerDefinitions: {
        get: (providerDefinitionId: string) =>
          providerDefinitionId === 'minimax'
            ? {
                id: 'minimax',
                connectionSlots: [
                  {
                    slotId: 'text-generation',
                    allowedAdapterIds: ['minimax.chat-completions'],
                  },
                  {
                    slotId: 'image-generation',
                    allowedAdapterIds: ['minimax.images'],
                  },
                ],
              }
            : undefined,
      },
    } as unknown as ProviderCapabilityRegistry
    const service = createMainProviderModelDiscoveryService({
      getDataStore: () => dataStore as never,
      getMediaConfigurationV5Service: () =>
        ({
          listRuntimeCatalog: async () => ({
            providerConnections: [
              {
                id: 'minimax-text-connection',
                endpoint: { status: 'configured' },
                credential: { complete: true, usable: true },
              },
              {
                id: 'minimax-image-connection',
                endpoint: { status: 'configured' },
                credential: { complete: true, usable: true },
              },
            ],
          }),
          resolveProviderConnectionTransport,
        }) as never,
      registry,
      modelSupportRegistry: new ModelSupportRegistry([miniMaxTextDescriptor, miniMaxImageDescriptor]),
      createDefaultCatalog: () => catalog,
      providerFetch,
    })

    await expect(service.syncProviderModels(toProviderInstallationPublicId('minimax-profile'))).resolves.toMatchObject({
      state: 'succeeded',
      supportedCount: 2,
      addedCount: 2,
    })
    expect(providerFetch).toHaveBeenCalledTimes(1)
    expect(providerFetch).toHaveBeenCalledWith(
      expect.objectContaining({ href: 'https://relay.example.test/minimax/v1/models' }),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Accept: 'application/json',
          Authorization: 'Bearer minimax-test-key',
        }),
        redirect: 'error',
      }),
    )
    expect(resolveProviderConnectionTransport.mock.calls).toEqual(
      expect.arrayContaining([
        ['minimax-profile', 'minimax-text-connection', 'minimax.chat-completions'],
        ['minimax-profile', 'minimax-image-connection', 'minimax.images'],
      ]),
    )
    expect(data.providerConfigurationV5.mediaModelConfigs).toEqual([
      expect.objectContaining({
        providerConnectionId: 'minimax-text-connection',
        upstreamModel: 'MiniMax-M3',
        adapterId: 'minimax.chat-completions',
        enabled: false,
      }),
      expect.objectContaining({
        providerConnectionId: 'minimax-image-connection',
        upstreamModel: 'image-01',
        adapterId: 'minimax.images',
        enabled: false,
      }),
    ])
    expect(data.providerModelDiscoveryV1.providers).toEqual([
      expect.objectContaining({
        providerInstallationId: toProviderInstallationPublicId('minimax-profile'),
        strategy: 'hybrid',
      }),
    ])
    expect(data.providerModelDiscoveryV1.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerConnectionId: 'minimax-text-connection',
          upstreamModel: 'MiniMax-M3',
          strategy: 'hybrid',
          supported: true,
        }),
        expect.objectContaining({
          providerConnectionId: 'minimax-image-connection',
          upstreamModel: 'image-01',
          strategy: 'hybrid',
          supported: true,
        }),
        expect.objectContaining({
          providerConnectionId: 'minimax-text-connection',
          upstreamModel: 'MiniMax-H3',
          strategy: 'hybrid',
          supported: false,
        }),
        expect.objectContaining({
          providerConnectionId: 'minimax-image-connection',
          upstreamModel: 'unadapted-model',
          strategy: 'hybrid',
          supported: false,
        }),
      ]),
    )
    const h3Candidates = data.providerModelDiscoveryV1.models.filter((model) => model.upstreamModel === 'MiniMax-H3')
    expect(h3Candidates.length).toBeGreaterThan(0)
    for (const candidate of h3Candidates) {
      expect(candidate.supported).toBe(false)
      expect(candidate.modelConfigId).toBeUndefined()
    }
    expect(data.providerConfigurationV5.mediaModelConfigs.some((model) => model.mediaKind === 'video')).toBe(false)
    expect(data.providerConfigurationV5.defaults).toEqual({})
  })

  it('does not invent an Ark API-key model-list request', async () => {
    const catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [
        {
          id: 'volcengine-profile',
          providerDefinitionId: 'volcengine',
          name: 'Volcengine',
          enabled: true,
        },
      ],
      providerConnections: [
        {
          id: 'ark-connection',
          providerProfileId: 'volcengine-profile',
          slotId: 'text-generation',
          endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
          endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
          credentialSchemaId: 'credential.volcengine-ark.v1',
          credentialBindingId: 'ark-key',
          enabled: true,
        },
      ],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    }
    let data = {
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }
    const providerFetch = vi.fn()
    const resolveProviderConnectionTransport = vi.fn()
    const dataStore = {
      read: vi.fn(async () => data),
      transact: vi.fn(async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
        data = await mutator(data)
        return data
      }),
    }
    const registry = {
      providerDefinitions: {
        get: (providerDefinitionId: string) =>
          providerDefinitionId === 'volcengine'
            ? {
                id: 'volcengine',
                connectionSlots: [
                  {
                    slotId: 'text-generation',
                    allowedAdapterIds: ['volcengine.ark-chat-completions'],
                  },
                ],
              }
            : undefined,
      },
    } as unknown as ProviderCapabilityRegistry
    const arkDescriptor: ModelSupportDescriptor = {
      ...miniMaxTextDescriptor,
      id: 'support.volcengine.ark-chat',
      providerDefinitionId: 'volcengine',
      upstreamModelIds: ['ark-reviewed-model'],
      modelFamily: 'ark-reviewed-model',
      adapterId: 'volcengine.ark-chat-completions',
      mediaKind: 'text',
      capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    }
    const service = createMainProviderModelDiscoveryService({
      getDataStore: () => dataStore as never,
      getMediaConfigurationV5Service: () =>
        ({
          listRuntimeCatalog: async () => ({
            providerConnections: [
              {
                id: 'ark-connection',
                endpoint: { status: 'configured' },
                credential: { complete: true, usable: true },
              },
            ],
          }),
          resolveProviderConnectionTransport,
        }) as never,
      registry,
      modelSupportRegistry: new ModelSupportRegistry([arkDescriptor]),
      createDefaultCatalog: () => catalog,
      providerFetch,
    })

    await expect(
      service.syncProviderModels(toProviderInstallationPublicId('volcengine-profile')),
    ).resolves.toMatchObject({
      state: 'succeeded',
      discoveredCount: 1,
      supportedCount: 1,
    })
    expect(providerFetch).not.toHaveBeenCalled()
    expect(resolveProviderConnectionTransport).not.toHaveBeenCalled()
    expect(data.providerModelDiscoveryV1.providers).toEqual([
      expect.objectContaining({
        providerInstallationId: toProviderInstallationPublicId('volcengine-profile'),
        strategy: 'builtin',
      }),
    ])
    expect(data.providerModelDiscoveryV1.models).toEqual([
      expect.objectContaining({
        providerConnectionId: 'ark-connection',
        adapterId: 'volcengine.ark-chat-completions',
        upstreamModel: 'ark-reviewed-model',
        strategy: 'builtin',
        supported: true,
      }),
    ])
  })

  it('uses the audited builtin catalog for a forced B14 OpenAI text fixture without an outbound model-list request', async () => {
    const catalog: ProviderConfigurationV5Catalog = {
      version: 5,
      providerProfiles: [
        {
          id: 'b14-openai-package-profile',
          providerDefinitionId: 'openai-compatible',
          name: 'B14 package fixture OpenAI',
          enabled: true,
        },
      ],
      providerConnections: [
        {
          id: 'b14-openai-package-text-connection',
          providerProfileId: 'b14-openai-package-profile',
          slotId: 'text-generation',
          endpointSchemaId: 'endpoint.openai-compatible.v1',
          endpointConfig: { baseUrl: 'https://b14-package-test.example.test/v1' },
          credentialSchemaId: 'credential.openai-bearer.v1',
          credentialBindingId: 'b14-openai-package-key',
          enabled: true,
        },
      ],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    }
    const b14TextDescriptor = createB14PackageTestModelSupportDescriptors(true).find(
      (descriptor) => descriptor.adapterId === 'openai.chat-completions',
    )
    if (!b14TextDescriptor) throw new Error('b14_openai_text_fixture_descriptor_missing')

    let data = {
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: createDefaultProviderModelDiscoveryV1(),
    }
    const providerFetch = vi.fn()
    const resolveProviderConnectionTransport = vi.fn()
    const dataStore = {
      read: vi.fn(async () => data),
      transact: vi.fn(async (mutator: (current: typeof data) => typeof data | Promise<typeof data>) => {
        data = await mutator(data)
        return data
      }),
    }
    const registry = {
      providerDefinitions: {
        get: (providerDefinitionId: string) =>
          providerDefinitionId === 'openai-compatible'
            ? {
                id: 'openai-compatible',
                connectionSlots: [
                  {
                    slotId: 'text-generation',
                    allowedAdapterIds: ['openai.chat-completions'],
                  },
                ],
              }
            : undefined,
      },
    } as unknown as ProviderCapabilityRegistry
    const service = createMainProviderModelDiscoveryService({
      getDataStore: () => dataStore as never,
      getMediaConfigurationV5Service: () =>
        ({
          listRuntimeCatalog: async () => ({
            providerConnections: [
              {
                id: 'b14-openai-package-text-connection',
                endpoint: { status: 'configured' },
                credential: { complete: true, usable: true },
              },
            ],
          }),
          resolveProviderConnectionTransport,
        }) as never,
      registry,
      modelSupportRegistry: new ModelSupportRegistry([b14TextDescriptor]),
      createDefaultCatalog: () => catalog,
      providerFetch,
      forceBuiltinModelListAdapterIds: ['openai.chat-completions'],
    })

    await expect(
      service.syncProviderModels(toProviderInstallationPublicId('b14-openai-package-profile')),
    ).resolves.toMatchObject({
      state: 'succeeded',
      discoveredCount: 1,
      supportedCount: 1,
      unsupportedCount: 0,
      addedCount: 1,
    })
    expect(providerFetch).not.toHaveBeenCalled()
    expect(resolveProviderConnectionTransport).not.toHaveBeenCalled()
    expect(data.providerConfigurationV5.mediaModelConfigs).toEqual([
      expect.objectContaining({
        providerConnectionId: 'b14-openai-package-text-connection',
        adapterId: 'openai.chat-completions',
        upstreamModel: 'b14-package-test-text-v1',
        mediaKind: 'text',
        enabled: false,
      }),
    ])
    expect(data.providerModelDiscoveryV1.providers).toEqual([
      expect.objectContaining({
        providerInstallationId: toProviderInstallationPublicId('b14-openai-package-profile'),
        strategy: 'builtin',
      }),
    ])
    expect(data.providerModelDiscoveryV1.models).toEqual([
      expect.objectContaining({
        providerConnectionId: 'b14-openai-package-text-connection',
        adapterId: 'openai.chat-completions',
        upstreamModel: 'b14-package-test-text-v1',
        strategy: 'builtin',
        supported: true,
      }),
    ])
  })
})


it('discovers one Google model directory for both protocols, preferring generateContent without losing Lite',async()=>{
  const catalog:ProviderConfigurationV5Catalog={version:5,providerProfiles:[{id:'google-profile',providerDefinitionId:'google',name:'Google',enabled:true}],providerConnections:[{id:'google-connection',providerProfileId:'google-profile',slotId:'image-generation',endpointSchemaId:'endpoint.google-gemini.v1',endpointConfig:{baseUrl:'https://generativelanguage.googleapis.com'},credentialSchemaId:'credential.google-api-key.v1',credentialBindingId:'key',enabled:true}],mediaModelConfigs:[],retiredModelBindings:[],defaults:{}}
  let data={providerConfigurationV5:catalog,providerModelDiscoveryV1:createDefaultProviderModelDiscoveryV1()}
  const store={read:async()=>data,transact:async(mutator:(value:typeof data)=>typeof data|Promise<typeof data>)=>{data=await mutator(data);return data}}
  const fetch=vi.fn(async(input)=>{expect(String(input)).toContain('/v1beta/models');return Response.json({models:[{name:'models/gemini-3.1-flash-image'},{name:'models/gemini-3.1-flash-lite-image'},{name:'models/gemini-3.1-flash-image-preview'}]})})
  const support=new ModelSupportRegistry(createBuiltInModelSupportDescriptors([...googleGeminiImagePresets(),...googleGeminiInteractionsPresets()]))
  const service=createMainProviderModelDiscoveryService({getDataStore:()=>store as never,getMediaConfigurationV5Service:()=>({listRuntimeCatalog:async()=>({providerConnections:[{id:'google-connection',endpoint:{status:'configured'},credential:{complete:true,usable:true}}]}),resolveProviderConnectionTransport:async()=>({endpoint:'https://generativelanguage.googleapis.com',headers:{'x-goog-api-key':'synthetic'}})}) as never,registry:{providerDefinitions:{get:()=>googleGeminiProviderDefinition}} as unknown as ProviderCapabilityRegistry,modelSupportRegistry:support,createDefaultCatalog:()=>catalog,providerFetch:fetch})
  const result=await service.syncProviderModels(toProviderInstallationPublicId('google-profile'))
  expect(result.state).toBe('succeeded')
  expect(fetch).toHaveBeenCalledTimes(1)
  const models=data.providerConfigurationV5.mediaModelConfigs
  expect(models.find(model=>model.upstreamModel==='gemini-3.1-flash-image')?.adapterId).toBe('google.gemini-images')
  expect(models.find(model=>model.upstreamModel==='gemini-3.1-flash-lite-image')?.adapterId).toBe('google.gemini-interactions')
  expect(models.filter(model=>model.upstreamModel==='gemini-3.1-flash-image')).toHaveLength(1)
  expect(models.some(model=>model.upstreamModel==='gemini-3.1-flash-image-preview')).toBe(false)
  expect(support.matchRuntime({providerDefinitionId:'google',upstreamModel:'gemini-3.1-flash-image',adapterId:'google.gemini-interactions'})?.adapterId).toBe('google.gemini-interactions')
})
