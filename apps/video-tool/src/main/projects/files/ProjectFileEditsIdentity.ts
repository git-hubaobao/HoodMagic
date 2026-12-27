import { randomUUID } from 'node:crypto'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import { editId, type StoredProject } from '../../editProjects/EditProjectService'
import type { ProjectIdentityMap } from '../../workbench/projects/PortableProjectIdentityMap'
import { check, type ProjectFileEdits } from './ProjectFileEditsValidation'

// Only the closed, validated edit schema reaches this visitor. Handle references
// by field, never by matching arbitrary strings (cue text may equal an ID).
export function remapProjectFileEdits(edits: ProjectFileEdits, workflows: ReadonlyMap<string, ProjectIdentityMap>): ProjectFileEdits {
  const projects = new Map(edits.projects.map(p => [p.id, editId(['copy', randomUUID()])]))
  const rewrite = (project: StoredProject) => {
    const content = new Set(project.assets?.map(a => a.id))
    for (const change of [...project.undo, ...project.redo]) if (change.type === 'assets') {
      for (const asset of change.assets) content.add(asset.id)
    }
    const projectId = projects.get(project.id)
    check(projectId)
    const map = project.canvas && workflows.get(project.canvas.workflowId)
    check(!project.canvas || map && createPrimaryWorkflow(map.workspaceItemId).id === map.workflowId)
    const candidates = new Set([...(project.formerCanvases ?? []).map(c => c.workflowId), ...(project.canvas ? [project.canvas.workflowId] : [])])
    const lookup = (owner: ProjectIdentityMap | undefined, field: 'nodes' | 'materials', id: string) => {
      check(owner && Object.hasOwn(owner[field], id) && owner[field][id]); return owner[field][id]!
    }
    const local = (kind: string, id: string) => editId([projectId, kind, id])
    const visit = (value: unknown, field = ''): unknown => {
      if (Array.isArray(value)) return value.map(v => visit(v, field))
      if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>
        if (field === 'assets') return structuredClone(record)
        if (field === 'formerCanvases') {
          const old = workflows.get(String(record.workflowId)), nodeId = String(record.nodeId)
          check(old)
          return { ...record, workflowId: old.workflowId, workflowOwnerId: old.workspaceItemId,
            nodeId: Object.hasOwn(old.nodes, nodeId) ? lookup(old, 'nodes', nodeId) : local(old.workflowId, nodeId) }
        }
        if (field === 'fingerprint' && record.type === 'appendCanvasSource') {
          const old = workflows.get(String(record.workflowId))
          check(old && candidates.has(String(record.workflowId)))
          return { ...record, editProjectId: projectId, operationId: local('operation', String(record.operationId)),
            workflowId: old.workflowId, sourceNodeId: lookup(old, 'nodes', String(record.sourceNodeId)) }
        }
        if (field === 'source') {
          if (content.has(String(record.assetId))) return structuredClone(record)
          const node = String(record.nodeId), asset = String(record.assetId)
          const maps = [...candidates].map(key => workflows.get(key)).filter(m => m && Object.hasOwn(m.nodes, node) && Object.hasOwn(m.materials, asset))
          check(maps.length === 1)
          return { ...record, nodeId: lookup(maps[0], 'nodes', node), assetId: lookup(maps[0], 'materials', asset) }
        }
        return Object.fromEntries(Object.entries(record).map(([key, item]) => {
          if (key !== 'id') return [key, visit(item, key)]
          const kind = field === 'tracks' ? 'track' : field === 'cues' ? 'cue' : 'clip'
          return [key, !field || field === 'sequence' ? projectId : local(kind, String(item))]
        }))
      }
      if (typeof value !== 'string') return value
      switch (field) {
        case 'editProjectId': return projectId
        case 'workflowOwnerId': check(map); return map.workspaceItemId
        case 'workflowId': check(map); return map.workflowId
        case 'nodeId': case 'sourceNodeId': return lookup(map, 'nodes', value)
        case 'assetId': return value // managed-content fingerprints are immutable
        case 'operationId': return local('operation', value)
        case 'trackId': case 'trackIds': case 'subtitleTrackId': return local('track', value)
        case 'cueId': return local('cue', value)
        case 'linkId': return local('link', value)
        case 'clipIds': case 'ids': case 'clipId': case 'removeClipId': case 'joinWithClipId': case 'newClipId': return local('clip', value)
        default: return value
      }
    }
    return visit(project) as StoredProject
  }
  return { version: 2, ...(edits.deliveries ? {deliveries: edits.deliveries.map(item => {
    const editProjectId=projects.get(item.editProjectId); check(editProjectId)
    return {...item,editProjectId}
  })} : {}), projects: edits.projects.map(rewrite), backups: edits.backups.map(rewrite), originals: structuredClone(edits.originals) }
}

/** Portable clones intentionally remove writable aliases. Only a private copy
 * may reinstate them, and only to the copied document in the same owner. */
export function bindProjectFileEditBoard(bundle: PortableProjectBundle, workspaceItemId: string, edits: ProjectFileEdits): PortableProjectBundle {
  const owners = new Map<string, StoredProject>()
  for (const p of edits.projects) if (p.canvas?.workflowOwnerId === workspaceItemId) {
    check(!owners.has(p.canvas.nodeId)); owners.set(p.canvas.nodeId, p)
  }
  const nodes = bundle.canvas.nodes.map(node => {
    if (node.type !== 'edit_sequence') return node
    const p = owners.get(node.id)
    if (!p && !node.data.editProjectId && edits.projects.some(project => project.formerCanvases?.some(c =>
      c.workflowOwnerId === workspaceItemId && c.nodeId === node.id && c.legacySequenceRevision === node.data.sequence.revision))) return node
    check(p && p.canvas?.legacySequenceRevision === node.data.sequence.revision && (!node.data.editProjectId || node.data.editProjectId === p.id))
    owners.delete(node.id)
    return { ...node, data: { ...node.data, editProjectId: p.id } }
  })
  check(!owners.size)
  return { ...bundle, canvas: { ...bundle.canvas, nodes } }
}
