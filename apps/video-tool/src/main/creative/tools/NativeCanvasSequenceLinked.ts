import { editSequenceDurationMs, sanitizeEditSequenceCommandPatches, type WorkflowDocument } from '@hoodmagic/video-core'
import { isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { EditProject, EditProjectReceipt } from '../../../shared/ipc/editProjects'
import { EditProjectService } from '../../editProjects/EditProjectService'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import type { WorkflowRepository } from '../../workflows/workflowRepository'
import { CreativeAssistantFailure } from '../CreativeAssistantErrors'
import { resolveCanvasIntentScope, selectCanvasIntentScope } from '../../workflows/CanvasIntentScope'
import type { CanvasIntentScope } from '../../../shared/creative/canvasIntent'
import type { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import type { CreativeBusinessPorts } from './CreativeBusinessTools'
import type { NativeCanvasSequencePatchRequest, NativeLinkedSequenceTarget } from './NativeCanvasSequence'

// Main-only capability, propagated by the production port spread, never a named tool.
export const workerTimelineSummary = Symbol('workerTimelineSummary')
export type WorkerTimelinePort = {
  [workerTimelineSummary](graph: WorkflowDocument, nodeId: string): Promise<{
    revision: number; tracks: number; clips: number; subtitleCues: number; durationMs: number
  }>
}
type Ports = WorkerTimelinePort & Required<Pick<CreativeBusinessPorts, 'readLinkedEditProject' | 'patchLinkedEditProject' | 'readLinkedEditProjectOperation'>>
const patchTool = 'canvas_edit_project_patch'
const conflict = () => new KnownToolRejectionError('edit_project_canvas_link_conflict', 'The live document does not belong to this Canvas timeline.')
const stale = () => new KnownToolRejectionError('canvas_history_revision_conflict', 'Read the current Canvas revision before editing its timeline.')
const denied = () => new KnownToolRejectionError('creative_object_not_granted', 'The Canvas timeline is outside the active grant.')
const identityConflict = () => new KnownToolRejectionError('edit_project_operation_identity_conflict', 'The original operation does not authorize this edit.')

function linkedNode(workflow: WorkflowDocument, input: Pick<NativeLinkedSequenceTarget, 'workflowId' | 'nodeId'>) {
  const node = workflow.nodes.find(item => item.id === input.nodeId)
  if (workflow.id !== input.workflowId || node?.type !== 'edit_sequence' || !node.data.editProjectId)
    throw new KnownToolRejectionError('edit_project_canvas_link_missing', 'Open the timeline in Video Editing to adopt it first.')
  return { id: node.data.editProjectId, legacyRevision: node.data.sequence.revision }
}

function exactLink(project: EditProject, workflow: WorkflowDocument, input: Pick<NativeLinkedSequenceTarget, 'workflowId' | 'nodeId'>) {
  const node = linkedNode(workflow, input)
  const link = project.canvas
  if (node.id !== project.id || link?.workflowId !== workflow.id || link.workflowOwnerId !== workflow.projectId ||
      link.nodeId !== input.nodeId || link.legacySequenceRevision !== node.legacyRevision) throw conflict()
  return project
}

// A public tool operation ID is not itself proof of a native write. UI commands,
// other boards and other workers must not satisfy a lost-ack query by collision.
function nativeId(input: NativeLinkedSequenceTarget, editProjectId: string, operationId: string) {
  const { projectId, sessionId, workItemId } = input.scope
  return `linked-${workbenchFingerprint({ tool: patchTool, projectId, sessionId, workItemId, operationId,
    workflowId: input.workflowId, nodeId: input.nodeId, editProjectId })}`
}

function publicReceipt(project: EditProject, operationId: string, key: string, receipt: EditProjectReceipt | undefined) {
  if (!receipt || receipt.editProjectId !== project.id || receipt.operationId !== key || !Number.isSafeInteger(receipt.resultingRevision) ||
      receipt.resultingRevision < 1 || receipt.resultingRevision > project.revision) return null
  return { operationId, editProjectId: project.id, resultingRevision: receipt.resultingRevision }
}

function restrictedPatch(input: NativeCanvasSequencePatchRequest) {
  if (input.commandId !== input.scope.operationId) throw identityConflict()
  const edits = sanitizeEditSequenceCommandPatches(input.edits)
  if (!Number.isSafeInteger(input.expectedSequenceRevision) || input.expectedSequenceRevision < 0 || !edits ||
      edits.some(edit => 'trackId' in edit || 'joinWithClipId' in edit || 'clipChanges' in edit || 'splitAtMs' in edit && edits.length !== 1))
    throw new KnownToolRejectionError('edit_project_patch_invalid', 'Only timing/mute, one split or one text subtitle track change is allowed.')
  return structuredClone(edits)
}

// Called before the outer journal as well: a cached read/patch receipt must
// not disclose a board after the conversation has selected a different one.
export async function linkedCanvasSelection(projects: CreativeProjectService, repository: Pick<WorkflowRepository, 'getWorkflow'>,
  scope: CreativeToolScope, workflowId: string, nodeId: string, pinned?: CanvasIntentScope) {
  // The current canvas worker grant only authorizes canvas_read / canvas_apply.
  if (scope.workItemId !== undefined) throw denied()
  const { projectId, sessionId } = scope
  try {
    let selection = pinned
    if (!selection) {
      const { target, selectionRevision } = await selectCanvasIntentScope(projects, repository,
        { type: 'canvasIntent', action: 'selection', projectId, sessionId })
      if (!target) throw denied()
      selection = { projectId, sessionId, boardId: target.boardId, selectionRevision }
    }
    const workflow = await resolveCanvasIntentScope(projects, repository, selection)
    if (workflow.id !== workflowId) throw denied()
    const node = linkedNode(workflow, { workflowId, nodeId })
    return { workflow, selection, node }
  } catch (error) {
    if (error instanceof CreativeAssistantFailure) throw denied()
    throw error
  }
}

export function createLinkedEditPorts(projects: CreativeProjectService, repository: WorkflowRepository, editProjects: EditProjectService): Ports {
  async function admission(scope: CreativeToolScope, operationId: string) {
    const record = await projects.get('operation', operationId)
    const saved = record?.value.scope
    if (!record || record.id !== operationId || record.projectId !== scope.projectId || record.value.tool !== patchTool ||
        !isRecord(saved) || saved.projectId !== scope.projectId || saved.sessionId !== scope.sessionId ||
        saved.workItemId !== scope.workItemId || saved.operationId !== operationId) return undefined
    return record.value
  }

  async function target(input: NativeLinkedSequenceTarget, authorize: () => Promise<void>, mode: 'read' | 'write' | 'recover') {
    await authorize()
    try {
      const { workflow, selection, node } = await linkedCanvasSelection(projects, repository, input.scope, input.workflowId, input.nodeId)
      // A receipt survives unrelated graph edits, but not a detached or moved document.
      if (!Number.isSafeInteger(input.expectedGraphRevision) || input.expectedGraphRevision < 0 ||
          (mode === 'recover' ? input.expectedGraphRevision > workflow.revision : input.expectedGraphRevision !== workflow.revision)) throw stale()
      const project = exactLink(await editProjects.get(node.id), workflow, input)
      if (mode !== 'write') {
        const latest = await linkedCanvasSelection(projects, repository, input.scope, input.workflowId, input.nodeId, selection)
        if (mode === 'read' && latest.workflow.revision !== workflow.revision) throw stale()
        exactLink(project, latest.workflow, input)
      }
      return { project, workflow, selection }
    } catch (error) {
      if (error instanceof CreativeAssistantFailure) throw denied()
      if (error instanceof Error && ['edit_project_not_found', 'edit_project_canvas_link_conflict', 'edit_project_id_invalid'].includes(error.message)) throw conflict()
      throw error
    }
  }

  // A normal get can repair or confirm a pending link. Without a graph lock
  // or a graph reader, get only snapshots settled records and fails on pending
  // recovery. Validate both sides against the grant's graph instead.
  const snapshot = new EditProjectService(repository.dataDirectory, {
    getWorkflow: async () => { throw denied() }, adoptEditProject: async () => { throw denied() },
  })
  return {
    async [workerTimelineSummary](graph, nodeId) {
      const input = { workflowId: graph.id, nodeId }
      const { id } = linkedNode(graph, input)
      const { sequence, revision } = exactLink(await snapshot.get(id), graph, input)
      return { revision, tracks: sequence.tracks.length, durationMs: editSequenceDurationMs(sequence),
        clips: sequence.tracks.reduce((n, t) => n + t.clips.length, 0),
        subtitleCues: sequence.tracks.reduce((n, t) => n + (t.cues?.length ?? 0), 0) }
    },
    readLinkedEditProject: async (input, authorize) => (await target(input, authorize, 'read')).project,
    patchLinkedEditProject: async (input, authorize) => {
      const edits = restrictedPatch(input)
      const { project, workflow, selection } = await target(input, authorize, 'write')
      const { scope, commandId, workflowId, expectedGraphRevision, expectedSequenceRevision, nodeId } = input
      const original = await admission(scope, commandId)
      const fingerprint = workbenchFingerprint({ tool: patchTool, projectId: scope.projectId, sessionId: scope.sessionId,
        workItemId: scope.workItemId, input: { workflowId, nodeId, expectedGraphRevision, expectedSequenceRevision, edits } })
      if (original?.phase !== 'executing') throw identityConflict()
      // Older journal adapters persisted the fingerprint only on the admission receipt.
      if (original.fingerprint === undefined) {
        const admitted = await projects.replay(`${commandId}:admit`, { operationId: commandId, fingerprint, tool: patchTool, scope })
        if (!admitted) throw identityConflict()
      } else if (original.fingerprint !== fingerprint) throw identityConflict()
      // Authorizers may read the graph (non-reentrant lock). Recheck the exact
      // locked graph after authorization and retain it through the native CAS.
      await authorize()
      return repository.withWorkflowSubmission(workflowId, () => repository.withWorkflowLock(workflowId, async current => {
        if (current.revision !== expectedGraphRevision) throw stale()
        if (current.projectId !== workflow.projectId) throw conflict()
        exactLink(project, current, input)
        const getWorkflow = async (id: string) => {
          if (id !== current.id) throw denied()
          return current
        }
        // EditProjectService.apply calls get(), which normally takes the same
        // graph lock for orphan repair. Use its existing graph port with the
        // already locked snapshot, same store, project CAS and observers.
        const locked = new EditProjectService(repository.dataDirectory, {
          getWorkflow,
          adoptEditProject: async () => { throw conflict() },
        })
        exactLink(await locked.get(project.id), current, input)
        // Never repeat an old, unscoped write under the new operation key.
        if (await locked.getOperation({ editProjectId: project.id, operationId: commandId })) throw identityConflict()
        await linkedCanvasSelection(projects, { getWorkflow }, scope, workflowId, nodeId, selection)
        const session = await projects.session(scope.sessionId)
        if (session.value.paused || session.value.lifecycle === 'archived' || session.projectId !== scope.projectId) throw denied()
        const guarded = new Set([selection.boardId, workflowId, nodeId, project.id])
        if ((await projects.list('lease', scope.projectId)).some(row => row.value.active && guarded.has(String(row.value.targetId))))
          throw new KnownToolRejectionError('edit_project_manual_takeover', 'Manual editing takes precedence over automatic edits.')
        try {
          const result = await locked.apply({ editProjectId: project.id, expectedRevision: expectedSequenceRevision,
            operationId: nativeId(input, project.id, commandId), type: 'patch', edits })
          return { ...result, receipt: { ...result.receipt, operationId: commandId } }
        } catch (error) {
          const code = error instanceof Error ? error.message.split(':', 1)[0] : undefined
          if (code && /^(?:edit_project_(?:revision_conflict|no_change|operation_identity_conflict|track_locked)|sequence_(?:patch_invalid|clip_missing|clip_range_invalid|split_invalid|subtitle_track_invalid))$/u.test(code))
            throw new KnownToolRejectionError(code, 'The edit project did not change. Reread its live revision and check the requested edit.')
          throw error
        }
      }))
    },
    readLinkedEditProjectOperation: async (input, authorize) => {
      const { project } = await target(input, authorize, 'recover')
      const { scope, originalOperationId: operationId } = input
      const original = await admission(scope, operationId)
      if (!original || !['executing', 'reconciliation_required', 'completed'].includes(String(original.phase))) return null
      const key = nativeId(input, project.id, operationId)
      const receipt = await editProjects.getOperation({ editProjectId: project.id, operationId: key })
      if (receipt) return publicReceipt(project, operationId, key, receipt)
      // Pre-namespace receipts are safe only with a completed, exact journal
      // target and matching native acknowledgement. Never infer a lost one.
      const prior = original.receipt
      if (original.phase !== 'completed' || !isRecord(prior) || prior.operationId !== operationId || prior.tool !== patchTool ||
          prior.projectId !== scope.projectId || prior.sessionId !== scope.sessionId || prior.workItemId !== scope.workItemId ||
          prior.effect !== 'committed' || !Array.isArray(prior.targets) || !prior.targets.some(ref => isRecord(ref) &&
            ref.kind === 'canvas_node' && ref.parentId === input.workflowId && ref.id === input.nodeId) || !isRecord(prior.result)) return null
      const saved = prior.result.receipt
      if (!isRecord(saved) || saved.editProjectId !== project.id || saved.operationId !== operationId) return null
      const old = await editProjects.getOperation({ editProjectId: project.id, operationId })
      return old && old.resultingRevision === saved.resultingRevision ? publicReceipt(project, operationId, operationId, old) : null
    },
  }
}
