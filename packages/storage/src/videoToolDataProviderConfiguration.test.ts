import { describe, expect, it } from 'vitest'

import { createDefaultVideoToolData } from './videoToolDataDefaults'
import { sanitizeProviderConfigurationV5 } from './videoToolDataProviderConfiguration'

describe('sanitizeProviderConfigurationV5', () => {
  it('strictly preserves boolean smart-duration values through JSON round-trips', () => {
    const settings = createDefaultVideoToolData().settings
    const source = {
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [
          {
            id: 'hoodmagic-profile',
            providerDefinitionId: 'hoodmagic',
            name: 'HoodMagic',
            enabled: true,
          },
        ],
        providerConnections: [
          {
            id: 'hoodmagic-video-connection',
            providerProfileId: 'hoodmagic-profile',
            slotId: 'video-generation',
            endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
            endpointConfig: { baseUrl: 'https://provider.example.test/v1' },
            credentialSchemaId: 'credential.hoodmagic-bearer.v1',
            credentialBindingId: 'hoodmagic-binding',
            enabled: true,
          },
        ],
        mediaModelConfigs: [
          {
            id: 'smart-duration-enabled',
            providerConnectionId: 'hoodmagic-video-connection',
            mediaKind: 'video',
            label: 'Smart duration enabled',
            upstreamModel: 'doubao-seedance-2-0-fast-260128',
            adapterId: 'hoodmagic.seedance',
            contractVersion: 1,
            capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
            capabilityValues: {
              supportedResolutions: ['480p', '720p'],
              supportedRatios: ['adaptive', '16:9'],
              durationMin: 4,
              durationMax: 15,
              allowSmartDuration: true,
            },
            enabled: true,
          },
          {
            id: 'smart-duration-disabled',
            providerConnectionId: 'hoodmagic-video-connection',
            mediaKind: 'video',
            label: 'Smart duration disabled',
            upstreamModel: 'custom-video-model',
            adapterId: 'hoodmagic.seedance',
            contractVersion: 1,
            capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
            capabilityValues: {
              supportedResolutions: ['720p'],
              supportedRatios: ['adaptive'],
              durationMin: 5,
              durationMax: 5,
              allowSmartDuration: false,
            },
            enabled: false,
          },
          {
            id: 'smart-duration-malformed',
            providerConnectionId: 'hoodmagic-video-connection',
            mediaKind: 'video',
            label: 'Malformed smart duration',
            upstreamModel: 'malformed-video-model',
            adapterId: 'hoodmagic.seedance',
            contractVersion: 1,
            capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
            capabilityValues: {
              durationMin: 5,
              durationMax: 5,
              allowSmartDuration: 'false',
            },
            enabled: false,
          },
        ],
        retiredModelBindings: [],
        defaults: {
          defaultVideoModelId: 'smart-duration-enabled',
        },
      },
    }

    const first = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify(source)), 4, settings)
    const second = sanitizeProviderConfigurationV5(
      JSON.parse(JSON.stringify({ providerConfigurationV5: first })),
      4,
      settings,
    )

    expect(first.mediaModelConfigs.map((model) => model.capabilityValues.allowSmartDuration)).toEqual([
      true,
      false,
      undefined,
    ])
    expect(second).toEqual(first)
    expect(JSON.parse(JSON.stringify(second))).toEqual(JSON.parse(JSON.stringify(first)))
  })

  it('retains legacy Volcengine identities and a disabled default through repeated reads', () => {
    const settings = createDefaultVideoToolData().settings
    const source = {
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [
          {
            id: 'legacy-volcengine-profile',
            providerDefinitionId: 'volcengine',
            name: 'Legacy Volcengine',
            enabled: true,
          },
        ],
        providerConnections: [
          {
            id: 'legacy-seedance-connection',
            providerProfileId: 'legacy-volcengine-profile',
            slotId: 'video-generation',
            endpointSchemaId: 'endpoint.volcengine-ark.v1',
            endpointConfig: { region: 'cn-beijing' },
            credentialSchemaId: 'credential.volcengine-ark.v1',
            credentialBindingId: 'legacy-seedance-binding',
            enabled: true,
          },
          {
            id: 'legacy-audio-connection',
            providerProfileId: 'legacy-volcengine-profile',
            slotId: 'audio-generation',
            endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
            endpointConfig: {},
            credentialSchemaId: 'credential.volcengine-seed-audio.v1',
            credentialBindingId: 'legacy-audio-binding',
            enabled: true,
          },
        ],
        mediaModelConfigs: [
          {
            id: 'legacy-seedance-model',
            providerConnectionId: 'legacy-seedance-connection',
            mediaKind: 'video',
            label: 'Seedance',
            upstreamModel: 'doubao-seedance-2-0-260128',
            adapterId: 'volcengine.seedance',
            contractVersion: 1,
            capabilitySchemaId: 'capability.volcengine.seedance.v1',
            capabilityValues: {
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
            },
            enabled: true,
          },
          {
            id: 'legacy-seed-audio-model',
            providerConnectionId: 'legacy-audio-connection',
            mediaKind: 'audio',
            label: 'Seed Audio',
            upstreamModel: 'seed-audio-1.0',
            adapterId: 'volcengine.seed-audio',
            contractVersion: 1,
            capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
            capabilityValues: {
              operation: 'audio_generation',
              maxInputChars: 3000,
              maxOutputDurationSeconds: 120,
              maxImageReferences: 0,
              maxAudioReferences: 3,
              allowsMixedReferences: false,
            },
            enabled: false,
          },
        ],
        retiredModelBindings: [],
        defaults: {
          defaultVideoModelId: 'legacy-seedance-model',
          defaultAudioModelId: 'legacy-seed-audio-model',
      defaultSpeechModelId: 'legacy-seed-audio-model',
        },
      },
    }

    const first = sanitizeProviderConfigurationV5(source, 4, settings)
    const second = sanitizeProviderConfigurationV5({ providerConfigurationV5: structuredClone(first) }, 4, settings)

    expect(second).toEqual(first)
    expect(
      second.providerConnections.map((connection) => [connection.id, connection.slotId, connection.enabled]),
    ).toEqual([
      ['legacy-seedance-connection', 'video-generation', true],
      ['legacy-audio-connection', 'audio-generation', true],
    ])
    expect(second.mediaModelConfigs.map((model) => [model.id, model.enabled])).toEqual([
      ['legacy-seedance-model', true],
      ['legacy-seed-audio-model', false],
    ])
    expect(second.defaults).toEqual({
      defaultVideoModelId: 'legacy-seedance-model',
      defaultAudioModelId: 'legacy-seed-audio-model',
      defaultSpeechModelId: 'legacy-seed-audio-model',
    })
  })

  it('retains reviewed MiniMax and Ark V5 contracts through a restart read without rewriting their identities', () => {
    const settings = createDefaultVideoToolData().settings
    const source = {
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [
          {
            id: 'minimax-profile',
            providerDefinitionId: 'minimax',
            name: 'Legacy MiniMax H3',
            enabled: true,
          },
          {
            id: 'volcengine-profile',
            providerDefinitionId: 'volcengine',
            name: 'Ark account',
            enabled: true,
          },
        ],
        providerConnections: [
          {
            id: 'minimax-video-connection',
            providerProfileId: 'minimax-profile',
            slotId: 'video-generation',
            endpointSchemaId: 'endpoint.minimax-h3.v1',
            endpointConfig: { baseUrl: 'https://relay.example.test/minimax/v1' },
            credentialSchemaId: 'credential.minimax-bearer.v1',
            credentialBindingId: 'minimax-video-binding',
            enabled: true,
          },
          {
            id: 'ark-image-connection',
            providerProfileId: 'volcengine-profile',
            slotId: 'image-generation',
            endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
            endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com' },
            credentialSchemaId: 'credential.volcengine-ark.v1',
            credentialBindingId: 'ark-image-binding',
            enabled: true,
          },
        ],
        mediaModelConfigs: [
          {
            id: 'minimax-h3-model',
            providerConnectionId: 'minimax-video-connection',
            mediaKind: 'video',
            label: 'MiniMax H3',
            upstreamModel: 'MiniMax-H3',
            adapterId: 'minimax.h3',
            contractVersion: 1,
            capabilitySchemaId: 'capability.minimax.h3.v1',
            capabilityValues: {
              supportedResolutions: ['768p', '2k'],
              supportedRatios: ['16:9'],
              durationMin: 5,
              durationMax: 15,
            },
            enabled: true,
          },
          {
            id: 'ark-image-model',
            providerConnectionId: 'ark-image-connection',
            mediaKind: 'image',
            label: 'Ark Seedream',
            upstreamModel: 'doubao-seedream-5-0-pro-260628',
            adapterId: 'volcengine.ark-images',
            contractVersion: 1,
            capabilitySchemaId: 'capability.volcengine.ark-images.v1',
            capabilityValues: {
              textToImage: true,
              referenceImage: false,
              maskedEdit: false,
              supportedSizes: ['1024x1024'],
            },
            enabled: true,
          },
        ],
        retiredModelBindings: [],
        defaults: {
          defaultImageModelId: 'ark-image-model',
          defaultVideoModelId: 'minimax-h3-model',
        },
      },
    }

    const first = sanitizeProviderConfigurationV5(source, 4, settings)
    const second = sanitizeProviderConfigurationV5({ providerConfigurationV5: structuredClone(first) }, 4, settings)

    expect(second).toEqual(first)
    expect(second.providerConnections.map((connection) => [connection.id, connection.endpointSchemaId])).toEqual([
      ['minimax-video-connection', 'endpoint.minimax-h3.v1'],
      ['ark-image-connection', 'endpoint.volcengine-seedance-url.v1'],
    ])
    expect(second.mediaModelConfigs.map((model) => [model.id, model.adapterId, model.capabilitySchemaId])).toEqual([
      ['minimax-h3-model', 'minimax.h3', 'capability.minimax.h3.v1'],
      ['ark-image-model', 'volcengine.ark-images', 'capability.volcengine.ark-images.v1'],
    ])
  })
})

it('keeps official video 4k and all contract flags through repeated persistence normalization', () => {
  const capabilities = {
    supportedResolutions: ['480p', '720p', '1080p', '4k'],
    supportedRatios: ['adaptive', '16:9'],
    durationMin: 4,
    durationMax: 15,
    allowSmartDuration: true,
    supportsAudio: true,
    supportsWebSearch: true,
    supportsLastFrame: true,
    supportsOmniReference: true,
    supportsFirstFrame: true,
    supportsFirstLastFrame: true,
    supportsSeed: false,
    supportsWatermark: true,
    supportsCameraFixed: false,
    supportsEdit: true,
    supportsExtend: true,
    supportsTextToVideo: true,
    supportsAvatar: false,
    supportsLipSync: false,
    supportsMotionControl: false,
    videoCapabilityRevision: 3,
  }
  const source = {
    providerConfigurationV5: {
      version: 5,
      providerProfiles: [
        { id: 'official-profile', providerDefinitionId: 'volcengine', name: 'Official', enabled: true },
      ],
      providerConnections: [
        {
          id: 'official-connection',
          providerProfileId: 'official-profile',
          slotId: 'video-generation',
          endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
          endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
          credentialSchemaId: 'credential.volcengine-ark.v1',
          credentialBindingId: 'synthetic-reference',
          enabled: true,
        },
      ],
      mediaModelConfigs: [
        {
          id: 'official-model',
          providerConnectionId: 'official-connection',
          mediaKind: 'video',
          label: 'My SD2',
          upstreamModel: 'doubao-seedance-2-0-260128',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          capabilityValues: capabilities,
          enabled: true,
        },
      ],
      retiredModelBindings: [],
      defaults: { defaultVideoModelId: 'official-model' },
    },
  }
  const settings = createDefaultVideoToolData().settings
  const first = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify(source)), 5, settings)
  const second = sanitizeProviderConfigurationV5(
    JSON.parse(JSON.stringify({ providerConfigurationV5: first })),
    5,
    settings,
  )
  expect(first.mediaModelConfigs[0]?.capabilityValues).toEqual(capabilities)
  expect(second).toEqual(first)
  expect(second.defaults.defaultVideoModelId).toBe('official-model')
})

it.each(['volcengine', 'hoodmagic'])('preserves typed operation flags for the %s Seedance codec without inventing support', (provider) => {
  const settings = createDefaultVideoToolData().settings
  const values = [
    { supportsEdit: true, supportsExtend: true },
    { supportsEdit: false, supportsExtend: false },
    { supportsEdit: true, supportsExtend: false },
    { supportsEdit: 'true', supportsExtend: 1, supportsTextToVideo: 'true', supportsAvatar: 1, supportsLipSync: null, supportsMotionControl: [], unknownOperation: true },
    {},
  ]
  const source = {
    providerConfigurationV5: {
      version: 5,
      providerProfiles: [{ id: 'profile', providerDefinitionId: provider, name: 'Synthetic codec test', enabled: true }],
      providerConnections: [{
        id: 'connection', providerProfileId: 'profile', slotId: 'video-generation',
        endpointSchemaId: provider === 'volcengine' ? 'endpoint.volcengine-seedance-url.v1' : 'endpoint.hoodmagic-seedance.v1',
        endpointConfig: { baseUrl: 'https://fixture.example.test/v1' },
        credentialSchemaId: provider === 'volcengine' ? 'credential.volcengine-ark.v1' : 'credential.hoodmagic-bearer.v1',
        credentialBindingId: 'synthetic-reference', enabled: true,
      }],
      mediaModelConfigs: values.map((flags, index) => ({
        id: 'model-' + index, providerConnectionId: 'connection', mediaKind: 'video',
        label: 'Synthetic codec ' + index, upstreamModel: 'codec-fixture-' + index,
        adapterId: provider + '.seedance', contractVersion: 1,
        capabilitySchemaId: 'capability.' + provider + '.seedance.v1',
        capabilityValues: { durationMin: 4, durationMax: 15, videoCapabilityRevision: 3, ...flags },
        enabled: index === 0,
      })),
      retiredModelBindings: [], defaults: { defaultVideoModelId: 'model-0' },
    },
  }
  const first = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify(source)), 4, settings)
  const reopened = sanitizeProviderConfigurationV5(JSON.parse(JSON.stringify({ providerConfigurationV5: first })), 4, settings)
  expect(reopened).toEqual(first)
  expect(reopened.mediaModelConfigs.map(model => [model.capabilityValues.supportsEdit, model.capabilityValues.supportsExtend]))
    .toEqual([[true, true], [false, false], [true, false], [undefined, undefined], [undefined, undefined]])
  for (const key of ['supportsTextToVideo', 'supportsAvatar', 'supportsLipSync', 'supportsMotionControl', 'unknownOperation']) {
    expect(reopened.mediaModelConfigs[3]?.capabilityValues).not.toHaveProperty(key)
  }
  expect(reopened.mediaModelConfigs.map(model => model.arkRevision3RepairBlocked))
    .toEqual([undefined, undefined, undefined, provider === 'volcengine' ? true : undefined, undefined])
  expect(reopened.mediaModelConfigs.map(model => model.enabled)).toEqual([true, false, false, false, false])
  expect(reopened.defaults).toEqual(source.providerConfigurationV5.defaults)
})

it.each(['doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-5-260628'])(
  'preserves raw revision-two normalization conflicts for %s across repeated reads', upstreamModel => {
    const settings = createDefaultVideoToolData().settings
    const clean = {
      supportedResolutions: ['720p'], supportedRatios: ['adaptive'],
      durationMin: 4, durationMax: 12, videoCapabilityRevision: 2,
    }
    const source = (capabilityValues: Record<string, unknown>) => ({ providerConfigurationV5: {
      version: 5,
      providerProfiles: [{ id: 'profile', providerDefinitionId: 'volcengine', connectionKind: 'official', name: 'Fixture', enabled: true }],
      providerConnections: [{ id: 'connection', providerProfileId: 'profile', slotId: 'video-generation',
        endpointSchemaId: 'endpoint.volcengine-seedance-url.v1', endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
        credentialSchemaId: 'credential.volcengine-ark.v1', credentialBindingId: 'test-owned-binding', enabled: true }],
      mediaModelConfigs: [{ id: 'model', providerConnectionId: 'connection', mediaKind: 'video',
        label: 'Preserved label', upstreamModel, adapterId: 'volcengine.seedance', contractVersion: 1,
        capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues, enabled: false }],
      retiredModelBindings: [], defaults: { defaultVideoModelId: 'model' },
    } })
    expect(sanitizeProviderConfigurationV5(source(clean), 5, settings).mediaModelConfigs[0])
      .not.toHaveProperty('arkRevision3RepairBlocked')
    for (const patch of [
      { unexpectedCapability: true },
      { supportsEdit: 'true', supportsExtend: 1 },
      { supportedResolutions: ['720p', '720p'] },
      { supportedRatios: ['adaptive', 'not-a-ratio'] },
      { durationMin: -1 },
    ]) {
      const raw = source({ ...clean, ...patch })
      const original = JSON.stringify(raw)
      const first = sanitizeProviderConfigurationV5(raw, 5, settings)
      expect(JSON.stringify(raw)).toBe(original)
      expect(first.mediaModelConfigs[0]).toMatchObject({
        id: 'model', label: 'Preserved label', enabled: false, arkRevision3RepairBlocked: true,
      })
      expect(first.defaults).toEqual(raw.providerConfigurationV5.defaults)
      const reopened = sanitizeProviderConfigurationV5({ providerConfigurationV5: structuredClone(first) }, 5, settings)
      expect(reopened).toEqual(first)
      expect(reopened.mediaModelConfigs[0]?.capabilityValues).not.toHaveProperty('arkRevision3RepairBlocked')
    }
  },
)

it.each(['doubao-seedance-1-5-Pro-251215', 'doubao-seedance-2-5-260628'])(
  'retains the actual V4 Seedance migration identity, fixed official schema and raw evidence for %s', upstreamModel => {
    const pro = upstreamModel === 'doubao-seedance-1-5-Pro-251215'
    const capabilities = {
      supportedResolutions: ['480p', '720p', '1080p'],
      supportedRatios: ['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
      durationMin: 4, durationMax: pro ? 12 : 30, allowSmartDuration: true,
      supportsAudio: true, supportsWebSearch: !pro, supportsLastFrame: true,
      supportsOmniReference: !pro, supportsFirstFrame: true, supportsFirstLastFrame: true,
      supportsWatermark: true, supportsSeed: pro, supportsCameraFixed: pro, videoCapabilityRevision: 2,
    }
    const settings = { ...createDefaultVideoToolData().settings, defaultVideoModelId: 'legacy-model' }
    for (const enabled of [true, false]) {
      const source = { version: 4, mediaProviderProfiles: [{
        id: 'fixture-v4', name: 'Preserved old profile', enabled: true,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', credentialId: 'fixture-old-credential',
        modelConfigs: [{ id: 'legacy-model', providerId: 'fixture-v4', mediaKind: 'video',
          protocol: 'volcengine-seedance', label: 'Preserved old model label', upstreamModel, enabled, capabilities }],
      }] }
      const before = JSON.stringify(source)
      const catalog = sanitizeProviderConfigurationV5(source, 4, settings)
      const profileId = 'v5-profile:fixture-v4:volcengine'
      const connectionId = 'v5-connection:fixture-v4:volcengine:video-generation'
      expect(catalog.providerProfiles).toEqual([{ id: profileId, providerDefinitionId: 'volcengine', name: 'Preserved old profile', enabled: true }])
      expect(catalog.providerConnections).toEqual([{ id: connectionId, providerProfileId: profileId,
        slotId: 'video-generation', endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: { region: 'cn-beijing' },
        credentialSchemaId: 'credential.volcengine-ark.v1', credentialBindingId: `v5-credential-binding:${connectionId}`, enabled: true }])
      expect(catalog.mediaModelConfigs[0]).toMatchObject({ id: 'legacy-model', providerConnectionId: connectionId,
        label: 'Preserved old model label', upstreamModel, enabled, capabilityValues: capabilities })
      expect(catalog.mediaModelConfigs[0]).not.toHaveProperty('arkRevision3RepairBlocked')
      expect(catalog.mediaModelConfigs[0]).not.toHaveProperty('catalogSource')
      expect(catalog.defaults).toEqual({ defaultVideoModelId: 'legacy-model' })
      expect(JSON.stringify(source)).toBe(before)
      expect(sanitizeProviderConfigurationV5({ providerConfigurationV5: JSON.parse(JSON.stringify(catalog)) }, 5, settings)).toEqual(catalog)

      const malformed = { ...source, mediaProviderProfiles: source.mediaProviderProfiles.map(profile => ({
        ...profile, modelConfigs: profile.modelConfigs.map(model => ({ ...model, capabilities: {
          ...model.capabilities, supportsEdit: 'false', supportsExtend: 1,
        } })),
      })) }
      const denied = sanitizeProviderConfigurationV5(malformed, 4, settings)
      expect(denied.mediaModelConfigs[0]).toMatchObject({ enabled, arkRevision3RepairBlocked: true })
      expect(sanitizeProviderConfigurationV5({ providerConfigurationV5: JSON.parse(JSON.stringify(denied)) }, 5, settings)).toEqual(denied)
    }
  },
)
