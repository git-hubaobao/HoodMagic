import {
  createCanvasPrimaryWorkflow, reduceCanvasOperations, remapCanvasOperationNodeIdentities,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardShotPlanRequest } from '../../shared/creative/storyboardPlan'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import { canvasStoryboardTool, expandStoryboardInvocation } from '../creative/CanvasShotDelegation'
import { storyboardPlan } from './StoryboardPlanBridge'
import { createStoryboardShotPlan, prepareStoryboardBatch, undoStoryboardShotPlan, type StoryboardShotPlanPorts } from './StoryboardShotPlan'

vi.mock('../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: () => ({
    videoProductPolicy: { imageMax: 3, videoMax: 1 }, videoOperations: { reference: 'ready' },
  }),
}))

const scope = { type: 'storyboardPlan', projectId: 'project', sessionId: 'session', boardId: 'board', selectionRevision: 4 } as const
const command = {
  operationId: 'three-shots', boardId: scope.boardId, sourceNodeId: 'source', bookId: 'book',
  expectedGraphRevision: 7, expectedBookRevision: 5, modelConfigId: 'model',
  shots: [{ rowId: 'c' }, { rowId: 'a', referenceNodeIds: ['image'] }, { rowId: 'b' }],
} as const satisfies StoryboardShotPlanRequest
const conflict = 'storyboard_shot_plan_conflict'
const bookChanged = 'storyboard_shot_plan_book_changed'
const denied = { detail: { code: 'creative_object_scope_invalid' } }

function fixture() {
  const { projectId, sessionId, boardId } = scope
  const { bookId, modelConfigId }: StoryboardShotPlanRequest = command
  const graph = createCanvasPrimaryWorkflow('owner')
  graph.revision = command.expectedGraphRevision
  graph.nodes.push(
    { id: 'source', type: 'storyboard_source', position: { x: 0, y: 0 },
      data: { bookId, rowScope: { kind: 'selected', rowIds: ['a', 'b', 'c'] } } },
    { id: 'image', type: 'image_asset', position: { x: 0, y: 450 },
      data: { name: 'Reference', status: 'Active', namespace: 'public', assetUrl: 'asset:ref', assetId: 'ref' } },
  )
  const book = { bookId, revision: 5, title: 'Shots' }
  const rows = ['a', 'b', 'c', 'outside'].map((rowId, orderKey) => ({ bookId, rowId, orderKey, deletedAt: '' }))
  const task = { id: 'task', projectId, revision: 2, value: { workspaceItemId: boardId, phase: 'committed', taskKind: 'canvas', sessionId } }
  const selection = { projectId, revision: 4, value: { sessionId, boardId, workflowId: graph.id, taskId: task.id, taskRevision: task.revision } }
  const projects = {
    requireProject: async () => ({ id: projectId }), assertTask: async () => task,
    canvasWorkflowOwnerId: async () => 'owner', canvasWorkspaceItemId: async () => boardId,
    get: async (kind: string, id: string) => {
      if (kind === 'session' && id === sessionId) return { projectId, value: { role: 'primary', workspaceId: 'workspace' } }
      if (kind === 'workspace') return { projectId, id: 'workspace' }
      if (kind === 'settings' && id.startsWith('canvas-target-')) return selection
    },
    list: async (kind: string) => kind === 'task' ? [task] : kind === 'link'
      ? [{ projectId, value: { objectKind: 'storyboard', objectId: bookId, access: 'read' } }] : [],
  }
  const getBook = vi.fn(async () => ({ book, rows }))
  const media = {
    listRuntimeCatalog: async () => ({
      mediaModelConfigs: [{ id: modelConfigId, mediaKind: 'video', providerConnectionId: 'connection', upstreamModel: 'fixture' }],
      providerConnections: [{ id: 'connection', providerProfileId: 'fixture' }],
    }),
    listRendererGenerationRuntimeCatalog: async () => ({ models: [] }),
  }
  const history = { runNode: '', selectedNode: '' }
  const queries = {
    listNodeRuns: async (_workflow: string, id: string) => ({ items: id === history.runNode ? [{ id: 'run' }] : [] }),
    getSelection: async (_workflow: string, id: string) => id === history.selectedNode ? { artifactId: 'output' } : undefined,
  }

  // Keep the real reducer, permanent ID remap and fingerprint. Publish nothing
  // until the caller's under-lock guard succeeds, including on removal.
  const beforePublication = vi.fn<() => void>()
  let live: WorkflowDocument = graph
  const apply = vi.fn<StoryboardShotPlanPorts['workflows']['applyCanvasCommand']>(async (input, publication) => {
    expect(input.workflowId).toBe(live.id)
    expect(input.expectedGraphRevision).toBe(live.revision)
    const assignments = input.operations.flatMap(op => op.type === 'add_nodes'
      ? op.nodes.map((n, i) => ({ draftNodeId: n.id, permanentNodeId: `video-${i + 1}` })) : [])
    const reduced = reduceCanvasOperations(live, remapCanvasOperationNodeIdentities(input.operations, assignments))
    beforePublication()
    await publication?.preparePublication?.()
    const record = {
      commandId: input.commandId, payloadFingerprint: canvasCommandFingerprint(input), appliedAt: live.createdAt,
      graphRevision: live.revision + 1, nodeIdentityAssignments: assignments,
      changedNodeIds: [...reduced.changedNodeIds], changedEdgeIds: [...reduced.changedEdgeIds],
    }
    live = { ...reduced.workflow, revision: record.graphRevision, appliedCanvasCommands: [...(live.appliedCanvasCommands ?? []), record] }
    return { ...record, workflow: live, duplicate: false }
  })
  const ports: Parameters<typeof storyboardPlan>[1] = {
    projectId, projects: projects as unknown as Parameters<typeof storyboardPlan>[1]['projects'],
    workflows: { getWorkflow: async () => structuredClone(live), applyCanvasCommand: apply },
    core: {
      getStoryboardRuntime: () => ({ documents: { get: getBook } }), getMediaConfigurationV5Service: () => media,
    } as unknown as StoryboardShotPlanPorts['core'],
    host: { queries } as unknown as StoryboardShotPlanPorts['host'],
  }
  return { ports, live: () => live, apply, beforePublication, book, rows, getBook, selection, task, history }
}

type Fixture = ReturnType<typeof fixture>

describe('Canvas production storyboard expansion',()=>{
  it.each([1,3,5,12])('expands %i saved rows in requested order and resolves stable row IDs after reordering',async count=>{
    const f=fixture(), graph=f.live()
    const rows=Array.from({length:count},(_,i)=>({bookId:'book',rowId:'row-'+i,orderKey:i,deletedAt:''}))
    f.rows.splice(0,f.rows.length,...rows.slice().reverse())
    const shots=rows.map(({rowId})=>({rowId}))
    Object.assign(graph.nodes[0]!.data,{rowScope:{kind:'selected',rowIds:shots.map(s=>s.rowId)}})
    const {operationId,...input}=command
    const args={...input,shots,workflowId:graph.id}
    const worker={projectId:scope.projectId,sessionId:scope.sessionId,operationId,workItemId:'canvas-job'}
    const invocation={sessionId:'runtime',messageId:'input',callId:'call',toolName:canvasStoryboardTool.name,args}
    const expand=(patch={})=>expandStoryboardInvocation({...invocation,args:{...args,...patch}},worker,f.ports)
    const tool=await expand()
    expect(tool.toolName).toBe('canvas_apply')
    const added=tool.args.operations.flatMap(op=>op.type==='add_nodes'?op.nodes:[])
    expect(added).toHaveLength(count)
    expect(added.map(n=>n.type==='video_generation'&&n.data.storyboardInput?.source?.rowId)).toEqual(shots.map(s=>s.rowId))
    expect(added.at(-1)?.data).toMatchObject({label:'Shot '+String(count).padStart(2,'0')})
    const reduced=reduceCanvasOperations(graph,tool.args.operations)
    expect(reduced.workflow.edges).toHaveLength(count)
    await expect(expand({workflowId:'another'})).rejects.toThrow()
    await expect(expand({operationId:'spoof'})).rejects.toThrow()
    await expect(expand({shots:[shots[0],shots[0]]})).rejects.toThrow()
    await expect(expand({shots:[]})).rejects.toThrow()
    await expect(expand({shots:shots.slice(0,1)})).resolves.toMatchObject({args:{operations:[{nodes:[{type:'video_generation'}]},{edges:[{sourceNodeId:'source'}]}]}})
    f.book.revision++
    await expect(expand()).rejects.toThrow()
    expect(f.apply).not.toHaveBeenCalled()
  })
})

describe('prepareStoryboardBatch', () => {
  it('binds only the requested rows in shot order and pins the reference to the second draft without writing', async () => {
    const { ports, live, apply } = fixture()
    const batch = await prepareStoryboardBatch(command, ports)
    expect(batch).toEqual(await prepareStoryboardBatch(structuredClone(command), ports))
    const drafts = batch.operations.flatMap(op => op.type === 'add_nodes' ? op.nodes.map(n => n.id) : [])
    expect(new Set(drafts).size).toBe(3)
    expect(batch).toMatchObject({ workflowId: live().id, expectedGraphRevision: 7, operations: [
      { type: 'add_nodes', nodes: command.shots.map(({ rowId }) => ({ type: 'video_generation',
        data: { prompt: '', storyboardInput: { source: { bookId: 'book', rowId } } } })) },
      { type: 'connect_edges', edges: command.shots.map(({ rowId }, i) => ({ sourceNodeId: 'source',
        sourceHandle: `shot:${rowId}`, targetNodeId: drafts[i], binding: { mode: 'storyboard_row', rowId } })) },
      { type: 'connect_edges', edges: [{ sourceNodeId: 'image', targetNodeId: drafts[1], binding: { mode: 'asset', assetId: 'ref' } }] },
    ] })
    expect(apply).not.toHaveBeenCalled()
  })

  it.each([
    ['extra operation', { ...command, operations: [{ type: 'remove_nodes' }] }],
    ['forged binding', { ...command, shots: [{ rowId: 'c', binding: { mode: 'pinned' } }, command.shots[1], command.shots[2]] }],
    ['missing shot', { ...command, shots: command.shots.slice(1) }],
    ['duplicate row', { ...command, shots: [...command.shots.slice(1), command.shots[1]] }],
    ['duplicate reference', { ...command, shots: [{ rowId: 'c', referenceNodeIds: ['image', 'image'] }, ...command.shots.slice(1)] }],
  ] as const)('rejects %s before reading the book', async (_, request) => {
    const { ports, getBook, apply } = fixture()
    await expect(prepareStoryboardBatch(request, ports)).rejects.toThrow('storyboard_shot_plan_invalid')
    expect(getBook).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it.each<[string, (f: Fixture) => void, string]>([
    ['stale graph', f => { f.live().revision++ }, conflict],
    ['foreign graph owner', f => { f.live().projectId = 'other' }, conflict],
    ['wrong source book', f => { Object.assign(f.live().nodes[0]!.data, { bookId: 'another' }) }, conflict],
    ['stale book', f => { f.book.revision++ }, bookChanged],
    ['foreign row', f => { f.rows[1]!.bookId = 'another' }, bookChanged],
    ['deleted row', f => { f.rows[1]!.deletedAt = '2026-01-01' }, bookChanged],
    ['missing row', f => { f.rows.splice(1, 1) }, bookChanged],
  ])('rejects %s both in preview and direct create', async (_, change, error) => {
    const f = fixture()
    change(f)
    await expect(prepareStoryboardBatch(command, f.ports)).rejects.toThrow(error)
    await expect(createStoryboardShotPlan(command, f.ports)).rejects.toThrow(error)
    expect(f.apply).not.toHaveBeenCalled()
  })

  it.each([
    ['an existing row outside the source scope', { rowId: 'outside' }, conflict],
    ['the storyboard itself as an image', { rowId: 'c', referenceNodeIds: ['source'] }, 'storyboard_shot_plan_reference_invalid'],
  ] as const)('rejects %s', async (_, shot, error) => {
    const { ports, apply } = fixture()
    const request = { ...command, shots: [shot, ...command.shots.slice(1)] }
    await expect(prepareStoryboardBatch(request, ports)).rejects.toThrow(error)
    await expect(createStoryboardShotPlan(request, ports)).rejects.toThrow(error)
    expect(apply).not.toHaveBeenCalled()
  })
})

describe('storyboardPlan selection guard', () => {
  it('rejects an expired selection even when retrying a successful operation on the same board', async () => {
    const { ports, selection, apply } = fixture()
    const request = { ...scope, action: 'create', command } as const
    await expect(storyboardPlan(request, ports)).resolves.toMatchObject({ duplicate: false, current: true })
    selection.revision++
    await expect(storyboardPlan(request, ports)).rejects.toMatchObject(denied)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('rejects cross-board commands and extra bridge fields before materialization', async () => {
    const { ports, getBook, apply } = fixture()
    const request = { ...scope, action: 'create', command } as const
    const forged = { ...request, workflowId: 'foreign' }
    for (const input of [forged, { ...request, command: { ...command, boardId: 'other' } }]) {
      await expect(storyboardPlan(input, ports)).rejects.toThrow('Storyboard plan scope or revision changed')
    }
    expect(getBook).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
  })

  it('only lists live rows from the bound book within the source scope', async () => {
    const { ports, rows, apply } = fixture()
    rows[0]!.deletedAt = '2026-01-01'
    rows[1]!.bookId = 'another'
    await expect(storyboardPlan({ ...scope, action: 'list' }, ports)).resolves.toMatchObject({
      sources: [{ sourceNodeId: 'source', bookId: 'book', rowIds: ['c'] }],
    })
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not return choices if selection changes during listing', async () => {
    const { ports, selection, book, rows, getBook } = fixture()
    getBook.mockImplementationOnce(async () => { selection.revision++; return { book, rows } })
    await expect(storyboardPlan({ ...scope, action: 'list' }, ports)).rejects.toMatchObject(denied)
  })

  describe.each(['create', 'undo'] as const)('%s publication gate', action => {
    it('revalidates the saved workflow against the locked snapshot, without reentering the repository', async () => {
      const { ports, beforePublication, live, selection } = fixture()
      if (action === 'undo') await createStoryboardShotPlan(command, ports)
      const before = structuredClone(live())
      beforePublication.mockImplementationOnce(() => {
        selection.value.workflowId = 'another-workflow'
        vi.spyOn(ports.workflows, 'getWorkflow').mockRejectedValue(new Error('nested graph read'))
      })
      await expect(storyboardPlan({ ...scope, action, command }, ports)).rejects.toMatchObject(denied)
      expect(ports.workflows.getWorkflow).not.toHaveBeenCalled()
      expect(live()).toEqual(before)
    })

    it.each(['selection', 'task', 'book'] as const)('rejects a changed %s before publishing', async key => {
      const f = fixture()
      if (action === 'undo') await createStoryboardShotPlan(command, f.ports)
      const before = structuredClone(f.live())
      f.beforePublication.mockImplementationOnce(() => { f[key].revision++ })
      const result = storyboardPlan({ ...scope, action, command }, f.ports)
      if (key === 'book') await expect(result).rejects.toThrow(bookChanged)
      else await expect(result).rejects.toMatchObject(denied)
      expect(f.live()).toEqual(before)
    })
  })
})

describe('storyboard shot creation and local undo', () => {
  it('serializes simultaneous retries, removes only the three permanent IDs once and never recreates undone shots', async () => {
    const { ports, live, apply } = fixture()
    const initial = structuredClone(live())
    const create = () => createStoryboardShotPlan(command, ports)
    const undo = () => undoStoryboardShotPlan(command, ports)
    const [created, replay] = await Promise.all([create(), create()])
    expect(created).toMatchObject({ duplicate: false, current: true, graphRevision: 8, nodeIds: ['video-1', 'video-2', 'video-3'] })
    expect(replay).toEqual({ ...created, duplicate: true })
    expect(apply).toHaveBeenCalledTimes(1)
    const [removed, repeated] = await Promise.all([undo(), undo()])
    expect(removed).toEqual({ ...created, graphRevision: 9 })
    expect(repeated).toEqual({ ...removed, duplicate: true })
    expect(apply.mock.calls[1]![0].operations).toEqual([{ type: 'remove_nodes', nodeIds: created.nodeIds }])
    await expect(create()).resolves.toEqual({ ...created, duplicate: true, current: false })
    expect(live()).toMatchObject({ nodes: initial.nodes, edges: initial.edges, revision: 9 })
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('does not reuse the operation ID for a different ordered request or a forged assignment', async () => {
    const { ports, live, apply } = fixture()
    await expect(undoStoryboardShotPlan(command, ports)).rejects.toThrow(conflict)
    await createStoryboardShotPlan(command, ports)
    const rejectBoth = async (input: StoryboardShotPlanRequest) => {
      await expect(createStoryboardShotPlan(input, ports)).rejects.toThrow(conflict)
      await expect(undoStoryboardShotPlan(input, ports)).rejects.toThrow(conflict)
    }
    await rejectBoth({ ...command, shots: [...command.shots].reverse() })
    await rejectBoth({ ...command, shots: command.shots.map(({ rowId }) => ({ rowId })) })
    await rejectBoth({ ...command, modelConfigId: 'other' })
    await rejectBoth({ ...command, expectedBookRevision: 6 })
    const assignments = live().appliedCanvasCommands![0]!.nodeIdentityAssignments!
    assignments[1] = { ...assignments[1]!, permanentNodeId: assignments[0]!.permanentNodeId }
    await rejectBoth(command)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it.each(['run', 'selection'] as const)('blocks removal when the last shot gained a %s without a graph edit', async kind => {
    const { ports, live, history } = fixture()
    const { nodeIds } = await createStoryboardShotPlan(command, ports)
    const before = structuredClone(live())
    if (kind === 'run') history.runNode = nodeIds[2]!
    else history.selectedNode = nodeIds[2]!
    await expect(undoStoryboardShotPlan(command, ports)).rejects.toThrow(conflict)
    expect(live()).toEqual(before)
  })

  it.each<[string, (graph: WorkflowDocument) => void]>([
    ['manual revision', graph => { graph.revision++ }],
    ['downstream edge', graph => {
      graph.edges.push({ ...graph.edges[3]!, id: 'downstream', sourceNodeId: 'video-1', targetNodeId: 'external' })
    }],
    ['extra input', graph => { graph.edges.push({ ...graph.edges[3]!, id: 'added', targetNodeId: 'video-3' }) }],
    ['redirected reference', graph => { graph.edges[3]!.targetNodeId = 'video-1' }],
    ['altered binding', graph => { graph.edges[3]!.binding = { mode: 'asset', sourceNodeId: 'image', assetId: 'replacement' } }],
  ])('refuses undo after %s', async (_, change) => {
    const { ports, live, apply } = fixture()
    await createStoryboardShotPlan(command, ports)
    change(live())
    await expect(undoStoryboardShotPlan(command, ports)).rejects.toThrow(conflict)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('does not report creation success when the repository returns a mismatched payload fingerprint', async () => {
    const { ports, apply } = fixture()
    const publish = apply.getMockImplementation()!
    apply.mockImplementationOnce(async (...args) => {
      const result = structuredClone(await publish(...args))
      const records = result.workflow.appliedCanvasCommands!
      records[0] = { ...records[0]!, payloadFingerprint: '0'.repeat(64) }
      return result
    })
    await expect(createStoryboardShotPlan(command, ports)).rejects.toThrow(conflict)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('rejects a forged undo receipt rather than acknowledging it as a duplicate', async () => {
    const { ports, live, apply } = fixture()
    await createStoryboardShotPlan(command, ports)
    await undoStoryboardShotPlan(command, ports)
    const records = live().appliedCanvasCommands!
    records[1] = { ...records[1]!, payloadFingerprint: '0'.repeat(64) }
    await expect(undoStoryboardShotPlan(command, ports)).rejects.toThrow(conflict)
    expect(apply).toHaveBeenCalledTimes(2)
  })
})
