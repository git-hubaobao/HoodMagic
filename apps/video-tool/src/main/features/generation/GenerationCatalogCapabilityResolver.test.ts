import { IMAGE_2_SUPPORTED_SIZES } from '@hoodmagic/image-core'
import type {
  WorkflowAudioGenerationNode,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'

import {
  type PersistedGenerationModelIdentity,
  resolveGenerationCatalogCapability,
  resolveGenerationCatalogCapabilityForIdentity,
} from './GenerationCatalogCapabilityResolver'

type RuntimeModel = ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]

const readyConnection = (id: string, profileId: string) => ({
  id,
  providerProfileId: profileId,
  slotId: 'generation',
  enabled: true,
  endpoint: { status: 'configured' as const },
  credential: { fields: [], complete: true, usable: true },
  configurationStatus: { state: 'complete' as const },
})

const model = (overrides: Partial<RuntimeModel> = {}): RuntimeModel => ({
  id: 'model-1',
  providerConnectionId: 'connection-1',
  mediaKind: 'image',
  label: 'Configured model',
  upstreamModel: 'upstream-model',
  adapterId: 'openai.images',
  contractVersion: 1,
  capabilitySchemaId: 'capability.openai.images.v1',
  capabilityValues: {
    textToImage: true,
    referenceImage: true,
    maskedEdit: false,
    supportedSizes: [...IMAGE_2_SUPPORTED_SIZES],
    defaultSize2k: '1024x1024',
    defaultSize4k: '3840x3840',
  },
  enabled: true,
  buildStatus: { state: 'supported' },
  configurationStatus: { state: 'complete' },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
  runtimeReadiness: { state: 'ready' },
  surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } },
  ...overrides,
})

const catalog = (
  models: readonly RuntimeModel[],
  options: Partial<
    Omit<
      ProviderConfigurationV5RuntimeCatalogPublicDto,
      'version' | 'providerProfiles' | 'providerConnections' | 'mediaModelConfigs' | 'retiredModelBindings' | 'defaults'
    >
  > & {
    profileEnabled?: boolean
    connectionEnabled?: boolean
    retiredModelBindings?: ProviderConfigurationV5RuntimeCatalogPublicDto['retiredModelBindings']
  } = {},
): ProviderConfigurationV5RuntimeCatalogPublicDto => ({
  version: 5,
  providerProfiles: [
    {
      id: 'profile-1',
      providerDefinitionId: 'volcengine',
      name: 'Main',
      enabled: options.profileEnabled ?? true,
    },
  ],
  providerConnections: [
    {
      ...readyConnection('connection-1', 'profile-1'),
      enabled: options.connectionEnabled ?? true,
    },
  ],
  mediaModelConfigs: models,
  retiredModelBindings: options.retiredModelBindings ?? [],
  defaults: {},
})

const imageNode: WorkflowImageGenerationNode = {
  id: 'image-node',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image',
    prompt: 'Generate',
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
}

const textNode: WorkflowTextGenerationNode = {
  id: 'text-node',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Write',
    modelConfigId: 'model-1',
    providerId: 'profile-1',
    model: 'upstream-text',
    temperature: 0.4,
    maxTokens: 128,
  },
}

const audioNode: WorkflowAudioGenerationNode = {
  id: 'audio-node',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    prompt: 'Narrate',
    modelConfigId: 'model-1',
    providerId: 'profile-1',
    model: 'seed-audio-1.0',
    parameterState: { schemaId: 'audio.seed-audio.v1', values: { voice: 'zh_female_tianmeixiaoyuan_moon_bigtts' } },
  },
}

it('rejects a ready audio model bound to the other audio operation before execution configuration exists', () => {
  const speech = model({ mediaKind: 'audio', adapterId: 'minimax.speech' })
  const music = model({ mediaKind: 'audio', adapterId: 'minimax.music' })
  expect(resolveGenerationCatalogCapability({ ...audioNode, data: { ...audioNode.data, audioIntent: 'music' } }, catalog([speech]))).toBeUndefined()
  expect(resolveGenerationCatalogCapability({ ...audioNode, data: { ...audioNode.data, audioIntent: 'speech' } }, catalog([music]))).toBeUndefined()
})

const videoNode: WorkflowVideoGenerationNode = {
  id: 'video-node',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Video',
    prompt: 'Generate',
    provider: 'volcengine',
    model: 'doubao-seedance-2-0-260128',
    modelConfigId: 'model-1',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
}

describe('resolveGenerationCatalogCapability', () => {
  it('admits audio only as an explicit ready speech dependency without granting the target native audio', () => {
    const gpt = model({ mediaKind: 'text', adapterId: 'openai.chat-completions', upstreamModel: 'gpt-6.1-sol', capabilityValues: { textToText: true, supportsTemperature: false } })
    const service = model({ id: 'transcriber', mediaKind: 'text', adapterId: 'google.gemini-text', upstreamModel: 'gemini-3.1-pro-preview', capabilityValues: { textToText: true, tokenParameter: 'max_tokens', supportsTemperature: true } })
    const explicit = { ...textNode, data: { ...textNode.data, audioContextProcessing: { mode: 'transcription-required' as const, transcriptionModelConfigId: 'transcriber' } } }
    expect(resolveGenerationCatalogCapability(textNode, catalog([gpt, service]))?.acceptedInputMediaKinds).not.toContain('audio')
    const admitted = resolveGenerationCatalogCapability(explicit, catalog([gpt, service]))
    expect(admitted?.acceptedInputMediaKinds).toContain('audio')
    expect(admitted?.textInputPolicy?.audio.mode).toBe('transcription-required')
    for (const unsupported of [{ ...service, enabled: false }, { ...service, upstreamModel: 'gpt-6.1-sol', adapterId: 'openai.chat-completions' }])
      expect(resolveGenerationCatalogCapability(explicit, catalog([gpt, unsupported]))?.acceptedInputMediaKinds).not.toContain('audio')
  })
  it('uses only ready V5 profile, connection and model records', () => {
    expect(resolveGenerationCatalogCapability(imageNode, catalog([model()]))).toEqual({
      providerId: 'profile-1',
      modelId: 'upstream-model',
      modelConfigId: 'model-1',
      outputMediaKind: 'image',
      acceptedInputMediaKinds: ['image'],
      imageSizing: {
        supportedSizes: [...IMAGE_2_SUPPORTED_SIZES],
        defaultSize2k: '1024x1024',
        defaultSize4k: '3840x3840',
      },
      executionConfiguration: {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.images',
        contractVersion: 1,
        upstreamModel: 'upstream-model',
        capabilityFingerprint: 'b8f6898434c683b23ed5e093ac5f79072dcf3f558c06e7615d1a2a59464d8eeb',
        capabilities: {
          text_to_image: true,
          image_to_image: true,
          edit: false,
          variation: false,
        },
      },
    })

    expect(
      resolveGenerationCatalogCapability(
        imageNode,
        catalog([model({ runtimeReadiness: { state: 'unavailable', reasonCode: 'credential_missing' } })]),
      ),
    ).toBeUndefined()
    expect(
      resolveGenerationCatalogCapability(imageNode, catalog([model()], { connectionEnabled: false })),
    ).toBeUndefined()
  })

  it('resolves a new image node only by modelConfigId and replaces its compatibility profile value with Main identity', () => {
    const newNode = {
      ...imageNode,
      data: {
        ...imageNode.data,
        providerProfileId: imageNode.data.modelConfigId,
      },
    }

    expect(resolveGenerationCatalogCapability(newNode, catalog([model()]))).toMatchObject({
      providerId: 'profile-1',
      modelId: 'upstream-model',
      modelConfigId: 'model-1',
      executionConfiguration: {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.images',
        contractVersion: 1,
        upstreamModel: 'upstream-model',
        capabilityFingerprint: 'b8f6898434c683b23ed5e093ac5f79072dcf3f558c06e7615d1a2a59464d8eeb',
      },
    })
  })

  it('preserves a declared image size contract instead of widening it to every image-2 size', () => {
    const configured = model({
      upstreamModel: 'gpt-image-2',
      capabilityValues: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: true,
        supportedSizes: ['1536x2048'],
        defaultSize2k: '1536x2048',
      },
    })

    expect(resolveGenerationCatalogCapability(imageNode, catalog([configured]))).toMatchObject({
      imageSizing: {
        supportedSizes: ['1536x2048'],
      },
    })
  })

  it('maps text input support from V5 capability values', () => {
    const configured = model({
      mediaKind: 'text',
      upstreamModel: 'upstream-text',
      adapterId: 'openai.chat-completions',
      capabilitySchemaId: 'capability.openai.chat-completions.v1',
      capabilityValues: { textToText: true, supportsImageInput: true },
    })

    expect(resolveGenerationCatalogCapability(textNode, catalog([configured]))).toMatchObject({
      providerId: 'profile-1',
      modelConfigId: 'model-1',
      outputMediaKind: 'text',
      acceptedInputMediaKinds: ['image', 'video'],
      textInputPolicy: {
        image: { mode: 'native' },
        video: { mode: 'frame-analysis', includesAudio: false },
        audio: { mode: 'transcription-required' },
      },
      executionConfiguration: {
        providerId: 'profile-1',
        model: 'upstream-text',
        modelConfigId: 'model-1',
        providerProfileId: 'profile-1',
        providerConnectionId: 'connection-1',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: 'upstream-text',
      },
    })
  })

  it('keeps same-name text models isolated by modelConfigId and cannot infer media from the name', () => {
    const visual = model({
      id: 'visual',
      mediaKind: 'text',
      upstreamModel: 'gpt-6-astra',
      adapterId: 'openai.chat-completions',
      capabilityValues: { textToText: true, supportsImageInput: true },
    })
    const basic = { ...visual, id: 'basic', capabilityValues: { textToText: true, supportsImageInput: false } }
    const snapshot = catalog([visual, basic])
    expect(resolveGenerationCatalogCapability({ ...textNode, data: { ...textNode.data, modelConfigId: 'visual' } }, snapshot))
      .toMatchObject({ acceptedInputMediaKinds: ['image', 'video'] })
    expect(resolveGenerationCatalogCapability({ ...textNode, data: { ...textNode.data, modelConfigId: 'basic' } }, snapshot))
      .toMatchObject({ acceptedInputMediaKinds: [], textInputPolicy: { image: { mode: 'blocked' } } })
    const { modelConfigId: _id, ...withoutModelConfig } = textNode.data
    expect(resolveGenerationCatalogCapability({ ...textNode, data: withoutModelConfig }, snapshot))
      .toBeUndefined()
  })

  it('resolves V5 video by durable model identity while retaining a legacy display provider', () => {
    const configured = model({
      mediaKind: 'video',
      upstreamModel: 'doubao-seedance-2-0-260128',
      adapterId: 'volcengine.seedance',
      capabilitySchemaId: 'capability.volcengine.seedance.v1',
      capabilityValues: { supportedResolutions: ['720p'], supportsOmniReference: true },
    })

    expect(resolveGenerationCatalogCapability(videoNode, catalog([configured]))).toMatchObject({
      providerId: 'profile-1',
      modelId: 'doubao-seedance-2-0-260128',
      modelConfigId: 'model-1',
      outputMediaKind: 'video',
      acceptedInputMediaKinds: ['image', 'video', 'audio'],
      promptMaterialMentionDialect: 'seedance_at_material',
    })
  })

  it('does not grant SD1.5 omni media or SD2 material mentions', () => {
    const configured = model({
      mediaKind: 'video',
      upstreamModel: 'doubao-seedance-1-5-pro-251215',
      adapterId: 'volcengine.seedance',
      capabilityValues: { supportsFirstFrame: true, supportsFirstLastFrame: true, supportsOmniReference: false },
    })
    const projected = resolveGenerationCatalogCapability(videoNode, catalog([configured]))
    expect(projected).toBeUndefined()
    expect(configured.capabilityValues).toEqual({supportsFirstFrame:true, supportsFirstLastFrame:true, supportsOmniReference:false})
    expect(configured).not.toHaveProperty('promptMaterialMentionDialect')
  })

  it('projects an executable V5 Seed Audio contract without a legacy protocol string', () => {
    const configured = model({
      mediaKind: 'audio',
      upstreamModel: 'seed-audio-1.0',
      adapterId: 'volcengine.seed-audio',
      capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 120,
        maxImageReferences: 1,
        maxAudioReferences: 3,
        allowsMixedReferences: false,
      },
    })

    expect(resolveGenerationCatalogCapability(audioNode, catalog([configured]))).toMatchObject({
      providerId: 'profile-1',
      modelId: 'seed-audio-1.0',
      modelConfigId: 'model-1',
      outputMediaKind: 'audio',
      acceptedInputMediaKinds: ['image', 'audio'],
      promptMaterialMentionDialect: 'ordered_audio_mentions',
      executionConfiguration: {
        modelConfigId: 'model-1',
        providerConnectionId: 'connection-1',
        adapterId: 'volcengine.seed-audio',
        contractVersion: 1,
        upstreamModel: 'seed-audio-1.0',
      },
    })
  })

  it('classifies a historical retired video model without reviving its protocol', () => {
    expect(
      resolveGenerationCatalogCapability(
        videoNode,
        catalog([], {
          retiredModelBindings: [
            {
              modelConfigId: 'model-1',
              mediaKind: 'video',
              label: 'Retired model',
              reasonCode: 'model_protocol_retired',
            },
          ],
        }),
      ),
    ).toMatchObject({
      modelConfigId: 'model-1',
      executionConfiguration: {
        state: 'retired',
        reasonCode: 'model_protocol_retired',
      },
    })
  })

  it('does not classify a legacy audio display label as a provider-bound retired model', () => {
    const legacyAudioNode = {
      id: 'audio-legacy',
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio',
        prompt: 'Narrate',
        providerId: 'other-provider',
        model: 'same-label',
      },
    }

    expect(
      resolveGenerationCatalogCapability(
        legacyAudioNode,
        catalog([], {
          retiredModelBindings: [
            {
              modelConfigId: 'retired-audio-other-provider',
              mediaKind: 'audio',
              label: 'same-label',
              reasonCode: 'model_protocol_retired',
            },
          ],
        }),
      ),
    ).toBeUndefined()
  })
})

describe('resolveGenerationCatalogCapabilityForIdentity', () => {
  const identity: PersistedGenerationModelIdentity = {
    mediaKind: 'image',
    providerId: 'profile-1',
    modelId: 'upstream-model',
    modelConfigId: 'model-1',
  }

  it('requires the complete V5 durable identity', () => {
    expect(resolveGenerationCatalogCapabilityForIdentity(identity, catalog([model()]))).toMatchObject({
      providerId: 'profile-1',
      modelConfigId: 'model-1',
      outputMediaKind: 'image',
    })
    expect(
      resolveGenerationCatalogCapabilityForIdentity({ ...identity, providerId: 'profile-2' }, catalog([model()])),
    ).toBeUndefined()
    expect(
      resolveGenerationCatalogCapabilityForIdentity({ ...identity, modelConfigId: 'other' }, catalog([model()])),
    ).toBeUndefined()
  })
})
