import { writeFile } from 'node:fs/promises'
import { dirname, toNamespacedPath } from 'node:path'
import { editSequenceSourceKey, editSequenceDurationMs, sanitizeEditSequence, type EditSequence } from '@hoodmagic/video-core'
import { isLocalMediaDimension, localVideoMp4, type LocalVideoArtifact, type LocalVideoMediaService } from './LocalVideoMediaService'
import { checkLocalVideoAbort, LocalVideoError, localVideoInput, runLocalVideoFfmpeg } from './localVideoFfmpeg'
import { compileLayeredSequence, type IndexedRenderInput, type RenderSource, type RenderTrack } from './sequenceRenderGraph'
import { sequenceAss, sequenceSrt, verifyBurnSubtitleFont } from './sequenceRenderSubtitles'

export type SequenceRenderSpec = Readonly<{
  width: number
  height: number
  frameRate: Readonly<{ numerator: number; denominator: number }>
  subtitleMode?: 'burn' | 'soft' | 'none'
}>
export type SequenceRenderResult = Readonly<{
  sequenceId: string
  sequenceRevision: number
  spec: SequenceRenderSpec
  durationMs: number
  frameCount: number
  hasAudio: boolean
  video: LocalVideoArtifact
}>

type Segment = { startMs: number; endMs: number; source?: RenderSource }
const sampleRate = 48_000

const positiveInt = (value: number): boolean => Number.isInteger(value) && value > 0 && value <= 100_000
const validateSpec = ({ width, height, frameRate: { numerator, denominator } }: SequenceRenderSpec): void => {
  if (![width, height].every(value => isLocalMediaDimension(value) && value % 2 === 0) ||
    ![numerator, denominator].every(positiveInt) || numerator / denominator < 1 || numerator / denominator > 120)
    throw new LocalVideoError('invalid_parameters')
}

function legacyRenderGraph(segments: Segment[], independentAudio: RenderSource[], durationMs: number, spec: SequenceRenderSpec, hasSourceAudio: boolean): { graph: string; frames: number } {
  const { width, height, frameRate: { numerator, denominator } } = spec
  const rate = `${numerator}/${denominator}`
  // Quantize absolute boundaries once, so rounding errors never accumulate over many cuts.
  const frame = (ms: number) => Math.ceil(ms * numerator / (1000 * denominator))
  const sample = (ms: number) => ms * (sampleRate / 1000)
  const audioFormat = `aformat=sample_rates=${sampleRate}:channel_layouts=stereo`
  const fit = `scale=w='max(2,trunc(min(${width},${height}*dar)/2)*2)':h='max(2,trunc(min(${height},${width}/dar)/2)*2)',setsar=1,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`
  const graph: string[] = [], video: string[] = [], audio: string[] = []
  const clipAudio = ({ input, clip }: RenderSource) =>
    `[${input.index}:${input.audioIndex}]aresample=${sampleRate}:async=1:first_pts=0,${audioFormat},` +
    `apad=whole_len=${sample(clip.outMs)},atrim=start_sample=${sample(clip.inMs)}:end_sample=${sample(clip.outMs)},asetpts=N/SR/TB`
  let frames = 0
  for (const [i, segment] of segments.entries()) {
    const count = frame(segment.endMs) - frame(segment.startMs)
    const source = segment.source
    if (count) {
      const start = source ? source.clip.inMs / 1000 : 0
      const end = source ? source.clip.outMs / 1000 : 0
      const picture = source?.input.facts.kind === 'image'
        ? `[${source.input.index}:${source.input.videoIndex}]${fit},tpad=stop_mode=clone:stop=${count}`
        : source ? `[${source.input.index}:${source.input.videoIndex}]trim=start=${start}:end=${end},` +
          `setpts=PTS-${start}/TB,fps=fps=${rate}:start_time=0:eof_action=pass,${fit},tpad=stop_mode=clone:stop=${count}`
        : `color=black:s=${width}x${height}:r=${rate},format=yuv420p`
      graph.push(`${picture},trim=end_frame=${count},setpts=PTS-STARTPTS[v${i}]`)
      video.push(`[v${i}]`)
      frames += count
    }
    if (hasSourceAudio) {
      const length = sample(segment.endMs - segment.startMs)
      const sound = source && !source.clip.muted && source.input.audioIndex !== undefined
        ? clipAudio(source)
        : `anullsrc=r=${sampleRate}:cl=stereo,${audioFormat},atrim=end_sample=${length}`
      graph.push(`${sound},asetpts=N/SR/TB[a${i}]`)
      audio.push(`[a${i}]`)
    }
  }
  graph.push(`${video.join('')}concat=n=${video.length}:v=1:a=0,settb=expr=${denominator}/${numerator},setpts=N[outv]`)
  const mix: string[] = []
  if (hasSourceAudio) {
    const label = independentAudio.length ? '[sourcea]' : '[outa]'
    graph.push(`${audio.join('')}concat=n=${audio.length}:v=0:a=1,asetpts=N/SR/TB${label}`)
    mix.push(label)
  }
  for (const [index, source] of independentAudio.entries()) {
    const label = `[overlay${index}]`
    graph.push(`${clipAudio(source)},adelay=${source.clip.startMs}|${source.clip.startMs},apad=whole_len=${sample(durationMs)}${label}`)
    mix.push(label)
  }
  if (independentAudio.length) {
    graph.push(`${mix.join('')}amix=inputs=${mix.length}:duration=longest,atrim=end_sample=${sample(durationMs)}[outa]`)
  }
  return { graph: graph.join(';\n'), frames }
}

/** Local render only. Caller validates operation, permission and current revision before dispatch and on adoption. */
export class SequenceRenderService {
  constructor(private readonly media: LocalVideoMediaService) {}

  async render(sequence: EditSequence, spec: SequenceRenderSpec, signal?: AbortSignal,
    onProgress?: (progress: number) => void): Promise<SequenceRenderResult> {
    checkLocalVideoAbort(signal)
    const frozen = sanitizeEditSequence(structuredClone(sequence))
    if (!frozen) throw new LocalVideoError('invalid_parameters')
    const outputSpec = { width: spec.width, height: spec.height, frameRate: { ...spec.frameRate },
      ...(spec.subtitleMode !== undefined ? { subtitleMode: spec.subtitleMode } : {}) }
    validateSpec(outputSpec)
    const mode = outputSpec.subtitleMode ?? 'soft'
    if (mode !== 'soft' && mode !== 'burn' && mode !== 'none') throw new LocalVideoError('invalid_parameters')
    const subtitleTracks = frozen.tracks.filter(track => track.kind === 'subtitle')
    if (subtitleTracks.some(track => track.clips.length)) throw new LocalVideoError('unsupported_sequence')
    const timedText = subtitleTracks.filter(track => !track.hidden && track.cues?.length)
    const burn = mode === 'burn' && timedText.length > 0
    const durationMs = editSequenceDurationMs(frozen)
    if (!durationMs) throw new LocalVideoError('invalid_parameters')
    // Bound concurrently opened decoders and avoid the Windows CreateProcess command-line limit.
    const tracks: RenderTrack[] = frozen.tracks.filter(track => track.kind !== 'subtitle').map(track => ({ track, sources: [] }))
    if (new Set(tracks.flatMap(({ track }) => track.clips.map(clip => editSequenceSourceKey(clip.source)))).size > 32)
      throw new LocalVideoError('unsupported_sequence')
    let lastProgress = -1
    const progress = (value: number) => {
      if (!onProgress || value <= lastProgress || signal?.aborted) return
      lastProgress = value
      try { onProgress(value) } catch { /* observers must not interrupt rendering */ }
    }
    progress(0)
    if (burn) await verifyBurnSubtitleFont()
    const inputs = new Map<string, IndexedRenderInput>()
    for (const entry of tracks) for (const clip of entry.track.clips) {
      const key = editSequenceSourceKey(clip.source)
      let input = inputs.get(key)
      try {
        if (!input) {
          input = { ...await this.media.openOriginal(clip.source, signal), index: inputs.size }
          inputs.set(key, input)
        }
        // FFmpeg's info header rounds container timing to centiseconds. Core's verified source duration
        // is authoritative, but reject originals whose container is clearly shorter than the edit.
        if (input.facts.durationMs !== null && clip.outMs > input.facts.durationMs + 5)
          throw new LocalVideoError('invalid_parameters')
        if ((entry.track.kind === 'audio' && input.audioIndex === undefined) ||
          (entry.track.kind === 'video' && input.facts.kind === 'audio')) throw new LocalVideoError('unsupported_media')
      } catch (error) {
        if (error instanceof LocalVideoError) Object.assign(error, { clipId: clip.id })
        throw error
      }
      entry.sources.push({ clip, input })
    }
    const inputArgs = [...inputs.values()].flatMap(input => ['-threads', '1', ...localVideoInput(input.path)])
    if (inputArgs.reduce((size, arg) => size + JSON.stringify(arg).length + 1, 0) > 27_000)
      throw new LocalVideoError('unsupported_sequence')
    const { graph, frames, hasAudio } = frozen.version === 2
      ? compileLayeredSequence(tracks, durationMs, outputSpec)
      : legacyTimeline(tracks, durationMs, outputSpec)
    const { numerator, denominator } = outputSpec.frameRate
    const result = await this.media.stageOutput(signal, async (allocate, scratch) => {
      const filePath = allocate('sequence.mp4')
      const script = scratch('filters.txt')
      let finalGraph = graph
      if (burn) {
        await writeFile(scratch('captions.ass'), sequenceAss(timedText, outputSpec), { flag: 'wx' })
        finalGraph += `;\n[outv]settb=expr=1/100,setpts=N,ass=filename=captions.ass,settb=expr=${denominator}/${numerator},setpts=N[burnv]`
      }
      await writeFile(script, finalGraph, { flag: 'wx' })
      const subtitleArgs: string[] = [], subtitleMaps: string[] = []
      if (mode === 'soft') for (const [index, track] of timedText.entries()) {
        const subtitles = scratch(`subtitles-${index}.srt`)
        await writeFile(subtitles, sequenceSrt(track.cues!), { flag: 'wx' })
        subtitleArgs.push('-f', 'srt', '-protocol_whitelist', 'file', '-format_whitelist', 'srt', '-i', toNamespacedPath(subtitles))
        subtitleMaps.push('-map', `${inputs.size + index}:s:0`)
      }
      if (subtitleMaps.length) subtitleMaps.push('-c:s', 'mov_text')
      let actualFrames: number | undefined
      await runLocalVideoFfmpeg([
        '-v', 'error', '-xerror', '-progress', 'pipe:2', ...inputArgs, ...subtitleArgs,
        '-filter_complex_threads', '2', '-filter_complex_script', toNamespacedPath(script),
        '-map', burn ? '[burnv]' : '[outv]', ...(hasAudio ? ['-map', '[outa]', '-c:a', 'aac', '-b:a', '192k'] : []),
        ...subtitleMaps, '-r', `${numerator}/${denominator}`, '-vsync', '0', ...localVideoMp4, toNamespacedPath(filePath),
      ], { signal, cwd: burn ? dirname(script) : undefined, stderrLine: line => {
        const match = /^frame=\s*(\d+)$/u.exec(line)
        if (match) {
          actualFrames = Number(match[1])
          progress(Math.min(.99, actualFrames / frames))
        }
      } })
      if (actualFrames !== frames) throw new LocalVideoError('ffmpeg_failed')
      return {
        sequenceId: frozen.id, sequenceRevision: frozen.revision, spec: outputSpec, durationMs,
        frameCount: frames, hasAudio, video: { filePath, mimeType: 'video/mp4' as const },
      }
    })
    progress(1)
    return result
  }
}

function legacyTimeline(tracks: RenderTrack[], durationMs: number, outputSpec: SequenceRenderSpec) {
  const clips = tracks.flatMap(({ track, sources }) => sources.map(source => ({ kind: track.kind, source })))
    .sort((a, b) => a.source.clip.startMs - b.source.clip.startMs)
  const segments: Segment[] = [], independentAudio: RenderSource[] = []
  let pictureEnd = 0, hasSourceAudio = false
  for (const { kind, source } of clips) {
    const { clip, input } = source
    if (kind === 'audio') {
      if (!clip.muted) independentAudio.push(source)
      continue
    }
    if (clip.startMs > pictureEnd) segments.push({ startMs: pictureEnd, endMs: clip.startMs })
    pictureEnd = clip.startMs + clip.outMs - clip.inMs
    segments.push({ startMs: clip.startMs, endMs: pictureEnd, source })
    hasSourceAudio ||= !clip.muted && input.audioIndex !== undefined
  }
  if (pictureEnd < durationMs) segments.push({ startMs: pictureEnd, endMs: durationMs })
  return { ...legacyRenderGraph(segments, independentAudio, durationMs, outputSpec, hasSourceAudio),
    hasAudio: hasSourceAudio || independentAudio.length > 0 }
}
