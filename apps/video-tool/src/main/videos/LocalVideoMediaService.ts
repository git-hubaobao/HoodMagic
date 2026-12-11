import { writeFile } from 'node:fs/promises'
import { toNamespacedPath } from 'node:path'
import { extractNativeVideoFrame } from './NativeVideoFrameExtraction'
import {
  LocalVideoError, checkLocalVideoAbort, localVideoInput, runLocalVideoFfmpeg,
  verifiedLocalVideoFile, withLocalVideoOutput,
  type LocalVideoWriter,
} from './localVideoFfmpeg'

export { LocalVideoError } from './localVideoFfmpeg'

export type LocalVideoSource = Readonly<{ nodeId: string; assetId: string; contentHash: string }>
export type LocalVideoMediaOptions = Readonly<{
  outputDirectory: string
  /** Main must authorize the identity and verify its content hash against the managed original. */
  resolveOriginal: (source: LocalVideoSource, signal?: AbortSignal) => Promise<string | undefined>
}>
export type LocalVideoFacts = Readonly<{
  kind: 'video' | 'image' | 'audio'
  durationMs: number | null
  width: number
  height: number
  hasAudio: boolean
}>
export type LocalVideoArtifact = Readonly<{
  filePath: string
  mimeType: 'video/mp4' | 'audio/wav' | 'image/png'
}>
export type FrameRequest = Readonly<{ mode: 'first' | 'last' }> | Readonly<{ mode: 'at'; atMs: number }>
export type FrameArtifact = Readonly<{
  image: LocalVideoArtifact
  source: LocalVideoSource
  request: FrameRequest
  timestampMs: number
}>
export type SeparateAvResult = Readonly<{
  video: LocalVideoArtifact
  audio: Readonly<{ status: 'extracted'; artifact: LocalVideoArtifact }> | Readonly<{ status: 'no_track' }>
}>
export type CropResizeSpec = Readonly<{
  /** Pixel coordinates after display rotation, before resizing. */
  crop?: Readonly<{ x: number; y: number; width: number; height: number }>
  width: number
  height: number
}>

type OpenLocalVideo = Readonly<{
  path: string; facts: LocalVideoFacts; videoIndex: number; audioIndex: number | undefined;
  audioIndices: readonly number[]; videoStreams: number
}>
const videoEncoding = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '19', '-pix_fmt', 'yuv420p']
const mp4Metadata = ['-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart']
export const localVideoMp4 = [...videoEncoding, ...mp4Metadata]
export const isLocalMediaDimension = (value: number): boolean => Number.isInteger(value) && value >= 1 && value <= 8192

const sourceIdentity = (source: LocalVideoSource): LocalVideoSource => {
  const { nodeId, assetId, contentHash } = source
  if ([nodeId, assetId, contentHash].some(value => typeof value !== 'string' || !value.trim()))
    throw new LocalVideoError('invalid_parameters')
  return Object.freeze({ nodeId, assetId, contentHash })
}

async function probeOriginal(path: string, signal?: AbortSignal): Promise<OpenLocalVideo> {
  const header = (await runLocalVideoFfmpeg([
    '-v', 'info', ...localVideoInput(path), '-map', '0:v?', '-c', 'copy', '-t', '0', '-f', 'null', '-',
  ], { signal, timeoutMs: 30_000 })).split('Output #')[0] ?? ''
  const demuxer = /Input #0, (.*?), from /u.exec(header)?.[1]
  const streams = [...header.matchAll(/^\s*Stream #0:(\d+)(?:\[[^\]]+\])?(?:\([^)]*\))?: (Video|Audio): ([^\r\n]+)/gmu)]
  const video = streams.find(stream => stream[2] === 'Video' && !stream[3]?.includes('(attached pic)'))
  const audioIndices = streams.filter(stream => stream[2] === 'Audio').map(stream => Number(stream[1])).sort((a, b) => a - b)
  const audioIndex = audioIndices[0]
  const size = /(?:^|,\s+)(\d+)x(\d+)(?=\s|,|$)/u.exec(video?.[3] ?? '')
  if (video ? !size : audioIndex === undefined) throw new LocalVideoError('unsupported_media')
  const kind = !video ? 'audio' : demuxer?.endsWith('_pipe') ? 'image' : 'video'
  const trackDetails = video ? header.slice(video.index + video[0].length).split(/\s*Stream #0:/u)[0] ?? '' : ''
  const rotation = Number(/displaymatrix: rotation of\s+([\d.+-]+)/u.exec(trackDetails)?.[1] ??
    /\brotate\s*:\s*([\d.+-]+)/u.exec(trackDetails)?.[1] ?? 0)
  const transpose = Math.abs(rotation % 180) === 90
  const duration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/u.exec(header)
  const durationMs = duration && kind !== 'image' ?
    Math.round((Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])) * 1000) : null
  return {
    path,
    facts: { kind, width: Number(size?.[transpose ? 2 : 1] ?? 0), height: Number(size?.[transpose ? 1 : 2] ?? 0), durationMs, hasAudio: audioIndex !== undefined },
    videoIndex: video ? Number(video[1]) : -1, audioIndex, audioIndices,
    videoStreams: streams.filter(stream => stream[2] === 'Video').length,
  }
}

/** Probe a verified Main-owned file without adopting it into an asset cache. */
export async function probeLocalVideoFile(filePath: string, signal?: AbortSignal): Promise<LocalVideoFacts> {
  return (await probeOriginal(await verifiedLocalVideoFile(filePath), signal)).facts
}

async function scanLastFrame(input: OpenLocalVideo, signal?: AbortSignal): Promise<number> {
  let timeBase: number | undefined
  let last: number | undefined
  await runLocalVideoFfmpeg([
    '-v', 'info', '-xerror', ...localVideoInput(input.path), '-map', `0:${input.videoIndex}`,
    '-an', '-sn', '-dn', '-vf', 'showinfo', '-vsync', '0', '-f', 'null', '-',
  ], { signal, stderrLine: line => {
    if (!line.includes('Parsed_showinfo')) return
    const config = /config in time_base:\s*(\d+)\/(\d+)/u.exec(line)
    if (config) timeBase = Number(config[1]) / Number(config[2])
    const frame = /\bn:\s*\d+\s+pts:\s*(-?\d+)\s+pts_time:([\d.e+-]+)/u.exec(line)
    if (frame) last = timeBase === undefined ? Number(frame[2]) : Number(frame[1]) * timeBase
  } })
  if (last === undefined || !Number.isFinite(last)) throw new LocalVideoError('unsupported_media')
  return last
}

export class LocalVideoMediaService {
  constructor(private readonly options: LocalVideoMediaOptions) {}

  /** Internal Main helper for sequence rendering. Never expose the returned path over IPC or MCP. */
  async openOriginal(source: LocalVideoSource, signal?: AbortSignal): Promise<OpenLocalVideo> {
    checkLocalVideoAbort(signal)
    const original = await this.options.resolveOriginal(sourceIdentity(source), signal)
    checkLocalVideoAbort(signal)
    if (original === undefined) throw new LocalVideoError('source_missing')
    return probeOriginal(await verifiedLocalVideoFile(original), signal)
  }

  /** Internal Main helper. The caller adopts only successful artifacts into its managed store. */
  stageOutput<T>(signal: AbortSignal | undefined, write: LocalVideoWriter<T>): Promise<T> {
    return withLocalVideoOutput(this.options.outputDirectory, signal, write)
  }

  async probe(source: LocalVideoSource, signal?: AbortSignal): Promise<LocalVideoFacts> {
    return (await this.openOriginal(source, signal)).facts
  }

  async extractFrame(source: LocalVideoSource, request: FrameRequest, signal?: AbortSignal): Promise<FrameArtifact> {
    const identity = sourceIdentity(source)
    const frozen = { ...request }
    if (frozen.mode === 'at' ? !Number.isSafeInteger(frozen.atMs) || frozen.atMs < 0 :
      frozen.mode !== 'first' && frozen.mode !== 'last') throw new LocalVideoError('invalid_parameters')
    const input = await this.openOriginal(identity, signal)
    // The existing native extractor auto-selects video. Reject ambiguity rather than reading a different stream.
    if (input.facts.kind !== 'video' || input.videoStreams !== 1) throw new LocalVideoError('unsupported_media')
    const last = frozen.mode === 'last' ? await scanLastFrame(input, signal) : undefined
    const at = frozen.mode === 'at' ? frozen.atMs / 1000 : last === undefined ? 0 : (Math.floor(last * 1e6) - 1) / 1e6
    checkLocalVideoAbort(signal)
    // The shared extractor has its own process timeout but no AbortSignal. Do not publish on cancellation.
    const frame = await extractNativeVideoFrame(input.path, at).catch(() => {
      checkLocalVideoAbort(signal)
      throw new LocalVideoError('ffmpeg_failed')
    })
    return this.stageOutput(signal, async allocate => {
      const filePath = allocate('frame.png')
      await writeFile(filePath, frame.bytes, { flag: 'wx', ...(signal ? { signal } : {}) }).catch(error => {
        checkLocalVideoAbort(signal)
        throw error
      })
      return { image: { filePath, mimeType: 'image/png' }, source: identity, request: frozen, timestampMs: (last ?? frame.timestamp) * 1000 }
    })
  }

  /** audioStreamIndex is a zero-based ordinal among audio streams, not an absolute stream number. */
  async separateAv(source: LocalVideoSource, signal?: AbortSignal, audioStreamIndex = 0): Promise<SeparateAvResult> {
    if (!Number.isSafeInteger(audioStreamIndex) || audioStreamIndex < 0) throw new LocalVideoError('invalid_parameters')
    const input = await this.openOriginal(source, signal)
    if (input.facts.kind !== 'video') throw new LocalVideoError('unsupported_media')
    const audioIndex = input.audioIndices[audioStreamIndex]
    return this.stageOutput(signal, async allocate => {
      const video = { filePath: allocate('video.mp4'), mimeType: 'video/mp4' } as const
      const audio = audioIndex === undefined ? undefined : { filePath: allocate('audio.wav'), mimeType: 'audio/wav' } as const
      await runLocalVideoFfmpeg([
        '-v', 'error', '-xerror', ...localVideoInput(input.path), '-map', `0:${input.videoIndex}`, '-an',
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', ...localVideoMp4, toNamespacedPath(video.filePath),
        ...(audio ? ['-map', `0:${audioIndex}`, '-vn', '-map_metadata', '-1', '-c:a', 'pcm_s24le', toNamespacedPath(audio.filePath)] : []),
      ], { signal })
      return { video, audio: audio ? { status: 'extracted', artifact: audio } : { status: 'no_track' } }
    })
  }

  async cropResize(source: LocalVideoSource, spec: CropResizeSpec, signal?: AbortSignal): Promise<LocalVideoArtifact> {
    const { width, height, crop: requested } = spec
    const crop = requested && { ...requested }
    if (![width, height].every(isLocalMediaDimension) || (crop && (
      ![crop.width, crop.height].every(isLocalMediaDimension) ||
      ![crop.x, crop.y].every(value => Number.isSafeInteger(value) && value >= 0)
    ))) throw new LocalVideoError('invalid_parameters')
    const input = await this.openOriginal(source, signal)
    const video = input.facts.kind === 'video'
    if ((video && (width % 2 !== 0 || height % 2 !== 0)) || (crop && (
      crop.x + crop.width > input.facts.width || crop.y + crop.height > input.facts.height
    ))) throw new LocalVideoError('invalid_parameters')
    const filter = `${crop ? `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}:exact=1,` : ''}scale=${width}:${height},setsar=1`
    return this.stageOutput(signal, async allocate => {
      const filePath = allocate(video ? 'crop.mp4' : 'crop.png')
      await runLocalVideoFfmpeg([
        '-v', 'error', '-xerror', ...localVideoInput(input.path), '-map', `0:${input.videoIndex}`, '-vf', filter,
        ...(video ? [
          ...(input.audioIndex === undefined ? [] : ['-map', `0:${input.audioIndex}`, '-c:a', 'aac']), ...localVideoMp4,
        ] : ['-frames:v', '1', '-c:v', 'png', '-f', 'image2', '-update', '1']), toNamespacedPath(filePath),
      ], { signal })
      return { filePath, mimeType: video ? 'video/mp4' : 'image/png' }
    })
  }
}
