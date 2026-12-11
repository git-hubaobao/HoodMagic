import { validateWorkflowConnection, type EditSequence, type WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../shared/ipc/canvasLocalMedia'

export const avTracks = ['sequencePicture', 'sequenceAudio'] as const
const ports = ['silentVideo', 'separatedAudio'] as const
type MediaRender = CanvasLocalMediaRequest & { action: Extract<CanvasLocalMediaRequest['action'], { kind: 'render_sequence' }> }
type Input = NonNullable<CanvasLocalMediaReceipt['lineage']>['inputs'][number]
type Route = Pick<Input, 'edgeId' | 'sourceNodeId' | 'sourcePort' | 'targetTrack'>
export type AvOutputSelection = { outputNodeId: string; sequenceId: string; routes: Route[]; failure?: never } |
  { failure: string; outputNodeId?: never }

export function canvasFilmName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 160 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(raw))
    throw new TypeError('workflow_av_name_invalid')
  return raw.trim()
}

/** Undefined is the original, non-composed recipe path. Only traverse the selected output's ancestors. */
export function selectAvOutput(document: WorkflowDocument, request: CanvasLocalMediaRequest): AvOutputSelection | undefined {
  if (request.action.kind !== 'run_recipe') return undefined
  const output = document.nodes.find(node => node.id === request.nodeId)
  if (output?.type !== 'local_media_recipe' || output.data.recipe.kind !== 'render_sequence')
    return request.action.name !== undefined ? { failure: 'workflow_av_named_output_required' } : undefined
  const links = document.edges.filter(edge => edge.targetNodeId === output.id && edge.targetHandle === 'localMedia')
  const sequenceLink = links[0]
  const timeline = document.nodes.find(node => node.id === sequenceLink?.sourceNodeId)
  const trackLinks = document.edges.filter(edge => edge.targetNodeId === timeline?.id &&
    (edge.targetHandle === 'sequencePicture' || edge.targetHandle === 'sequenceAudio'))
  if (!trackLinks.length && request.action.name === undefined) return undefined
  if (timeline?.type !== 'edit_sequence' || links.length !== 1 || !sequenceLink || !validateWorkflowConnection(document, sequenceLink).ok)
    return { failure: 'workflow_av_track_routes_invalid' }
  // Explicitly edited named clips render from their frozen bindings through the normal recipe.
  if (timeline.data.sequence.tracks.some(track => track.clips.some(clip => clip.source.output))) return undefined
  const [video, audio] = avTracks.map(track => trackLinks.find(edge => edge.targetHandle === track))
  if (trackLinks.length !== 2 || !video || !audio || audio.sourceNodeId !== video.sourceNodeId ||
    video.sourceHandle !== ports[0] || audio.sourceHandle !== ports[1] ||
    ![video, audio].every(edge => validateWorkflowConnection(document, edge).ok)) return { failure: 'workflow_av_track_routes_invalid' }
  if (timeline.data.sequence.tracks.some(track => track.clips.length || track.cues?.length))
    return { failure: 'workflow_av_timeline_not_empty' }
  const recipe = document.nodes.find(node => node.id === video.sourceNodeId)
  const source = document.edges.filter(edge => edge.targetNodeId === recipe?.id && edge.targetHandle === 'localMedia')
  if (recipe?.type !== 'local_media_recipe' || recipe.data.recipe.kind !== 'separate_av' || source.length !== 1 ||
    !validateWorkflowConnection(document, source[0]!).ok) return { failure: 'workflow_av_upstream_not_run' }
  return { outputNodeId: timeline.id, sequenceId: timeline.data.sequence.id,
    routes: avTracks.map((targetTrack, i) => ({ edgeId: [video, audio][i]!.id, sourceNodeId: recipe.id, sourcePort: ports[i]!, targetTrack })) }
}

export function freezeAvRender(document: WorkflowDocument, timeline: string, output: string, operationId: string): MediaRender {
  const node = document.nodes.find(node => node.id === timeline)
  const renderer = document.nodes.find(node => node.id === output)
  if (node?.type !== 'edit_sequence' || renderer?.type !== 'local_media_recipe' || renderer.data.recipe.kind !== 'render_sequence')
    throw new Error('workflow_av_track_routes_invalid')
  return { workflowId: document.id, operationId, nodeId: node.id, expectedGraphRevision: document.revision,
    action: { ...renderer.data.recipe, expectedSequenceRevision: node.data.sequence.revision } }
}

export function materializeAvSequence(id: string, revision: number, inputs: readonly Input[]) {
  const [picture, audio] = inputs
  if (!picture || !audio) throw new Error('workflow_av_artifact_missing')
  const artifacts = [picture, audio].map((input, index) => ({ nodeId: `projected-av-${index}`, role: index === 0 ? 'video' as const : 'audio' as const,
    contentId: input.contentId }))
  const sequence: EditSequence = { id, revision, tracks: artifacts.map((artifact, index) => {
    const input = inputs[index]!
    return { id: artifact.role, kind: artifact.role, clips: [{ id: `projected-av-clip-${index}`, startMs: 0, inMs: 0,
      outMs: Math.min(input.durationMs, picture.durationMs), muted: index === 0,
      source: { nodeId: artifact.nodeId, assetId: artifact.contentId, contentHash: input.contentHash, durationMs: input.durationMs } }] }
  }) }
  return { sequence, artifacts }
}
