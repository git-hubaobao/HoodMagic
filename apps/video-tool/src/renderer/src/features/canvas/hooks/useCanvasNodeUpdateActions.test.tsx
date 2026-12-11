import type {
  CanvasOperation,
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import {
  createPrimaryWorkflow,
  getVideoModelInputRules,
  reduceCanvasOperations,
  validateWorkflowDocument,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { useCanvasNodeUpdateActions } from './useCanvasNodeUpdateActions'
import { useCanvasRunCommand } from './useCanvasRunCommand'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

describe('useCanvasNodeUpdateActions', () => {
  it('preserves video node A/B intent through catalog refresh, prompt edits and 4K selection', () => {
    const seed = createPrimaryWorkflow('video-isolation')
    const initial = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')
    if (!initial) throw new Error('Video fixture is required.')
    const nodeA = {
      ...initial,
      id: 'video-a',
      data: {
        ...initial.data,
        modelConfigId: 'sd2',
        resolution: '4k' as const,
        ratio: '21:9' as const,
        duration: 14,
        generationMode: 'first_last_frame' as const,
      },
    }
    const nodeB = { ...initial, id: 'video-b', data: { ...initial.data, modelConfigId: 'sd2', duration: 11 } }
    const historyRef = { current: createHistory({ ...seed, nodes: [nodeA, nodeB], edges: [] }) }
    const options = {
      historyRef,
      commitDocument: (next: WorkflowDocument) => {
        historyRef.current = createHistory(next)
        return true
      },
      persistenceRef: { current: { status: 'idle' as const, acknowledgedRevision: 0 } },
      imageModelOptions: [],
      videoModelOptions: [
        {
          id: 'sd2',
          label: 'SD2',
          model: 'SD2',
          supportedResolutions: ['720p' as const],
          supportedRatios: ['adaptive' as const],
          durationMin: 5,
          durationMax: 5,
          allowSmartDuration: false,
          supportsAudio: false,
          supportsWebSearch: false,
          supportsOmniReference: true,
          supportsFirstFrame: false,
          supportsFirstLastFrame: false,
        },
      ],
    }
    mountHook(() => useCanvasNodeUpdateActions(options)).updateVideo('video-a', { prompt: 'New prompt' })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
      resolution: '4k',
      ratio: '21:9',
      duration: 14,
      generationMode: 'first_last_frame',
    })
    expect(historyRef.current.present.nodes[1]).toEqual(nodeB)
    const previousModel = options.videoModelOptions[0]
    if (!previousModel) throw new Error('Video model fixture is required.')
    const refreshed = mountHook(() =>
      useCanvasNodeUpdateActions({
        ...options,
        videoModelOptions: [
          {
            ...previousModel,
            supportedResolutions: ['720p', '4k'],
            durationMin: 4,
            durationMax: 15,
            allowSmartDuration: true,
          },
        ],
      }),
    )
    refreshed.updateVideo('video-a', { duration: -1 })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ resolution: '4k', ratio: '21:9', duration: -1 })
    expect(historyRef.current.present.nodes[1]).toEqual(nodeB)
  })

  it('commits every generation configuration through an exact replace_nodes operation', () => {
    const seed = createPrimaryWorkflow('node-configuration-operations')
    const seedVideo = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')
    if (!seedVideo) throw new Error('Video fixture is required.')
    const text: WorkflowTextGenerationNode = {
      id: 'text-configuration',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text',
        prompt: 'Draft',
        providerId: 'text-provider',
        model: 'text-model',
        temperature: 0.7,
        maxTokens: 256,
      },
    }
    const image: WorkflowImageGenerationNode = {
      id: 'image-configuration',
      type: 'image_generation',
      position: { x: 0, y: 100 },
      data: {
        label: 'Image',
        prompt: 'Portrait',
        providerProfileId: 'image-provider',
        modelConfigId: 'image-model',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'webp',
        count: 1,
      },
    }
    const video: WorkflowVideoGenerationNode = {
      ...seedVideo,
      data: {
        ...seedVideo.data,
        modelConfigId: 'video-model',
        model: 'video-upstream',
        provider: 'hoodmagic',
      },
    }
    const audio: WorkflowAudioGenerationNode = {
      id: 'audio-configuration',
      type: 'audio_generation',
      position: { x: 0, y: 200 },
      data: {
        label: 'Audio',
        prompt: 'Read',
        providerId: 'audio-provider',
        model: 'tts',
        voice: 'nova',
        responseFormat: 'wav',
        speed: 1,
      },
    }
    const workflow = {
      ...seed,
      nodes: [...seed.nodes.filter((node) => node.id !== seedVideo.id), text, image, video, audio],
    }
    const commitDocument = vi.fn()
    const actions = mountHook(() =>
      useCanvasNodeUpdateActions({
        commitDocument,
        historyRef: { current: createHistory(workflow) },
        imageModelOptions: [
          {
            id: 'image-model',
            label: 'Image model',
            providerProfileId: 'image-provider',
            supportedSizes: ['1024x1024'],
            supportedQualities: ['high'],
            supportedFormats: ['png'],
            maxOutputCount: 1,
          },
        ],
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: workflow.revision } },
        videoModelOptions: [
          {
            id: 'video-model',
            label: 'Video model',
            model: 'video-upstream',
            provider: 'hoodmagic',
            supportedResolutions: [video.data.resolution],
            supportedRatios: [video.data.ratio],
            durationMin: 2,
            durationMax: 12,
            allowSmartDuration: false,
            supportsAudio: true,
            supportsWebSearch: true,
            supportsLastFrame: false,
            supportsOmniReference: false,
            supportsFirstFrame: false,
            supportsFirstLastFrame: false,
          },
        ],
      }),
    )

    actions.updateText(text.id, { temperature: 1.2, maxTokens: 512 })
    actions.updateImage(image.id, { outputFormat: 'webp' })
    actions.updateVideo(video.id, { enableWebSearch: true, watermark: true, returnLastFrame: true })
    actions.updateAudio(audio.id, { speed: null })

    expect(commitDocument).toHaveBeenCalledTimes(4)
    for (const call of commitDocument.mock.calls) {
      const [next, operations] = call as [WorkflowDocument, readonly CanvasOperation[]]
      expect(operations).toHaveLength(1)
      expect(operations[0]?.type).toBe('replace_nodes')
      expect(reduceCanvasOperations(workflow, operations).workflow.nodes).toEqual(next.nodes)
    }
    const [textNext, imageNext, videoNext, audioNext] = commitDocument.mock.calls.map(
      ([next]) => next as WorkflowDocument,
    )
    if (!textNext || !imageNext || !videoNext || !audioNext) {
      throw new Error('Every generation update must commit a workflow.')
    }
    expect(textNext.nodes.find((node) => node.id === text.id)?.data).toMatchObject({
      temperature: 1.2,
      maxTokens: 512,
    })
    expect(imageNext.nodes.find((node) => node.id === image.id)?.data).toMatchObject({ outputFormat: 'png' })
    expect(videoNext.nodes.find((node) => node.id === video.id)?.data).toMatchObject({
      modelConfigId: 'video-model',
      enableWebSearch: true,
      watermark: true,
      returnLastFrame: false,
    })
    expect(videoNext.nodes.find((node) => node.id === video.id)?.data).not.toHaveProperty('provider')
    expect(videoNext.nodes.find((node) => node.id === video.id)?.data).not.toHaveProperty('model')
    expect(validateWorkflowDocument(videoNext)).toEqual({ ok: true })
    expect(audioNext.nodes.find((node) => node.id === audio.id)?.data).not.toHaveProperty('speed')
  })
})

it('preserves the latest image intent across quick updates, model changes and capability remounts', () => {
  const node: WorkflowImageGenerationNode = {
    id: 'image-intent',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Image',
      prompt: 'Portrait',
      providerProfileId: 'provider',
      modelConfigId: 'model',
      size: '1920x1920',
      aspectRatio: '1:1',
      resolutionTier: '2k',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const historyRef = { current: createHistory({ ...createPrimaryWorkflow('intent'), nodes: [node], edges: [] }) }
  const commitDocument = vi.fn((next: WorkflowDocument, operations: readonly CanvasOperation[]) => {
    expect(reduceCanvasOperations(historyRef.current.present, operations).workflow.nodes).toEqual(next.nodes)
    historyRef.current = createHistory(next)
    return true
  })
  const options = {
    commitDocument,
    historyRef,
    persistenceRef: { current: { status: 'idle' as const, acknowledgedRevision: 0 } },
    videoModelOptions: [],
    imageModelOptions: [
      {
        id: 'model',
        label: 'Image',
        providerProfileId: 'provider',
        supportedSizes: ['1920x1920', '1344x2016', '2048x1152'],
        supportedQualities: ['auto', 'high'] as const,
        supportedFormats: ['png'] as const,
        maxOutputCount: 4,
      },
      {
        id: 'square-only',
        label: 'Square',
        providerProfileId: 'provider',
        supportedSizes: ['1920x1920'],
        defaultSize2k: '1920x1920',
        supportedQualities: ['auto', 'high'] as const,
        supportedFormats: ['png'] as const,
        maxOutputCount: 1,
      },
    ],
  }
  const actions = mountHook(() => useCanvasNodeUpdateActions(options))
  actions.updateImage(node.id, { aspectRatio: '2:3', resolutionTier: '2k', size: '1344x2016' })
  actions.updateImage(node.id, { aspectRatio: '16:9', resolutionTier: '2k', size: '2048x1152' })
  actions.updateImage(node.id, { aspectRatio: '2:3', resolutionTier: '2k', size: '1344x2016' })
  actions.updateImage(node.id, { quality: 'high' })
  expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
    aspectRatio: '2:3',
    resolutionTier: '2k',
    size: '1344x2016',
    quality: 'high',
  })
  actions.updateImage(node.id, { modelConfigId: 'square-only' })
  expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
    modelConfigId: 'square-only',
    aspectRatio: '2:3',
    size: '1344x2016',
  })
  mountHook(() => useCanvasNodeUpdateActions({ ...options, imageModelOptions: [...options.imageModelOptions] }))
  expect(commitDocument).toHaveBeenCalledTimes(5)
})

it('keeps legacy size-only nodes exact when explicitly switching models', () => {
  const node: WorkflowImageGenerationNode = {
    id: 'legacy-image',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Image',
      prompt: '',
      providerProfileId: 'provider',
      modelConfigId: 'old',
      size: '1370x1148',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const commitDocument = vi.fn(() => true)
  const actions = mountHook(() =>
    useCanvasNodeUpdateActions({
      commitDocument,
      historyRef: { current: createHistory({ ...createPrimaryWorkflow('legacy'), nodes: [node], edges: [] }) },
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      videoModelOptions: [],
      imageModelOptions: [
        {
          id: 'next',
          label: 'Next',
          providerProfileId: 'provider',
          supportedSizes: ['1920x1920'],
          defaultSize2k: '1920x1920',
          supportedQualities: ['auto'],
          maxOutputCount: 1,
        },
      ],
    }),
  )
  actions.updateImage(node.id, { modelConfigId: 'next' })
  const saved = (commitDocument.mock.calls[0] as unknown as [WorkflowDocument])[0].nodes[0]?.data
  expect(saved).toMatchObject({ size: '1370x1148', modelConfigId: 'next' })
  expect(saved).not.toHaveProperty('aspectRatio')
  expect(saved).not.toHaveProperty('resolutionTier')
})

it('flushes the last synchronous parameter transaction before preflight and immediate generation', async () => {
  const image: WorkflowImageGenerationNode = {
    id: 'immediate-image',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Image',
      prompt: 'Portrait',
      providerProfileId: 'provider',
      modelConfigId: 'model',
      size: '1920x1920',
      aspectRatio: '1:1',
      resolutionTier: '2k',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
    },
  }
  const historyRef = { current: createHistory({ ...createPrimaryWorkflow('immediate'), nodes: [image], edges: [] }) }
  const commitDocument = (next: WorkflowDocument) => {
    historyRef.current = createHistory(next)
    return true
  }
  let finishSave: (() => void) | undefined
  const saved = new Promise<void>((resolve) => {
    finishSave = resolve
  })
  const flush = vi.fn(async (document: WorkflowDocument) => {
    await saved
    return { ...document, revision: 17 }
  })
  const api = {
    preflightCanvasNodeGeneration: vi.fn(async () => ({ ok: true })),
    startCanvasNodeGeneration: vi.fn(async () => ({ id: 'new-run' })),
  }
  const { updateImage } = mountHook(() =>
    useCanvasNodeUpdateActions({
      commitDocument,
      historyRef,
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      videoModelOptions: [],
      imageModelOptions: [],
    }),
  )
  const run = mountHook(() =>
    useCanvasRunCommand({
      api: api as never,
      autosave: { flush, reportConflict: vi.fn() },
      clearSaveTimer: vi.fn(),
      commitDocument,
      currentWorkflowWithAssetStatuses: () => historyRef.current.present,
      disabledReasonFor: () => undefined,
      historyRef,
      languageRef: { current: 'en' },
      loadRuns: vi.fn(async () => undefined),
      onError: vi.fn(),
      onToast: vi.fn(),
      runStartedLabel: 'Started',
      submissionInFlightLabel: 'Submitting',
      setImageGenerationViews: vi.fn(),
      setVideoGenerationViews: vi.fn(),
      setRunningNodeIds: vi.fn(),
      setTextGenerationViews: vi.fn(),
      videoGenerationViews: new Map(),
    }),
  )
  updateImage(image.id, { aspectRatio: '16:9', resolutionTier: '2k', size: '2048x1152' })
  updateImage(image.id, { aspectRatio: '2:3', resolutionTier: '2k', size: '1344x2016' })
  const result = run(image.id)
  expect(flush.mock.calls[0]?.[0].nodes[0]?.data).toMatchObject({
    aspectRatio: '2:3',
    resolutionTier: '2k',
    size: '1344x2016',
  })
  expect(api.preflightCanvasNodeGeneration).not.toHaveBeenCalled()
  expect(api.startCanvasNodeGeneration).not.toHaveBeenCalled()
  finishSave?.()
  expect(await result).toBe(true)
  expect(api.preflightCanvasNodeGeneration).toHaveBeenCalledWith({
    workflowId: historyRef.current.present.id,
    nodeId: image.id,
    expectedWorkflowRevision: 17,
  })
  expect(api.startCanvasNodeGeneration).toHaveBeenCalledWith(
    expect.objectContaining({ nodeId: image.id, expectedWorkflowRevision: 17 }),
  )
})

describe('video operation draft transactions', () => {
  it('keeps source-owned prompt snapshots through A → B → A without deleting free text', () => {
    const seed = createPrimaryWorkflow('source-owned-prompts')
    const base = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')!
    const annotationPrompt = {
      schemaVersion: 1 as const,
      bindings: [
        {
          bindingId: 'annotation-entry',
          entryId: 'entry',
          frameId: 'frame-a',
          sourceRevision: 'a'.repeat(64),
          timestamp: 2,
        },
      ],
    }
    const annotationDocument = { id: 'a'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) }
    const node = {
      ...base,
      data: {
        ...base.data,
        generationMode: 'edit' as const,
        primarySource: { kind: 'asset' as const, assetId: 'A' },
        prompt: 'Before {{hoodmagic:material-ref:annotation-entry}} after',
        annotationPrompt,
        annotationDocument,
        editRange: { startSeconds: 1, endSeconds: 3 },
      },
    }
    const historyRef = { current: createHistory({ ...seed, nodes: [node], edges: [] }) }
    const actions = mountHook(() =>
      useCanvasNodeUpdateActions({
        historyRef,
        persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
        imageModelOptions: [],
        videoModelOptions: [],
        commitDocument: (next, operations) => {
          expect(validateWorkflowDocument(next)).toEqual({ ok: true })
          expect(reduceCanvasOperations(historyRef.current.present, operations).workflow.nodes).toEqual(next.nodes)
          historyRef.current = createHistory(next)
          return true
        },
      }),
    )
    actions.updateVideo(node.id, { primarySource: { kind: 'asset', assetId: 'B' } })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ prompt: 'Before  after' })
    expect(historyRef.current.present.nodes[0]?.data).not.toHaveProperty('annotationPrompt')
    actions.updateVideo(node.id, { prompt: 'Only source B text', watermark: true })
    actions.updateVideo(node.id, { primarySource: { kind: 'asset', assetId: 'A' } })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
      prompt: node.data.prompt,
      annotationPrompt,
      annotationDocument,
      watermark: true,
      editRange: { startSeconds: 1, endSeconds: 3 },
    })
    actions.updateVideo(node.id, { primarySource: { kind: 'asset', assetId: 'B' } })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ prompt: 'Only source B text', watermark: true })
  })

  it('round trips separate edit/extend/normal drafts through authoritative node sanitization', () => {
    const seed = createPrimaryWorkflow('operation-draft-isolation')
    const initial = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')!
    const node = {
      ...initial,
      data: {
        ...initial.data,
        generationMode: 'text_only' as const,
        outputFormat: 'mp4' as const,
        prompt: 'normal prompt',
      },
    }
    const historyRef = { current: createHistory({ ...seed, nodes: [node], edges: [] }) }
    const options = {
      historyRef,
      persistenceRef: { current: { status: 'idle' as const, acknowledgedRevision: 0 } },
      imageModelOptions: [],
      videoModelOptions: [],
      commitDocument: (next: WorkflowDocument, operations: readonly CanvasOperation[]) => {
        const reduced = reduceCanvasOperations(historyRef.current.present, operations).workflow
        expect(reduced.nodes).toEqual(next.nodes)
        historyRef.current = createHistory(next)
        return true
      },
    }
    const actions = mountHook(() => useCanvasNodeUpdateActions(options))
    actions.updateVideo(node.id, { generationMode: 'edit' })
    actions.updateVideo(node.id, {
      outputFormat: 'mov',
      prompt: 'edit prompt',
      primarySource: { kind: 'asset', assetId: 'source-a' },
      editRange: { startSeconds: 1, endSeconds: 2 },
    })
    actions.updateVideo(node.id, { generationMode: 'extend' })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ outputFormat: 'mp4' })
    actions.updateVideo(node.id, { prompt: 'extend prompt', duration: 8 })
    actions.updateVideo(node.id, { generationMode: 'edit' })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({
      outputFormat: 'mov',
      prompt: 'edit prompt',
      primarySource: { kind: 'asset', assetId: 'source-a' },
    })
    actions.updateVideo(node.id, { primarySource: { kind: 'asset', assetId: 'source-b' } })
    expect(historyRef.current.present.nodes[0]?.data).not.toHaveProperty('editRange')
    actions.updateVideo(node.id, { generationMode: 'text_only' })
    expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ outputFormat: 'mp4', prompt: 'normal prompt' })
  })
})

it('isolates a pinned edit source edge from extend source B and restores exact edit A through command batches', () => {
  const seed = createPrimaryWorkflow('operation-source-edge-isolation')
  const base = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')!
  const source = { ...base, id: 'source-A', data: { ...base.data } }
  const target = {
    ...base,
    id: 'target',
    data: {
      ...base.data,
      generationMode: 'edit' as const,
      primarySource: { kind: 'generation_artifact' as const, artifactId: 'artifact-A', runId: 'run-A' },
    },
  }
  const auxiliary = {
    id: 'auxiliary',
    type: 'image_asset' as const,
    position: { x: 0, y: 0 },
    data: {
      name: 'Auxiliary',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
      assetId: 'image-1',
      assetUrl: 'asset://image-1',
    },
  }
  const mainEdge = {
    id: 'source-edge',
    sourceNodeId: source.id,
    sourceHandle: 'video' as const,
    targetNodeId: target.id,
    targetHandle: 'referenceVideos' as const,
    order: 0,
    binding: { mode: 'pinned' as const, sourceNodeId: source.id, runId: 'run-A', artifactId: 'artifact-A' },
  }
  const auxEdge = {
    id: 'aux-edge',
    sourceNodeId: auxiliary.id,
    sourceHandle: 'image' as const,
    targetNodeId: target.id,
    targetHandle: 'referenceImages' as const,
    order: 0,
  }
  const historyRef = {
    current: createHistory({ ...seed, nodes: [source, target, auxiliary], edges: [mainEdge, auxEdge] }),
  }
  const actions = mountHook(() =>
    useCanvasNodeUpdateActions({
      historyRef,
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      imageModelOptions: [],
      videoModelOptions: [],
      commitDocument: (next, operations) => {
        const reduced = reduceCanvasOperations(historyRef.current.present, operations).workflow
        expect(reduced.nodes).toEqual(next.nodes)
        expect(reduced.edges).toEqual(next.edges)
        historyRef.current = createHistory(next)
        return true
      },
    }),
  )
  actions.updateVideo(target.id, { generationMode: 'extend' })
  expect(historyRef.current.present.edges).toEqual([auxEdge])
  actions.updateVideo(target.id, {
    primarySource: { kind: 'asset', assetId: 'source-B' },
    sourceAsset: {
      name: 'B',
      status: 'Active',
      namespace: 'hoodmagic',
      assetId: 'source-B',
      assetUrl: 'asset://source-B',
    },
  })
  expect(historyRef.current.present.edges).toEqual([auxEdge])
  actions.updateVideo(target.id, { generationMode: 'edit' })
  const restored = historyRef.current.present.nodes.find((node) => node.id === target.id)!
  expect(restored.data).toMatchObject({
    primarySource: { kind: 'generation_artifact', runId: 'run-A', artifactId: 'artifact-A' },
  })
  expect(restored.data).not.toHaveProperty('sourceAsset')
  expect(historyRef.current.present.edges.filter((edge) => edge.targetHandle === 'referenceVideos')).toEqual([
    expect.objectContaining({
      sourceNodeId: 'source-A',
      binding: { mode: 'pinned', sourceNodeId: 'source-A', runId: 'run-A', artifactId: 'artifact-A' },
    }),
  ])
  expect(historyRef.current.present.edges).toContainEqual(auxEdge)
  expect(historyRef.current.present.nodes.find((node) => node.id === 'source-A')).toEqual(source)
  actions.updateVideo(target.id, { editRange: { startSeconds: 1, endSeconds: 2 } })
  actions.updateVideo(target.id, { primarySource: undefined } as unknown as Partial<
    WorkflowVideoGenerationNode['data']
  >)
  const cleared = historyRef.current.present.nodes.find((node) => node.id === target.id)?.data
  expect(cleared).not.toHaveProperty('primarySource')
  expect(cleared).not.toHaveProperty('sourceAsset')
  expect(cleared).not.toHaveProperty('editRange')
  expect(historyRef.current.present.edges).toEqual([auxEdge])
  actions.updateVideo(target.id, { generationMode: 'extend' })
  expect(historyRef.current.present.edges).toEqual([auxEdge])
  expect(historyRef.current.present.nodes.find((node) => node.id === target.id)?.data).toMatchObject({
    primarySource: { kind: 'asset', assetId: 'source-B' },
    sourceAsset: { assetId: 'source-B' },
  })
})

it('normalizes exact frame/text ratio contracts and retains other model choices', () => {
  const seed = createPrimaryWorkflow('mode-ratio')
  const video = seed.nodes.find((node): node is WorkflowVideoGenerationNode => node.type === 'video_generation')!
  const historyRef = {
    current: createHistory({
      ...seed,
      nodes: [
        { ...video, data: { ...video.data, modelConfigId: 'model', ratio: '16:9', generationMode: 'reference' } },
      ],
      edges: [],
    }),
  }
  const options = {
    historyRef,
    persistenceRef: { current: { status: 'idle' as const, acknowledgedRevision: 0 } },
    commitDocument: (next: WorkflowDocument) => {
      historyRef.current = createHistory(next)
      return true
    },
    imageModelOptions: [],
    videoModelOptions: [
      {
        id: 'model',
        label: 'model',
        model: 'model',
        supportedResolutions: ['720p' as const],
        supportedRatios: ['adaptive' as const, '16:9' as const, '9:16' as const],
        durationMin: 4,
        durationMax: 15,
        allowSmartDuration: true,
        supportsAudio: true,
        supportsWebSearch: false,
        supportsOmniReference: true,
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        inputRules: getVideoModelInputRules('MiniMax-H3'),
      },
    ],
  }
  const actions = mountHook(() => useCanvasNodeUpdateActions(options))
  actions.updateVideo(video.id, { generationMode: 'first_last_frame' })
  expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ ratio: 'adaptive' })
  actions.updateVideo(video.id, { generationMode: 'text_only' })
  expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ ratio: '16:9' })
  const other = mountHook(() =>
    useCanvasNodeUpdateActions({
      ...options,
      videoModelOptions: [
        {
          ...options.videoModelOptions[0]!,
          inputRules: {
            ...getVideoModelInputRules('doubao-seedance-2-5-260628'),
            frameRatioAdaptive: false,
            textRatioAdaptive: true,
          },
        },
      ],
    }),
  )
  other.updateVideo(video.id, { generationMode: 'first_frame', ratio: '9:16' })
  expect(historyRef.current.present.nodes[0]?.data).toMatchObject({ ratio: '9:16' })
})

describe('Canvas node names', () => {
  it('renames every node type without changing identity/content and keeps undo/redo batches', () => {
    const types = [
      'prompt',
      'text_generation',
      'image_generation',
      'video_generation',
      'audio_generation',
      'image_asset',
      'video_asset',
      'audio_asset',
      'image_result',
      'video_result',
      'audio_result',
      'imported_result',
    ] as const
    for (const type of types) {
      const labelled = type === 'prompt' || type.endsWith('_generation')
      const seed = createPrimaryWorkflow(`rename-${type}`)
      // This mutation test deliberately carries arbitrary stored payload to detect data loss.
      const node = {
        id: 'rename-A',
        type,
        position: { x: 20, y: 30 },
        data: {
          ...(labelled ? { label: 'Original' } : { name: 'Original' }),
          preserved: { body: 'Do not edit', modelId: 'exact-model', artifactId: 'artifact-A' },
        },
      } as unknown as WorkflowDocument['nodes'][number]
      const initial = { ...seed, nodes: [node], edges: [] }
      const historyRef = { current: createHistory(initial) }
      const commitDocument = vi.fn((next: WorkflowDocument, operations?: readonly CanvasOperation[]) => {
        historyRef.current = commitHistory(historyRef.current, next, operations)
        return true
      })
      const hook = mountHook(() =>
        useCanvasNodeUpdateActions({
          historyRef,
          commitDocument,
          persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
          imageModelOptions: [],
          videoModelOptions: [],
        }),
      )
      expect(hook.renameNode(node.id, '  Image 1  ')).toBe(true)
      const expected = {
        ...node,
        data: {
          ...node.data,
          ...(labelled ? { label: 'Image 1' } : { name: 'Image 1' }),
          ...(type.endsWith('_generation') ? { labelMode: 'custom' } : {}),
        },
      }
      expect(historyRef.current.present.nodes).toEqual([expected])
      expect(historyRef.current.present.edges).toEqual(initial.edges)
      expect(commitDocument).toHaveBeenCalledOnce()
      expect(commitDocument.mock.calls[0]?.[1]?.[0]?.type).toBe('replace_nodes')
      historyRef.current = undoHistory(historyRef.current)
      expect(historyRef.current.present.nodes).toEqual(initial.nodes)
      historyRef.current = redoHistory(historyRef.current)
      expect(historyRef.current.present.nodes).toEqual([expected])
      expect(hook.renameNode(node.id, '   ')).toBe(false)
      expect(hook.renameNode(node.id, 'a'.repeat(501))).toBe(false)
      expect(hook.renameNode('missing', 'Name')).toBe(false)
      expect(commitDocument).toHaveBeenCalledOnce()
    }
  })

  it('reports a rejected commit and protects a persistence conflict', () => {
    const historyRef = { current: createHistory(createPrimaryWorkflow('rename-rejection')) }
    const commitDocument = vi.fn(() => false)
    const persistenceRef = { current: { status: 'idle' as 'idle' | 'conflict', acknowledgedRevision: 0 } }
    const hook = mountHook(() =>
      useCanvasNodeUpdateActions({
        historyRef,
        commitDocument,
        persistenceRef,
        imageModelOptions: [],
        videoModelOptions: [],
      }),
    )
    const id = historyRef.current.present.nodes[0]!.id
    expect(hook.renameNode(id, 'Renamed')).toBe(false)
    expect(commitDocument).toHaveBeenCalledOnce()
    persistenceRef.current.status = 'conflict'
    expect(hook.renameNode(id, 'Again')).toBe(false)
    expect(commitDocument).toHaveBeenCalledOnce()
  })
})
