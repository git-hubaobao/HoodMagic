import {
  DEFAULT_EDIT_SETTINGS, editSequenceClipEnd, editSequenceFrameAt, editSequenceFrameTimeMs, evaluateEditSequence,
  type EditFrameRate, type EditSequence, type EditSequenceClip, type EditSequenceTrack,
} from '@hoodmagic/video-core'

export type PreviewKind = 'video' | 'image' | 'audio'
export type PreviewMedia = { id: string; url: string; kind: PreviewKind; sourceTime: number; gain: number }

export function previewMediaKind(track: EditSequenceTrack, url: string): PreviewKind {
  if (url.startsWith('hoodmagic-image://') || /\.(?:png|jpe?g|webp|gif|avif|bmp)(?:$|[?#])/iu.test(url)) return 'image'
  return track.kind === 'video' ? 'video' : 'audio'
}

export function previewDuration(sequence: EditSequence) {
  return sequence.tracks.reduce((end, track) => Math.max(end,
    track.clips.reduce((last, clip) => Math.max(last, editSequenceClipEnd(clip)), 0),
    (track.cues ?? []).reduce((last, cue) => Math.max(last, cue.endMs), 0)), 0)
}

const containingFrame = (ms: number, rate: EditFrameRate) => Math.floor(ms * rate.numerator / (1000 * rate.denominator) + 1e-9)

export function previewFramePosition(position: number, duration: number, rate: EditFrameRate) {
  return Math.max(0, Math.min(containingFrame(position, rate), editSequenceFrameAt(duration, rate) - 1))
}

/** Present the frame containing the cursor; audio boundaries are independent of the frame raster. */
export function sampleSequencePreview(sequence: EditSequence, sources: ReadonlyMap<string, string> | undefined,
  position: number, duration: number, advancing: boolean) {
  const rate = (sequence.settings ?? DEFAULT_EDIT_SETTINGS).frameRate
  const frame = previewFramePosition(position, duration, rate)
  const time = editSequenceFrameTimeMs(frame, rate)
  const { pictures, captions } = evaluateEditSequence(sequence, time)
  const { audio } = position < duration ? evaluateEditSequence(sequence, position) : { audio: [] }
  const media = new Map<string, PreviewMedia>()
  const missing = new Set<string>()
  const add = (track: EditSequenceTrack, clip: EditSequenceClip, sourceMs: number, gain: number, picture: boolean) => {
    const url = sources?.get(clip.id)
    if (!url) { missing.add(clip.id); return }
    const kind = previewMediaKind(track, url)
    if (kind === 'image' && !picture) return
    media.set(clip.id, { id: clip.id, url, kind, sourceTime: Math.max(0, sourceMs / 1000), gain })
  }
  for (const { track, clip, sourceMs } of pictures) {
    // Playback starts the native decoder from the continuous clock but quantized
    // frame evaluation still controls visibility/cuts (and paused frame seeking).
    const source = advancing ? Math.min(clip.outMs - .01, clip.inMs + Math.max(0, position - clip.startMs)) : sourceMs
    add(track, clip, source, 0, true)
  }
  for (const { track, clip, sourceMs, gain } of audio) {
    if (advancing) add(track, clip, sourceMs, gain, media.has(clip.id))
    else if (!sources?.has(clip.id)) missing.add(clip.id)
  }
  return { frame, pictures, captions, media, missing, audioOnly: pictures.length === 0 && audio.length > 0 }
}

export function previewStep(position: number, direction: -1 | 1, duration: number, rate: EditFrameRate) {
  const frame = position >= duration ? editSequenceFrameAt(duration, rate) : previewFramePosition(position, duration, rate)
  // Core positions use whole milliseconds; use the first representable value at/after this PTS.
  return Math.min(duration, Math.ceil(editSequenceFrameTimeMs(Math.max(0, frame + direction), rate) - 1e-9))
}
