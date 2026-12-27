import { assertCanvasCommandEnvelope, invertCanvasOperations, MAX_CANVAS_COMMAND_BYTES, rebaseCanvasOperations, reduceCanvasOperations, remapCanvasOperationNodeIdentities, sanitizeEditSequenceOutputIntent, validateWorkflowArchiveDocument, type CanvasCommandEnvelope, type CanvasCommandResult, type CanvasOperation, type EditSequenceBindingPatch, type EditSequenceClipPatch, type EditSequence, type WorkflowDocument } from '@hoodmagic/video-core'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { canvasCommandFingerprint } from '../../workflows/canvasCommandFingerprint'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkflowRepository } from '../../workflows/workflowRepository'
import type { CreativeProjectService } from '../CreativeProjectService'
import { creativeFingerprint } from '../CreativeStore'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { assertCreativeCanvasConnections, assertCreativeCanvasNodeData, assertPreparedCanvasNodeData } from './CreativeCanvasToolContract'
import { CanvasCommandRejectedError } from '../../workflows/canvasCommandOutcome'

export type CreativeCanvasCommand = CanvasCommandEnvelope & { scope: CreativeToolScope }
export type CreativeCanvasHistoryRequest = { workflowId: string; expectedGraphRevision: number; sourceOperationId: string; commandId: string; scope: CreativeToolScope }
type History = { kind: 'canvas_semantic_history'; phase: 'canvas_prepared' | 'canvas_applied' | 'canvas_rejected'; dispatchState?: 'prepared' | 'dispatch_started'; protocolVersion?: 1; payloadFingerprint?: string; canvasWorkItemId?: string; action: 'apply' | 'undo' | 'redo'; scope: CreativeToolScope; fingerprint: string; command: CanvasCommandEnvelope; before: WorkflowDocument; inverse?: readonly CanvasOperation[]; preparedSequenceInverse?: readonly CanvasOperation[]; result?: CanvasCommandResult; sourceOperationId?: string; rejectionCode?: string }
const identity = (operationId: string) => `canvas-history-${creativeFingerprint(operationId)}`

/** Pure proof of the original dispatch boundary; lookup never mutates or publishes the graph. */
function nativeCanvasCommandEvidence(history:History, current:WorkflowDocument, payloadFingerprint:string):
  {state:'prepared'|'unknown'} | {state:'applied'; result:CanvasCommandResult} {
  const commandId=history.command.commandId
  const receipt=current.appliedCanvasCommands?.find(record=>record.commandId===commandId)
  if (receipt) {
    if (receipt.payloadFingerprint!==payloadFingerprint) return {state:'unknown'}
    return {state:'applied',result:{commandId,workflow:current,graphRevision:receipt.graphRevision,changedNodeIds:receipt.changedNodeIds,
      changedEdgeIds:receipt.changedEdgeIds,nodeIdentityAssignments:receipt.nodeIdentityAssignments??[],duplicate:true}}
  }
  return {state:history.protocolVersion===1 && history.phase==='canvas_prepared' && history.dispatchState==='prepared' &&
    history.payloadFingerprint===payloadFingerprint ? 'prepared' : 'unknown'}
}

/** Undo restores editable content; Main's current text guard must keep moving forward. */
const historyTargetWithCurrentGuards = (target: WorkflowDocument, current: WorkflowDocument): WorkflowDocument => ({
  ...target,
  nodes: target.nodes.map(node => {
    if (node.type !== 'text_generation') return node
    const currentNode = current.nodes.find(candidate => candidate.id === node.id)
    if (currentNode?.type !== 'text_generation') return node
    const { documentGuard: _historicalGuard, ...data } = node.data
    return { ...node, data: { ...data, ...(currentNode.data.documentGuard ? { documentGuard: currentNode.data.documentGuard } : {}) } }
  }),
})

const historyConflict = () => new KnownToolRejectionError('canvas_history_revision_conflict', 'A field or dependency touched by the original command changed. No compensation was executed.')

function mergeUndoFields(applied: Record<string, unknown>, wanted: Record<string, unknown>, current: Record<string, unknown>) {
  const result = { ...current }
  for (const key of new Set([...Object.keys(applied), ...Object.keys(wanted)])) {
    if (same(applied[key], wanted[key]) && Object.hasOwn(applied, key) === Object.hasOwn(wanted, key)) continue
    if (!same(applied[key], current[key]) || Object.hasOwn(applied, key) !== Object.hasOwn(current, key)) throw historyConflict()
    if (Object.hasOwn(wanted, key)) result[key] = wanted[key]
    else delete result[key]
  }
  return result
}

/** Preserve original relative order without moving items inserted by later edits. */
function restorationIndex(wanted: readonly { id: string }[], currentIds: readonly string[], id: string): number {
  const originalIndex = wanted.findIndex(item => item.id === id)
  for (let index = originalIndex + 1; index < wanted.length; index++) {
    const following = currentIds.indexOf(wanted[index]!.id)
    if (following !== -1) return following
  }
  for (let index = originalIndex - 1; index >= 0; index--) {
    const preceding = currentIds.indexOf(wanted[index]!.id)
    if (preceding !== -1) return preceding + 1
  }
  return currentIds.length
}

/** Use the committed native snapshot, not a graph guess from a later receipt recovery. */
function rebaseSequenceBindings(edit: EditSequenceBindingPatch, applied: EditSequence, wanted: EditSequence, current: EditSequence): EditSequenceBindingPatch {
  const locations = (sequence: EditSequence) => new Map(sequence.tracks.flatMap(track => track.clips.map(clip => [clip.id, { track, clip }] as const)))
  const expected = locations(applied), live = locations(current)
  const liveOrder = new Map(current.tracks.map(track => [track.id, track.clips.map(clip => clip.id)]))
  const liveTrackKinds = new Map(current.tracks.map(track => [track.id, track.kind]))
  return { clipChanges: edit.clipChanges.map(change => {
    const targetId = 'trackId' in change ? ('insertClip' in change ? change.insertClip.id : change.removeClipId) : change.clipId
    const before = expected.get(targetId), now = live.get(targetId)
    if ('insertClip' in change) {
      const recordedTrack = applied.tracks.find(track => track.id === change.trackId)
      const restoredTrack = wanted.tracks.find(track => track.id === change.trackId)
      if (before || now || !restoredTrack || recordedTrack?.kind !== current.tracks.find(track => track.id === change.trackId)?.kind ||
          liveTrackKinds.has(change.trackId) && liveTrackKinds.get(change.trackId) !== change.trackKind) throw historyConflict()
      const ids = liveOrder.get(change.trackId) ?? []
      const insertAt = restorationIndex(restoredTrack.clips, ids, targetId)
      ids.splice(insertAt, 0, targetId)
      liveTrackKinds.set(change.trackId, change.trackKind)
      liveOrder.set(change.trackId, ids)
      return { ...change, insertAt }
    }
    if (!before || !now || before.track.id !== now.track.id || before.track.kind !== now.track.kind) throw historyConflict()
    if ('removeClipId' in change) {
      if (now.track.id !== change.trackId || !same(before.clip, now.clip)) throw historyConflict()
      const ids = liveOrder.get(change.trackId)!
      ids.splice(ids.indexOf(targetId), 1)
      if (change.removeEmptyTrack) {
        if (ids.length || [...liveOrder.keys()].at(-1) !== change.trackId) throw historyConflict()
        liveOrder.delete(change.trackId)
        liveTrackKinds.delete(change.trackId)
      }
    } else if (!same(before.clip.source, now.clip.source)) throw historyConflict()
    return change
  }) }
}

function localInverse(applied: WorkflowDocument, current: WorkflowDocument, inverse: readonly CanvasOperation[]): readonly CanvasOperation[] {
  if (current.revision === applied.revision) return inverse
  // Project the original inverse once, so repeated changes to the same item
  // are judged by the net change and never compared to an intermediate graph.
  const wanted = reduceCanvasOperations(applied, inverse).workflow
  const changedNodes = new Set(inverse.flatMap(op => {
    if (op.type === 'edit_text_document') return [op.nodeId]
    if (op.type === 'move_nodes') return Object.keys(op.positions)
    if (op.type === 'remove_nodes') return op.nodeIds
    if (op.type === 'replace_nodes' || op.type === 'restore_nodes' || op.type === 'add_nodes') return op.nodes.map(node=>node.id)
    return []
  }))
  const operations: CanvasOperation[] = []
  for (const id of new Set(inverse.flatMap(op => op.type === 'sequence_patch' ? [op.nodeId] : []))) {
    const from = applied.nodes.find(node => node.id === id), to = wanted.nodes.find(node => node.id === id), live = current.nodes.find(node => node.id === id)
    if (from?.type !== 'edit_sequence' || to?.type !== 'edit_sequence' || live?.type !== 'edit_sequence' ||
      from.data.sequence.id !== live.data.sequence.id) throw historyConflict()
    const sequenceOperations = inverse.filter(op => op.type === 'sequence_patch' && op.nodeId === id)
    const structural = sequenceOperations.flatMap(op => op.type === 'sequence_patch' ? op.edits : [])
      .filter(edit => 'subtitleTrackId' in edit || 'splitAtMs' in edit || 'joinWithClipId' in edit || 'trackId' in edit || 'clipChanges' in edit)
    if (structural.length) {
      if (sequenceOperations.length !== 1 || structural.length !== 1) throw historyConflict()
      const edit = structural[0]!
      const appliedTracks = from.data.sequence.tracks, liveTracks = live.data.sequence.tracks
      if ('clipChanges' in edit) {
        const rebased = rebaseSequenceBindings(edit, from.data.sequence, to.data.sequence, live.data.sequence)
        operations.push({ type: 'sequence_patch', nodeId: id, expectedSequenceRevision: live.data.sequence.revision, edits: [rebased] })
        continue
      }
      if ('subtitleTrackId' in edit) {
        const expected = appliedTracks.find(track => track.id === edit.subtitleTrackId)
        const actual = liveTracks.find(track => track.id === edit.subtitleTrackId)
        if (!same(expected, actual)) throw historyConflict()
        const rebased = edit.insertAt === undefined ? edit : { ...edit,
          insertAt: restorationIndex(to.data.sequence.tracks, liveTracks.map(track => track.id), edit.subtitleTrackId) }
        operations.push({ type: 'sequence_patch', nodeId: id, expectedSequenceRevision: live.data.sequence.revision, edits: [rebased] })
        continue
      }
      if ('splitAtMs' in edit || 'joinWithClipId' in edit) {
        const expectedTrack = appliedTracks.find(track => track.clips.some(clip => clip.id === edit.clipId))
        const actualTrack = liveTracks.find(track => track.clips.some(clip => clip.id === edit.clipId))
        if (!expectedTrack || !actualTrack || expectedTrack.id !== actualTrack.id || expectedTrack.kind !== actualTrack.kind) throw historyConflict()
        const expectedIndex = expectedTrack.clips.findIndex(clip => clip.id === edit.clipId)
        const actualIndex = actualTrack.clips.findIndex(clip => clip.id === edit.clipId)
        if (!same(expectedTrack.clips[expectedIndex], actualTrack.clips[actualIndex])) throw historyConflict()
        if ('joinWithClipId' in edit && !same(expectedTrack.clips[expectedIndex + 1], actualTrack.clips[actualIndex + 1])) throw historyConflict()
        if ('splitAtMs' in edit && liveTracks.some(track => track.clips.some(clip => clip.id === edit.newClipId))) throw historyConflict()
        operations.push({ type: 'sequence_patch', nodeId: id, expectedSequenceRevision: live.data.sequence.revision, edits: [edit] })
        continue
      }
      throw historyConflict()
    }
    const before = new Map(from.data.sequence.tracks.flatMap(track => track.clips).map(clip => [clip.id, clip]))
    const now = new Map(live.data.sequence.tracks.flatMap(track => track.clips).map(clip => [clip.id, clip]))
    const edits: EditSequenceClipPatch[] = []
    for (const clip of to.data.sequence.tracks.flatMap(track => track.clips)) {
      const expected = before.get(clip.id)
      if (!expected) throw historyConflict()
      const fields = (['startMs', 'inMs', 'outMs', 'muted'] as const).filter(key => expected[key] !== clip[key])
      if (!fields.length) continue
      const actual = now.get(clip.id)
      if (!actual || !same(actual.source, expected.source) || fields.some(key => actual[key] !== expected[key])) throw historyConflict()
      edits.push({ clipId: clip.id, ...Object.fromEntries(fields.map(key => [key, clip[key]])) })
    }
    if (edits.length) operations.push({ type: 'sequence_patch', nodeId: id, expectedSequenceRevision: live.data.sequence.revision, edits })
  }
  const nodeOrder = current.nodes.map(node => node.id)
  const referencesNode = (value: unknown, id: string): boolean => {
    if (!value || typeof value!=='object') return false
    return Object.entries(value).some(([key, child]) => /nodeIds?$/iu.test(key) && (child===id || Array.isArray(child) && child.includes(id)) || referencesNode(child,id))
  }
  const hasDependencies = (graph:WorkflowDocument,id:string) => {
    const groupId=graph.nodes.find(node=>node.id===id)?.groupId
    return {
      edges: [...graph.edges, ...(graph.archivedEdges ?? [])].filter(e=>e.sourceNodeId===id||e.targetNodeId===id),
      group: groupId ? (graph.groups ?? []).find(group=>group.id===groupId) : undefined,
      referencedBy: graph.nodes.filter(node=>node.id!==id&&referencesNode(node.data,id)).map(node=>node.id).sort(),
    }
  }
  for (const id of changedNodes) {
    const expected = applied.nodes.find(n=>n.id===id), before = wanted.nodes.find(n=>n.id===id), now = current.nodes.find(n=>n.id===id)
    if (expected && !before) {
      if (!same(now, expected) || !same(hasDependencies(applied,id),hasDependencies(current,id))) throw historyConflict()
      operations.push({type:'remove_nodes',nodeIds:[id]})
      nodeOrder.splice(nodeOrder.indexOf(id), 1)
    } else if (!expected && before) {
      if (now) throw historyConflict()
      const insertAt = restorationIndex(wanted.nodes, nodeOrder, id)
      operations.push({type:'restore_nodes',nodes:[before],insertAt})
      nodeOrder.splice(insertAt, 0, id)
    } else if (expected && before) {
      if (!now || now.type!==expected.type || before.type!==expected.type) throw historyConflict()
      const {data:expectedData,...expectedRest}=expected, {data:beforeData,...beforeRest}=before, {data:nowData,...nowRest}=now
      const next = { ...mergeUndoFields(expectedRest,beforeRest,nowRest), data: mergeUndoFields(expectedData,beforeData,nowData) } as unknown as typeof now
      if (!same(next,now)) operations.push({type:'replace_nodes',nodes:[next]})
    } else throw historyConflict()
  }
  // Deletions already remove incident active edges. Keep the explicit guard
  // for unrelated edge mutations and include only edges still present.
  const interim = operations.length ? reduceCanvasOperations(current,operations).workflow : current
  const edgeOrder = interim.edges.map(edge => edge.id)
  for (const id of new Set([...applied.edges.map(e=>e.id), ...wanted.edges.map(e=>e.id)])) {
    const expected=applied.edges.find(e=>e.id===id), before=wanted.edges.find(e=>e.id===id)
    if (same(expected,before)) continue
    const now=current.edges.find(e=>e.id===id)
    if (!same(expected,now)) throw historyConflict()
    if (before && expected) operations.push({type:'replace_edges',edges:[before]})
    else if (before) {
      const insertAt = restorationIndex(wanted.edges, edgeOrder, id)
      operations.push({type:'connect_edges',edges:[before],insertAt})
      edgeOrder.splice(insertAt, 0, id)
    } else if (edgeOrder.includes(id)) {
      operations.push({type:'disconnect_edges',edgeIds:[id]})
      edgeOrder.splice(edgeOrder.indexOf(id), 1)
    }
  }
  if (!same(applied.archivedEdges??[],wanted.archivedEdges??[])) {
    if (!same(applied.archivedEdges??[],current.archivedEdges??[])) throw historyConflict()
    operations.push({type:'replace_archived_edges',edges:wanted.archivedEdges??[]})
  }
  if (!same(applied.groups??[],wanted.groups??[])) {
    if (!same(applied.groups??[],current.groups??[])) throw historyConflict()
    operations.push({type:'replace_groups',groups:wanted.groups??[]})
  }
  if (!operations.length) throw historyConflict()
  return operations
}

/** Durable Main history uses the same semantic command engine and node-identity ledger as human edits. */
export class CreativeCanvasHistoryService {
  constructor(private readonly d: { projects: CreativeProjectService; repository: WorkflowRepository }) {}
  async apply(input: CreativeCanvasCommand): Promise<CanvasCommandResult> {
    const { scope, ...command } = input
    return this.run(command, scope, 'apply')
  }
  /** A Main-built assistant draft may contain pinned original identities, never raw IPC operations. */
  async applyIntent(command: CanvasCommandEnvelope, scope: CreativeToolScope, authorize: () => Promise<void>): Promise<CanvasCommandResult> {
    return this.run(command, scope, 'apply', undefined, false, authorize, true)
  }
  async applyPreparedSequence(command: CanvasCommandEnvelope, scope: CreativeToolScope, authorize: () => Promise<void>): Promise<CanvasCommandResult> {
    return this.run(command, scope, 'apply', undefined, false, authorize)
  }
  /** Read-only proving primitive for the dedicated Main human retry, not a model tool. */
  async canRetryPrepared(input: CreativeCanvasCommand): Promise<boolean> {
    const {scope,...command}=input
    const project=await this.d.projects.requireProject(scope.projectId), session=await this.d.projects.session(scope.sessionId)
    if(project.id!==session.projectId || session.value.paused || session.value.lifecycle==='archived' ||
      scope.workItemId || command.commandId!==scope.operationId) return false
    const record=await this.d.projects.get<History>('operation',identity(command.commandId))
    if(!record || record.projectId!==scope.projectId) return false
    const current=await this.d.repository.getWorkflow(command.workflowId)
    const owner=await this.d.projects.canvasWorkspaceItemId(current.projectId)
    if(!owner) return false
    await this.d.projects.assertTask(scope.projectId,owner)
    return this.preparedProof(record.value,command,scope,current,owner)
  }
  /** Called only when Main has obtained the outer human journal claim. */
  async retryPrepared(input: CreativeCanvasCommand): Promise<CanvasCommandResult> {
    const {scope,...command}=input
    return this.run(command,scope,'apply',undefined,true)
  }
  private preparedProof(history:History,command:CanvasCommandEnvelope,scope:CreativeToolScope,current:WorkflowDocument,owner:string): boolean {
    return !scope.workItemId && history.kind==='canvas_semantic_history' && history.action==='apply' &&
      history.canvasWorkItemId===owner && history.command.workflowId===command.workflowId &&
      history.fingerprint===creativeFingerprint({command,scope,action:'apply',sourceOperationId:undefined}) &&
      same(history.scope,scope) && same(history.command,command) &&
      current.revision===command.expectedGraphRevision && same(current,history.before) &&
      nativeCanvasCommandEvidence(history,current,canvasCommandFingerprint(command)).state==='prepared'
  }
  async reverse(input: CreativeCanvasHistoryRequest, action: 'undo' | 'redo', authorize?: () => Promise<void>): Promise<CanvasCommandResult> {
    const source = await this.d.projects.get<History>('operation', identity(input.sourceOperationId))
    if (!source || source.projectId !== input.scope.projectId || source.value.kind !== 'canvas_semantic_history' || source.value.phase !== 'canvas_applied' || !source.value.inverse || !source.value.result) throw new WorkbenchInputError('canvas_history_missing', 'The requested Canvas operation has no completed Main history.')
    const previous = source.value
    if (previous.scope.sessionId !== input.scope.sessionId || previous.scope.workItemId !== input.scope.workItemId || previous.command.workflowId !== input.workflowId || (action === 'redo' ? previous.action !== 'undo' : previous.action === 'undo')) throw new WorkbenchInputError('canvas_history_scope_invalid', 'Use the matching operation from this assistant work context.')
    const session = await this.d.projects.session(input.scope.sessionId)
    await this.d.projects.requireProject(input.scope.projectId)
    if (session.projectId !== input.scope.projectId || session.value.lifecycle === 'archived') throw historyConflict()
    const result = source.value.result
    if (result.commandId !== source.value.command.commandId || source.value.payloadFingerprint && source.value.payloadFingerprint !== canvasCommandFingerprint(source.value.command)) throw historyConflict()
    // Once prepared, the original compensation envelope is authoritative.
    // An exact replay can recover its receipt after the graph advances, but
    // must never compute a replacement inverse or acquire dispatch again.
    const existing = await this.d.projects.get<History>('operation', identity(input.commandId))
    if (existing) {
      const original = existing.value
      if (existing.projectId !== input.scope.projectId || original.kind !== 'canvas_semantic_history' ||
        original.action !== action || original.sourceOperationId !== input.sourceOperationId ||
        !same(original.scope, input.scope) || original.command.commandId !== input.commandId ||
        original.command.workflowId !== input.workflowId || original.command.expectedGraphRevision !== input.expectedGraphRevision)
        throw new WorkbenchInputError('canvas_history_identity_conflict', 'This Canvas history identity has different input.')
      return this.run(original.command, input.scope, action, input.sourceOperationId, false, authorize)
    }
    const applied = result.workflow
    const current = await this.d.repository.getWorkflow(input.workflowId)
    if (input.expectedGraphRevision !== current.revision || applied.revision !== result.graphRevision) throw historyConflict()
    const operations = localInverse(applied, current, source.value.inverse)
    return this.run({ commandId: input.commandId, workflowId: input.workflowId, expectedGraphRevision: current.revision, operations }, input.scope, action, input.sourceOperationId, false, authorize)
  }
  private async run(command: CanvasCommandEnvelope, scope: CreativeToolScope, action: History['action'], sourceOperationId?: string, humanPreparedRetry = false, authorizePrepared?: () => Promise<void>, validateConnections = false): Promise<CanvasCommandResult> {
    const project = await this.d.projects.requireProject(scope.projectId), session = await this.d.projects.session(scope.sessionId)
    if (project.id !== session.projectId || command.commandId !== scope.operationId) throw new WorkbenchInputError('canvas_history_scope_invalid', 'Main must supply the matching project and command scope.')
    const current = await this.d.repository.getWorkflow(command.workflowId)
    const workspaceItemId = await this.d.projects.canvasWorkspaceItemId(current.projectId)
    if (!workspaceItemId) throw new WorkbenchInputError('canvas_history_scope_invalid', 'The Canvas workflow has no current native task owner.')
    await this.d.projects.assertTask(scope.projectId, workspaceItemId)
    const id = identity(scope.operationId), fingerprint = creativeFingerprint({ command, scope, action, sourceOperationId })
    let history = await this.d.projects.get<History>('operation', id)
    if (history && (history.projectId !== scope.projectId || history.value.fingerprint !== fingerprint)) throw new WorkbenchInputError('canvas_history_identity_conflict', 'This Canvas history identity has different input.')
    if (history?.value.canvasWorkItemId && history.value.canvasWorkItemId !== workspaceItemId) throw new Error('The original Canvas owner could not be verified.')
    if (history?.value.phase === 'canvas_applied' && history.value.result) {
      const result = history.value.result, fingerprint = history.value.payloadFingerprint
      if (result.commandId !== command.commandId || fingerprint && fingerprint !== canvasCommandFingerprint(command)) throw new Error('The original applied Canvas result could not be verified.')
      return result
    }
    if (history?.value.phase === 'canvas_rejected') throw this.rejected(history.value.rejectionCode!)
    let preparedForThisDispatch = false
    if (humanPreparedRetry && (!history || !this.preparedProof(history.value,command,scope,current,workspaceItemId) || session.value.paused || session.value.lifecycle==='archived'))
      throw new KnownToolRejectionError('canvas_retry_not_proven','Only an unchanged original Canvas command proven never dispatched can be retried.')
    if (humanPreparedRetry) preparedForThisDispatch = true
    if (!history) {
      if (current.appliedCanvasCommands?.some(receipt=>receipt.commandId===command.commandId))
        throw new Error('This Canvas command has an existing native receipt without matching assistant History; inspect the original without redispatch.')
      if (current.revision !== command.expectedGraphRevision) throw new KnownToolRejectionError('canvas_history_revision_conflict', '画板已发生变化，尚未执行。请读取并合并最新内容。 Canvas changed; no command was executed. Read and merge the latest document before continuing.')
      // Prove local shape/graph failures before history preparation or native
      // identity reservation. Persistence and acknowledgement errors below this
      // boundary retain their unknown-outcome semantics.
      let preparedSequenceInverse: readonly CanvasOperation[] | undefined
      try {
        assertCanvasCommandEnvelope(command)
        if (Buffer.byteLength(JSON.stringify(command), 'utf8') > MAX_CANVAS_COMMAND_BYTES) throw new Error('Canvas command exceeds the native size limit.')
        if (authorizePrepared || action !== 'apply') assertPreparedCanvasNodeData(command.operations)
        else assertCreativeCanvasNodeData(command.operations)
        const hasOutputIntent = command.operations.some(operation => operation.type === 'sequence_patch' && sanitizeEditSequenceOutputIntent(operation.edits))
        const prepared = hasOutputIntent ? await this.d.repository.prepareCanvasSequenceCommand(current, command) : command
        const prospective = reduceCanvasOperations(current, prepared.operations).workflow
        if (hasOutputIntent) preparedSequenceInverse = invertCanvasOperations(current, prepared.operations)
        const validation = validateWorkflowArchiveDocument(prospective)
        if (!validation.ok) throw new Error(validation.issues.map(issue => `${issue.code}: ${issue.message}`).join('; '))
        if (action === 'apply' && (!authorizePrepared || validateConnections)) assertCreativeCanvasConnections(command.operations, prospective)
      } catch (error) {
        if (error instanceof KnownToolRejectionError) throw error
        throw new KnownToolRejectionError('creative_canvas_command_invalid', `画板操作无效，尚未执行。请修正节点、连线或目标后重新操作。 Invalid Canvas command; no graph or history was written. ${error instanceof Error ? error.message : 'Invalid native operation.'}`)
      }
      const value: History = { kind: 'canvas_semantic_history', phase: 'canvas_prepared', dispatchState: 'prepared', protocolVersion: 1, payloadFingerprint: canvasCommandFingerprint(command), canvasWorkItemId: workspaceItemId, action, scope, fingerprint, command, before: current, ...(preparedSequenceInverse ? { preparedSequenceInverse } : {}), ...(sourceOperationId ? { sourceOperationId } : {}) }
      await this.d.projects.commit(`${id}:prepare`, { fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: 0, value }], null)
      history = await this.d.projects.get<History>('operation', id)
      preparedForThisDispatch = true
    }
    if (!history) throw new Error('Canvas history preparation was not persisted.')
    if (history.value.canvasWorkItemId && history.value.canvasWorkItemId !== workspaceItemId) throw new Error('The original Canvas owner could not be verified.')
    const payloadFingerprint = canvasCommandFingerprint(history.value.command)
    if (history.value.payloadFingerprint && history.value.payloadFingerprint !== payloadFingerprint) throw new Error('The original Canvas payload could not be verified.')
    let result: CanvasCommandResult
    try {
      if (preparedForThisDispatch && history.value.dispatchState === 'prepared') {
        await authorizePrepared?.()
        // Distinct SQLite keys prevent a competing dispatcher from mistaking an idempotent CAS replay for acquisition.
        const value: History = { ...history.value, dispatchState: 'dispatch_started' }
        await this.d.projects.commit(id + ':dispatch:' + randomUUID(), { fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: history.revision, value }], null)
        history = await this.d.projects.get<History>('operation', id)
        if (!history || history.value.dispatchState !== 'dispatch_started') throw new Error('Canvas dispatch acquisition could not be verified.')
        result = await this.d.repository.applyCanvasCommand(history.value.command)
      } else {
        const evidence=nativeCanvasCommandEvidence(history.value,current,payloadFingerprint)
        if (evidence.state==='prepared') throw new KnownToolRejectionError('canvas_command_not_dispatched', 'This original attempt never acquired dispatch. No Canvas command was executed; inspect the original before starting a new action.')
        if (evidence.state!=='applied') throw new Error('Canvas command outcome is unknown; preserve the original command and do not dispatch again.')
        result=evidence.result
      }
    } catch (error) {
      // Trust only the native, explicit precommit refusal, and verify that the
      // durable graph did not advance. Post-save or untyped errors stay unknown.
      if (history && error instanceof CanvasCommandRejectedError && error.rejection.committed === false && error.rejection.stage !== 'persistence') {
        const observed = await this.d.repository.getWorkflow(command.workflowId)
        if (observed.revision === history.value.before.revision && JSON.stringify(observed) === JSON.stringify(history.value.before)) {
          const value: History = { ...history.value, phase: 'canvas_rejected', rejectionCode: error.rejection.code }
          await this.d.projects.commit(id + ':reject', { fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: history.revision, value }], null)
          throw this.rejected(error.rejection.code)
        }
      }
      throw error
    }
    if (!history) throw new Error('Canvas dispatch state could not be reread.')
    const remapped = remapCanvasOperationNodeIdentities(history.value.command.operations, result.nodeIdentityAssignments)
    // The dispatched intent stays unresolved. Its preflight inverse is fixed to
    // the immutable output facts, including when recovery reads a later graph.
    let inverse = history.value.preparedSequenceInverse ?? invertCanvasOperations(history.value.before, remapped)
    if (result.workflow.revision === result.graphRevision) inverse = rebaseCanvasOperations(result.workflow, historyTargetWithCurrentGuards(history.value.before, result.workflow), inverse)
    const value: History = { ...history.value, phase: 'canvas_applied', inverse, result }
    await this.d.projects.commit(`${id}:complete`, { fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: history.revision, value }], result)
    return result
  }
  private rejected(code: string): KnownToolRejectionError {
    return new KnownToolRejectionError(code, '画板引用校验未通过，尚未保存。请检查原件、连接或模型后修正。 Canvas references were rejected before saving; correct the original, connection or model before a new operation.')
  }
}
