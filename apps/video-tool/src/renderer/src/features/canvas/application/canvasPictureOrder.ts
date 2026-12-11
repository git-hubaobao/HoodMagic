import { clipEnd, orderedClips, type Sequence } from './sequenceEditorModel'

/** A node cannot infer how to move separately routed audio, captions or other picture tracks. */
export function canvasPrimaryPictureOrder(sequence: Sequence) {
  const picture = sequence.tracks.find(track => track.kind === 'video')
  const clips = picture ? orderedClips(picture) : []
  const simple = Boolean(picture && !picture.locked && !picture.hidden) && sequence.tracks.every(track => track === picture || (track.kind !== 'video' && !track.clips.length && !track.cues?.length)) &&
    clips.every((clip, index) => !clip.source.output && !clip.linkId && !clip.transform && clip.outMs > clip.inMs &&
      clip.startMs === (index ? clipEnd(clips[index - 1]!) : 0))
  return { clips, simple }
}

export function canvasPictureMove(sequence: Sequence, clipId: string, direction: -1 | 1): readonly string[] | undefined {
  const { clips, simple } = canvasPrimaryPictureOrder(sequence)
  const index = clips.findIndex(clip => clip.id === clipId)
  if (!simple || index === -1 || !clips[index + direction]) return undefined
  const ids = clips.map(clip => clip.id)
  const [moving] = ids.splice(index, 1)
  ids.splice(index + direction, 0, moving!)
  return ids
}