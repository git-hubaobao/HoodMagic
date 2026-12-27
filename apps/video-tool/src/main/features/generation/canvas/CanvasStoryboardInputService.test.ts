import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationRun, StartGenerationCommand } from '@hoodmagic/generation-core'
import {
  type CanvasCatalogModelCapability,
  type CanvasCommandEnvelope,
  createPrimaryWorkflow,
  createStoryboardRowEdge,
  invertCanvasOperations,
  type WorkflowDocument,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { storyboardMentionBindingId, storyboardMentionMarker } from '../../../../shared/workbench/storyboardMentions'
import { emptyStoryboardDraft } from '../../../../shared/workbench/storyboardDefaults'
import { projectVideoOperations } from '../../../media/registry/videoOperationProjection'
import { StoryboardShotCompiler } from '../../../workbench/storyboard/StoryboardShotCompiler'
import type { StoryboardShotSnapshotRecord } from '../../../workbench/storyboard/StoryboardStoreContracts'
import { WorkflowRepository } from '../../../workflows/workflowRepository'
import { assertCanvasStartCommand } from '../GenerationCanvasStartValidation'
import { CanvasGenerationApplicationService } from './CanvasGenerationApplicationService'
import { CanvasGenerationPreflightService } from './CanvasGenerationPreflightService'
import { CanvasStoryboardCommandService } from './CanvasStoryboardCommandService'
import { CanvasGenerationBindingResolver } from './CanvasGenerationBindingResolver'
import { createStoryboardAdditionalReferenceResolver } from './CanvasStoryboardAdditionalReferences'
import { type CanvasStoryboardDependencies, CanvasStoryboardInputService } from './CanvasStoryboardInputService'

const source: WorkflowStoryboardSourceNode = {
  id: 'source',
  type: 'storyboard_source',
  position: { x: 0, y: 0 },
  data: { bookId: 'book', rowScope: { kind: 'all' } },
}
const local: WorkflowVideoGenerationNode['data'] = {
  label: 'Local',
  prompt: 'local draft',
  modelConfigId: 'local-model',
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
  generationMode: 'text_only',
}
const video = (): WorkflowVideoGenerationNode => ({
  id: 'video',
  type: 'video_generation',
  position: { x: 400, y: 0 },
  data: { ...local, modelConfigId: 'model', generationMode: 'reference', storyboardInput: { overrides: {}, localDraft: structuredClone(local) } },
})
const capability: CanvasCatalogModelCapability = {
  providerId: 'provider',
  modelId: 'doubao-seedance-2-0-260128',
  videoOperations: projectVideoOperations({
    adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: 'doubao-seedance-2-0-260128', capabilityValues: {},
  }, 'volcengine'),
  modelConfigId: 'model',
  outputMediaKind: 'video',
  acceptedInputMediaKinds: ['image', 'video', 'audio'],
  promptMaterialMentionDialect: 'seedance_at_material',
}
function fixture(withMedia = true) {
  const document: StoryboardDocument = {
    book: {
      bookId: 'book',
      title: 'Book',
      schemaVersion: 1,
      revision: 1,
      structureRevision: 1,
      defaultsRevision: 1,
      defaults: {
        configuration: {
          modelConfigId: 'model',
          aspectRatio: '16:9',
          resolution: '720p',
          durationSeconds: 5,
          mode: withMedia ? 'reference' : 'text_only',
          generateAudio: true,
          seed: 9,
        },
      },
      globalContext: 'Style',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    rows: [{ rowId: 'row', bookId: 'book', orderKey: 0, title: 'Row', shotNumber: '1', revision: 1 }],
    columns: [
      {
        columnId: 'prompt',
        bookId: 'book',
        title: 'Prompt',
        kind: 'text',
        binding: { kind: 'prompt', role: 'storyboard_video', semanticOrder: 100 },
        revision: 1,
        options: [],
        generationDefaults: emptyStoryboardDraft(),
      },
      ...(withMedia
        ? [
            {
              columnId: 'image',
              bookId: 'book',
              title: 'Image',
              kind: 'image' as const,
              binding: { kind: 'reference' as const, role: 'reference_image' as const, semanticOrder: 200 },
              revision: 1,
              options: [],
              generationDefaults: emptyStoryboardDraft(),
            },
          ]
        : []),
    ],
    cells: [
      {
        cellId: 'text-cell',
        bookId: 'book',
        rowId: 'row',
        columnId: 'prompt',
        value: { kind: 'text', text: 'A bird' },
        valueRevision: 1,
        draft: emptyStoryboardDraft(),
        draftRevision: 1,
        revision: 1,
      },
      ...(withMedia
        ? [
            {
              cellId: 'image-cell',
              bookId: 'book',
              rowId: 'row',
              columnId: 'image',
              value: {
                kind: 'media' as const,
                slots: [
                  {
                    slotId: 'slot',
                    selectedVersionId: 'version',
                    role: 'reference_image' as const,
                    order: 0,
                    includedInVideoInput: true,
                  },
                ],
              },
              valueRevision: 1,
              draft: emptyStoryboardDraft(),
              draftRevision: 1,
              revision: 1,
            },
          ]
        : []),
    ],
  }
  let currentDocument = document
  const records = new Map<string, StoryboardShotSnapshotRecord>(),
    writes = vi.fn()
  const compiler = new StoryboardShotCompiler({
    getVersion: async () => ({
      versionId: 'version',
      cellId: 'image-cell',
      origin: 'manual',
      createdAt: 'now',
      mediaSource: { contentId: 'content', mediaKind: 'image', name: 'Original', availability: 'available' },
    }),
    resolveOriginal: async () => ({
      contentId: 'content',
      mediaKind: 'image',
      mimeType: 'image/png',
      sizeBytes: 8,
      sha256: 'a'.repeat(64),
    }),
    validateModel: async () => ({ capabilityVersion: 'cap/1', mentionDialect: 'seedance_at_material', diagnostics: [] }),
  })
  const get = vi.fn(async () => currentDocument)
  const operations = new Map<string, unknown>()
  const workbench = vi.fn(
    async (call: { type: string; input: StoryboardShotSnapshotRecord | { snapshotId: string } }) => {
      const operation=call.input as unknown as {id:string}
      if(call.type==='getOperation')return operations.get(operation.id)
      if(call.type==='beginOperation'){operations.set(operation.id,operation);return operation}
      if (call.type === 'getStoryboardShotSnapshot') return records.get(call.input.snapshotId)
      const record = call.input as StoryboardShotSnapshotRecord & { sourceSnapshotId?: string }
      writes(record)
      if (!record.sourceSnapshotId && record.acceptedRevisions.defaults !== currentDocument.book.defaultsRevision)
        throw Object.assign(Error('changed'), { code: 'storyboard_revision_conflict' })
      const { sourceSnapshotId: _sourceSnapshotId, ...persisted } = record
      records.set(record.snapshotId, structuredClone(persisted))
      return record
    },
  )
  const original = vi.fn(
    async (
      _contentId: string,
    ): Promise<
      { contentId: string; mediaKind: 'image'; mimeType: string; sizeBytes: number; sha256: string } | undefined
    > => ({ contentId: 'content', mediaKind: 'image', mimeType: 'image/png', sizeBytes: 8, sha256: 'a'.repeat(64) }),
  )
  const dependencies = {
    runtime: { documents: { get }, compiler, media: { original } },
    store: { workbench },
    resolveCanvasWorkspace: async () => ({ workspaceItemId: 'canvas', workflowId: 'workflow', workflowOwnerId: 'canvas' }),
  } as unknown as CanvasStoryboardDependencies
  const resolveCapability = vi.fn(async (): Promise<CanvasCatalogModelCapability | undefined> => capability)
  const service = new CanvasStoryboardInputService(dependencies, resolveCapability)
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('canvas'),
    id: 'workflow',
    revision: 4,
    nodes: [source, video()],
    edges: [createStoryboardRowEdge(source, 'row', 'video', 'edge')],
  }
  return {
    service,
    resolveCapability,
    original,
    workflow,
    records,
    writes,
    get,
    document,
    setDocument: (next: StoryboardDocument) => {
      currentDocument = next
    },
  }
}
const run = {
  id: 'run',
  mediaKind: 'video',
  workflowId: 'workflow',
  nodeId: 'video',
  owner: { kind: 'canvas', workflowId: 'workflow', nodeId: 'video' },
} as unknown as GenerationRun

describe('Canvas storyboard Main boundary', () => {
  it('reads only the bound adopted video prompt, re-reading edits without rewriting accepted input', async () => {
    const f = fixture()
    const body = f.document.cells[0]!
    const draft = { ...body.draft, prompt: 'draft only' }
    const visual = { ...f.document.columns[0]!, columnId: 'other', title: '分镜视频提示词',
      binding: { kind: 'prompt' as const, role: 'storyboard_visual' as const, semanticOrder: 1 } }
    const document: StoryboardDocument = {
      ...f.document,
      columns: [visual, ...f.document.columns],
      cells: [
        { ...body, draft, columnId: 'other', cellId: 'different-cell', value: { kind: 'text', text: 'visual only' } },
        { ...body, draft }, ...f.document.cells.slice(1),
      ],
    }
    f.setDocument(document)
    const first = (await f.service.prepare(f.workflow, video()))!
    expect(first.snapshot.prompt.text).toBe('A bird')
    await first.accept()
    f.setDocument({ ...document, cells: document.cells.map(cell => cell.cellId === body.cellId
      ? { ...cell, valueRevision: 2, value: { kind: 'text', text: 'Updated video' } } : cell) })
    const second = (await f.service.prepare(f.workflow, video()))!
    expect(second.preview.prompt).toBe('Updated video')
    expect(second.snapshot.storyboard?.snapshotId).not.toBe(first.snapshot.storyboard?.snapshotId)
    expect(await f.service.validateRun(run, first.snapshot)).toBe(true)
    expect(first.snapshot.prompt.text).toBe('A bird')
    f.setDocument({ ...document, cells: document.cells.map(cell => cell.cellId === body.cellId
      ? { ...cell, value: { kind: 'empty' } } : cell) })
    expect((await f.service.compileLive(video(), 'book', 'row')).preview.prompt).toBe('')
    await expect(f.service.prepare(f.workflow, video())).rejects.toBeDefined()
    expect(f.writes).toHaveBeenCalledOnce()
  })
  it('preserves a legacy 1080P value and requires an explicit correction before submission', async () => {
    const f = fixture(), node = video()
    const configuration = { ...f.document.book.defaults.configuration, resolution: '1080P' }
    f.setDocument({ ...f.document, book: { ...f.document.book, defaults: { configuration } } })
    const { preview } = await f.service.compileLive(node, 'book', 'row')
    expect(preview.configuration.resolution).toBe('1080P')
    expect(preview.diagnostics).toContainEqual(expect.objectContaining({ code: 'storyboard_parameter_invalid' }))
    await expect(f.service.prepare(f.workflow, node)).rejects.toMatchObject({ code: 'storyboard_parameter_invalid' })
    node.data.storyboardInput = { overrides: { configuration: { resolution: '720p' } } }
    expect((await f.service.prepare(f.workflow, node))?.snapshot.configuration.resolution).toBe('720p')
    expect(configuration.resolution).toBe('1080P')
  })
  it('uses the source book defaults instead of dormant preconnection video parameters', async () => {
    const f = fixture(), node = video()
    node.data.seed = 43
    f.setDocument({ ...f.document, book: { ...f.document.book, defaults: { configuration: { aspectRatio: '9:16', resolution: '720p', durationSeconds: 8, generateAudio: true } } } })
    const compiled = await f.service.compileLive(node, 'book', 'row')
    expect(compiled.preview.configuration).toMatchObject({ aspectRatio: '9:16', resolution: '720p', durationSeconds: 8, generateAudio: true })
    expect(compiled.preview.configuration).not.toHaveProperty('seed')
    const prepared = (await f.service.prepare({ ...f.workflow, nodes: [source, node] }, node))!
    expect(prepared.snapshot.configuration).not.toHaveProperty('seed')
    expect(prepared.snapshot.configuration.duration).toBe(8)
  })
  it('submits row text and parameters followed by ordinary text contexts and all original media in a frozen input', async () => {
    const f = fixture(), node = video()
    node.data.storyboardInput = { overrides: {} }
    const document = { ...f.document, columns: [...f.document.columns], cells: [...f.document.cells] }
    const parameterValues = { aspectRatio: '9:16', resolution: '720p', durationSeconds: 8 } as const
    for (const [key, value] of Object.entries(parameterValues)) {
      document.columns.push({ columnId: key, bookId: 'book', title: key, kind: 'parameter', binding: { kind: 'parameter', parameterKey: key }, revision: 1, options: [], generationDefaults: emptyStoryboardDraft() } as never)
      document.cells.push({ cellId: 'parameter-' + key, bookId: 'book', rowId: 'row', columnId: key, value: { kind: 'scalar', value }, valueRevision: 1, draft: emptyStoryboardDraft(), draftRevision: 1, revision: 1 } as never)
    }
    f.setDocument(document)
    const bindings = new CanvasGenerationBindingResolver({ queries: { getRun: async () => undefined, getArtifacts: async () => [], getSelection: async () => undefined } })
    const extraOriginal = { contentId: 'extra-image-content', sha256: 'b'.repeat(64), mediaKind: 'image' as const, mimeType: 'image/png', sizeBytes: 16 }
    f.service.registerAdditionalReferences(createStoryboardAdditionalReferenceResolver(bindings,
      async () => ({ id: 'extra-image', assetType: 'Image', status: 'Active', contentHash: extraOriginal.sha256 }) as never,
      async ref => ({ role: ref.role, original: extraOriginal })))
    f.original.mockImplementation(async contentId => contentId === extraOriginal.contentId ? extraOriginal : { contentId: 'content', mediaKind: 'image', mimeType: 'image/png', sizeBytes: 8, sha256: 'a'.repeat(64) })
    const workflow: WorkflowDocument = { ...f.workflow, nodes: [source, node,
      { id: 'first', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'First', text: 'FIRST context' } },
      { id: 'second', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Second', text: 'SECOND context' } },
      { id: 'image', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: 'extra-image', name: 'Extra image', assetUrl: 'managed://extra', namespace: 'hoodmagic', status: 'Active' } },
    ], edges: [...f.workflow.edges,
      { id: 'a-second', sourceNodeId: 'second', sourceHandle: 'text', targetNodeId: node.id, targetHandle: 'prompt', order: 2 },
      { id: 'z-first', sourceNodeId: 'first', sourceHandle: 'text', targetNodeId: node.id, targetHandle: 'prompt', order: 0 },
      { id: 'extra-image-edge', sourceNodeId: 'image', sourceHandle: 'image', targetNodeId: node.id, targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: 'image', assetId: 'extra-image' } },
    ] }
    const prepared = (await f.service.prepare(workflow, node))!
    expect(prepared.snapshot.prompt.text).toBe('A bird\n\nFIRST context\n\nSECOND context')
    expect(prepared.preview.contextPrompt).toBe('FIRST context\n\nSECOND context')
    expect(prepared.snapshot.configuration).toMatchObject({ generationMode: 'reference', ratio: '9:16', resolution: '720p', duration: 8 })
    expect(prepared.snapshot.references.map(ref => ref.contentHash)).toEqual(['a'.repeat(64), 'b'.repeat(64)])
    expect(prepared.snapshot.references.map(ref => ref.source.kind === 'workbench_content' ? ref.source.contentId : '')).toEqual(['content', 'extra-image-content'])
    await prepared.accept()
    f.setDocument({ ...document, cells: document.cells.map((cell, index) => index === 0 ? { ...cell, value: { kind: 'text', text: 'Changed after submission' } } : cell) })
    const stored = [...f.records.values()][0]!.snapshot as { graph: typeof prepared.snapshot }
    expect(stored.graph.prompt).toEqual(prepared.snapshot.prompt)
    expect(stored.graph.configuration).toEqual(prepared.snapshot.configuration)
    expect(await f.service.validateRun(run, prepared.snapshot)).toBe(true)
  })
  it('shows the row and additional context before selecting a model while preventing submission', async () => {
    const f = fixture(false), node = video()
    delete node.data.modelConfigId
    f.resolveCapability.mockResolvedValue(undefined)
    const bindings = new CanvasGenerationBindingResolver({ queries: { getRun: async () => undefined, getArtifacts: async () => [], getSelection: async () => undefined } })
    f.service.registerAdditionalReferences(createStoryboardAdditionalReferenceResolver(bindings, vi.fn()))
    const workflow: WorkflowDocument = { ...f.workflow, nodes: [source, node, { id: 'context', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Context', text: 'Latest extra text' } }], edges: [...f.workflow.edges,
      { id: 'context-edge', sourceNodeId: 'context', sourceHandle: 'text', targetNodeId: node.id, targetHandle: 'prompt', order: 0 }] }
    const preview = (await f.service.compileWorkflowShot(workflow, node, 'book', 'row')).compiled.preview
    expect(preview.prompt).toBe('A bird\n\nLatest extra text')
    expect(preview.state).toBe('unconfigured')
    await expect(f.service.prepare(workflow, node)).rejects.toBeDefined()
  })
  it('appends context once after an explicit row prompt edit and includes the appendix in the accepted identity', async () => {
    const f = fixture(false), node = video()
    node.data.storyboardInput = { ...node.data.storyboardInput!, overrides: { prompt: { mode: 'replace', text: 'Edited row prompt' } } }
    const contexts = [{ sourceNodeId: 'text', contentIdentity: 'selected-text', text: 'Connected context' }]
    const first = await f.service.compileLive(node, 'book', 'row', [], contexts)
    expect(first.preview.prompt).toBe('Edited row prompt\n\nConnected context')
    const second = await f.service.compileLive(node, 'book', 'row', [], [{ ...contexts[0]!, text: 'Changed context' }])
    expect(second.preview.prompt).toBe('Edited row prompt\n\nChanged context')
    expect(second.preview.semanticHash).not.toBe(first.preview.semanticHash)
    node.data.storyboardInput = { ...node.data.storyboardInput!, overrides: { prompt: { mode: 'replace', text: 'Edited row prompt', contextEdit: { sourceText: 'Connected context', text: 'Context edited in the target' } } } }
    const edited = await f.service.compileLive(node, 'book', 'row', [], contexts)
    expect(edited.preview.prompt).toBe('Edited row prompt\n\nContext edited in the target')
    const changedSource = await f.service.compileLive(node, 'book', 'row', [], [{ ...contexts[0]!, text: 'Changed context' }])
    expect(changedSource.preview.prompt).toBe('Edited row prompt\n\nChanged context')
    node.data.storyboardInput = { ...node.data.storyboardInput!, overrides: { prompt: { mode: 'replace',
      text: 'Edited row and Connected context', contextEdit: { sourceText: 'Connected context', text: '' } } } }
    const wholeEdit = await f.service.compileLive(node, 'book', 'row', [], contexts)
    expect(wholeEdit.preview.prompt).toBe('Edited row and Connected context')
  })
  it('freezes ordinary extra Canvas references in the graph without adding them to the source book snapshot',async()=>{
    const f=fixture(),node=video()
    node.data.operationReferenceAssets=[{assetId:'extra',name:'Extra',assetUrl:'managed://extra',status:'Active',namespace:'hoodmagic',mediaType:'Image'}]
    const extra: import('@hoodmagic/video-core').GenerationInputSnapshot['references'][number]={sourceNodeId:'video',sourcePortId:'image',targetPortId:'referenceImages',source:{kind:'asset' as const,assetId:'extra'},origin:'uploaded_asset' as const,mediaKind:'image' as const,contentIdentity:'sha256:'+'b'.repeat(64),contentHash:'b'.repeat(64),role:'reference_image',order:0,assetId:'extra'}
    const original={contentId:'extra-content',sha256:'b'.repeat(64),mediaKind:'image' as const,mimeType:'image/png',sizeBytes:12}; const resolve=vi.fn(async()=>({references:[extra],validation:[{role:'reference_image',original:{mediaKind:'image' as const}}],freeze:async()=>[{role:'reference_image',original}]}))
    f.service.registerAdditionalReferences(resolve)
    const graph={...f.workflow,nodes:[source,node]}
    const prepared=await f.service.prepare(graph,node)
    expect(resolve).toHaveBeenCalledOnce()
    expect(prepared!.snapshot.references).toHaveLength(2)
    expect(prepared!.snapshot.references[0]!.source.kind).toBe('workbench_content')
    expect(prepared!.snapshot.references[1]).toMatchObject({source:{kind:'workbench_content',contentId:'extra-content'},contentHash:'b'.repeat(64),order:1})
    await prepared!.accept()
    const stored=[...f.records.values()][0]!
    expect(stored.contentIds).toEqual(['content','extra-content'])
    expect((stored.snapshot as {compiled:{references:unknown[]}}).compiled.references).toHaveLength(1)
    expect(await f.service.validateRun(run,prepared!.snapshot)).toBe(true)
    const tampered=structuredClone(prepared!.snapshot);(tampered.references[1]!.source as {contentId:string}).contentId='other'
    expect(await f.service.validateRun(run,tampered)).toBe(false)
    const kept={...prepared!.node,data:{...prepared!.node.data,storyboardInput:{overrides:{},retainedSnapshotId:prepared!.snapshot.storyboard!.snapshotId}}}
    const retained=await f.service.prepare({...graph,nodes:[source,kept],edges:[]},kept)
    expect(retained!.snapshot.references).toEqual(prepared!.snapshot.references)
  })
  it('maps every ordinary secondary parameter through Main instead of silently resetting it',async()=>{
    const f=fixture(),node=video();node.data.watermark=true;node.data.returnLastFrame=true;node.data.enableWebSearch=true;node.data.minimax={promptExpansionMode:'quality'}
    const prepared=await f.service.prepare({...f.workflow,nodes:[source,node]},node)
    expect(prepared!.snapshot.configuration).toMatchObject({watermark:true,returnLastFrame:true,enableWebSearch:true,minimax:{promptExpansionMode:'quality'}})
    expect(prepared!.node.data).toMatchObject({watermark:true,returnLastFrame:true,enableWebSearch:true,minimax:{promptExpansionMode:'quality'}})
  })
  it('never uses a hidden book or stale override model when the target model is empty',async()=>{
    const f=fixture(),target=video();delete target.data.modelConfigId
    target.data.storyboardInput={...target.data.storyboardInput!,overrides:{configuration:{modelConfigId:'hidden-model',mode:'text_only'}}}
    const compiled=await f.service.compileLive(target,'book','row')
    expect(compiled.preview.state).toBe('unconfigured')
    expect(compiled.preview.configuration).toMatchObject({modelConfigId:null,mode:'reference'})
    expect(f.writes).not.toHaveBeenCalled()
  })
  it('rebinds imported retained input only after explicit current model choice and never reads the live row', async () => {
    const f = fixture(true), prepared = await f.service.prepare(f.workflow, video())
    await prepared!.accept()
    const sourceId = prepared!.snapshot.storyboard!.snapshotId
    const record = structuredClone(f.records.get(sourceId)!)
    const stored = record.snapshot as { foreignHistory?: boolean; compiled: { preview: { configuration: Record<string, unknown> } }; canvasOwner: Record<string, unknown> }
    stored.foreignHistory = true
    delete stored.compiled.preview.configuration.modelConfigId
    delete stored.canvasOwner.modelConfigId
    f.records.set(sourceId, record)
    const retained = { ...video(), data: { ...prepared!.node.data, storyboardInput: { overrides: {}, retainedSnapshotId: sourceId, localDraft: local } } }
    const workflow = { ...f.workflow, revision: 9, nodes: [retained], edges: [] }
    const commands = new CanvasStoryboardCommandService({ inputs: f.service, workflows: { getWorkflow: async () => workflow } as never, resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace })
    const before = structuredClone(record)
    expect(await commands.previewCanvasStoryboardInput({ workflowId: workflow.id, nodeId: retained.id })).toMatchObject({ state: 'unconfigured', requiresModelRebind: true })
    await expect(f.service.prepare(workflow, retained)).rejects.toMatchObject({ code: 'imported_model_rebind_required' })
    retained.data.storyboardInput.overrides = { configuration: { modelConfigId: 'model' } }
    f.get.mockRejectedValue(Error('Live document deleted, must not be read'))
    f.setDocument({ ...f.document, book: { ...f.document.book, defaultsRevision: 99, deletedAt: 'now' } })
    const callsBefore = f.get.mock.calls.length
    const rebound = await f.service.prepare(workflow, retained)
    expect(rebound!.preview).toMatchObject({ state: 'ready', prompt: 'A bird' })
    expect(rebound!.snapshot.references[0]).toMatchObject({ contentHash: 'a'.repeat(64) })
    expect(f.get.mock.calls).toHaveLength(callsBefore)
    expect(f.writes).toHaveBeenCalledOnce()
    expect(await commands.previewCanvasStoryboardInput({ workflowId: workflow.id, nodeId: retained.id })).toMatchObject({ state: 'ready', requiresModelRebind: true })
    expect(f.writes).toHaveBeenCalledOnce()
    await rebound!.accept()
    expect(f.records.get(sourceId)).toEqual(before)
    expect(f.writes.mock.calls[1]![0]).toMatchObject({ sourceSnapshotId: sourceId, snapshot: { historySource: { snapshotId: sourceId } } })
    expect(f.records.size).toBe(2)
    expect(await f.service.validateRun(run, rebound!.snapshot)).toBe(true)
    f.original.mockResolvedValue(undefined)
    await expect(rebound!.accept()).rejects.toMatchObject({ code: 'storyboard_original_unavailable' })
  })

  it('keeps structured stable mentions through the Main-authored factory and forbids extra imported overrides', async () => {
    const f = fixture(true)
    f.setDocument({ ...f.document, cells: f.document.cells.map((cell, index) => index === 0 ? { ...cell, value: { kind: 'text', text: 'Follow ' + storyboardMentionMarker('slot') } } : cell) })
    const prepared = await f.service.prepare(f.workflow, video())
    expect(prepared!.snapshot.prompt.text).toContain('@图片1')
    expect(prepared!.snapshot.prompt.mentions).toEqual([expect.objectContaining({ bindingId: storyboardMentionBindingId('slot'), sourceNodeId: 'source', contentHash: 'a'.repeat(64) })])
    expect(prepared!.snapshot.references[0]).toMatchObject({ bindingId: storyboardMentionBindingId('slot'), bindingMode: 'direct' })
    await prepared!.accept()
    const id = prepared!.snapshot.storyboard!.snapshotId, record = f.records.get(id)!
    f.records.set(id, { ...record, snapshot: { ...(record.snapshot as object), foreignHistory: true } })
    const retained = { ...video(), data: { ...prepared!.node.data, storyboardInput: { overrides: { configuration: { modelConfigId: 'model', seed: 12 } }, retainedSnapshotId: id } } }
    await expect(f.service.prepare({ ...f.workflow, nodes: [retained], edges: [] }, retained)).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it.each(['missing-model', 'changed-model', 'missing-original'] as const)('revalidates a native retained preview after %s without rewriting history', async (change) => {
    const f = fixture(true)
    const prepared = await f.service.prepare(f.workflow, video())
    await prepared!.accept()
    const snapshotId = prepared!.snapshot.storyboard!.snapshotId
    const retained = { ...video(), data: { ...prepared!.node.data, storyboardInput: { overrides: {}, retainedSnapshotId: snapshotId, localDraft: local } } }
    const workflow = { ...f.workflow, nodes: [retained], edges: [] }
    const commands = new CanvasStoryboardCommandService({
      inputs: f.service,
      workflows: { getWorkflow: async () => workflow } as never,
      resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace,
    })
    const stored = structuredClone(f.records.get(snapshotId))
    expect((await commands.previewCanvasStoryboardInput({ workflowId: workflow.id, nodeId: retained.id })).state).toBe('ready')
    if (change === 'missing-model') f.resolveCapability.mockResolvedValue(undefined)
    else if (change === 'changed-model') f.resolveCapability.mockResolvedValue({ ...capability, modelId: 'changed-model' })
    else f.original.mockResolvedValue(undefined)
    const preview = await commands.previewCanvasStoryboardInput({ workflowId: workflow.id, nodeId: retained.id })
    expect(preview.state).toBe(change === 'missing-original' ? 'missing' : 'unconfigured')
    expect(preview.diagnostics).toContainEqual(expect.objectContaining({ code: change === 'missing-original' ? 'storyboard_original_unavailable' : 'model_unconfigured', severity: 'error' }))
    expect(f.records.get(snapshotId)).toEqual(stored)
    expect(f.writes).toHaveBeenCalledOnce()
  })

  it('compiles the real source directly and freezes original hashes under the existing Canvas owner', async () => {
    const f = fixture(true),
      node = video()
    node.data.storyboardInput = {
      ...node.data.storyboardInput!,
      overrides: { configuration: { generateAudio: false, seed: 0 }, prompt: { mode: 'append', text: 'Override' } },
    }
    const prepared = await f.service.prepare(f.workflow, node)
    expect(prepared?.snapshot).toMatchObject({
      workflowId: 'workflow',
      targetNodeId: 'video',
      storyboard: { bookId: 'book', rowId: 'row' },
      prompt: { text: 'A bird\n\nOverride' },
      configuration: { generateAudio: false, seed: 0 },
    })
    expect(prepared?.snapshot.references[0]).toMatchObject({
      source: { kind: 'workbench_content', contentId: 'content', bookId: 'book', rowId: 'row', ownerNodeId: 'video' },
      contentHash: 'a'.repeat(64),
    })
    expect(f.writes).not.toHaveBeenCalled()
    await prepared!.accept()
    expect(f.writes).toHaveBeenCalledOnce()
    expect(await f.service.validateRun(run, prepared!.snapshot)).toBe(true)
    expect(await f.service.validateRun({ ...run, nodeId: 'other' }, prepared!.snapshot)).toBe(false)
    expect(
      await f.service.validateRun(run, {
        ...prepared!.snapshot,
        prompt: { ...prepared!.snapshot.prompt, text: 'forged' },
      }),
    ).toBe(false)
    expect(
      await f.service.validateRun({ ...run, owner: { kind: 'storyboard_cell' } as never }, prepared!.snapshot),
    ).toBe(false)
    expect(f.document.book.defaults.configuration.seed).toBe(9)
  })
  it('does not accept a storyboard run when its catalog binding lacks product admission', async () => {
    const f = fixture(true)
    const { videoOperations: _operations, ...unreviewed } = capability
    f.resolveCapability.mockResolvedValue(unreviewed)
    const preflight = new CanvasGenerationPreflightService({
      storyboard: f.service,
      getWorkflow: async () => f.workflow,
      resolveCatalogCapability: async () => unreviewed,
      bindings: { resolve: vi.fn() } as never,
    })
    const host = { startCanvas: vi.fn(async () => run) }
    const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
    await expect(application.start({ commandId: 'denied', workflowId: 'workflow', nodeId: 'video', expectedWorkflowRevision: 4 }))
      .rejects.toMatchObject({ code: 'invalid_request', diagnostics: [{ path: 'nodes.video.data.generationMode' }] })
    expect(host.startCanvas).not.toHaveBeenCalled()
    expect(f.records.size).toBe(0)
  })
  it('reuses the actual preflight, factory and shared Canvas start boundary with no provider call', async () => {
    const f = fixture(true),
      ordinaryBindings = vi.fn(() => {
        throw Error('must not resolve shot as media')
      })
    const preflight = new CanvasGenerationPreflightService({
      storyboard: f.service,
      getWorkflow: async () => f.workflow,
      resolveCatalogCapability: async () => capability,
      bindings: { resolve: ordinaryBindings } as never,
    })
    const host = {
      startCanvas: vi.fn(async (command: StartGenerationCommand) => {
        expect(f.records.size).toBe(1)
        assertCanvasStartCommand(command, f.workflow)
        expect(await f.service.validateRun(run, command.graphSnapshot as never)).toBe(true)
        expect(command.owner).toMatchObject({ kind: 'canvas', workflowId: 'workflow', nodeId: 'video' })
        expect(command.graphSnapshot?.storyboard).toMatchObject({ bookId: 'book', rowId: 'row' })
        return run
      }),
    }
    const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
    const request = { commandId: 'generate', workflowId: 'workflow', nodeId: 'video', expectedWorkflowRevision: 4 }
    await expect(application.start(request)).resolves.toBe(run)
    await application.start(request)
    expect(host.startCanvas).toHaveBeenCalledOnce()
    expect(ordinaryBindings).not.toHaveBeenCalled()
  })
  it('rechecks accepted source revisions before the shared host may accept a run', async () => {
    const f = fixture(),
      prepared = await f.service.prepare(f.workflow, video())
    f.setDocument({ ...f.document, book: { ...f.document.book, defaultsRevision: 2 } })
    const host = { startCanvas: vi.fn(async () => run) }
    const preflight = {
      preflight: async () => ({
        ok: true,
        workflow: f.workflow,
        node: prepared!.node,
        capability,
        snapshot: prepared!.snapshot,
        acceptStoryboardSnapshot: prepared!.accept,
        diagnostics: [],
      }),
    }
    const application = new CanvasGenerationApplicationService({ preflight: preflight as never, generationHost: host })
    await expect(
      application.start({ commandId: 'race', workflowId: 'workflow', nodeId: 'video', expectedWorkflowRevision: 4 }),
    ).rejects.toMatchObject({ code: 'storyboard_revision_conflict' })
    expect(host.startCanvas).not.toHaveBeenCalled()
  })
  it('retains an immutable recipe independent of later edits and deletion, but not in another owner', async () => {
    const f = fixture(true),
      prepared = await f.service.prepare(f.workflow, video())
    await prepared!.accept()
    const retained = {
      ...video(),
      data: {
        ...prepared!.node.data,
        storyboardInput: {
          overrides: {},
          retainedSnapshotId: prepared!.snapshot.storyboard!.snapshotId,
          localDraft: local,
        },
      },
    }
    f.setDocument({ ...f.document, book: { ...f.document.book, deletedAt: 'now', defaults: { configuration: {} } } })
    const graph = { ...f.workflow, revision: 5, nodes: [retained], edges: [] }
    const result = await f.service.prepare(graph, retained)
    expect(result?.snapshot.prompt.text).toBe('A bird')
    expect(result?.snapshot.workflowRevision).toBe(5)
    expect(await f.service.validateRun(run, result!.snapshot)).toBe(true)
    await expect(f.service.prepare({ ...graph, id: 'other' }, retained)).rejects.toMatchObject({
      code: 'snapshot_mismatch',
    })
  })
  it('fails closed for missing rows, orphaned input and incompatible mixed edges', async () => {
    const f = fixture()
    f.setDocument({ ...f.document, rows: [] })
    await expect(f.service.prepare(f.workflow, video())).rejects.toThrow()
    await expect(f.service.prepare({ ...f.workflow, edges: [] }, video())).rejects.toMatchObject({
      code: 'storyboard_source_missing',
    })
    const mixed = {
      ...f.workflow,
      edges: [
        ...f.workflow.edges,
        {
          id: 'mixed',
          sourceNodeId: 'source',
          sourceHandle: 'text' as const,
          targetNodeId: 'video',
          targetHandle: 'prompt' as const,
          order: 1,
        },
      ],
    }
    await expect(f.service.prepare(mixed, video())).rejects.toMatchObject({ code: 'storyboard_input_conflict' })
  })
  it.each(['edit', 'extend'] as const)(
    'ignores retired %s mode overrides for new live reference bindings',
    async (mode) => {
      const f = fixture(),
        node = video()
      node.data.storyboardInput = { ...node.data.storyboardInput!, overrides: { configuration: { mode } } }
      const prepared = await f.service.prepare(f.workflow, node)
      expect(prepared?.snapshot.configuration.generationMode).toBe('reference')
      expect(f.writes).not.toHaveBeenCalled()
    },
  )
  it('does not silently substitute missing explicit parameters or rebind foreign frozen history', async () => {
    const f = fixture(),
      node = video()
    node.data.storyboardInput = {
      ...node.data.storyboardInput!,
      overrides: { disabledParameters: ['durationSeconds'] },
    }
    await expect(f.service.prepare(f.workflow, node)).rejects.toMatchObject({ code: 'invalid_graph' })
    expect(f.writes).not.toHaveBeenCalled()
    const prepared = await f.service.prepare(f.workflow, video())
    await prepared!.accept()
    const record = f.records.get(prepared!.snapshot.storyboard!.snapshotId)!
    f.records.set(record.snapshotId, { ...record, snapshot: { ...(record.snapshot as object), foreignHistory: true } })
    const retained = {
      ...video(),
      data: {
        ...prepared!.node.data,
        storyboardInput: { overrides: {}, retainedSnapshotId: record.snapshotId, localDraft: local },
      },
    }
    await expect(f.service.prepare({ ...f.workflow, nodes: [retained], edges: [] }, retained)).rejects.toMatchObject({
      code: 'imported_model_rebind_required',
    })
    expect(f.writes).toHaveBeenCalledOnce()
  })
  it('offers two explicit detach modes, each as one atomic nodes-and-edges command', async () => {
    for (const mode of ['restore_local', 'retain_effective'] as const) {
      const f = fixture(),
        applyCanvasCommand = vi.fn(async (_command: CanvasCommandEnvelope) => ({ graphRevision: 5 }))
      const commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: { getWorkflow: async () => f.workflow, applyCanvasCommand } as never,
        resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace,
      })
      await commands.detachStoryboardInput({
        commandId: 'detach-' + mode,
        workflowId: 'workflow',
        nodeId: 'video',
        expectedGraphRevision: 4,
        mode,
      })
      expect(applyCanvasCommand).toHaveBeenCalledOnce()
      const operations = (
        applyCanvasCommand.mock.calls[0]![0] as {
          operations: readonly { type: string; nodes?: readonly WorkflowVideoGenerationNode[] }[]
        }
      ).operations
      expect(operations.map((op) => op.type)).toEqual(['disconnect_edges', 'replace_nodes'])
      const replacement = operations[1]!.nodes![0]!
      if (mode === 'restore_local') {
        expect(replacement.data).toEqual(local)
        expect(f.records.size).toBe(0)
      } else {
        expect(replacement.data.prompt).toBe('A bird')
        expect(replacement.data.storyboardInput?.retainedSnapshotId).toBeTruthy()
        expect(f.records.size).toBe(1)
      }
    }
  })

  it('offers only exact-owner accepted history with intact originals and requires explicit selection when the source is missing', async () => {
    const f = fixture(true),
      prepared = await f.service.prepare(f.workflow, video())
    await prepared!.accept()
    const snapshotId = prepared!.snapshot.storyboard!.snapshotId
    const accepted = {
      ...run,
      acceptedAt: '2026-10-16T00:00:00.000Z',
      graphSnapshot: prepared!.snapshot,
    } as GenerationRun
    const wrong = { ...accepted, id: 'wrong', nodeId: 'another' }
    const runs = new Map([
      [accepted.id, accepted],
      [wrong.id, wrong],
    ])
    const listNodeRuns = vi.fn(async () => ({ items: [wrong, accepted] }))
    const applyCanvasCommand = vi.fn(async (_command: CanvasCommandEnvelope) => ({ graphRevision: 5 }))
    const commands = new CanvasStoryboardCommandService({
      inputs: f.service,
      queries: { listNodeRuns, getRun: async (id) => runs.get(id) },
      workflows: { getWorkflow: async () => f.workflow, applyCanvasCommand } as never,
      resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace,
    })
    f.setDocument({ ...f.document, book: { ...f.document.book, deletedAt: 'now' } })
    const summaries = await commands.listCanvasStoryboardSnapshots({ workflowId: 'workflow', nodeId: 'video' })
    expect(summaries).toEqual([
      {
        snapshotId,
        bookId: 'book',
        rowId: 'row',
        semanticHash: prepared!.snapshot.storyboard!.semanticHash,
        createdAt: accepted.acceptedAt,
        promptSummary: 'A bird',
      },
    ])
    expect(listNodeRuns).toHaveBeenCalledWith('workflow', 'video', undefined)
    const request = {
      commandId: 'history-retain',
      workflowId: 'workflow',
      nodeId: 'video',
      expectedGraphRevision: 4,
      mode: 'retain_effective' as const,
    }
    await expect(commands.detachStoryboardInput(request)).rejects.toThrow()
    expect(applyCanvasCommand).not.toHaveBeenCalled()
    await expect(commands.detachStoryboardInput({ ...request, snapshotId: 'forged' })).rejects.toMatchObject({
      code: 'snapshot_mismatch',
    })
    await commands.detachStoryboardInput({ ...request, snapshotId })
    expect(applyCanvasCommand).toHaveBeenCalledOnce()
    const replacement = applyCanvasCommand.mock.calls[0]![0].operations.find((op) => op.type === 'replace_nodes')
    expect(replacement?.type === 'replace_nodes' && replacement.nodes[0]).toMatchObject({
      data: { prompt: 'A bird', storyboardInput: { retainedSnapshotId: snapshotId, localDraft: local } },
    })
    expect(f.writes).toHaveBeenCalledOnce()
    f.original.mockResolvedValue(undefined)
    expect(await commands.listCanvasStoryboardSnapshots({ workflowId: 'workflow', nodeId: 'video' })).toEqual([])
    await expect(
      commands.detachStoryboardInput({ ...request, commandId: 'missing-original', snapshotId }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
    expect(applyCanvasCommand).toHaveBeenCalledOnce()
  })

  it('rejects forged retained snapshot identities on read-only previews', async () => {
    const f = fixture(),
      node = { ...video(), data: { ...local, storyboardInput: { overrides: {}, retainedSnapshotId: 'foreign' } } }
    const commands = new CanvasStoryboardCommandService({
      inputs: f.service,
      workflows: {
        getWorkflow: async () => ({ ...f.workflow, nodes: [node], edges: [] }),
        applyCanvasCommand: vi.fn(),
      } as never,
      resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace,
    })
    await expect(
      commands.previewCanvasStoryboardInput({ workflowId: 'workflow', nodeId: 'video' }),
    ).rejects.toMatchObject({ code: 'snapshot_mismatch' })
  })
})

describe('Storyboard commands with the durable Canvas repository', () => {
  it.each(['canvas', 'legacy-storyboard-owner'])('publishes real nodes and exact remapped edges once, survives restart and rejects command payload substitution (owner=%s)', async workflowOwnerId => {
    const root = resolve(process.cwd(), '../../tmp/creative-runtime/storyboard-native')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'canvas-'))
    try {
      const f = fixture(),
        repository = new WorkflowRepository({ dataDirectory: directory })
      const workflow = await repository.getPrimaryWorkflow(workflowOwnerId)
      const resolve = async () => ({ workspaceItemId: 'canvas', workflowId: workflow.id, workflowOwnerId })
      let commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: repository,
        resolveCanvasWorkspace: resolve,
        defaultVideoModelConfigId: async () => 'model',
      })
      const request = {
        commandId: 'add-shot',
        bookId: 'book',
        workspaceItemId: 'canvas',
        expectedGraphRevision: workflow.revision,
        rowIds: ['row'],
        createVideoNodes: true,
      }
      const first = await commands.addStoryboardToCanvas(request)
      expect(first.workflowId).toBe(workflow.id)
      expect(first.createdVideoNodeIds).toHaveLength(1)
      const saved = await repository.getWorkflow(workflow.id),
        edge = saved.edges.find((edge) => edge.targetNodeId === first.createdVideoNodeIds[0])
      expect(edge).toMatchObject({
        sourceNodeId: first.nodeId,
        sourceHandle: 'shot:row',
        targetHandle: 'shotInput',
        binding: { mode: 'storyboard_row', sourceNodeId: first.nodeId, bookId: 'book', rowId: 'row' },
      })
      expect(saved.nodes.filter((node) => node.type === 'storyboard_source')).toHaveLength(1)
      expect(saved.projectId).toBe(workflowOwnerId)
      f.setDocument({ ...f.document, book: { ...f.document.book, deletedAt: 'now' } })
      commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: new WorkflowRepository({ dataDirectory: directory }),
        resolveCanvasWorkspace: resolve,
        defaultVideoModelConfigId: async () => 'changed-default-after-restart',
      })
      await expect(commands.addStoryboardToCanvas(request)).resolves.toEqual(first)
      await expect(commands.addStoryboardToCanvas({ ...request, rowIds: ['another-row'] })).rejects.toThrow()
      expect((await repository.getWorkflow(workflow.id)).revision).toBe(first.graphRevision)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
  it('persists both detach modes and replays only the identical receipt after restart', async () => {
    const root = resolve(process.cwd(), '../../tmp/creative-runtime/storyboard-native')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'detach-'))
    try {
      const f = fixture(),
        repository = new WorkflowRepository({ dataDirectory: directory })
      let workflow = await repository.getPrimaryWorkflow('canvas')
      const resolve = async () => ({ workspaceItemId: 'canvas', workflowId: workflow.id, workflowOwnerId: workflow.projectId })
      let commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: repository,
        resolveCanvasWorkspace: resolve,
        defaultVideoModelConfigId: async () => 'model',
      })
      const added = await commands.addStoryboardToCanvas({
        commandId: 'add',
        bookId: 'book',
        workspaceItemId: 'canvas',
        expectedGraphRevision: workflow.revision,
        rowIds: ['row'],
        createVideoNodes: true,
      })
      const request = {
        commandId: 'retain',
        workflowId: workflow.id,
        nodeId: added.createdVideoNodeIds[0]!,
        expectedGraphRevision: added.graphRevision,
        mode: 'retain_effective' as const,
      }
      const retained = await commands.detachStoryboardInput(request)
      workflow = await repository.getWorkflow(workflow.id)
      expect(workflow.edges.filter((edge) => edge.targetNodeId === request.nodeId)).toHaveLength(0)
      const target = workflow.nodes.find((node) => node.id === request.nodeId) as WorkflowVideoGenerationNode
      expect(target.data.storyboardInput?.retainedSnapshotId).toBeTruthy()
      commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: new WorkflowRepository({ dataDirectory: directory }),
        resolveCanvasWorkspace: resolve,
      })
      await expect(commands.detachStoryboardInput(request)).resolves.toEqual(retained)
      await expect(commands.detachStoryboardInput({ ...request, mode: 'restore_local' })).rejects.toMatchObject({
        code: 'command_conflict',
      })
      const restored = await commands.detachStoryboardInput({
        ...request,
        commandId: 'restore',
        expectedGraphRevision: workflow.revision,
        mode: 'restore_local',
      })
      const restoredGraph = await repository.getWorkflow(workflow.id)
      expect(restoredGraph.revision).toBe(restored.graphRevision)
      expect(
        (restoredGraph.nodes.find((node) => node.id === request.nodeId) as WorkflowVideoGenerationNode).data
          .storyboardInput,
      ).toBeUndefined()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('clears inputs after ordinary disconnection or source deletion, supports exact undo and never deletes the book', async () => {
    const root = resolve(process.cwd(), '../../tmp/creative-runtime/storyboard-native')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'delete-'))
    try {
      const f = fixture(),
        repository = new WorkflowRepository({
          dataDirectory: directory,
          frameInputValidation: {
            validateStoryboardReference: async () => {},
            getRun: async () => undefined,
            getArtifacts: async () => [],
            getAsset: async () => undefined,
            verifyAssetIdentity: async () => undefined,
            verifyArtifactIdentity: async () => undefined,
          },
        })
      const initial = await repository.getPrimaryWorkflow('canvas')
      const commands = new CanvasStoryboardCommandService({
        inputs: f.service,
        workflows: repository,
        resolveCanvasWorkspace: async () => ({ workspaceItemId: 'canvas', workflowId: initial.id, workflowOwnerId: initial.projectId }),
      })
      const added = await commands.addStoryboardToCanvas({
        commandId: 'add-delete-case',
        bookId: 'book',
        workspaceItemId: 'canvas',
        expectedGraphRevision: initial.revision,
        rowIds: ['row'],
        createVideoNodes: true,
      })
      const connected = await repository.getWorkflow(initial.id)
      const disconnect = [{ type: 'disconnect_edges' as const, edgeIds: connected.edges.filter(edge => edge.sourceNodeId === added.nodeId).map(edge => edge.id) }]
      const disconnected = await repository.applyCanvasCommand({
          commandId: 'implicit-edge-delete',
          workflowId: initial.id,
          expectedGraphRevision: added.graphRevision,
          operations: disconnect,
        })
      const cleared = disconnected.workflow.nodes.find(node => node.id === added.createdVideoNodeIds[0]) as WorkflowVideoGenerationNode
      expect(cleared.data.storyboardInput).toBeUndefined()
      expect(cleared.data.prompt).toBe('')
      await expect(f.service.prepare(disconnected.workflow, cleared)).resolves.toBeUndefined()
      const reconnected = await repository.applyCanvasCommand({ commandId: 'undo-edge-delete', workflowId: initial.id,
        expectedGraphRevision: disconnected.graphRevision, operations: invertCanvasOperations(connected, disconnect) })
      const sourceDelete = [{ type: 'remove_nodes' as const, nodeIds: [added.nodeId] }]
      const sourceDeleted = await repository.applyCanvasCommand({
        commandId: 'source-delete',
        workflowId: initial.id,
        expectedGraphRevision: reconnected.graphRevision,
        operations: sourceDelete,
      })
      const missing = sourceDeleted.workflow.nodes.find(
        (node) => node.id === added.createdVideoNodeIds[0],
      ) as WorkflowVideoGenerationNode
      expect(missing.data.storyboardInput).toBeUndefined()
      expect(missing.data.prompt).toBe('')
      await expect(f.service.prepare(sourceDeleted.workflow, missing)).resolves.toBeUndefined()
      const undone = await repository.applyCanvasCommand({
        commandId: 'undo-source-delete',
        workflowId: initial.id,
        expectedGraphRevision: sourceDeleted.graphRevision,
        operations: invertCanvasOperations(connected, sourceDelete),
      })
      expect(undone.workflow.edges).toEqual(connected.edges)
      expect(undone.workflow.nodes).toEqual(connected.nodes)
      const deleted = await repository.applyCanvasCommand({
        commandId: 'target-delete',
        workflowId: initial.id,
        expectedGraphRevision: undone.graphRevision,
        operations: [{ type: 'remove_nodes', nodeIds: added.createdVideoNodeIds }],
      })
      expect(deleted.workflow.nodes.some((node) => node.id === added.nodeId)).toBe(true)
      expect(
        deleted.workflow.edges.filter((edge) => added.createdVideoNodeIds.includes(edge.targetNodeId)),
      ).toHaveLength(0)
      expect(deleted.workflow.nodes.some((node) => added.createdVideoNodeIds.includes(node.id))).toBe(false)
      expect(f.document.book.deletedAt).toBeUndefined()
      expect(f.records.size).toBe(0)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('does not permit renderer-authored paths or a workspace/workflow ownership mismatch', async () => {
    const f = fixture(),
      applyCanvasCommand = vi.fn()
    const commands = new CanvasStoryboardCommandService({
      inputs: f.service,
      workflows: { getWorkflow: async () => ({ ...f.workflow, projectId: 'different' }), applyCanvasCommand } as never,
      resolveCanvasWorkspace: f.service.d.resolveCanvasWorkspace,
    })
    const request = { commandId: 'add', bookId: 'book', workspaceItemId: 'canvas', expectedGraphRevision: 4 }
    await expect(commands.addStoryboardToCanvas(request)).rejects.toMatchObject({ code: 'canvas_owner_mismatch' })
    await expect(commands.addStoryboardToCanvas({ ...request, path: 'C:/private' } as never)).rejects.toMatchObject({
      code: 'invalid_request',
    })
    expect(applyCanvasCommand).not.toHaveBeenCalled()
  })
})
