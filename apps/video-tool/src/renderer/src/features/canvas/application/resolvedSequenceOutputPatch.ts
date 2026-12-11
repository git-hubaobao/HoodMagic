import {
  patchEditSequence, sanitizeEditSequenceOutputIntent, sourceJsonValueEqual,
  type CanvasOperation, type EditSequenceBindingChange, type WorkflowDocument,
} from '@hoodmagic/video-core'

import type { SequencePatch } from './sequenceEditorModel'

/** Record the concrete edit acknowledged by Main so undo/redo never re-resolves a recipe. */
export function resolvedSequenceOutputPatch(base: WorkflowDocument, saved: WorkflowDocument,
  operations: readonly CanvasOperation[]): SequencePatch | undefined {
  const operation = operations.length === 1 ? operations[0] : undefined
  if (operation?.type !== 'sequence_patch') return undefined
  const intent = sanitizeEditSequenceOutputIntent(operation.edits)?.[0]
  if (!intent) return undefined
  const before = base.nodes.find(node => node.id === operation.nodeId)
  const after = saved.nodes.find(node => node.id === operation.nodeId)
  if (before?.type !== 'edit_sequence' || after?.type !== 'edit_sequence' ||
    before.data.sequence.id !== after.data.sequence.id || after.data.sequence.revision !== operation.expectedSequenceRevision + 1) return undefined

  const changes: EditSequenceBindingChange[] = []
  if ('outputInsert' in intent) {
    for (const item of intent.outputInsert) {
      const track = after.data.sequence.tracks.find(candidate => candidate.id === item.trackId)
      const index = track?.clips.findIndex(clip => clip.id === item.clipId) ?? -1
      const clip = track?.clips[index]
      if (!track || track.kind === 'subtitle' || !clip || clip.source.nodeId !== item.nodeId ||
        clip.source.output?.port !== item.port || clip.source.output.operationId !== item.operationId) return undefined
      changes.push({ trackId: track.id, trackKind: track.kind, insertClip: clip, insertAt: index })
    }
  } else {
    for (const item of intent.outputAdopt) {
      const clip = after.data.sequence.tracks.flatMap(track => track.clips).find(candidate => candidate.id === item.clipId)
      if (clip?.source.output?.operationId !== item.operationId) return undefined
      changes.push({ clipId: item.clipId, source: clip.source })
    }
  }
  const patch: SequencePatch = { ...operation, edits: [{ clipChanges: changes }] }
  try {
    const resolved = patchEditSequence(before.data.sequence, patch.expectedSequenceRevision, patch.edits).sequence
    return sourceJsonValueEqual(resolved, after.data.sequence) ? patch : undefined
  } catch { return undefined }
}
