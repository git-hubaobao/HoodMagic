import {
  DEFAULT_EDIT_TRANSFORM, editSequenceClipEnd, editSequenceFrameAt, editSequenceFrameTimeMs,
  type EditSequenceClip, type EditSequenceTrack,
} from '@hoodmagic/video-core'
import type { LocalVideoMediaService } from './LocalVideoMediaService'
import type { SequenceRenderSpec } from './SequenceRenderService'

export type IndexedRenderInput = Awaited<ReturnType<LocalVideoMediaService['openOriginal']>> & { index: number }
export type RenderSource = { clip: EditSequenceClip; input: IndexedRenderInput }
export type RenderTrack = { track: EditSequenceTrack; sources: RenderSource[] }
export const renderSampleRate = 48_000
const sample = (ms: number) => ms * (renderSampleRate / 1000)
const audioFormat = `aformat=sample_fmts=fltp:sample_rates=${renderSampleRate}:channel_layouts=stereo`

export function compileLayeredSequence(tracks: RenderTrack[], durationMs: number, spec: SequenceRenderSpec) {
  const { width, height, frameRate: { numerator, denominator } } = spec
  const rate = `${numerator}/${denominator}`
  const pictureTimebase = `settb=expr=${denominator}/${numerator},setpts=N`
  const frame = (ms: number) => editSequenceFrameAt(ms, spec.frameRate)
  const frames = frame(durationMs)
  const graph: string[] = []
  const black = (count: number, alpha: boolean) =>
    `color=c=black${alpha ? '@0.0' : ''}:s=${width}x${height}:r=${rate},format=${alpha ? 'yuva420p' : 'yuv420p'},trim=end_frame=${count}`
  let nextLabel = 0
  const label = () => `[compose${nextLabel++}]`
  const pipe = (chain: string) => {
    const out = label()
    graph.push(`${chain}${out}`)
    return out
  }
  const pictureTracks = tracks.filter(({ track, sources }) => track.kind === 'video' && !track.hidden &&
    sources.some(({ clip }) => frame(editSequenceClipEnd(clip)) > frame(clip.startMs)))
  const fast = pictureTracks.length === 1 && pictureTracks[0]!.sources.every(({ clip }) => !clip.transform)
  const fit = (w: number, h: number, scale: number) =>
    `scale=w='max(2,trunc(min(${w},${h}*dar)*${scale}/2)*2)':h='max(2,trunc(min(${h},${w}/dar)*${scale}/2)*2)',setsar=1`

  const picture = ({ clip, input }: RenderSource, count: number) => {
    const transform = clip.transform ?? DEFAULT_EDIT_TRANSFORM
    const sourceMs = clip.inMs + editSequenceFrameTimeMs(frame(clip.startMs), spec.frameRate) - clip.startMs
    const points = input.facts.kind === 'image'
      ? `fps=fps=${rate}:start_time=0:eof_action=pass`
      // Shift before FPS conversion. Keep the frame already on screen at source-in, even when
      // the video has a lower frame rate than the sequence or the entire edit is one frame long.
      : `settb=AVTB,setpts=PTS-STARTPTS-${sourceMs}/1000/TB,fps=fps=${rate}:start_time=0:round=up:eof_action=pass`
    const { left, top, right, bottom } = transform.crop
    const crop = (left || top || right || bottom)
      ? `crop=w='max(1,floor(iw*(1-${left}-${right})))':h='max(1,floor(ih*(1-${top}-${bottom})))':x='floor(iw*${left})':y='floor(ih*${top})':exact=1,`
      : ''
    const angle = `${transform.rotation}*PI/180`
    const rotate = transform.rotation % 360 === 0 ? '' :
      `,rotate=a=${angle}:ow='ceil(rotw(${angle})/2)*2':oh='ceil(roth(${angle})/2)*2':c=black@0`
    const opacity = transform.opacity === 1 ? '' : `,format=rgba,colorchannelmixer=aa=${transform.opacity},format=yuva420p`
    const trimmed = `[${input.index}:${input.videoIndex}]${points},tpad=stop_mode=clone:stop=${count},trim=end_frame=${count}`
    if (fast) return pipe(`${trimmed},${fit(width, height, 1)},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p,${pictureTimebase}`)
    const alpha = pipe(`${trimmed},format=yuva420p,${crop}${fit(width, height, transform.scale)}${rotate}${opacity},${pictureTimebase}`)
    return pipe(`${pipe(black(count, true))}${alpha}overlay=x='(${width}-w)/2+${width}*${transform.x}':` +
      `y='(${height}-h)/2+${height}*${transform.y}':eof_action=pass:repeatlast=0:format=yuv420,format=yuva420p,${pictureTimebase}`)
  }

  const pictures = pictureTracks.map(({ sources }) => {
    const parts: string[] = []
    let end = 0
    for (const source of [...sources].sort((a, b) => a.clip.startMs - b.clip.startMs)) {
      const start = frame(source.clip.startMs), stop = frame(editSequenceClipEnd(source.clip))
      if (stop <= start) continue
      if (start > end) parts.push(pipe(black(start - end, !fast)))
      parts.push(picture(source, stop - start))
      end = stop
    }
    if (frames > end) parts.push(pipe(black(frames - end, !fast)))
    return pipe(`${parts.join('')}concat=n=${parts.length}:v=1:a=0,${pictureTimebase}`)
  })
  const composite = fast ? pictures[0]! : pictures.reduce((base, overlay) => pipe(
    `${base}${overlay}overlay=eof_action=pass:repeatlast=0:format=yuv420,${pictureTimebase}`), pipe(black(frames, false)))
  graph.push(`${composite}format=yuv420p[outv]`)

  // Greedily pack non-overlapping sources onto lanes. This avoids producing a full-project
  // silence branch for every cut; branch count depends on concurrent sound, not cut count.
  const voices = tracks.flatMap(({ track, sources }) => track.muted ? [] : sources.filter(({ clip, input }) =>
    !clip.muted && input.audioIndex !== undefined)).sort((a, b) => a.clip.startMs - b.clip.startMs)
  const lanes: { end: number; parts: string[] }[] = []
  const silence = (length: number) => pipe(`anullsrc=r=${renderSampleRate}:cl=stereo,${audioFormat},atrim=end_sample=${length},asetpts=N/SR/TB`)
  for (const { clip, input } of voices) {
    const start = sample(clip.startMs), end = sample(editSequenceClipEnd(clip)), length = end - start
    let lane = lanes.find(candidate => candidate.end <= start)
    if (!lane) { lane = { end: 0, parts: [] }; lanes.push(lane) }
    if (start > lane.end) lane.parts.push(silence(start - lane.end))
    const { gain = 1, fadeInMs, fadeOutMs } = clip
    // Shared preview envelope is min(in,out), not the product of two simultaneous fades.
    const fadeIn = fadeInMs ? `n/${sample(fadeInMs)}` : '1'
    const fadeOut = fadeOutMs ? `(${length}-n)/${sample(fadeOutMs)}` : '1'
    const envelope = `min(1,min(${fadeIn},${fadeOut}))*${gain}`
    const volume = fadeInMs || fadeOutMs ? `,aeval=exprs='val(0)*${envelope}|val(1)*${envelope}':c=stereo`
      : gain !== 1 ? `,volume=${gain}` : ''
    lane.parts.push(pipe(`[${input.index}:${input.audioIndex}]aresample=${renderSampleRate}:async=1:first_pts=0,${audioFormat},` +
      `apad=whole_len=${sample(clip.outMs)},atrim=start_sample=${sample(clip.inMs)}:end_sample=${sample(clip.outMs)},asetpts=N/SR/TB${volume}`))
    lane.end = end
  }
  const length = sample(durationMs)
  const audio = lanes.map(lane => {
    if (lane.end < length) lane.parts.push(silence(length - lane.end))
    return pipe(`${lane.parts.join('')}concat=n=${lane.parts.length}:v=0:a=1,asetpts=N/SR/TB`)
  })
  if (audio.length === 1) graph.push(`${audio[0]}anull[outa]`)
  else if (audio.length) {
    // Bundled Windows FFmpeg predates normalize=0. All lanes have the same sample count;
    // undo amix's constant 1/N normalization to keep the same linear sum as preview.
    graph.push(`${audio.join('')}amix=inputs=${audio.length}:duration=first:dropout_transition=0,volume=${audio.length},atrim=end_sample=${length}[outa]`)
  }
  return { graph: graph.join(';\n'), frames, hasAudio: audio.length > 0 }
}
