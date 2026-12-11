import { createPrimaryWorkflow, getVideoModelInputRules, sanitizeWorkflowDocument, type WorkflowDocument, type WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { pickCanvasNode } from './canvasNodePicking'

const asset = (id: string) => ({
  id,
  type: 'image_asset' as const,
  position: { x: 0, y: 0 },
  data: {
    namespace: 'hoodmagic' as const,
    name: id,
    assetId: id,
    status: 'Active' as const,
    assetUrl: `asset://${id}`,
  },
})
const graph = () => ({
  ...createPrimaryWorkflow('pick'),
  nodes: [...createPrimaryWorkflow('pick').nodes, asset('a'), asset('b')],
  edges: [],
})
describe('direct canvas node picking', () => {
  it('uses the ordinary text->prompt semantic edge for text and Markdown bodies while retaining existing media', () => {
    const writer: WorkflowTextGenerationNode = {
      id: 'writer', type: 'text_generation', position: { x: 0, y: 0 },
      data: { label: 'Writer', prompt: 'Summarize', documentText: 'Own body', model: 'Text only', providerId: '', modelConfigId: 'blind', temperature: 0.7, maxTokens: 100 },
    }
    const markdown: WorkflowTextGenerationNode = { ...writer, id: 'markdown', data: { ...writer.data, documentText: '# Imported Markdown\n\nExact body' } }
    const prompt = { id: 'prompt-source', type: 'prompt' as const, position: { x: 10, y: 20 }, data: { label: 'Prompt', text: 'Source prompt' } }
    const before: WorkflowDocument = { ...createPrimaryWorkflow('text-pick'), nodes: [writer, markdown, prompt], edges: [] }
    const capabilities = { imageModels: [], videoModels: [], textModels: [{ id: 'blind', providerId: '', model: 'Text only', supportsImageInput: false }] }
    const first = pickCanvasNode(before, { targetNodeId: writer.id, sourceNodeId: markdown.id, targetHandle: 'referenceImages', mediaType: 'Image', purpose: 'reference' }, capabilities)
    const next = pickCanvasNode(before, { targetNodeId: writer.id, sourceNodeId: prompt.id, targetHandle: 'referenceImages', mediaType: 'Image', purpose: 'reference' }, capabilities)
    expect(next.workflow.nodes).toEqual(before.nodes)
    expect(first.workflow.edges.map(edge => [edge.sourceHandle, edge.targetHandle, edge.binding])).toEqual([
      ['text', 'prompt', { mode: 'follow_active', sourceNodeId: markdown.id }],
    ])
    expect(next.workflow.edges.map(edge => [edge.sourceHandle, edge.targetHandle, edge.binding])).toEqual([
      ['text', 'prompt', { mode: 'follow_active', sourceNodeId: prompt.id }],
    ])
    expect(next.operations[0]?.type).toBe('connect_edges')
    expect(pickCanvasNode(first.workflow, { targetNodeId: writer.id, sourceNodeId: markdown.id, targetHandle: 'referenceImages', mediaType: 'Image' }, capabilities).operations).toEqual([])
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(next.workflow)))).toBeDefined()
  })
  it('picks mixed text context by actual source kind and pins all originals without changing source nodes or body', () => {
    const writer: WorkflowTextGenerationNode = {
      id: 'writer', type: 'text_generation', position: { x: 400, y: 0 },
      data: { label: 'Writer', prompt: 'Describe', documentText: 'Keep body', providerId: '', modelConfigId: 'vision', model: 'Vision', temperature: 0.7, maxTokens: 100 },
    }
    const sources = [asset('image'), { ...asset('video'), type: 'video_asset' as const }, { ...asset('audio'), type: 'audio_asset' as const }]
    const before: WorkflowDocument = { ...createPrimaryWorkflow('text-pick'), nodes: [writer, ...sources], edges: [] }
    const capabilities = { imageModels: [], videoModels: [], textModels: [{ id: 'vision', model: 'Vision', providerId: '', supportsImageInput: true }] }
    let next = before
    for (const source of sources) next = pickCanvasNode(next, {
      targetNodeId: writer.id, sourceNodeId: source.id, targetHandle: 'referenceImages', mediaType: 'Image', purpose: 'reference',
    }, capabilities).workflow
    expect(next.nodes).toEqual(before.nodes)
    expect(next.edges.map(edge => [edge.sourceHandle, edge.targetHandle, edge.order, edge.binding])).toEqual([
      ['image', 'referenceImages', 0, { mode: 'asset', sourceNodeId: 'image', assetId: 'image' }],
      ['video', 'referenceVideos', 1, { mode: 'asset', sourceNodeId: 'video', assetId: 'video' }],
      ['audio', 'referenceAudios', 2, { mode: 'asset', sourceNodeId: 'audio', assetId: 'audio' }],
    ])
    expect(sanitizeWorkflowDocument(JSON.parse(JSON.stringify(next)))).toBeDefined()
    expect(() => pickCanvasNode(before, {
      targetNodeId: writer.id, sourceNodeId: 'video', targetHandle: 'referenceImages', mediaType: 'Image',
    }, { ...capabilities, textModels: [{ ...capabilities.textModels[0]!, supportsImageInput: false }] })).toThrow(/文本模型/u)
    expect(before.edges).toEqual([])
  })
  it('connects an existing node without inserting or moving nodes and fixes its asset identity', () => {
    const before = graph()
    const result = pickCanvasNode(before, {
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      sourceNodeId: 'a',
    })
    expect(result.workflow.nodes).toEqual(before.nodes)
    expect(result.workflow.edges).toHaveLength(1)
    expect(result.workflow.edges[0]?.binding).toMatchObject({ mode: 'asset', assetId: 'a' })
    expect(
      pickCanvasNode(result.workflow, {
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        mediaType: 'Image',
        sourceNodeId: 'a',
      }).operations,
    ).toEqual([])
  })
  it('rejects self reference and wrong media without changing the graph', () => {
    const before = graph()
    expect(() =>
      pickCanvasNode(before, {
        targetNodeId: 'video-1',
        targetHandle: 'referenceVideos',
        mediaType: 'Video',
        sourceNodeId: 'a',
      }),
    ).toThrow()
    expect(() =>
      pickCanvasNode(before, {
        targetNodeId: 'video-1',
        targetHandle: 'referenceVideos',
        mediaType: 'Video',
        sourceNodeId: 'video-1',
      }),
    ).toThrow()
    expect(before.edges).toEqual([])
  })
  it('replaces only one explicit frame slot and keeps the other slot', () => {
    const seed = graph()
    const before = {
      ...seed,
      nodes: seed.nodes.map((n) =>
        n.type === 'video_generation'
          ? {
              ...n,
              data: {
                ...n.data,
                generationMode: 'first_last_frame' as const,
                frameInputs: { version: 1 as const, slots: [] },
              },
            }
          : n,
      ),
    }
    const one = pickCanvasNode(before, {
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      sourceNodeId: 'a',
      purpose: 'first_frame',
    })
    const two = pickCanvasNode(one.workflow, {
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      sourceNodeId: 'b',
      purpose: 'last_frame',
    })
    const target = two.workflow.nodes.find((n) => n.id === 'video-1')
    expect(
      target?.type === 'video_generation' && target.data.frameInputs?.slots.map((s) => [s.role, s.sourceNodeId]),
    ).toEqual([
      ['first_frame', 'a'],
      ['last_frame', 'b'],
    ])
    expect(() =>
      pickCanvasNode(two.workflow, {
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        mediaType: 'Image',
        sourceNodeId: 'a',
        purpose: 'last_frame',
      }),
    ).toThrow()
  })
})

it('keeps a generated output version pinned after the source selects a newer output', () => {
  const before = graph()
  const source = { ...before.nodes.find((n) => n.type === 'video_generation')!, id: 'source-video' }
  const workflow = { ...before, nodes: [...before.nodes, source] }
  const selection = {
    policy: 'pinned' as const,
    availability: 'available' as const,
    hasNewerVersion: false,
    runId: 'run-A',
    artifactId: 'output-A',
  }
  const result = pickCanvasNode(
    workflow,
    { targetNodeId: 'video-1', sourceNodeId: source.id, targetHandle: 'referenceVideos', mediaType: 'Video' },
    undefined,
    selection,
  )
  selection.runId = 'run-B'
  selection.artifactId = 'output-B'
  expect(result.workflow.edges[0]?.binding).toEqual({
    mode: 'pinned',
    sourceNodeId: source.id,
    runId: 'run-A',
    artifactId: 'output-A',
  })
  expect(result.workflow.nodes).toEqual(workflow.nodes)
})
it('rejects directed cycles without publishing a partial reference', () => {
  const before = graph()
  const source = { ...before.nodes.find((n) => n.type === 'video_generation')!, id: 'source-video' }
  const workflow = { ...before, nodes: [...before.nodes, source] }
  const selection = {
    policy: 'pinned' as const,
    availability: 'available' as const,
    hasNewerVersion: false,
    runId: 'run-A',
    artifactId: 'output-A',
  }
  const first = pickCanvasNode(
    workflow,
    { targetNodeId: 'video-1', sourceNodeId: source.id, targetHandle: 'referenceVideos', mediaType: 'Video' },
    undefined,
    selection,
  )
  const saved = structuredClone(first.workflow)
  expect(() =>
    pickCanvasNode(
      first.workflow,
      { targetNodeId: source.id, sourceNodeId: 'video-1', targetHandle: 'referenceVideos', mediaType: 'Video' },
      undefined,
      selection,
    ),
  ).toThrow()
  expect(first.workflow).toEqual(saved)
})
it('adds omni references in click order and preserves each actual media type', () => {
  const before = graph()
  const video = { ...asset('video'), type: 'video_asset' as const }
  const audio = { ...asset('audio'), type: 'audio_asset' as const }
  const workflow = {
    ...before,
    nodes: [
      ...before.nodes.map((n) =>
        n.type === 'video_generation' ? { ...n, data: { ...n.data, generationMode: 'reference' as const } } : n,
      ),
      video,
      audio,
    ],
  }
  let next: WorkflowDocument = workflow
  for (const id of ['a', 'video', 'audio'])
    next = pickCanvasNode(next, {
      targetNodeId: 'video-1',
      sourceNodeId: id,
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      purpose: 'reference',
    }).workflow
  expect(next.nodes).toEqual(workflow.nodes)
  expect(next.edges.map((e) => [e.sourceNodeId, e.targetHandle])).toEqual([
    ['a', 'referenceImages'],
    ['video', 'referenceVideos'],
    ['audio', 'referenceAudios'],
  ])
})

it('adds edit auxiliary media without replacing the primary or losing it on rebind', () => {
  const before = graph()
  const workflow = {
    ...before,
    nodes: [
      ...before.nodes.map((n) =>
        n.type === 'video_generation'
          ? {
              ...n,
              data: { ...n.data, generationMode: 'edit' as const, modelConfigId: 'edit-model', model: 'fixture-video' },
            }
          : n,
      ),
      { ...asset('primary'), type: 'video_asset' as const },
      { ...asset('aux-video'), type: 'video_asset' as const },
      { ...asset('next-primary'), type: 'video_asset' as const },
      { ...asset('aux-audio'), type: 'audio_asset' as const },
    ],
  }
  const capabilities: Parameters<typeof pickCanvasNode>[2] = {
    imageModels: [],
    videoModels: [
      {
        id: 'edit-model',
        model: 'fixture-video',
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
        supportsOmniReference: true,
        operations: { edit: 'ready' },
        inputRules: { ...getVideoModelInputRules('doubao-seedance-2-5-260628'), imageMax: 9, videoMax: 3, audioMax: 3 },
      },
    ],
  }
  const primary = pickCanvasNode(workflow, {
    targetNodeId: 'video-1',
    sourceNodeId: 'primary',
    targetHandle: 'referenceVideos',
    mediaType: 'Video',
    purpose: 'primary_video',
  }).workflow
  let next = primary
  for (const sourceNodeId of ['a', 'aux-video', 'aux-audio']) {
    next = pickCanvasNode(
      next,
      {
        targetNodeId: 'video-1',
        sourceNodeId,
        targetHandle: 'referenceImages',
        mediaType: 'Image',
        purpose: 'reference',
      },
      capabilities,
    ).workflow
  }
  const target = next.nodes.find((n) => n.id === 'video-1')
  expect(target?.data).toMatchObject({ primarySource: { kind: 'asset', assetId: 'primary' } })
  const auxiliary = next.edges.filter((edge) => edge.sourceNodeId !== 'primary')
  expect(auxiliary.map((edge) => edge.targetHandle)).toEqual(['referenceImages', 'referenceVideos', 'referenceAudios'])
  const rebound = pickCanvasNode(next, {
    targetNodeId: 'video-1',
    sourceNodeId: 'next-primary',
    targetHandle: 'referenceVideos',
    mediaType: 'Video',
    purpose: 'primary_video',
  }).workflow
  expect(rebound.edges.filter((edge) => edge.sourceNodeId !== 'next-primary')).toEqual(auxiliary)
  expect(rebound.nodes).toHaveLength(workflow.nodes.length)
})

it('explicitly restores a missing image-editor source without a model or material conversion', () => {
  const current: WorkflowDocument = {
    ...graph(),
    nodes: [
      ...graph().nodes,
      {
        id: 'editor',
        type: 'image_generation',
        position: { x: 500, y: 10 },
        data: {
          label: 'Edit',
          functionMode: 'image_editor',
          providerProfileId: '',
          modelConfigId: '',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
          imageEditorSource: { sourceNodeId: 'deleted', assetId: 'missing' },
          editSizeOverride: '512x512',
          invocationInputs: [],
        },
      },
    ],
  }
  const { workflow } = pickCanvasNode(
    current,
    {
      targetNodeId: 'editor',
      sourceNodeId: 'a',
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      purpose: 'primary_image',
    },
    { imageModels: [], videoModels: [] },
  )
  const editor = workflow.nodes.find((n) => n.id === 'editor')!
  expect(editor).toMatchObject({
    type: 'image_generation',
    position: { x: 500, y: 10 },
    data: { functionMode: 'image_editor', imageEditorSource: { sourceNodeId: 'a', assetId: 'a' } },
  })
  expect(editor.data).not.toHaveProperty('invocationInputs')
  expect(editor.data).not.toHaveProperty('editSizeOverride')
  expect(workflow.edges[0]?.binding).toMatchObject({ mode: 'asset', assetId: 'a' })
})
