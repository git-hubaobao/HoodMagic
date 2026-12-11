import { describe, expect, it } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'

import { resolveVideoV5GatewayBinding } from './VideoV5RuntimeBinding'

const capabilityValues = Object.freeze({
  supportedResolutions: ['720p', '1080p'],
  supportedRatios: ['16:9', '9:16'],
  durationMin: 4,
  durationMax: 12,
  supportsAudio: true,
  supportsWebSearch: true,
  supportsLastFrame: true,
  allowSmartDuration: true,
})

const binding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding =>
  Object.freeze({
    modelConfigId: 'video-model-1',
    providerProfileId: 'video-profile-1',
    providerConnectionId: 'video-connection-1',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    mediaKind: 'video',
    upstreamModel: 'doubao-seedance-2-0-260128',
    endpointSchemaId: 'endpoint.volcengine-ark.v1',
    endpointConfig: Object.freeze({ region: 'cn-beijing' }),
    credentials: Object.freeze({ apiKey: 'test-api-key' }),
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    capabilityValues,
    ...overrides,
  })

describe('resolveVideoV5GatewayBinding', () => {
  it('freezes Volcengine V5 adapter, contract and Connection identity for an active executor', () => {
    const resolved = resolveVideoV5GatewayBinding(binding())

    expect(resolved).toMatchObject({
      provider: 'volcengine',
      accountScope: 'video-connection-1',
      providerProfileId: 'video-profile-1',
      modelConfigId: 'video-model-1',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      contract: 'volcengine.seedance.v1',
      config: {
        provider: 'volcengine',
        baseUrl: 'https://ark.cn-beijing.volces.com',
        defaultModel: 'doubao-seedance-2-0-260128',
      },
    })
    expect(resolved.config.models?.[0]).toMatchObject({
      supportsOmniReference: false,
      supportsFirstFrame: false,
      supportsFirstLastFrame: false,
    })
    expect(JSON.stringify(resolved)).not.toContain('credentialBindingId')
  })

  it('defaults an omitted legacy smart-duration capability to false for Canvas video execution', () => {
    const { allowSmartDuration: _omitted, ...capabilitiesWithoutLegacySmartDuration } = capabilityValues

    const resolved = resolveVideoV5GatewayBinding(
      binding({
        capabilityValues: Object.freeze(capabilitiesWithoutLegacySmartDuration),
      }),
    )

    expect(resolved.config.models?.[0]?.allowSmartDuration).toBe(false)
  })

  it.each(['hoodmagic.seedance', 'moyu.video'])('rejects retired %s before building any runtime route', adapterId => {
    expect(() => resolveVideoV5GatewayBinding(binding({ adapterId }))).toThrow('model_protocol_retired')
  })

  it('preserves reviewed Fast capabilities while keeping stable opt-in defaults', () => {
    const resolved = resolveVideoV5GatewayBinding(
      binding({
        adapterId: 'volcengine.seedance',
        endpointSchemaId: 'endpoint.volcengine-ark.v1',
        endpointConfig: Object.freeze({ region: 'cn-beijing' }),
        capabilitySchemaId: 'capability.volcengine.seedance.v1',
        capabilityValues: Object.freeze({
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
        }),
      }),
    )

    expect(resolved.config).toMatchObject({
      defaultResolution: '720p',
      defaultRatio: 'adaptive',
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
    })
    expect(resolved.config.models?.[0]).toMatchObject({
      supportedResolutions: ['480p', '720p'],
      supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
      durationMin: 4,
      durationMax: 15,
      allowSmartDuration: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsReturnLastFrame: true,
      supportsOmniReference: true,
      supportsFirstFrame: true,
      supportsFirstLastFrame: true,
    })
  })

  it('routes only documented MiniMax H3 values with safe concrete defaults', () => {
    const resolved = resolveVideoV5GatewayBinding(
      binding({
        adapterId: 'minimax.h3',
        upstreamModel: 'MiniMax-H3',
        endpointSchemaId: 'endpoint.minimax-h3.v1',
        endpointConfig: Object.freeze({ baseUrl: 'https://api.minimax.cn' }),
        capabilitySchemaId: 'capability.minimax.h3.v1',
        capabilityValues: Object.freeze({
          supportedResolutions: ['768p', '2k'],
          supportedRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
          durationMin: 4,
          durationMax: 15,
          allowSmartDuration: false,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsLastFrame: false,
          supportsOmniReference: true,
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
        }),
      }),
    )

    expect(resolved).toMatchObject({
      provider: 'minimax',
      adapterId: 'minimax.h3',
      contract: 'minimax.h3.v1',
      config: {
        baseUrl: 'https://api.minimax.cn/',
        defaultModel: 'MiniMax-H3',
        defaultResolution: '768p',
        defaultRatio: '16:9',
        defaultDuration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    })
  })

  it('rejects arbitrary MiniMax catalog capability and model claims before an adapter can run', () => {
    expect(() =>
      resolveVideoV5GatewayBinding(
        binding({
          adapterId: 'minimax.h3',
          upstreamModel: 'MiniMax-H3-Max',
          endpointSchemaId: 'endpoint.minimax-h3.v1',
          endpointConfig: Object.freeze({ baseUrl: 'https://api.minimax.cn' }),
          capabilitySchemaId: 'capability.minimax.h3.v1',
          capabilityValues: Object.freeze({
            supportedResolutions: ['768p', '2k'],
            supportedRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
            durationMin: 4,
            durationMax: 15,
            allowSmartDuration: false,
            supportsAudio: false,
            supportsWebSearch: false,
            supportsLastFrame: true,
            supportsOmniReference: true,
            supportsFirstFrame: true,
            supportsFirstLastFrame: true,
          }),
        }),
      ),
    ).toThrow('video_generation_runtime_binding_invalid')
  })

  it('rejects a persisted 1080p capability claim for the exact official Fast binding', () => {
    expect(() =>
      resolveVideoV5GatewayBinding(
        binding({
          adapterId: 'volcengine.seedance',
          endpointSchemaId: 'endpoint.volcengine-ark.v1',
          endpointConfig: Object.freeze({ region: 'cn-beijing' }),
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          upstreamModel: 'doubao-seedance-2-0-fast-260128',
          capabilityValues: Object.freeze({
            ...capabilityValues,
            supportedResolutions: ['480p', '720p', '1080p'],
          }),
        }),
      ),
    ).toThrow('video_generation_runtime_binding_invalid')
  })

  it('rejects the retired video protocol with the stable tombstone reason', () => {
    expect(() => resolveVideoV5GatewayBinding(binding({ adapterId: 'hoodmagic-openai-video' }))).toThrow(
      'model_protocol_retired',
    )
  })

  it('rejects an insecure generic custom endpoint before constructing a provider binding', () => {
    expect(() =>
      resolveVideoV5GatewayBinding(
        binding({
          adapterId: 'volcengine.seedance',
          endpointSchemaId: 'endpoint.volcengine-ark.v1',
          providerDefinitionId: 'third-party-compatible',
          transport: { endpoint: 'http://provider.example.test/v1' } as NonNullable<MainOnlyResolvedProviderRuntimeBinding['transport']>,
          endpointConfig: Object.freeze({ baseUrl: 'http://provider.example.test/v1' }),
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
        }),
      ),
    ).toThrow('video_generation_runtime_binding_invalid')
  })
})

it('retains official SD2 4k capability with 720p/5s/adaptive defaults and rejects forged 1.5 omni support', () => {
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
    supportsWatermark: true,
    supportsSeed: false,
  }
  const resolved = resolveVideoV5GatewayBinding(binding({ capabilityValues: capabilities }))
  expect(resolved.config).toMatchObject({ defaultResolution: '720p', defaultDuration: 5, defaultRatio: 'adaptive' })
  expect(resolved.config.models?.[0]).toMatchObject({
    supportedResolutions: capabilities.supportedResolutions,
    supportsSeed: false,
    supportsWatermark: true,
    allowSmartDuration: true,
  })
  expect(() =>
    resolveVideoV5GatewayBinding(
      binding({
        upstreamModel: 'doubao-seedance-1-5-Pro-251215',
        capabilityValues: {
          ...capabilities,
          supportedResolutions: ['480p', '720p', '1080p'],
          durationMax: 12,
          supportsWebSearch: false,
          supportsSeed: true,
        },
      }),
    ),
  ).toThrow('video_generation_runtime_binding_invalid')
})
it.each(['volcengine.seedance', 'minimax.h3', 'bailian.wan'] as const)(
  'resolves the declared third-party %s protocol independently of model vendor',
  (adapterId) => {
    const base = binding({
      providerDefinitionId: 'third-party-compatible',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      endpointConfig: { baseUrl: 'https://relay.test/proxy/v1' },
      adapterId,
    })
    const value =
      adapterId === 'minimax.h3'
        ? {
            ...base,
            upstreamModel: 'MiniMax-H3',
            capabilityValues: {
              supportedResolutions: ['768p', '2k'],
              supportedRatios: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
              durationMin: 4,
              durationMax: 15,
              supportsAudio: false,
              supportsWebSearch: false,
              supportsLastFrame: false,
              supportsOmniReference: true,
              supportsFirstFrame: true,
              supportsFirstLastFrame: true,
              allowSmartDuration: false,
            },
          }
        : adapterId === 'bailian.wan'
          ? {
              ...base,
              upstreamModel: 'wan3.0-video',
              capabilityValues: { ...capabilityValues, supportsWebSearch: false, supportsLastFrame: false },
            }
          : base
    const resolved = resolveVideoV5GatewayBinding(value)
    expect(resolved.contract).toBe(`third-party.${resolved.provider}.v1`)
    expect(resolved.config).toMatchObject({
      transportContract: 'third-party-video-v1',
      routingScope: 'video-connection-1',
      baseUrl: 'https://relay.test/proxy/v1',
    })
  },
)
