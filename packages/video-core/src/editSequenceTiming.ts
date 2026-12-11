import type { EditSequence, EditSequenceClip, EditSequenceCue, EditSequenceTrack } from './editSequence'
import { hasExactKeys, isRecord } from './workflowSanitizerPrimitives'

export type EditFrameRate = Readonly<{ numerator: number; denominator: number }>
export type EditSequenceSettings = Readonly<{ width: number; height: number; frameRate: EditFrameRate }>
export type EditPictureTransform = Readonly<{
  x: number; y: number; scale: number; rotation: number; opacity: number
  crop: Readonly<{ left: number; top: number; right: number; bottom: number }>
}>
export type EditCueStyle = Readonly<{ size: number; color: string; align: 'left' | 'center' | 'right' }>
export const DEFAULT_EDIT_SETTINGS: EditSequenceSettings = { width: 1280, height: 720, frameRate: { numerator: 30, denominator: 1 } }
export const DEFAULT_EDIT_TRANSFORM: EditPictureTransform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 } }
export const DEFAULT_EDIT_CUE_STYLE: EditCueStyle = { size: .055, color: '#FFFFFF', align: 'center' }
export const EDIT_MAX_MS = 86_400_000
export const editMs = (value: unknown): value is number => Number.isSafeInteger(value) && typeof value === 'number' && value >= 0 && value <= EDIT_MAX_MS
export const editNumber = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
export const isEditSettings = (value: unknown): value is EditSequenceSettings => isRecord(value) && hasExactKeys(value, ['width', 'height', 'frameRate']) &&
  [value.width, value.height].every(d => typeof d === 'number' && Number.isInteger(d) && d >= 2 && d <= 8192 && d % 2 === 0) &&
  isRecord(value.frameRate) && hasExactKeys(value.frameRate, ['numerator', 'denominator']) &&
  editNumber(value.frameRate.numerator, 1, 100_000) && Number.isInteger(value.frameRate.numerator) &&
  editNumber(value.frameRate.denominator, 1, 100_000) && Number.isInteger(value.frameRate.denominator) &&
  editNumber(value.frameRate.numerator / value.frameRate.denominator, 1, 120)
export const isEditTransform = (value: unknown): value is EditPictureTransform => isRecord(value) && hasExactKeys(value, ['x', 'y', 'scale', 'rotation', 'opacity', 'crop']) &&
  editNumber(value.x, -2, 2) && editNumber(value.y, -2, 2) && editNumber(value.scale, .05, 4) && editNumber(value.rotation, -360, 360) &&
  editNumber(value.opacity, 0, 1) && isRecord(value.crop) && hasExactKeys(value.crop, ['left','top','right','bottom']) &&
  editNumber(value.crop.left, 0, .95) && editNumber(value.crop.right, 0, .95) && value.crop.left + value.crop.right < .96 &&
  editNumber(value.crop.top, 0, .95) && editNumber(value.crop.bottom, 0, .95) && value.crop.top + value.crop.bottom < .96
export const isEditCueStyle = (value: unknown): value is EditCueStyle => isRecord(value) && hasExactKeys(value, ['size', 'color', 'align']) &&
  editNumber(value.size, .02, .16) && typeof value.color === 'string' && /^#[\da-f]{6}$/iu.test(value.color) &&
  (value.align === 'left' || value.align === 'center' || value.align === 'right')

/** Project positions are integer milliseconds. A frame is admitted on the first
 * presentation timestamp at/after the absolute boundary, never per-clip rounding. */
export const editSequenceFrameAt = (ms: number, rate: EditFrameRate): number => Math.ceil(ms * rate.numerator / (1000 * rate.denominator))
export const editSequenceFrameTimeMs = (frame: number, rate: EditFrameRate): number => frame * 1000 * rate.denominator / rate.numerator
export const editSequenceClipEnd = (clip: EditSequenceClip): number => clip.startMs + clip.outMs - clip.inMs
export const editSequenceGainAt = (clip: EditSequenceClip, ms: number): number => (clip.gain ?? 1) *
  Math.max(0, Math.min(1, clip.fadeInMs ? (ms - clip.startMs) / clip.fadeInMs : 1,
    clip.fadeOutMs ? (editSequenceClipEnd(clip) - ms) / clip.fadeOutMs : 1))

/** Ordered tracks are the compositing order (lowest first). All intervals are half-open. */
export function evaluateEditSequence(sequence: EditSequence, ms: number) {
  type Active = { track: EditSequenceTrack; clip: EditSequenceClip; sourceMs: number }
  const pictures: Active[] = []
  const audio: (Active & { gain: number })[] = []
  const captions: { track: EditSequenceTrack; cue: EditSequenceCue }[] = []
  for (const track of sequence.tracks) {
    for (const clip of track.clips) {
      if (ms < clip.startMs || ms >= editSequenceClipEnd(clip)) continue
      const active = { track, clip, sourceMs: clip.inMs + ms - clip.startMs }
      if (track.kind === 'video' && !track.hidden) pictures.push(active)
      if (track.kind !== 'subtitle' && !track.muted && !clip.muted) audio.push({ ...active, gain: editSequenceGainAt(clip, ms) })
    }
    if (!track.hidden) for (const cue of track.cues ?? []) if (cue.startMs <= ms && ms < cue.endMs) captions.push({ track, cue })
  }
  return { pictures, audio, captions }
}
