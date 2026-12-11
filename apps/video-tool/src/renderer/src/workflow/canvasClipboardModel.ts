import {
  copiedWorkflowGroupName,
  mapWorkflowNodeReferences,
  visitWorkflowNodeReferences,
  workflowEdgeHasFixedOwner,
  normalizeWorkflowGroups,
  resolveWorkflowGroups,
  sanitizeWorkflowGroup,
  sanitizeWorkflowEdge,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowGroup,
  type WorkflowNode,
} from '@hoodmagic/video-core'

import type { CanvasPoint } from './canvasCommandModel'
import { WORKFLOW_CAPACITY } from './workflowCapacity'

export const DEFAULT_CANVAS_PASTE_OFFSET: CanvasPoint = Object.freeze({ x: 48, y: 48 })

export type CanvasClipboardSnapshot = Readonly<{
  version: 1
  nodes: readonly WorkflowNode[]
  edges: readonly WorkflowEdge[]
  archivedEdges?: readonly WorkflowEdge[]
  groups?: readonly WorkflowGroup[]
}>

export type CanvasPasteIdentity = Readonly<{
  nodeIds: Readonly<Record<string, string>>
  edgeIds: Readonly<Record<string, string>>
  groupIds: Readonly<Record<string, string>>
}>

export type CanvasPasteSelectionCommand = Readonly<{
  type: 'paste-selection'
  clipboard: CanvasClipboardSnapshot
  identity: CanvasPasteIdentity
  offset?: CanvasPoint
}>

export type CanvasPasteSelectionResult = Readonly<{
  workflow: WorkflowDocument
  pastedNodeIds: readonly string[]
  pastedEdgeIds: readonly string[]
  pastedGroupIds: readonly string[]
}>

export type CanvasClipboardErrorCode =
  | 'empty_selection'
  | 'missing_selected_node'
  | 'empty_clipboard'
  | 'invalid_clipboard'
  | 'invalid_identity'
  | 'identity_collision'
  | 'invalid_position'
  | 'capacity_exceeded'
  | 'stable_identity_unavailable'
  | 'commit_rejected'

export class CanvasClipboardError extends Error {
  constructor(
    readonly code: CanvasClipboardErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'CanvasClipboardError'
  }
}

const canonicalIdentifier = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128 || value.trim() !== value) return false
  for (const character of value) {
    const codeUnit = character.charCodeAt(0)
    if (codeUnit <= 0x1f || codeUnit === 0x7f) return false
  }
  return true
}

const cloneNodeForClipboard = (node: WorkflowNode): WorkflowNode => {
  const cloned = structuredClone(node)
  if ('importedSelection' in cloned) delete cloned.importedSelection
  if ('materialOrigin' in cloned && cloned.materialOrigin) {
    cloned.materialOrigin = {...cloned.materialOrigin, node: cloneNodeForClipboard(cloned.materialOrigin.node) as typeof cloned.materialOrigin.node}
  }
  if (cloned.type === 'video_generation') {
    const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = cloned.data
    return { ...cloned, data }
  }
  if (cloned.type === 'image_generation') {
    const {
      selectedRunId: _selectedRunId,
      selectedOutputId: _selectedOutputId,
      selection: _selection,
      stale: _stale,
      ...data
    } = cloned.data
    return { ...cloned, data }
  }
  return cloned
}

export const copyCanvasSelection = (
  workflow: WorkflowDocument,
  selectedNodeIds: ReadonlySet<string>,
): CanvasClipboardSnapshot => {
  if (selectedNodeIds.size === 0) {
    throw new CanvasClipboardError('empty_selection', 'Select at least one canvas node before copying.')
  }
  const existingNodeIds = new Set(workflow.nodes.map((node) => node.id))
  const missingNodeIds = [...selectedNodeIds].filter((nodeId) => !existingNodeIds.has(nodeId))
  if (missingNodeIds.length > 0) {
    throw new CanvasClipboardError(
      'missing_selected_node',
      `Canvas selection references missing nodes: ${missingNodeIds.join(', ')}.`,
    )
  }
  const selectedNodes = workflow.nodes.filter((node) => selectedNodeIds.has(node.id))
  const selectedIds = new Set(selectedNodes.map((node) => node.id))
  const membersByGroupId = new Map<string, string[]>()
  for (const node of workflow.nodes) {
    if (!node.groupId) continue
    membersByGroupId.set(node.groupId, [...(membersByGroupId.get(node.groupId) ?? []), node.id])
  }
  const copiedGroupIds = new Set(
    selectedNodes.flatMap((node) => {
      if (!node.groupId) return []
      const memberIds = membersByGroupId.get(node.groupId) ?? []
      return memberIds.length >= 2 && memberIds.every((memberId) => selectedIds.has(memberId)) ? [node.groupId] : []
    }),
  )
  const groups = resolveWorkflowGroups(workflow).filter((group) => copiedGroupIds.has(group.id))
  const nodes = selectedNodes.map((node) => {
    const cloned = cloneNodeForClipboard(node)
    if (!cloned.groupId || copiedGroupIds.has(cloned.groupId)) return cloned
    const { groupId: _groupId, ...ungrouped } = cloned
    return ungrouped as WorkflowNode
  })
  return {
    version: 1,
    nodes,
    edges: structuredClone(
      workflow.edges.filter((edge) => selectedNodeIds.has(edge.targetNodeId) && (selectedNodeIds.has(edge.sourceNodeId) || selectedNodes.some(node => workflowEdgeHasFixedOwner(node, edge)))),
    ),
    ...(workflow.archivedEdges ? { archivedEdges: structuredClone(workflow.archivedEdges.filter(edge => selectedNodeIds.has(edge.targetNodeId) || selectedNodeIds.has(edge.sourceNodeId))) } : {}),
    ...(groups.length > 0 ? { groups } : {}),
  }
}

const defaultStableId = (): string => {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
    throw new CanvasClipboardError(
      'stable_identity_unavailable',
      'Canvas paste requires a cryptographically stable identity source.',
    )
  }
  return crypto.randomUUID()
}

const clipboardEdgeIds = (clipboard: CanvasClipboardSnapshot): string[] => {
  const ids = new Set([...clipboard.edges, ...(clipboard.archivedEdges ?? [])].map(edge => edge.id))
  for (const node of clipboard.nodes) visitWorkflowNodeReferences(node, reference => {
    if (reference.kind === 'edge') ids.add(reference.id)
  })
  return [...ids]
}

export const createCanvasPasteIdentity = (
  clipboard: CanvasClipboardSnapshot,
  createStableId: () => string = defaultStableId,
): CanvasPasteIdentity => {
  const groupIds = (clipboard.groups ?? []).map((group) => group.id)
  return {
    nodeIds: Object.fromEntries(clipboard.nodes.map((node) => [node.id, `node-${createStableId()}`])),
    edgeIds: Object.fromEntries(clipboardEdgeIds(clipboard).map((id) => [id, `edge-${createStableId()}`])),
    groupIds: Object.fromEntries(groupIds.map((groupId) => [groupId, `group-${createStableId()}`])),
  }
}

const assertClipboard = (clipboard: CanvasClipboardSnapshot): void => {
  if (clipboard.version !== 1 || clipboard.nodes.length === 0) {
    throw new CanvasClipboardError('empty_clipboard', 'The canvas clipboard does not contain any nodes.')
  }
  const nodeIds = clipboard.nodes.map((node) => node.id)
  const edgeIds = [...clipboard.edges, ...(clipboard.archivedEdges ?? [])].map((edge) => edge.id)
  if (
    nodeIds.some((id) => !canonicalIdentifier(id)) ||
    edgeIds.some((id) => !canonicalIdentifier(id)) ||
    new Set(nodeIds).size !== nodeIds.length ||
    new Set(edgeIds).size !== edgeIds.length
  ) {
    throw new CanvasClipboardError('invalid_clipboard', 'The canvas clipboard contains invalid entity identities.')
  }
  const nodeIdSet = new Set(nodeIds)
  if (clipboard.edges.some((edge) => !nodeIdSet.has(edge.targetNodeId) || (!nodeIdSet.has(edge.sourceNodeId) && !clipboard.nodes.some(node => workflowEdgeHasFixedOwner(node, edge))))) {
    throw new CanvasClipboardError('invalid_clipboard', 'The canvas clipboard contains an unrelated external edge.')
  }
  if (clipboard.archivedEdges && (clipboard.archivedEdges.length > 10_000 || clipboard.archivedEdges.some(edge => !sanitizeWorkflowEdge(edge) || (!nodeIdSet.has(edge.targetNodeId) && !nodeIdSet.has(edge.sourceNodeId))))) throw new CanvasClipboardError('invalid_clipboard', 'Archived records must belong to this selection.')
  const groups = clipboard.groups ?? []
  const groupIds = new Set<string>()
  for (const candidate of groups) {
    const group = sanitizeWorkflowGroup(candidate)
    if (!group || group.id !== candidate.id || group.name !== candidate.name || groupIds.has(group.id)) {
      throw new CanvasClipboardError('invalid_clipboard', 'The canvas clipboard contains invalid group metadata.')
    }
    groupIds.add(group.id)
  }
  const groupedNodes = new Map<string, number>()
  for (const node of clipboard.nodes) {
    if (!node.groupId) continue
    if (!groupIds.has(node.groupId)) {
      throw new CanvasClipboardError('invalid_clipboard', 'The canvas clipboard contains an incomplete group.')
    }
    groupedNodes.set(node.groupId, (groupedNodes.get(node.groupId) ?? 0) + 1)
  }
  if (groupIds.size !== groupedNodes.size || [...groupIds].some((groupId) => (groupedNodes.get(groupId) ?? 0) < 2)) {
    throw new CanvasClipboardError('invalid_clipboard', 'The canvas clipboard contains a partial group.')
  }
}

const mappedIdentities = (
  sourceIds: readonly string[],
  mapping: Readonly<Record<string, string>>,
): readonly string[] => {
  if (
    Object.keys(mapping).length !== sourceIds.length ||
    sourceIds.some((sourceId) => !Object.hasOwn(mapping, sourceId) || !canonicalIdentifier(mapping[sourceId]))
  ) {
    throw new CanvasClipboardError('invalid_identity', 'Canvas paste identity mapping is incomplete or invalid.')
  }
  const values = sourceIds.map((sourceId) => mapping[sourceId] as string)
  if (new Set(values).size !== values.length) {
    throw new CanvasClipboardError('invalid_identity', 'Canvas paste identity mapping contains duplicate values.')
  }
  return values
}

const assertPasteIdentity = (
  workflow: WorkflowDocument,
  clipboard: CanvasClipboardSnapshot,
  identity: CanvasPasteIdentity,
): void => {
  const sourceGroupIds = (clipboard.groups ?? []).map((group) => group.id)
  const nodeIds = mappedIdentities(
    clipboard.nodes.map((node) => node.id),
    identity.nodeIds,
  )
  const edgeIds = mappedIdentities(
    clipboardEdgeIds(clipboard),
    identity.edgeIds,
  )
  const groupIds = mappedIdentities(sourceGroupIds, identity.groupIds)
  const existingNodeIds = new Set(workflow.nodes.map((node) => node.id))
  const existingEdgeIds = new Set([...workflow.edges, ...(workflow.archivedEdges ?? [])].map((edge) => edge.id))
  const existingGroupIds = new Set(resolveWorkflowGroups(workflow).map((group) => group.id))
  if (
    nodeIds.some((id) => existingNodeIds.has(id)) ||
    edgeIds.some((id) => existingEdgeIds.has(id)) ||
    groupIds.some((id) => existingGroupIds.has(id))
  ) {
    throw new CanvasClipboardError('identity_collision', 'Canvas paste identity collides with the current graph.')
  }
}

export const applyCanvasPasteSelection = (
  workflow: WorkflowDocument,
  command: CanvasPasteSelectionCommand,
): CanvasPasteSelectionResult => {
  assertClipboard(command.clipboard)
  assertPasteIdentity(workflow, command.clipboard, command.identity)
  if (
    !WORKFLOW_CAPACITY.has(workflow, {
      nodes: command.clipboard.nodes.length,
      edges: command.clipboard.edges.length,
    })
  ) {
    throw new CanvasClipboardError('capacity_exceeded', 'The copied graph exceeds the remaining canvas capacity.')
  }

  const offset = command.offset ?? DEFAULT_CANVAS_PASTE_OFFSET
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
    throw new CanvasClipboardError('invalid_position', 'Canvas paste offset must contain finite coordinates.')
  }
  const pastedNodes = command.clipboard.nodes.map((node): WorkflowNode => {
    const position = { x: node.position.x + offset.x, y: node.position.y + offset.y }
    if (
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y) ||
      Math.abs(position.x) > 1_000_000 ||
      Math.abs(position.y) > 1_000_000
    ) {
      throw new CanvasClipboardError('invalid_position', 'Canvas paste would place a node outside the valid canvas.')
    }
    const cloned = mapWorkflowNodeReferences(node, reference => {
      if (reference.kind === 'edge') return command.identity.edgeIds[reference.id] ?? reference.id
      if (reference.kind === 'node' && reference.path.endsWith('.primarySourceNodeId') && command.clipboard.edges.some(edge => edge.targetNodeId === node.id && edge.sourceNodeId === reference.id && workflowEdgeHasFixedOwner(node, edge))) return reference.id
      if (reference.kind === 'node' && reference.ownership === 'graph') return command.identity.nodeIds[reference.id] ?? reference.id
      return reference.id
    })
    return {
      ...cloned,
      id: command.identity.nodeIds[node.id] as string,
      position,
      ...(node.groupId ? { groupId: command.identity.groupIds[node.groupId] as string } : {}),
    } as WorkflowNode
  })
  const pastedEdges = command.clipboard.edges.map((edge): WorkflowEdge => {
    // Fixed outputs continue to belong to their original producer. Candidate
    // edges used by frozen frame slots must point at that same producer too.
    const fixed = command.clipboard.nodes.some(node => workflowEdgeHasFixedOwner(node, edge))
    const sourceNodeId = fixed ? edge.sourceNodeId : (command.identity.nodeIds[edge.sourceNodeId] as string)
    return {
      ...structuredClone(edge),
      id: command.identity.edgeIds[edge.id] as string,
      sourceNodeId,
      targetNodeId: command.identity.nodeIds[edge.targetNodeId] as string,
      ...(edge.binding ? {binding: {...edge.binding, sourceNodeId}} : {}),
    }
  })
  const pastedArchivedEdges = (command.clipboard.archivedEdges ?? []).map(edge => ({
    ...structuredClone(edge), id: command.identity.edgeIds[edge.id]!,
    sourceNodeId: command.identity.nodeIds[edge.sourceNodeId] ?? edge.sourceNodeId,
    targetNodeId: command.identity.nodeIds[edge.targetNodeId] ?? edge.targetNodeId,
    ...(edge.binding ? { binding: { ...edge.binding, sourceNodeId: command.identity.nodeIds[edge.binding.sourceNodeId] ?? edge.binding.sourceNodeId } } : {}),
  }))
  const existingGroups = resolveWorkflowGroups(workflow)
  const pastedGroups: WorkflowGroup[] = []
  for (const group of command.clipboard.groups ?? []) {
    const groupId = command.identity.groupIds[group.id] as string
    const target = {
      ...workflow,
      nodes: [...workflow.nodes, ...pastedNodes],
      groups: [...existingGroups, ...pastedGroups],
    }
    pastedGroups.push({ ...group, id: groupId, name: copiedWorkflowGroupName(target, group.name) })
  }
  const next = normalizeWorkflowGroups({
    ...workflow,
    nodes: [...workflow.nodes, ...pastedNodes],
    edges: [...workflow.edges, ...pastedEdges],
    ...(workflow.archivedEdges || pastedArchivedEdges.length ? { archivedEdges: [...(workflow.archivedEdges ?? []), ...pastedArchivedEdges] } : {}),
    groups: [...existingGroups, ...pastedGroups],
  })
  return {
    workflow: next,
    pastedNodeIds: pastedNodes.map((node) => node.id),
    pastedEdgeIds: pastedEdges.map((edge) => edge.id),
    pastedGroupIds: pastedGroups.map((group) => group.id),
  }
}
