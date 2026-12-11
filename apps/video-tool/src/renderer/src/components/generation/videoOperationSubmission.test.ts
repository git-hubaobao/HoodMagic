import { validateWorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import type { SharedOperationDraft as VideoOperationDraft } from './SharedOperationDraft'
import { submitVideoOperation } from './videoOperationSubmission'

const draft: VideoOperationDraft = {
  modelConfigId: 'exact-config',
  prompt: 'Make it rain',
  source: { kind: 'asset', assetId: 'source-a' },
  duration: -1,
  resolution: '720p',
  outputFormat: 'mov',
  direction: 'forward',
  annotationDocument: { id: 'annotation-doc', version: 4, sourceRevision: 'source-rev' },
}
describe('shared video operation production submissions', () => {
  it('preserves opaque resources and typed native service options in Chat and Canvas submissions', async () => {
    const providerResources = [{kind:'provider_resource' as const,receiptId:'receipt-one',scope:'a'.repeat(64),version:'b'.repeat(64),mediaKind:'image' as const}]
    const bailian = {negativePrompt:'flicker',style:{id:1}}
    const createVideoTask = vi.fn().mockResolvedValue({id:'task'})
    await submitVideoOperation({createVideoTask} as unknown as VideoToolApi,{context:{surface:'chat',conversationId:'owner'},operation:'edit',chinese:false},{...draft,providerResources,bailian})
    const sent = createVideoTask.mock.calls[0]![0]
    expect(sent).toMatchObject({providerResources,bailian})
    expect(sent.providerResources).not.toBe(providerResources)
    expect(sent.bailian).not.toBe(bailian)
    expect(JSON.stringify(sent)).not.toContain('native-id')
    const workflow={id:'w',projectId:'p',name:'Fixture',version:1,revision:1,viewport:{x:0,y:0,zoom:1},createdAt:'2026-10-16T00:00:00Z',updatedAt:'2026-10-16T00:00:00Z',nodes:[],edges:[]}
    const saveWorkflow=vi.fn().mockImplementation(({workflow:next})=>Promise.resolve({...next,revision:2}))
    const startCanvasNodeGeneration=vi.fn().mockResolvedValue({})
    await submitVideoOperation({getWorkflowForCanvasItem:async()=>workflow,saveWorkflow,startCanvasNodeGeneration} as unknown as VideoToolApi,{context:{surface:'canvas',canvasItemId:'p',workflowId:'w'},operation:'edit',chinese:false},{...draft,providerResources,bailian},{id:'source-a',name:'Source',assetUrl:'hoodmagic-media://asset/source-a',assetType:'Video',status:'Active'})
    const node=saveWorkflow.mock.calls[0]![0].workflow.nodes.find((item:{type:string})=>item.type==='video_generation')
    expect(node.data).toMatchObject({providerResources,bailian})
  })

  it('sends the continuous body and stable frame bindings together without compiling descriptions in renderer', async () => {
    const createVideoTask = vi.fn().mockResolvedValue({ id: 'task' })
    const binding = {
      bindingId: 'annotation-entry',
      entryId: 'entry',
      frameId: 'frame',
      sourceRevision: 'source-rev',
      timestamp: 2.4,
    }
    const prompt = '前文{{hoodmagic:material-ref:annotation-entry}}修改衣服，末尾文字'
    const annotationPrompt = { schemaVersion: 1 as const, bindings: [binding] }
    await submitVideoOperation(
      { createVideoTask } as unknown as VideoToolApi,
      { context: { surface: 'chat', conversationId: 'owner' }, operation: 'edit', chinese: true },
      { ...draft, prompt, annotationPrompt },
    )
    expect(createVideoTask).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        prompt,
        annotationPrompt,
        annotationDocument: draft.annotationDocument,
        content: [{ type: 'text', text: prompt }],
      }),
    )
  })
  it('rejects pure frame references without modification text before calling a supplier path', async () => {
    const createVideoTask = vi.fn()
    await expect(
      submitVideoOperation(
        { createVideoTask } as unknown as VideoToolApi,
        { context: { surface: 'chat', conversationId: 'owner' }, operation: 'edit', chinese: true },
        {
          ...draft,
          prompt: '{{hoodmagic:material-ref:annotation-entry}}',
          annotationPrompt: { schemaVersion: 1, bindings: [] },
        },
      ),
    ).rejects.toThrow('instructions')
    expect(createVideoTask).not.toHaveBeenCalled()
  })
  it('preserves selected switches and excludes the primary source and duplicate auxiliary references', async () => {
    const createVideoTask = vi.fn().mockResolvedValue({ id: 'task' })
    const asset = (id: string) => ({
      id,
      name: id,
      assetUrl: `asset://${id}`,
      assetType: 'Video' as const,
      status: 'Active' as const,
    })
    await submitVideoOperation(
      { createVideoTask } as unknown as VideoToolApi,
      { context: { surface: 'chat', conversationId: 'chat-B' }, operation: 'extend', chinese: true },
      {
        ...draft,
        duration: 7,
        generateAudio: true,
        watermark: true,
        returnLastFrame: true,
        seed: 42,
        cameraFixed: true,
        enableWebSearch: true,
      },
      asset('source-a'),
      [asset('source-a'), asset('auxiliary'), asset('auxiliary')],
    )
    expect(createVideoTask).toHaveBeenCalledOnce()
    expect(createVideoTask.mock.calls[0]?.[0]).toMatchObject({
      mode: 'extend',
      duration: 7,
      outputFormat: 'mov',
      generateAudio: true,
      watermark: true,
      returnLastFrame: true,
      seed: 42,
      cameraFixed: true,
      extendDirection: 'forward',
      tools: [{ type: 'web_search' }],
      content: [
        { type: 'text', text: draft.prompt },
        { type: 'video_url', video_url: { url: 'asset://auxiliary' }, role: 'reference_video' },
      ],
    })
  })
  it('Chat freezes its own source and native intent without a source URL or ordinary Chat mutation', async () => {
    const createVideoTask = vi.fn().mockResolvedValue({ id: 'task' })
    await submitVideoOperation(
      { createVideoTask } as unknown as VideoToolApi,
      { context: { surface: 'chat', conversationId: 'chat-A' }, operation: 'edit', chinese: true },
      draft,
    )
    expect(createVideoTask).toHaveBeenCalledOnce()
    expect(createVideoTask.mock.calls[0]?.[0]).toMatchObject({
      annotationDocument: draft.annotationDocument,
      conversationId: 'chat-A',
      modelConfigId: 'exact-config',
      mode: 'edit',
      primarySource: { kind: 'asset', assetId: 'source-a' },
      outputFormat: 'mov',
      ratio: 'adaptive',
      duration: -1,
      content: [{ type: 'text', text: 'Make it rain' }],
    })
    expect(createVideoTask.mock.calls[0]?.[0]).not.toHaveProperty('videoUrl')
    expect(createVideoTask.mock.calls[0]?.[0]).not.toHaveProperty('extendDirection')
  })
  it('Canvas preserves the original node and binds a new source node before starting its revision', async () => {
    const original = {
      id: 'original',
      type: 'video_generation',
      position: { x: 1, y: 1 },
      data: {
        label: 'Original',
        prompt: 'Original',
        modelConfigId: 'm',
        resolution: '720p',
        ratio: 'adaptive',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
        generationMode: 'text_only',
      },
    }
    const workflow = {
      id: 'workflow',
      projectId: 'canvas-A',
      revision: 3,
      name: 'Test',
      version: 1,
      viewport: { x: 0, y: 0, zoom: 1 },
      createdAt: '2026-09-15T00:00:00Z',
      updatedAt: '2026-09-15T00:00:00Z',
      nodes: [original],
      edges: [],
    }
    const getWorkflowForCanvasItem = vi.fn().mockResolvedValue(workflow)
    const saveWorkflow = vi.fn().mockImplementation(({ workflow: next }) => Promise.resolve({ ...next, revision: 4 }))
    const startCanvasNodeGeneration = vi.fn().mockResolvedValue({})
    await submitVideoOperation(
      { getWorkflowForCanvasItem, saveWorkflow, startCanvasNodeGeneration } as unknown as VideoToolApi,
      {
        context: { surface: 'canvas', canvasItemId: 'canvas-A', workflowId: 'workflow' },
        operation: 'extend',
        chinese: true,
      },
      { ...draft, duration: 10, outputFormat: 'mp4' },
      { id: 'source-a', name: 'Source', assetUrl: 'asset://source-a', assetType: 'Video', status: 'Active' },
      (['Image', 'Video', 'Audio', 'Image'] as const).map((assetType, index) => ({
        id: 'ref-' + index,
        name: 'Reference ' + index,
        assetUrl: 'asset://ref-' + index,
        assetType,
        status: 'Active' as const,
      })),
    )
    const saved = saveWorkflow.mock.calls[0]?.[0]
    expect(saved.expectedRevision).toBe(3)
    expect(validateWorkflowDocument(saved.workflow)).toEqual({ ok: true })
    expect(saved.workflow.nodes[1].data).not.toHaveProperty('mode')
    expect(saved.workflow.nodes[0]).toBe(original)
    expect(saved.workflow.edges.map((edge: { order: number }) => edge.order)).toEqual([0, 0, 0, 1])
    expect(saved.workflow.nodes.slice(2).map((node: { data: { assetId: string } }) => node.data.assetId)).toEqual([
      'ref-0',
      'ref-1',
      'ref-2',
      'ref-3',
    ])
    expect(saved.workflow.nodes[1].data).toMatchObject({
      generationMode: 'extend',
      primarySource: { kind: 'asset', assetId: 'source-a' },
      sourceAsset: { assetId: 'source-a' },
      duration: 10,
    })
    expect(startCanvasNodeGeneration.mock.calls[0]?.[0]).toMatchObject({
      workflowId: 'workflow',
      nodeId: saved.workflow.nodes[1].id,
      expectedWorkflowRevision: 4,
    })
  })
  it('a rejected Canvas save never starts a billable generation', async () => {
    const startCanvasNodeGeneration = vi.fn()
    const api = {
      getWorkflowForCanvasItem: vi.fn().mockResolvedValue({ id: 'w', revision: 2, nodes: [], edges: [] }),
      saveWorkflow: vi.fn().mockRejectedValue(Error('revision conflict')),
      startCanvasNodeGeneration,
    }
    await expect(
      submitVideoOperation(
        api as unknown as VideoToolApi,
        { context: { surface: 'canvas', canvasItemId: 'c', workflowId: 'w' }, operation: 'edit', chinese: true },
        draft,
      ),
    ).rejects.toThrow('revision conflict')
    expect(startCanvasNodeGeneration).not.toHaveBeenCalled()
  })
})
