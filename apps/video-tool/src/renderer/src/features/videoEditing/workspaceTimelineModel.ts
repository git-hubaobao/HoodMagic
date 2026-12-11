import type { EditSequence, EditSequenceClip } from '@hoodmagic/video-core'

export const clipEnd = (clip: EditSequenceClip) => clip.startMs + clip.outMs - clip.inMs
export const sequenceEnd = (sequence: EditSequence) => sequence.tracks.reduce((end, track) => Math.max(end,
  ...track.clips.map(clipEnd), ...(track.cues ?? []).map(cue => cue.endMs)), 0)
export const msPerFrame = (rate: { numerator: number; denominator: number }) => 1000 * rate.denominator / rate.numerator
export const frameAt = (ms: number, frame: number) => Math.round(ms / frame)
export const containingFrame = (ms: number, frame: number) => Math.floor(ms / frame + 1e-9)
// Integer edit boundaries use floor so the export quantizer admits the intended frame.
export const frameTime = (index: number, frame: number) => Math.max(0, Math.floor(index * frame + 1e-7))
// Integer preview cursors must be at or after the exact presentation timestamp.
export const framePresentationTime = (index: number, frame: number) => Math.max(0, Math.ceil(index * frame - 1e-7))
export const editBoundaryAtCursor = (cursor: number, end: number, frame: number) => cursor >= end ? end : frameTime(containingFrame(cursor, frame), frame)
export const formatTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(Math.floor(ms) % 1000).padStart(3, '0')}`
export const snapTime = (raw: number, targets: readonly number[], tolerance: number, frame: number) => {
  let chosen: number | undefined
  let distance = tolerance
  for (const target of targets) {
    const next = Math.abs(target - raw)
    if (next <= distance) { chosen = target; distance = next }
  }
  return chosen ?? frameTime(frameAt(raw, frame), frame)
}
export const assetDragType = 'application/x-hoodmagic-editing-asset'
