import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasMediaWindowEntry } from './CanvasMediaWindowEntryContext'

export function acknowledgedCanvasMediaEntry(entry: CanvasMediaWindowEntry, revision: number, saved: WorkflowDocument, live: WorkflowDocument): CanvasMediaWindowEntry {
  if (saved.id !== live.id || saved.projectId !== live.projectId) throw new Error('Canvas changed before opening')
  const assignments = saved.appliedCanvasCommands?.filter(record => record.graphRevision > revision).flatMap(record => record.nodeIdentityAssignments ?? []) ?? []
  const resolve = (id: string): string => {
    const mapped = assignments.find(item => item.draftNodeId === id)?.permanentNodeId ?? id
    if (!saved.nodes.some(node => node.id === mapped) || !live.nodes.some(node => node.id === mapped)) throw new Error('Canvas media node no longer exists')
    return mapped
  }
  return { ...structuredClone(entry), nodeId: resolve(entry.nodeId), ...(entry.target?.kind === 'existing' ? { target: { ...entry.target, nodeId: resolve(entry.target.nodeId) } } : {}) }
}
