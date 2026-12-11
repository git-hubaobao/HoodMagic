import type {
  CanvasCatalogModelCapability,
  GenerationInputSnapshot,
  WorkflowAudioGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { officialExpandedAudioPresets } from '../../../media/registry/officialExpandedAudioContract'

import { audioCapabilityDiagnostic, resolveCanvasAudioExecutionConfiguration } from './CanvasAudioGenerationPreflight'

const audioNode: WorkflowAudioGenerationNode = {
  id: 'retired-audio-node',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Retired audio',
    prompt: 'Keep this legacy document readable.',
    providerId: 'legacy-provider',
    model: 'legacy-speech',
  },
}

const snapshot: GenerationInputSnapshot = {
  workflowId: 'workflow-retired-audio',
  workflowRevision: 2,
  targetNodeId: audioNode.id,
  outputMediaKind: 'audio',
  model: {
    providerId: audioNode.data.providerId,
    modelId: audioNode.data.model,
  },
  prompt: {
    sourceNodeId: audioNode.id,
    contentIdentity: 'inline:2:retired-audio-node',
    text: audioNode.data.prompt,
  },
  references: [],
  invocationInputs: [],
  configuration: {},
}

const retiredCapability: CanvasCatalogModelCapability = {
  providerId: audioNode.data.providerId,
  modelId: audioNode.data.model,
  outputMediaKind: 'audio',
  acceptedInputMediaKinds: [],
  executionConfiguration: {
    protocol: 'openai-speech',
    capabilities: {
      operation: 'text_to_speech',
      voices: ['alloy'],
      formats: ['mp3'],
      supportsSpeed: true,
      maxInputChars: 4096,
      supportsStreaming: false,
    },
  },
}


describe('exact hosted audio upstream identity', () => {
  const capabilityFor = (upstreamModel: unknown, adapterId = 'bailian.minimax-speech', ids: Record<string, unknown> = {}): CanvasCatalogModelCapability => ({
    providerId: 'hosted-profile', modelConfigId: 'hosted-config',
    modelId: typeof upstreamModel === 'string' ? upstreamModel : '',
    outputMediaKind: 'audio', acceptedInputMediaKinds: [],
    executionConfiguration: {
      modelConfigId: 'hosted-config', providerConnectionId: 'hosted-connection',
      adapterId, contractVersion: 1, upstreamModel,
      capabilities: { operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800,
        maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
      ...ids,
    },
  })
  it.each(['MiniMax/speech-2.8-hd', 'MiniMax/speech-2.8-turbo', 'MiniMax/speech-02-hd', 'MiniMax/speech-02-turbo'])(
    'retains the exact reviewed hosted name %s', model => {
      expect(resolveCanvasAudioExecutionConfiguration(capabilityFor(model))).toMatchObject({
        state: 'active', model: { upstreamModel: model, adapterId: 'bailian.minimax-speech' },
      })
    },
  )
  it.each(['', ' ', undefined, 1, 'MiniMax/unknown', 'speech-2.8-hd', 'MiniMax/speech-2.8-hd ', '../MiniMax/speech-2.8-hd'])(
    'rejects an empty, malformed or unreviewed name %s', model => {
      expect(resolveCanvasAudioExecutionConfiguration(capabilityFor(model)).state).toBe('unconfigured')
    },
  )
  it('does not borrow hosted support for the direct MiniMax adapter or malformed internal IDs', () => {
    expect(resolveCanvasAudioExecutionConfiguration(capabilityFor('MiniMax/speech-2.8-hd', 'minimax.speech')).state).toBe('unconfigured')
    for (const ids of [{ modelConfigId: 'invalid/id' }, { providerConnectionId: 'invalid/id' }]) {
      expect(resolveCanvasAudioExecutionConfiguration(capabilityFor('MiniMax/speech-2.8-hd', 'bailian.minimax-speech', ids)).state).toBe('unconfigured')
    }
  })
})

describe('audioCapabilityDiagnostic', () => {
  it.each([
    { videos: 0, images: 0, audios: 0, code: 'audio_reference_media_unsupported' },
    { videos: 1, images: 0, audios: 0, code: undefined },
    { videos: 2, images: 0, audios: 0, code: 'audio_reference_media_unsupported' },
    { videos: 1, images: 1, audios: 0, code: 'audio_reference_media_unsupported' },
    { videos: 1, images: 0, audios: 1, code: 'audio_reference_media_unsupported' },
  ])('enforces the exact registered Kling video-to-audio model for $videos video / $images image / $audios audio', ({ videos, images, audios, code }) => {
    const preset = officialExpandedAudioPresets().find((item) => item.adapterId === 'kling.video-to-audio' && item.upstreamModel === 'kling-video-to-audio')!
    const capability: CanvasCatalogModelCapability = {
      providerId: 'kling-profile', modelConfigId: 'kling-video-sound', modelId: preset.upstreamModel,
      outputMediaKind: 'audio', acceptedInputMediaKinds: ['video'], executionConfiguration: {
        modelConfigId: 'kling-video-sound', providerConnectionId: 'kling-connection',
        adapterId: preset.adapterId, contractVersion: preset.contractVersion, upstreamModel: preset.upstreamModel,
        capabilities: preset.capabilityValues,
      },
    }
    const configuration = resolveCanvasAudioExecutionConfiguration(capability)
    expect(configuration.state).toBe('active')
    if (configuration.state !== 'active') throw Error('The registered fixture must have an executable audio contract.')
    const node: WorkflowAudioGenerationNode = { ...audioNode, data: {
      ...audioNode.data, providerId: 'kling-profile', modelConfigId: 'kling-video-sound', model: preset.upstreamModel,
      prompt: 'Rain and footsteps', audioIntent: 'video_to_sound',
      parameterState: { schemaId: configuration.model.capabilities.parameterSchemaId, values: {} },
    } }
    const media = [...Array(videos).fill('video'), ...Array(images).fill('image'), ...Array(audios).fill('audio')] as ('video' | 'image' | 'audio')[]
    const references: GenerationInputSnapshot['references'] = media.map((mediaKind, index) => ({
      edgeId: `kling-reference-${index}`, sourceNodeId: `source-${index}`, sourcePortId: mediaKind,
      targetPortId: mediaKind === 'video' ? 'referenceVideos' : mediaKind === 'image' ? 'referenceImages' : 'referenceAudios',
      source: { kind: 'asset', assetId: `video-asset-${index}` }, origin: 'uploaded_asset', role: 'reference', mediaKind,
      contentHash: 'b'.repeat(64), contentIdentity: `sha256:${'b'.repeat(64)}`, bindingMode: 'pinned', order: index,
    }))
    expect(audioCapabilityDiagnostic(node, capability, { ...snapshot, prompt: { ...snapshot.prompt, text: node.data.prompt }, references })?.code).toBe(code)
    if (videos === 1 && !images && !audios) {
      expect(audioCapabilityDiagnostic({ ...node, data: { ...node.data, audioIntent: 'speech' } }, capability, { ...snapshot, references })).toBeDefined()
      expect(audioCapabilityDiagnostic(node, { ...capability, executionConfiguration: {} }, { ...snapshot, references })?.code).toBe('model_unconfigured')
    }
  })
  it('keeps retired audio documents readable while blocking a new execution with a stable reason', () => {
    expect(audioCapabilityDiagnostic(audioNode, retiredCapability, snapshot)).toMatchObject({
      code: 'model_protocol_retired',
      retryable: false,
    })
  })

  it.each([
    { images: 1, audios: 0, code: undefined },
    { images: 0, audios: 3, code: undefined },
    { images: 1, audios: 1, code: 'audio_reference_media_mixed' },
    { images: 2, audios: 0, code: 'audio_reference_media_unsupported' },
    { images: 0, audios: 4, code: 'audio_reference_media_unsupported' },
  ])(
    'independently enforces Seed reference policy for $images images and $audios audios',
    ({ images, audios, code }) => {
      const node: WorkflowAudioGenerationNode = {
        ...audioNode,
        data: {
          ...audioNode.data,
          modelConfigId: 'seed-config',
          model: 'seed-audio-1.0',
          parameterState: { schemaId: 'volcengine_seed_audio_v1', values: {} },
        },
      }
      const capability: CanvasCatalogModelCapability = {
        modelConfigId: 'seed-config',
        modelId: 'seed-audio-1.0',
        providerId: 'seed-provider',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio', 'image'],
        executionConfiguration: {
          modelConfigId: 'seed-config',
          providerConnectionId: 'seed-connection',
          adapterId: 'volcengine.seed-audio',
          upstreamModel: 'seed-audio-1.0',
          contractVersion: 1,
          capabilities: {
            operation: 'audio_generation',
            maxInputChars: 3000,
            maxOutputDurationSeconds: 120,
            maxImageReferences: 1,
            maxAudioReferences: 3,
            allowsMixedReferences: false,
          },
        },
      }
      const references: GenerationInputSnapshot['references'] = [
        ...Array(images).fill('image'),
        ...Array(audios).fill('audio'),
      ].map((mediaKind: 'image' | 'audio', index) => ({
        edgeId: `edge-${index}`,
        sourceNodeId: `source-${index}`,
        targetPortId: mediaKind === 'audio' ? 'referenceAudios' : 'referenceImages',
        sourcePortId: mediaKind,
        source: { kind: 'asset', assetId: `asset-${index}` },
        origin: 'uploaded_asset',
        role: 'reference',
        contentHash: 'a'.repeat(64),
        mediaKind,
        order: index,
        contentIdentity: `sha256:${'a'.repeat(64)}`,
        bindingMode: 'follow_active',
      }))
      expect(audioCapabilityDiagnostic(node, capability, { ...snapshot, references })?.code).toBe(code)
    },
  )
})
