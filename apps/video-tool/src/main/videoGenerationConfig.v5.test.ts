import { describe, expect, it, vi } from 'vitest'
import { resolveVideoV5GatewayBinding } from './features/generation/video/VideoV5RuntimeBinding'
import type { MainOnlyResolvedProviderRuntimeBinding } from './media/mediaConfigurationV5Service'

import { resolveVideoGenerationConfig } from './videoGenerationConfig'

const activeBinding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'video-model-v5',
  providerProfileId: 'provider-profile-v5',
  providerConnectionId: 'provider-connection-v5',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  mediaKind: 'video',
  upstreamModel: 'doubao-seedance-2-0-260128',
  endpointSchemaId: 'endpoint.volcengine-ark.v1',
  endpointConfig: { region: 'cn-beijing' },
  credentials: { apiKey: 'redacted-video-credential' },
  capabilitySchemaId: 'capability.volcengine.seedance.v1',
  capabilityValues: {
    supportedResolutions: ['720p'],
    supportedRatios: ['adaptive'],
    durationMin: 5,
    durationMax: 5,
    supportsAudio: false,
    supportsWebSearch: false,
    supportsLastFrame: false,
  },
  ...overrides,
})

describe('resolveVideoGenerationConfig V5', () => {
  it('resolves a retained direct-video model exclusively from a Main-owned V5 binding', async () => {
    const resolveRuntimeBinding = vi.fn(async () => activeBinding())

    const resolved = await resolveVideoGenerationConfig('video-model-v5', {
      directTaskRuntime: true,
      resolveRuntimeBinding,
    })

    expect(resolveRuntimeBinding).toHaveBeenCalledWith('video-model-v5', 'video')
    expect(resolved).toMatchObject({
      providerProfileId: 'provider-profile-v5',
      providerConnectionId: 'provider-connection-v5',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      upstreamModel: 'doubao-seedance-2-0-260128',
      legacyProvider: 'volcengine',
    })
    expect(resolved).not.toHaveProperty('providerBaseUrl')
    expect(resolved).not.toHaveProperty('protocol')
    expect(JSON.stringify({ ...resolved, config: undefined })).not.toContain('main-only-video-credential')
    expect(JSON.stringify({ ...resolved, config: undefined })).not.toContain('https://')
  })

  it('normalizes omitted smart-duration capability identically for Chat and Canvas', async () => {
    const runtimeBinding = activeBinding()
    const canvasBinding = resolveVideoV5GatewayBinding(runtimeBinding)
    const chatConfig = await resolveVideoGenerationConfig('video-model-v5', {
      directTaskRuntime: true,
      resolveRuntimeBinding: vi.fn(async () => runtimeBinding),
    })

    expect(canvasBinding.config.models?.[0]?.allowSmartDuration).toBe(false)
    expect(chatConfig.config.models?.[0]?.allowSmartDuration).toBe(canvasBinding.config.models?.[0]?.allowSmartDuration)
  })

  it('does not silently remap a retired video protocol into an active executor', async () => {
    await expect(
      resolveVideoGenerationConfig('retired-video-model', {
        directTaskRuntime: true,
        resolveRuntimeBinding: vi.fn(async () => activeBinding({ adapterId: 'hoodmagic-openai-video' as never })),
      }),
    ).rejects.toMatchObject({ code: 'model_protocol_retired' })
  })
})
