import type { EditSequence, EditSequenceClip } from '@hoodmagic/video-core'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../../../shared/workbench/managedContentLocator'
import { clipEnd } from '../application/sequenceEditorModel'

/** Main authorizes originals. Each track also limits the locator types it can consume. */
export function controlledSequencePlaybackSources(sequence: EditSequence,
  approved: readonly { clipId: string; url: string }[]): ReadonlyMap<string, string> {
  const bindings = new Map(sequence.tracks.flatMap(track => track.kind === 'subtitle' ? [] :
    track.clips.map(clip => [clip.id, { source: clip.source, audio: track.kind === 'audio' }] as const)))
  const sources = new Map<string, string>()
  for (const { clipId, url } of approved) {
    const binding = bindings.get(clipId)
    if (!binding) continue
    const { source, audio } = binding
    if (source.output) {
      const managed = parseManagedContentLocator(url)
      if (managed?.id !== source.assetId || managed.id.split('.')[0] !== source.contentHash) continue
      const preview = managedContentPreviewUrl(managed.id)
      const validPort = audio ? source.output.port === 'separatedAudio' && /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/u.test(managed.id)
        : source.output.port === 'silentVideo' && /\.(mp4|mov|webm)$/u.test(managed.id)
      if (validPort) sources.set(clipId, preview)
      continue
    }
    if (/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(source.assetId) &&
      (url === `hoodmagic-media://artifact/${source.assetId}` || (!audio && url === `hoodmagic-image://artifact/${source.assetId}`))) {
      sources.set(clipId, url)
      continue
    }
    const managed = parseManagedContentLocator(url)
    if (!managed || managed.id.split('.')[0] !== source.contentHash) continue
    const preview = managedContentPreviewUrl(managed.id)
    if (audio ? preview.startsWith('hoodmagic-media://')
      : preview.startsWith('hoodmagic-image://') || /\.(mp4|mov|webm)$/u.test(managed.id)) sources.set(clipId, preview)
  }
  return sources
}

export function sequencePictureClips(sequence: EditSequence): readonly EditSequenceClip[] {
  return sequence.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips).sort((a, b) => a.startMs - b.startMs)
}

export function sequencePlaybackSegment(clips: readonly EditSequenceClip[], position: number, duration: number) {
  for (const clip of clips) {
    if (position < clip.startMs) return { end: clip.startMs }
    const end = clipEnd(clip)
    if (position < end) return { clip, end }
  }
  return { end: duration }
}

export function sequenceAudioClips(sequence: EditSequence): readonly EditSequenceClip[] {
  return sequence.tracks.filter(track => track.kind === 'audio').flatMap(track => track.clips)
}

export function sequenceAudioAt(clips: readonly EditSequenceClip[], position: number,
  sources: ReadonlyMap<string, string> | undefined) {
  const active = clips.filter(clip => !clip.muted && clip.startMs <= position && position < clipEnd(clip))
  const resolved = active.filter(clip => sources?.has(clip.id))
  return { clips: resolved, unavailable: resolved.length < active.length }
}
