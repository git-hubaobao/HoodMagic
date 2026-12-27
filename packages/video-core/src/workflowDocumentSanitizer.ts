import type { WorkflowDocument, WorkflowEdge, WorkflowGroup, WorkflowNode } from './shared/types/workflow'
import { sanitizeAppliedCanvasCommands } from './workflowCommandJournal'
import {
  validateWorkflowConnection,
  WORKFLOW_REFERENCE_MEDIA_MAPPINGS,
  type WorkflowValidationIssue,
  type WorkflowValidationResult,
} from './workflowDocument'
import { isWorkflowSequenceTrackTargetHandle, sanitizeWorkflowEdge as sanitizeWorkflowEdgeValue } from './workflowEdge'
import { containsWorkflowCycle as containsCycle } from './workflowGraph'
import { sanitizeWorkflowGroup } from './workflowGroup'
import { isDocumentSourceType } from './workflowDocumentSource'
import { archiveUnsupportedWorkflowNode } from './workflowArchiveNode'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'
import { workflowLimits } from './workflowPolicy'
import {
  hasExactKeys,
  hasOwn,
  isCoordinate,
  isFiniteNumber,
  isNonBlankString,
  isRecord,
  isSafeIntegerAtLeast,
} from './workflowSanitizerPrimitives'

const isValidWorkflowNode = (value: unknown): value is WorkflowNode => 'node' in sanitizeWorkflowNodeValue(value)

const isValidWorkflowEdge = (value: unknown): value is WorkflowEdge => sanitizeWorkflowEdgeValue(value) !== undefined

const WORKFLOW_DOCUMENT_KEYS = [
  'id',
  'projectId',
  'name',
  'version',
  'revision',
  'viewport',
  'nodes',
  'edges',
  'createdAt',
  'updatedAt',
] as const

export const validateWorkflowDocument = (value: unknown, options: { archive?: boolean } = {}): WorkflowValidationResult => {
  const issues: WorkflowValidationIssue[] = []
  const addIssue = (
    code: string,
    message: string,
    details?: Pick<WorkflowValidationIssue, 'nodeId' | 'edgeId'>,
  ): void => {
    issues.push({ code, message, ...details })
  }

  if (!isRecord(value)) {
    return { ok: false, issues: [{ code: 'invalid_document', message: 'Workflow document must be an object.' }] }
  }

  if (!hasExactKeys(value, WORKFLOW_DOCUMENT_KEYS, ['groups', 'appliedCanvasCommands', 'archivedEdges'])) {
    addIssue('invalid_document', 'Workflow document contains unknown or missing fields.')
  }

  if (value.version !== 1) {
    addIssue('unsupported_version', 'Workflow document version must be 1.')
  }
  if (!isNonBlankString(value.id, 256) || !isNonBlankString(value.projectId, 256)) {
    addIssue('invalid_identity', 'Workflow and project IDs are required and limited to 256 characters.')
  }
  if (!isNonBlankString(value.name, 500)) {
    addIssue('invalid_name', 'Workflow name is required and limited to 500 characters.')
  }
  if (!isSafeIntegerAtLeast(value.revision, 0)) {
    addIssue('invalid_revision', 'Workflow revision must be a non-negative integer.')
  }
  if (
    !isRecord(value.viewport) ||
    !hasExactKeys(value.viewport, ['x', 'y', 'zoom']) ||
    !isCoordinate(value.viewport.x) ||
    !isCoordinate(value.viewport.y) ||
    typeof value.viewport.zoom !== 'number' ||
    !Number.isFinite(value.viewport.zoom) ||
    value.viewport.zoom < workflowLimits.minZoom ||
    value.viewport.zoom > workflowLimits.maxZoom
  ) {
    addIssue('invalid_viewport', 'Workflow viewport coordinates or zoom are outside the accepted range.')
  }

  if (hasOwn(value, 'groups')) {
    if (!Array.isArray(value.groups)) {
      addIssue('invalid_groups', 'Workflow groups must be an array when present.')
    } else {
      const groupIds = new Set<string>()
      const members = new Map<string, number>()
      if (Array.isArray(value.nodes)) {
        for (const node of value.nodes) {
          const sanitized = sanitizeWorkflowNodeValue(node)
          if ('node' in sanitized && sanitized.node.groupId) {
            members.set(sanitized.node.groupId, (members.get(sanitized.node.groupId) ?? 0) + 1)
          }
        }
      }
      for (const candidate of value.groups) {
        const group = sanitizeWorkflowGroup(candidate)
        if (!group) {
          addIssue('invalid_group', 'Workflow contains an invalid group.')
          continue
        }
        if (groupIds.has(group.id)) {
          addIssue('duplicate_group_id', `Workflow group ID is duplicated: ${group.id}`)
        }
        groupIds.add(group.id)
        if (!options.archive && (members.get(group.id) ?? 0) < 2) {
          addIssue('invalid_group_membership', `Workflow group must contain at least two nodes: ${group.id}`)
        }
      }
      for (const [groupId, count] of members) {
        if (!options.archive && !groupIds.has(groupId)) {
          addIssue('missing_group_metadata', `Workflow group metadata is missing: ${groupId}`)
        } else if (!options.archive && count < 2) {
          addIssue('invalid_group_membership', `Workflow group must contain at least two nodes: ${groupId}`)
        }
      }
    }
  }
  if (!isNonBlankString(value.createdAt, 128) || !isNonBlankString(value.updatedAt, 128)) {
    addIssue('invalid_timestamps', 'Workflow timestamps are required.')
  }
  if (
    hasOwn(value, 'appliedCanvasCommands') &&
    !sanitizeAppliedCanvasCommands(value.appliedCanvasCommands, workflowLimits)
  ) {
    addIssue('invalid_canvas_command_journal', 'Canvas command journal is invalid.')
  }

  if (!Array.isArray(value.nodes)) {
    addIssue('invalid_nodes', 'Workflow nodes must be an array.')
  } else {
    if (value.nodes.length > workflowLimits.maxNodes) {
      addIssue('too_many_nodes', `Workflow documents support at most ${workflowLimits.maxNodes} nodes.`)
    }
    for (const node of value.nodes) {
      if (!options.archive && isRecord(node) && node.type === 'compatibility') addIssue('unsupported_node', 'This archived node is not executable in this app version.', { nodeId: String(node.id) })
      const sanitized = sanitizeWorkflowNodeValue(node)
      if (!('node' in sanitized)) {
        const message =
          sanitized.code === 'invalid_image_node'
            ? 'Workflow contains an invalid image node.'
            : sanitized.code === 'invalid_image_artifact_source'
              ? 'Workflow contains an invalid image artifact source.'
              : 'Workflow contains an invalid node.'
        addIssue(sanitized.code, message, {
          ...(isRecord(node) && typeof node.id === 'string' ? { nodeId: node.id } : {}),
        })
      }
    }
  }

  if (!Array.isArray(value.edges)) {
    addIssue('invalid_edges', 'Workflow edges must be an array.')
  } else {
    if (value.edges.length > workflowLimits.maxEdges) {
      addIssue('too_many_edges', `Workflow documents support at most ${workflowLimits.maxEdges} edges.`)
    }
    for (const edge of value.edges) {
      if (!isValidWorkflowEdge(edge)) {
        addIssue('invalid_edge', 'Workflow contains an invalid edge.', {
          ...(isRecord(edge) && typeof edge.id === 'string' ? { edgeId: edge.id } : {}),
        })
      }
    }
  }

  if (value.archivedEdges !== undefined && (!Array.isArray(value.archivedEdges) ||
    value.archivedEdges.length > workflowLimits.maxEdges || !value.archivedEdges.every(isValidWorkflowEdge))) {
    addIssue('invalid_archived_edges', 'Archived connections must be bounded, typed data records.')
  }

  if (
    Array.isArray(value.nodes) &&
    value.nodes.every(isValidWorkflowNode) &&
    Array.isArray(value.edges) &&
    value.edges.every(isValidWorkflowEdge)
  ) {
    const workflow = value as WorkflowDocument
    const documentSources = new Set<string>()
    const nodeIds = new Set<string>()
    for (const node of workflow.nodes) {
      if (nodeIds.has(node.id)) {
        addIssue('duplicate_node_id', `Workflow node ID is duplicated: ${node.id}`, { nodeId: node.id })
      }
      nodeIds.add(node.id)
      if (isDocumentSourceType(node.type)) documentSources.add(node.id)
    }

    const edgeIds = new Set<string>()
    for (const edge of workflow.edges) {
      if (edgeIds.has(edge.id)) {
        addIssue('duplicate_edge_id', `Workflow edge ID is duplicated: ${edge.id}`, { edgeId: edge.id })
      }
      edgeIds.add(edge.id)

      if (!nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)) {
        addIssue('missing_node', 'Executable graph edges must have existing endpoints.', { edgeId: edge.id })
      }
      // Even in an archive, a live edge cannot turn a document binding into a media port.
      if (options.archive && !documentSources.has(edge.sourceNodeId) && !documentSources.has(edge.targetNodeId) &&
          edge.targetHandle !== 'localMedia' && !isWorkflowSequenceTrackTargetHandle(edge.targetHandle)) continue
      const result = validateWorkflowConnection(workflow, edge)
      if (!result.ok) {
        issues.push(...result.issues)
      }
    }

    for (const edge of Array.isArray(workflow.archivedEdges) ? workflow.archivedEdges : []) {
      if (edgeIds.has(edge.id)) addIssue('duplicate_edge_id', 'An archived connection duplicates another edge identity.', { edgeId: edge.id })
      edgeIds.add(edge.id)
    }

    if (!options.archive && containsCycle(workflow) && !issues.some((issue) => issue.code === 'cycle')) {
      addIssue('cycle', 'Workflow graph must be acyclic.')
    }

    // New text context uses one mixed-media order. Retain legacy per-port
    // ordering for existing engineering documents and all other node kinds.
    const globallyOrderedTextTargets = new Set(workflow.nodes.filter(node => node.type === 'text_generation')
      .filter(node => {
        const orders = workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle !== 'prompt')
          .map(edge => edge.order).sort((left, right) => left - right)
        return orders.every((order, index) => order === index)
      }).map(node => node.id))
    const referenceOrders = new Map<
      string,
      { nodeId: string; mediaType: 'Image' | 'Video' | 'Audio'; orders: number[] }
    >()
    for (const edge of workflow.edges) {
      const mapping = WORKFLOW_REFERENCE_MEDIA_MAPPINGS.find(
        (candidate) => candidate.targetHandle === edge.targetHandle,
      )
      if (!mapping) {
        continue
      }
      const key = `${edge.targetNodeId}\u0000${edge.targetHandle}`
      const entry = referenceOrders.get(key) ?? {
        nodeId: edge.targetNodeId,
        mediaType: mapping.mediaType,
        orders: [],
      }
      entry.orders.push(edge.order)
      referenceOrders.set(key, entry)
    }
    for (const { nodeId, mediaType, orders } of referenceOrders.values()) {
      const sorted = [...orders].sort((left, right) => left - right)
      if (!options.archive && !globallyOrderedTextTargets.has(nodeId) && sorted.some((order, index) => order !== index)) {
        addIssue(
          'invalid_reference_order',
          `Reference-${mediaType.toLowerCase()} order must be unique and contiguous from zero.`,
          { nodeId },
        )
      }
    }
  }

  return issues.length === 0 ? { ok: true } : { ok: false, issues }
}

export const sanitizeWorkflowDocument = (value: unknown, options: { archive?: boolean } = {}): WorkflowDocument | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, WORKFLOW_DOCUMENT_KEYS, ['groups', 'appliedCanvasCommands', 'archivedEdges']) ||
    value.version !== 1 ||
    !isNonBlankString(value.id, 256) ||
    !isNonBlankString(value.projectId, 256) ||
    !isNonBlankString(value.name, 500) ||
    !isSafeIntegerAtLeast(value.revision, 0) ||
    !isRecord(value.viewport) ||
    !hasExactKeys(value.viewport, ['x', 'y', 'zoom']) ||
    !isCoordinate(value.viewport.x) ||
    !isCoordinate(value.viewport.y) ||
    !isFiniteNumber(value.viewport.zoom) ||
    value.viewport.zoom < workflowLimits.minZoom ||
    value.viewport.zoom > workflowLimits.maxZoom ||
    !Array.isArray(value.nodes) ||
    value.nodes.length > workflowLimits.maxNodes ||
    !Array.isArray(value.edges) ||
    value.edges.length > workflowLimits.maxEdges ||
    !isNonBlankString(value.createdAt, 128) ||
    !isNonBlankString(value.updatedAt, 128)
  ) {
    return undefined
  }

  const nodes: WorkflowNode[] = []
  for (const candidate of value.nodes) {
    const sanitized = sanitizeWorkflowNodeValue(candidate)
    if (!('node' in sanitized)) {
      return undefined
    }
    nodes.push(sanitized.node)
  }
  const edges: WorkflowEdge[] = []
  for (const candidate of value.edges) {
    const edge = sanitizeWorkflowEdgeValue(candidate)
    if (!edge) {
      return undefined
    }
    edges.push(edge)
  }
  const appliedCanvasCommands = hasOwn(value, 'appliedCanvasCommands')
    ? sanitizeAppliedCanvasCommands(value.appliedCanvasCommands, workflowLimits)
    : undefined
  if (hasOwn(value, 'appliedCanvasCommands') && !appliedCanvasCommands) {
    return undefined
  }
  let groups: WorkflowGroup[] | undefined
  if (hasOwn(value, 'groups')) {
    if (!Array.isArray(value.groups)) {
      return undefined
    }
    groups = []
    for (const candidate of value.groups) {
      const group = sanitizeWorkflowGroup(candidate)
      if (!group) {
        return undefined
      }
      groups.push(group)
    }
  }

  const workflow: WorkflowDocument = {
    id: value.id,
    projectId: value.projectId,
    name: value.name,
    version: 1,
    revision: value.revision,
    viewport: { x: value.viewport.x, y: value.viewport.y, zoom: value.viewport.zoom },
    nodes,
    edges,
    ...(Array.isArray(value.archivedEdges) ? { archivedEdges: structuredClone(value.archivedEdges) as WorkflowEdge[] } : {}),
    ...(groups ? { groups } : {}),
    ...(appliedCanvasCommands ? { appliedCanvasCommands } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  }
  return validateWorkflowDocument(workflow, options).ok ? workflow : undefined
}

/** Persistence validates the document and identities, not the ability to execute it. */
export const validateWorkflowArchiveDocument = (value: unknown): WorkflowValidationResult =>
  validateWorkflowDocument(value, { archive: true })

/** Future or obsolete business payloads become explicit, non-executing compatibility nodes. */
export const sanitizeWorkflowArchiveDocument = (value: unknown): WorkflowDocument | undefined => {
  if (!isRecord(value) || !Array.isArray(value.nodes) || typeof value.id !== 'string') return undefined
  const nodes = value.nodes.map(candidate => {
    const current = sanitizeWorkflowNodeValue(candidate)
    if (isRecord(candidate) && !('node' in current) && (isDocumentSourceType(candidate.type) ||
      candidate.type === 'edit_sequence' || candidate.type === 'local_media_recipe')) return undefined
    return 'node' in current ? structuredClone(candidate) as WorkflowNode : archiveUnsupportedWorkflowNode(candidate, value.id as string)
  })
  if (nodes.some(node => !node)) return undefined
  if (!Array.isArray(value.edges)) return undefined
  const nodeIds = new Set(nodes.map(node => node!.id))
  const connected: unknown[] = [], disconnected: unknown[] = []
  for (const edge of value.edges) {
    if (!isValidWorkflowEdge(edge)) return undefined
    ;(nodeIds.has(edge.sourceNodeId) && nodeIds.has(edge.targetNodeId) ? connected : disconnected).push(edge)
  }
  if (value.archivedEdges !== undefined && !Array.isArray(value.archivedEdges)) return undefined
  const archivedEdges = [...(Array.isArray(value.archivedEdges) ? value.archivedEdges : []), ...disconnected]
  const archived = { ...value, nodes, edges: connected, ...(archivedEdges.length ? { archivedEdges } : {}) }
  return validateWorkflowArchiveDocument(archived).ok ? archived as WorkflowDocument : undefined
}
