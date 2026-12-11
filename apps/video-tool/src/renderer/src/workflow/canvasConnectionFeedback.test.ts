import {
  type AssetItem,
  type AssetType,
  createPrimaryWorkflow,
  getReferenceMediaLimit,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import {
  type CanvasConnectionCapabilities,
  type CanvasConnectionCandidate,
  coordinateCanvasConnectionAttempt,
  isCanvasConnectionValid,
  rejectedCanvasConnectionFromRelease,
} from './canvasConnectionFeedback'
import { addAssetNode, addImageGenerationNode, addVideoGenerationNode, connectWorkflowNodes } from './canvasModel'

const createdAt = '2026-07-14T00:00:00.000Z'

const nodeIdFor = (workflow: WorkflowDocument, type: WorkflowDocument['nodes'][number]['type']): string => {
  for (let index = workflow.nodes.length - 1; index >= 0; index -= 1) {
    const node = workflow.nodes[index]
    if (node?.type === type) return node.id
  }
  throw new Error(`Expected ${type} node.`)
}

const activeAsset = (id: string, assetType: AssetType): AssetItem => ({
  id,
  name: `${assetType} ${id}`,
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}`,
  assetType,
  status: 'Active',
  sourceType: 'remote',
})

const handles = {
  Video: { sourceHandle: 'video', targetHandle: 'referenceVideos' },
  Audio: { sourceHandle: 'audio', targetHandle: 'referenceAudios' },
} as const

const fullReferenceWorkflow = (
  mediaType: keyof typeof handles,
): { workflow: WorkflowDocument; overflow: CanvasConnectionCandidate } => {
  let workflow = createPrimaryWorkflow('connection-feedback', createdAt)
  const limit = getReferenceMediaLimit(mediaType)
  const mediaHandles = handles[mediaType]
  const prefix = mediaType.toLowerCase()
  for (let index = 0; index <= limit; index += 1) {
    workflow = addAssetNode(workflow, activeAsset(`${prefix}-${index}`, mediaType), { x: 20, y: 260 + index * 40 })
  }
  for (let index = 1; index <= limit; index += 1) {
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: `${prefix}-asset-${index}`,
      sourceHandle: mediaHandles.sourceHandle,
      targetNodeId: 'video-1',
      targetHandle: mediaHandles.targetHandle,
    })
  }
  return {
    workflow,
    overflow: {
      source: `${prefix}-asset-${limit + 1}`,
      sourceHandle: mediaHandles.sourceHandle,
      target: 'video-1',
      targetHandle: mediaHandles.targetHandle,
    },
  }
}

const executeAttempt = (
  workflow: WorkflowDocument,
  connection: CanvasConnectionCandidate,
  capabilities?: CanvasConnectionCapabilities,
  language: 'en' | 'zh' = 'en',
) => {
  const commit = vi.fn<(next: WorkflowDocument) => void>()
  const onError = vi.fn<(message: string) => void>()
  const outcome = coordinateCanvasConnectionAttempt({
    workflow,
    connection,
    ...(capabilities ? { capabilities } : {}),
    language,
    commit,
    onError,
  })
  return { commit, onError, outcome }
}

describe('Canvas connection feedback coordinator', () => {
  it('rejects image references unsupported by the configured catalog model before persistence', () => {
    let workflow = addImageGenerationNode(
      createPrimaryWorkflow('image-capability-feedback', createdAt),
      { x: 700, y: 120 },
      {
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('image-reference', 'Image'), { x: 20, y: 260 })
    const imageNodeId = nodeIdFor(workflow, 'image_generation')
    const connection: CanvasConnectionCandidate = {
      source: 'image-asset-1',
      sourceHandle: 'image',
      target: imageNodeId,
      targetHandle: 'referenceImages',
    }
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [
        {
          id: 'image-model',
          providerProfileId: 'image-provider',
          supportsReferenceImages: false,
          maxReferenceImages: 0,
        },
      ],
      videoModels: [],
    }

    expect(isCanvasConnectionValid(workflow, connection, capabilities)).toBe(false)
    const result = executeAttempt(workflow, connection, capabilities)
    expect(result.outcome).toBe('rejected')
    expect(result.commit).not.toHaveBeenCalled()
    expect(result.onError).toHaveBeenCalledExactlyOnceWith('The selected image model does not accept reference images.')
  })

  it('enforces the configured image reference limit without weakening the domain limit', () => {
    let workflow = addImageGenerationNode(
      createPrimaryWorkflow('image-limit-feedback', createdAt),
      { x: 700, y: 120 },
      {
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('image-reference-a', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('image-reference-b', 'Image'), { x: 20, y: 420 })
    const imageNodeId = nodeIdFor(workflow, 'image_generation')
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: imageNodeId,
      targetHandle: 'referenceImages',
    })
    const connection: CanvasConnectionCandidate = {
      source: 'image-asset-2',
      sourceHandle: 'image',
      target: imageNodeId,
      targetHandle: 'referenceImages',
    }
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [
        {
          id: 'image-model',
          providerProfileId: 'image-provider',
          supportsReferenceImages: true,
          maxReferenceImages: 1,
        },
      ],
      videoModels: [],
    }

    const result = executeAttempt(workflow, connection, capabilities)
    expect(result.outcome).toBe('rejected')
    expect(result.onError).toHaveBeenCalledExactlyOnceWith('The selected image model has 1 reference image slots.')
  })

  it('allows additional frame candidates but rejects an unsupported reference mode before persistence', () => {
    let workflow = createPrimaryWorkflow('video-capability-feedback', createdAt)
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                provider: 'hoodmagic' as const,
                modelConfigId: 'video-model',
                model: 'video-upstream',
                generationMode: 'first_frame' as const,
              },
            }
          : node,
      ),
    }
    workflow = addAssetNode(workflow, activeAsset('first-frame', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('second-frame', 'Image'), { x: 20, y: 420 })
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [],
      videoModels: [
        {
          id: 'video-model',
          model: 'video-upstream',
          provider: 'hoodmagic',
          supportsFirstFrame: true,
          supportsFirstLastFrame: false,
          supportsOmniReference: false,
        },
      ],
    }
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    const overflow: CanvasConnectionCandidate = {
      source: 'image-asset-2',
      sourceHandle: 'image',
      target: 'video-1',
      targetHandle: 'referenceImages',
    }

    const result = executeAttempt(workflow, overflow, capabilities)
    expect(result.outcome).toBe('connected')
    expect(result.onError).not.toHaveBeenCalled()
    const incompatibleMode = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, generationMode: 'reference' as const } }
          : node,
      ),
    }
    const mismatch = executeAttempt(incompatibleMode, overflow, capabilities)
    expect(mismatch.outcome).toBe('rejected')
    expect(mismatch.onError).toHaveBeenCalledExactlyOnceWith(
      'The selected video model does not support the current reference mode.',
    )
  })

  it('matches V5 video capability identity by model config ID and retains provider matching only for historical nodes', () => {
    let workflow = createPrimaryWorkflow('video-provider-capability-feedback', createdAt)
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                provider: 'hoodmagic' as const,
                modelConfigId: 'shared-video-model',
                model: 'shared-upstream',
                generationMode: 'reference' as const,
              },
            }
          : node,
      ),
    }
    workflow = addAssetNode(workflow, activeAsset('provider-reference', 'Image'), { x: 20, y: 260 })
    const connection: CanvasConnectionCandidate = {
      source: 'image-asset-1',
      sourceHandle: 'image',
      target: 'video-1',
      targetHandle: 'referenceImages',
    }
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [],
      videoModels: [
        {
          id: 'shared-video-model',
          model: 'shared-upstream',
          provider: 'volcengine',
          supportsFirstFrame: false,
          supportsFirstLastFrame: false,
          supportsOmniReference: true,
        },
        {
          id: 'shared-video-model',
          model: 'shared-upstream',
          provider: 'hoodmagic',
          supportsFirstFrame: false,
          supportsFirstLastFrame: false,
          supportsOmniReference: false,
        },
      ],
    }

    const providerMismatch = executeAttempt(workflow, connection, capabilities)
    expect(providerMismatch.outcome).toBe('connected')
    expect(providerMismatch.onError).not.toHaveBeenCalled()

    const legacyWorkflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                modelConfigId: undefined,
                generationMode: undefined,
              },
            }
          : node,
      ),
    } as WorkflowDocument
    const legacyCapabilities: CanvasConnectionCapabilities = {
      imageModels: [],
      videoModels: [
        {
          id: 'catalog-video-model',
          model: 'shared-upstream',
          provider: 'hoodmagic',
          supportsFirstFrame: false,
          supportsFirstLastFrame: false,
          supportsOmniReference: true,
        },
      ],
    }
    expect(isCanvasConnectionValid(legacyWorkflow, connection, legacyCapabilities)).toBe(true)
  })

  it('persists a structurally valid generated image reference while the target video model is unconfigured', () => {
    const workflow = addImageGenerationNode(
      createPrimaryWorkflow('unconfigured-video-reference', createdAt),
      { x: 700, y: 120 },
      {
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const imageNodeId = nodeIdFor(workflow, 'image_generation')
    const connection: CanvasConnectionCandidate = {
      source: imageNodeId,
      sourceHandle: 'reference-out',
      target: 'video-1',
      targetHandle: 'context-in',
    }
    const capabilities: CanvasConnectionCapabilities = { imageModels: [], videoModels: [] }
    const edgeCountBefore = workflow.edges.length

    expect(isCanvasConnectionValid(workflow, connection, capabilities)).toBe(true)
    const result = executeAttempt(workflow, connection, capabilities)
    expect(result.outcome).toBe('connected')
    expect(result.onError).not.toHaveBeenCalled()
    expect(result.commit).toHaveBeenCalledOnce()
    const committedWorkflow = result.commit.mock.calls[0]?.[0]
    expect(committedWorkflow?.edges).toContainEqual(
      expect.objectContaining({
        sourceNodeId: imageNodeId,
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
      }),
    )
    expect(committedWorkflow?.edges).toHaveLength(edgeCountBefore + 1)
  })

  it('localizes typed capability rejection reasons without an inline fallback', () => {
    let workflow = addImageGenerationNode(
      createPrimaryWorkflow('localized-capability-feedback', createdAt),
      { x: 700, y: 120 },
      {
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('localized-reference', 'Image'), { x: 20, y: 260 })
    const imageNodeId = nodeIdFor(workflow, 'image_generation')
    const result = executeAttempt(
      workflow,
      {
        source: 'image-asset-1',
        sourceHandle: 'image',
        target: imageNodeId,
        targetHandle: 'referenceImages',
      },
      {
        imageModels: [
          {
            id: 'image-model',
            providerProfileId: 'image-provider',
            supportsReferenceImages: false,
            maxReferenceImages: 0,
          },
        ],
        videoModels: [],
      },
      'zh',
    )

    expect(result.onError).toHaveBeenCalledExactlyOnceWith(
      '\u5f53\u524d\u56fe\u7247\u6a21\u578b\u4e0d\u652f\u6301\u53c2\u8003\u56fe\u3002',
    )
  })

  it('commits a generator output connection and rejects its duplicate and reverse cycle', () => {
    let workflow = addVideoGenerationNode(
      createPrimaryWorkflow('connection-feedback', createdAt),
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    const addedVideoNodeId = nodeIdFor(workflow, 'video_generation')
    const generated: CanvasConnectionCandidate = {
      source: 'video-1',
      sourceHandle: 'video',
      target: addedVideoNodeId,
      targetHandle: 'referenceVideos',
    }
    const accepted = executeAttempt(workflow, generated)

    expect(accepted.outcome).toBe('connected')
    expect(accepted.onError).not.toHaveBeenCalled()
    expect(accepted.commit).toHaveBeenCalledOnce()
    const committedWorkflow = accepted.commit.mock.calls[0]?.[0]
    expect(committedWorkflow).toBeDefined()
    if (!committedWorkflow) throw new Error('Accepted connection did not commit a workflow.')
    workflow = committedWorkflow

    for (const rejected of [
      generated,
      {
        source: addedVideoNodeId,
        sourceHandle: 'video' as const,
        target: 'video-1',
        targetHandle: 'referenceVideos' as const,
      },
    ]) {
      const result = executeAttempt(workflow, rejected)
      expect(result.outcome).toBe('rejected')
      expect(result.commit).not.toHaveBeenCalled()
      expect(result.onError).toHaveBeenCalledOnce()
    }
  })

  it.each([
    ['Video', 'A video node accepts at most 3 reference videos.'],
    ['Audio', 'A video node accepts at most 3 reference audio clips.'],
  ] as const)('reports the localized N+1 %s error and leaves the workflow unchanged', (mediaType, message) => {
    const { workflow, overflow } = fullReferenceWorkflow(mediaType)
    const before = structuredClone(workflow)

    expect(isCanvasConnectionValid(workflow, overflow)).toBe(false)
    const result = executeAttempt(workflow, overflow)

    expect(result.outcome).toBe('rejected')
    expect(result.commit).not.toHaveBeenCalled()
    expect(result.onError).toHaveBeenCalledOnce()
    expect(result.onError).toHaveBeenCalledWith(message)
    expect(workflow).toEqual(before)
  })

  it('reports a duplicate stable-id release and leaves the workflow unchanged', () => {
    let workflow = createPrimaryWorkflow('connection-feedback', createdAt)
    workflow = addAssetNode(workflow, activeAsset('duplicate-video', 'Video'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('duplicate-video', 'Video'), { x: 20, y: 440 })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'video-asset-1',
      sourceHandle: 'video',
      targetNodeId: 'video-1',
      targetHandle: 'referenceVideos',
    })
    const duplicate: CanvasConnectionCandidate = {
      source: 'video-asset-2',
      sourceHandle: 'video',
      target: 'video-1',
      targetHandle: 'referenceVideos',
    }
    const before = structuredClone(workflow)

    expect(isCanvasConnectionValid(workflow, duplicate)).toBe(false)
    const result = executeAttempt(workflow, duplicate)

    expect(result.outcome).toBe('rejected')
    expect(result.commit).not.toHaveBeenCalled()
    expect(result.onError).toHaveBeenCalledWith('This video already references asset duplicate-video.')
    expect(workflow).toEqual(before)
  })

  it('reports structurally incompatible handles and leaves the workflow unchanged', () => {
    const workflow = createPrimaryWorkflow('connection-feedback', createdAt)
    const incompatible: CanvasConnectionCandidate = {
      source: 'prompt-1',
      sourceHandle: 'text',
      target: 'video-1',
      targetHandle: 'referenceVideos',
    }

    expect(isCanvasConnectionValid(workflow, incompatible)).toBe(false)
    const result = executeAttempt(workflow, incompatible)

    expect(result.outcome).toBe('structurally-invalid')
    expect(result.commit).not.toHaveBeenCalled()
    expect(result.onError).toHaveBeenCalledExactlyOnceWith('The source and target handles are not compatible.')
  })

  it('reports a missing endpoint with the typed localized reason', () => {
    const workflow = createPrimaryWorkflow('connection-feedback', createdAt)
    const result = executeAttempt(workflow, {
      source: '',
      sourceHandle: 'text',
      target: 'video-1',
      targetHandle: 'prompt',
    })

    expect(result.outcome).toBe('structurally-invalid')
    expect(result.commit).not.toHaveBeenCalled()
    expect(result.onError).toHaveBeenCalledExactlyOnceWith('Both connection endpoints must exist.')
  })

  it('reconstructs rejected handle releases so incompatible ports receive feedback', () => {
    const rejectedRelease = {
      isValid: false,
      fromHandle: { nodeId: 'video-asset-4', id: 'video' },
      toHandle: { nodeId: 'video-1', id: 'referenceVideos' },
    }

    expect(rejectedCanvasConnectionFromRelease(rejectedRelease)).toEqual({
      source: 'video-asset-4',
      sourceHandle: 'video',
      target: 'video-1',
      targetHandle: 'referenceVideos',
    })
    expect(rejectedCanvasConnectionFromRelease({ ...rejectedRelease, isValid: true })).toBeUndefined()
    expect(
      rejectedCanvasConnectionFromRelease({
        ...rejectedRelease,
        toHandle: { nodeId: 'video-1', id: 'referenceAudios' },
      }),
    ).toEqual({
      source: 'video-asset-4',
      sourceHandle: 'video',
      target: 'video-1',
      targetHandle: 'referenceAudios',
    })
  })
})

// The public port and explicit typed port must admit the same immutable imported source.
describe('reviewed connection rules for picking and manual lines', () => {
  it('resolves imported reference-out handles and the exact reviewed media limit', () => {
    const seed = createPrimaryWorkflow('import-pick')
    const workflow = {
      ...seed,
      nodes: seed.nodes.map((n) =>
        n.type === 'video_generation'
          ? {
              ...n,
              data: { ...n.data, model: 'wan3.0-video', modelConfigId: 'wan', generationMode: 'reference' as const },
            }
          : n,
      ),
    }
    const target = workflow.nodes.find((n) => n.type === 'video_generation')!
    const imported = {
      id: 'imported',
      type: 'imported_result' as const,
      position: { x: 0, y: 0 },
      data: {
        name: 'Imported',
        mediaKind: 'video' as const,
        reference: { snapshotId: 'snapshot', outputId: 'output' },
      },
    }
    const graph = { ...workflow, nodes: [...workflow.nodes, imported] }
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [],
      videoModels: [
        {
          id: 'wan',
          model: 'wan3.0-video',
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
          supportsOmniReference: true,
        },
      ],
    }
    expect(
      executeAttempt(
        graph,
        { source: imported.id, sourceHandle: 'reference-out', target: target.id, targetHandle: 'context-in' },
        capabilities,
      ).outcome,
    ).toBe('connected')
  })
  it('permits reviewed fourth video references instead of a hardcoded limit of three', () => {
    const { workflow: seed, overflow } = fullReferenceWorkflow('Video')
    const workflow = {
      ...seed,
      nodes: seed.nodes.map((n) =>
        n.type === 'video_generation'
          ? {
              ...n,
              data: { ...n.data, model: 'wan3.0-video', modelConfigId: 'wan', generationMode: 'reference' as const },
            }
          : n,
      ),
    }
    const capabilities: CanvasConnectionCapabilities = {
      imageModels: [],
      videoModels: [
        {
          id: 'wan',
          model: 'wan3.0-video',
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
          supportsOmniReference: true,
        },
      ],
    }
    expect(executeAttempt(workflow, overflow, capabilities).outcome).toBe('connected')
  })
  it.each(['edit', 'extend'] as const)(
    'admits a single primary video only when %s adapter operation is ready',
    (mode) => {
      const { workflow: seed, overflow } = fullReferenceWorkflow('Video')
      const workflow = {
        ...seed,
        edges: [],
        nodes: seed.nodes.map((n) =>
          n.type === 'video_generation'
            ? { ...n, data: { ...n.data, model: 'wan3.0-video', modelConfigId: 'wan', generationMode: mode } }
            : n,
        ),
      }
      const model = {
        id: 'wan',
        model: 'wan3.0-video',
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        supportsOmniReference: true,
        operations: { [mode]: 'ready' },
      }
      expect(executeAttempt(workflow, overflow, { imageModels: [], videoModels: [model] }).outcome).toBe('connected')
      expect(
        executeAttempt(workflow, overflow, {
          imageModels: [],
          videoModels: [{ ...model, operations: { [mode]: 'unintegrated' } }],
        }).outcome,
      ).toBe('rejected')
    },
  )
})

it('rejects text and audio references absent from exact runtime capabilities', () => {
  const seed = createPrimaryWorkflow('capability-consumption')
  const source = {
    id: 'image-source',
    type: 'image_asset' as const,
    position: { x: 0, y: 0 },
    data: {
      namespace: 'hoodmagic' as const,
      name: 'image',
      assetId: 'image',
      assetUrl: 'asset://image',
      status: 'Active' as const,
    },
  }
  const text = {
    id: 'text',
    type: 'text_generation' as const,
    position: { x: 0, y: 0 },
    data: {
      label: 'text',
      modelConfigId: 'text-model',
      providerId: '',
      model: 'text',
      prompt: '',
      temperature: 0.7,
      maxTokens: 2048,
    },
  }
  const audio = {
    id: 'audio',
    type: 'audio_generation' as const,
    position: { x: 0, y: 0 },
    data: { label: 'audio', modelConfigId: 'audio-model', providerId: '', model: 'audio', prompt: '' },
  }
  const workflow = { ...seed, nodes: [source, text, audio], edges: [] }
  const capabilities = {
    imageModels: [],
    videoModels: [],
    textModels: [{ id: 'text-model', model: 'text', providerId: '', supportsImageInput: false }],
    audioModels: [{ id: 'audio-model', referencePolicy: { acceptedMedia: [], maxByMedia: {} } }],
  }
  for (const target of ['text', 'audio'])
    expect(
      executeAttempt(
        workflow,
        { source: source.id, sourceHandle: 'image', target, targetHandle: 'referenceImages' },
        capabilities,
      ).outcome,
    ).toBe('rejected')
})
