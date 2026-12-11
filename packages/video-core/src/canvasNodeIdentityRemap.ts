import type { CanvasNodeIdentityAssignment } from './canvasNodeIdentityAssignment'
import type { CanvasOperation } from './canvasOperationTypes'
import type { WorkflowDocument, WorkflowEdge, WorkflowNode, WorkflowPosition } from './shared/types/workflow'
import { parseWorkflowMaterialMentions } from './workflowMention'
import { mapWorkflowNodeReferences, visitWorkflowNodeReferences } from './workflowReferenceTraversal'

const MAX_NODE_ID_LENGTH = 256

export type { CanvasNodeIdentityAssignment } from './canvasNodeIdentityAssignment'

export class CanvasNodeIdentityRemapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanvasNodeIdentityRemapError'
  }
}

type CanvasNodeIdentityMap = ReadonlyMap<string, string>

const isCanonicalNodeId = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_NODE_ID_LENGTH &&
  value.trim() === value &&
  !/[\p{Cc}]/u.test(value)

const assignmentRecord = (value: unknown): value is CanvasNodeIdentityAssignment =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 2 &&
  Object.hasOwn(value, 'draftNodeId') &&
  Object.hasOwn(value, 'permanentNodeId') &&
  isCanonicalNodeId((value as CanvasNodeIdentityAssignment).draftNodeId) &&
  isCanonicalNodeId((value as CanvasNodeIdentityAssignment).permanentNodeId)

/**
 * Validates the Main-issued assignment contract before a Renderer or Main
 * command path rewrites any node identity. Chained mappings are rejected so
 * remapping is single-pass and idempotent.
 */
export const assertCanvasNodeIdentityAssignments = (assignments: readonly CanvasNodeIdentityAssignment[]): void => {
  if (!Array.isArray(assignments)) {
    throw new CanvasNodeIdentityRemapError('Canvas node identity assignments must be an array.')
  }
  const drafts = new Set<string>()
  const permanents = new Set<string>()
  for (const assignment of assignments) {
    if (!assignmentRecord(assignment)) {
      throw new CanvasNodeIdentityRemapError('Canvas node identity assignment is invalid.')
    }
    if (drafts.has(assignment.draftNodeId) || permanents.has(assignment.permanentNodeId)) {
      throw new CanvasNodeIdentityRemapError('Canvas node identity assignments must be one-to-one.')
    }
    drafts.add(assignment.draftNodeId)
    permanents.add(assignment.permanentNodeId)
  }
  for (const assignment of assignments) {
    if (assignment.draftNodeId !== assignment.permanentNodeId && drafts.has(assignment.permanentNodeId)) {
      throw new CanvasNodeIdentityRemapError('Canvas node identity assignments must not chain.')
    }
  }
}

export const sanitizeCanvasNodeIdentityAssignments = (
  value: unknown,
  maximumAssignments: number,
): CanvasNodeIdentityAssignment[] | undefined => {
  if (!Array.isArray(value) || value.length > maximumAssignments) return undefined
  try {
    assertCanvasNodeIdentityAssignments(value as CanvasNodeIdentityAssignment[])
  } catch {
    return undefined
  }
  return value.map((assignment) => ({
    draftNodeId: assignment.draftNodeId,
    permanentNodeId: assignment.permanentNodeId,
  }))
}

const identityMapFor = (assignments: readonly CanvasNodeIdentityAssignment[]): CanvasNodeIdentityMap => {
  assertCanvasNodeIdentityAssignments(assignments)
  return new Map(assignments.map((assignment) => [assignment.draftNodeId, assignment.permanentNodeId]))
}

const remapNodeId = (nodeId: string, identities: CanvasNodeIdentityMap): string => identities.get(nodeId) ?? nodeId

const remapWorkflowNode = (node: WorkflowNode, identities: CanvasNodeIdentityMap): WorkflowNode =>
  mapWorkflowNodeReferences(node, reference => reference.kind === 'node' ? remapNodeId(reference.id, identities) : reference.id)

const remapWorkflowEdge = (edge: WorkflowEdge, identities: CanvasNodeIdentityMap): WorkflowEdge => ({
  ...edge,
  sourceNodeId: remapNodeId(edge.sourceNodeId, identities),
  targetNodeId: remapNodeId(edge.targetNodeId, identities),
  ...(edge.binding
    ? {
        binding: {
          ...edge.binding,
          sourceNodeId: remapNodeId(edge.binding.sourceNodeId, identities),
        },
      }
    : {}),
})

const assertUniqueNodeIds = (nodes: readonly WorkflowNode[]): void => {
  const nodeIds = new Set<string>()
  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      throw new CanvasNodeIdentityRemapError(`Canvas node identity remap collides at ${node.id}.`)
    }
    nodeIds.add(node.id)
  }
}

const assertKnownNodeReference = (nodeIds: ReadonlySet<string>, nodeId: string, field: string): void => {
  if (!nodeIds.has(nodeId)) {
    throw new CanvasNodeIdentityRemapError(`${field} references an unknown Canvas node identity: ${nodeId}.`)
  }
}

const assertPromptDirectNodeReferences = (prompt: string, nodeIds: ReadonlySet<string>): void => {
  for (const segment of parseWorkflowMaterialMentions(prompt)) {
    if (segment.type !== 'material' || !segment.bindingId.startsWith('direct:')) continue
    assertKnownNodeReference(nodeIds, segment.bindingId.slice('direct:'.length).split(':asset:')[0]!, 'material mention')
  }
}

const assertWorkflowNodeReferences = (workflow: WorkflowDocument, retainedMissing: ReadonlySet<string>): void => {
  const nodeIds = new Set([...workflow.nodes.map((node) => node.id), ...retainedMissing])
  for (const edge of workflow.edges) {
    assertKnownNodeReference(nodeIds, edge.sourceNodeId, 'edge source')
    assertKnownNodeReference(nodeIds, edge.targetNodeId, 'edge target')
    if (edge.binding) assertKnownNodeReference(nodeIds, edge.binding.sourceNodeId, 'edge binding')
  }
  for (const node of workflow.nodes) {
    if (node.type === 'image_generation') {
      if (node.data.imageEditorSource) {
        assertKnownNodeReference(nodeIds, node.data.imageEditorSource.sourceNodeId, 'image editor source')
      }
      assertPromptDirectNodeReferences(node.data.prompt ?? '', nodeIds)
      continue
    }
    if (node.type === 'image_result' && 'binding' in node.data) {
      assertKnownNodeReference(nodeIds, node.data.binding.sourceNodeId, 'image result binding')
      continue
    }
    if (node.type === 'audio_result') {
      assertKnownNodeReference(nodeIds, node.data.binding.sourceNodeId, 'audio result binding')
      continue
    }
    if (node.type === 'video_generation' || node.type === 'audio_generation' || node.type === 'text_generation') {
      assertPromptDirectNodeReferences(node.data.prompt ?? '', nodeIds)
      if (node.type === 'audio_generation' && node.data.audioContent?.modePrompts) {
        for (const draft of Object.values(node.data.audioContent.modePrompts)) {
          if (draft !== undefined) assertPromptDirectNodeReferences(draft, nodeIds)
        }
      }
      if ('generationPrompt' in node.data && typeof node.data.generationPrompt === 'string') {
        assertPromptDirectNodeReferences(node.data.generationPrompt, nodeIds)
      }
    }
  }
}

const remapNodeIdIndex = (nodeIds: readonly string[], identities: CanvasNodeIdentityMap): string[] => {
  const remapped = nodeIds.map((nodeId) => remapNodeId(nodeId, identities))
  if (new Set(remapped).size !== remapped.length) {
    throw new CanvasNodeIdentityRemapError('Canvas node identity remap collides in an indexed node collection.')
  }
  return remapped
}

const remapPositions = (
  positions: Readonly<Record<string, WorkflowPosition>>,
  identities: CanvasNodeIdentityMap,
): Readonly<Record<string, WorkflowPosition>> => {
  const entries = Object.entries(positions).map(
    ([nodeId, position]) => [remapNodeId(nodeId, identities), position] as const,
  )
  if (new Set(entries.map(([nodeId]) => nodeId)).size !== entries.length) {
    throw new CanvasNodeIdentityRemapError('Canvas node identity remap collides in move_nodes positions.')
  }
  return Object.fromEntries(entries)
}

/**
 * Rewrites only declared Canvas node-identity fields. It deliberately leaves
 * Run, Artifact, Asset, Edge, Group, URL, hash, and user text identities
 * untouched, except for a parsed direct material marker's node-ID payload.
 */
export const remapCanvasWorkflowNodeIdentities = (
  workflow: WorkflowDocument,
  assignments: readonly CanvasNodeIdentityAssignment[],
): WorkflowDocument => {
  const identities = identityMapFor(assignments)
  const nodes = workflow.nodes.map((node) => remapWorkflowNode(node, identities))
  assertUniqueNodeIds(nodes)
  const remapped: WorkflowDocument = {
    ...workflow,
    nodes,
    edges: workflow.edges.map((edge) => remapWorkflowEdge(edge, identities)),
    ...(workflow.archivedEdges ? { archivedEdges: workflow.archivedEdges.map(edge => remapWorkflowEdge(edge, identities)) } : {}),
    ...(workflow.appliedCanvasCommands
      ? {
          appliedCanvasCommands: workflow.appliedCanvasCommands.map((record) => ({
            ...record,
            changedNodeIds: remapNodeIdIndex(record.changedNodeIds, identities),
          })),
        }
      : {}),
  }
  // Preserve pre-existing disconnected business references, but never introduce
  // new ones through identity assignment. Execution validates its own closure.
  const originalIds = new Set(workflow.nodes.map(node => node.id))
  const retainedMissing = new Set<string>()
  const retain = (id: string) => { if (!originalIds.has(id)) retainedMissing.add(remapNodeId(id, identities)) }
  workflow.edges.forEach(edge => { retain(edge.sourceNodeId); retain(edge.targetNodeId); if (edge.binding) retain(edge.binding.sourceNodeId) })
  workflow.nodes.forEach(node => visitWorkflowNodeReferences(node, reference => { if (reference.kind === 'node') retain(reference.id) }))
  assertWorkflowNodeReferences(remapped, retainedMissing)
  return remapped
}

export const remapCanvasOperationNodeIdentities = (
  operations: readonly CanvasOperation[],
  assignments: readonly CanvasNodeIdentityAssignment[],
): readonly CanvasOperation[] => {
  const identities = identityMapFor(assignments)
  return operations.map((operation): CanvasOperation => {
    if (operation.type === 'add_nodes' || operation.type === 'restore_nodes' || operation.type === 'replace_nodes') {
      const nodes = operation.nodes.map((node) => remapWorkflowNode(node, identities))
      assertUniqueNodeIds(nodes)
      return { ...operation, nodes }
    }
    if (operation.type === 'sequence_patch') return {
      ...operation, nodeId: identities.get(operation.nodeId) ?? operation.nodeId,
      edits: operation.edits.map(edit => 'insertClip' in edit ? { ...edit, insertClip: { ...edit.insertClip,
        source: { ...edit.insertClip.source, nodeId: identities.get(edit.insertClip.source.nodeId) ?? edit.insertClip.source.nodeId },
      } } : edit),
    }
    if (operation.type === 'edit_text_document') return { ...operation, nodeId: identities.get(operation.nodeId) ?? operation.nodeId }
    if (operation.type === 'remove_nodes') {
      return { ...operation, nodeIds: remapNodeIdIndex(operation.nodeIds, identities) }
    }
    if (operation.type === 'move_nodes') {
      return { ...operation, positions: remapPositions(operation.positions, identities) }
    }
    if (operation.type === 'connect_edges' || operation.type === 'replace_edges' || operation.type === 'replace_archived_edges') {
      return { ...operation, edges: operation.edges.map((edge) => remapWorkflowEdge(edge, identities)) }
    }
    return structuredClone(operation)
  })
}
