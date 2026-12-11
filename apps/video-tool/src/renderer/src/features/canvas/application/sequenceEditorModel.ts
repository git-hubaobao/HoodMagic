import { editSequenceDurationMs, type CanvasOperation, type EditSequenceClipPatch, type WorkflowNode } from '@hoodmagic/video-core'

export type SequenceWorkflowNode = Extract<WorkflowNode, { type: 'edit_sequence' }>
export type Sequence = SequenceWorkflowNode['data']['sequence']
export type SequenceTrack = Sequence['tracks'][number]
export type SequenceClip = SequenceTrack['clips'][number]
export type SequencePatch = Extract<CanvasOperation, { type: 'sequence_patch' }>
export type SequenceEdit = EditSequenceClipPatch
export type SequenceCommandEdit = SequencePatch['edits'][number]
export type TrimSide = 'in' | 'out'

export const clipEnd = (clip: SequenceClip): number => clip.startMs + clip.outMs - clip.inMs

export const sequenceDuration = editSequenceDurationMs

export const orderedClips = (track: SequenceTrack): SequenceClip[] =>
  [...track.clips].sort((a, b) => a.startMs - b.startMs)

const maxSequenceMs = 24 * 60 * 60 * 1000

export function moveSequenceClip(sequence: Sequence, clipId: string, direction: -1 | 1): readonly SequenceEdit[] | undefined {
  const track = sequence.tracks.find(candidate => candidate.clips.some(clip => clip.id === clipId))
  const clip = track?.clips.find(candidate => candidate.id === clipId)
  if (!track || !clip || track.kind === 'subtitle') return undefined
  if (clip.source.output) {
    const startMs = clip.startMs + direction * 100
    const endMs = startMs + clip.outMs - clip.inMs
    if (startMs < 0 || endMs > maxSequenceMs) return undefined
    if (track.kind === 'video' && sequence.tracks.some(candidate => candidate.kind === 'video' && candidate.clips.some(other =>
      other.id !== clipId && startMs < clipEnd(other) && other.startMs < endMs))) return undefined
    return [{ clipId, startMs }]
  }
  if (track.kind !== 'video') return undefined
  // Preserve the existing picture swap for ordinary neighbors.
  const clips = sequence.tracks.filter(track => track.kind === 'video').flatMap(orderedClips)
    .sort((left, right) => left.startMs - right.startMs)
  const index = clips.findIndex(clip => clip.id === clipId)
  const neighbor = clips[index + direction]
  if (index < 0 || !neighbor || neighbor.source.output) return undefined
  const left = clips[Math.min(index, index + direction)]!
  const right = clips[Math.max(index, index + direction)]!
  const gap = right.startMs - clipEnd(left)
  return [
    { clipId: right.id, startMs: left.startMs },
    { clipId: left.id, startMs: left.startMs + right.outMs - right.inMs + gap },
  ]
}

export const initiallySelectedClip = (sequence: Sequence): string | undefined => {
  const firstTrack = sequence.tracks.find(track => track.kind === 'video' && track.clips.length > 0) ??
    sequence.tracks.find(track => track.clips.length > 0)
  if (!firstTrack) return undefined
  const clips = orderedClips(firstTrack)
  return (clips[1] ?? clips[0])?.id
}

/** Limits are expressed in source time; the left handle keeps the timeline out fixed. */
export const trimLimits = (sequence: Sequence, clip: SequenceClip, side: TrimSide) => {
  let left = 0
  let right = maxSequenceMs
  const picture = sequence.tracks.some(track => track.kind === 'video' && track.clips.some(candidate => candidate.id === clip.id))
  for (const other of picture ? sequence.tracks.flatMap(track => track.kind === 'video' ? track.clips : []) : []) {
    if (other.id === clip.id) continue
    if (clipEnd(other) <= clip.startMs) left = Math.max(left, clipEnd(other))
    if (other.startMs >= clipEnd(clip)) right = Math.min(right, other.startMs)
  }
  return side === 'in'
    ? { min: Math.max(0, clip.inMs + left - clip.startMs), max: clip.outMs - 1 }
    : { min: clip.inMs + 1, max: Math.min(clip.source.durationMs, clip.inMs + right - clip.startMs) }
}

export const trimEdit = (
  sequence: Sequence, clip: SequenceClip, side: TrimSide, proposedMs: number,
): SequenceEdit | undefined => {
  const { min, max } = trimLimits(sequence, clip, side)
  if (!Number.isFinite(proposedMs) || min > max) return undefined
  const value = Math.max(min, Math.min(max, Math.round(proposedMs)))
  return side === 'in'
    ? value === clip.inMs ? undefined : { clipId: clip.id, startMs: clip.startMs + value - clip.inMs, inMs: value }
    : value === clip.outMs ? undefined : { clipId: clip.id, outMs: value }
}

export const secondsText = (ms: number, language: 'en' | 'zh', precision = 3): string =>
  `${(ms / 1000).toFixed(precision).replace(/(\.\d*?)0+$|\.0+$/, '$1').replace(/\.$/, '')}${language === 'zh' ? ' \u79d2' : ' s'}`
