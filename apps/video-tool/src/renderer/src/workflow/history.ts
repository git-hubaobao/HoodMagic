import type {
  CanvasNodeIdentityAssignment,
  CanvasOperation,
  WorkflowDocument,
  WorkflowNode,
} from '@hoodmagic/video-core'
import {
  invertCanvasOperations,
  patchEditSequence,
  rebaseCanvasOperations,
  reduceCanvasOperations,
  remapCanvasOperationNodeIdentities,
  remapCanvasWorkflowNodeIdentities,
  resolveWorkflowGroups,
  sourceJsonValueEqual,
} from '@hoodmagic/video-core'

const HISTORY_LIMIT = 75

export type CanvasHistoryOperationBatch = Readonly<{
  forward: readonly CanvasOperation[]
  inverse: readonly CanvasOperation[]
}>

export type WorkflowHistory = Readonly<{
  past: readonly WorkflowDocument[]
  pastOperations: readonly (CanvasHistoryOperationBatch | undefined)[]
  present: WorkflowDocument
  future: readonly WorkflowDocument[]
  futureOperations: readonly (CanvasHistoryOperationBatch | undefined)[]
}>

const cloneDocument = (document: WorkflowDocument): WorkflowDocument => structuredClone(document)

const cloneAssignments = (
  assignments: readonly CanvasNodeIdentityAssignment[],
): readonly CanvasNodeIdentityAssignment[] => structuredClone(assignments)

// Main advances this guard independently of the user's undoable document. It
// cannot participate in local operation equality or be restored from history.
const withoutMainTextDocumentGuard = (node: WorkflowNode): WorkflowNode => {
  if (node.type !== 'text_generation') return node
  const { documentGuard: _documentGuard, ...data } = node.data
  return { ...node, data }
}

const withoutServerOwnedGenerationState = (node: WorkflowNode): WorkflowNode => {
  if (node.type === 'text_generation') return withoutMainTextDocumentGuard(node)
  if (node.type === 'video_generation') {
    const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = node.data
    return { ...node, data }
  }
  if (node.type === 'image_generation') {
    const {
      selectedRunId: _selectedRunId,
      selectedOutputId: _selectedOutputId,
      selection: _selection,
      stale: _stale,
      ...data
    } = node.data
    return { ...node, data }
  }
  return node
}

const undoableValue = (document: WorkflowDocument): unknown => {
  const {
    viewport: _viewport,
    revision: _revision,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...undoableDocument
  } = document
  return {
    ...undoableDocument,
    nodes: document.nodes.map(withoutServerOwnedGenerationState),
  }
}

const hasUndoableChange = (current: WorkflowDocument, next: WorkflowDocument): boolean =>
  JSON.stringify(undoableValue(current)) !== JSON.stringify(undoableValue(next))

const hasSameGraph = (left: WorkflowDocument, right: WorkflowDocument): boolean =>
  JSON.stringify(left.nodes.map(withoutMainTextDocumentGuard)) ===
    JSON.stringify(right.nodes.map(withoutMainTextDocumentGuard)) &&
  JSON.stringify(left.edges) === JSON.stringify(right.edges) &&
  JSON.stringify(resolveWorkflowGroups(left)) === JSON.stringify(resolveWorkflowGroups(right))

const convertAcknowledgedAddOperations = (
  originalOperations: readonly CanvasOperation[],
  remappedOperations: readonly CanvasOperation[],
  assignments: readonly CanvasNodeIdentityAssignment[],
): readonly CanvasOperation[] => {
  const acceptedDraftNodeIds = new Set(assignments.map((assignment) => assignment.draftNodeId))
  return remappedOperations.flatMap((remappedOperation, operationIndex) => {
    const originalOperation = originalOperations[operationIndex]
    if (
      originalOperation?.type !== 'add_nodes' ||
      remappedOperation.type !== 'add_nodes' ||
      acceptedDraftNodeIds.size === 0
    ) {
      return [remappedOperation]
    }
    const acceptedNodeIndexes = originalOperation.nodes.flatMap((node, nodeIndex) =>
      acceptedDraftNodeIds.has(node.id) ? [nodeIndex] : [],
    )
    if (acceptedNodeIndexes.length === 0) return [remappedOperation]
    if (acceptedNodeIndexes.length === originalOperation.nodes.length) {
      return [{ ...remappedOperation, type: 'restore_nodes' as const }]
    }
    return remappedOperation.nodes.map((node, nodeIndex) => ({
      type: acceptedDraftNodeIds.has(originalOperation.nodes[nodeIndex]?.id ?? '')
        ? ('restore_nodes' as const)
        : ('add_nodes' as const),
      nodes: [node],
      ...(remappedOperation.insertAt === undefined ? {} : { insertAt: remappedOperation.insertAt + nodeIndex }),
    }))
  })
}

const remapHistoryOperations = (
  operations: readonly CanvasOperation[],
  assignments: readonly CanvasNodeIdentityAssignment[],
): readonly CanvasOperation[] => {
  const remapped = remapCanvasOperationNodeIdentities(operations, assignments)
  return convertAcknowledgedAddOperations(operations, remapped, assignments)
}

const remapHistoryOperationBatch = (
  operationBatch: CanvasHistoryOperationBatch | undefined,
  assignments: readonly CanvasNodeIdentityAssignment[],
): CanvasHistoryOperationBatch | undefined => {
  if (!operationBatch) return undefined
  return {
    forward: remapHistoryOperations(operationBatch.forward, assignments),
    inverse: remapHistoryOperations(operationBatch.inverse, assignments),
  }
}

const withAuthoritativeRevision = (local: WorkflowDocument, authoritative: WorkflowDocument): WorkflowDocument => ({
  ...local,
  revision: authoritative.revision,
  createdAt: authoritative.createdAt,
  updatedAt: authoritative.updatedAt,
  nodes: local.nodes.map((node) => {
    if (node.type !== 'text_generation') return node
    const current = authoritative.nodes.find((candidate) => candidate.id === node.id)
    if (current?.type !== 'text_generation') return node
    const { documentGuard: _documentGuard, ...data } = node.data
    return {
      ...node,
      data: {
        ...data,
        ...(current.data.documentGuard ? { documentGuard: structuredClone(current.data.documentGuard) } : {}),
      },
    }
  }),
  ...(authoritative.appliedCanvasCommands
    ? { appliedCanvasCommands: structuredClone(authoritative.appliedCanvasCommands) }
    : {}),
})

/**
 * Applies a Main-issued node assignment to every renderer history reference
 * atomically. The Main reply remains authoritative when the acknowledged
 * graph matches the current history. If the user edited while the command was
 * in flight, retain that later graph after remapping it and advance its
 * persistence metadata to Main's acknowledgement.
 */
export const acknowledgeCanvasHistory = (
  history: WorkflowHistory,
  authoritativeWorkflow: WorkflowDocument,
  assignments: readonly CanvasNodeIdentityAssignment[],
  sequenceOutputPatch?: SequenceHistoryPatch,
): WorkflowHistory => {
  if (sequenceOutputPatch && authoritativeWorkflow.revision > history.present.revision) {
    const live = history.present.nodes.find(node => node.id === sequenceOutputPatch.nodeId)
    const saved = authoritativeWorkflow.nodes.find(node => node.id === sequenceOutputPatch.nodeId)
    if (live?.type === 'edit_sequence' && saved?.type === 'edit_sequence' &&
      live.data.sequence.id === saved.data.sequence.id && live.data.sequence.revision === sequenceOutputPatch.expectedSequenceRevision) {
      const reduced = reduceCanvasOperations(history.present, [sequenceOutputPatch]).workflow
      history = commitHistory(history, reduced, [sequenceOutputPatch])
    }
  }
  const canonicalAssignments = cloneAssignments(assignments)
  const authoritative = remapCanvasWorkflowNodeIdentities(authoritativeWorkflow, canonicalAssignments)
  const remappedPresent = remapCanvasWorkflowNodeIdentities(history.present, canonicalAssignments)
  return {
    past: history.past.map((document) => remapCanvasWorkflowNodeIdentities(document, canonicalAssignments)),
    pastOperations: history.pastOperations.map((batch) => remapHistoryOperationBatch(batch, canonicalAssignments)),
    present: hasSameGraph(remappedPresent, authoritative)
      ? authoritative
      : withAuthoritativeRevision(remappedPresent, authoritative),
    future: history.future.map((document) => remapCanvasWorkflowNodeIdentities(document, canonicalAssignments)),
    futureOperations: history.futureOperations.map((batch) => remapHistoryOperationBatch(batch, canonicalAssignments)),
  }
}

const historyOperationBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  operations?: readonly CanvasOperation[],
): CanvasHistoryOperationBatch | undefined => {
  if (!operations) return undefined
  const reduced = reduceCanvasOperations(current, operations).workflow
  if (!hasSameGraph(reduced, next)) {
    throw new Error('Canvas history operations do not reproduce the committed graph.')
  }
  return {
    forward: structuredClone(operations),
    inverse: invertCanvasOperations(current, operations),
  }
}

const withCurrentVolatileState = (target: WorkflowDocument, current: WorkflowDocument): WorkflowDocument => {
  const next = cloneDocument(target)
  return {
    ...next,
    revision: current.revision,
    createdAt: current.createdAt,
    updatedAt: current.updatedAt,
    viewport: structuredClone(current.viewport),
    nodes: next.nodes.map((node) => {
      const currentNode = current.nodes.find((candidate) => candidate.id === node.id)
      if (node.type === 'edit_sequence' && currentNode?.type === 'edit_sequence' && node.data.sequence.id === currentNode.data.sequence.id) {
        return { ...node, data: { ...node.data, sequence: currentNode.data.sequence } }
      }
      if (node.type === 'text_generation' && currentNode?.type === 'text_generation') {
        const { documentGuard: _documentGuard, ...data } = node.data
        return {
          ...node,
          data: {
            ...data,
            ...(currentNode.data.documentGuard
              ? { documentGuard: structuredClone(currentNode.data.documentGuard) }
              : {}),
          },
        }
      }
      if (
        (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') &&
        currentNode?.type === node.type &&
        currentNode.data.assetId === node.data.assetId
      ) {
        return { ...node, data: { ...node.data, status: currentNode.data.status } }
      }
      if (node.type === 'video_generation' && currentNode?.type === 'video_generation') {
        const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = node.data
        return {
          ...node,
          data: {
            ...data,
            ...(currentNode.data.selectedRunId === undefined ? {} : { selectedRunId: currentNode.data.selectedRunId }),
            ...(currentNode.data.selection === undefined
              ? {}
              : { selection: structuredClone(currentNode.data.selection) }),
            ...(currentNode.data.stale === undefined ? {} : { stale: currentNode.data.stale }),
          },
        }
      }
      if (node.type === 'image_generation' && currentNode?.type === 'image_generation') {
        const {
          selectedRunId: _selectedRunId,
          selectedOutputId: _selectedOutputId,
          selection: _selection,
          stale: _stale,
          ...data
        } = node.data
        return {
          ...node,
          data: {
            ...data,
            ...(currentNode.data.selectedRunId === undefined ? {} : { selectedRunId: currentNode.data.selectedRunId }),
            ...(currentNode.data.selectedOutputId === undefined
              ? {}
              : { selectedOutputId: currentNode.data.selectedOutputId }),
            ...(currentNode.data.selection === undefined
              ? {}
              : { selection: structuredClone(currentNode.data.selection) }),
            ...(currentNode.data.stale === undefined ? {} : { stale: currentNode.data.stale }),
          },
        }
      }
      return node
    }),
  }
}

export const createHistory = (document: WorkflowDocument): WorkflowHistory => ({
  past: [],
  pastOperations: [],
  present: cloneDocument(document),
  future: [],
  futureOperations: [],
})

export const commitHistory = (
  history: WorkflowHistory,
  nextDocument: WorkflowDocument,
  operations?: readonly CanvasOperation[],
): WorkflowHistory => {
  const next = cloneDocument(nextDocument)

  if (!hasUndoableChange(history.present, next)) {
    return { ...history, present: next }
  }

  const operationBatch = historyOperationBatch(history.present, next, operations)
  return {
    past: [...history.past, cloneDocument(history.present)].slice(-HISTORY_LIMIT),
    pastOperations: [...history.pastOperations, operationBatch].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
    futureOperations: [],
  }
}

type SequenceHistoryPatch = Extract<CanvasOperation, { type: 'sequence_patch' }>
export const isSequenceHistoryPatch = (operation: CanvasOperation | undefined): operation is SequenceHistoryPatch =>
  operation?.type === 'sequence_patch'

/** Use the live graph to preserve unrelated changes and allocate a new sequence revision. */
export const sequenceHistoryPatch = (history: WorkflowHistory, direction: 'undo' | 'redo'): SequenceHistoryPatch | undefined => {
  const undo = direction === 'undo'
  const operations = undo ? history.pastOperations.at(-1)?.inverse : history.futureOperations[0]?.forward
  if (operations?.length !== 1 || !isSequenceHistoryPatch(operations[0])) return undefined
  const operation = operations[0]
  const initial = undo ? history.past.at(-1) : history.future[0]
  const opposite = (undo ? history.pastOperations.at(-1)?.forward : history.futureOperations[0]?.inverse)?.[0]
  const snapshot = initial?.nodes.find(node => node.id === operation.nodeId)
  const live = history.present.nodes.find(node => node.id === operation.nodeId)
  if (snapshot?.type !== 'edit_sequence' || live?.type !== 'edit_sequence' || !isSequenceHistoryPatch(opposite)) return undefined
  if (live.data.sequence.id !== snapshot.data.sequence.id || opposite.nodeId !== operation.nodeId) return undefined
  const expected = patchEditSequence(snapshot.data.sequence, snapshot.data.sequence.revision, opposite.edits).sequence
  if (!sourceJsonValueEqual(live.data.sequence.tracks, expected.tracks)) return undefined
  return { ...operation, expectedSequenceRevision: live.data.sequence.revision }
}

export const undoHistory = (history: WorkflowHistory): WorkflowHistory => {
  const previous = history.past.at(-1)
  if (!previous) {
    return history
  }
  const sequenceEdit = isSequenceHistoryPatch(history.pastOperations.at(-1)?.inverse[0])
  const patch = sequenceEdit ? sequenceHistoryPatch(history, 'undo') : undefined
  if (sequenceEdit && !patch) return history

  return {
    past: history.past.slice(0, -1),
    pastOperations: history.pastOperations.slice(0, -1),
    present: patch ? reduceCanvasOperations(history.present, [patch]).workflow : withCurrentVolatileState(previous, history.present),
    future: [cloneDocument(history.present), ...history.future],
    futureOperations: [history.pastOperations.at(-1), ...history.futureOperations],
  }
}

export const redoHistory = (history: WorkflowHistory): WorkflowHistory => {
  const next = history.future[0]
  if (!next) {
    return history
  }
  const sequenceEdit = isSequenceHistoryPatch(history.futureOperations[0]?.forward[0])
  const patch = sequenceEdit ? sequenceHistoryPatch(history, 'redo') : undefined
  if (sequenceEdit && !patch) return history

  return {
    past: [...history.past, cloneDocument(history.present)].slice(-HISTORY_LIMIT),
    pastOperations: [...history.pastOperations, history.futureOperations[0]].slice(-HISTORY_LIMIT),
    present: patch ? reduceCanvasOperations(history.present, [patch]).workflow : withCurrentVolatileState(next, history.present),
    future: history.future.slice(1),
    futureOperations: history.futureOperations.slice(1),
  }
}

export const rebaseCanvasHistoryOperations = (
  operationBase: WorkflowDocument,
  target: WorkflowDocument,
  operations: readonly CanvasOperation[],
): readonly CanvasOperation[] => rebaseCanvasOperations(operationBase, target, operations)
