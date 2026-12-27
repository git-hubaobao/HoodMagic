import {pendingStoryboardSource} from '../plugins/StoryboardShotPlan'
import {
  createCanvasPrimaryWorkflow, reduceCanvasOperations, remapCanvasOperationNodeIdentities,
  type CanvasCommandResult, type WorkflowDocument,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import { prepareStoryboardBatch, type StoryboardShotPlanPorts } from '../plugins/StoryboardShotPlan'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import {
  buildShotInvocation, freezeShots, parentMessage, shotSources, shotWorkerTool, verifiedShotDraft,
  type ShotDelegation,
} from './CanvasShotDelegation'
import { canvasTools, CreativeCanvasWorker } from './CreativeCanvasWorker'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import type { HarnessWork } from './runtime/HarnessScheduler'

vi.mock('../features/generation/GenerationCatalogCapabilityResolver', () => ({
  resolveGenerationCatalogCapabilityForIdentity: () => ({
    videoProductPolicy: { imageMax: 9, videoMax: 1 }, videoOperations: { reference: 'ready' },
  }),
}))

afterEach(() => vi.restoreAllMocks())
const scope = { projectId: 'project', sessionId: 'parent-session', boardId: 'board', selectionRevision: 2 }
const expired = { code: 'canvas_shots_expired', outcome: 'not_executed' }
const denied = { code: 'canvas_worker_scope_invalid', outcome: 'not_executed' }
const fakeCredential = 'synthetic-credential-never-forward'

function fixture() {
  const { projectId, sessionId, boardId } = scope
  const bookId = 'local-book', sourceNodeId = 'story-source', modelConfigId = 'video-config'
  const graph = createCanvasPrimaryWorkflow('owner')
  graph.revision = 8
  const rowIds = ['prompt-row', 'combined-row', 'reference-row', 'unapproved-row']
  graph.nodes.push(
    { id: sourceNodeId, type: 'storyboard_source', data: { bookId, rowScope: { kind: 'selected', rowIds } }, position: { x: 0, y: 0 } },
    { id: 'image', type: 'image_generation', position: { x: 0, y: 400 }, data: { label: 'Image', providerProfileId: 'fixture',
      modelConfigId: 'img', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 } },
    { id: 'asset', type: 'image_asset', position: { x: 0, y: 800 },
      data: { assetId: 'asset-original', name: 'Reference', namespace: 'public', assetUrl: 'asset:original', status: 'Active' } },
  )
  const draft = { prompt: '', parameters: {}, contextSelections: [], mediaSelections: [] }
  const document = {
    book: { bookId, title: 'Local shots', schemaVersion: 1, revision: 5, structureRevision: 1, defaultsRevision: 1,
      defaults: { configuration: {} }, globalContext: '', createdAt: graph.createdAt, updatedAt: graph.updatedAt },
    rows: rowIds.map((rowId, orderKey) => ({ bookId, rowId, orderKey, revision: 1, title: rowId, shotNumber: String(orderKey + 1) })),
    columns: [{ bookId, columnId: 'prompt', kind: 'text', title: 'Prompt', revision: 1, options: [], generationDefaults: draft,
      binding: { kind: 'prompt', role: 'visual', semanticOrder: 0 } }],
    cells: ['prompt-row', 'unapproved-row'].map(rowId => ({ bookId, rowId, columnId: 'prompt', cellId: `cell-${rowId}`,
      value: { kind: 'text' as const, text: 'Synthetic prompt' }, valueRevision: 1, draft, draftRevision: 1, revision: 1 })),
  } satisfies StoryboardDocument
  const request = { ...scope, type: 'storyboardPlan', action: 'delegate', language: 'zh', command: {
    operationId: 'parent-action', boardId, sourceNodeId, bookId, modelConfigId, expectedGraphRevision: graph.revision,
    expectedBookRevision: document.book.revision, shots: [
      { rowId: 'prompt-row' }, { rowId: 'combined-row', referenceNodeIds: ['image', 'asset'] },
      { rowId: 'reference-row', referenceNodeIds: ['image'] },
    ],
  } } satisfies ShotDelegation
  const invocation = { sessionId: 'worker-runtime', inputId: 'worker-input', messageId: 'message', callId: 'call',
    toolName: 'canvas_bind_shots', args: { workflowId: graph.id, expectedGraphRevision: graph.revision } }
  const selection = { workflowId: graph.id, nodeId: 'image', runId: 'private-run', artifactId: 'private-artifact', availability: 'available' }
  const artifact = { ...selection, id: selection.artifactId, mediaKind: 'image', contentIdentity: `sha256:${'a'.repeat(64)}` }
  const task = { id: 'task', revision: 1, projectId, value: { phase: 'committed', taskKind: 'canvas', sessionId, workspaceItemId: boardId } }
  const records = new Map<string, Record<string, unknown>>()
  const projects = {
    requireProject: async () => ({ id: projectId }), assertTask: async () => task,
    canvasWorkflowOwnerId: async () => 'owner', canvasWorkspaceItemId: async () => boardId,
    session: async () => ({ projectId, value: { paused: false } }),
    get: async (kind: string, id: string) => {
      if (kind === 'session' && id === sessionId) return { projectId, value: { role: 'primary', workspaceId: 'workspace' } }
      if (kind === 'workspace') return { projectId, id: 'workspace' }
      if (kind === 'settings' && id.startsWith('canvas-target-')) return { projectId, revision: scope.selectionRevision,
        value: { sessionId, boardId, workflowId: graph.id, taskId: task.id, taskRevision: task.revision } }
      const value = records.get(`${kind}:${id}`)
      if (value) return { id, projectId, value }
    },
    list: async (kind: string) => kind === 'task' ? [task] : kind === 'link'
      ? [{ projectId, value: { objectKind: 'storyboard', objectId: bookId, access: 'read' } }] : [],
  } as unknown as CreativeProjectService
  const ports: StoryboardShotPlanPorts = {
    projectId, projects, workflows: { getWorkflow: async () => structuredClone(graph), applyCanvasCommand: vi.fn() },
    core: {
      getStoryboardRuntime: () => ({ documents: { get: async () => document } }),
      getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => ({
        mediaModelConfigs: [{ id: modelConfigId, mediaKind: 'video', upstreamModel: 'demo', providerConnectionId: 'connection' }],
        providerConnections: [{ id: 'connection', providerProfileId: 'fixture', apiKey: fakeCredential }],
      }) }),
    } as unknown as StoryboardShotPlanPorts['core'],
    host: { queries: { getSelection: async () => selection }, getArtifact: async () => artifact } as unknown as StoryboardShotPlanPorts['host'],
  }
  return { request, invocation, graph, document, selection, artifact, ports, records, worker: new CreativeCanvasWorker(projects, ports.workflows) }
}

async function frozen(attach=false) {
  const f = fixture()
  if (attach) {
    f.graph.nodes=f.graph.nodes.filter(n=>n.type!=='storyboard_source')
    Object.assign(f.request.command,{attachSource:true,sourceNodeId:pendingStoryboardSource(f.request.command.bookId)})
    f.records.set('settings:project-file-root-v2',{projectId:scope.projectId})
    const list=f.ports.projects.list
    f.ports.projects.list=((kind:string)=>kind==='project' ? Promise.resolve([{id:scope.projectId}]) : list(kind as 'link')) as typeof list
  }
  const shots = await freezeShots(f.request, f.ports)
  f.records.set('operation:parent-turn', { sessionId: scope.sessionId, inputId: 'parent-input', runtimeSessionId: 'parent-runtime',
    runtimeKey: 'parent-key', phase: 'running', frozenInput: {}, shotBatch: shots })
  const delegate = (boardId = scope.boardId) => f.worker.fromParent(scope.projectId, scope.sessionId, 'parent-turn', 'parent-key',
    'parent-runtime', 'parent-input', 'delegate-op', { targetRefs: [boardId], objective: 'Bind three approved shots' })
  return { ...f, shots, delegate }
}

describe('frozen three-shot authority', () => {
  it('copies the chosen rows, deduplicates sources and keeps model credentials and artifact pins out of parent context', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const { request, invocation, ports, shots } = await frozen()
    expect(shots.expiresAt).toBe(Date.now() + 30 * 60_000)
    expect(shotSources(shots.command)).toEqual(['story-source', 'image', 'asset'])
    for (const language of ['zh', 'en'] as const) {
      const message = parentMessage({ ...request, language })
      expect(message).toContain('0 / 2 / 1')
      expect(message).not.toMatch(/private-run|private-artifact|local-book|combined-row|video-config|synthetic-credential/)
    }
    request.command.shots[0]!.rowId = 'unapproved-row'
    request.command.shots[1]!.referenceNodeIds!.reverse()
    expect(shots.command.shots[0]!.rowId).toBe('prompt-row')
    expect(shots.command.shots[1]!.referenceNodeIds).toEqual(['image', 'asset'])
    const lowered = await buildShotInvocation(invocation, shots, ports)
    expect(lowered).toEqual({ ...invocation, toolName: 'canvas_apply', args: await prepareStoryboardBatch(shots.command, ports) })
    expect(creativeFingerprint(lowered.args)).toBe(shots.hash)
    expect(JSON.stringify([shots, lowered])).not.toContain(fakeCredential)
    expect(ports.workflows.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('refuses mismatched board/project, command credentials and a reference from another workflow', async () => {
    const { request, ports, artifact } = fixture()
    await expect(freezeShots({ ...request, projectId: 'other' }, ports)).rejects.toMatchObject(expired)
    await expect(freezeShots({ ...request, boardId: 'other' }, ports)).rejects.toMatchObject(expired)
    const forged = { ...request, command: { ...request.command, apiKey: fakeCredential } }
    await expect(freezeShots(forged, ports)).rejects.toThrow('storyboard_shot_plan_invalid')
    artifact.workflowId = 'foreign-workflow'
    await expect(freezeShots(request, ports)).rejects.toThrow('storyboard_shot_plan_reference_invalid')
  })

  it('rejects credentials smuggled in the outer delegation request', async () => {
    const { request, ports } = fixture()
    const forged = { ...request, apiKey: fakeCredential }
    await expect(freezeShots(forged, ports)).rejects.toThrow()
  })

  it.each(['projectId', 'boardId', 'sessionId', 'selectionRevision'] as const)('rejects a parent with mismatched %s', async key => {
    const { shots, delegate } = await frozen()
    Object.assign(shots, { [key]: key === 'selectionRevision' ? 1 : 'foreign' })
    await expect(delegate()).rejects.toMatchObject(denied)
  })

  it('does not grant a second child or a model-selected destination', async () => {
    const { delegate, records } = await frozen()
    await expect(delegate('other-board')).rejects.toMatchObject(denied)
    records.set('operation:shot-child:parent-turn', { workItemId: 'first-child' })
    await expect(delegate()).rejects.toMatchObject(denied)
  })

  it('rejects both parent delegation and worker lowering at the exact expiry boundary', async () => {
    const { delegate, invocation, shots, ports } = await frozen()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(shots.expiresAt - 1)
    await expect(buildShotInvocation(invocation, shots, ports)).resolves.toMatchObject({ toolName: 'canvas_apply' })
    clock.mockReturnValue(shots.expiresAt)
    await expect(delegate()).rejects.toMatchObject(denied)
    await expect(buildShotInvocation(invocation, shots, ports)).rejects.toMatchObject(expired)
  })
})

describe('canvas_bind_shots only', () => {
  it('issues only the frozen tool and rejects an edited native batch or an already claimed batch', async () => {
    const { delegate, worker, invocation, records, shots, ports, graph } = await frozen()
    const input = await delegate()
    const binding = { workItemId: 'child', rootTurnId: 'parent-turn', runtimeKey: 'worker-key', parentRuntimeId: 'parent-runtime', manualReview: false }
    await expect(worker.issue({ ...input, selectedNodeIds: ['story-source'] }, binding)).rejects.toMatchObject(denied)
    const grant = await worker.issue(input, binding)
    const work: HarnessWork = { ...scope, id: 'child', role: 'canvas', objective: input.objective, dependsOn: [], targetRefs: [scope.boardId],
      readVersions: { [graph.id]: graph.revision }, state: 'running', attempt: 1, runtimeSessionId: invocation.sessionId,
      inputId: invocation.inputId, deliveries: [], canvasGrant: grant }
    const owner = { ...binding, sessionId: scope.sessionId, kind: 'canvas_worker', turnId: binding.rootTurnId, phase: 'running',
      inputId: work.inputId, runtimeSessionId: invocation.sessionId, grantHash: creativeFingerprint({ grant, objective: work.objective }) }
    records.set('operation:delegate-turn:child', owner)
    records.set('work:child', { ...work })
    expect(grant).toMatchObject({ writable: ['story-source', 'image', 'asset'], allowedActions: ['canvas_bind_shots'],
      budget: { batches: 1, media: 0, render: 0 } })
    expect(canvasTools(work)).toEqual(['canvas_bind_shots'])
    expect(shotWorkerTool.parameters).toEqual({ type: 'object', additionalProperties: false, required: ['workflowId', 'expectedGraphRevision'],
      properties: { workflowId: { type: 'string' }, expectedGraphRevision: { type: 'integer', minimum: 0 } } })
    const lowered = await buildShotInvocation(invocation, shots, ports)
    const check = (args: unknown) => worker.check(work, binding.runtimeKey, { ...lowered, inputId: work.inputId, args })
    await expect(check(lowered.args)).resolves.toMatchObject({ grant })
    const edited = structuredClone(lowered.args)
    const add = edited.operations.find(op => op.type === 'add_nodes')!
    add.nodes[0]!.position.x++
    await expect(check(edited)).rejects.toMatchObject(denied)
    records.set('operation:delegate-turn:child', { ...owner, canvasBatch: 'already-claimed' })
    await expect(check(lowered.args)).rejects.toMatchObject(denied)
  })

  it.each(['canvas_read', 'canvas_apply', 'canvas_generate', 'library_upload'])('cannot directly invoke %s', async toolName => {
    const { invocation, shots, ports } = await frozen()
    await expect(buildShotInvocation({ ...invocation, toolName }, shots, ports)).rejects.toMatchObject(expired)
  })

  it.each([{ workflowId: 'other' }, { expectedGraphRevision: 9 }, { operations: [] }, { rowId: 'unapproved-row' },
    { referenceNodeIds: ['asset'] }, { apiKey: fakeCredential }])('rejects worker argument override %j', async override => {
    const { invocation, shots, ports } = await frozen()
    const args = { ...invocation.args, ...override }
    await expect(buildShotInvocation({ ...invocation, args }, shots, ports)).rejects.toMatchObject(expired)
  })

  it.each(['row', 'reference order', 'artifact bytes', 'hash'])('recomputes the batch after a change to %s', async field => {
    const { shots, invocation, ports, artifact } = await frozen()
    if (field === 'row') Object.assign(shots.command.shots[0]!, { rowId: 'unapproved-row' })
    if (field === 'reference order') Object.assign(shots.command.shots[1]!, { referenceNodeIds: ['asset', 'image'] })
    if (field === 'artifact bytes') artifact.contentIdentity = `sha256:${'b'.repeat(64)}`
    if (field === 'hash') shots.hash = '0'.repeat(64)
    await expect(buildShotInvocation(invocation, shots, ports)).rejects.toMatchObject(expired)
  })

  it('checks the live board and book revisions again, not just the model arguments', async () => {
    const { graph, document, invocation, shots, ports } = await frozen()
    graph.revision++
    await expect(buildShotInvocation(invocation, shots, ports)).rejects.toThrow('storyboard_shot_plan_conflict')
    graph.revision--
    document.book.revision++
    await expect(buildShotInvocation(invocation, shots, ports)).rejects.toThrow('storyboard_shot_plan_book_changed')
  })
})

// Like persistence, fingerprint the draft envelope before remapping to permanent
// IDs. The receipt snapshot and live graph must not alias one another.
async function published(attach=false) {
  const { shots, graph, document, invocation, ports } = await frozen(attach)
  const { args } = await buildShotInvocation(invocation, shots, ports)
  const envelope = { ...args, commandId: 'worker-apply' }
  const assignments = args.operations.flatMap(op => op.type === 'add_nodes'
    ? op.nodes.map((n, i) => ({ draftNodeId: n.id, permanentNodeId: n.type==='storyboard_source'?'attached-source':`video-${i + 1}` })) : [])
  const reduced = reduceCanvasOperations(graph, remapCanvasOperationNodeIdentities(args.operations, assignments))
  const proof = {
    commandId: envelope.commandId, graphRevision: graph.revision + 1, payloadFingerprint: canvasCommandFingerprint(envelope),
    appliedAt: graph.createdAt, changedNodeIds: [...reduced.changedNodeIds], changedEdgeIds: [...reduced.changedEdgeIds],
    nodeIdentityAssignments: assignments,
  }
  const workflow: WorkflowDocument = { ...reduced.workflow, revision: proof.graphRevision, appliedCanvasCommands: [proof] }
  const result: CanvasCommandResult = structuredClone({ commandId: proof.commandId, workflow, graphRevision: proof.graphRevision,
    changedNodeIds: proof.changedNodeIds, changedEdgeIds: proof.changedEdgeIds, nodeIdentityAssignments: assignments, duplicate: false })
  const verify = () => verifiedShotDraft(shots, workflow, result, document)
  const row = workflow.edges.find(e => e.binding?.mode === 'storyboard_row' && e.binding.rowId === 'prompt-row')!
  const ref = workflow.edges.find(e => e.targetNodeId === 'video-2' && e.binding?.mode === 'pinned')!
  const asset = workflow.edges.find(e => e.binding?.mode === 'asset')!
  const video = workflow.nodes.find(n => n.type === 'video_generation' && n.id === 'video-1')!
  return { shots, workflow, result, proof, document, verify, row, ref, asset, video }
}
type Published = Awaited<ReturnType<typeof published>>

describe('verifiedShotDraft checks actual editable bindings', () => {
  it('accepts exactly three published drafts with a per-shot prompt or reference, without generated video', async () => {
    const { verify, workflow, result } = await published()
    expect(workflow.nodes.filter(n => n.type === 'video_generation')).toHaveLength(3)
    expect(result.changedEdgeIds).toHaveLength(6)
    expect(verify()).toBe(true)
  })

  it('does not credit a valid publication to a different frozen shot order', async () => {
    const { workflow, result, document } = await published()
    const { request, ports } = fixture()
    request.command.shots.reverse()
    const other = await freezeShots(request, ports)
    expect(verifiedShotDraft(other, workflow, result, document)).toBe(false)
  })

  it.each<[string, (f: Published) => void]>([
    ['missing command proof', f => { delete f.workflow.appliedCanvasCommands }],
    ['different operation', f => { Object.assign(f.result, { commandId: 'unrelated' }) }],
    ['stale receipt revision', f => { Object.assign(f.result, { graphRevision: 8 }) }],
    ['stale book revision', f => { f.document.book.revision++ }],
    ['deleted row', f => { Object.assign(f.document.rows[2]!, { deletedAt: '2026-01-01' }) }],
    ['unrelated prompt only', f => { f.document.cells[0]!.value.text = '   ' }],
    ['prompt in deleted column', f => { Object.assign(f.document.columns[0]!, { deletedAt: '2026-01-01' }) }],
    ['row from another book', f => { f.document.rows[0]!.bookId = 'other-book' }],
    ['substituted row binding', f => { Object.assign(f.row.binding!, { rowId: 'unapproved-row' }) }],
    ['wrong model', f => { Object.assign(f.video.data, { modelConfigId: 'another-model' }) }],
    ['reference moved to another shot', f => { f.asset.targetNodeId = 'video-3' }],
    ['reference outside the receipt', f => { f.ref.id = 'unrelated-edge' }],
    ['duplicate changed node IDs', f => { f.proof.changedNodeIds[1] = f.proof.changedNodeIds[0]! }],
    ['duplicate changed edge IDs', f => { f.proof.changedEdgeIds[1] = f.proof.changedEdgeIds[0]! }],
    ['foreign workflow with identical local IDs', f => { f.workflow.id = 'foreign-workflow' }],
    ['foreign board owner with identical local IDs', f => { f.workflow.projectId = 'foreign-owner' }],
    ['wrong source handle for approved row', f => { f.row.sourceHandle = 'shot:unapproved-row' }],
    ['changed pinned artifact at identical endpoints', f => { Object.assign(f.ref.binding!, { artifactId: 'substitute' }) }],
    ['missing asset binding at identical endpoints', f => { delete f.asset.binding }],
    ['foreign prompt column with same local ID', f => { f.document.columns[0]!.bookId = 'other-book' }],
    ['forged publication fingerprint', f => { f.proof.payloadFingerprint = '0'.repeat(64) }],
    ['conflicting duplicate command proofs', f => {
      f.workflow.appliedCanvasCommands!.push({ ...f.proof, payloadFingerprint: '0'.repeat(64) })
    }],
    ['duplicate receipt claiming unrelated IDs', f => {
      Object.assign(f.result, { duplicate: true, changedNodeIds: ['x', 'y', 'z'], changedEdgeIds: [] })
    }],
  ])('refuses %s', async (_, change) => {
    const f = await published()
    expect(f.verify()).toBe(true)
    change(f)
    expect(f.verify()).toBe(false)
  })
})


describe('explicit worker attachment',()=>{
  it('publishes only the approved rows, never trusting a caller-provided node id or an expanded row scope',async()=>{
    const {verify,workflow,shots,result}=await published(true)
    expect(shotSources(shots.command)).toEqual(['image','asset'])
    expect(verify()).toBe(true)
    expect(result.changedNodeIds).toEqual(['attached-source','video-1','video-2','video-3'])
    const node=workflow.nodes.find(n=>n.type==='storyboard_source')!
    expect(node.data.rowScope).toEqual({kind:'selected',rowIds:shots.command.shots.map(s=>s.rowId)})
    node.data.rowScope={kind:'all'}
    expect(verify()).toBe(false)
  })
  it('cannot attach a second source, change its draft id, or use a shared catalog',async()=>{
    const {request,ports,graph,records}=await frozen(true)
    await expect(freezeShots({...request,command:{...request.command,sourceNodeId:'arbitrary'}},ports)).rejects.toThrow()
    graph.nodes.push({type:'storyboard_source',id:'other',position:{x:0,y:0},data:{bookId:request.command.bookId,rowScope:{kind:'all'}}})
    await expect(freezeShots(request,ports)).rejects.toThrow()
    graph.nodes.pop();records.clear()
    await expect(freezeShots(request,ports)).rejects.toThrow()
  })
})
