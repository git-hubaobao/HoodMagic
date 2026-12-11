import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { captureCanvasAudioVideoPreview, composerInputsForNode, primaryVideoComposerInput, resolveCanvasAudioVideoPreview } from './canvasNodeComposerInputs'

it.each(['edit', 'extend'] as const)('keeps a node-picked %s primary preview without a library projection', (mode) => {
  const source = {
    id: 'picked-video', type: 'video_asset', position: { x: 0, y: 0 },
    data: { assetId: 'picked-asset', assetUrl: 'hoodmagic-media://artifact/picked-asset', name: 'Picked video', status: 'Active', namespace: 'hoodmagic' },
  } as WorkflowDocument['nodes'][number]
  const node = {
    id: 'operation', type: 'video_generation', position: { x: 300, y: 0 },
    data: { generationMode: mode, primarySource: { kind: 'asset', assetId: 'picked-asset' }, primarySourceNodeId: source.id, sourceAsset: source.data },
  } as Extract<WorkflowDocument['nodes'][number], { type: 'video_generation' }>
  const graph = {
    ...workflow, nodes: [source, node], edges: [{
      id: 'picked-edge', sourceNodeId: source.id, sourceHandle: 'video', targetNodeId: node.id,
      targetHandle: 'referenceVideos', order: 0,
      binding: { mode: 'asset', sourceNodeId: source.id, assetId: 'picked-asset' },
    }],
  } as WorkflowDocument
  const inputs = composerInputsForNode(graph, node.id, 'zh')
  expect(inputs).toHaveLength(1)
  expect(primaryVideoComposerInput(inputs, node)).toMatchObject({
    id: 'picked-edge', identity: 'asset:picked-asset', previewUrl: 'hoodmagic-media://artifact/picked-asset',
    role: '主视频',
  })
  expect(primaryVideoComposerInput(inputs, node)?.unavailable).toBeUndefined()
  expect(primaryVideoComposerInput(composerInputsForNode(graph, node.id, 'zh', { assets: [] }), node)?.previewUrl)
    .toBeUndefined()
})

it('resolves an imported pinned video by exact asset identity without a library fetch', () => {
  const node = { id: 'edit', type: 'video_generation', position: {x:0,y:0}, data: { functionMode: 'video_editor', primarySource: { kind: 'asset', assetId: 'imported-original' }, primarySourceNodeId: 'source' } } as Extract<WorkflowDocument['nodes'][number], {type:'video_generation'}>
  const source = { id: 'source', type: 'video_asset', position: {x:0,y:0}, data: {assetId:'imported-original',assetUrl:'hoodmagic-media://artifact/imported-original',name:'Imported video',status:'Active',namespace:'hoodmagic'} } as WorkflowDocument['nodes'][number]
  const graph = {...workflow,nodes:[source,node],edges:[]}
  expect(primaryVideoComposerInput(composerInputsForNode(graph,node.id,'zh'),node)?.previewUrl).toBe('hoodmagic-media://artifact/imported-original')
  const replaced = {...source,data:{...source.data,assetId:'replacement'}} as WorkflowDocument['nodes'][number]
  expect(primaryVideoComposerInput(composerInputsForNode({...graph,nodes:[replaced,node]},node.id,'zh'),node)?.previewUrl).toBeUndefined()
})

it('keeps the primary selector bound to identity after a pinned edge replaces its direct mirror', () => {
  const node = {id:'editor',type:'video_generation',position:{x:0,y:0},data:{generationMode:'edit',primarySource:{kind:'generation_artifact',artifactId:'artifact',runId:'run'}}} as Extract<WorkflowDocument['nodes'][number],{type:'video_generation'}>
  const graph = {...workflow,nodes:[{id:'owner',type:'video_generation',position:{x:0,y:0},data:{}},node],edges:[{id:'edge',sourceNodeId:'owner',sourceHandle:'video',targetNodeId:'editor',targetHandle:'referenceVideos',order:0,binding:{mode:'pinned',sourceNodeId:'owner',runId:'run',artifactId:'artifact'}}]} as WorkflowDocument
  const context = {videoGenerationViews:new Map([['owner',{runtimeV2Enabled:true,runs:[{id:'run',status:'succeeded'}],artifacts:[{id:'artifact',runId:'run',mediaKind:'video',availability:'available',metadata:{},locator:{kind:'controlled_local',url:'hoodmagic-media://artifact/artifact'}}]}]])} as unknown as Parameters<typeof composerInputsForNode>[3]
  const inputs = composerInputsForNode(graph,'editor','zh',context)
  expect(inputs).toHaveLength(1)
  expect(inputs[0]?.id).toBe('edge')
  expect(primaryVideoComposerInput(inputs,node)?.previewUrl).toBe('hoodmagic-media://artifact/artifact')
})

const workflow = {
  id: 'composer-label-workflow',
  name: 'Composer labels',
  nodes: [
    {
      id: 'image-7',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: { label: 'Image', labelMode: 'default' },
    },
    {
      id: 'image-custom',
      type: 'image_generation',
      position: { x: 160, y: 0 },
      data: { label: 'Poster exploration', labelMode: 'custom' },
    },
    {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 320, y: 0 },
      data: { label: 'Video', labelMode: 'default' },
    },
  ],
  edges: [
    {
      id: 'edge-image-default',
      sourceNodeId: 'image-7',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      order: 0,
    },
    {
      id: 'edge-image-custom',
      sourceNodeId: 'image-custom',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      order: 1,
    },
  ],
} as unknown as WorkflowDocument

describe('composerInputsForNode', () => {
  it('previews asset invocation and validated managed masks through existing controlled locators', () => {
    const hash = 'a'.repeat(64)
    const graph = {
      ...workflow,
      nodes: [
        {
          ...workflow.nodes[0],
          data: {
            invocationInputs: [
              { kind: 'asset', assetId: 'primary', role: 'image', order: 0, contentIdentity: 'asset:primary' },
              {
                kind: 'managed_input',
                inputId: hash,
                contentHash: hash,
                contentIdentity: `sha256:${hash}`,
                role: 'mask',
                order: 1,
              },
            ],
          },
        },
      ],
      edges: [],
    } as unknown as WorkflowDocument
    const inputs = composerInputsForNode(graph, 'image-7', 'zh', {
      assets: [
        {
          id: 'primary',
          name: 'Real source',
          url: 'hoodmagic-media://artifact/primary',
          assetUrl: 'asset://primary',
          assetType: 'Image',
          status: 'Active',
        },
      ],
    })
    expect(inputs[0]?.previewUrl).toBe('hoodmagic-media://artifact/primary')
    expect(inputs[1]?.previewUrl).toBe(`hoodmagic-image://generation-content/${hash}`)
    const invalid = {
      ...graph,
      nodes: graph.nodes.map((n) => ({
        ...n,
        data: {
          invocationInputs: [
            {
              kind: 'managed_input',
              inputId: '../bad',
              contentHash: hash,
              contentIdentity: `sha256:${hash}`,
              role: 'mask',
              order: 0,
            },
          ],
        },
      })),
    } as unknown as WorkflowDocument
    expect(composerInputsForNode(invalid, 'image-7', 'zh')[0]?.previewUrl).toBeUndefined()
  })
  it('keeps first and last frame roles stable after edge-array reordering', () => {
    const framed = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, generationMode: 'first_last_frame' as const } }
          : node,
      ),
    }
    const expected = composerInputsForNode(framed, 'video-1', 'zh')
    expect(expected[0]?.role).toBe('首帧')
    expect(expected[1]?.role).toBe('尾帧')
    expect(composerInputsForNode({ ...framed, edges: [...framed.edges].reverse() }, 'video-1', 'zh')).toEqual(expected)
  })

  it('explains text-only unused inputs without deleting edges or materials', () => {
    const textOnly = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, generationMode: 'text_only' as const } }
          : node,
      ),
    }
    expect(composerInputsForNode(textOnly, 'video-1', 'zh')).toHaveLength(2)
    expect(composerInputsForNode(textOnly, 'video-1', 'zh')[0]?.role).toContain('当前模式不使用')
    expect(textOnly.edges).toBe(workflow.edges)
  })

  it('projects default source labels in the active language without changing custom labels', () => {
    expect(composerInputsForNode(workflow, 'video-1', 'zh')).toMatchObject([
      {
        id: 'edge-image-default',
        kind: 'Image',
        label: '\u56fe\u7247\u8282\u70b9',
        mode: 'follow_active',
      },
      {
        id: 'edge-image-custom',
        kind: 'Image',
        label: 'Poster exploration',
        mode: 'follow_active',
      },
    ])
    expect(composerInputsForNode(workflow, 'video-1', 'en')[0]?.label).toBe('Image')
  })
})

it('resolves exact selected and pinned artifacts without falling back to another output', () => {
  const artifact = (id: string, runId: string) => ({
    id,
    runId,
    nodeId: 'image-7',
    mediaKind: 'image',
    availability: 'available',
    role: 'image',
    outputIndex: 0,
    locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${id}` },
  })
  const a = artifact('a', 'r1'),
    b = artifact('b', 'r2')
  const view = {
    runs: [
      { id: 'r1', status: 'succeeded' },
      { id: 'r2', status: 'succeeded' },
    ],
    artifacts: [a, b],
    selection: { policy: 'auto_latest_success', availability: 'available', runId: 'r2', artifactId: 'b' },
  }
  const context = {
    imageGenerationViews: new Map([['image-7', view]]),
  } as unknown as import('./canvasNodeComposerInputs').ComposerInputContext
  expect(composerInputsForNode(workflow, 'video-1', 'zh', context)[0]?.previewUrl).toContain('/b')
  const pinned = {
    ...workflow,
    edges: workflow.edges.map((edge) =>
      edge.id === 'edge-image-default'
        ? { ...edge, binding: { mode: 'pinned' as const, sourceNodeId: 'image-7', runId: 'r1', artifactId: 'a' } }
        : edge,
    ),
  }
  expect(composerInputsForNode(pinned, 'video-1', 'zh', context)[0]?.previewUrl).toContain('/a')
  view.artifacts = [b]
  expect(composerInputsForNode(pinned, 'video-1', 'zh', context)[0]).toMatchObject({ unavailable: '来源尚无可用内容' })
  expect(composerInputsForNode(pinned, 'video-1', 'zh', context)[0]?.previewUrl).toBeUndefined()
})

it('retains all inputs, deduplicates embedded source representations, and never merges distinct frame roles', () => {
  const asset = {
    assetId: 'same',
    assetUrl: 'asset://same',
    name: 'Source',
    status: 'Active',
    namespace: 'hoodmagic',
    previewUrl: 'https://example.test/image.png',
  }
  const graph = {
    ...workflow,
    nodes: [
      { id: 'asset', type: 'image_asset', position: { x: 0, y: 0 }, data: asset },
      { ...workflow.nodes[2], data: { ...workflow.nodes[2]!.data, generationMode: 'first_last_frame' } },
    ],
    edges: [
      { ...workflow.edges[0], id: 'first', sourceNodeId: 'asset', inputRole: 'first_frame' },
      { ...workflow.edges[0], id: 'last', sourceNodeId: 'asset', order: 1, inputRole: 'last_frame' },
    ],
  } as unknown as WorkflowDocument
  const inputs = composerInputsForNode(graph, 'video-1', 'zh')
  expect(inputs).toHaveLength(2)
  expect(inputs.map((item) => item.role)).toEqual(['首帧', '尾帧'])
  expect(inputs.every((item) => item.previewUrl === 'https://example.test/image.png')).toBe(true)
  const many = {
    ...graph,
    edges: Array.from({ length: 12 }, (_, index) => ({ ...graph.edges[0]!, id: `edge-${index}`, order: index })),
  }
  expect(composerInputsForNode(many, 'video-1', 'zh')).toHaveLength(12)
  const operation = {
    ...graph,
    nodes: [
      graph.nodes[0]!,
      {
        ...graph.nodes[1]!,
        data: {
          ...graph.nodes[1]!.data,
          generationMode: 'edit',
          sourceAsset: asset,
          primarySource: { kind: 'asset', assetId: 'same' },
          operationReferenceAssets: [{ ...asset, mediaType: 'Image' }],
          attachments: [{ kind: 'web_link', url: 'https://example.test' }],
        },
      },
    ],
  } as unknown as WorkflowDocument
  expect(composerInputsForNode(operation, 'video-1', 'zh')).toHaveLength(3)
})

it('shows unavailable binding states for conflicting fixed results and unsupported legacy video results', () => {
  const graph = {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id: 'fixed-image',
        type: 'image_result',
        position: { x: 0, y: 0 },
        data: {
          label: 'Fixed',
          binding: { mode: 'pinned', sourceNodeId: 'image-7', runId: 'original', artifactId: 'fixed' },
        },
      },
      {
        id: 'legacy-video',
        type: 'video_result',
        position: { x: 0, y: 0 },
        data: {
          label: 'Legacy',
          source: { kind: 'video_task', taskId: 'task' },
          snapshot: { availability: 'available', videoUrl: 'https://example.test/video.mp4' },
        },
      },
    ],
    edges: [
      {
        ...workflow.edges[0],
        sourceNodeId: 'fixed-image',
        binding: { mode: 'pinned', sourceNodeId: 'image-7', runId: 'different', artifactId: 'wrong' },
      },
      { ...workflow.edges[1], sourceNodeId: 'legacy-video', sourceHandle: 'video', targetHandle: 'referenceVideos' },
    ],
  } as unknown as WorkflowDocument
  const inputs = composerInputsForNode(graph, 'video-1', 'zh')
  expect(inputs.find((input) => input.kind === 'Image')).toMatchObject({ unavailable: '来源绑定无效或存在冲突' })
  expect(inputs.find((input) => input.kind === 'Image')?.previewUrl).toBeUndefined()
  expect(inputs.find((input) => input.kind === 'Video')).toMatchObject({
    previewUrl: 'https://example.test/video.mp4',
    unavailable: '该来源暂不支持绑定',
  })
})

describe('unconfigured audio fixed video preview', () => {
  const originalUrl = 'hoodmagic-media://artifact/audio-video-original'
  type VideoSource = Extract<WorkflowDocument['nodes'][number], { type: 'video_asset' }>
  const graph = (patch: Partial<VideoSource['data']> = {}): WorkflowDocument => ({
    ...workflow, projectId: 'audio-preview-workspace',
    nodes: [
      { id: 'video-source', type: 'video_asset', position: { x: 0, y: 0 },
        data: { assetId: 'audio-video-original', assetUrl: originalUrl, name: 'Clicked original', status: 'Active', namespace: 'hoodmagic', ...patch } },
      { id: 'audio-target', type: 'audio_generation', position: { x: 300, y: 0 },
        data: { label: 'Video to sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } },
    ],
    edges: [{ id: 'fixed-video-edge', sourceNodeId: 'video-source', sourceHandle: 'video', targetNodeId: 'audio-target', targetHandle: 'referenceVideos', order: 0,
      binding: { mode: 'asset', sourceNodeId: 'video-source', assetId: 'audio-video-original' } }],
  })
  const activeAsset = { id: 'audio-video-original', name: 'Clicked original', assetType: 'Video' as const, status: 'Active' as const,
    assetUrl: originalUrl, url: originalUrl, namespace: 'hoodmagic' }
  const inputs = (document: WorkflowDocument, context?: Parameters<typeof composerInputsForNode>[3]) =>
    composerInputsForNode(document, 'audio-target', 'en', context)

  it('uses the exact active embedded original while its library projection is still absent', () => {
    const document = graph(), input = inputs(document)[0]!
    expect(input).toMatchObject({ id: 'fixed-video-edge', kind: 'Video', mode: 'pinned', identity: 'asset:audio-video-original', previewUrl: originalUrl })
    expect(input.unavailable).toBeUndefined()
    expect(document.nodes[1]).toMatchObject({ type: 'audio_generation', data: { audioIntent: 'video_to_sound' } })
    expect('modelConfigId' in document.nodes[1]!.data).toBe(false)
  })

  it.each([
    ['unavailable source', { status: 'Unknown' }],
    ['placeholder source', { placeholder: true }],
    ['different source original', { assetId: 'replacement-original' }],
    ['private file URL', { assetUrl: 'file:///C:/synthetic/private-original.mp4' }],
    ['credentials in URL', { assetUrl: 'https://synthetic:credential@example.test/original.mp4' }],
  ] as const)('does not recover an embedded %s', (_name, patch) => {
    const input = inputs(graph(patch))[0]!
    expect(input.previewUrl).toBeUndefined()
    expect(input.unavailable).toBeTruthy()
  })

  it('does not reinterpret a loaded empty catalog as an original that is still loading', () => {
    const input = inputs(graph(), { assets: [] })[0]!
    expect(input.previewUrl).toBeUndefined()
    expect(input.unavailable).toBeTruthy()
  })

  it('rejects a mismatched binding owner and leaves other audio modes unchanged', () => {
    const document = graph()
    const wrongOwner = { ...document, edges: document.edges.map(edge => ({ ...edge, binding: { mode: 'asset' as const, sourceNodeId: 'different-owner', assetId: 'audio-video-original' } })) }
    expect(inputs(wrongOwner)[0]?.previewUrl).toBeUndefined()
    const otherMode = { ...document, nodes: document.nodes.map(node => node.type === 'audio_generation' ? { ...node, data: { ...node.data, audioIntent: 'text_to_sound' as const } } : node) }
    expect(inputs(otherMode)[0]?.previewUrl).toBeUndefined()
  })

  it('resolves the captured original when its same-identity availability arrives after the click', () => {
    const pending = graph({ status: 'Unknown' }), pendingInputs = inputs(pending)
    const selected = captureCanvasAudioVideoPreview(pending, 'audio-target', pendingInputs[0]!)!
    expect(resolveCanvasAudioVideoPreview(selected, pending, 'audio-target', pendingInputs, true)).toEqual({ state: 'loading' })
    // Main's refreshed exact asset record may arrive before the Canvas status
    // projection is persisted; no alternate original is substituted.
    const ready = inputs(pending, { assets: [activeAsset] })
    expect(resolveCanvasAudioVideoPreview(selected, pending, 'audio-target', ready, false)).toEqual({ state: 'ready', previewUrl: originalUrl })
    expect(resolveCanvasAudioVideoPreview(selected, graph(), 'audio-target', inputs(graph()), true)).toEqual({ state: 'ready', previewUrl: originalUrl })
  })

  it('keeps a confirmed missing original unavailable instead of following a new input', () => {
    const document = graph(), selected = captureCanvasAudioVideoPreview(document, 'audio-target', inputs(document)[0]!)!
    expect(resolveCanvasAudioVideoPreview(selected, document, 'audio-target', inputs(document, { assets: [] }), false)).toMatchObject({ state: 'unavailable' })
    const replaced = { ...document, edges: document.edges.map(edge => ({ ...edge, binding: { mode: 'asset' as const, sourceNodeId: 'video-source', assetId: 'replacement-original' } })) }
    expect(resolveCanvasAudioVideoPreview(selected, replaced, 'audio-target', inputs(replaced), false)).toEqual({ state: 'changed' })
    expect(resolveCanvasAudioVideoPreview(selected, document, 'audio-target', [{ ...inputs(document)[0]!, identity: 'asset:replacement-original', previewUrl: 'hoodmagic-media://artifact/replacement-original' }], false)).toEqual({ state: 'changed' })
  })

  it('expires across workflow, workspace, node and mode changes even if the old edge id is reused', () => {
    const document = graph(), sourceInputs = inputs(document), selected = captureCanvasAudioVideoPreview(document, 'audio-target', sourceInputs[0]!)!
    for (const changed of [
      { ...document, id: 'other-workflow' },
      { ...document, projectId: 'other-workspace' },
      { ...document, nodes: document.nodes.map(node => node.type === 'audio_generation' ? { ...node, data: { ...node.data, audioIntent: 'music' as const } } : node) },
      { ...document, edges: [] },
    ]) expect(resolveCanvasAudioVideoPreview(selected, changed, 'audio-target', sourceInputs, false)).toEqual({ state: 'changed' })
    expect(resolveCanvasAudioVideoPreview(selected, document, 'other-node', sourceInputs, false)).toEqual({ state: 'changed' })
  })

  it('retains an actual original read failure for that opened preview, while a fresh open may retry', () => {
    const document = graph(), sourceInputs = inputs(document), selected = captureCanvasAudioVideoPreview(document, 'audio-target', sourceInputs[0]!)!
    expect(resolveCanvasAudioVideoPreview({ ...selected, failedUrl: originalUrl }, document, 'audio-target', sourceInputs, false)).toMatchObject({ state: 'unavailable' })
    const reopened = captureCanvasAudioVideoPreview(document, 'audio-target', sourceInputs[0]!)!
    expect(resolveCanvasAudioVideoPreview(reopened, document, 'audio-target', sourceInputs, false)).toEqual({ state: 'ready', previewUrl: originalUrl })
  })
})
