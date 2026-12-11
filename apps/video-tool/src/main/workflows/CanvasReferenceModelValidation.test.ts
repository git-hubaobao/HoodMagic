import { describe, expect, it, vi } from 'vitest'
import { officialExpandedAudioPresets } from '../media/registry/officialExpandedAudioContract'
import { createPrimaryWorkflow, createStoryboardRowEdge, type WorkflowDocument, type WorkflowEdge, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { validateCanvasReferenceModels } from './CanvasReferenceModelValidation'

describe('video-to-sound draft admission without a model', () => {
  const draft = () => {
    const workflow = {
      ...createPrimaryWorkflow('sound-draft'),
      nodes: [
        { id: 'sound', type: 'audio_generation', position: { x: 320, y: 0 }, data: { label: 'Sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } },
        { id: 'video', type: 'video_asset', position: { x: 0, y: 0 }, data: { label: 'Video', assetId: 'asset-video', assetUrl: 'local-video' } },
      ],
      edges: [{ id: 'fixed-video', sourceNodeId: 'video', sourceHandle: 'video', targetNodeId: 'sound', targetHandle: 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'video', assetId: 'asset-video' } }],
    } as WorkflowDocument
    const dependencies = {
      getCatalog: vi.fn(async () => ({ mediaModelConfigs: [], providerConnections: [] }) as never),
      resolveFacts: vi.fn(async () => ({ identity: 'asset-video-original', durationSeconds: 2 })),
      resolveAssetFacts: vi.fn(async () => ({ identity: 'asset-video-original', durationSeconds: 2 })),
    }
    return { workflow, dependencies }
  }

  it('admits an empty draft and one exact original while keeping the audio node unconfigured', async () => {
    const f = draft()
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.resolveFacts).toHaveBeenCalledWith(f.workflow, f.workflow.edges[0])
    expect(f.workflow.nodes[0]).toMatchObject({ type: 'audio_generation', data: { audioIntent: 'video_to_sound', model: '' } })
    f.workflow.edges = []
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).resolves.toBeUndefined()
  })

  it('admits the same fixed video with the exact registered Kling video-to-audio configuration', async () => {
    const f = draft(), preset = officialExpandedAudioPresets().find((item) => item.adapterId === 'kling.video-to-audio' && item.upstreamModel === 'kling-video-to-audio')!
    Object.assign(f.workflow.nodes[0]!.data, { modelConfigId: 'kling-video-sound', model: preset.upstreamModel })
    f.dependencies.getCatalog.mockResolvedValue({ providerConnections: [], mediaModelConfigs: [{
      id: 'kling-video-sound', enabled: true, buildStatus: { state: 'supported' }, mediaKind: 'audio',
      adapterId: preset.adapterId, contractVersion: preset.contractVersion, upstreamModel: preset.upstreamModel,
      capabilityValues: preset.capabilityValues,
    }] } as never)
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).resolves.toBeUndefined()
    f.workflow.edges.push({ ...f.workflow.edges[0]!, id: 'extra-video', order: 1 })
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('one video')
  })

  it('rejects a second video before a model is selected', async () => {
    const f = draft()
    f.workflow.edges.push({ ...f.workflow.edges[0]!, id: 'second-video', order: 1 })
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('one video')
  })

  it.each(['image', 'audio'])('rejects an incompatible %s edge in an unconfigured video draft', async (kind) => {
    const f = draft()
    f.workflow.edges[0] = { ...f.workflow.edges[0]!, sourceHandle: kind, targetHandle: kind === 'image' ? 'referenceImages' : 'referenceAudios' } as never
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('one video')
  })

  it('rejects a floating version and an unreadable original', async () => {
    const f = draft()
    f.workflow.edges[0] = { ...f.workflow.edges[0]!, binding: { mode: 'follow_active', sourceNodeId: 'video' } }
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('fixed original')
    f.workflow.edges[0] = { ...f.workflow.edges[0]!, binding: { mode: 'asset', sourceNodeId: 'video', assetId: 'asset-video' } }
    f.dependencies.resolveFacts.mockRejectedValueOnce(new Error('Original is missing'))
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('Original is missing')
    f.dependencies.resolveFacts.mockResolvedValue({ identity: 'video', durationSeconds: NaN })
    await expect(validateCanvasReferenceModels(f.workflow, ['sound'], f.dependencies)).rejects.toThrow('unavailable')
  })
})

const fixture = () => {
  const base = createPrimaryWorkflow('model-reference-admission')
  const node = {
    ...base.nodes.find((n) => n.type === 'video_generation')!,
    id: 'target',
    data: {
      ...base.nodes.find((n) => n.type === 'video_generation')!.data,
      modelConfigId: 'model',
      generationMode: 'reference',
      duration: 10,
    },
  }
  const workflow = {
    ...base,
    nodes: [node],
    edges: [
      {
        id: 'edge',
        sourceNodeId: 'source',
        sourceHandle: 'video',
        targetNodeId: 'target',
        targetHandle: 'referenceVideos',
        order: 0,
        binding: { mode: 'pinned', sourceNodeId: 'source', runId: 'run', artifactId: 'artifact' },
      },
    ],
  } as WorkflowDocument
  const model = {
    id: 'model',
    enabled: true,
    buildStatus: { state: 'supported' },
    mediaKind: 'video',
    upstreamModel: 'wan3.0-video',
    capabilityValues: {},
    adapterId: 'bailian.wan',
  }
  const dependencies = {
    getCatalog: vi.fn(async () => ({ mediaModelConfigs: [model] }) as never),
    resolveFacts: vi.fn(async (_workflow: WorkflowDocument, _edge: WorkflowEdge) => ({ identity: 'same-video', durationSeconds: 12 })),
    resolveAssetFacts: vi.fn(async () => ({ identity: 'same-video', durationSeconds: 12 })),
  }
  return { workflow, model, dependencies }
}
describe('Main exact model reference graph admission', () => {
  it('admits ordinary media beside a shot without treating the document edge as a timed original', async () => {
    const f = fixture()
    f.model.upstreamModel = 'doubao-seedance-2-5-260628'
    const source: WorkflowStoryboardSourceNode = { id: 'storyboard', type: 'storyboard_source', position: { x: 0, y: 0 }, data: { bookId: 'book', rowScope: { kind: 'all' } } }
    const videoEdge = f.workflow.edges[0]!
    f.workflow.nodes.push(source)
    f.workflow.edges.push(createStoryboardRowEdge(source, 'row', 'target', 'shot'))
    f.dependencies.resolveFacts.mockImplementation(async (_workflow, edge) => {
      if (edge.targetHandle === 'shotInput') throw Error('A document is not a timed media original')
      return { identity: 'verified-extra-video', durationSeconds: 12 }
    })
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.resolveFacts).toHaveBeenCalledExactlyOnceWith(f.workflow, videoEdge)
    f.workflow.edges = [{ ...videoEdge, sourceHandle: 'image', targetHandle: 'referenceImages' }, f.workflow.edges[1]!]
    f.dependencies.resolveFacts.mockClear()
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.resolveFacts).not.toHaveBeenCalled()
  })
  it('rejects unsupported mode and exact model before saving', async () => {
    const f = fixture()
    f.model.upstreamModel = 'unknown-model'
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow(
      'cannot consume',
    )
    f.model.upstreamModel = 'wan3.0-video'
    ;(f.workflow.nodes[0]!.data as any).generationMode = 'text_only'
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow(
      'cannot consume',
    )
  })
  it('rejects video count beyond the admitted model limit', async () => {
    const f = fixture()
    f.workflow.edges = Array.from({ length: 6 }, (_, i) => ({
      ...f.workflow.edges[0]!,
      id: 'edge-' + i,
      sourceNodeId: 'source-' + i,
      order: i,
    }))
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow('limit')
  })
  it('checks authoritative seconds and rejects missing duration', async () => {
    const f = fixture()
    f.dependencies.resolveFacts.mockResolvedValue({ identity: 'video', durationSeconds: 22 })
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow('budget')
    f.dependencies.resolveFacts.mockResolvedValue({ identity: 'video', durationSeconds: NaN })
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow('unavailable')
  })
  it('deduplicates a direct source and its exact reference by original identity', async () => {
    const f = fixture()
    Object.assign(f.workflow.nodes[0]!.data, { generationMode: 'extend', sourceAsset: { assetId: 'same' } })
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).resolves.toBeUndefined()
    expect(f.dependencies.resolveAssetFacts).toHaveBeenCalledWith('same')
  })
  it('matches legacy text identities through the registered profile and uses text runtime capabilities', async () => {
    const f = fixture()
    f.workflow.nodes = [
      {
        id: 'target',
        type: 'text_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Text',
          prompt: 'Describe',
          providerId: 'profile',
          model: 'text-upstream',
          temperature: 0.5,
          maxTokens: 100,
        },
      },
    ]
    f.workflow.edges = [{ ...f.workflow.edges[0]!, sourceHandle: 'image', targetHandle: 'referenceImages' }]
    const model = {
      ...f.model,
      mediaKind: 'text',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      providerConnectionId: 'connection',
      upstreamModel: 'text-upstream',
      capabilityValues: {
        textToText: true,
        tokenParameter: 'max_completion_tokens',
        supportsTemperature: true,
        supportsImageInput: true,
      },
    }
    f.dependencies.getCatalog.mockResolvedValue({
      mediaModelConfigs: [model],
      providerConnections: [{ id: 'connection', providerProfileId: 'profile', enabled: true }],
    } as never)
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).resolves.toBeUndefined()
    model.capabilityValues.supportsImageInput = false
    await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).resolves.toBeUndefined()
  })
})

it('counts retained image inputs and a newly added edge in one model budget', async () => {
  const f = fixture()
  f.workflow.nodes = [
    {
      id: 'target',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        modelConfigId: 'model',
        providerProfileId: 'profile',
        prompt: 'test',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        imageReferenceAssets: Array.from({ length: 16 }, (_, i) => ({
          assetId: 'retained-' + i,
          assetUrl: 'url',
          mediaType: 'Image',
        })),
      },
    },
  ] as never
  f.workflow.edges = [{ ...f.workflow.edges[0]!, sourceHandle: 'image', targetHandle: 'referenceImages' }]
  f.dependencies.getCatalog.mockResolvedValue({
    mediaModelConfigs: [
      {
        ...f.model,
        mediaKind: 'image',
        adapterId: 'openai.images',
        upstreamModel: 'gpt-image-2',
        capabilityValues: { referenceImage: true },
      },
    ],
  } as never)
  await expect(validateCanvasReferenceModels(f.workflow, ['target'], f.dependencies)).rejects.toThrow('count')
})
