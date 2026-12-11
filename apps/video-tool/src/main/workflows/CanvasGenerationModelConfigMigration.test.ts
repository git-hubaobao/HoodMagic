import type {
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import { migrateCanvasGenerationModelConfigIds } from './CanvasGenerationModelConfigMigration'

type RuntimeModel = ProviderConfigurationV5RuntimeCatalogPublicDto['mediaModelConfigs'][number]
type RuntimeProfile = ProviderConfigurationV5RuntimeCatalogPublicDto['providerProfiles'][number]
type RuntimeConnection = ProviderConfigurationV5RuntimeCatalogPublicDto['providerConnections'][number]

const model = (overrides: Partial<RuntimeModel> = {}): RuntimeModel => ({
  id: 'model-text',
  providerConnectionId: 'connection-1',
  mediaKind: 'text',
  label: 'Text',
  upstreamModel: 'reviewed-text',
  adapterId: 'openai.chat-completions',
  contractVersion: 1,
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  capabilityValues: { textToText: true, supportsImageInput: false },
  enabled: true,
  buildStatus: { state: 'supported' },
  configurationStatus: { state: 'complete' },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
  runtimeReadiness: { state: 'ready' },
  surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } },
  ...overrides,
})

const catalog = (
  mediaModelConfigs: readonly RuntimeModel[],
  retiredModelBindings: ProviderConfigurationV5RuntimeCatalogPublicDto['retiredModelBindings'] = [],
  topology: Readonly<{
    providerProfiles?: readonly RuntimeProfile[]
    providerConnections?: readonly RuntimeConnection[]
  }> = {},
): ProviderConfigurationV5RuntimeCatalogPublicDto => ({
  version: 5,
  providerProfiles: topology.providerProfiles ?? [
    { id: 'profile-1', providerDefinitionId: 'volcengine', name: 'Primary', enabled: true },
  ],
  providerConnections: topology.providerConnections ?? [
    {
      id: 'connection-1',
      providerProfileId: 'profile-1',
      slotId: 'generation',
      enabled: true,
      endpoint: { status: 'configured' },
      credential: { fields: [], complete: true, usable: true },
      configurationStatus: { state: 'complete' },
    },
  ],
  mediaModelConfigs,
  retiredModelBindings,
  defaults: {},
})

const workflow = (nodes: WorkflowDocument['nodes']): WorkflowDocument => ({
  id: 'workflow-1',
  projectId: 'project-1',
  name: 'Migration',
  version: 1,
  revision: 7,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes,
  edges: [],
  createdAt: '2026-09-04T00:00:00.000Z',
  updatedAt: '2026-09-04T00:00:00.000Z',
})

const legacyText: WorkflowTextGenerationNode = {
  id: 'text-1',
  type: 'text_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Text',
    prompt: 'Write',
    providerId: 'profile-1',
    model: 'reviewed-text',
    temperature: 0.5,
    maxTokens: 256,
  },
}

const legacyAudio: WorkflowAudioGenerationNode = {
  id: 'audio-1',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Audio',
    prompt: 'Narrate',
    providerId: 'profile-1',
    model: 'seed-audio-1.0',
  },
}

const legacyVideo: WorkflowVideoGenerationNode = {
  id: 'video-1',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Video',
    provider: 'volcengine',
    model: 'retired-seedance',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
}

describe('migrateCanvasGenerationModelConfigIds', () => {
  it('backfills only a unique Canvas-ready model and retains every other workflow field', () => {
    const original = workflow([legacyText, legacyAudio])
    const result = migrateCanvasGenerationModelConfigIds(
      original,
      catalog([
        model(),
        model({
          id: 'model-audio',
          mediaKind: 'audio',
          label: 'Audio',
          upstreamModel: 'seed-audio-1.0',
          adapterId: 'volcengine.seed-audio',
          capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
          capabilityValues: {
            operation: 'audio_generation',
            maxInputChars: 1000,
            maxOutputDurationSeconds: 10,
            maxImageReferences: 0,
            maxAudioReferences: 0,
            allowsMixedReferences: false,
          },
        }),
      ]),
    )

    expect(result.migratedNodeIds).toEqual(['text-1', 'audio-1'])
    expect(result.blockedNodeIds).toEqual([])
    expect(result.workflow.nodes).toMatchObject([
      { id: 'text-1', data: { modelConfigId: 'model-text', providerId: 'profile-1', model: 'reviewed-text' } },
      { id: 'audio-1', data: { modelConfigId: 'model-audio', providerId: 'profile-1', model: 'seed-audio-1.0' } },
    ])
    expect(result.workflow.edges).toBe(original.edges)
    expect(result.workflow.revision).toBe(original.revision)
  })

  it('does not choose a default for zero or multiple matching models', () => {
    const original = workflow([legacyText])
    const result = migrateCanvasGenerationModelConfigIds(
      original,
      catalog([model({ id: 'model-a' }), model({ id: 'model-b' })]),
    )

    expect(result.migratedNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['text-1'])
    expect(result.workflow).toBe(original)
    expect(result.workflow.nodes[0]).toEqual(legacyText)
  })

  it('does not migrate explicitly unconfigured new nodes from legacy-compatible catalog fields', () => {
    const unconfiguredText: WorkflowTextGenerationNode = {
      ...legacyText,
      data: { ...legacyText.data, modelConfigId: '', providerId: '', model: '' },
    }
    const unconfiguredAudio: WorkflowAudioGenerationNode = {
      ...legacyAudio,
      data: { ...legacyAudio.data, modelConfigId: '', providerId: '', model: '' },
    }
    const { model: _model, provider: _provider, ...unconfiguredVideoData } = legacyVideo.data
    const unconfiguredVideo: WorkflowVideoGenerationNode = {
      ...legacyVideo,
      data: { ...unconfiguredVideoData, modelConfigId: '' },
    }
    const unconfiguredImage: WorkflowImageGenerationNode = {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        prompt: '',
        providerProfileId: '',
        modelConfigId: '',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
    }
    const original = workflow([unconfiguredText, unconfiguredImage, unconfiguredVideo, unconfiguredAudio])

    const result = migrateCanvasGenerationModelConfigIds(original, catalog([model()]))

    expect(result.migratedNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual([])
    expect(result.workflow).toBe(original)
    expect(result.workflow.nodes).toEqual(
      expect.arrayContaining([expect.objectContaining({ data: expect.objectContaining({ modelConfigId: '' }) })]),
    )
  })

  it('uses provider identity as well as upstream model and media kind across same-name providers', () => {
    const hoodmagicText: WorkflowTextGenerationNode = {
      ...legacyText,
      data: {
        ...legacyText.data,
        providerId: 'hoodmagic',
      },
    }
    const result = migrateCanvasGenerationModelConfigIds(
      workflow([hoodmagicText]),
      catalog(
        [model({ id: 'volcengine-text' }), model({ id: 'hoodmagic-text', providerConnectionId: 'connection-2' })],
        [],
        {
          providerProfiles: [
            { id: 'profile-1', providerDefinitionId: 'volcengine', name: 'Volcengine', enabled: true },
            { id: 'profile-2', providerDefinitionId: 'hoodmagic', name: 'HoodMagic', enabled: true },
          ],
          providerConnections: [
            {
              id: 'connection-1',
              providerProfileId: 'profile-1',
              slotId: 'generation',
              enabled: true,
              endpoint: { status: 'configured' },
              credential: { fields: [], complete: true, usable: true },
              configurationStatus: { state: 'complete' },
            },
            {
              id: 'connection-2',
              providerProfileId: 'profile-2',
              slotId: 'generation',
              enabled: true,
              endpoint: { status: 'configured' },
              credential: { fields: [], complete: true, usable: true },
              configurationStatus: { state: 'complete' },
            },
          ],
        },
      ),
    )

    expect(result.migratedNodeIds).toEqual(['text-1'])
    expect(result.blockedNodeIds).toEqual([])
    expect(result.workflow.nodes[0]).toMatchObject({ data: { modelConfigId: 'hoodmagic-text' } })
  })

  it('blocks when one provider token ambiguously names a profile and another provider definition', () => {
    const ambiguousProviderText: WorkflowTextGenerationNode = {
      ...legacyText,
      data: {
        ...legacyText.data,
        providerId: 'volcengine',
      },
    }
    const original = workflow([ambiguousProviderText])
    const result = migrateCanvasGenerationModelConfigIds(
      original,
      catalog(
        [
          model({ id: 'profile-id-match', providerConnectionId: 'connection-1' }),
          model({ id: 'definition-id-match', providerConnectionId: 'connection-2' }),
        ],
        [],
        {
          providerProfiles: [
            { id: 'volcengine', providerDefinitionId: 'hoodmagic', name: 'Profile ID match', enabled: true },
            { id: 'profile-2', providerDefinitionId: 'volcengine', name: 'Definition ID match', enabled: true },
          ],
          providerConnections: [
            {
              id: 'connection-1',
              providerProfileId: 'volcengine',
              slotId: 'generation',
              enabled: true,
              endpoint: { status: 'configured' },
              credential: { fields: [], complete: true, usable: true },
              configurationStatus: { state: 'complete' },
            },
            {
              id: 'connection-2',
              providerProfileId: 'profile-2',
              slotId: 'generation',
              enabled: true,
              endpoint: { status: 'configured' },
              credential: { fields: [], complete: true, usable: true },
              configurationStatus: { state: 'complete' },
            },
          ],
        },
      ),
    )

    expect(result.migratedNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['text-1'])
    expect(result.workflow).toBe(original)
  })

  it('keeps a provider-bound retired legacy node blocked without guessing from its label', () => {
    const result = migrateCanvasGenerationModelConfigIds(
      workflow([legacyVideo]),
      catalog(
        [],
        [
          {
            modelConfigId: 'retired-model-1',
            mediaKind: 'video',
            label: 'retired-seedance',
            reasonCode: 'model_protocol_retired',
          },
        ],
      ),
    )

    expect(result.migratedNodeIds).toEqual([])
    expect(result.retiredNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['video-1'])
    expect(result.workflow.nodes[0]).toEqual(legacyVideo)
  })

  it('does not classify a cross-provider same-label model as retired when the tombstone cannot prove ownership', () => {
    const crossProviderLegacyVideo: WorkflowVideoGenerationNode = {
      ...legacyVideo,
      data: {
        ...legacyVideo.data,
        provider: 'hoodmagic',
      },
    }
    const result = migrateCanvasGenerationModelConfigIds(
      workflow([crossProviderLegacyVideo]),
      catalog(
        [],
        [
          {
            modelConfigId: 'retired-model-other-provider',
            mediaKind: 'video',
            label: 'retired-seedance',
            reasonCode: 'model_protocol_retired',
          },
        ],
      ),
    )

    expect(result.migratedNodeIds).toEqual([])
    expect(result.retiredNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['video-1'])
    expect(result.workflow.nodes[0]).toEqual(crossProviderLegacyVideo)
  })

  it('does not infer retired identity from a same-label tombstone when provider identity is unavailable', () => {
    const { provider: _provider, ...providerlessData } = legacyVideo.data
    const providerlessLegacyVideo: WorkflowVideoGenerationNode = {
      ...legacyVideo,
      data: providerlessData,
    }
    const providerlessLegacyAudio: WorkflowAudioGenerationNode = {
      ...legacyAudio,
      data: {
        ...legacyAudio.data,
        providerId: '',
      },
    }
    const original = workflow([providerlessLegacyVideo, providerlessLegacyAudio])
    const result = migrateCanvasGenerationModelConfigIds(
      original,
      catalog(
        [],
        [
          {
            modelConfigId: 'retired-video',
            mediaKind: 'video',
            label: 'retired-seedance',
            reasonCode: 'model_protocol_retired',
          },
          {
            modelConfigId: 'retired-audio',
            mediaKind: 'audio',
            label: 'seed-audio-1.0',
            reasonCode: 'model_protocol_retired',
          },
        ],
      ),
    )

    expect(result.migratedNodeIds).toEqual([])
    expect(result.retiredNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['video-1', 'audio-1'])
    expect(result.workflow).toBe(original)
  })

  it('does not use a same-label tombstone from another media kind as retired identity', () => {
    const { provider: _provider, ...providerlessData } = legacyVideo.data
    const providerlessLegacyVideo: WorkflowVideoGenerationNode = {
      ...legacyVideo,
      data: providerlessData,
    }
    const original = workflow([providerlessLegacyVideo])
    const result = migrateCanvasGenerationModelConfigIds(
      original,
      catalog(
        [],
        [
          {
            modelConfigId: 'retired-audio',
            mediaKind: 'audio',
            label: 'retired-seedance',
            reasonCode: 'model_protocol_retired',
          },
        ],
      ),
    )

    expect(result.retiredNodeIds).toEqual([])
    expect(result.blockedNodeIds).toEqual(['video-1'])
    expect(result.workflow).toBe(original)
  })

  it('is idempotent after a successful backfill and preserves revision and notification-owned fields', () => {
    const original = workflow([legacyText])
    const first = migrateCanvasGenerationModelConfigIds(original, catalog([model()]))
    const second = migrateCanvasGenerationModelConfigIds(first.workflow, catalog([model()]))

    expect(first.migratedNodeIds).toEqual(['text-1'])
    expect(first.workflow.revision).toBe(original.revision)
    expect(first.workflow.updatedAt).toBe(original.updatedAt)
    expect(second.migratedNodeIds).toEqual([])
    expect(second.blockedNodeIds).toEqual([])
    expect(second.retiredNodeIds).toEqual([])
    expect(second.workflow).toBe(first.workflow)
  })
})
