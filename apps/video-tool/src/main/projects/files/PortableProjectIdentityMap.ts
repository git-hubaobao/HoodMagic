import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { ProjectIdentityMap } from '../../workbench/projects/PortableProjectIdentityMap'
import { unsupported } from './ProjectFileLibrary'

// Check declarations before library validation collapses them into a Map.
export function validateSharedMaterials(boards: Map<string, PortableProjectBundle>) {
  const shared = new Map<string, PortableProjectBundle['materials'][number]>()
  for (const board of boards.values()) for (const material of board.materials) {
    if (material.content.kind === 'managed' && material.content.assetId !== undefined && material.content.assetId !== material.id) throw unsupported()
    const previous = shared.get(material.id)
    if (!previous) { shared.set(material.id, material); continue }
    const a = previous.content, b = material.content
    if (previous.mediaKind !== material.mediaKind || previous.directorExportId !== material.directorExportId ||
        a.kind !== 'managed' || b.kind !== 'managed' || a.contentId !== b.contentId || a.sha256 !== b.sha256 ||
        a.sizeBytes !== b.sizeBytes || a.mimeType !== b.mimeType ||
        (previous.fromResult && material.fromResult && (previous.fromResult.snapshotId !== material.fromResult.snapshotId ||
          previous.fromResult.outputId !== material.fromResult.outputId))) throw unsupported()
    if (material.fromResult) shared.set(material.id, material)
  }
  return shared
}

// Node IDs are local to a workflow. Two boards may both contain a node named
// “frame”; resolving either reference through a flat identity map loses data.
export function scopeNodeReferences(value: unknown, workflows: ReadonlyMap<string, ProjectIdentityMap>, inherited?: ProjectIdentityMap): unknown {
  if (Array.isArray(value)) return value.map(item => scopeNodeReferences(item, workflows, inherited))
  if (!value || typeof value !== 'object') return value
  const row = value as Record<string, unknown>
  const target = row.kind === 'canvas_node' || row.objectKind === 'canvas_node'
  const workflowId = target ? row.parentId : row.workflowId
  const board = typeof workflowId === 'string' ? workflows.get(workflowId)
    : target || Object.hasOwn(row, 'workflowId') ? undefined : inherited
  const result = Object.fromEntries(Object.entries(row).map(([key, item]) => [key, scopeNodeReferences(item, workflows, board)]))
  if (target) {
    const key = row.kind === 'canvas_node' ? 'id' : 'objectId'
    const id = row[key]
    if (!board || typeof id !== 'string' || !Object.hasOwn(board.nodes, id)) throw unsupported()
    result[key] = board.nodes[id]
  }
  if (board) {
    for (const key of ['nodeId', 'sourceNodeId', 'ownerNodeId', 'targetNodeId']) {
      const id = row[key]
      if (typeof id === 'string' && Object.hasOwn(board.nodes, id)) result[key] = board.nodes[id]
    }
    for (const key of ['sourceNodeIds', 'targetNodeIds', 'dependsOn']) {
      const ids = row[key]
      if (Array.isArray(ids)) result[key] = ids.map(id => Object.hasOwn(board.nodes, id) ? board.nodes[id] : id)
    }
  }
  return result
}
