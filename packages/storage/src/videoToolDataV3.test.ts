import type { ImageArtifact, ImageProviderProfile, ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import { createCompleteLegacyVideoToolDataV2 } from '../test/__tests__/fixtures/legacyVideoToolDataV2.fixture'
import {
  assertCompleteVideoToolDataV4,
  createDefaultVideoToolData,
  sanitizeVideoToolData,
  upsertVideoTask,
  type VideoToolData,
} from './index'

const projectLegacyFields = (
  data: Omit<VideoToolData, 'version'> | ReturnType<typeof createCompleteLegacyVideoToolDataV2>,
) => ({
  folders: data.folders,
  workspaceItems: data.workspaceItems,
  activeWorkspaceItem: data.activeWorkspaceItem,
  tasks: data.tasks,
  assetCache: data.assetCache,
  pendingProjectCleanups: data.pendingProjectCleanups,
})

const sentinelProfile: ImageProviderProfile = {
  id: 'profile-sentinel',
  name: 'Sentinel',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example.test',
  credentialId: 'credential-sentinel',
  defaultModelConfigId: 'missing-model-is-explicit',
  modelConfigs: [],
  timeoutMs: 30_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: true,
  responseFormat: 'b64_json',
  enabled: true,
}

const sentinelTask: ImageTask = {
  id: 'image-task-sentinel',
  type: 'image_generation',
  status: 'queued',
  request: {
    providerProfileId: sentinelProfile.id,
    modelConfigId: 'deleted-model',
    upstreamModelSnapshot: 'upstream-model-snapshot',
    configurationFingerprint: 'configuration-fingerprint',
    prompt: 'Sentinel prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-sentinel' },
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
}

const sentinelArtifact: ImageArtifact = {
  id: 'artifact-sentinel',
  taskId: sentinelTask.id,
  outputId: 'output-sentinel',
  outputIndex: 0,
  filePath: 'C:\\Images\\artifact-sentinel.png',
  fileUrl: 'file:///C:/Images/artifact-sentinel.png',
  mimeType: 'image/png',
  sizeBytes: 42,
  source: 'provider_base64',
  contentHash: 'sha256-sentinel',
  contentIdentity: 'image:sha256-sentinel',
  revisedPrompt: 'First output revised prompt',
  promotions: [
    {
      contentHash: 'sha256-sentinel',
      targetKey: 'target-sentinel',
      targetKind: 'public_url',
      status: 'ready',
      publicUrl: 'https://cdn.example.test/sentinel.png',
      cleanupRequired: false,
      updatedAt: '2026-07-17T00:00:00.000Z',
    },
  ],
  createdAt: '2026-07-17T00:00:00.000Z',
}

describe('VideoToolData V4', () => {
  it('creates a complete empty V4 document', () => {
    const data = createDefaultVideoToolData()

    expect(data).toMatchObject({
      version: 4,
      mediaProviderProfiles: [],
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [],
        providerConnections: [],
        mediaModelConfigs: [],
        retiredModelBindings: [],
        defaults: {},
      },
      imageProviderProfiles: [],
      imageTasks: [],
      imageArtifacts: [],
      promptTemplateCategories: [],
      promptTemplates: [],
    })
    expect(data.usageRecords).toEqual([])
    expect(() => assertCompleteVideoToolDataV4(data)).not.toThrow()
  })

  it('migrates V4 provider configuration to a canonical V5 catalog while preserving task and artifact history', () => {
    const sourceWithLegacyCatalog = {
      ...createDefaultVideoToolData(),
      settings: {
        ...createDefaultVideoToolData().settings,
        defaultTextModelId: 'retained-text-model',
        defaultAudioModelId: 'retired-audio-model',
      },
      mediaProviderProfiles: [
        {
          id: 'legacy-provider',
          name: 'Legacy provider',
          baseUrl: 'https://private.provider.example.test/v1',
          credentialId: 'credential-private',
          enabled: true,
          modelConfigs: [
            {
              id: 'retained-text-model',
              providerId: 'legacy-provider',
              mediaKind: 'text',
              label: 'Retained text',
              upstreamModel: 'gpt-compatible',
              protocol: 'openai-llm',
              enabled: true,
              capabilities: { textToText: true },
            },
            {
              id: 'retired-audio-model',
              providerId: 'legacy-provider',
              mediaKind: 'audio',
              label: 'Retired audio',
              upstreamModel: 'speech-legacy',
              protocol: 'openai-speech',
              enabled: true,
              capabilities: { textToAudio: true },
            },
          ],
        },
      ],
      tasks: [
        {
          id: 'historical-task',
          provider: 'hoodmagic',
          status: 'succeeded',
          model: 'historical-model',
          createdAt: '2026-09-04T00:00:00.000Z',
          updatedAt: '2026-09-04T00:00:00.000Z',
        },
      ],
      imageArtifacts: [sentinelArtifact],
    }
    const { providerConfigurationV5: _providerConfigurationV5, ...source } = sourceWithLegacyCatalog

    const sanitized = sanitizeVideoToolData(source)

    expect(sanitized.providerConfigurationV5).toMatchObject({
      version: 5,
      defaults: { defaultTextModelId: 'retained-text-model' },
      mediaModelConfigs: [
        expect.objectContaining({
          id: 'retained-text-model',
          adapterId: 'openai.chat-completions',
          contractVersion: 1,
        }),
      ],
      retiredModelBindings: [
        {
          modelConfigId: 'retired-audio-model',
          mediaKind: 'audio',
          retiredProtocol: 'openai-speech',
          label: 'Retired audio',
          retiredAtDataVersion: 5,
          reasonCode: 'model_protocol_retired',
        },
      ],
    })
    expect(sanitized.settings.defaultTextModelId).toBe('retained-text-model')
    expect(sanitized.settings.defaultAudioModelId).toBeUndefined()
    expect(sanitized.tasks).toEqual([expect.objectContaining({ id: 'historical-task', status: 'succeeded' })])
    expect(sanitized.imageArtifacts).toEqual([sentinelArtifact])
  })

  it('preserves only a validated V5 provider configuration and requires it in complete V4 documents', () => {
    const migrated = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [],
        providerConnections: [],
        mediaModelConfigs: [],
        retiredModelBindings: [],
        defaults: {},
        discardedPlaintextCredential: 'must-not-survive',
      },
    })

    expect(migrated.providerConfigurationV5).toEqual({
      version: 5,
      providerProfiles: [],
      providerConnections: [],
      mediaModelConfigs: [],
      retiredModelBindings: [],
      defaults: {},
    })

    const incomplete: Record<string, unknown> = { ...migrated }
    delete incomplete.providerConfigurationV5
    expect(() => assertCompleteVideoToolDataV4(incomplete)).toThrow(TypeError)
  })

  it('repairs endpoint configs written by the legacy V4-to-V5 migration without exposing or dropping providers', () => {
    const migrated = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      providerConfigurationV5: {
        version: 5,
        providerProfiles: [
          {
            id: 'profile-volcengine',
            providerDefinitionId: 'volcengine',
            name: 'Volcengine',
            enabled: true,
          },
        ],
        providerConnections: [
          {
            id: 'connection-audio',
            providerProfileId: 'profile-volcengine',
            slotId: 'audio-generation',
            endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
            endpointConfig: { baseUrl: 'https://legacy-audio.example.test' },
            credentialSchemaId: 'credential.volcengine-seed-audio.v1',
            credentialBindingId: 'credential-audio',
            enabled: true,
          },
          {
            id: 'connection-video',
            providerProfileId: 'profile-volcengine',
            slotId: 'video-generation',
            endpointSchemaId: 'endpoint.volcengine-ark.v1',
            endpointConfig: { baseUrl: 'https://legacy-video.example.test' },
            credentialSchemaId: 'credential.volcengine-ark.v1',
            credentialBindingId: 'credential-video',
            enabled: true,
          },
        ],
        mediaModelConfigs: [
          {
            id: 'model-video',
            providerConnectionId: 'connection-video',
            mediaKind: 'video',
            label: 'Legacy video',
            upstreamModel: 'legacy-video',
            adapterId: 'volcengine.seedance',
            contractVersion: 1,
            capabilitySchemaId: 'capability.volcengine.seedance.v1',
            capabilityValues: {
              allowSmartDuration: true,
              durationMin: 1,
              durationMax: 300,
              supportedResolutions: ['480p', '720p', 'invalid'],
              supportedRatios: ['adaptive', '16:9', 'invalid'],
              supportsAudio: true,
            },
            enabled: true,
          },
          {
            id: 'model-audio',
            providerConnectionId: 'connection-audio',
            mediaKind: 'audio',
            label: 'Legacy audio',
            upstreamModel: 'legacy-audio',
            adapterId: 'volcengine.seed-audio',
            contractVersion: 1,
            capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
            capabilityValues: {
              formats: [],
              maxInputChars: 3_000,
              maxOutputDurationSeconds: 120,
              operation: 'audio_generation',
              referencePolicy: {
                allowsMixedMedia: false,
                maxByMedia: { audio: 3, image: 1 },
              },
            },
            enabled: true,
          },
        ],
        retiredModelBindings: [],
        defaults: {},
      },
    })

    expect(migrated.providerConfigurationV5.providerProfiles).toHaveLength(1)
    expect(migrated.providerConfigurationV5.providerConnections).toEqual([
      expect.objectContaining({ id: 'connection-audio', endpointConfig: {} }),
      expect.objectContaining({ id: 'connection-video', endpointConfig: { region: 'cn-beijing' } }),
    ])
    expect(migrated.providerConfigurationV5.mediaModelConfigs).toEqual([
      expect.objectContaining({
        id: 'model-video',
        capabilityValues: {
          durationMin: 1,
          durationMax: 60,
          supportedResolutions: ['480p', '720p'],
          supportedRatios: ['adaptive', '16:9'],
          supportsAudio: true,
          allowSmartDuration: true,
        },
      }),
      expect.objectContaining({
        id: 'model-audio',
        capabilityValues: {
          operation: 'audio_generation',
          maxInputChars: 3_000,
          maxOutputDurationSeconds: 120,
          maxImageReferences: 1,
          maxAudioReferences: 3,
          allowsMixedReferences: false,
        },
      }),
    ])

    const malformedSmartDuration = sanitizeVideoToolData({
      ...migrated,
      providerConfigurationV5: {
        ...migrated.providerConfigurationV5,
        mediaModelConfigs: migrated.providerConfigurationV5.mediaModelConfigs.map((model) =>
          model.id === 'model-video'
            ? {
                ...model,
                capabilityValues: { ...model.capabilityValues, allowSmartDuration: 'true' },
              }
            : model,
        ),
      },
    })
    expect(malformedSmartDuration.providerConfigurationV5.mediaModelConfigs[0]?.capabilityValues).not.toHaveProperty(
      'allowSmartDuration',
    )
  })

  it('round-trips strict image/video templates against the sanitized category tree', () => {
    const categories = [
      {
        id: 'root',
        name: 'Root',
        parentId: null,
        sortOrder: 0,
        createdAt: sentinelTask.createdAt,
        updatedAt: sentinelTask.updatedAt,
      },
      {
        id: 'child',
        name: 'Child',
        parentId: 'root',
        sortOrder: 1,
        createdAt: sentinelTask.createdAt,
        updatedAt: sentinelTask.updatedAt,
      },
    ]
    const common = {
      title: 'Template',
      prompt: 'Create {subject}',
      categoryId: 'child',
      variables: [{ key: 'subject', label: 'Subject', required: true }],
      tags: ['demo'],
      isFavorite: true,
      source: 'user',
      createdAt: sentinelTask.createdAt,
      updatedAt: sentinelTask.updatedAt,
    }
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      promptTemplateCategories: categories,
      promptTemplates: [
        {
          ...common,
          id: 'image-template',
          mediaKind: 'image',
          templateType: 'reference_to_image',
          previewImageAssetId: 'preview.asset-1',
          recommendedParams: { size: '1024x1024', quality: 'high', provider: 'volcengine' },
        },
        {
          ...common,
          id: 'video-template',
          mediaKind: 'video',
          templateType: 'first_frame_to_video',
          videoCoverImageAssetId: 'cover.asset-1',
          recommendedParams: { provider: 'volcengine', resolution: '720p', duration: 5, size: 'forbidden' },
        },
        { ...common, id: 'cross-media', mediaKind: 'image', templateType: 'text_to_video', recommendedParams: {} },
      ],
    })

    expect(sanitized.promptTemplateCategories).toEqual(categories)
    expect(sanitized.promptTemplates).toHaveLength(2)
    expect(sanitized.promptTemplates[0]).toMatchObject({
      id: 'image-template',
      previewImageAssetId: 'preview.asset-1',
      recommendedParams: { size: '1024x1024', quality: 'high' },
    })
    expect(sanitized.promptTemplates[1]).toMatchObject({
      id: 'video-template',
      videoCoverImageAssetId: 'cover.asset-1',
      recommendedParams: { provider: 'volcengine', resolution: '720p', duration: 5 },
    })
    expect(JSON.stringify(sanitized.promptTemplates)).not.toContain('forbidden')
    expect(JSON.stringify(sanitized.promptTemplates)).not.toContain('cross-media')
  })

  it('migrates a complete literal V2 fixture without losing any legacy field', () => {
    const source = createCompleteLegacyVideoToolDataV2()
    const migrated = sanitizeVideoToolData(source)
    const roundTripped = JSON.parse(JSON.stringify(migrated)) as VideoToolData

    expect(migrated.version).toBe(4)
    expect(projectLegacyFields(migrated)).toEqual(projectLegacyFields(source))
    expect(projectLegacyFields(roundTripped)).toEqual(projectLegacyFields(source))
    expect(migrated.settings).not.toHaveProperty('activeProvider')
    expect(migrated.settings).not.toHaveProperty('providers')
    expect(migrated).toMatchObject({
      imageProviderProfiles: [],
      imageTasks: [],
      imageArtifacts: [],
      promptTemplateCategories: [],
      promptTemplates: [],
    })
    expect(migrated.usageRecords).toEqual([
      expect.objectContaining({
        id: 'usage:video:video-quick-v2',
        taskId: 'video-quick-v2',
        tokenAccuracy: 'exact',
        completionTokens: 1200,
        totalTokens: 1234,
        reconciliationWarnings: ['total_completion_tokens_mismatch'],
        tokenEstimateSnapshot: { draftMode: 'off', minimumFloorRequired: false },
      }),
      expect.objectContaining({
        id: 'usage:video:video-workflow-v2',
        taskId: 'video-workflow-v2',
        status: 'queued',
        tokenAccuracy: 'unavailable',
        tokenEstimateSnapshot: { draftMode: 'off', minimumFloorRequired: false },
      }),
    ])
  })

  it('rejects unknown and missing document versions instead of treating them as V1', () => {
    expect(() => sanitizeVideoToolData({ version: 5 })).toThrowError(
      expect.objectContaining({ name: 'UnsupportedVideoToolDataVersionError' }),
    )
    expect(() => sanitizeVideoToolData({})).toThrowError(
      expect.objectContaining({ name: 'UnsupportedVideoToolDataVersionError' }),
    )
  })

  it('round-trips safe generated-video local save state without private error fields', () => {
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      tasks: [
        {
          id: 'video-local-save',
          provider: 'hoodmagic',
          status: 'succeeded',
          model: 'video-model',
          videoUrl: 'https://provider.test/result.mp4',
          localSaveStatus: 'failed',
          localSaveError: {
            code: 'video_result_save_failed',
            message: 'Video result could not be saved locally.',
            type: 'VideoResultStoreError',
            signedUrl: 'https://provider.test/result.mp4',
          },
          createdAt: '2026-07-22T00:00:00.000Z',
          updatedAt: '2026-07-22T00:01:00.000Z',
        },
      ],
    })

    expect(sanitized.tasks[0]).toMatchObject({
      localSaveStatus: 'failed',
      localSaveError: {
        code: 'video_result_save_failed',
        message: 'Video result could not be saved locally.',
        type: 'VideoResultStoreError',
      },
    })
    expect(sanitized.tasks[0]?.localSaveError).not.toHaveProperty('signedUrl')
  })

  it('drops invalid generated-video local save state and orphaned save errors', () => {
    const baseTask = {
      provider: 'hoodmagic',
      status: 'succeeded',
      model: 'video-model',
      createdAt: '2026-07-22T00:00:00.000Z',
      updatedAt: '2026-07-22T00:01:00.000Z',
    }
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      tasks: [
        {
          ...baseTask,
          id: 'invalid-save-status',
          localSaveStatus: 'uploaded',
          localSaveError: { code: 'forged', message: 'must be dropped' },
        },
        {
          ...baseTask,
          id: 'orphaned-save-error',
          localSaveStatus: 'saved',
          localSaveError: { code: 'forged', message: 'must also be dropped' },
        },
      ],
    })

    expect(sanitized.tasks[0]).not.toHaveProperty('localSaveStatus')
    expect(sanitized.tasks[0]).not.toHaveProperty('localSaveError')
    expect(sanitized.tasks[1]).toMatchObject({ localSaveStatus: 'saved' })
    expect(sanitized.tasks[1]).not.toHaveProperty('localSaveError')
  })

  it.each([
    'settings',
    'folders',
    'workspaceItems',
    'tasks',
    'assetCache',
    'pendingProjectCleanups',
    'mediaProviderProfiles',
    'providerConfigurationV5',
    'imageProviderProfiles',
    'imageTasks',
    'imageArtifacts',
    'usageRecords',
    'promptTemplateCategories',
    'promptTemplates',
    'textLibraryItems',
  ] as const)('fails closed when a mutation result omits the required %s container', (container) => {
    const incomplete: Record<string, unknown> = { ...createDefaultVideoToolData() }
    delete incomplete[container]

    expect(() => assertCompleteVideoToolDataV4(incomplete)).toThrow(TypeError)
  })

  it('keeps every V3 collection intact through an existing video mutation', () => {
    const data: VideoToolData = {
      ...createDefaultVideoToolData(),
      imageProviderProfiles: [sentinelProfile],
      imageTasks: [sentinelTask],
      imageArtifacts: [sentinelArtifact],
      usageRecords: [
        {
          id: 'usage-sentinel',
          taskId: sentinelTask.id,
          mediaKind: 'image',
          operation: 'text_to_image',
          providerProfileId: sentinelProfile.id,
          providerNameSnapshot: sentinelProfile.name,
          modelConfigId: 'deleted-model',
          upstreamModelSnapshot: 'upstream-model-snapshot',
          status: 'queued',
          requestedImages: 1,
          successfulImages: 0,
          billingUnit: 'image',
          createdAt: sentinelTask.createdAt,
        },
      ],
      promptTemplateCategories: [
        {
          id: 'category-sentinel',
          name: 'Sentinel category',
          parentId: null,
          sortOrder: 0,
          createdAt: sentinelTask.createdAt,
          updatedAt: sentinelTask.updatedAt,
        },
      ],
      promptTemplates: [],
    }

    const mutated = upsertVideoTask(data, {
      id: 'video-sentinel',
      provider: 'hoodmagic',
      status: 'queued',
      model: 'video-model',
      createdAt: sentinelTask.createdAt,
      updatedAt: sentinelTask.updatedAt,
    })

    expect(mutated.imageProviderProfiles).toEqual(data.imageProviderProfiles)
    expect(mutated.imageTasks).toEqual(data.imageTasks)
    expect(mutated.imageArtifacts).toEqual(data.imageArtifacts)
    expect(mutated.usageRecords).toEqual(data.usageRecords)
    expect(mutated.promptTemplateCategories).toEqual(data.promptTemplateCategories)
    expect(mutated.promptTemplates).toEqual(data.promptTemplates)
  })

  it('JSON round-trips distinct revised prompts and complete promotion identities through sanitization', () => {
    const secondArtifact: ImageArtifact = {
      ...sentinelArtifact,
      id: 'artifact-second',
      outputId: 'output-second',
      outputIndex: 1,
      filePath: 'C:\\Images\\artifact-second.webp',
      fileUrl: 'file:///C:/Images/artifact-second.webp',
      mimeType: 'image/webp',
      revisedPrompt: 'Second output revised prompt',
      contentHash: 'hash-second',
      contentIdentity: 'sha256:hash-second',
      promotions: [
        {
          contentHash: 'hash-second',
          targetKey: 'target-sentinel',
          targetKind: 'seedance_asset',
          status: 'processing',
          seedanceAssetId: 'asset-second',
          cleanupRequired: true,
          updatedAt: '2026-07-17T00:01:00.000Z',
        },
      ],
    }
    const serialized = JSON.stringify({
      ...createDefaultVideoToolData(),
      imageProviderProfiles: [sentinelProfile],
      imageTasks: [sentinelTask],
      imageArtifacts: [sentinelArtifact, secondArtifact],
    })
    const sanitized = sanitizeVideoToolData(JSON.parse(serialized))

    expect(sanitized.imageArtifacts.map((item) => item.revisedPrompt)).toEqual([
      'First output revised prompt',
      'Second output revised prompt',
    ])
    expect(sanitized.imageArtifacts.map((item) => item.promotions[0])).toEqual([
      expect.objectContaining({
        contentHash: 'sha256-sentinel',
        targetKind: 'public_url',
        targetKey: 'target-sentinel',
        cleanupRequired: false,
      }),
      expect.objectContaining({
        contentHash: 'hash-second',
        targetKind: 'seedance_asset',
        targetKey: 'target-sentinel',
        cleanupRequired: true,
      }),
    ])
  })

  it('omits invalid optional prompts/cleanup flags and drops promotions without a valid content hash', () => {
    const oversized = 'x'.repeat(32_769)
    const sanitized = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      imageArtifacts: [
        {
          ...sentinelArtifact,
          revisedPrompt: oversized,
          extraSecret: 'must-not-survive',
          promotions: [
            { ...sentinelArtifact.promotions[0], contentHash: '' },
            { ...sentinelArtifact.promotions[0], contentHash: 42 },
            {
              ...sentinelArtifact.promotions[0],
              cleanupRequired: 'yes',
              extraSecret: 'promotion-secret',
            },
          ],
        },
        {
          ...sentinelArtifact,
          id: 'artifact-non-string-prompt',
          outputId: 'output-non-string-prompt',
          revisedPrompt: { value: 'forged' },
        },
      ],
    })

    expect(sanitized.imageArtifacts).toHaveLength(2)
    expect(sanitized.imageArtifacts[0]).not.toHaveProperty('revisedPrompt')
    expect(sanitized.imageArtifacts[1]).not.toHaveProperty('revisedPrompt')
    expect(sanitized.imageArtifacts[0]?.promotions).toHaveLength(1)
    expect(sanitized.imageArtifacts[0]?.promotions[0]).not.toHaveProperty('cleanupRequired')
    expect(JSON.stringify(sanitized.imageArtifacts)).not.toContain('must-not-survive')
    expect(JSON.stringify(sanitized.imageArtifacts)).not.toContain('promotion-secret')
  })
})
