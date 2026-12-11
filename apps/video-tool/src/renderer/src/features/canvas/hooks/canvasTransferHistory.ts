import {
  invertCanvasOperations, reduceCanvasOperations,
  type CanvasOperation, type WorkflowDocument,
} from '@hoodmagic/video-core'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import { deriveCanvasOperations, sameCanvasValue } from '../application/canvasOperationDerivation'
import { deriveCanvasTransferInverse, previewPendingCanvasTransferHistory } from './pendingCanvasTransferHistory'

// Missing is not undefined: deleting a field must not become an explicit value.
const missing = Symbol('missing Canvas field')
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const cloneValue = (value: unknown): unknown => value === missing ? missing : structuredClone(value)
const conflict = (kind: string): never => {
  throw new Error(`Stale workflow revision: the same ${kind} changed locally and remotely.`)
}

/** Three-way safe DTO merge. Arrays and discriminated bindings stay atomic. */
function mergeValue(base: unknown, local: unknown, remote: unknown, kind: string, atomic = false): unknown {
  if (sameCanvasValue(local, base)) return cloneValue(remote)
  if (sameCanvasValue(remote, base) || sameCanvasValue(local, remote)) return cloneValue(local)
  if (atomic || !record(base) || !record(local) || !record(remote)) return conflict(kind)
  if ('mode' in base && (base.mode !== local.mode || base.mode !== remote.mode)) return conflict(kind)
  const typeChanged = 'type' in base && (base.type !== local.type || base.type !== remote.type)
  const merged: Record<string, unknown> = {}
  // Keep publication key order; canonical Workbench JSON can have different
  // object order from a hydrated local document without being an edit.
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)])) {
    const value = mergeValue(
      Object.hasOwn(base, key) ? base[key] : missing,
      Object.hasOwn(local, key) ? local[key] : missing,
      Object.hasOwn(remote, key) ? remote[key] : missing,
      kind,
      // Never mix dirty legacy data into a different generation node schema.
      typeChanged && key === 'data',
    )
    if (value !== missing) merged[key] = value
  }
  return merged
}

function mergeEntities<T extends { id: string }>(
  base: readonly T[], local: readonly T[], remote: readonly T[], kind: string,
): T[] {
  const baseById = new Map(base.map((item) => [item.id, item]))
  const localById = new Map(local.map((item) => [item.id, item]))
  const remoteById = new Map(remote.map((item) => [item.id, item]))
  // Remote entities retain their order. Only genuine local-only drafts append;
  // absence from an old local snapshot is not deletion of a remote addition.
  return [...new Set([...remoteById.keys(), ...localById.keys(), ...baseById.keys()])].flatMap((id) => {
    const merged = mergeValue(
      baseById.has(id) ? baseById.get(id) : missing,
      localById.has(id) ? localById.get(id) : missing,
      remoteById.has(id) ? remoteById.get(id) : missing,
      kind,
    )
    return merged === missing ? [] : [merged as T]
  })
}

export function mergeCanvasPublication(
  acknowledged: WorkflowDocument, local: WorkflowDocument, publication: WorkflowDocument,
): WorkflowDocument {
  const nodes = mergeEntities(acknowledged.nodes, local.nodes, publication.nodes, 'node')
  const edges = mergeEntities(acknowledged.edges, local.edges, publication.edges, 'connection')
  const nodeIds = new Set(nodes.map((node) => node.id))
  if (edges.some((edge) => !nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)))
    throw new Error('Stale workflow revision: a pending connection references a removed node.')
  return {
    ...structuredClone(publication),
    nodes, edges,
    ...(local.groups !== undefined || publication.groups !== undefined
      ? { groups: mergeEntities(acknowledged.groups ?? [], local.groups ?? [], publication.groups ?? [], 'group') }
      : {}),
    viewport: structuredClone(local.viewport),
  }
}

/**
 * Adds exactly one history entry while retaining unrelated dirty edits. The
 * redo operation is restore_nodes, never add_nodes: Main must reuse the durable
 * node and its independently stored V1 instead of allocating another identity.
 */
export function integrateCanvasTransferHistory(
  history: WorkflowHistory,
  acknowledged: WorkflowDocument,
  event: ChatResultCanvasTransferredEvent,
): { history: WorkflowHistory; operationsToSave: readonly CanvasOperation[] } {
  if ([history.present, acknowledged, event.beforeWorkflow, event.workflow].some((workflow) =>
    workflow.id !== event.receipt.workflowId || workflow.projectId !== event.receipt.targetWorkspaceItemId))
    throw new Error('Canvas transfer owner mismatch.')
  if (acknowledged.revision >= event.workflow.revision) {
    const recovered = previewPendingCanvasTransferHistory(history, [event])
    if (recovered.conflicts.length) throw recovered.conflicts[0]!.error
    if (!recovered.integratedOperationIds.length) throw new Error('Stale workflow revision: Canvas transfer is not loaded yet.')
    return { history: recovered.history, operationsToSave: [] }
  }
  // Publication includes every command committed during graph → V1 → roots.
  // Merge pending local intent onto that complete graph, never onto the older
  // beforeWorkflow (doing so turns interleaved remote additions into deletions).
  const present = mergeCanvasPublication(acknowledged, history.present, event.workflow)
  const reverse = deriveCanvasTransferInverse(present, event)
  const forward = invertCanvasOperations(present, reverse)
  const before = reduceCanvasOperations(present, reverse).workflow
  const next = commitHistory({ ...history, present: before }, present, forward)
  const operationsToSave = deriveCanvasOperations(event.workflow, present)
  const saved = operationsToSave.length ? reduceCanvasOperations(event.workflow, operationsToSave).workflow : event.workflow
  if (!sameCanvasValue(saved.nodes, present.nodes) || !sameCanvasValue(saved.edges, present.edges) ||
    !sameCanvasValue(saved.groups ?? [], present.groups ?? []))
    throw new Error('Stale workflow revision: pending Canvas operations do not reproduce the merged publication.')
  return {
    history: next,
    operationsToSave,
  }
}
