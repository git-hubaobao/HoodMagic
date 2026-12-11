import { describe, expect, it } from 'vitest'

import {
  MODEL_PROTOCOL_RETIRED_REASON_CODE,
  migrateProviderConfigurationV4ToV5,
  parseProviderConfigurationV5,
  ProviderConfigurationV5MigrationError,
  type V4MediaModelConfig,
  type V4ProviderCatalogDocument,
} from './providerConfigurationV5'

const privateBaseUrl = 'https://private.provider.example.test/api/v1'
const privateCredentialId = 'redacted-credential-id'

const createModel = (
  id: string,
  mediaKind: V4MediaModelConfig['mediaKind'],
  protocol: V4MediaModelConfig['protocol'],
  enabled = true,
): V4MediaModelConfig => ({
  id,
  providerId: 'mixed',
  mediaKind,
  label: `Label ${id}`,
  upstreamModel: `upstream-${id}`,
  protocol,
  enabled,
  capabilities: {
    publicCapability: true,
  },
})

const createMixedV4Catalog = (): V4ProviderCatalogDocument => ({
  version: 4,
  settings: {
    defaultTextModelId: 'text-model',
    defaultImageModelId: 'image-model',
    defaultVideoModelId: 'retired-video-model',
    defaultAudioModelId: 'disabled-audio-model',
  },
  mediaProviderProfiles: [
    {
      id: 'mixed',
      name: 'Mixed legacy profile',
      baseUrl: privateBaseUrl,
      credentialId: privateCredentialId,
      enabled: true,
      modelConfigs: [
        createModel('text-model', 'text', 'openai-llm'),
        createModel('image-model', 'image', 'openai-images'),
        createModel('volc-video-model', 'video', 'volcengine-seedance'),
        createModel('hoodmagic-video-model', 'video', 'hoodmagic-seedance'),
        createModel('disabled-audio-model', 'audio', 'volcengine-audio-generation', false),
        createModel('retired-video-model', 'video', 'hoodmagic-openai-video'),
        createModel('retired-openai-audio-model', 'audio', 'openai-speech'),
        createModel('retired-hoodmagic-audio-model', 'audio', 'hoodmagic-speech'),
      ],
    },
  ],
})

describe('providerConfigurationV5', () => {
  it('accepts every default insertion order across JSON restarts without relaxing invalid references', () => {
    const catalog = migrateProviderConfigurationV4ToV5(createMixedV4Catalog()).mainOnly.catalog
    const permutations = <T>(items: readonly T[]): T[][] => items.length === 0 ? [[]]
      : items.flatMap((item, index) => permutations(items.filter((_, i) => i !== index)).map(rest => [item, ...rest]))
    const orders = permutations(Object.entries(catalog.defaults))
    expect(orders).toHaveLength(24)
    for (const entries of orders) {
      const input = { ...catalog, defaults: Object.fromEntries(entries) }
      const first = parseProviderConfigurationV5(JSON.parse(JSON.stringify(input)))
      const second = parseProviderConfigurationV5(JSON.parse(JSON.stringify(first)))
      expect(first.defaults).toEqual(catalog.defaults)
      expect(second).toEqual(first)
    }
    for (const defaults of [
      { ...catalog.defaults, defaultVideoModelId: 'missing' },
      { ...catalog.defaults, defaultImageModelId: 'text-model' },
      { ...catalog.defaults, defaultMusicModelId: 'disabled-audio-model' },
      { ...catalog.defaults, defaultVideoToSoundModelId: 'disabled-audio-model' },
    ]) {
      expect(() => parseProviderConfigurationV5({ ...catalog, defaults })).toThrow(ProviderConfigurationV5MigrationError)
    }
  })

  it('splits a mixed V4 profile by provider definition and service slot while preserving retained model ids', () => {
    const first = migrateProviderConfigurationV4ToV5(createMixedV4Catalog())
    const second = migrateProviderConfigurationV4ToV5(createMixedV4Catalog())

    expect(first.status).toBe('migrated')
    expect(first.mainOnly.catalog).toEqual(second.mainOnly.catalog)

    const catalog = first.mainOnly.catalog
    expect(catalog.providerProfiles.map((profile) => profile.id).sort()).toEqual([
      'v5-profile:mixed:hoodmagic',
      'v5-profile:mixed:openai-compatible',
      'v5-profile:mixed:volcengine',
    ])
    expect(catalog.providerConnections.map((connection) => connection.slotId).sort()).toEqual([
      'audio-generation',
      'image-generation',
      'text-generation',
      'video-generation',
      'video-generation',
    ])
    expect(catalog.mediaModelConfigs.map((model) => model.id).sort()).toEqual([
      'disabled-audio-model',
      'hoodmagic-video-model',
      'image-model',
      'text-model',
      'volc-video-model',
    ])
    expect(
      Object.fromEntries(
        catalog.mediaModelConfigs.map((model) => [model.id, `${model.adapterId}@${model.contractVersion}`]),
      ),
    ).toEqual({
      'disabled-audio-model': 'volcengine.seed-audio@1',
      'hoodmagic-video-model': 'hoodmagic.seedance@1',
      'image-model': 'openai.images@1',
      'text-model': 'openai.chat-completions@1',
      'volc-video-model': 'volcengine.seedance@1',
    })
    expect(catalog.defaults).toEqual({
      defaultTextModelId: 'text-model',
      defaultImageModelId: 'image-model',
      defaultAudioModelId: 'disabled-audio-model',
      defaultSpeechModelId: 'disabled-audio-model',
    })
  })

  it('creates read-only tombstones for every retired protocol without routing any of them to an active adapter', () => {
    const result = migrateProviderConfigurationV4ToV5(createMixedV4Catalog())

    expect(result.mainOnly.catalog.retiredModelBindings).toEqual([
      {
        modelConfigId: 'retired-video-model',
        mediaKind: 'video',
        retiredProtocol: 'hoodmagic-openai-video',
        label: 'Label retired-video-model',
        retiredAtDataVersion: 5,
        reasonCode: MODEL_PROTOCOL_RETIRED_REASON_CODE,
      },
      {
        modelConfigId: 'retired-openai-audio-model',
        mediaKind: 'audio',
        retiredProtocol: 'openai-speech',
        label: 'Label retired-openai-audio-model',
        retiredAtDataVersion: 5,
        reasonCode: MODEL_PROTOCOL_RETIRED_REASON_CODE,
      },
      {
        modelConfigId: 'retired-hoodmagic-audio-model',
        mediaKind: 'audio',
        retiredProtocol: 'hoodmagic-speech',
        label: 'Label retired-hoodmagic-audio-model',
        retiredAtDataVersion: 5,
        reasonCode: MODEL_PROTOCOL_RETIRED_REASON_CODE,
      },
    ])
    expect(JSON.stringify(result.mainOnly.catalog.mediaModelConfigs)).not.toContain('hoodmagic-openai-video')
    expect(JSON.stringify(result.mainOnly.catalog.mediaModelConfigs)).not.toContain('openai-speech')
    expect(JSON.stringify(result.mainOnly.catalog.mediaModelConfigs)).not.toContain('hoodmagic-speech')
  })

  it('emits a Main-only endpoint and credential fan-out plan while the runtime catalog projects endpoint status only', () => {
    const result = migrateProviderConfigurationV4ToV5(createMixedV4Catalog())
    const serializedPublicCatalog = JSON.stringify(result.runtimeCatalog)

    expect(result.mainOnly.migrationPlan.credentialFanOut).toHaveLength(5)
    expect(
      result.mainOnly.migrationPlan.credentialFanOut.every(
        (operation) =>
          operation.sourceCredentialId === privateCredentialId &&
          operation.targetCredentialBindingId.startsWith('v5-credential-binding:'),
      ),
    ).toBe(true)
    const connections = new Map(
      result.mainOnly.catalog.providerConnections.map((connection) => [
        `${connection.providerProfileId}:${connection.slotId}`,
        connection,
      ]),
    )
    expect(connections.get('v5-profile:mixed:openai-compatible:text-generation')?.endpointConfig).toEqual({
      baseUrl: privateBaseUrl,
    })
    expect(connections.get('v5-profile:mixed:openai-compatible:image-generation')?.endpointConfig).toEqual({
      baseUrl: privateBaseUrl,
    })
    expect(connections.get('v5-profile:mixed:hoodmagic:video-generation')?.endpointConfig).toEqual({
      baseUrl: privateBaseUrl,
    })
    expect(connections.get('v5-profile:mixed:volcengine:video-generation')?.endpointConfig).toEqual({
      region: 'cn-beijing',
    })
    expect(connections.get('v5-profile:mixed:volcengine:audio-generation')?.endpointConfig).toEqual({})
    expect(
      result.runtimeCatalog.providerConnections.every(
        (connection) =>
          connection.endpoint.status === 'configured' && Object.keys(connection.endpoint).join(',') === 'status',
      ),
    ).toBe(true)
    expect(serializedPublicCatalog).not.toContain(privateBaseUrl)
    expect(serializedPublicCatalog).not.toContain(privateCredentialId)
    expect(serializedPublicCatalog).not.toContain('v5-credential-binding:')
    expect(serializedPublicCatalog).not.toContain('baseUrl')
    expect(serializedPublicCatalog).not.toContain('credentialBindingId')
  })

  it('accepts a valid V5 catalog as an idempotent no-op', () => {
    const migrated = migrateProviderConfigurationV4ToV5(createMixedV4Catalog())
    const rerun = migrateProviderConfigurationV4ToV5(migrated.mainOnly.catalog)

    expect(rerun.status).toBe('already_migrated')
    expect(rerun.mainOnly.catalog).toBe(migrated.mainOnly.catalog)
    expect(rerun.mainOnly.migrationPlan.credentialFanOut).toEqual([])
    expect(rerun.runtimeCatalog).toEqual(migrated.runtimeCatalog)
  })

  it('fails closed for an unknown protocol without mutating the V4 input', () => {
    const source = createMixedV4Catalog()
    const sourceProfile = source.mediaProviderProfiles[0]
    if (!sourceProfile) {
      throw new Error('Mixed V4 catalog fixture must contain one profile')
    }
    const invalidSource: V4ProviderCatalogDocument = {
      ...source,
      mediaProviderProfiles: [
        {
          ...sourceProfile,
          modelConfigs: [
            ...sourceProfile.modelConfigs,
            {
              ...createModel('unknown-model', 'audio', 'volcengine-audio-generation'),
              protocol: 'unreviewed-provider-audio' as V4MediaModelConfig['protocol'],
            },
          ],
        },
      ],
    }
    const before = structuredClone(invalidSource)

    expect(() => migrateProviderConfigurationV4ToV5(invalidSource)).toThrow(ProviderConfigurationV5MigrationError)
    expect(invalidSource).toEqual(before)
  })
})
