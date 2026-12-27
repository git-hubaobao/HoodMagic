import type { CanvasNodeIdentityAssignment } from './canvasNodeIdentityAssignment'
import type { CanvasOperation } from './canvasOperationTypes'
import { isDocumentSourceNode } from './workflowDocumentSource'
import { patchEditSequence } from './editSequence'
import type { WorkflowDocument, WorkflowGroup, WorkflowPosition } from './shared/types/workflow'
import { clearDisconnectedStoryboardInputs, retainDeletedStoryboardSourceHints } from './workflowStoryboard'
import { sanitizeWorkflowEdge } from './workflowEdge'
import { resolveWorkflowGroups, sanitizeWorkflowGroup } from './workflowGroup'

export type { CanvasOperation, CanvasTextDocumentSelection } from './canvasOperationTypes'

export const MAX_CANVAS_OPERATIONS_PER_BATCH = 1_000
export const MAX_CANVAS_COMMAND_ID_LENGTH = 128
export const MAX_CANVAS_COMMAND_BYTES = 2 * 1024 * 1024

export type CanvasCommandEnvelope = Readonly<{
  commandId: string
  workflowId: string
  expectedGraphRevision: number
  operations: readonly CanvasOperation[]
}>

export type CanvasCommandResult = Readonly<{
  commandId: string
  workflow: WorkflowDocument
  graphRevision: number
  changedNodeIds: readonly string[]
  changedEdgeIds: readonly string[]
  nodeIdentityAssignments: readonly CanvasNodeIdentityAssignment[]
  duplicate: boolean
}>

export class InvalidCanvasCommandError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidCanvasCommandError'
  }
}

const hasControlCharacter = (value: string): boolean => {
  for (const character of value) {
    const codeUnit = character.charCodeAt(0)
    if (codeUnit <= 0x1f || codeUnit === 0x7f) {
      return true
    }
  }
  return false
}

const canonicalId = (value: string, label: string): string => {
  if (
    value.length === 0 ||
    value.length > MAX_CANVAS_COMMAND_ID_LENGTH ||
    value.trim() !== value ||
    hasControlCharacter(value)
  ) {
    throw new InvalidCanvasCommandError(`${label} must be a canonical identifier.`)
  }
  return value
}

const uniqueIds = (values: readonly string[], label: string): readonly string[] => {
  const ids = values.map((value) => canonicalId(value, label))
  if (new Set(ids).size !== ids.length) {
    throw new InvalidCanvasCommandError(`${label} values must be unique within an operation.`)
  }
  return ids
}

const assertPosition = (position: WorkflowPosition): void => {
  if (
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.y) ||
    Math.abs(position.x) > 1_000_000 ||
    Math.abs(position.y) > 1_000_000
  ) {
    throw new InvalidCanvasCommandError('Canvas node position is invalid.')
  }
}

const insertionIndex = (value: number | undefined, length: number, label: string): number => {
  if (value === undefined) return length
  if (!Number.isSafeInteger(value) || value < 0 || value > length) {
    throw new InvalidCanvasCommandError(`${label} must be a valid insertion index.`)
  }
  return value
}

const canonicalGroups = (groups: readonly WorkflowGroup[]): WorkflowGroup[] => {
  if (!Array.isArray(groups) || groups.length > MAX_CANVAS_OPERATIONS_PER_BATCH) {
    throw new InvalidCanvasCommandError('replace_groups must contain at most 1000 groups.')
  }
  const seen = new Set<string>()
  return groups.map((candidate) => {
    const group = sanitizeWorkflowGroup(candidate)
    if (!group || group.id !== candidate.id || group.name !== candidate.name) {
      throw new InvalidCanvasCommandError('replace_groups contains an invalid group.')
    }
    canonicalId(group.id, 'groupId')
    if (seen.has(group.id)) {
      throw new InvalidCanvasCommandError('replace_groups groupIds must be unique.')
    }
    seen.add(group.id)
    return structuredClone(group)
  })
}

export const assertCanvasCommandEnvelope = (command: CanvasCommandEnvelope): void => {
  canonicalId(command.commandId, 'commandId')
  canonicalId(command.workflowId, 'workflowId')
  if (!Number.isSafeInteger(command.expectedGraphRevision) || command.expectedGraphRevision < 0) {
    throw new InvalidCanvasCommandError('expectedGraphRevision must be a non-negative safe integer.')
  }
  if (command.operations.length === 0 || command.operations.length > MAX_CANVAS_OPERATIONS_PER_BATCH) {
    throw new InvalidCanvasCommandError(
      `Canvas command must contain between 1 and ${MAX_CANVAS_OPERATIONS_PER_BATCH} operations.`,
    )
  }
}

export type CanvasOperationReduction = Readonly<{
  workflow: WorkflowDocument
  changedNodeIds: readonly string[]
  changedEdgeIds: readonly string[]
}>

export const reduceCanvasOperations = (
  workflow: WorkflowDocument,
  operations: readonly CanvasOperation[],
): CanvasOperationReduction => {
  if (operations.length === 0 || operations.length > MAX_CANVAS_OPERATIONS_PER_BATCH) {
    throw new InvalidCanvasCommandError('Canvas operation batch size is invalid.')
  }
  let nodes = [...workflow.nodes]
  let edges = [...workflow.edges]
  let archivedEdges = workflow.archivedEdges === undefined ? undefined : structuredClone(workflow.archivedEdges)
  let groups = workflow.groups === undefined ? undefined : structuredClone(workflow.groups)
  const changedNodeIds = new Set<string>()
  const changedEdgeIds = new Set<string>()

  for (const operation of operations) {
    if (operation.type === 'replace_archived_edges') {
      if (!Array.isArray(operation.edges) || operation.edges.length > 10_000 ||
        operation.edges.some(edge => !sanitizeWorkflowEdge(edge)) || new Set(operation.edges.map(edge => edge.id)).size !== operation.edges.length)
        throw new InvalidCanvasCommandError('Archived connection records are invalid.')
      archivedEdges = structuredClone([...operation.edges])
      continue
    }
    if (operation.type === 'add_nodes' || operation.type === 'restore_nodes') {
      const ids = uniqueIds(
        operation.nodes.map((node) => node.id),
        'nodeId',
      )
      const existing = new Set(nodes.map((node) => node.id))
      if (ids.some((id) => existing.has(id))) {
        throw new InvalidCanvasCommandError(`${operation.type} cannot replace an existing node.`)
      }
      const inserted = operation.nodes.map((node) => {
        assertPosition(node.position)
        if (node.type !== 'edit_sequence' || !node.data.editProjectId) return node
        // Graph clones and undo restore a legacy snapshot, never a writable alias. A
        // restore with the original node ID can recover its existing project in Main.
        const { editProjectId: _editProjectId, ...data } = node.data
        return { ...node, data }
      })
      const insertAt = insertionIndex(operation.insertAt, nodes.length, `${operation.type}.insertAt`)
      nodes = [...nodes.slice(0, insertAt), ...structuredClone(inserted), ...nodes.slice(insertAt)]
      ids.forEach((id) => {
        changedNodeIds.add(id)
      })
      continue
    }

    if (operation.type === 'remove_nodes') {
      const ids = new Set(uniqueIds(operation.nodeIds, 'nodeId'))
      const removedEdgeIds = new Set(
        edges.filter((edge) => ids.has(edge.sourceNodeId) || ids.has(edge.targetNodeId)).map((edge) => edge.id),
      )
      const retainedNodes = retainDeletedStoryboardSourceHints(nodes, edges, ids)
      retainedNodes.forEach((node, index) => { if (node !== nodes[index]) changedNodeIds.add(node.id) })
      nodes = retainedNodes.filter((node) => !ids.has(node.id))
      if (archivedEdges) archivedEdges = archivedEdges.filter(edge => !ids.has(edge.sourceNodeId) && !ids.has(edge.targetNodeId))
      edges = edges.filter((edge) => !removedEdgeIds.has(edge.id))
      ids.forEach((id) => {
        changedNodeIds.add(id)
      })
      removedEdgeIds.forEach((id) => {
        changedEdgeIds.add(id)
      })
      continue
    }

    if (operation.type === 'move_nodes') {
      const ids = uniqueIds(Object.keys(operation.positions), 'nodeId')
      const existing = new Set(nodes.map((node) => node.id))
      if (ids.some((id) => !existing.has(id))) {
        throw new InvalidCanvasCommandError('move_nodes references a missing node.')
      }
      Object.values(operation.positions).forEach((position) => {
        assertPosition(position)
      })
      const positions = operation.positions
      nodes = nodes.map((node) => {
        const position = positions[node.id]
        return position ? { ...node, position: structuredClone(position) } : node
      })
      ids.forEach((id) => {
        changedNodeIds.add(id)
      })
      continue
    }

    if (operation.type === 'sequence_patch') {
      canonicalId(operation.nodeId, 'nodeId')
      const target = nodes.find(node => node.id === operation.nodeId)
      if (target?.type !== 'edit_sequence') throw new InvalidCanvasCommandError('Sequence edits require a timeline node.')
      if (target.data.editProjectId) throw new InvalidCanvasCommandError('sequence_owned_by_edit_project')
      let sequence: typeof target.data.sequence
      try {
        sequence = patchEditSequence(target.data.sequence, operation.expectedSequenceRevision, operation.edits).sequence
      } catch (error) {
        throw new InvalidCanvasCommandError(error instanceof Error ? error.message : 'sequence_patch_invalid')
      }
      nodes = nodes.map(node => node === target ? { ...target, data: { ...target.data, sequence } } : node)
      changedNodeIds.add(target.id)
      continue
    }

    if (operation.type === 'edit_text_document') {
      canonicalId(operation.nodeId, 'nodeId')
      if (typeof operation.documentText !== 'string' || operation.documentText.length > 200_000) {
        throw new InvalidCanvasCommandError('Document text must contain at most 200000 characters.')
      }
      const target = nodes.find((node) => node.id === operation.nodeId)
      if (target?.type !== 'text_generation') throw new InvalidCanvasCommandError('Document edits require a text node.')
      if (operation.selection) {
        if (Boolean(operation.selection.runId) !== Boolean(operation.selection.artifactId))
          throw new InvalidCanvasCommandError('Incomplete text selection identity.')
        if (operation.selection.runId) canonicalId(operation.selection.runId, 'runId')
        if (operation.selection.artifactId) canonicalId(operation.selection.artifactId, 'artifactId')
        if (!Number.isSafeInteger(operation.selection.revision) || operation.selection.revision < 0)
          throw new InvalidCanvasCommandError('Invalid text selection revision.')
      }
      if (Object.hasOwn(operation, 'importedSelection')) {
        const expected = operation.importedSelection
        if (expected !== null && (!expected || !['pinned', 'fallback'].includes(expected.mode))) throw new InvalidCanvasCommandError('Invalid historical text selection.')
        if (expected) { canonicalId(expected.snapshotId, 'snapshotId'); canonicalId(expected.outputId, 'outputId') }
        const actual = target.importedSelection
        if (expected === null ? Boolean(actual) : !actual || actual.snapshotId !== expected!.snapshotId || actual.outputId !== expected!.outputId || actual.mode !== expected!.mode) throw new InvalidCanvasCommandError('The historical text selection changed while editing.')
      }
      // Saving a document creates an editable local copy. Its immutable imported
      // original stays in history, but must no longer override downstream text.
      const { importedSelection: _historicalSelection, ...editable } = target
      nodes = nodes.map((node) =>
        node.id === target.id ? { ...editable, data: { ...target.data, documentText: operation.documentText } } : node,
      )
      changedNodeIds.add(target.id)
      continue
    }
    if (operation.type === 'replace_nodes') {
      const ids = uniqueIds(
        operation.nodes.map((node) => node.id),
        'nodeId',
      )
      const replacements = new Map(operation.nodes.map((node) => [node.id, node]))
      if (ids.some((id) => !nodes.some((node) => node.id === id))) {
        throw new InvalidCanvasCommandError('replace_nodes references a missing node.')
      }
      operation.nodes.forEach((node) => {
        assertPosition(node.position)
      })
      nodes = nodes.map((node) => {
        const replacement = replacements.get(node.id)
        // Renaming, revision refresh and their inverses must keep the same original.
        if (replacement && (isDocumentSourceNode(node)
          ? replacement.type !== node.type || replacement.data.documentId !== node.data.documentId
          : isDocumentSourceNode(replacement))) {
          throw new InvalidCanvasCommandError('A document source cannot be rebound by replacing a node.')
        }
        if (replacement && (node.type === 'edit_sequence' || replacement.type === 'edit_sequence') &&
            (node.type !== 'edit_sequence' || replacement.type !== 'edit_sequence' ||
             node.data.editProjectId !== replacement.data.editProjectId ||
             JSON.stringify(node.data.sequence) !== JSON.stringify(replacement.data.sequence))) {
          throw new InvalidCanvasCommandError('Timeline content can only be modified by sequence_patch.')
        }
        if (
          replacement &&
          replacement.type !== 'video_asset' &&
          node.type === 'video_generation' &&
          (node.data.functionMode === 'video_editor' || node.data.functionMode === 'video_extender')
        ) {
          const fixedMode =
            node.data.functionMode === 'video_extender' || node.data.generationMode === 'extend' ? 'extend' : 'edit'
          if (
            replacement.type !== 'video_generation' ||
            replacement.data.generationMode !== fixedMode ||
            (fixedMode === 'extend'
              ? !['video_editor', 'video_extender'].includes(replacement.data.functionMode ?? '')
              : replacement.data.functionMode !== 'video_editor')
          )
            throw new InvalidCanvasCommandError('A fixed video operation node cannot change its operation.')
        }
        return replacement ? structuredClone(replacement) : node
      })
      ids.forEach((id) => {
        changedNodeIds.add(id)
      })
      continue
    }

    if (operation.type === 'connect_edges') {
      const ids = uniqueIds(
        operation.edges.map((edge) => edge.id),
        'edgeId',
      )
      const existingEdges = new Set(edges.map((edge) => edge.id))
      const existingNodes = new Set(nodes.map((node) => node.id))
      if (ids.some((id) => existingEdges.has(id))) {
        throw new InvalidCanvasCommandError('connect_edges cannot replace an existing edge.')
      }
      if (
        operation.edges.some((edge) => !existingNodes.has(edge.sourceNodeId) || !existingNodes.has(edge.targetNodeId))
      ) {
        throw new InvalidCanvasCommandError('connect_edges references a missing node.')
      }
      const insertAt = insertionIndex(operation.insertAt, edges.length, 'connect_edges.insertAt')
      edges = [...edges.slice(0, insertAt), ...structuredClone(operation.edges), ...edges.slice(insertAt)]
      ids.forEach((id) => {
        changedEdgeIds.add(id)
      })
      continue
    }

    if (operation.type === 'disconnect_edges') {
      const ids = new Set(uniqueIds(operation.edgeIds, 'edgeId'))
      const reset = clearDisconnectedStoryboardInputs(nodes, edges.filter(edge => ids.has(edge.id)))
      reset.forEach((node, index) => { if (node !== nodes[index]) changedNodeIds.add(node.id) })
      nodes = reset
      edges = edges.filter((edge) => !ids.has(edge.id))
      ids.forEach((id) => {
        changedEdgeIds.add(id)
      })
      continue
    }

    if (operation.type === 'replace_groups') {
      groups = canonicalGroups(operation.groups)
      continue
    }

    const ids = uniqueIds(
      operation.edges.map((edge) => edge.id),
      'edgeId',
    )
    const replacements = new Map(operation.edges.map((edge) => [edge.id, edge]))
    if (ids.some((id) => !edges.some((edge) => edge.id === id))) {
      throw new InvalidCanvasCommandError('replace_edges references a missing edge.')
    }
    edges = edges.map((edge) => {
      const replacement = replacements.get(edge.id)
      return replacement ? structuredClone(replacement) : edge
    })
    ids.forEach((id) => {
      changedEdgeIds.add(id)
    })
  }

  return {
    workflow: { ...workflow, nodes, edges, ...(archivedEdges === undefined ? {} : { archivedEdges }), ...(groups === undefined ? {} : { groups }) },
    changedNodeIds: [...changedNodeIds],
    changedEdgeIds: [...changedEdgeIds],
  }
}

const hasSameCanvasGraph = (left: WorkflowDocument, right: WorkflowDocument, revisionedSequences = new Set<string>()): boolean => {
  const normalize = (document: WorkflowDocument) => document.nodes.map(node =>
    node.type === 'edit_sequence' && revisionedSequences.has(node.id)
      ? { ...node, data: { ...node.data, sequence: { ...node.data.sequence, revision: 0 } } }
      : node)
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right)) &&
  JSON.stringify(left.edges) === JSON.stringify(right.edges) &&
  JSON.stringify(left.archivedEdges ?? []) === JSON.stringify(right.archivedEdges ?? []) &&
  JSON.stringify(resolveWorkflowGroups(left)) === JSON.stringify(resolveWorkflowGroups(right))
}

const patchedSequences = (operations: readonly CanvasOperation[]) => new Set(operations.flatMap(operation =>
  operation.type === 'sequence_patch' ? [operation.nodeId] : []))

export const rebaseCanvasOperations = (
  operationBase: WorkflowDocument,
  target: WorkflowDocument,
  operations: readonly CanvasOperation[],
): readonly CanvasOperation[] => {
  const targetNodes = new Map(target.nodes.map((node) => [node.id, node]))
  const targetEdges = new Map(target.edges.map((edge) => [edge.id, edge]))
  const rebased = operations.map((operation): CanvasOperation => {
    if (operation.type === 'edit_text_document') {
      const targetNode = targetNodes.get(operation.nodeId)
      if (targetNode?.type !== 'text_generation')
        throw new InvalidCanvasCommandError('Cannot rebase a missing text document.')
      const { importedSelection: _capturedSelection, ...rebased } = operation
      return { ...rebased, documentText: targetNode.data.documentText ?? '' }
    }
    if (operation.type === 'replace_archived_edges') return { ...operation, edges: structuredClone(target.archivedEdges ?? []) }
    if (operation.type === 'replace_groups') {
      return { type: 'replace_groups', groups: structuredClone(target.groups ?? resolveWorkflowGroups(target)) }
    }
    if (operation.type === 'add_nodes' || operation.type === 'restore_nodes' || operation.type === 'replace_nodes') {
      return {
        ...operation,
        nodes: operation.nodes.map((node) => {
          const targetNode = targetNodes.get(node.id)
          if (!targetNode) throw new InvalidCanvasCommandError('Canvas rebase target is missing a required node.')
          return structuredClone(targetNode)
        }),
      }
    }
    if (operation.type === 'move_nodes') {
      return {
        ...operation,
        positions: Object.fromEntries(
          Object.keys(operation.positions).map((nodeId) => {
            const targetNode = targetNodes.get(nodeId)
            if (!targetNode) throw new InvalidCanvasCommandError('Canvas rebase target is missing a moved node.')
            return [nodeId, structuredClone(targetNode.position)]
          }),
        ),
      }
    }
    if (operation.type === 'connect_edges' || operation.type === 'replace_edges') {
      return {
        ...operation,
        edges: operation.edges.map((edge) => {
          const targetEdge = targetEdges.get(edge.id)
          if (!targetEdge) throw new InvalidCanvasCommandError('Canvas rebase target is missing a required edge.')
          return structuredClone(targetEdge)
        }),
      }
    }
    return structuredClone(operation)
  })
  const reduced = reduceCanvasOperations(operationBase, rebased).workflow
  if (!hasSameCanvasGraph(reduced, target, patchedSequences(rebased))) {
    throw new InvalidCanvasCommandError('Rebased Canvas operations do not reproduce the target graph.')
  }
  return rebased
}

export const invertCanvasOperations = (
  workflow: WorkflowDocument,
  operations: readonly CanvasOperation[],
): readonly CanvasOperation[] => {
  if (operations.length === 0) {
    throw new InvalidCanvasCommandError('Cannot invert an empty Canvas operation batch.')
  }
  let current = structuredClone(workflow)
  let inverse: CanvasOperation[] = []

  for (const operation of operations) {
    let operationInverse: CanvasOperation[]
    if (operation.type === 'replace_archived_edges') {
      operationInverse = [{ type: 'replace_archived_edges', edges: structuredClone(current.archivedEdges ?? []) }]
    } else if (operation.type === 'add_nodes' || operation.type === 'restore_nodes') {
      operationInverse = [{ type: 'remove_nodes', nodeIds: operation.nodes.map((node) => node.id) }]
    } else if (operation.type === 'remove_nodes') {
      const nodeIds = new Set(operation.nodeIds)
      const removedNodes = current.nodes.flatMap((node, index) => (nodeIds.has(node.id) ? [{ node, index }] : []))
      if (removedNodes.length !== nodeIds.size) {
        throw new InvalidCanvasCommandError('Cannot invert remove_nodes with a missing node.')
      }
      const removedEdges = current.edges.flatMap((edge, index) =>
        nodeIds.has(edge.sourceNodeId) || nodeIds.has(edge.targetNodeId) ? [{ edge, index }] : [],
      )
      const retainedNodes = retainDeletedStoryboardSourceHints(current.nodes, current.edges, nodeIds)
      const changedTargets = current.nodes.filter((node, index) => node !== retainedNodes[index] && !nodeIds.has(node.id))
      operationInverse = [
        ...(changedTargets.length ? [{ type: 'replace_nodes' as const, nodes: structuredClone(changedTargets) }] : []),
        ...(current.archivedEdges?.length ? [{ type: 'replace_archived_edges' as const, edges: structuredClone(current.archivedEdges) }] : []),
        ...removedNodes.map(({ node, index }) => ({
          type: 'restore_nodes' as const,
          nodes: [structuredClone(node)],
          insertAt: index,
        })),
        ...removedEdges.map(({ edge, index }) => ({
          type: 'connect_edges' as const,
          edges: [structuredClone(edge)],
          insertAt: index,
        })),
      ]
    } else if (operation.type === 'move_nodes') {
      const positions = Object.fromEntries(
        Object.keys(operation.positions).map((nodeId) => {
          const node = current.nodes.find((candidate) => candidate.id === nodeId)
          if (!node) throw new InvalidCanvasCommandError('Cannot invert move_nodes with a missing node.')
          return [nodeId, structuredClone(node.position)]
        }),
      )
      operationInverse = [{ type: 'move_nodes', positions }]
    } else if (operation.type === 'sequence_patch') {
      const node = current.nodes.find(candidate => candidate.id === operation.nodeId)
      if (node?.type !== 'edit_sequence') throw new InvalidCanvasCommandError('Cannot invert a missing timeline.')
      const { sequence, inverse } = patchEditSequence(node.data.sequence, operation.expectedSequenceRevision, operation.edits)
      operationInverse = [{ ...operation, expectedSequenceRevision: sequence.revision, edits: inverse }]
    } else if (operation.type === 'edit_text_document') {
      const node = current.nodes.find((candidate) => candidate.id === operation.nodeId)
      if (node?.type !== 'text_generation')
        throw new InvalidCanvasCommandError('Cannot invert a missing text document.')
      operationInverse = node.importedSelection
        ? [{ type: 'replace_nodes', nodes: [structuredClone(node)] }]
        : [{ type: 'edit_text_document', nodeId: node.id, documentText: node.data.documentText ?? '' }]
    } else if (operation.type === 'replace_nodes') {
      const nodeIds = new Set(operation.nodes.map((node) => node.id))
      const replacedNodes = current.nodes.filter((node) => nodeIds.has(node.id))
      if (replacedNodes.length !== nodeIds.size) {
        throw new InvalidCanvasCommandError('Cannot invert replace_nodes with a missing node.')
      }
      operationInverse = [{ type: 'replace_nodes', nodes: structuredClone(replacedNodes) }]
    } else if (operation.type === 'connect_edges') {
      operationInverse = [{ type: 'disconnect_edges', edgeIds: operation.edges.map((edge) => edge.id) }]
      const targets = new Set(operation.edges.filter(edge => edge.binding?.mode === 'storyboard_row').map(edge => edge.targetNodeId))
      // New shot targets are removed by this same inverse. A replacement
      // would ask rebase to restore an intermediate node absent from the base.
      const restore = current.nodes.filter(node => targets.has(node.id) && workflow.nodes.some(original => original.id === node.id))
      if (restore.length) operationInverse.push({ type: 'replace_nodes', nodes: structuredClone(restore) })
    } else if (operation.type === 'disconnect_edges') {
      const edgeIds = new Set(operation.edgeIds)
      const disconnectedEdges = current.edges.flatMap((edge, index) => (edgeIds.has(edge.id) ? [{ edge, index }] : []))
      if (disconnectedEdges.length !== edgeIds.size) {
        throw new InvalidCanvasCommandError('Cannot invert disconnect_edges with a missing edge.')
      }
      operationInverse = disconnectedEdges.map(({ edge, index }) => ({
        type: 'connect_edges' as const,
        edges: [structuredClone(edge)],
        insertAt: index,
      }))
      const targets = new Set(disconnectedEdges.filter(({ edge }) => edge.binding?.mode === 'storyboard_row').map(({ edge }) => edge.targetNodeId))
      if (targets.size) operationInverse.push({ type: 'replace_nodes', nodes: structuredClone(current.nodes.filter(node => targets.has(node.id))) })
    } else if (operation.type === 'replace_groups') {
      operationInverse = [{ type: 'replace_groups', groups: structuredClone(current.groups ?? []) }]
    } else {
      const edgeIds = new Set(operation.edges.map((edge) => edge.id))
      const replacedEdges = current.edges.filter((edge) => edgeIds.has(edge.id))
      if (replacedEdges.length !== edgeIds.size) {
        throw new InvalidCanvasCommandError('Cannot invert replace_edges with a missing edge.')
      }
      operationInverse = [{ type: 'replace_edges', edges: structuredClone(replacedEdges) }]
    }

    current = reduceCanvasOperations(current, [operation]).workflow
    inverse = [...operationInverse, ...inverse]
  }

  const revisions = new Map(current.nodes.flatMap(node => node.type === 'edit_sequence' ? [[node.id, node.data.sequence.revision] as const] : []))
  inverse = inverse.map(operation => {
    if (operation.type !== 'sequence_patch') return operation
    const revision = revisions.get(operation.nodeId) ?? operation.expectedSequenceRevision
    revisions.set(operation.nodeId, revision + 1)
    return { ...operation, expectedSequenceRevision: revision }
  })
  const restored = reduceCanvasOperations(current, inverse).workflow
  if (!hasSameCanvasGraph(restored, workflow, patchedSequences(inverse))) {
    throw new InvalidCanvasCommandError('Inverted Canvas operations do not restore the original graph.')
  }
  return inverse
}
