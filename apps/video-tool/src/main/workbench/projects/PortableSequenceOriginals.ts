import { createHash } from 'node:crypto'
import { editSequenceSourceKey, editSequenceSourceKind, type EditSequenceSource, type WorkflowDocument } from '@hoodmagic/video-core'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'

/** Multiple clip identities can use the same source, and multiple sources can use the same bytes. */
export function adoptedSequenceSources(nodes: Readonly<WorkflowDocument['nodes']>): readonly EditSequenceSource[] {
  const sources = new Map<string, EditSequenceSource>()
  for (const node of nodes) {
    if (node.type !== 'edit_sequence') continue
    for (const track of node.data.sequence.tracks) for (const { source } of track.clips) {
      if (source.output) sources.set(JSON.stringify([editSequenceSourceKey(source), source.assetId, source.contentHash, source.durationMs]), source)
    }
  }
  return [...sources.values()]
}

/** The import grants access to these immutable bytes under the remapped Canvas identity. */
export function archivedSequenceOriginalRoot(workflow: Pick<WorkflowDocument, 'id' | 'projectId'>, source: EditSequenceSource) {
  const referenceId = 'sequence-archive:' + createHash('sha256').update(JSON.stringify([
    workflow.id, editSequenceSourceKey(source), source.assetId, source.contentHash, source.durationMs,
  ])).digest('hex')
  return { ownerKind: 'project' as const, ownerId: workflow.projectId, referenceId }
}

export function validatePortableSequenceOriginals(bundle: PortableProjectBundle): void {
  const adopted = adoptedSequenceSources(bundle.canvas.nodes)
  if (!adopted.length) return
  const inputs = new Map(bundle.inputs.filter(input => input.kind === 'transfer_original').map(input => [input.inputId, input.content]))
  for (const source of adopted) {
    const port = source.output!.port
    const role = editSequenceSourceKind(port)
    const contentId = `${source.contentHash}.${role === 'audio' ? 'wav' : 'mp4'}`
    const original = inputs.get(source.assetId)
    if (!source.archive || source.assetId !== contentId || original?.kind !== 'managed' ||
        original.contentId !== contentId || original.sha256 !== source.contentHash ||
        original.mimeType !== (role === 'audio' ? 'audio/wav' : 'video/mp4')) {
      throw new WorkbenchInputError('project_sequence_original_missing',
        `The adopted ${port} original ${source.assetId} has no matching archive entry.`)
    }
  }

  // Other clips in this offline project still need their own frozen originals.
  const materials = new Map(bundle.materials.map(material => [material.id, material]))
  for (const node of bundle.canvas.nodes) {
    if (node.type !== 'edit_sequence') continue
    for (const track of node.data.sequence.tracks) for (const { source } of track.clips) {
      if (source.output) continue
      const material = materials.get(source.assetId)
      if (material?.content.kind !== 'managed') {
        throw new WorkbenchInputError('project_sequence_original_missing',
          `Timeline ${node.id} requires the original ${source.assetId}.`)
      }
      if (material.mediaKind !== track.kind || material.content.sha256 !== source.contentHash) {
        throw new WorkbenchInputError('project_sequence_original_invalid',
          `Timeline ${node.id} original ${source.assetId} has a different media type or SHA-256.`)
      }
    }
  }
}
