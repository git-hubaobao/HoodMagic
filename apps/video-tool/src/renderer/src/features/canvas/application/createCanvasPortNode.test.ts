import { createPrimaryWorkflow, sanitizeWorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'
import { createCanvasPortNode } from './createCanvasPortNode'
import { portCreateDisabledReasonsFor } from '../../../workflow/canvasCommandModel'

const createdAt = '2026-07-29T00:00:00.000Z'

const catalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'text-a',
      mediaKind: 'text',
      display: { groupLabel: 'Provider A', modelLabel: 'Text A' },
      capabilities: { supportsImageInput: false, maxInputChars: 0 },
      readiness: 'ready',
      surfaces: { chat: 'not_applicable', canvas: 'ready' },
    },
    {
      modelConfigId: 'image-a',
      mediaKind: 'image',
      display: { groupLabel: 'Provider A', modelLabel: 'Image A' },
      capabilities: {
        textToImage: true,
        referenceImage: true,
        maskedEdit: false,
        maxReferenceImages: 1,
        supportedSizes: ['1024x1024'],
        defaultSize2k: '1024x1024',
        supportedQualities: ['auto'],
        supportedFormats: ['png'],
        maxOutputCount: 1,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
    {
      modelConfigId: 'video-a',
      mediaKind: 'video',
      display: { groupLabel: 'Provider A', modelLabel: 'Video A' },
      capabilities: {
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
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [{ modelConfigId: 'retired-audio', mediaKind: 'audio', label: 'Old', state: 'retired' }],
  defaults: { text: 'text-a', image: 'image-a', video: 'video-a' },
})

const emptyCatalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [],
  retiredModels: [],
  defaults: {},
})

const create = (kind: 'audio' | 'image' | 'text' | 'video', handleType: 'source' | 'target' = 'source') =>
  createCanvasPortNode({
    audioDefaults: {
      modelConfigId: 'audio-a',
      providerId: 'provider-a',
      model: 'tts-a',
      voice: 'alloy',
      responseFormat: 'mp3',
    },
    historicalRunNodeIds: new Set(),
    intent: {
      originNodeId: handleType === 'source' ? 'prompt-1' : 'video-1',
      handleType,
      flowPoint: { x: 400, y: 300 },
    },
    kind,
    language: 'en',
    providerRuntimeCatalog: catalog(),
    videoDefaults: canvasVideoDefaults,
    workflow: createPrimaryWorkflow('port-create', createdAt),
  })

const createUnconfigured = (kind: 'audio' | 'image' | 'text' | 'video', handleType: 'source' | 'target' = 'source') =>
  createCanvasPortNode({
    audioDefaults: undefined,
    historicalRunNodeIds: new Set(),
    intent: {
      originNodeId: handleType === 'source' ? 'prompt-1' : 'video-1',
      handleType,
      flowPoint: { x: 400, y: 300 },
    },
    kind,
    language: 'en',
    providerRuntimeCatalog: emptyCatalog(),
    videoDefaults: canvasVideoDefaults,
    workflow: createPrimaryWorkflow('port-create-unconfigured', createdAt),
  })

describe('createCanvasPortNode', () => {
  it('keeps image-to-text visible but creates it only with an image-capable model', () => {
    const source = { id: 'source-image', type: 'image_asset' as const, position: { x: 0, y: 0 }, data: { assetId: 'original', assetUrl: 'hoodmagic-asset://local/original', name: 'Original', namespace: 'hoodmagic' as const, status: 'Active' as const } }
    const workflow = { ...createPrimaryWorkflow('image-text-port', createdAt), nodes: [source], edges: [] }
    const execute = (providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto) => createCanvasPortNode({ audioDefaults: undefined, historicalRunNodeIds: new Set(), intent: { originNodeId: source.id, handleType: 'source', flowPoint: { x: 400, y: 300 } }, kind: 'text', language: 'en', providerRuntimeCatalog, videoDefaults: canvasVideoDefaults, workflow })
    expect(execute(catalog())).toBeUndefined()
    const capable: ProviderRuntimeCatalogPublicDto = { ...catalog(), models: catalog().models.map(model => model.mediaKind === 'text' ? { ...model, capabilities: { ...model.capabilities, supportsImageInput: true } } : model) }
    expect(portCreateDisabledReasonsFor(source, 'source', { catalog: capable, workflow }, 'en')).toEqual({})
    const created = execute(capable)
    expect(created?.workflow.nodes.at(-1)).toMatchObject({ type: 'text_generation', data: { modelConfigId: 'text-a' } })
    expect(created?.workflow.edges[0]).toMatchObject({ sourceNodeId: source.id, sourceHandle: 'image', targetNodeId: created?.createdNodeId, targetHandle: 'referenceImages' })
  })
  it('delegates all generator node IDs to the collision-free draft factories', () => {
    expect(create('text')?.createdNodeId).toBe('draft-text-1')
    expect(create('image')?.createdNodeId).toBe('draft-image-1')
    expect(create('video')?.createdNodeId).toBe('draft-video-1')
    expect(create('audio', 'target')?.createdNodeId).toBe('draft-audio-1')
  })

  it('creates and connects a configured image generator from a text output', () => {
    const created = create('image')

    expect(created).toBeDefined()
    const node = created?.workflow.nodes.find((candidate) => candidate.id === created.createdNodeId)
    expect(node).toMatchObject({
      type: 'image_generation',
      data: {
        providerProfileId: '',
        modelConfigId: 'image-a',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
      },
    })
    expect(created?.workflow.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: created?.createdNodeId,
        targetHandle: 'prompt',
      }),
    )
  })

  it('keeps stable Canvas defaults separate from the full reviewed Fast capability range', () => {
    const created = create('video')

    const node = created?.workflow.nodes.find((candidate) => candidate.id === created.createdNodeId)
    expect(node).toMatchObject({
      type: 'video_generation',
      data: {
        modelConfigId: 'video-a',
        resolution: '720p',
        ratio: 'adaptive',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    })
    expect(node?.data).not.toHaveProperty('provider')
    expect(node?.data).not.toHaveProperty('model')
    expect(sanitizeWorkflowDocument(created?.workflow)).toBeDefined()
  })

  it('creates an audio generator from a target port and binds its audio output', () => {
    const created = create('audio', 'target')

    const node = created?.workflow.nodes.find((candidate) => candidate.id === created.createdNodeId)
    expect(node).toMatchObject({
      type: 'audio_generation',
      data: {
        providerId: 'provider-a',
        model: 'tts-a',
        voice: 'alloy',
        responseFormat: 'mp3',
      },
    })
    expect(created?.workflow.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeId: created?.createdNodeId,
        sourceHandle: 'audio',
        targetNodeId: 'video-1',
        targetHandle: 'referenceAudios',
      }),
    )
  })

  it.each([
    ['text', 'source', 'text_generation', 'text', 'prompt'],
    ['image', 'source', 'image_generation', 'text', 'prompt'],
    ['video', 'source', 'video_generation', 'text', 'prompt'],
    ['audio', 'target', 'audio_generation', 'audio', 'referenceAudios'],
  ] as const)(
    'creates and connects an editable unconfigured %s node when no Canvas-ready model exists',
    (kind, handleType, nodeType, sourceHandle, targetHandle) => {
      const created = createUnconfigured(kind, handleType)

      expect(created).toBeDefined()
      const node = created?.workflow.nodes.find((candidate) => candidate.id === created.createdNodeId)
      expect(node?.type).toBe(nodeType)
      expect(node?.data).toHaveProperty('modelConfigId', '')
      expect(created?.workflow.edges).toContainEqual(
        expect.objectContaining({
          sourceHandle,
          targetHandle,
        }),
      )
    },
  )

  it('rejects a media kind that the released port cannot accept without mutating input', () => {
    const workflow = createPrimaryWorkflow('port-invalid', createdAt)
    const created = createCanvasPortNode({
      audioDefaults: undefined,
      historicalRunNodeIds: new Set(),
      intent: {
        originNodeId: 'prompt-1',
        handleType: 'target',
        flowPoint: { x: 400, y: 300 },
      },
      kind: 'video',
      language: 'en',
      providerRuntimeCatalog: catalog(),
      videoDefaults: canvasVideoDefaults,
      workflow,
    })

    expect(created).toBeUndefined()
    expect(workflow.nodes).toHaveLength(2)
    expect(workflow.edges).toHaveLength(1)
  })
})
