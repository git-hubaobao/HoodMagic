import { parseBuffer } from 'music-metadata'
import sharp from 'sharp'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'

export type VideoInputMediaFacts = Readonly<{
  mimeType: string
  sizeBytes: number
  width?: number
  height?: number
  /** Presentation dimensions from the track header, including its display transform. */
  displayWidth?: number
  displayHeight?: number
  durationSeconds?: number
  frameCount?: number
  hasAudio?: boolean
  audioCodec?: string
  audioTrackCount?: number
  framesPerSecond?: number
  codec?: string
}>

type Box = { type: string; start: number; end: number }
const boxes = (bytes: Buffer, start = 0, end = bytes.length): Box[] => {
  const result: Box[] = []
  for (let offset = start; offset < end; ) {
    if (end - offset < 8 || result.length > 100000) throw new Error('Invalid media container.')
    let length = bytes.readUInt32BE(offset)
    let header = 8
    if (length === 1) {
      if (end - offset < 16) throw new Error('Invalid media container.')
      length = Number(bytes.readBigUInt64BE(offset + 8))
      header = 16
    } else if (length === 0) length = end - offset
    if (!Number.isSafeInteger(length) || length < header || offset + length > end)
      throw new Error('Invalid media container.')
    result.push({ type: bytes.toString('ascii', offset + 4, offset + 8), start: offset + header, end: offset + length })
    offset += length
  }
  return result
}
const child = (b: Buffer, box: Box, type: string): Box => {
  const found = boxes(b, box.start, box.end).find((value) => value.type === type)
  if (!found) throw new Error('Media metadata is missing.')
  return found
}
/** Parse actual ISO-BMFF video tracks, never file-name or Renderer dimensions. */
export const inspectMp4Video = (b: Buffer): VideoInputMediaFacts => {
  const top = boxes(b)
  if (!top.some((box) => box.type === 'ftyp')) throw new Error('Unsupported video container.')
  const moov = top.find((box) => box.type === 'moov')
  if (!moov) throw new Error('Video metadata is missing.')
  const tracks = boxes(b, moov.start, moov.end).filter((box) => box.type === 'trak')
  const audioCodecs = tracks.flatMap(track => {
    const mdia = child(b, track, 'mdia'), hdlr = child(b, mdia, 'hdlr')
    if (b.toString('ascii', hdlr.start + 8, hdlr.start + 12) !== 'soun') return []
    const stsd = child(b, child(b, child(b, mdia, 'minf'), 'stbl'), 'stsd')
    const entries = boxes(b, stsd.start + 8, stsd.end)
    if (entries.length !== 1) throw new Error('Ambiguous audio codec.')
    return [entries[0]!.type]
  })
  const videos = tracks.flatMap((track) => {
    const mdia = child(b, track, 'mdia')
    const hdlr = child(b, mdia, 'hdlr')
    if (b.toString('ascii', hdlr.start + 8, hdlr.start + 12) !== 'vide') return []
    const tkhd = child(b, track, 'tkhd')
    const width = b.readUInt32BE(tkhd.end - 8) / 65536
    const height = b.readUInt32BE(tkhd.end - 4) / 65536
    // tkhd width/height already describe presentation size (including pixel aspect).
    // Apply the linear part of its display matrix; translation does not change size.
    const matrixStart = tkhd.end - 44
    if (matrixStart < tkhd.start) throw new Error('Invalid video display matrix.')
    const a = b.readInt32BE(matrixStart) / 65536
    const c = b.readInt32BE(matrixStart + 12) / 65536
    const d = b.readInt32BE(matrixStart + 16) / 65536
    const matrixB = b.readInt32BE(matrixStart + 4) / 65536
    const transformedWidth = Math.abs(a) * width + Math.abs(c) * height
    const transformedHeight = Math.abs(matrixB) * width + Math.abs(d) * height
    const displayWidth = transformedWidth > 0 ? transformedWidth : width
    const displayHeight = transformedHeight > 0 ? transformedHeight : height
    if (!(width > 0 && height > 0 && displayWidth > 0 && displayHeight > 0)) throw new Error('Invalid video dimensions.')
    const mdhd = child(b, mdia, 'mdhd')
    const version = b[mdhd.start]
    if (version !== 0 && version !== 1) throw new Error('Unsupported video metadata.')
    const timescale = b.readUInt32BE(mdhd.start + (version === 1 ? 20 : 12))
    const duration = version === 1 ? Number(b.readBigUInt64BE(mdhd.start + 24)) : b.readUInt32BE(mdhd.start + 16)
    const stbl = child(b, child(b, mdia, 'minf'), 'stbl')
    const stsd = child(b, stbl, 'stsd')
    const entries = boxes(b, stsd.start + 8, stsd.end)
    if (entries.length !== 1) throw new Error('Ambiguous video codec.')
    const stts = child(b, stbl, 'stts')
    const count = b.readUInt32BE(stts.start + 4)
    if (stts.start + 8 + count * 8 !== stts.end) throw new Error('Invalid video timing.')
    let frames = 0
    let ticks = 0
    for (let i = 0; i < count; i++) {
      const n = b.readUInt32BE(stts.start + 8 + i * 8)
      const delta = b.readUInt32BE(stts.start + 12 + i * 8)
      frames += n
      ticks += n * delta
    }
    return [
      {
        mimeType: 'video/mp4',
        sizeBytes: b.length,
        width,
        height,
        displayWidth,
        displayHeight,
        durationSeconds: duration / timescale,
        framesPerSecond: (frames * timescale) / ticks,
        frameCount: frames,
        hasAudio: audioCodecs.length > 0,
        audioTrackCount: audioCodecs.length,
        ...(audioCodecs.length === 1 ? { audioCodec: audioCodecs[0]! } : {}),
        codec: entries[0]!.type,
      },
    ]
  })
  if (videos.length !== 1) throw new Error('Exactly one video track is required.')
  return videos[0]!
}

/** Inspect a caller-bounded snapshot so identity and audio facts use the same bytes. */
export const inspectAudioInputBytes = async (bytes: Buffer): Promise<VideoInputMediaFacts> => {
  const wav = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE'
  const parsed = await parseBuffer(bytes, undefined, { duration: true, skipCovers: true })
  if (!wav && parsed.format.container !== 'MPEG') throw new Error('Reference audio requires WAV or MP3.')
  return {
    mimeType: wav ? 'audio/wav' : 'audio/mpeg',
    sizeBytes: bytes.length,
    ...(parsed.format.duration !== undefined ? { durationSeconds: parsed.format.duration } : {}),
  }
}

export const inspectVideoInputFile = async (
  filePath: string,
  kind: 'Image' | 'Video' | 'Audio',
): Promise<VideoInputMediaFacts> => {
  const bytes = await readBoundedRegularFile(
    filePath,
    (kind === 'Video' ? 200 : kind === 'Audio' ? 15 : 30) * 1024 * 1024,
  )
  if (kind === 'Video') return inspectMp4Video(bytes)
  if (kind === 'Image') {
    const metadata = await sharp(bytes, { limitInputPixels: 36000000, failOn: 'error' }).metadata()
    if (!metadata.width || !metadata.height) throw new Error('Image metadata is missing.')
    return {
      mimeType: `image/${metadata.format}`,
      sizeBytes: bytes.length,
      width: metadata.width,
      height: metadata.height,
    }
  }
  return inspectAudioInputBytes(bytes)
}

export const assertVideoInputMediaFacts = (
  facts: VideoInputMediaFacts | undefined,
  kind: 'image' | 'video' | 'audio',
): void => {
  const fail = (message: string): never => {
    throw Object.assign(new Error(message), { code: 'video_reference_media_invalid' })
  }
  if (!facts) return fail('素材元数据未验证，请重新上传该素材。')
  const f = facts
  const max = (kind === 'image' ? 30 : kind === 'video' ? 200 : 15) * 1024 * 1024
  if (
    !Number.isSafeInteger(f.sizeBytes) ||
    f.sizeBytes <= 0 ||
    f.sizeBytes > max ||
    (kind === 'image' && f.sizeBytes === max)
  )
    fail('素材文件大小超出当前视频模型限制。')
  if (kind !== 'audio') {
    const w = f.width ?? 0
    const h = f.height ?? 0
    if (
      !Number.isFinite(w) ||
      !Number.isFinite(h) ||
      w < 300 ||
      h < 300 ||
      w > 6000 ||
      h > 6000 ||
      w / h < 0.4 ||
      w / h > 2.5
    )
      fail('素材宽高或比例超出当前视频模型限制。')
    if (
      kind === 'image' &&
      !['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/tiff', 'image/gif', 'image/heif'].includes(
        f.mimeType,
      )
    )
      fail('图片格式不受支持。')
    if (
      kind === 'video' &&
      (w * h < 409600 ||
        w * h > 8295044 ||
        !['avc1', 'avc3', 'hvc1', 'hev1'].includes(f.codec ?? '') ||
        !Number.isFinite(f.framesPerSecond) ||
        (f.framesPerSecond ?? 0) < 24 ||
        (f.framesPerSecond ?? 0) > 60)
    )
      fail('参考视频的像素数、编码或帧率不符合要求。')
  }
  if (
    kind !== 'image' &&
    (!Number.isFinite(f.durationSeconds) || (f.durationSeconds ?? 0) < 2 || (f.durationSeconds ?? 0) > 15)
  )
    fail('参考视频或音频单段时长须为2–15秒。')
  if (kind === 'audio' && !['audio/wav', 'audio/mpeg'].includes(f.mimeType)) fail('参考音频须为WAV或MP3。')
}
