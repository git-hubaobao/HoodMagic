import type { ImageArtifact, ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import {
  commitImageTaskArtifacts,
  createDefaultObjectStorageConfig,
  createDefaultVideoToolData,
  createDefaultLegacyVideoToolSettings,
  mergeRedactedObjectStorageConfig,
  redactObjectStorageConfig,
  removeImageProviderProfile,
  reconcileMediaCatalogDefaults,
  sanitizeObjectStorageConfig,
  sanitizeMediaProviderProfiles,
  sanitizeVideoToolData,
  toSafeImageProviderProfiles,
  toSafeVideoToolSettings,
  upsertImageArtifact,
  upsertImageProviderProfile,
  upsertImageTask,
} from './index'

const mediaProfile = (overrides: Record<string, unknown> = {}) => ({
  id: 'media-provider-1',
  name: 'Unified relay',
  baseUrl: 'https://relay.example.test/v1',
  credentialId: 'credential-media-1',
  enabled: true,
  modelConfigs: [
    {
      id: 'media-image-1',
      providerId: 'media-provider-1',
      mediaKind: 'image',
      label: 'Shared label',
      upstreamModel: 'gpt-image-2',
      protocol: 'openai-images',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
      maxReferenceImages: 0,
    },
  ],
  ...overrides,
})

const legacyProviderConfig = (provider: 'hoodmagic' | 'volcengine') => ({
  provider,
  baseUrl: provider === 'volcengine' ? 'https://volcengine.example.test' : 'https://hoodmagic.example.test',
  apiKey: '',
  defaultModel: 'legacy-model',
  defaultResolution: '720p',
  defaultRatio: 'adaptive',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
})

const profile: ImageProviderProfile = {
  id: 'profile-1',
  name: 'Images Provider',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example.test',
  credentialId: 'credential-1',
  defaultModelConfigId: 'deleted-default-model',
  modelConfigs: [
    {
      id: 'model-1',
      label: 'Model One',
      upstreamModel: 'Vendor/Model-V1',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 4,
      maxReferenceImages: 2,
    },
  ],
  timeoutMs: 60_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: true,
}

const task: ImageTask = {
  id: 'image-task-1',
  type: 'image_generation',
  status: 'succeeded',
  request: {
    providerProfileId: profile.id,
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'Vendor/Model-V1',
    configurationFingerprint: 'fingerprint-1',
    prompt: 'Create an image',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'run-1' },
  },
  result: { artifactIds: ['artifact-1'], outputCount: 1, failedOutputCount: 0 },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:01.000Z',
  startedAt: '2026-07-17T00:00:00.100Z',
  finishedAt: '2026-07-17T00:00:01.000Z',
}

const artifact: ImageArtifact = {
  id: 'artifact-1',
  taskId: task.id,
  outputId: 'output-1',
  outputIndex: 0,
  filePath: 'C:\\Images\\artifact-1.png',
  fileUrl: 'file:///C:/Images/artifact-1.png',
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  sizeBytes: 512,
  source: 'provider_url',
  contentHash: 'abcdef',
  contentIdentity: 'sha256:abcdef',
  revisedPrompt: 'Output-specific revised prompt',
  promotions: [
    {
      contentHash: 'abcdef',
      targetKey: 'seedance:hoodmagic',
      targetKind: 'seedance_asset',
      status: 'ready',
      objectKey: 'images/artifact-1.png',
      publicUrl: 'https://cdn.example.test/images/artifact-1.png',
      seedanceAssetId: 'seedance-asset-1',
      cleanupRequired: true,
      updatedAt: '2026-07-17T00:00:02.000Z',
    },
  ],
  createdAt: '2026-07-17T00:00:01.000Z',
}

describe('image V3 persistence', () => {
  it('keeps duplicate model names because supplier ownership provides identity', () => {
    const providers = sanitizeMediaProviderProfiles([
      mediaProfile(),
      mediaProfile({
        id: 'media-provider-2',
        credentialId: 'credential-media-2',
        modelConfigs: [
          {
            id: 'media-video-2',
            providerId: 'media-provider-2',
            mediaKind: 'video',
            label: 'Shared label',
            upstreamModel: 'seedance-1.5',
            protocol: 'volcengine-seedance',
            enabled: true,
            capabilities: {
              supportedResolutions: ['720p'],
              supportedRatios: ['16:9'],
              durationMin: 3,
              durationMax: 8,
              supportsAudio: true,
              supportsWebSearch: false,
              supportsLastFrame: true,
            },
          },
          {
            id: 'media-video-disabled',
            providerId: 'media-provider-2',
            mediaKind: 'video',
            label: 'Shared label',
            upstreamModel: 'seedance-1.5-fast',
            protocol: 'volcengine-seedance',
            enabled: false,
            capabilities: {
              supportedResolutions: ['720p'],
              supportedRatios: ['16:9'],
              durationMin: 3,
              durationMax: 8,
              supportsAudio: false,
              supportsWebSearch: false,
              supportsLastFrame: false,
            },
          },
        ],
      }),
    ])

    expect(providers[0]?.modelConfigs).toHaveLength(1)
    expect(providers[1]?.modelConfigs.map((model) => model.id)).toEqual(['media-video-2', 'media-video-disabled'])
  })

  it.each(['volcengine-seedance', 'hoodmagic-seedance', 'hoodmagic-openai-video'] as const)(
    'preserves the supported %s video protocol through V4 catalog sanitization',
    (protocol) => {
      const data = createDefaultVideoToolData()
      const sanitized = sanitizeVideoToolData({
        ...data,
        mediaProviderProfiles: [
          mediaProfile({
            modelConfigs: [
              {
                id: 'media-video-closed-protocol',
                providerId: 'media-provider-1',
                mediaKind: 'video',
                label: 'Closed protocol video',
                upstreamModel: 'opaque-video-model',
                protocol,
                enabled: true,
                capabilities: {
                  supportedResolutions: ['720p'],
                  supportedRatios: ['16:9'],
                  durationMin: 3,
                  durationMax: 8,
                  supportsAudio: true,
                  supportsWebSearch: false,
                  supportsLastFrame: true,
                },
              },
            ],
          }),
        ],
      })

      expect(sanitized.mediaProviderProfiles[0]?.modelConfigs).toEqual([
        expect.objectContaining({
          id: 'media-video-closed-protocol',
          mediaKind: 'video',
          protocol,
        }),
      ])
    },
  )

  it('deduplicates trimmed upstream model names within one supplier across protocols', () => {
    const defaultModelConfig = mediaProfile().modelConfigs[0]
    if (!defaultModelConfig) throw new Error('Expected media model fixture.')
    const source = mediaProfile({
      enabled: false,
      modelConfigs: [
        {
          ...defaultModelConfig,
          upstreamModel: '  shared-upstream  ',
          label: '  shared-upstream  ',
        },
        {
          id: 'media-video-conflict',
          providerId: 'media-provider-1',
          mediaKind: 'video',
          label: 'Shared video',
          upstreamModel: 'shared-upstream',
          protocol: 'volcengine-seedance',
          enabled: true,
          capabilities: {
            supportedResolutions: ['720p'],
            supportedRatios: ['16:9'],
            durationMin: 3,
            durationMax: 8,
            supportsAudio: false,
            supportsWebSearch: false,
            supportsLastFrame: false,
          },
        },
      ],
    })

    const [sanitized] = sanitizeMediaProviderProfiles([source])

    expect(sanitized?.enabled).toBe(true)
    expect(sanitized?.modelConfigs).toHaveLength(1)
    expect(sanitized?.modelConfigs[0]?.upstreamModel).toBe('shared-upstream')
    expect(sanitized?.modelConfigs[0]?.label).toBe('shared-upstream')
  })

  it('retains disabled defaults but clears defaults for deleted or wrong-kind models', () => {
    const providers = sanitizeMediaProviderProfiles([
      mediaProfile({
        modelConfigs: [
          {
            id: 'media-image-disabled',
            providerId: 'media-provider-1',
            mediaKind: 'image',
            label: 'Image disabled',
            upstreamModel: 'gpt-image-2',
            protocol: 'openai-images',
            enabled: false,
            capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
            supportedSizes: ['1024x1024'],
            supportedQualities: ['high'],
            supportedFormats: ['png'],
            maxOutputCount: 1,
            maxReferenceImages: 0,
          },
        ],
      }),
    ])

    expect(
      reconcileMediaCatalogDefaults(providers, {
        defaultImageModelId: 'media-image-disabled',
        defaultVideoModelId: 'missing',
      }),
    ).toEqual({ defaultImageModelId: 'media-image-disabled' })
  })

  it('sanitizes OpenAI LLM models and keeps only a valid enabled text default', () => {
    const providers = sanitizeMediaProviderProfiles([
      mediaProfile({
        modelConfigs: [
          {
            id: 'media-text-1',
            providerId: 'media-provider-1',
            mediaKind: 'text',
            label: '  GPT-5.5  ',
            upstreamModel: '  gpt-5.5  ',
            protocol: 'openai-llm',
            enabled: true,
            capabilities: {
              textToText: true,
              tokenParameter: 'max_tokens',
              supportsTemperature: true,
              supportsImageInput: true,
              maxInputChars: 32_000,
              ignored: 'not persisted',
            },
          },
          {
            id: 'media-text-invalid',
            providerId: 'media-provider-1',
            mediaKind: 'text',
            label: 'Invalid text',
            upstreamModel: 'invalid-text',
            protocol: 'openai-images',
            enabled: true,
            capabilities: { textToText: true },
          },
        ],
      }),
    ])

    expect(providers[0]?.modelConfigs).toEqual([
      {
        id: 'media-text-1',
        providerId: 'media-provider-1',
        mediaKind: 'text',
        label: 'GPT-5.5',
        upstreamModel: 'gpt-5.5',
        protocol: 'openai-llm',
        enabled: true,
        capabilities: {
          textToText: true,
          tokenParameter: 'max_tokens',
          supportsTemperature: true,
          supportsImageInput: true,
          maxInputChars: 32_000,
        },
      },
    ])
    expect(
      reconcileMediaCatalogDefaults(providers, {
        defaultTextModelId: 'media-text-1',
        defaultImageModelId: 'media-text-1',
        defaultVideoModelId: 'media-text-invalid',
      }),
    ).toEqual({ defaultTextModelId: 'media-text-1' })
  })

  it('drops malformed catalog records without retaining plaintext credentials', () => {
    const providers = sanitizeMediaProviderProfiles([
      {
        ...mediaProfile(),
        apiKey: 'plaintext-secret',
        modelConfigs: [
          ...mediaProfile().modelConfigs,
          {
            id: 'bad-kind',
            providerId: 'media-provider-1',
            mediaKind: 'audio',
            label: 'Bad kind',
            upstreamModel: 'x',
            protocol: 'openai-images',
            enabled: true,
            capabilities: {},
          },
          {
            id: 'bad-protocol',
            providerId: 'media-provider-1',
            mediaKind: 'image',
            label: 'Bad protocol',
            upstreamModel: 'x',
            protocol: 'other',
            enabled: true,
            capabilities: {},
          },
        ],
      },
    ])

    expect(providers[0]?.modelConfigs.map((model) => model.id)).toEqual(['media-image-1'])
    expect(JSON.stringify(providers)).not.toContain('plaintext-secret')
  })

  it('does not migrate V3 providers or models into the V4 media catalog', () => {
    const legacy = createDefaultVideoToolData()
    const legacySettings = createDefaultLegacyVideoToolSettings()
    const source = {
      ...legacy,
      version: 3,
      imageProviderProfiles: [profile],
      imageTasks: [task],
      settings: {
        ...legacySettings,
        activeProvider: 'volcengine',
        providers: {
          ...legacySettings.providers,
          hoodmagic: {
            ...legacySettings.providers.hoodmagic,
            apiKey: 'hoodmagic-secret',
            models: [
              {
                id: 'hood-video',
                label: 'Hood video',
                provider: 'hoodmagic',
                supports1080p: true,
                supportsWebSearch: false,
                supportsReturnLastFrame: true,
                durationMin: 3,
                durationMax: 8,
                allowSmartDuration: false,
              },
            ],
            defaultModel: 'hood-video',
          },
          volcengine: {
            ...legacySettings.providers.volcengine,
            apiKey: 'volcengine-secret',
            models: [
              {
                id: 'volc-video',
                label: 'Volc video',
                provider: 'volcengine',
                supports1080p: true,
                supportsWebSearch: true,
                supportsReturnLastFrame: true,
                durationMin: 4,
                durationMax: 12,
                allowSmartDuration: true,
              },
            ],
            defaultModel: 'volc-video',
          },
        },
      },
    }
    const migrated = sanitizeVideoToolData(source)
    expect(migrated.version).toBe(4)
    expect(migrated.mediaProviderProfiles).toEqual([])
    expect(migrated.settings).not.toHaveProperty('defaultImageModelId')
    expect(migrated.settings).not.toHaveProperty('defaultVideoModelId')
    expect(migrated.imageTasks[0]?.request).toEqual(task.request)
    expect(JSON.stringify(migrated)).not.toContain('hoodmagic-secret')
    expect(JSON.stringify(migrated)).not.toContain('volcengine-secret')
  })

  it('removes legacy plaintext provider keys whenever V4 data is persisted', () => {
    const data = createDefaultVideoToolData()
    const legacySettings = createDefaultLegacyVideoToolSettings()
    const sanitized = sanitizeVideoToolData({
      ...data,
      settings: {
        ...legacySettings,
        providers: {
          hoodmagic: { ...legacySettings.providers.hoodmagic, apiKey: 'test-hoodmagic-key' },
          volcengine: { ...legacySettings.providers.volcengine, apiKey: 'test-volcengine-key' },
        },
      },
    })

    expect(sanitized.settings).not.toHaveProperty('providers')
    expect(JSON.stringify(sanitized)).not.toContain('test-hoodmagic-key')
    expect(JSON.stringify(sanitized)).not.toContain('test-volcengine-key')
  })

  it('preserves a configured V4 media catalog and its valid defaults', () => {
    const data = createDefaultVideoToolData()
    const provider = mediaProfile()
    const sanitized = sanitizeVideoToolData({
      ...data,
      settings: { ...data.settings, defaultImageModelId: 'media-image-1' },
      mediaProviderProfiles: [provider],
    })

    expect(sanitized.mediaProviderProfiles).toEqual([provider])
    expect(sanitized.settings.defaultImageModelId).toBe('media-image-1')
  })

  it('creates a fresh V4 document with no dynamic providers or models', () => {
    const data = createDefaultVideoToolData()

    expect(data.version).toBe(4)
    expect(data.mediaProviderProfiles).toEqual([])
    expect(data.settings).not.toHaveProperty('activeProvider')
    expect(data.settings).not.toHaveProperty('providers')
    expect(data.settings.defaultImageModelId).toBeUndefined()
    expect(data.settings.defaultVideoModelId).toBeUndefined()
  })

  it('drops legacy provider fields and only clears invalid V4 default identities during end-to-end sanitization', () => {
    const data = createDefaultVideoToolData()
    const sanitized = sanitizeVideoToolData({
      ...data,
      settings: {
        ...data.settings,
        activeProvider: 'hoodmagic',
        providers: {
          hoodmagic: { ...legacyProviderConfig('hoodmagic'), apiKey: 'should-not-persist' },
          volcengine: legacyProviderConfig('volcengine'),
        },
        defaultImageModelId: 'enabled-video-model',
        defaultVideoModelId: 'disabled-video-model',
      },
      mediaProviderProfiles: [
        mediaProfile({
          modelConfigs: [
            {
              id: 'enabled-video-model',
              providerId: 'media-provider-1',
              mediaKind: 'video',
              label: 'Enabled video',
              upstreamModel: 'seedance',
              protocol: 'volcengine-seedance',
              enabled: true,
              capabilities: {
                supportedResolutions: ['720p'],
                supportedRatios: ['16:9'],
                durationMin: 3,
                durationMax: 8,
                supportsAudio: false,
                supportsWebSearch: false,
                supportsLastFrame: false,
              },
            },
            {
              id: 'disabled-video-model',
              providerId: 'media-provider-1',
              mediaKind: 'video',
              label: 'Disabled video',
              upstreamModel: 'seedance-fast',
              protocol: 'volcengine-seedance',
              enabled: false,
              capabilities: {
                supportedResolutions: ['720p'],
                supportedRatios: ['16:9'],
                durationMin: 3,
                durationMax: 8,
                supportsAudio: false,
                supportsWebSearch: false,
                supportsLastFrame: false,
              },
            },
          ],
        }),
      ],
    })

    expect(sanitized.settings).not.toHaveProperty('activeProvider')
    expect(sanitized.settings).not.toHaveProperty('providers')
    expect(sanitized.settings).not.toHaveProperty('defaultImageModelId')
    expect(sanitized.settings.defaultVideoModelId).toBe('disabled-video-model')
    expect(JSON.stringify(sanitized)).not.toContain('should-not-persist')
  })

  it('deduplicates model IDs across providers before resolving kind-specific defaults', () => {
    const profiles = sanitizeMediaProviderProfiles([
      mediaProfile(),
      mediaProfile({
        id: 'media-provider-2',
        credentialId: 'credential-media-2',
        modelConfigs: [
          {
            id: 'media-image-1',
            providerId: 'media-provider-2',
            mediaKind: 'video',
            label: 'Second provider video',
            upstreamModel: 'seedance',
            protocol: 'volcengine-seedance',
            enabled: true,
            capabilities: {
              supportedResolutions: ['720p'],
              supportedRatios: ['16:9'],
              durationMin: 3,
              durationMax: 8,
              supportsAudio: true,
              supportsWebSearch: false,
              supportsLastFrame: false,
            },
          },
        ],
      }),
    ])

    expect(profiles[1]?.modelConfigs).toEqual([])
    expect(
      reconcileMediaCatalogDefaults(profiles, {
        defaultImageModelId: 'media-image-1',
        defaultVideoModelId: 'media-image-1',
      }),
    ).toEqual({ defaultImageModelId: 'media-image-1' })
  })

  it('round-trips only a positive safe integer Seedance asset group ID', () => {
    const base = createDefaultVideoToolData()
    expect(base.settings.objectStorage).not.toHaveProperty('seedanceAssetGroupId')
    for (const invalid of [0, -1, 1.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '7']) {
      const parsed = sanitizeVideoToolData({
        ...base,
        settings: {
          ...base.settings,
          objectStorage: { ...base.settings.objectStorage, seedanceAssetGroupId: invalid },
        },
      })
      expect(parsed.settings.objectStorage).not.toHaveProperty('seedanceAssetGroupId')
    }
    const parsed = sanitizeVideoToolData({
      ...base,
      settings: { ...base.settings, objectStorage: { ...base.settings.objectStorage, seedanceAssetGroupId: 7 } },
    })
    expect(parsed.settings.objectStorage.seedanceAssetGroupId).toBe(7)
    expect(redactObjectStorageConfig(parsed.settings.objectStorage).seedanceAssetGroupId).toBe(7)
  })

  it('preserves valid legacy STS headers while failing closed on malformed header objects', () => {
    const base = createDefaultVideoToolData()
    const valid = sanitizeVideoToolData({
      ...base,
      settings: {
        ...base.settings,
        objectStorage: {
          ...base.settings.objectStorage,
          stsRequestHeaders: '{"Authorization":"Bearer legacy","X-Request-Id":"request-1"}',
        },
      },
    })
    expect(JSON.parse(valid.settings.objectStorage.stsRequestHeaders ?? '{}')).toEqual({
      Authorization: 'Bearer legacy',
      'X-Request-Id': 'request-1',
    })

    for (const stsRequestHeaders of [
      '{not-json',
      '["not-an-object"]',
      '{"Authorization":42}',
      '{"X-Test":"ok\\r\\nInjected: yes"}',
    ]) {
      const sanitized = sanitizeVideoToolData({
        ...base,
        settings: {
          ...base.settings,
          objectStorage: { ...base.settings.objectStorage, stsRequestHeaders },
        },
      })
      expect(sanitized.settings.objectStorage.stsRequestHeaders).toBe('')
    }
  })

  it('redacts sensitive STS header values before settings cross the Renderer boundary', () => {
    const config = sanitizeObjectStorageConfig({
      ...createDefaultObjectStorageConfig(),
      stsRequestHeaders: JSON.stringify({
        Authorization: 'Bearer top-secret',
        'X-API-Key': 'api-key-secret',
        Cookie: 'session=secret-cookie',
        'X-Request-Id': 'request-1',
      }),
    })

    const redacted = redactObjectStorageConfig(config)
    const headers = JSON.parse(redacted.stsRequestHeaders ?? '{}') as Record<string, string>
    expect(headers).toEqual({
      Authorization: '********',
      'X-API-Key': '********',
      Cookie: '********',
      'X-Request-Id': 'request-1',
    })
    expect(JSON.stringify(redacted)).not.toContain('top-secret')
    expect(JSON.stringify(redacted)).not.toContain('api-key-secret')
    expect(JSON.stringify(redacted)).not.toContain('secret-cookie')
  })

  it('merges redacted Renderer values without replacing stored STS secrets with masks', () => {
    const existing = sanitizeObjectStorageConfig({
      ...createDefaultObjectStorageConfig(),
      accessKeySecret: 'stored-access-key-secret',
      stsRequestHeaders: JSON.stringify({
        Authorization: 'Bearer stored-token',
        'X-API-Key': 'stored-api-key',
        'X-Request-Id': 'old-request',
      }),
    })
    const redacted = redactObjectStorageConfig(existing)
    const incoming = {
      ...redacted,
      stsRequestHeaders: JSON.stringify({
        Authorization: '********',
        'X-API-Key': 'replacement-api-key',
        'X-Request-Id': 'new-request',
      }),
    }

    expect(mergeRedactedObjectStorageConfig(existing, incoming)).toMatchObject({
      accessKeySecret: 'stored-access-key-secret',
      stsRequestHeaders: JSON.stringify({
        Authorization: 'Bearer stored-token',
        'X-API-Key': 'replacement-api-key',
        'X-Request-Id': 'new-request',
      }),
    })
    expect(() =>
      mergeRedactedObjectStorageConfig(existing, {
        ...incoming,
        stsRequestHeaders: '{"Cookie":"********"}',
      }),
    ).toThrow('object_storage_masked_header_without_existing_value')
  })

  it('sanitizes image records without leaking profile secrets or rewriting stable snapshots', () => {
    const unsafeProfile = {
      ...profile,
      apiKey: 'must-not-persist',
      modelConfigs: [...profile.modelConfigs, profile.modelConfigs[0]],
    }
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      imageProviderProfiles: [unsafeProfile],
      imageTasks: [task],
      imageArtifacts: [{ ...artifact, taskId: 'orphaned-task-is-preserved' }],
    })

    expect(sanitized.imageProviderProfiles).toHaveLength(1)
    expect(sanitized.imageProviderProfiles[0]).not.toHaveProperty('apiKey')
    expect(sanitized.imageProviderProfiles[0]?.defaultModelConfigId).toBe('deleted-default-model')
    expect(sanitized.imageProviderProfiles[0]?.modelConfigs).toHaveLength(1)
    expect(sanitized.imageProviderProfiles[0]?.modelConfigs[0]?.upstreamModel).toBe('Vendor/Model-V1')
    expect(sanitized.imageTasks[0]?.request).toEqual(task.request)
    expect(sanitized.imageArtifacts[0]).toEqual({ ...artifact, taskId: 'orphaned-task-is-preserved' })
  })

  it('persists only output-contract marker version 1 without rewriting legacy image results', () => {
    const taskResult = task.result
    if (!taskResult) throw new Error('Expected image task result fixture.')
    const enforcedTask: ImageTask = {
      ...task,
      result: { ...taskResult, outputContractVersion: 1 },
    }
    const persisted = upsertImageTask(createDefaultVideoToolData(), enforcedTask)
    const reloaded = sanitizeVideoToolData(JSON.parse(JSON.stringify(persisted)))

    expect(reloaded.imageTasks).toEqual([enforcedTask])

    const legacy = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      imageTasks: [task],
    })
    expect(legacy.imageTasks[0]?.result).not.toHaveProperty('outputContractVersion')

    for (const outputContractVersion of [2, 1.5, '1'] as const) {
      const invalid = sanitizeVideoToolData({
        ...createDefaultVideoToolData(),
        imageTasks: [
          {
            ...task,
            result: {
              ...taskResult,
              outputContractVersion,
              providerUrl: 'https://provider.example.test/private-output.png',
              filePath: 'C:\\private\\output.png',
              contentHash: 'f'.repeat(64),
            },
          },
        ],
      })
      expect(invalid.imageTasks[0]?.result).toEqual(task.result)
      expect(JSON.stringify(invalid.imageTasks[0]?.result)).not.toMatch(/https?:\/\/|filePath|contentHash/u)
    }
  })

  it('upserts profiles, tasks, and artifacts without duplicating stable IDs', () => {
    let data = createDefaultVideoToolData()
    data = upsertImageProviderProfile(data, profile)
    data = upsertImageProviderProfile(data, { ...profile, name: 'Renamed provider' })
    data = upsertImageTask(data, task)
    data = upsertImageTask(data, { ...task, updatedAt: '2026-07-17T00:00:03.000Z' })
    data = upsertImageArtifact(data, artifact)
    data = upsertImageArtifact(data, { ...artifact, sizeBytes: 1024 })

    expect(data.imageProviderProfiles).toEqual([{ ...profile, name: 'Renamed provider' }])
    expect(data.imageTasks).toHaveLength(1)
    expect(data.imageTasks[0]?.updatedAt).toBe('2026-07-17T00:00:03.000Z')
    expect(data.imageArtifacts).toHaveLength(1)
    expect(data.imageArtifacts[0]?.sizeBytes).toBe(1024)
  })

  it('commits a succeeded task and its exact artifacts atomically', () => {
    const data = commitImageTaskArtifacts(createDefaultVideoToolData(), task, [artifact])

    expect(data.imageTasks).toEqual([task])
    expect(data.imageArtifacts).toEqual([artifact])
  })

  it('rejects artifact commits with mismatched task IDs, outputs, or task result IDs', () => {
    const taskResult = task.result
    if (!taskResult) throw new Error('Expected image task result fixture.')
    expect(() =>
      commitImageTaskArtifacts(createDefaultVideoToolData(), task, [{ ...artifact, taskId: 'other-task' }]),
    ).toThrow()
    expect(() =>
      commitImageTaskArtifacts(createDefaultVideoToolData(), task, [artifact, { ...artifact, id: 'artifact-2' }]),
    ).toThrow()
    expect(() =>
      commitImageTaskArtifacts(
        createDefaultVideoToolData(),
        { ...task, result: { ...taskResult, artifactIds: ['missing-artifact'] } },
        [artifact],
      ),
    ).toThrow()
  })

  it('removes a provider without changing historical task snapshots', () => {
    const withHistory = commitImageTaskArtifacts(
      upsertImageProviderProfile(createDefaultVideoToolData(), profile),
      task,
      [artifact],
    )
    const removed = removeImageProviderProfile(withHistory, profile.id)

    expect(removed.imageProviderProfiles).toEqual([])
    expect(removed.imageTasks).toEqual([task])
    expect(removed.imageArtifacts).toEqual([artifact])
  })

  it('constructs deep-copied public provider DTOs without credential identity or secrets', () => {
    const publicProfiles = toSafeImageProviderProfiles(
      { imageProviderProfiles: [{ ...profile, apiKey: 'plaintext-sentinel' } as ImageProviderProfile] },
      { 'credential-1': true },
    )
    const settings = toSafeVideoToolSettings({ imageProviderProfiles: [profile] }, { 'credential-1': true })

    expect(publicProfiles[0]).toEqual({
      id: profile.id,
      name: profile.name,
      adapterKind: profile.adapterKind,
      baseUrl: profile.baseUrl,
      defaultModelConfigId: profile.defaultModelConfigId,
      modelConfigs: profile.modelConfigs,
      timeoutMs: profile.timeoutMs,
      concurrency: profile.concurrency,
      sendOutputFormat: profile.sendOutputFormat,
      sendResponseFormat: profile.sendResponseFormat,
      enabled: profile.enabled,
      hasApiKey: true,
    })
    expect(settings.imageProviderProfiles).toEqual(publicProfiles)
    expect(publicProfiles[0]).not.toHaveProperty('credentialId')
    expect(JSON.stringify([publicProfiles, settings])).not.toContain('credential-1')
    expect(JSON.stringify([publicProfiles, settings])).not.toContain('plaintext-sentinel')
    expect(publicProfiles[0]?.modelConfigs).not.toBe(profile.modelConfigs)
    expect(publicProfiles[0]?.modelConfigs[0]).not.toBe(profile.modelConfigs[0])
    expect(publicProfiles[0]?.modelConfigs[0]?.capabilities).not.toBe(profile.modelConfigs[0]?.capabilities)
    expect(publicProfiles[0]?.modelConfigs[0]?.supportedSizes).not.toBe(profile.modelConfigs[0]?.supportedSizes)
  })
})
