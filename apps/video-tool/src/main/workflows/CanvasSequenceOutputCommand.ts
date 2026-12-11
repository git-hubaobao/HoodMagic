import {
  editSequenceSourceKind, sanitizeEditSequenceOutputIntent, validateWorkflowConnection,
  type CanvasCommandEnvelope, type EditSequenceBindingChange, type EditSequenceOutputPort, type WorkflowDocument,
} from '@hoodmagic/video-core'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'

const targetPort = (port: EditSequenceOutputPort) => port === 'silentVideo' ? 'sequencePicture' : 'sequenceAudio'

/** Symbolic routes permit explicit adoption. They never change or rebind existing clips. */
export async function prepareCanvasSequenceOutputCommand(
  workflow: WorkflowDocument,
  command: CanvasCommandEnvelope,
  dependencies?: CanvasFrameInputValidationDependencies,
): Promise<CanvasCommandEnvelope> {
  const operations = await Promise.all(command.operations.map(async operation => {
    if (operation.type !== 'sequence_patch') return operation
    const intent = sanitizeEditSequenceOutputIntent(operation.edits)?.[0]
    if (!intent) return operation
    if (command.operations.length !== 1) throw new Error('sequence_output_requires_standalone_edit')
    const timeline = workflow.nodes.find(node => node.id === operation.nodeId)
    if (timeline?.type !== 'edit_sequence' || timeline.data.sequence.revision !== operation.expectedSequenceRevision)
      throw new Error('sequence_revision_conflict')
    const resolve = async (nodeId: string, port: EditSequenceOutputPort, operationId: string, outMs: number, clipId: string) => {
      const edge = workflow.edges.find(edge => edge.sourceNodeId === nodeId && edge.sourceHandle === port &&
        edge.targetNodeId === timeline.id && edge.targetHandle === targetPort(port))
      if (!edge || !validateWorkflowConnection(workflow, edge).ok)
        throw new Error(`sequence_output_route_missing: ${port}`)
      const source = await dependencies?.resolveSequenceOutput?.(workflow, nodeId, { port, operationId }, true)
      if (!source) throw new Error('sequence_output_operation_unavailable')
      if (outMs > source.durationMs)
        throw new Error(`sequence_output_too_short: ${clipId} requires ${outMs} ms, available ${source.durationMs} ms`)
      return source
    }
    const clipChanges: EditSequenceBindingChange[] = []
    if ('outputInsert' in intent) {
      for (const { nodeId, port, operationId, clipId, trackId, startMs, inMs, outMs } of intent.outputInsert) {
        const source = await resolve(nodeId, port, operationId, outMs, clipId)
        clipChanges.push({ trackId, trackKind: editSequenceSourceKind(port),
          insertClip: { id: clipId, source, startMs, inMs, outMs, muted: port === 'silentVideo' } })
      }
    } else {
      const clips = new Map(timeline.data.sequence.tracks.flatMap(track => track.clips.map(clip => [clip.id, clip] as const)))
      for (const { clipId, operationId } of intent.outputAdopt) {
        const clip = clips.get(clipId)
        if (!clip?.source.output) throw new Error(`sequence_output_source_conflict: ${clipId}`)
        const source = await resolve(clip.source.nodeId, clip.source.output.port, operationId, clip.outMs, clipId)
        clipChanges.push({ clipId, source })
      }
    }
    return { ...operation, edits: [{ clipChanges }] }
  }))
  return { ...command, operations }
}
