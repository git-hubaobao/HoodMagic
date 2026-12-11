import { createHash } from 'node:crypto'
import { sanitizeEditSequenceCommandPatches, sanitizeEditSequenceOutputIntent, type CanvasCommandEnvelope, type EditSequenceClip, type EditSequenceClipPatch, type EditSequenceOutputIntent, type EditSequenceSplitPatch, type EditSequenceSubtitlePatch, type WorkflowDocument, type WorkflowVideoAssetNode } from '@hoodmagic/video-core'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import { resolveNativeSequenceVideoSource, type NativeSequenceVideoSourceDependencies } from '../../videos/NativeSequenceVideoProbe'
import { KnownToolRejectionError } from '../CreativeToolRejection'

const id = { type: 'string', minLength: 1, maxLength: 200 } as const
const milliseconds = { type: 'integer', minimum: 0 } as const
const object = <T>(properties: T, required: readonly string[]) => ({ type: 'object', properties, required, additionalProperties: false } as const)
const array = <T>(items: T) => ({ type: 'array', items } as const)

export const canvasSequenceCreateFields = {
  workflowId: id,
  expectedGraphRevision: milliseconds,
  name: { type: 'string', minLength: 1, maxLength: 120 },
  clips: {
    ...array(object({ nodeId: id, inMs: milliseconds, outMs: milliseconds, muted: { type: 'boolean' } }, ['nodeId', 'inMs', 'outMs'])),
    minItems: 2, maxItems: 2,
  },
}

const clipFields = { ...object({ clipId: id, startMs: milliseconds, inMs: milliseconds, outMs: milliseconds, muted: { type: 'boolean' } }, ['clipId']), minProperties: 2 }
const splitFields = object({ clipId: id, splitAtMs: milliseconds, newClipId: id }, ['clipId', 'splitAtMs', 'newClipId'])
const subtitleCue = object({ id, startMs: milliseconds, endMs: milliseconds, text: { type: 'string', minLength: 1, maxLength: 500 } }, ['id', 'startMs', 'endMs', 'text'])
const subtitleFields = object({ subtitleTrackId: id, subtitle: { anyOf: [object({ cues: { ...array(subtitleCue), maxItems: 1000 } }, []), { type: 'null' }] }, insertAt: milliseconds }, ['subtitleTrackId', 'subtitle'])

const outputInsertItem = object({
  nodeId: id, port: { type: 'string', enum: ['silentVideo', 'separatedAudio'] }, operationId: id,
  clipId: id, trackId: id, startMs: milliseconds, inMs: milliseconds, outMs: milliseconds,
}, ['nodeId', 'port', 'operationId', 'clipId', 'trackId', 'startMs', 'inMs', 'outMs'])
const outputAdoptItem = object({ clipId: id, operationId: id }, ['clipId', 'operationId'])
const outputInsertFields = object({ outputInsert: { ...array(outputInsertItem), minItems: 1, maxItems: 1000 } }, ['outputInsert'])
const outputAdoptFields = object({ outputAdopt: { ...array(outputAdoptItem), minItems: 1, maxItems: 1000 } }, ['outputAdopt'])

export const canvasSequencePatchFields = {
  workflowId: id, nodeId: id, expectedGraphRevision: milliseconds, expectedSequenceRevision: milliseconds,
  edits: { oneOf: [
    { ...array(clipFields), minItems: 1, maxItems: 1000 },
    { ...array(splitFields), minItems: 1, maxItems: 1 },
    { ...array(subtitleFields), minItems: 1, maxItems: 1 },
    { ...array(outputInsertFields), minItems: 1, maxItems: 1 },
    { ...array(outputAdoptFields), minItems: 1, maxItems: 1 },
  ] },
}

export const canvasLinkedSequenceTargetFields = { workflowId: id, nodeId: id, expectedGraphRevision: milliseconds }
export const canvasLinkedSequencePatchFields = {
  ...canvasLinkedSequenceTargetFields, expectedSequenceRevision: milliseconds,
  edits: { oneOf: [
    { ...array(clipFields), minItems: 1, maxItems: 1000 },
    { ...array(splitFields), minItems: 1, maxItems: 1 },
    { ...array(subtitleFields), minItems: 1, maxItems: 1 },
  ] },
}
export type NativeLinkedSequenceTarget = { workflowId: string; nodeId: string; expectedGraphRevision: number; scope: CreativeToolScope }

type NativeSequenceEdit = EditSequenceClipPatch | EditSequenceSplitPatch | EditSequenceSubtitlePatch

export type NativeCanvasSequenceCreateRequest = {
  workflowId: string; expectedGraphRevision: number; name: string
  clips: readonly { nodeId: string; inMs: number; outMs: number; muted?: boolean }[]
  commandId: string; scope: CreativeToolScope
}
export type NativeCanvasSequencePatchRequest = {
  workflowId: string; nodeId: string; expectedGraphRevision: number; expectedSequenceRevision: number
  edits: readonly NativeSequenceEdit[] | readonly [EditSequenceOutputIntent]; commandId: string; scope: CreativeToolScope
}

const reject = (code: string, message: string): never => { throw new KnownToolRejectionError(code, message) }
const stableId = (commandId: string, part: string) => `edit-${createHash('sha256').update(JSON.stringify([commandId, part])).digest('hex')}`

export function canvasSequenceTargets(input: Pick<NativeCanvasSequenceCreateRequest, 'workflowId' | 'expectedGraphRevision' | 'clips'>): CreativeObjectRef[] {
  return input.clips.map(({ nodeId }) => ({ kind: 'canvas_node', id: nodeId, parentId: input.workflowId, revision: input.expectedGraphRevision }))
}

export function canvasSequencePatchTargets(input: Pick<NativeCanvasSequencePatchRequest, 'workflowId' | 'nodeId' | 'expectedGraphRevision' | 'edits'>): CreativeObjectRef[] {
  const { workflowId, nodeId, expectedGraphRevision, edits } = input
  const intent = edits[0]
  // Adopts are writes to existing clips of this timeline. Job IDs carry no scope.
  const upstream = intent && 'outputInsert' in intent ? intent.outputInsert.map(item => item.nodeId) : []
  return [...new Set([nodeId, ...upstream])].map(id => ({ kind: 'canvas_node', id, parentId: workflowId, revision: expectedGraphRevision }))
}

export function canvasSequenceAdoptTargets(input: NativeCanvasSequencePatchRequest, workflow: WorkflowDocument): CreativeObjectRef[] {
  const intent = sanitizeEditSequenceOutputIntent(input.edits)?.[0]
  if (!intent || !('outputAdopt' in intent)) return []
  if (workflow.revision !== input.expectedGraphRevision) {
    return reject('canvas_history_revision_conflict', 'Read the current Canvas revision before adopting outputs.')
  }
  const timeline = workflow.nodes.find(node => node.id === input.nodeId)
  if (timeline?.type !== 'edit_sequence' || timeline.data.sequence.revision !== input.expectedSequenceRevision) {
    return reject('creative_canvas_command_invalid', 'Read the current timeline revision before adopting outputs.')
  }
  const clips = new Map(timeline.data.sequence.tracks.flatMap(track => track.clips.map(clip => [clip.id, clip] as const)))
  const upstream = new Set(intent.outputAdopt.map(({ clipId }) => {
    const source = clips.get(clipId)?.source
    if (!source?.output) return reject('creative_canvas_command_invalid', `Clip ${clipId} has no named output to adopt.`)
    return source.nodeId
  }))
  return [...upstream].map(id => ({ kind: 'canvas_node', id, parentId: workflow.id, revision: workflow.revision }))
}

export function prepareNativeCanvasSequencePatch(input: NativeCanvasSequencePatchRequest): CanvasCommandEnvelope {
  const { workflowId, nodeId, expectedGraphRevision, expectedSequenceRevision, commandId } = input
  const edits = sanitizeEditSequenceOutputIntent(input.edits) ?? sanitizeEditSequenceCommandPatches(input.edits)
  if (!edits || edits.some(edit => 'trackId' in edit || 'joinWithClipId' in edit || 'clipChanges' in edit)) {
    return reject('canvas_sequence_patch_invalid', 'Use timing or mute edits for distinct clips, one split, one text-only subtitle track change, or one outputInsert or outputAdopt batch.')
  }
  return { workflowId, expectedGraphRevision, commandId, operations: [{ type: 'sequence_patch', nodeId, expectedSequenceRevision, edits }] }
}

/** Only this builder resolves a Canvas asset into the authority-bearing fields. */
export async function prepareNativeCanvasSequence(
  input: NativeCanvasSequenceCreateRequest,
  workflow: WorkflowDocument,
  dependencies: NativeSequenceVideoSourceDependencies,
): Promise<CanvasCommandEnvelope> {
  if (workflow.id !== input.workflowId || workflow.revision !== input.expectedGraphRevision)
    reject('canvas_history_revision_conflict', 'The Canvas changed. Reread it and reattach the current videos before editing.')
  const name = input.name.trim()
  if (!name || input.clips.length !== 2 || new Set(input.clips.map(clip => clip.nodeId)).size !== 2)
    reject('canvas_sequence_selection_invalid', 'Name the sequence and choose two distinct attached Canvas video nodes.')

  let startMs = 0
  const clips: EditSequenceClip[] = []
  const sources: WorkflowVideoAssetNode[] = []
  for (const [index, trim] of input.clips.entries()) {
    const node = workflow.nodes.find(node => node.id === trim.nodeId)
    if (node?.type !== 'video_asset' || node.data.placeholder || !node.data.assetId)
      return reject('canvas_sequence_source_invalid', `Clip ${index + 1} must refer to a Canvas video asset with a local original.`)
    sources.push(node)
    if (!Number.isSafeInteger(trim.inMs) || !Number.isSafeInteger(trim.outMs) || trim.inMs < 0 || trim.outMs <= trim.inMs)
      reject('canvas_sequence_trim_invalid', `Clip ${index + 1} requires an increasing half-open source range in milliseconds.`)
    let source: EditSequenceClip['source']
    try {
      const { filePath: _filePath, ...facts } = await resolveNativeSequenceVideoSource(workflow, { workflowId: input.workflowId, nodeId: node.id }, dependencies)
      source = facts
    } catch {
      return reject('canvas_sequence_source_unavailable', `The original for clip ${index + 1} is missing, changed, or not a supported local MP4/MOV video (up to 200 MiB).`)
    }
    if (trim.outMs > source.durationMs)
      reject('canvas_sequence_trim_out_of_bounds', `Clip ${index + 1} exceeds its ${source.durationMs} ms source duration.`)
    clips.push({ id: stableId(input.commandId, `clip:${index}`), source,
      startMs, inMs: trim.inMs, outMs: trim.outMs, muted: trim.muted ?? false })
    startMs += trim.outMs - trim.inMs
  }

  const nodeId = stableId(input.commandId, 'temporary-node')
  return {
    workflowId: input.workflowId, expectedGraphRevision: input.expectedGraphRevision, commandId: input.commandId,
    operations: [{ type: 'add_nodes', nodes: [{
      id: nodeId, type: 'edit_sequence',
      position: { x: Math.max(...sources.map(source => source.position.x)) + 420, y: Math.min(...sources.map(source => source.position.y)) },
      data: { name, sequence: { id: stableId(input.commandId, 'sequence'), revision: 1, tracks: [{ id: stableId(input.commandId, 'track'), kind: 'video', clips }] } },
    }] }, { type: 'connect_edges', edges: sources.map((node, order) => ({
      id: stableId(input.commandId, `edge:${order}`), sourceNodeId: node.id, sourceHandle: 'video', targetNodeId: nodeId, targetHandle: 'sequenceMedia', order,
    })) }],
  }
}
