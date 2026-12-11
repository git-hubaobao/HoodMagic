import { randomUUID } from 'node:crypto'
import type { WorkflowInstance } from '../../shared/ipc/workflowInstance'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasLocalMediaIdentity, CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'
import { canvasFilmName, freezeAvRender, selectAvOutput } from './CanvasAvOutput'

export type AvStartRequest = CanvasLocalMediaRequest & { action: Extract<CanvasLocalMediaRequest['action'], { kind: 'run_recipe' }> }
export type AvLineage = NonNullable<CanvasLocalMediaReceipt['lineage']>
export type AvEntry = {
  actor: string; request: AvStartRequest; name: string; upstream?: CanvasLocalMediaRequest;
  render?: ReturnType<typeof freezeAvRender>; sequenceId?: string;
  routes?: AvOutputRoutes; failure?: string;
  upstreamDispatched?: true; renderDispatched?: true; lineage?: AvLineage;
  templateInstance?: WorkflowInstance; templateAdoptionId?: string; templateAdoption?: { commandId: string; graphRevision: number }
}
type AvOutputRoutes = Pick<AvLineage['inputs'][number], 'edgeId' | 'sourceNodeId' | 'sourcePort' | 'targetTrack'>[]
export type AvJournal = { version: 1; entries: AvEntry[] }

export function freezeAvEntry(document: WorkflowDocument, request: AvStartRequest, actor: string): AvEntry | undefined {
  const selected = selectAvOutput(document, request)
  if (!selected) return undefined
  const output = document.nodes.find(node => node.id === request.nodeId)
  const name = canvasFilmName(request.action.name ?? (output?.type === 'local_media_recipe' ? output.data.name : undefined) ?? 'Film')
  const entry: AvEntry = { request, actor, name }
  if (selected.failure !== undefined) return { ...entry, failure: selected.failure }
  return { ...entry, routes: selected.routes, sequenceId: selected.sequenceId,
    upstream: { workflowId: document.id, operationId: randomUUID(), nodeId: selected.routes[0]!.sourceNodeId,
      expectedGraphRevision: document.revision, action: { kind: 'run_recipe' } },
    render: freezeAvRender(document, selected.outputNodeId, request.nodeId, randomUUID()) }
}

export function avReceipt(entry: AvEntry, state: CanvasLocalMediaReceipt['state'], current: boolean, errorCode?: string,
  result?: CanvasLocalMediaReceipt): CanvasLocalMediaReceipt {
  const { workflowId, operationId, nodeId } = entry.request
  return { workflowId, operationId, nodeId, state, current, name: entry.name, workflowRun: true,
    ...(entry.render ? { sequenceRevision: entry.render.action.expectedSequenceRevision } : {}),
    ...(entry.lineage ? { lineage: entry.lineage } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(result?.durationMs !== undefined ? { durationMs: result.durationMs } : {}),
    ...(result?.artifacts ? { artifacts: result.artifacts } : {}) }
}

export function checkedAvChild(request: CanvasLocalMediaRequest, result: CanvasLocalMediaReceipt | undefined) {
  if (result && (request.workflowId !== result.workflowId || request.operationId !== result.operationId || request.nodeId !== result.nodeId ||
    (request.action.kind === 'render_sequence' && request.action.expectedSequenceRevision !== result.sequenceRevision)))
    throw new Error('workflow_av_receipt_mismatch')
  return result
}

export const locateAvEntry = (journal: AvJournal, id: CanvasLocalMediaIdentity) =>
  journal.entries.find(entry => entry.request.operationId === id.operationId)
