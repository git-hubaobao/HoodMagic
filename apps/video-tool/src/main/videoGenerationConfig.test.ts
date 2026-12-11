import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from './media/mediaConfigurationV5Service'

import {
  resolveDefaultVideoGenerationConfig,
  resolveVideoGenerationConfig,
  resolveVideoTaskGenerationConfig,
} from './videoGenerationConfig'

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

const activeTask = (): VideoTask => ({
  id: 'task-v5',
  provider: 'volcengine',
  providerProfileId: 'provider-profile-v5',
  providerConnectionId: 'provider-connection-v5',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  modelConfigId: 'video-model-v5',
  upstreamModel: 'doubao-seedance-2-0-260128',
  status: 'running',
  model: 'doubao-seedance-2-0-260128',
  createdAt: '2026-09-04T00:00:00.000Z',
  updatedAt: '2026-09-04T00:00:00.000Z',
})

describe('videoGenerationConfig', () => {
  it('returns URL-free V5 task identity while keeping endpoint and credentials Main-only', async () => {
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
    expect(JSON.stringify({ ...resolved, config: undefined })).not.toMatch(/main-only-video-credential|https?:\/\//u)
  })

  it('uses no V4 default when a V5 default ID is not explicitly supplied', async () => {
    await expect(
      resolveDefaultVideoGenerationConfig('text-to-video', {
        readData: vi.fn(),
        resolveRuntimeBinding: vi.fn(async () => activeBinding()),
      }),
    ).resolves.toBeUndefined()
  })

  it('rejects missing or retired historical task bindings without reading a current model by name', async () => {
    const resolveRuntimeBinding = vi.fn(async () => activeBinding())
    const legacyTask: VideoTask = {
      id: 'legacy-task',
      provider: 'hoodmagic',
      providerBaseUrl: 'https://retired.example.test',
      protocol: 'hoodmagic-openai-video',
      status: 'running',
      model: 'legacy-model',
      createdAt: '2026-09-04T00:00:00.000Z',
      updatedAt: '2026-09-04T00:00:00.000Z',
    }

    await expect(
      resolveVideoTaskGenerationConfig(legacyTask, { directTaskRuntime: true, resolveRuntimeBinding }),
    ).rejects.toMatchObject({ code: 'model_protocol_retired' })
    expect(resolveRuntimeBinding).not.toHaveBeenCalled()
  })

  it('rejects a retained task when its V5 binding has changed', async () => {
    await expect(
      resolveVideoTaskGenerationConfig(activeTask(), {
        directTaskRuntime: true,
        resolveRuntimeBinding: vi.fn(async () => activeBinding({ providerConnectionId: 'other-connection' })),
      }),
    ).rejects.toMatchObject({ code: 'model_runtime_binding_changed' })
  })
})
