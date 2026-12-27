import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderModelDiscoveryV1,
  type ProviderModelDiscoveryV1,
} from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderConfigurationV5Catalog } from '../mediaConfigurationV5Contracts'
import { type ModelSupportDescriptor, ModelSupportRegistry } from './ModelSupportRegistry'
import {
  createBuiltinProviderModelDiscoveryAdapter,
  createHybridProviderModelDiscoveryAdapter,
  type ProviderModelDiscoveryAdapter,
  type ProviderModelDiscoveryCandidate,
  ProviderModelDiscoveryAdapterRegistry,
} from './ProviderModelDiscoveryAdapterRegistry'
import {
  type ProviderInstallationDiscoveryTarget,
  type ProviderModelDiscoveryPersistence,
  ProviderModelDiscoveryService,
} from './ProviderModelDiscoveryService'

const descriptor: ModelSupportDescriptor = {
  id: 'support.seedance',
  providerDefinitionId: 'volcengine',
  upstreamModelIds: ['doubao-seedance-2-0-260128'],
  modelFamily: 'seedance-2.0',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  mediaKind: 'video',
  capabilitySchemaId: 'capability.volcengine.seedance.v1',
  capabilityValues: { supportedResolutions: ['720p'] },
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'official_documentation',
    sourceId: 'volcengine-seedance-docs',
    verifiedAt: '2026-08-01T00:00:00.000Z',
    contractRevision: '2026-08-01',
  },
}

const openAiTextDescriptor: ModelSupportDescriptor = {
  ...descriptor,
  id: 'support.openai.text',
  providerDefinitionId: 'openai-compatible',
  upstreamModelIds: ['gpt-5.5'],
  modelFamily: 'gpt-5.5',
  adapterId: 'openai.chat-completions',
  mediaKind: 'text',
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  capabilityValues: { textToText: true },
}

const openAiImageDescriptor: ModelSupportDescriptor = {
  ...descriptor,
  id: 'support.openai.image',
  providerDefinitionId: 'openai-compatible',
  upstreamModelIds: ['gpt-image-2'],
  modelFamily: 'gpt-image-2',
  adapterId: 'openai.images',
  mediaKind: 'image',
  capabilitySchemaId: 'capability.openai.images.v1',
  capabilityValues: { textToImage: true },
}

const miniMaxH3Descriptor: ModelSupportDescriptor = {
  ...descriptor,
  id: 'support.minimax.h3',
  providerDefinitionId: 'minimax',
  upstreamModelIds: ['MiniMax-H3'],
  modelFamily: 'MiniMax-H3',
  adapterId: 'minimax.h3',
  mediaKind: 'video',
  capabilitySchemaId: 'capability.minimax.h3.v1',
  capabilityValues: { supportedResolutions: ['768p', '2k'] },
}

const emptyCatalog = (): ProviderConfigurationV5Catalog => ({
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
})

const target = (): ProviderInstallationDiscoveryTarget => ({
  providerInstallationId: 'installation-1',
  providerProfile: {
    id: 'profile-1',
    providerDefinitionId: 'volcengine',
    name: 'Volcengine',
    enabled: true,
  },
  connections: [
    {
      connection: {
        id: 'connection-1',
        providerProfileId: 'profile-1',
        slotId: 'video-generation',
        endpointSchemaId: 'endpoint.volcengine-ark.v1',
        endpointConfig: { region: 'cn-beijing' },
        credentialSchemaId: 'credential.volcengine-ark.v1',
        credentialBindingId: 'credential-1',
        enabled: true,
      },
      discoveryAdapterId: 'builtin.volcengine.video',
      generationAdapterIds: ['volcengine.seedance'],
      endpointConfigured: true,
      credentialConfigured: true,
    },
  ],
})

const targetWithTwoConnections = (): ProviderInstallationDiscoveryTarget => {
  const initial = target()
  const [firstConnection] = initial.connections
  if (!firstConnection) throw new Error('The discovery fixture requires a connection.')
  return {
    ...initial,
    connections: [
      firstConnection,
      {
        ...firstConnection,
        connection: {
          ...firstConnection.connection,
          id: 'connection-2',
          credentialBindingId: 'credential-2',
        },
      },
    ],
  }
}

const memoryPersistence = (
  catalog: ProviderConfigurationV5Catalog = emptyCatalog(),
  discovery: ProviderModelDiscoveryV1 = createDefaultProviderModelDiscoveryV1(),
  discoveryTarget: ProviderInstallationDiscoveryTarget = target(),
): ProviderModelDiscoveryPersistence & {
  snapshot: () => { catalog: ProviderConfigurationV5Catalog; discovery: ProviderModelDiscoveryV1 }
} => {
  const completeCatalog: ProviderConfigurationV5Catalog = {
    ...catalog,
    providerProfiles: catalog.providerProfiles.some((profile) => profile.id === discoveryTarget.providerProfile.id)
      ? catalog.providerProfiles
      : [...catalog.providerProfiles, discoveryTarget.providerProfile],
    providerConnections: catalog.providerConnections.some(
      (connection) => connection.id === discoveryTarget.connections[0]?.connection.id,
    )
      ? catalog.providerConnections
      : [...catalog.providerConnections, ...discoveryTarget.connections.map((connection) => connection.connection)],
  }
  let current = { catalog: completeCatalog, discovery }
  return {
    async read() {
      return current.discovery
    },
    async transact(mutator) {
      current = await mutator(current)
      return current
    },
    snapshot: () => current,
  }
}

const serviceFor = (
  adapters: readonly ProviderModelDiscoveryAdapter[],
  persistence = memoryPersistence(),
  resolveTarget: () => Promise<ProviderInstallationDiscoveryTarget | undefined> = async () => target(),
  supportDescriptors: readonly ModelSupportDescriptor[] = [descriptor],
) => {
  let id = 0
  const service = new ProviderModelDiscoveryService({
    installationResolver: { resolve: async () => resolveTarget() },
    discoveryAdapters: new ProviderModelDiscoveryAdapterRegistry(adapters),
    supportRegistry: new ModelSupportRegistry(supportDescriptors),
    persistence,
    createModelConfigId: () => `model-config-${++id}`,
    now: () => '2026-09-04T00:00:00.000Z',
  })
  return { service, persistence }
}

describe('MiniMax explicit protocol candidates', () => {
  it('previews and saves separate same-model contracts without duplicate identities or changing defaults', async () => {
    const initial = target(), first = initial.connections[0]!
    const adapterIds = ['minimax.chat-completions', 'minimax.responses', 'minimax.anthropic']
    const miniTarget: ProviderInstallationDiscoveryTarget = { ...initial,
      providerProfile: { ...initial.providerProfile, providerDefinitionId: 'minimax', name: 'MiniMax' },
      connections: [{ ...first, generationAdapterIds: adapterIds, connection: {
        ...first.connection, slotId: 'text-generation', endpointSchemaId: 'endpoint.minimax-h3.v1',
        endpointConfig: { baseUrl: 'https://api.minimax.cn' }, credentialSchemaId: 'credential.minimax-bearer.v1',
      } }],
    }
    const descriptors: ModelSupportDescriptor[] = adapterIds.map(adapterId => ({ ...openAiTextDescriptor,
      id: 'support.' + adapterId, providerDefinitionId: 'minimax', upstreamModelIds: ['MiniMax-M3'],
      modelFamily: 'MiniMax-M3', adapterId, requiredSurfaces: ['canvas'],
      capabilitySchemaId: adapterId === 'minimax.responses' ? 'capability.minimax.responses.v1' : 'capability.minimax.chat-completions.v1',
      capabilityValues: { textToText: true, protocol: adapterId === 'minimax.responses' ? 'responses' : 'chat-completions',
        tokenParameter: adapterId === 'minimax.responses' ? 'max_output_tokens' : 'max_tokens' },
    }))
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), miniTarget)
    const { service } = serviceFor([builtin([{ upstreamModel: 'MiniMax-M3', displayLabel: 'MiniMax-M3' }])],
      persistence, async () => miniTarget, descriptors)
    const preview = await service.previewProviderModels('installation-1')
    expect(preview.items.map(item => item.protocolLabel).sort()).toEqual(['Anthropic Messages', 'Chat Completions', 'Responses'])
    expect(preview.items.map(item => item.displayName).sort()).toEqual([
      'MiniMax-M3 · Anthropic Messages', 'MiniMax-M3 · Chat Completions', 'MiniMax-M3 · Responses',
    ])
    expect(preview.items.every(item => item.supportState === 'supported')).toBe(true)
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
    const selected = preview.items.filter(item => !item.displayName.endsWith('Chat Completions')).map(item => item.id)
    expect(await service.addSelectedProviderModels('installation-1', preview.previewToken, selected)).toBe(2)
    expect(await service.addSelectedProviderModels('installation-1', preview.previewToken, selected)).toBe(2)
    expect(persistence.snapshot().catalog.mediaModelConfigs.map(item => item.adapterId).sort()).toEqual(['minimax.anthropic', 'minimax.responses'])
    expect(persistence.snapshot().catalog.defaults).toEqual({})
  })
})

const builtin = (models = [{ upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Seedance 2.0' }]) =>
  createBuiltinProviderModelDiscoveryAdapter('builtin.volcengine.video', models)

const remote = (
  models: readonly ProviderModelDiscoveryCandidate[] = [{ upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Seedance 2.0' }],
): ProviderModelDiscoveryAdapter => ({
  id: 'builtin.volcengine.video',
  async discover() {
    return { strategy: 'remote', remoteDirectoryComplete: true, models }
  },
})

const legacyHoodMagicSeedanceFastCapabilities = {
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
} as const satisfies ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues']

const restoredHoodMagicSeedanceFastCapabilities = {
  supportedResolutions: ['480p', '720p'],
  supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  durationMin: 4,
  durationMax: 15,
  allowSmartDuration: true,
  supportsAudio: true,
  supportsWebSearch: true,
  supportsLastFrame: true,
  supportsOmniReference: true,
  supportsFirstFrame: true,
  supportsFirstLastFrame: true,
} as const satisfies ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues']

const hoodMagicSeedanceFastDescriptor: ModelSupportDescriptor = {
  id: 'support.hoodmagic.seedance-2.0-fast',
  providerDefinitionId: 'hoodmagic',
  upstreamModelIds: ['doubao-seedance-2-0-fast-260128'],
  modelFamily: 'seedance-2.0-fast',
  adapterId: 'hoodmagic.seedance',
  contractVersion: 1,
  mediaKind: 'video',
  capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
  capabilityValues: restoredHoodMagicSeedanceFastCapabilities,
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'captured_contract',
    sourceId: 'hoodmagic-seedance-fast-contract',
    verifiedAt: '2026-09-08T00:00:00.000Z',
    contractRevision: 'hoodmagic_seedance_fast_v1',
  },
}

const legacyHoodMagicSeedanceFastCatalog = (
  capabilityValues: ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues'] = legacyHoodMagicSeedanceFastCapabilities,
): ProviderConfigurationV5Catalog => ({
  ...emptyCatalog(),
  providerProfiles: [
    {
      id: 'v5-profile:hoodmagic-profile:hoodmagic',
      providerDefinitionId: 'hoodmagic',
      name: 'HoodMagic',
      enabled: true,
    },
  ],
  providerConnections: [
    {
      id: 'v5-connection:hoodmagic-profile:hoodmagic:video-generation',
      providerProfileId: 'v5-profile:hoodmagic-profile:hoodmagic',
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
      endpointConfig: { baseUrl: 'https://provider.example.test/v1' },
      credentialSchemaId: 'credential.hoodmagic-bearer.v1',
      credentialBindingId: 'v5-credential-binding:v5-connection:hoodmagic-profile:hoodmagic:video-generation',
      enabled: true,
    },
  ],
  mediaModelConfigs: [
    {
      id: 'model-config-retained',
      providerConnectionId: 'v5-connection:hoodmagic-profile:hoodmagic:video-generation',
      mediaKind: 'video',
      label: 'My retained Fast label',
      upstreamModel: 'doubao-seedance-2-0-fast-260128',
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
      capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
      capabilityValues,
      enabled: false,
    },
  ],
  defaults: { defaultVideoModelId: 'model-config-retained' },
})

const legacyOpenAiImageCapabilities = {
  textToImage: true,
  referenceImage: true,
  maskedEdit: true,
} as const satisfies ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues']

const imageSizingDescriptor: ModelSupportDescriptor = {
  id: 'support.openai-compatible.gpt-image-2.sizing',
  providerDefinitionId: 'openai-compatible',
  upstreamModelIds: ['gpt-image-2'],
  modelFamily: 'gpt-image-2',
  adapterId: 'openai.images',
  contractVersion: 1,
  mediaKind: 'image',
  capabilitySchemaId: 'capability.openai.images.v1',
  capabilityValues: {
    textToImage: true,
    referenceImage: true,
    maskedEdit: true,
    supportedSizes: ['1024x1024', '1536x2048', '2880x3840'],
    defaultSize2k: '1536x2048',
    defaultSize4k: '2880x3840',
  },
  requiredSurfaces: ['chat', 'canvas'],
  evidence: {
    sourceKind: 'captured_contract',
    sourceId: 'openai-compatible-images-sizing-contract',
    verifiedAt: '2026-09-08T00:00:00.000Z',
    contractRevision: 'openai_images_sizing_v1',
  },
}

const legacyOpenAiImageCatalog = (
  capabilityValues: ProviderConfigurationV5Catalog['mediaModelConfigs'][number]['capabilityValues'] = legacyOpenAiImageCapabilities,
): ProviderConfigurationV5Catalog => ({
  ...emptyCatalog(),
  providerProfiles: [
    {
      id: 'v5-profile:openai-compatible-profile:openai-compatible',
      providerDefinitionId: 'openai-compatible',
      name: 'OpenAI compatible',
      enabled: true,
    },
  ],
  providerConnections: [
    {
      id: 'v5-connection:openai-compatible-profile:openai-compatible:image-generation',
      providerProfileId: 'v5-profile:openai-compatible-profile:openai-compatible',
      slotId: 'image-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://provider.example.test/v1' },
      credentialSchemaId: 'credential.openai-bearer.v1',
      credentialBindingId:
        'v5-credential-binding:v5-connection:openai-compatible-profile:openai-compatible:image-generation',
      enabled: true,
    },
  ],
  mediaModelConfigs: [
    {
      id: 'image-model-config-retained',
      providerConnectionId: 'v5-connection:openai-compatible-profile:openai-compatible:image-generation',
      mediaKind: 'image',
      label: 'My retained image label',
      upstreamModel: 'gpt-image-2',
      adapterId: 'openai.images',
      contractVersion: 1,
      capabilitySchemaId: 'capability.openai.images.v1',
      capabilityValues,
      enabled: false,
    },
  ],
  defaults: { defaultImageModelId: 'image-model-config-retained' },
})

describe('ProviderModelDiscoveryService', () => {
  it('keeps retired HoodMagic Seedance Fast snapshots unchanged during reconciliation', async () => {
    const persistence = memoryPersistence(legacyHoodMagicSeedanceFastCatalog())
    const { service } = serviceFor([], persistence, async () => target(), [hoodMagicSeedanceFastDescriptor])
    const reconcile = (
      service as typeof service & {
        reconcileKnownLegacyCapabilities(): Promise<Readonly<{ updatedCount: number }>>
      }
    ).reconcileKnownLegacyCapabilities

    await expect(reconcile.call(service)).resolves.toEqual({ updatedCount: 0 })

    const catalog = persistence.snapshot().catalog
    expect(catalog.defaults).toEqual({ defaultVideoModelId: 'model-config-retained' })
    expect(
      catalog.providerConnections.find(
        (connection) => connection.id === 'v5-connection:hoodmagic-profile:hoodmagic:video-generation',
      ),
    ).toEqual(
      expect.objectContaining({
        credentialBindingId: 'v5-credential-binding:v5-connection:hoodmagic-profile:hoodmagic:video-generation',
        enabled: true,
      }),
    )
    expect(catalog.mediaModelConfigs.find((model) => model.id === 'model-config-retained')).toEqual(
      expect.objectContaining({
        id: 'model-config-retained',
        providerConnectionId: 'v5-connection:hoodmagic-profile:hoodmagic:video-generation',
        label: 'My retained Fast label',
        enabled: false,
        capabilityValues: legacyHoodMagicSeedanceFastCapabilities,
      }),
    )
  })

  it('is idempotent when declining retired HoodMagic Seedance Fast reconciliation', async () => {
    const persistence = memoryPersistence(legacyHoodMagicSeedanceFastCatalog())
    const { service } = serviceFor([], persistence, async () => target(), [hoodMagicSeedanceFastDescriptor])
    const reconcile = (
      service as typeof service & {
        reconcileKnownLegacyCapabilities(): Promise<Readonly<{ updatedCount: number }>>
      }
    ).reconcileKnownLegacyCapabilities

    await expect(reconcile.call(service)).resolves.toEqual({ updatedCount: 0 })
    const afterFirstRun = structuredClone(persistence.snapshot().catalog)

    await expect(reconcile.call(service)).resolves.toEqual({ updatedCount: 0 })
    expect(persistence.snapshot().catalog).toEqual(afterFirstRun)
  })

  it('does not broaden an unrecognized custom HoodMagic Seedance capability snapshot', async () => {
    const customCapabilities = {
      ...legacyHoodMagicSeedanceFastCapabilities,
      supportedRatios: ['adaptive', '1:1'],
    }
    const persistence = memoryPersistence(legacyHoodMagicSeedanceFastCatalog(customCapabilities))
    const { service } = serviceFor([], persistence, async () => target(), [hoodMagicSeedanceFastDescriptor])
    const reconcile = (
      service as typeof service & {
        reconcileKnownLegacyCapabilities(): Promise<Readonly<{ updatedCount: number }>>
      }
    ).reconcileKnownLegacyCapabilities

    await expect(reconcile.call(service)).resolves.toEqual({ updatedCount: 0 })
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.capabilityValues).toEqual(customCapabilities)
  })

  it('does not migrate matching legacy values on a separate custom HoodMagic connection', async () => {
    const knownCatalog = legacyHoodMagicSeedanceFastCatalog()
    const knownConnection = knownCatalog.providerConnections[0]
    const knownModel = knownCatalog.mediaModelConfigs[0]
    if (!knownConnection || !knownModel)
      throw new Error('The legacy fixture requires a HoodMagic model and connection.')
    const customCapabilityValues = structuredClone(legacyHoodMagicSeedanceFastCapabilities)
    const customConnection = {
      ...knownConnection,
      id: 'custom-hoodmagic-video-connection',
      credentialBindingId: 'custom-hoodmagic-credential-binding',
    }
    const customModel = {
      ...knownModel,
      id: 'custom-hoodmagic-fast-model-config',
      providerConnectionId: customConnection.id,
      label: 'Custom connection policy',
      enabled: true,
      capabilityValues: customCapabilityValues,
    }
    const persistence = memoryPersistence({
      ...knownCatalog,
      providerConnections: [...knownCatalog.providerConnections, customConnection],
      mediaModelConfigs: [...knownCatalog.mediaModelConfigs, customModel],
    })
    const { service } = serviceFor([], persistence, async () => target(), [hoodMagicSeedanceFastDescriptor])

    await expect(service.reconcileKnownLegacyCapabilities()).resolves.toEqual({ updatedCount: 0 })
    expect(
      persistence.snapshot().catalog.mediaModelConfigs.find((model) => model.id === 'model-config-retained')
        ?.capabilityValues,
    ).toEqual(legacyHoodMagicSeedanceFastCapabilities)
    expect(persistence.snapshot().catalog.mediaModelConfigs.find((model) => model.id === customModel.id)).toEqual(
      customModel,
    )
  })

  it('does not bypass custom HoodMagic connection protection during a later model sync', async () => {
    const knownCatalog = legacyHoodMagicSeedanceFastCatalog()
    const knownProfile = knownCatalog.providerProfiles[0]
    const knownConnection = knownCatalog.providerConnections[0]
    const knownModel = knownCatalog.mediaModelConfigs[0]
    if (!knownProfile || !knownConnection || !knownModel)
      throw new Error('The legacy fixture requires a HoodMagic profile, connection, and model.')

    const customProfile = {
      ...knownProfile,
      id: 'custom-hoodmagic-profile',
      name: 'Custom HoodMagic',
    }
    const customConnection = {
      ...knownConnection,
      id: 'custom-hoodmagic-video-connection',
      providerProfileId: customProfile.id,
      credentialBindingId: 'custom-hoodmagic-credential-binding',
    }
    const customModel = {
      ...knownModel,
      id: 'custom-hoodmagic-fast-model-config',
      providerConnectionId: customConnection.id,
      label: 'Custom connection policy',
      enabled: true,
    }
    const customTarget: ProviderInstallationDiscoveryTarget = {
      providerInstallationId: 'custom-installation',
      providerProfile: customProfile,
      connections: [
        {
          connection: customConnection,
          discoveryAdapterId: 'custom.hoodmagic.video',
          generationAdapterIds: ['hoodmagic.seedance'],
          endpointConfigured: true,
          credentialConfigured: true,
        },
      ],
    }
    const persistence = memoryPersistence(
      {
        ...emptyCatalog(),
        providerProfiles: [customProfile],
        providerConnections: [customConnection],
        mediaModelConfigs: [customModel],
      },
      createDefaultProviderModelDiscoveryV1(),
      customTarget,
    )
    const { service } = serviceFor(
      [
        createBuiltinProviderModelDiscoveryAdapter('custom.hoodmagic.video', [
          {
            upstreamModel: 'doubao-seedance-2-0-fast-260128',
            displayLabel: 'Provider-managed Fast label',
          },
        ]),
      ],
      persistence,
      async () => customTarget,
      [hoodMagicSeedanceFastDescriptor],
    )

    await expect(service.syncProviderModels('custom-installation')).resolves.toMatchObject({
      updatedCount: 0,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs.find((model) => model.id === customModel.id)).toEqual(
      customModel,
    )
  })

  it('does not repair either retired known or custom connection snapshots', async () => {
    const knownCatalog = legacyHoodMagicSeedanceFastCatalog()
    const profile = knownCatalog.providerProfiles[0]
    const knownConnection = knownCatalog.providerConnections[0]
    const knownModel = knownCatalog.mediaModelConfigs[0]
    if (!profile || !knownConnection || !knownModel)
      throw new Error('The legacy fixture requires a HoodMagic profile, connection, and model.')

    const customConnection = {
      ...knownConnection,
      id: 'custom-hoodmagic-video-connection',
      credentialBindingId: 'custom-hoodmagic-credential-binding',
    }
    const customModel = {
      ...knownModel,
      id: 'custom-hoodmagic-fast-model-config',
      providerConnectionId: customConnection.id,
      label: 'Custom exact-old snapshot',
      enabled: true,
    }
    const syncTarget: ProviderInstallationDiscoveryTarget = {
      providerInstallationId: 'known-installation',
      providerProfile: profile,
      connections: [
        {
          connection: knownConnection,
          discoveryAdapterId: 'builtin.hoodmagic.known',
          generationAdapterIds: ['hoodmagic.seedance'],
          endpointConfigured: true,
          credentialConfigured: true,
        },
        {
          connection: customConnection,
          discoveryAdapterId: 'builtin.hoodmagic.custom',
          generationAdapterIds: ['hoodmagic.seedance'],
          endpointConfigured: true,
          credentialConfigured: true,
        },
      ],
    }
    const persistence = memoryPersistence(
      {
        ...knownCatalog,
        providerConnections: [...knownCatalog.providerConnections, customConnection],
        mediaModelConfigs: [...knownCatalog.mediaModelConfigs, customModel],
      },
      createDefaultProviderModelDiscoveryV1(),
      syncTarget,
    )
    const models = [
      {
        upstreamModel: 'doubao-seedance-2-0-fast-260128',
        displayLabel: 'Provider-managed Fast label',
      },
    ]
    const { service } = serviceFor(
      [
        createBuiltinProviderModelDiscoveryAdapter('builtin.hoodmagic.known', models),
        createBuiltinProviderModelDiscoveryAdapter('builtin.hoodmagic.custom', models),
      ],
      persistence,
      async () => syncTarget,
      [hoodMagicSeedanceFastDescriptor],
    )

    await expect(service.syncProviderModels('known-installation')).resolves.toMatchObject({
      updatedCount: 0,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: knownModel.id,
          capabilityValues: legacyHoodMagicSeedanceFastCapabilities,
        }),
        customModel,
      ]),
    )
  })

  it('does not reactivate the retired Fast snapshot during a later model sync', async () => {
    const catalog = legacyHoodMagicSeedanceFastCatalog()
    const profile = catalog.providerProfiles[0]
    const connection = catalog.providerConnections[0]
    if (!profile || !connection) throw new Error('The legacy fixture requires a HoodMagic profile and connection.')
    const syncTarget: ProviderInstallationDiscoveryTarget = {
      providerInstallationId: 'known-installation',
      providerProfile: profile,
      connections: [
        {
          connection,
          discoveryAdapterId: 'builtin.hoodmagic.video',
          generationAdapterIds: ['hoodmagic.seedance'],
          endpointConfigured: true,
          credentialConfigured: true,
        },
      ],
    }
    const persistence = memoryPersistence(catalog, createDefaultProviderModelDiscoveryV1(), syncTarget)
    const { service } = serviceFor(
      [
        createBuiltinProviderModelDiscoveryAdapter('builtin.hoodmagic.video', [
          {
            upstreamModel: 'doubao-seedance-2-0-fast-260128',
            displayLabel: 'Provider-managed Fast label',
          },
        ]),
      ],
      persistence,
      async () => syncTarget,
      [hoodMagicSeedanceFastDescriptor],
    )

    await expect(service.syncProviderModels('known-installation')).resolves.toMatchObject({
      updatedCount: 0,
    })
    expect(
      persistence.snapshot().catalog.mediaModelConfigs.find((model) => model.id === 'model-config-retained'),
    ).toEqual(
      expect.objectContaining({
        id: 'model-config-retained',
        label: 'My retained Fast label',
        enabled: false,
        capabilityValues: legacyHoodMagicSeedanceFastCapabilities,
      }),
    )
    expect(persistence.snapshot().catalog.defaults).toEqual({ defaultVideoModelId: 'model-config-retained' })
  })

  it('does not attempt an atomic rewrite for a retired snapshot', async () => {
    const initialCatalog = legacyHoodMagicSeedanceFastCatalog()
    const initialDiscovery = createDefaultProviderModelDiscoveryV1()
    const persistence: ReturnType<typeof memoryPersistence> = {
      async read() {
        return initialDiscovery
      },
      async transact(mutator) {
        await mutator({ catalog: initialCatalog, discovery: initialDiscovery })
        throw new Error('atomic reconciliation write failed')
      },
      snapshot: () => ({ catalog: initialCatalog, discovery: initialDiscovery }),
    }
    const { service } = serviceFor([], persistence, async () => target(), [hoodMagicSeedanceFastDescriptor])
    const reconcile = (
      service as typeof service & {
        reconcileKnownLegacyCapabilities(): Promise<Readonly<{ updatedCount: number }>>
      }
    ).reconcileKnownLegacyCapabilities

    await expect(reconcile.call(service)).resolves.toEqual({ updatedCount: 0 })
    expect(initialCatalog.mediaModelConfigs[0]?.capabilityValues).toEqual(legacyHoodMagicSeedanceFastCapabilities)
    expect(initialDiscovery).toEqual(createDefaultProviderModelDiscoveryV1())
  })

  it('rehydrates only the exact legacy built-in image snapshot from its reviewed sizing descriptor', async () => {
    const persistence = memoryPersistence(legacyOpenAiImageCatalog())
    const { service } = serviceFor([], persistence, async () => target(), [imageSizingDescriptor])

    await expect(service.reconcileKnownLegacyCapabilities()).resolves.toEqual({ updatedCount: 1 })

    const model = persistence
      .snapshot()
      .catalog.mediaModelConfigs.find((candidate) => candidate.id === 'image-model-config-retained')
    expect(model).toEqual(
      expect.objectContaining({
        id: 'image-model-config-retained',
        providerConnectionId: 'v5-connection:openai-compatible-profile:openai-compatible:image-generation',
        label: 'My retained image label',
        enabled: false,
        capabilityValues: imageSizingDescriptor.capabilityValues,
      }),
    )
    expect(persistence.snapshot().catalog.defaults).toEqual({ defaultImageModelId: 'image-model-config-retained' })
  })

  it('does not rehydrate an image record with a custom legacy-like capability object', async () => {
    const customCapabilities = {
      ...legacyOpenAiImageCapabilities,
      maskedEdit: false,
    }
    const persistence = memoryPersistence(legacyOpenAiImageCatalog(customCapabilities))
    const { service } = serviceFor([], persistence, async () => target(), [imageSizingDescriptor])

    await expect(service.reconcileKnownLegacyCapabilities()).resolves.toEqual({ updatedCount: 0 })
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.capabilityValues).toEqual(customCapabilities)
  })

  it('creates a disabled stable model config ID only for exactly reviewed builtin descriptors', async () => {
    const { service, persistence } = serviceFor([
      builtin([
        { upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Seedance 2.0' },
        { upstreamModel: 'unreviewed-video-model', displayLabel: 'Unreviewed video' },
      ]),
    ])

    const first = await service.syncProviderModels('installation-1')
    const second = await service.syncProviderModels('installation-1')

    expect(first).toMatchObject({
      state: 'succeeded',
      discoveredCount: 2,
      supportedCount: 1,
      unsupportedCount: 1,
      addedCount: 1,
    })
    expect(second).toMatchObject({ addedCount: 0, updatedCount: 0 })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({
        id: 'model-config-1',
        upstreamModel: 'doubao-seedance-2-0-260128',
        enabled: false,
      }),
    ])
    const unsupported = persistence
      .snapshot()
      .discovery.models.find((model) => model.upstreamModel === 'unreviewed-video-model')
    expect(unsupported).toMatchObject({ upstreamModel: 'unreviewed-video-model', supported: false })
    expect(unsupported).not.toHaveProperty('modelConfigId')
  })

  it('routes a shared remote list only to the connection adapters explicitly allowed by Main', async () => {
    const openAiProfile = {
      id: 'openai-profile',
      providerDefinitionId: 'openai-compatible',
      name: 'OpenAI',
      enabled: true,
    } as const
    const textConnection = {
      id: 'openai-text-connection',
      providerProfileId: openAiProfile.id,
      slotId: 'text-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://relay.example.test/openai/v1' },
      credentialSchemaId: 'credential.openai-bearer.v1',
      credentialBindingId: 'text-key',
      enabled: true,
    } as const
    const imageConnection = {
      ...textConnection,
      id: 'openai-image-connection',
      slotId: 'image-generation',
      credentialBindingId: 'image-key',
    } as const
    const persistence = memoryPersistence({
      ...emptyCatalog(),
      providerProfiles: [openAiProfile],
      providerConnections: [textConnection, imageConnection],
    })
    const remoteModels = [
      { upstreamModel: 'gpt-5.5', displayLabel: 'gpt-5.5' },
      { upstreamModel: 'gpt-image-2', displayLabel: 'gpt-image-2' },
      { upstreamModel: 'unknown-model', displayLabel: 'unknown-model' },
    ]
    const { service } = serviceFor(
      [
        createBuiltinProviderModelDiscoveryAdapter('remote.text', remoteModels),
        createBuiltinProviderModelDiscoveryAdapter('remote.image', remoteModels),
      ],
      persistence,
      async () => ({
        providerInstallationId: 'installation-1',
        providerProfile: openAiProfile,
        connections: [
          {
            connection: textConnection,
            discoveryAdapterId: 'remote.text',
            generationAdapterIds: ['openai.chat-completions'],
            endpointConfigured: true,
            credentialConfigured: true,
          },
          {
            connection: imageConnection,
            discoveryAdapterId: 'remote.image',
            generationAdapterIds: ['openai.images'],
            endpointConfigured: true,
            credentialConfigured: true,
          },
        ],
      }),
      [openAiTextDescriptor, openAiImageDescriptor],
    )

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      state: 'succeeded',
      discoveredCount: 6,
      supportedCount: 2,
      unsupportedCount: 2,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({
        providerConnectionId: textConnection.id,
        adapterId: 'openai.chat-completions',
        upstreamModel: 'gpt-5.5',
      }),
      expect.objectContaining({
        providerConnectionId: imageConnection.id,
        adapterId: 'openai.images',
        upstreamModel: 'gpt-image-2',
      }),
    ])
    expect(persistence.snapshot().catalog.mediaModelConfigs).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ upstreamModel: 'unknown-model' })]),
    )
    const records = persistence.snapshot().discovery.models
    expect(records).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ providerConnectionId: textConnection.id, upstreamModel: 'gpt-image-2' }),
      ]),
    )
    expect(records).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ providerConnectionId: imageConnection.id, upstreamModel: 'gpt-5.5' }),
      ]),
    )
    expect(records).toEqual(
      expect.arrayContaining([expect.objectContaining({ upstreamModel: 'unknown-model', supported: false })]),
    )
  })

  it('keeps unreviewed MiniMax H3, H3-Max and unknown remote candidates unsupported', async () => {
    const minimaxProfile = {
      id: 'minimax-profile',
      providerDefinitionId: 'minimax',
      name: 'MiniMax',
      enabled: true,
    } as const
    const minimaxConnection = {
      id: 'minimax-connection',
      providerProfileId: minimaxProfile.id,
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.minimax-h3.v1',
      endpointConfig: { baseUrl: 'https://api.minimax.cn/v1' },
      credentialSchemaId: 'credential.minimax-bearer.v1',
      credentialBindingId: 'minimax-key',
      enabled: true,
    } as const
    const persistence = memoryPersistence({
      ...emptyCatalog(),
      providerProfiles: [minimaxProfile],
      providerConnections: [minimaxConnection],
    })
    const { service } = serviceFor(
      [
        createBuiltinProviderModelDiscoveryAdapter('remote.minimax', [
          { upstreamModel: 'MiniMax-H3', displayLabel: 'MiniMax-H3' },
          { upstreamModel: 'MiniMax-H3-Max', displayLabel: 'MiniMax-H3-Max' },
          { upstreamModel: 'future-model', displayLabel: 'future-model' },
        ]),
      ],
      persistence,
      async () => ({
        providerInstallationId: 'installation-1',
        providerProfile: minimaxProfile,
        connections: [
          {
            connection: minimaxConnection,
            discoveryAdapterId: 'remote.minimax',
            generationAdapterIds: ['minimax.h3'],
            endpointConfigured: true,
            credentialConfigured: true,
          },
        ],
      }),
      [miniMaxH3Descriptor],
    )

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      discoveredCount: 3,
      supportedCount: 0,
      unsupportedCount: 3,
    })
    expect(miniMaxH3Descriptor).toMatchObject({adapterId:'minimax.h3', upstreamModelIds:['MiniMax-H3']})
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ upstreamModel: 'MiniMax-H3', supported: false }),
        expect.objectContaining({ upstreamModel: 'MiniMax-H3-Max', supported: false }),
        expect.objectContaining({ upstreamModel: 'future-model', supported: false }),
      ]),
    )
  })

  it('does not re-enable a user-removed model when a later sync observes it again', async () => {
    const initialCatalog: ProviderConfigurationV5Catalog = {
      ...emptyCatalog(),
      mediaModelConfigs: [
        {
          id: 'removed-model-id',
          providerConnectionId: 'connection-1',
          mediaKind: 'video',
          label: 'Retained removed model',
          upstreamModel: 'doubao-seedance-2-0-260128',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          capabilityValues: descriptor.capabilityValues,
          enabled: false,
        },
      ],
    }
    const initialDiscovery = addProviderModelDiscoveryRemoval(
      createDefaultProviderModelDiscoveryV1(),
      {
        providerInstallationId: 'installation-1',
        providerConnectionId: 'connection-1',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: 'doubao-seedance-2-0-260128',
      },
      '2026-09-08T00:00:00.000Z',
    )
    const persistence = memoryPersistence(initialCatalog, initialDiscovery)
    const { service } = serviceFor([builtin()], persistence)

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      addedCount: 0,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({
        id: 'removed-model-id',
        enabled: false,
      }),
    ])
  })

  it('does not recreate a legacy physically deleted model during a later sync', async () => {
    const initialDiscovery = addProviderModelDiscoveryRemoval(
      {
        version: 1,
        providers: [],
        models: [
          {
            providerInstallationId: 'installation-1',
            providerConnectionId: 'connection-1',
            adapterId: 'volcengine.seedance',
            contractVersion: 1,
            upstreamModel: 'doubao-seedance-2-0-260128',
            displayLabel: 'Previously removed model',
            strategy: 'builtin',
            remoteState: 'present',
            missingConfirmationCount: 0,
            supported: true,
            supportDescriptorId: descriptor.id,
            contractEvidenceRevision: descriptor.evidence.contractRevision,
            modelConfigId: 'removed-model-id',
          },
        ],
      },
      {
        providerInstallationId: 'installation-1',
        providerConnectionId: 'connection-1',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: 'doubao-seedance-2-0-260128',
      },
      '2026-09-08T00:00:00.000Z',
    )
    const persistence = memoryPersistence(emptyCatalog(), initialDiscovery)
    const { service } = serviceFor([builtin()], persistence)

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      addedCount: 0,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual([
      expect.objectContaining({
        modelConfigId: 'removed-model-id',
        remoteState: 'present',
        supported: true,
      }),
    ])
    expect(persistence.snapshot().discovery.removedModels).toHaveLength(1)
  })

  it('preserves a user-disabled model and a valid default during a label refresh', async () => {
    const persistence = memoryPersistence({
      ...emptyCatalog(),
      mediaModelConfigs: [
        {
          id: 'existing-id',
          providerConnectionId: 'connection-1',
          mediaKind: 'video',
          label: 'Old label',
          upstreamModel: 'doubao-seedance-2-0-260128',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          capabilityValues: { supportedResolutions: ['720p'] },
          enabled: false,
        },
      ],
      defaults: { defaultVideoModelId: 'existing-id' },
    })
    const { service } = serviceFor(
      [builtin([{ upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'New label' }])],
      persistence,
    )

    const result = await service.syncProviderModels('installation-1')

    expect(result).toMatchObject({ addedCount: 0, updatedCount: 1 })
    expect(persistence.snapshot().catalog.defaults.defaultVideoModelId).toBe('existing-id')
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]).toMatchObject({
      id: 'existing-id',
      label: 'New label',
      enabled: false,
    })
  })

  it('retains the catalog when discovery fails and returns one in-flight operation', async () => {
    const failing: ProviderModelDiscoveryAdapter = {
      id: 'builtin.volcengine.video',
      discover: vi.fn(async () => {
        throw new Error('provider failure')
      }),
    }
    const persistence = memoryPersistence({
      ...emptyCatalog(),
      mediaModelConfigs: [
        {
          id: 'existing-id',
          providerConnectionId: 'connection-1',
          mediaKind: 'video',
          label: 'Existing',
          upstreamModel: 'doubao-seedance-2-0-260128',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          capabilityValues: { supportedResolutions: ['720p'] },
          enabled: true,
        },
      ],
    })
    const { service } = serviceFor([failing], persistence)

    const first = service.syncProviderModels('installation-1')
    const second = service.syncProviderModels('installation-1')
    expect(second).toBe(first)
    await expect(first).resolves.toMatchObject({ state: 'failed', reasonCodes: ['provider_model_discovery_network_failed'] })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(1)
  })

  it('keeps unadapted hybrid candidates visible while resolving runnable models by exact reviewed IDs', async () => {
    const remote = createBuiltinProviderModelDiscoveryAdapter('remote', [
      { upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Remote label' },
      { upstreamModel: 'doubao-seedance-2-0-future', displayLabel: 'Future label' },
    ])
    const reviewed = createBuiltinProviderModelDiscoveryAdapter('reviewed', [
      { upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Reviewed label' },
    ])
    const hybrid = createHybridProviderModelDiscoveryAdapter('builtin.volcengine.video', remote, reviewed)
    const { service, persistence } = serviceFor([hybrid])

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      state: 'succeeded',
      discoveredCount: 2,
      supportedCount: 1,
      unsupportedCount: 1,
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(1)
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.label).toBe('Remote label')
    expect(persistence.snapshot().discovery.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ upstreamModel: 'doubao-seedance-2-0-future', supported: false }),
      ]),
    )
  })

  it('reports partial success when one connection is discovered and another is not configured', async () => {
    const partialTarget = target()
    const [primaryConnection] = partialTarget.connections
    if (!primaryConnection) throw new Error('The discovery fixture requires a primary connection.')
    const resolvedPartialTarget: ProviderInstallationDiscoveryTarget = {
      ...partialTarget,
      connections: [
        ...partialTarget.connections,
        {
          connection: {
            ...primaryConnection.connection,
            id: 'connection-2',
            slotId: 'audio-generation',
          },
          discoveryAdapterId: 'builtin.volcengine.audio',
          generationAdapterIds: ['volcengine.seed-audio'],
          endpointConfigured: true,
          credentialConfigured: false,
        },
      ],
    }
    const { service, persistence } = serviceFor(
      [builtin()],
      memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), resolvedPartialTarget),
      async () => resolvedPartialTarget,
    )

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      state: 'partial',
      discoveredCount: 1,
      supportedCount: 1,
      unsupportedCount: 0,
      addedCount: 1,
      reasonCodes: ['connection_credential_not_configured'],
    })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(1)
    expect(persistence.snapshot().discovery.providers[0]).toMatchObject({
      lastSyncState: 'partial',
      reasonCodes: ['connection_credential_not_configured'],
    })
  })

  it('withdraws only after a second complete remote absence and clears the default conservatively', async () => {
    const adapter = remote()
    const { service, persistence } = serviceFor([adapter])
    await service.syncProviderModels('installation-1')
    const [discoveredModel] = persistence.snapshot().catalog.mediaModelConfigs
    if (!discoveredModel) throw new Error('Expected a discovered remote model.')
    await persistence.transact(({ catalog, discovery }) => ({
      catalog: {
        ...catalog,
        mediaModelConfigs: catalog.mediaModelConfigs.map((model) => ({ ...model, enabled: true })),
        defaults: { defaultVideoModelId: discoveredModel.id },
      },
      discovery,
    }))

    const absent = remote([])
    const absentService = new ProviderModelDiscoveryService({
      installationResolver: { resolve: async () => target() },
      discoveryAdapters: new ProviderModelDiscoveryAdapterRegistry([absent]),
      supportRegistry: new ModelSupportRegistry([descriptor]),
      persistence,
      createModelConfigId: () => 'unexpected-id',
      now: () => '2026-09-04T00:00:01.000Z',
    })
    const pending = await absentService.syncProviderModels('installation-1')
    const withdrawn = await absentService.syncProviderModels('installation-1')

    expect(pending.withdrawnCount).toBe(0)
    expect(withdrawn.withdrawnCount).toBe(1)
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.enabled).toBe(false)
    expect(persistence.snapshot().catalog.defaults).toEqual({})
    expect(persistence.snapshot().discovery.models[0]).toMatchObject({ remoteState: 'withdrawn' })
  })

  it('clears only matching audio mode and legacy defaults on a confirmed withdrawal', async () => {
    const { service, persistence } = serviceFor([remote()])
    await service.syncProviderModels('installation-1')
    const snapshot = persistence.snapshot()
    const model = snapshot.catalog.mediaModelConfigs[0]
    if (!model) throw new Error('Expected a discovered model.')
    const { disableWithdrawnModels } = await import('./ProviderModelDiscoveryCatalogOperations')
    const result = disableWithdrawnModels(
      {
        ...snapshot.catalog,
        mediaModelConfigs: [{ ...model, mediaKind: 'audio', adapterId: 'bailian.qwen-audio', enabled: true }],
        defaults: {
          defaultAudioModelId: model.id,
          defaultSoundModelId: model.id,
          defaultMusicModelId: 'another-music-model',
        },
      },
      {
        ...snapshot.discovery,
        models: snapshot.discovery.models.map((item) => ({ ...item, remoteState: 'withdrawn' })),
      },
      'installation-1',
    )
    expect(result.withdrawnCount).toBe(1)
    expect(result.catalog.mediaModelConfigs[0]?.enabled).toBe(false)
    expect(result.catalog.defaults).toEqual({ defaultMusicModelId: 'another-music-model' })
  })

  it('does not withdraw a model after repeated builtin directory results are empty', async () => {
    const persistence = memoryPersistence()
    const { service } = serviceFor([builtin()], persistence)
    await service.syncProviderModels('installation-1')
    await persistence.transact(({ catalog, discovery }) => ({
      catalog: {
        ...catalog,
        mediaModelConfigs: catalog.mediaModelConfigs.map((model) => ({ ...model, enabled: true })),
      },
      discovery,
    }))
    const emptyBuiltin = createBuiltinProviderModelDiscoveryAdapter('builtin.volcengine.video', [])
    const emptyService = new ProviderModelDiscoveryService({
      installationResolver: { resolve: async () => target() },
      discoveryAdapters: new ProviderModelDiscoveryAdapterRegistry([emptyBuiltin]),
      supportRegistry: new ModelSupportRegistry([descriptor]),
      persistence,
      createModelConfigId: () => 'unexpected-id',
      now: () => '2026-09-04T00:00:01.000Z',
    })

    await emptyService.syncProviderModels('installation-1')
    const second = await emptyService.syncProviderModels('installation-1')

    expect(second.withdrawnCount).toBe(0)
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.enabled).toBe(true)
    expect(persistence.snapshot().discovery.models[0]).toMatchObject({
      remoteState: 'present',
      missingConfirmationCount: 0,
    })
  })

  it('keeps catalog and discovery unchanged when atomic publication fails', async () => {
    const initialCatalog: ProviderConfigurationV5Catalog = {
      ...emptyCatalog(),
      providerProfiles: [target().providerProfile],
      providerConnections: target().connections.map((connection) => connection.connection),
    }
    const initialDiscovery = createDefaultProviderModelDiscoveryV1()
    const persistence: ReturnType<typeof memoryPersistence> = {
      async read() {
        return initialDiscovery
      },
      async transact(mutator) {
        await mutator({ catalog: initialCatalog, discovery: initialDiscovery })
        throw new Error('atomic write failed')
      },
      snapshot: () => ({ catalog: initialCatalog, discovery: initialDiscovery }),
    }
    const { service } = serviceFor([builtin()], persistence)

    await expect(service.syncProviderModels('installation-1')).rejects.toThrowError('atomic write failed')
    expect(initialCatalog.mediaModelConfigs).toEqual([])
    expect(initialDiscovery.models).toEqual([])
  })

  it('does not publish a discovery result when the target connection changed before commit', async () => {
    const persistence = memoryPersistence()
    const [observedConnection] = target().connections
    if (!observedConnection) throw new Error('The discovery fixture requires a connection.')
    const staleAwarePersistence: ReturnType<typeof memoryPersistence> = {
      read: persistence.read,
      async transact(mutator) {
        return persistence.transact((snapshot) =>
          mutator({
            ...snapshot,
            catalog: {
              ...snapshot.catalog,
              providerProfiles: [target().providerProfile],
              providerConnections: [
                {
                  ...observedConnection.connection,
                  credentialBindingId: 'replacement-binding',
                },
              ],
            },
          }),
        )
      },
      snapshot: persistence.snapshot,
    }
    const { service } = serviceFor([builtin()], staleAwarePersistence)

    await expect(service.syncProviderModels('installation-1')).rejects.toThrowError(
      'provider_model_discovery_target_changed',
    )
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual([])
  })

  it('rejects a changed discovery target with a duplicate connection ID despite matching connection count', async () => {
    const initialTarget = targetWithTwoConnections()
    const [firstConnection] = initialTarget.connections
    if (!firstConnection) throw new Error('The discovery fixture requires a connection.')
    const changedTarget: ProviderInstallationDiscoveryTarget = {
      ...initialTarget,
      connections: [
        firstConnection,
        {
          ...firstConnection,
          connection: { ...firstConnection.connection },
        },
      ],
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), initialTarget)
    let resolveCount = 0
    const { service } = serviceFor([builtin()], persistence, async () => {
      resolveCount += 1
      return resolveCount === 1 ? initialTarget : changedTarget
    })

    await expect(service.syncProviderModels('installation-1')).rejects.toThrowError(
      'provider_model_discovery_target_changed',
    )
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual([])
  })

  it('rejects a changed discovery target with a missing connection ID despite matching connection count', async () => {
    const initialTarget = targetWithTwoConnections()
    const [firstConnection, secondConnection] = initialTarget.connections
    if (!firstConnection || !secondConnection) throw new Error('The discovery fixture requires two connections.')
    const changedTarget: ProviderInstallationDiscoveryTarget = {
      ...initialTarget,
      connections: [
        firstConnection,
        {
          ...secondConnection,
          connection: {
            ...secondConnection.connection,
            id: 'connection-replaced-before-publication',
          },
        },
      ],
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), initialTarget)
    let resolveCount = 0
    const { service } = serviceFor([builtin()], persistence, async () => {
      resolveCount += 1
      return resolveCount === 1 ? initialTarget : changedTarget
    })

    await expect(service.syncProviderModels('installation-1')).rejects.toThrowError(
      'provider_model_discovery_target_changed',
    )
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual([])
  })

  it('rejects changed Main-only credential evaluation before publication', async () => {
    const initialTarget = target()
    const changedTarget: ProviderInstallationDiscoveryTarget = {
      ...initialTarget,
      connections: initialTarget.connections.map((connection) => ({
        ...connection,
        credentialConfigured: false,
      })),
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), initialTarget)
    let resolveCount = 0
    const { service } = serviceFor([builtin()], persistence, async () => {
      resolveCount += 1
      return resolveCount === 1 ? initialTarget : changedTarget
    })

    await expect(service.syncProviderModels('installation-1')).rejects.toThrowError(
      'provider_model_discovery_target_changed',
    )
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([])
    expect(persistence.snapshot().discovery.models).toEqual([])
  })

  it('returns a bounded failure reason when an installation has no discovery connections', async () => {
    const emptyTarget: ProviderInstallationDiscoveryTarget = {
      ...target(),
      connections: [],
    }
    const { service } = serviceFor(
      [],
      memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), emptyTarget),
      async () => emptyTarget,
    )

    await expect(service.syncProviderModels('installation-1')).resolves.toMatchObject({
      state: 'failed',
      discoveredCount: 0,
      supportedCount: 0,
      reasonCodes: ['provider_installation_connections_missing'],
    })
  })
})

const requireFixtureValue = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('Missing fixture value')
  return value
}

describe('explicit provider model selection', () => {
  it('previews Bailian directory categories without granting ASR generation, then adds only exact audio support', async () => {
    const original = target()
    const audioTarget: ProviderInstallationDiscoveryTarget = {
      ...original,
      providerProfile: { ...original.providerProfile, providerDefinitionId: 'bailian' },
      connections: original.connections.map((connection) => ({
        ...connection,
        connection: {
          ...connection.connection,
          slotId: 'audio-generation',
          endpointSchemaId: 'endpoint.bailian-audio.v1',
          endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1' },
        },
        discoveryAdapterId: 'remote.bailian.speech-synthesizer.models.v1',
        generationAdapterIds: ['bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music'],
      })),
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), audioTarget)
    const soundDescriptor: ModelSupportDescriptor = {
      ...descriptor,
      id: 'support.bailian.qwen-audio',
      providerDefinitionId: 'bailian',
      upstreamModelIds: ['qwen-audio-3.1-tts-next'],
      adapterId: 'bailian.qwen-audio',
      mediaKind: 'audio',
      capabilitySchemaId: 'capability.bailian.qwen-audio.v1',
      requiredSurfaces: ['canvas'],
    }
    const { service } = serviceFor(
      [
        {
          id: audioTarget.connections[0]!.discoveryAdapterId,
          async discover() {
            return {
              strategy: 'remote',
              models: [
                {
                  upstreamModel: 'qwen-asr',
                  displayLabel: 'ASR',
                  directory: {
                    mediaKind: 'unclassified' as const,
                    audioCategory: 'audio_understanding' as const,
                    capabilities: ['ASR'],
                    requestModalities: ['Audio'] as const,
                    responseModalities: ['Text'] as const,
                  },
                },
                {
                  upstreamModel: 'qwen-audio-3.1-tts-next',
                  displayLabel: 'Qwen Audio',
                  directory: {
                    mediaKind: 'audio' as const,
                    audioCategory: 'speech' as const,
                    capabilities: ['TTS'],
                    requestModalities: ['Text'] as const,
                    responseModalities: ['Audio'] as const,
                  },
                },
              ],
            }
          },
        },
      ],
      persistence,
      async () => audioTarget,
      [soundDescriptor],
    )
    const preview = await service.previewProviderModels('installation-1')
    expect(preview.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          upstreamModel: 'qwen-asr',
          mediaKind: 'unclassified',
          supportState: 'unsupported',
          directory: expect.objectContaining({ audioCategory: 'audio_understanding' }),
        }),
        expect.objectContaining({
          upstreamModel: 'qwen-audio-3.1-tts-next',
          mediaKind: 'audio',
          supportState: 'supported',
        }),
      ]),
    )
    await expect(
      service.addSelectedProviderModels('installation-1', preview.previewToken, [
        preview.items.find((item) => item.upstreamModel === 'qwen-asr')!.id,
      ]),
    ).rejects.toThrow('provider_model_selection_invalid')
    const supportedId = preview.items.find((item) => item.upstreamModel === 'qwen-audio-3.1-tts-next')!.id
    expect(await service.addSelectedProviderModels('installation-1', preview.previewToken, [supportedId])).toBe(1)
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([
      expect.objectContaining({
        adapterId: 'bailian.qwen-audio',
        upstreamModel: 'qwen-audio-3.1-tts-next',
        enabled: true,
      }),
    ])
  })
  it('preserves distinct connection identities without mutation and adds atomically without changing a concurrent default', async () => {
    const dual = targetWithTwoConnections()
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), dual)
    const { service } = serviceFor([builtin()], persistence, async () => dual)
    const before = structuredClone(persistence.snapshot())
    const preview = await service.previewProviderModels('installation-1')
    expect(preview.items).toHaveLength(2)
    expect(persistence.snapshot()).toEqual(before)
    await persistence.transact((snapshot) => ({
      ...snapshot,
      catalog: { ...snapshot.catalog, defaults: { defaultImageModelId: 'concurrently-selected-image' } },
    }))
    const ids = preview.items.map((item) => item.id)
    expect(await service.addSelectedProviderModels('installation-1', preview.previewToken, [...ids, ...ids])).toBe(2)
    expect(await service.addSelectedProviderModels('installation-1', preview.previewToken, ids)).toBe(2)
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(2)
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]?.enabled).toBe(true)
    expect(persistence.snapshot().catalog.defaults.defaultImageModelId).toBe('concurrently-selected-image')
  })

  it('rejects stale credentials and invalid subset IDs without publishing partial models', async () => {
    let current = target()
    const { service, persistence } = serviceFor([builtin()], undefined, async () => current)
    const preview = await service.previewProviderModels('installation-1')
    await expect(
      service.addSelectedProviderModels('installation-1', preview.previewToken, [
        requireFixtureValue(preview.items[0]).id,
        'foreign-id',
      ]),
    ).rejects.toThrow('provider_model_selection_invalid')
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
    current = {
      ...current,
      connections: current.connections.map((c) => ({
        ...c,
        connection: { ...c.connection, credentialBindingId: 'rotated' },
      })),
    }
    await expect(
      service.addSelectedProviderModels('installation-1', preview.previewToken, [
        requireFixtureValue(preview.items[0]).id,
      ]),
    ).rejects.toThrow('provider_model_discovery_target_changed')
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
  })

  it('does not revive removal on refresh but explicit selection restores the same identity and retained name', async () => {
    const { service, persistence } = serviceFor([builtin()])
    const first = await service.previewProviderModels('installation-1')
    await service.addSelectedProviderModels('installation-1', first.previewToken, [
      requireFixtureValue(first.items[0]).id,
    ])
    const saved = requireFixtureValue(persistence.snapshot().catalog.mediaModelConfigs[0])
    await service.renameManagedModel(saved.id, 'My retained name')
    await persistence.transact((snapshot) => ({
      catalog: {
        ...snapshot.catalog,
        mediaModelConfigs: snapshot.catalog.mediaModelConfigs.map((m) => ({ ...m, enabled: false })),
      },
      discovery: addProviderModelDiscoveryRemoval(
        snapshot.discovery,
        {
          providerInstallationId: 'installation-1',
          providerConnectionId: saved.providerConnectionId,
          upstreamModel: saved.upstreamModel,
          adapterId: saved.adapterId,
          contractVersion: saved.contractVersion,
        },
        '2026-09-09T00:00:00Z',
      ),
    }))
    const before = structuredClone(persistence.snapshot())
    const refreshed = await service.previewProviderModels('installation-1')
    expect(persistence.snapshot()).toEqual(before)
    await service.addSelectedProviderModels('installation-1', refreshed.previewToken, [
      requireFixtureValue(refreshed.items[0]).id,
    ])
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]).toMatchObject({
      id: saved.id,
      enabled: true,
      label: 'My retained name',
    })
  })

  it('cancels an in-flight preview without retaining a usable token or writing discovery', async () => {
    let resolve!: () => void
    const wait = new Promise<void>((done) => {
      resolve = done
    })
    const adapter: ProviderModelDiscoveryAdapter = {
      id: 'builtin.volcengine.video',
      discover: async () => {
        await wait
        return { strategy: 'builtin', models: [{ upstreamModel: 'doubao-seedance-2-0-260128', displayLabel: 'Video' }] }
      },
    }
    const { service, persistence } = serviceFor([adapter])
    const operation = service.previewProviderModels('installation-1')
    service.cancelProviderModelPreview('installation-1')
    resolve()
    await expect(operation).rejects.toThrow('provider_model_preview_cancelled')
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
    expect(persistence.snapshot().discovery.models).toHaveLength(0)
  })

  it('requires explicit basic text admission for ID-only entries and retains the literal model identity', async () => {
    const initial = target()
    const custom: ProviderInstallationDiscoveryTarget = {
      ...initial,
      providerProfile: { ...initial.providerProfile, providerDefinitionId: 'openai-compatible' },
      connections: initial.connections.map((c) => ({
        ...c,
        generationAdapterIds: ['openai.chat-completions'],
        connection: { ...c.connection, slotId: 'text-generation' },
      })),
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), custom)
    const { service } = serviceFor(
      [remote([{ upstreamModel: 'org/custom-model', displayLabel: 'Custom model' }])],
      persistence,
      async () => custom,
      [],
    )
    const preview = await service.previewProviderModels('installation-1')
    const id = requireFixtureValue(preview.items[0]).id
    expect(preview.items[0]?.supportState).toBe('unsupported')
    await expect(service.addSelectedProviderModels('installation-1', preview.previewToken, [id])).rejects.toThrow(
      'provider_model_selection_invalid',
    )
    expect(preview.items[0]?.allowedTemplates).toEqual(['openai-compatible-text-v1'])
    await expect(
      service.addSelectedProviderModels('installation-1', preview.previewToken, [id], undefined, {
        [id]: 'openai-compatible-text-v1',
      }),
    ).resolves.toBe(1)
    await expect(
      service.addSelectedProviderModels('installation-1', preview.previewToken, [id], undefined, {
        [id]: 'openai-compatible-text-v1',
      }),
    ).resolves.toBe(1)
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(1)
    expect(persistence.snapshot().catalog.mediaModelConfigs[0]).toMatchObject({
      upstreamModel: 'org/custom-model',
      templateId: 'openai-compatible-text-v1',
      templateVersion: 1,
      mediaKind: 'text',
      enabled: true,
      capabilityValues: { textToText: true, supportsImageInput: false, supportsTemperature: false },
    })
    expect(persistence.snapshot().catalog.defaults).toEqual({})
  })
})

it('reuses a same-credential remote directory exactly once while retaining per-connection support matching', async () => {
  const dual = targetWithTwoConnections()
  const scoped = {
    ...dual,
    connections: dual.connections.map((c) => ({ ...c, directoryScope: 'same-main-owned-private-scope' })),
  }
  const adapter = remote()
  const discover = vi.fn(adapter.discover)
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), scoped)
  const { service } = serviceFor([{ ...adapter, discover }], persistence, async () => scoped)
  const preview = await service.previewProviderModels('installation-1')
  expect(discover).toHaveBeenCalledTimes(1)
  expect(preview.items).toHaveLength(2)
  await service.addSelectedProviderModels('installation-1', preview.previewToken, [
    requireFixtureValue(preview.items[0]).id,
  ])
  await expect(service.addSelectedProviderModels('installation-1', preview.previewToken, [])).rejects.toThrow(
    'provider_model_selection_conflict',
  )
})

it('keeps the compatible text choice when a shared relay lists the same ID on its image slot first', async () => {
  const initial = targetWithTwoConnections()
  const configured = {
    ...initial,
    providerProfile: { ...initial.providerProfile, providerDefinitionId: 'third-party-compatible' },
    connections: initial.connections.map((c, i) => ({
      ...c, directoryScope: 'same-private-scope',
      generationAdapterIds: [i ? 'openai.chat-completions' : 'openai.images'],
      connection: { ...c.connection, slotId: i ? 'text-generation' : 'image-generation', endpointConfig: { textProtocol: 'responses' } },
    })),
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), configured)
  const { service } = serviceFor([remote([{ upstreamModel: 'custom-a', displayLabel: 'Custom' }])], persistence, async () => configured, [])
  const preview = await service.previewProviderModels('installation-1')
  expect(preview.items).toHaveLength(1)
  const row = requireFixtureValue(preview.items[0])
  expect(row.protocolLabel).toBe('Responses')
  const template = 'openai-compatible-text-v1'
  expect(row.allowedTemplates).toEqual([template])
  await service.addSelectedProviderModels('installation-1', preview.previewToken, [row.id], undefined, { [row.id]: template })
  expect(persistence.snapshot().catalog.mediaModelConfigs[0]).toMatchObject({providerConnectionId:'connection-2', mediaKind:'text'})
})

it('batch-adds declared basic text, requires ID-only consent and preserves disabled models, labels and defaults on sync', async () => {
  const initial = target()
  const configured: ProviderInstallationDiscoveryTarget = {
    ...initial,
    providerProfile: { ...initial.providerProfile, providerDefinitionId: 'openai-compatible' },
    connections: initial.connections.map(c => ({
      ...c,
      generationAdapterIds: ['openai.chat-completions'],
      connection: { ...c.connection, slotId: 'text-generation' },
    })),
  }
  const adapter = remote([
    { upstreamModel: 'Org/New-A.2026', displayLabel: 'A', directory: { mediaKind: 'text', capabilities: ['TG'], requestModalities: ['Text'], responseModalities: ['Text'] } },
    { upstreamModel: 'Org/New-B.2026', displayLabel: 'B', directory: { mediaKind: 'text', capabilities: [], requestModalities: [], responseModalities: ['Text'] } },
    { upstreamModel: 'ID-Only', displayLabel: 'ID-Only' },
    { upstreamModel: 'Neutral-Embedding', displayLabel: 'Embedding', directory: { mediaKind: 'text', capabilities: ['TG', 'ME'], requestModalities: ['Text'], responseModalities: ['Text'] } },
    { upstreamModel: 'Neutral-Mixed', displayLabel: 'Mixed', directory: { mediaKind: 'text', capabilities: ['TG'], requestModalities: ['Text'], responseModalities: ['Text', 'Image'] } },
    { upstreamModel: 'Neutral-Audio', displayLabel: 'Audio', directory: { mediaKind: 'audio', capabilities: [], requestModalities: ['Text'], responseModalities: [] } },
  ])
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), configured)
  const { service } = serviceFor([adapter], persistence, async () => configured, [])
  const preview = await service.previewProviderModels('installation-1')
  const declared = preview.items.filter(row => row.upstreamModel.startsWith('Org/'))
  expect(declared).toHaveLength(2)
  expect(declared.every(row => row.supportState === 'supported' && row.textCompatibility === 'unverified')).toBe(true)
  const idOnly = requireFixtureValue(preview.items.find(row => row.upstreamModel === 'ID-Only'))
  expect(idOnly.allowedTemplates).toEqual(['openai-compatible-text-v1'])
  for (const blocked of preview.items.filter(row => row.upstreamModel.startsWith('Neutral-'))) {
    expect(blocked.supportState).toBe('unsupported')
    expect(blocked.allowedTemplates).toEqual([])
  }
  await service.addSelectedProviderModels('installation-1', preview.previewToken, declared.map(row => row.id))
  expect(persistence.snapshot().catalog.mediaModelConfigs.map(model => model.upstreamModel).sort()).toEqual(['Org/New-A.2026', 'Org/New-B.2026'])
  const retained = requireFixtureValue(persistence.snapshot().catalog.mediaModelConfigs[0])
  await service.renameManagedModel(retained.id, 'Retained label')
  await persistence.transact(snapshot => ({
    ...snapshot,
    catalog: {
      ...snapshot.catalog,
      mediaModelConfigs: snapshot.catalog.mediaModelConfigs.map(model => model.id === retained.id ? { ...model, enabled: false } : model),
      defaults: { defaultTextModelId: persistence.snapshot().catalog.mediaModelConfigs[1]!.id },
    },
  }))
  const before = structuredClone(persistence.snapshot().catalog)
  const fresh = serviceFor([adapter], persistence, async () => configured, []).service
  await fresh.syncProviderModels('installation-1')
  expect(persistence.snapshot().catalog).toEqual(before)
  expect((await fresh.previewProviderModels('installation-1')).items.filter(row => row.upstreamModel.startsWith('Org/')).every(row => row.alreadyAdded)).toBe(true)
})

it('publishes no partial selection when persistence fails after evaluating the complete batch', async () => {
  const persistence = memoryPersistence()
  const original = persistence.snapshot()
  const failing: ProviderModelDiscoveryPersistence & Pick<typeof persistence, 'snapshot'> = {
    snapshot: persistence.snapshot,
    read: persistence.read,
    transact: async (mutator) => {
      await mutator(structuredClone(original))
      throw new Error('disk-write-failed')
    },
  }
  const { service } = serviceFor([builtin()], failing)
  const preview = await service.previewProviderModels('installation-1')
  await expect(
    service.addSelectedProviderModels('installation-1', preview.previewToken, [
      requireFixtureValue(preview.items[0]).id,
    ]),
  ).rejects.toThrow('disk-write-failed')
  expect(persistence.snapshot()).toEqual(original)
})

it('aborts provider transport and bounds a hung preview at twenty seconds', async () => {
  vi.useFakeTimers()
  try {
    let observed: AbortSignal | undefined
    const adapter: ProviderModelDiscoveryAdapter = {
      id: 'builtin.volcengine.video',
      discover: async (request) => {
        observed = request.signal
        return new Promise(() => {})
      },
    }
    const { service, persistence } = serviceFor([adapter])
    const operation = service.previewProviderModels('installation-1')
    await vi.advanceTimersByTimeAsync(20_001)
    const preview = await operation
    expect(observed?.aborted).toBe(true)
    expect(preview).toMatchObject({ state: 'failed', reasonCodes: ['provider_model_discovery_timeout'] })
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
  } finally {
    vi.useRealTimers()
  }
})

it('adds exact reviewed image and text contracts without changing their identities', async () => {
  const initial = target()
  const imageTarget: ProviderInstallationDiscoveryTarget = {
    ...initial,
    providerProfile: {
      ...initial.providerProfile,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'custom',
    },
    connections: initial.connections.map((item) => ({
      ...item,
      generationAdapterIds: ['openai.images', 'openai.chat-completions'],
      connection: {
        ...item.connection,
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: 'https://alias.example.test/v1' },
        credentialSchemaId: 'credential.openai-bearer.v1',
      },
    })),
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), imageTarget)
  const { service } = serviceFor([], persistence, async () => imageTarget, [
    openAiImageDescriptor,
    openAiTextDescriptor,
  ])
  const id = await service.addManualModel('installation-1', 'gpt-image-2', 'My image', 'preset:support.openai.image')
  const textId = await service.addManualModel('installation-1', 'gpt-5.5', 'My text', 'openai-compatible-text-v1')
  expect(textId).not.toBe(id)
  expect(persistence.snapshot().catalog.mediaModelConfigs.find((model) => model.id === id)).toMatchObject({
    mediaKind: 'image',
    templateId: 'preset:support.openai.image',
    upstreamModel: 'gpt-image-2',
    label: 'My image',
    enabled: true,
  })
  expect(
    await service.addManualModel('installation-1', 'gpt-image-2', 'Another name', 'preset:support.openai.image'),
  ).toBe(id)
  expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(2)
  expect(persistence.snapshot().catalog.defaults).toEqual({})
  await expect(
    service.addManualModel('installation-1', 'gpt-image-2', undefined, 'openai-compatible-text-v1'),
  ).rejects.toThrow('provider_installation_model_not_supported')
})

it('blocks third-party Ark video candidates and manual admission even with an official-looking model ID', async () => {
  const original = target()
  const custom: ProviderInstallationDiscoveryTarget = {
    ...original,
    providerProfile: { ...original.providerProfile, connectionKind: 'custom' },
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), custom)
  const { service } = serviceFor([builtin()], persistence, async () => custom)
  const preview = await service.previewProviderModels('installation-1')
  expect(preview.items.every((item) => item.supportState !== 'supported')).toBe(true)
  await expect(service.addManualModel('installation-1', 'doubao-seedance-2-0-260128')).rejects.toThrow(
    'provider_installation_model_runtime_unavailable',
  )
  expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
})

it.each(['openai-compatible', 'third-party-compatible', 'volcengine', 'minimax', 'bailian', 'google'])(
  'keeps unknown and conflicting directory evidence non-runnable for %s',
  async (providerDefinitionId) => {
    const initial = target()
    const custom: ProviderInstallationDiscoveryTarget = {
      ...initial,
      providerProfile: { ...initial.providerProfile, providerDefinitionId },
      connections: initial.connections.map((c) => ({
        ...c,
        generationAdapterIds: ['openai.chat-completions'],
        connection: { ...c.connection, slotId: 'text-generation' },
      })),
    }
    const reviewed = {
      ...openAiTextDescriptor,
      providerDefinitionId,
      upstreamModelIds: ['reviewed-neutral', 'reviewed-conflict'],
    }
    const adapter: ProviderModelDiscoveryAdapter = {
      id: 'builtin.volcengine.video',
      async discover() {
        return {
          strategy: 'remote',
          models: [
            { upstreamModel: 'reviewed-neutral', displayLabel: 'Valid' },
            {
              upstreamModel: 'reviewed-conflict',
              displayLabel: 'Conflict',
              directory: {
                mediaKind: 'image',
                capabilities: ['IG'],
                requestModalities: ['Text'],
                responseModalities: ['Image'],
              },
            },
            { upstreamModel: 'neutral-742', displayLabel: 'Neutral' },
            ...([['embedding-neutral', 'ME'], ['rerank-neutral', 'TR'], ['asr-neutral', 'ASR']] as const).map(([upstreamModel, capability]) => ({
              upstreamModel,
              displayLabel: upstreamModel,
              directory: {
                mediaKind: 'unclassified' as const,
                capabilities: [capability],
                requestModalities: [],
                responseModalities: [],
              },
            })),
          ],
        }
      },
    }
    const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), custom)
    const { service } = serviceFor([adapter], persistence, async () => custom, [reviewed])
    const preview = await service.previewProviderModels('installation-1')
    expect(preview.items.find((row) => row.upstreamModel === 'reviewed-neutral')?.supportState).toBe('supported')
    expect(preview.items.find((row) => row.upstreamModel === 'reviewed-conflict')?.reasonCode).toBe(
      'model_support_evidence_conflict',
    )
    for (const row of preview.items.filter((row) => row.upstreamModel !== 'reviewed-neutral')) {
      expect(row.supportState).toBe('unsupported')
      const compatible = ['openai-compatible', 'third-party-compatible'].includes(providerDefinitionId) &&
        row.upstreamModel === 'neutral-742'
      expect(row.allowedTemplates).toEqual(compatible ? ['openai-compatible-text-v1'] : [])
      if (compatible) continue
      await expect(
        service.addSelectedProviderModels('installation-1', preview.previewToken, [row.id], undefined, {
          [row.id]: 'openai-compatible-text-v1',
        }),
      ).rejects.toThrow('provider_model_selection_invalid')
      await expect(
        service.addManualModel('installation-1', row.upstreamModel, undefined, 'preset:support.openai.text'),
      ).rejects.toThrow('provider_installation_model_not_supported')
    }
    expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
  },
)

it.each([
  ['image', 'openai.images', ['VG']],
  ['video', 'volcengine.seedance', ['IG']],
  ['audio', 'minimax.speech', ['Music']],
  ['audio', 'minimax.music', ['TTS']],
  ['audio', 'minimax.speech', ['ASR']],
] as const)('rejects conflicting operations for %s %s before selection', async (mediaKind, adapterId, capabilities) => {
  const custom = target()
  const configured = {
    ...custom,
    connections: custom.connections.map((c) => ({ ...c, generationAdapterIds: [adapterId] })),
  }
  const reviewed: ModelSupportDescriptor = {
    ...descriptor,
    upstreamModelIds: ['neutral-reviewed'],
    mediaKind,
    adapterId,
  }
  const adapter: ProviderModelDiscoveryAdapter = {
    id: 'builtin.volcengine.video',
    async discover() {
      return {
        strategy: 'remote',
        models: [
          {
            upstreamModel: 'neutral-reviewed',
            displayLabel: 'Neutral',
            directory: { mediaKind, capabilities, requestModalities: [], responseModalities: [] },
          },
        ],
      }
    },
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), configured)
  const { service } = serviceFor([adapter], persistence, async () => configured, [reviewed])
  const preview = await service.previewProviderModels('installation-1')
  expect(preview.items[0]?.reasonCode).toBe('model_support_evidence_conflict')
  expect(preview.items[0]?.allowedTemplates).toEqual([])
  expect(persistence.snapshot().catalog.mediaModelConfigs).toHaveLength(0)
  expect(persistence.snapshot().discovery.models[0]?.reasonCode).toBe('model_support_evidence_conflict')
  const restarted = serviceFor([adapter], persistence, async () => configured, [reviewed]).service
  await expect(restarted.addManualModel('installation-1', 'neutral-reviewed')).rejects.toThrow(
    'provider_installation_model_not_supported',
  )
})

it('scopes persisted preview conflicts to the exact account and endpoint while preserving catalog data', async () => {
  const custom = target()
  const configured = {
    ...custom,
    connections: custom.connections.map((c) => ({ ...c, generationAdapterIds: ['openai.chat-completions'] })),
  }
  const reviewed = { ...openAiTextDescriptor, providerDefinitionId: 'volcengine' }
  const adapter: ProviderModelDiscoveryAdapter = {
    id: 'builtin.volcengine.video',
    async discover() {
      return {
        strategy: 'remote',
        models: [
          {
            upstreamModel: 'gpt-5.5',
            displayLabel: 'Model',
            directory: {
              mediaKind: 'image',
              capabilities: ['IG'],
              requestModalities: [],
              responseModalities: ['Image'],
            },
          },
        ],
      }
    },
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), configured)
  const { service } = serviceFor([adapter], persistence, async () => configured, [reviewed])
  const before = structuredClone(persistence.snapshot().catalog)
  await service.previewProviderModels('installation-1')
  expect(persistence.snapshot().catalog).toEqual(before)
  const changed = {
    ...configured,
    connections: configured.connections.map((c) => ({
      ...c,
      connection: { ...c.connection, credentialBindingId: 'different-account' },
    })),
  }
  await persistence.transact((snapshot) => ({
    ...snapshot,
    catalog: { ...snapshot.catalog, providerConnections: changed.connections.map((c) => c.connection) },
  }))
  const restarted = serviceFor([], persistence, async () => changed, [reviewed]).service
  await expect(restarted.addManualModel('installation-1', 'gpt-5.5')).resolves.toBe('model-config-1')
})

it.each(['media', 'operation'] as const)(
  'preserves a referenced wrong-%s snapshot on sync and rejects manual reactivation',
  async (mismatch) => {
    const configured = target()
    const model = {
      id: 'referenced-old-model',
      providerConnectionId: 'connection-1',
      mediaKind: mismatch === 'media' ? ('text' as const) : ('video' as const),
      label: 'Keep this label',
      upstreamModel: 'doubao-seedance-2-0-260128',
      adapterId: 'volcengine.seedance',
      contractVersion: 1 as const,
      capabilitySchemaId: descriptor.capabilitySchemaId,
      capabilityValues: mismatch === 'operation' ? { operation: 'different_operation' } : descriptor.capabilityValues,
      enabled: false,
    }
    const catalog = { ...emptyCatalog(), mediaModelConfigs: [model], defaults: { defaultVideoModelId: model.id } }
    const persistence = memoryPersistence(catalog, createDefaultProviderModelDiscoveryV1(), configured)
    const { service } = serviceFor([remote()], persistence, async () => configured)
    await service.syncProviderModels('installation-1')
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([model])
    expect(persistence.snapshot().catalog.defaults).toEqual(catalog.defaults)
    await expect(service.addManualModel('installation-1', model.upstreamModel)).rejects.toThrow(
      'provider_installation_model_not_supported',
    )
    expect(persistence.snapshot().catalog.mediaModelConfigs).toEqual([model])
  },
)

it('retains a scoped conflict across ID-only refreshes and clears it only with compatible explicit evidence', async () => {
  const initial = target()
  const configured = {
    ...initial,
    providerProfile: { ...initial.providerProfile, providerDefinitionId: 'openai-compatible' },
    connections: initial.connections.map((c) => ({ ...c, generationAdapterIds: ['openai.chat-completions'] })),
  }
  const reviewed = { ...openAiTextDescriptor }
  let mode: 'conflict' | 'id-only' | 'compatible' = 'conflict'
  const adapter: ProviderModelDiscoveryAdapter = {
    id: 'builtin.volcengine.video',
    async discover() {
      return {
        strategy: 'remote',
        models: [
          {
            upstreamModel: 'gpt-5.5',
            displayLabel: 'Model',
            ...(mode === 'id-only'
              ? {}
              : {
                  directory: {
                    mediaKind: mode === 'conflict' ? ('image' as const) : ('text' as const),
                    capabilities: mode === 'conflict' ? ['IG'] : ['TG'],
                    requestModalities: [],
                    responseModalities: [],
                  },
                }),
          },
        ],
      }
    },
  }
  const persistence = memoryPersistence(emptyCatalog(), createDefaultProviderModelDiscoveryV1(), configured)
  const { service } = serviceFor([adapter], persistence, async () => configured, [reviewed])
  expect((await service.previewProviderModels('installation-1')).items[0]?.reasonCode).toBe(
    'model_support_evidence_conflict',
  )
  mode = 'id-only'
  const restarted = serviceFor([adapter], persistence, async () => configured, [reviewed]).service
  const stickyPreview = await restarted.previewProviderModels('installation-1')
  expect(stickyPreview.items[0]?.allowedTemplates).toEqual([])
  expect(stickyPreview.items[0]?.reasonCode).toBe(
    'model_support_evidence_conflict',
  )
  await expect(restarted.addManualModel('installation-1', 'gpt-5.5')).rejects.toThrow(
    'provider_installation_model_not_supported',
  )
  mode = 'compatible'
  const refreshed = await restarted.previewProviderModels('installation-1')
  expect(refreshed.items[0]?.supportState).toBe('supported')
  expect(
    persistence.snapshot().discovery.models.some((item) => item.reasonCode === 'model_support_evidence_conflict'),
  ).toBe(false)
  await expect(restarted.addManualModel('installation-1', 'gpt-5.5')).resolves.toBe('model-config-1')
})


