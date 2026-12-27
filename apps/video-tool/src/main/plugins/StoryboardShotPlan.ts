import {
  createCanvasPrimaryWorkflow, createStoryboardVideosOperations,
  type CanvasCommandResult, type CanvasCommandEnvelope, type WorkflowDocument, type WorkflowEdge, type WorkflowStoryboardSourceNode,
} from '@hoodmagic/video-core'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { StoryboardShotPlanReceipt, StoryboardShotPlanRequest } from '../../shared/creative/storyboardPlan'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { creativeObjectLinks } from '../creative/CreativeObjectIdentity'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { withStoryboardBookMutation } from '../workbench/storyboard/StoryboardBookMutationGate'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { storyboardShotReferences } from './StoryboardShotPlanReferences'

export type StoryboardShotPlanPorts = Readonly<{
  projectId: string
  projects: Pick<CreativeProjectService, 'get' | 'list' | 'assertTask' | 'canvasWorkflowOwnerId' | 'canvasWorkspaceItemId'>
  workflows: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand'>
  core: Pick<MainCoreRuntime, 'getStoryboardRuntime' | 'getWorkbenchProjectRuntime' | 'getMediaConfigurationV5Service'>
  host: Pick<GenerationRuntimeHost, 'getArtifact'> & { queries: Pick<GenerationRuntimeHost['queries'], 'getSelection' | 'listNodeRuns'> }
  authorize?(): void
  verifySelection?(): Promise<void>
}>

const conflict = () => new Error('storyboard_shot_plan_conflict')
const identity = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/[\\/\p{Cc}]/u.test(v)
const revision = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER - 2
// This identifier names an unbound book choice, never an existing node or a caller-selected draft ID.
export const pendingStoryboardSource = (bookId:string) => `shot-source-${creativeFingerprint(bookId)}`
function pendingNode(r:StoryboardShotPlanRequest, graph:WorkflowDocument, exclude:readonly string[]=[]):WorkflowStoryboardSourceNode {
  const nodes=graph.nodes.filter(n=>!exclude.includes(n.id))
  if (nodes.some(n=>n.id===r.sourceNodeId || (n.type==='storyboard_source' && n.data.bookId===r.bookId))) throw conflict()
  return {id:r.sourceNodeId,type:'storyboard_source',position:{x:nodes.reduce((x,n)=>Math.max(x,n.position.x+640),0),y:80},
    data:{bookId:r.bookId,rowScope:{kind:'selected',rowIds:r.shots.map(s=>s.rowId)}}}
}
function checked(input: StoryboardShotPlanRequest, variable = false) {
  if (!isRecord(input) || !hasExactKeys(input, ['operationId','boardId','sourceNodeId','bookId','modelConfigId','expectedGraphRevision','expectedBookRevision','shots'],['attachSource']) ||
      ('attachSource' in input && (input.attachSource!==true || input.sourceNodeId!==pendingStoryboardSource(input.bookId))) ||
      ![input.operationId,input.boardId,input.sourceNodeId,input.bookId,input.modelConfigId].every(identity) ||
      !revision(input.expectedGraphRevision) || !revision(input.expectedBookRevision) || !Array.isArray(input.shots) ||
      (variable ? input.shots.length < 1 || input.shots.length > 64 || input.attachSource : input.shots.length !== 3))
    throw new Error('storyboard_shot_plan_invalid')
  const rows = new Set<string>()
  for (const shot of input.shots) {
    if (!isRecord(shot) || !hasExactKeys(shot, ['rowId'], ['referenceNodeIds']) || typeof shot.rowId !== 'string' || !identity(shot.rowId) || rows.has(shot.rowId))
      throw new Error('storyboard_shot_plan_invalid')
    rows.add(shot.rowId)
    const ids = shot.referenceNodeIds
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 40 || !Array.from(ids).every(identity) || new Set(ids).size !== ids.length))
      throw new Error('storyboard_shot_plan_invalid')
  }
  return structuredClone(input)
}

async function ownerOf(r: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts) {
  d.authorize?.()
  const { projects, projectId } = d
  if (!identity(projectId)) throw conflict()
  await projects.assertTask(projectId, r.boardId)
  const owner = await projects.canvasWorkflowOwnerId(r.boardId)
  if (await projects.canvasWorkspaceItemId(owner) !== r.boardId) throw conflict()
  const root = await projects.get('settings','project-file-root-v2')
  const links = creativeObjectLinks(await projects.list('link'), { kind: 'storyboard', id: r.bookId })
  if (r.attachSource && !root) throw conflict()
  if (root ? root.value.projectId !== projectId || (await projects.list('project')).length !== 1 : !links.length) throw conflict()
  if (links.some(l => l.projectId !== projectId || l.value.parentId != null || !['read','write'].includes(String(l.value.access)))) throw conflict()
  return owner
}

async function checkBook(r: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts) {
  const { book, rows } = await d.core.getStoryboardRuntime().documents.get(r.bookId)
  if (book.bookId !== r.bookId || book.deletedAt || book.revision !== r.expectedBookRevision ||
      r.shots.some(s => !rows.some(row => row.bookId === r.bookId && row.rowId === s.rowId && !row.deletedAt)))
    throw new Error('storyboard_shot_plan_book_changed')
}

// One immutable request identity per graph command. Draft IDs additionally bind
// every request field, including the book revision and the ordered input lists.
function group(r: StoryboardShotPlanRequest, projectId: string) {
  const token = creativeFingerprint({ projectId, request: r })
  const drafts = r.shots.map((_, i) => `shot-video-${token}-${i}`)
  const rowEdges = r.shots.map((_, i) => `shot-row-${token}-${i}`)
  const references = r.shots.flatMap((s, i) => (s.referenceNodeIds ?? []).map((sourceNodeId, j) =>
    ({ id: `shot-ref-${token}-${i}-${j}`, sourceNodeId, targetNodeId: drafts[i]! })))
  return { commandId: `shot-plan-${creativeFingerprint(r.operationId)}`, drafts, rowEdges, references,
    edgeIds: [...rowEdges, ...references.map(e => e.id)] }
}
type Group = ReturnType<typeof group>

function addition(r: StoryboardShotPlanRequest, g: Group, graph: WorkflowDocument, source: WorkflowStoryboardSourceNode,
  references: WorkflowEdge[], exclude: readonly string[] = []): CanvasCommandEnvelope {
  const x = graph.nodes.reduce((right, n) => exclude.includes(n.id) ? right : Math.max(right, n.position.x + 560), source.position.x + 700)
  const rows = r.shots.map(({ rowId }, i) => ({ rowId, edgeId: g.rowEdges[i]!, node: {
    id: g.drafts[i]!, type: 'video_generation' as const, position: { x, y: source.position.y + i * 480 },
    data: { label: 'Shot ' + String(i + 1).padStart(2, '0'), labelMode: 'custom' as const, modelConfigId: r.modelConfigId, prompt: '',
      functionMode: 'generate' as const, generationMode: 'reference' as const, resolution: '720p' as const, ratio: '16:9' as const,
      duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false },
  } }))
  const operations = [...createStoryboardVideosOperations(source, rows)]
  if (r.attachSource) operations.unshift({type:'add_nodes',nodes:[source]})
  if (references.length) operations.push({ type: 'connect_edges', edges: references })
  return { commandId: g.commandId, workflowId: graph.id, expectedGraphRevision: r.expectedGraphRevision, operations }
}

function originalGroup(r: StoryboardShotPlanRequest, g: Group, graph: WorkflowDocument) {
  const record = graph.appliedCanvasCommands?.find(c => c.commandId === g.commandId)
  if (!record) return
  const assignments = record.nodeIdentityAssignments
  if (!record.payloadFingerprint || record.graphRevision !== r.expectedGraphRevision + 1 || assignments?.length !== r.shots.length + Number(!!r.attachSource) ||
      record.changedEdgeIds.length !== g.edgeIds.length || !g.edgeIds.every(id => record.changedEdgeIds.includes(id))) throw conflict()
  const nodeIds = g.drafts.map(draft => {
    const id = assignments.find(n => n.draftNodeId === draft)?.permanentNodeId
    if (!id || !record.changedNodeIds.includes(id)) throw conflict()
    return id
  })
  const sourceId=r.attachSource ? assignments.find(n=>n.draftNodeId===r.sourceNodeId)?.permanentNodeId : r.sourceNodeId
  if (!sourceId || new Set([sourceId,...nodeIds]).size !== r.shots.length + 1 || record.changedNodeIds.length !== assignments.length) throw conflict()
  return { nodeIds, record, sourceId }
}

/** Reproduce the submitted command with its original draft IDs. A receipt
 * summary, matching endpoints or a later board revision cannot replace proof. */
export function verifyStoryboardPublication(input: StoryboardShotPlanRequest, projectId:string, hash:string,
  graph:WorkflowDocument, result:CanvasCommandResult) {
  const snapshot=result.workflow
  if (!snapshot || graph.id!==snapshot.id || graph.projectId!==snapshot.projectId ||
      snapshot.revision!==result.graphRevision || graph.revision<snapshot.revision ||
      graph.appliedCanvasCommands?.filter(item=>item.commandId===result.commandId).length!==1) return false
  const g={...group(input,projectId),commandId:result.commandId}
  try {
    const original=originalGroup(input,g,graph)
    if (!original) return false
    const {nodeIds,record,sourceId}=original
    const source=snapshot.nodes.find(n=>n.id===sourceId)
    if (source?.type!=='storyboard_source' || source.data.bookId!==input.bookId) return false
    const changed=input.attachSource ? [sourceId,...nodeIds] : nodeIds
    const same=(a:unknown,b:unknown)=>creativeFingerprint(a)===creativeFingerprint(b)
    if (!same(result.changedNodeIds,record.changedNodeIds) || !same(result.changedEdgeIds,record.changedEdgeIds) ||
        !same(result.nodeIdentityAssignments,record.nodeIdentityAssignments) || !same(changed,result.changedNodeIds)) return false
    const draft=input.attachSource ? pendingNode(input,snapshot,changed) : source
    if (input.attachSource && (!same(draft.data,source.data) || !same(draft.position,source.position) ||
        !same(graph.nodes.find(n=>n.id===sourceId),source))) return false
    for (const id of g.edgeIds) {
      const edge=snapshot.edges.find(e=>e.id===id), current=graph.edges.find(e=>e.id===id)
      if (!edge || !current || !same(edge,current)) return false
    }
    const refs=g.references.map(ref=>{
      const edge=snapshot.edges.find(e=>e.id===ref.id)
      if (!edge || edge.sourceNodeId!==ref.sourceNodeId || edge.targetNodeId!==nodeIds[g.drafts.indexOf(ref.targetNodeId)]) throw conflict()
      return {...edge,targetNodeId:ref.targetNodeId}
    })
    const command=addition(input,g,snapshot,draft,refs,changed)
    const {commandId:_,...batch}=command
    return record.payloadFingerprint===canvasCommandFingerprint(command) && hash===creativeFingerprint(batch)
  } catch { return false }
}

/** Materialize a fixed, non-generating worker batch. No model-provided node,
 * edge, media binding or destination is copied into the command. */
export async function prepareStoryboardBatch(input: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts) {
  return prepare(checked(input), d)
}

/** Production agents expand saved rows of an existing node. The legacy
 * selection worker above retains its exact three-row, optional attach grant. */
export async function prepareStoryboardExpansion(input: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts) {
  return prepare(checked(input, true), d)
}

async function prepare(r: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts) {
  const g = group(r, d.projectId)
  const owner = await ownerOf(r, d), workflowId = createCanvasPrimaryWorkflow(owner).id
  const graph = await d.workflows.getWorkflow(workflowId)
  const source = r.attachSource ? pendingNode(r,graph) : graph.nodes.find(n => n.id === r.sourceNodeId)
  if (graph.id !== workflowId || graph.projectId !== owner || graph.revision !== r.expectedGraphRevision ||
      source?.type !== 'storyboard_source' || source.data.bookId !== r.bookId) throw conflict()
  const scope = source.data.rowScope
  if (scope.kind === 'selected' && r.shots.some(s => !scope.rowIds.includes(s.rowId))) throw conflict()
  await checkBook(r, d)
  const references = await storyboardShotReferences(r, d, graph, g.references)
  const { operations } = addition(r, g, graph, source, references)
  return { workflowId, expectedGraphRevision: graph.revision, operations }
}

async function execute(input: StoryboardShotPlanRequest, d: StoryboardShotPlanPorts, undo: boolean): Promise<StoryboardShotPlanReceipt> {
  const r = checked(input), g = group(r, d.projectId)
  if (r.attachSource) throw conflict() // attachment is exclusive to the frozen worker action
  return withStoryboardBookMutation(r.bookId, async () => {
    const owner = await ownerOf(r, d), workflowId = createCanvasPrimaryWorkflow(owner).id
    const graph = await d.workflows.getWorkflow(workflowId)
    if (graph.id !== workflowId || graph.projectId !== owner) throw conflict()
    const original = originalGroup(r, g, graph)
    const receipt = (nodeIds: string[], graphRevision: number, duplicate: boolean, live: WorkflowDocument) => ({
      operationId: r.operationId, boardId: r.boardId, workflowId, graphRevision, nodeIds, edgeIds: g.edgeIds, duplicate,
      current: live.revision === graphRevision && nodeIds.every(id => undo ? !live.nodes.some(n => n.id === id) : live.nodes.some(n => n.id === id && n.type === 'video_generation')),
    })
    if (!undo && original) return receipt(original.nodeIds, original.record.graphRevision, true, graph)
    const source = graph.nodes.find(n => n.id === r.sourceNodeId)
    if (source?.type !== 'storyboard_source' || source.data.bookId !== r.bookId) throw conflict()
    const scope = source.data.rowScope
    if (scope.kind === 'selected' && r.shots.some(s => !scope.rowIds.includes(s.rowId))) throw conflict()
    const guard = async () => {
      if (await ownerOf(r, d) !== owner) throw conflict()
      await checkBook(r, d)
      await d.verifySelection?.()
      d.authorize?.()
    }
    if (!undo) {
      if (graph.revision !== r.expectedGraphRevision) throw conflict()
      await checkBook(r, d)
      const references = await storyboardShotReferences(r, d, graph, g.references)
      const command = addition(r, g, graph, source, references)
      const saved = await d.workflows.applyCanvasCommand(command, { notify: true, preparePublication: guard })
      const proof = originalGroup(r, g, saved.workflow)
      if (!proof || proof.record.payloadFingerprint !== canvasCommandFingerprint(command)) throw conflict()
      return receipt(proof.nodeIds, saved.graphRevision, saved.duplicate, saved.workflow)
    }
    if (!original) throw conflict()
    const { nodeIds, record } = original
    const removal: CanvasCommandEnvelope = { workflowId, commandId: `undo-${g.commandId}`, expectedGraphRevision: record.graphRevision,
      operations: [{ type: 'remove_nodes', nodeIds }] }
    const prior = graph.appliedCanvasCommands?.find(c => c.commandId === removal.commandId)
    if (prior) {
      if (prior.graphRevision !== record.graphRevision + 1 || prior.payloadFingerprint !== canvasCommandFingerprint(removal)) throw conflict()
      return receipt(nodeIds, prior.graphRevision, true, graph)
    }
    // Only remove this exact creation at its original revision, never manual work,
    // downstream edges or generation history that did not advance the graph CAS.
    if (graph.revision !== record.graphRevision || graph.edges.some(e => nodeIds.includes(e.sourceNodeId) ||
        nodeIds.includes(e.targetNodeId) && !g.edgeIds.includes(e.id))) throw conflict()
    const references = g.references.map(ref => {
      const edge = graph.edges.find(e => e.id === ref.id)
      if (!edge || edge.sourceNodeId !== ref.sourceNodeId || edge.targetNodeId !== nodeIds[g.drafts.indexOf(ref.targetNodeId)]) throw conflict()
      return { ...edge, targetNodeId: ref.targetNodeId }
    })
    if (record.payloadFingerprint !== canvasCommandFingerprint(addition(r, g, graph, source, references, nodeIds))) throw conflict()
    const saved = await d.workflows.applyCanvasCommand(removal, { notify: true, preparePublication: async () => {
      for (const id of nodeIds) {
        if ((await d.host.queries.listNodeRuns(workflowId, id)).items.length || await d.host.queries.getSelection(workflowId, id)) throw conflict()
      }
      await guard()
    } })
    return receipt(nodeIds, saved.graphRevision, saved.duplicate, saved.workflow)
  })
}

export const createStoryboardShotPlan = (request: StoryboardShotPlanRequest, ports: StoryboardShotPlanPorts) => execute(request, ports, false)
export const undoStoryboardShotPlan = (request: StoryboardShotPlanRequest, ports: StoryboardShotPlanPorts) => execute(request, ports, true)
