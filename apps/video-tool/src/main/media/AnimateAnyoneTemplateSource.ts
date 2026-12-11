import { createHash, randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { inspectMp4Video, type VideoInputMediaFacts } from '../assets/VideoInputMediaFacts'
import { isPublicHttpUrl } from '../assets/LocalAssetUploadDomain'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { buildPublicUrl, type ObjectStorageService } from '../services/objectStorage/objectStorageService'

export type AnimateAnyoneTemplateSource = Readonly<{
  bytes: Buffer; contentHash: string; extension: '.mp4' | '.mov' | '.avi'; mimeType: string; facts: VideoInputMediaFacts
}>
export const assertAnimateAnyoneTemplateFacts = (facts: VideoInputMediaFacts): void => {
  const width = facts.displayWidth ?? facts.width, height = facts.displayHeight ?? facts.height
  if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || facts.sizeBytes > 200 * 1024 * 1024 ||
      !width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 200 || height < 200 ||
      width > 2048 || height > 2048 || width / height < 1 / 3 || width / height > 3 ||
      !Number.isFinite(facts.durationSeconds) || facts.durationSeconds! < 2 || facts.durationSeconds! > 60 ||
      !Number.isFinite(facts.framesPerSecond) || facts.framesPerSecond! < 24 ||
      !['avc1','avc3','hvc1','hev1','H264','h264','X264','x264','AVC1','H265','h265','HEVC','hevc'].includes(facts.codec ?? '') ||
      !['video/mp4','video/quicktime','video/x-msvideo'].includes(facts.mimeType))
    throw new Error('animate_template_video_invalid')
}
type Chunk = { id: string; start: number; end: number }
/** Bounded RIFF/AVI header inspection, including the one real video stream's timing and codec. */
export const inspectAnimateAnyoneAvi = (bytes: Buffer): VideoInputMediaFacts => {
  const chunks = (start: number, end: number): Chunk[] => {
    const result: Chunk[] = []
    for (let offset = start; offset < end;) {
      if (end - offset < 8 || result.length >= 100000) throw new Error('animate_template_video_invalid')
      const size = bytes.readUInt32LE(offset + 4), next = offset + 8 + size
      if (next > end) throw new Error('animate_template_video_invalid')
      result.push({ id: bytes.toString('ascii', offset, offset + 4), start: offset + 8, end: next })
      offset = next + (size % 2)
      if (offset > end) throw new Error('animate_template_video_invalid')
    }
    return result
  }
  if (bytes.length < 12 || bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'AVI ' ||
      bytes.readUInt32LE(4) + 8 !== bytes.length) throw new Error('animate_template_video_invalid')
  const top = chunks(12, bytes.length)
  const header = top.find(c => c.id === 'LIST' && bytes.toString('ascii',c.start,c.start + 4) === 'hdrl')
  if (!header) throw new Error('animate_template_video_invalid')
  const streams = chunks(header.start + 4, header.end).filter(c => c.id === 'LIST' && bytes.toString('ascii',c.start,c.start + 4) === 'strl')
  const videos = streams.flatMap(stream => {
    const list = chunks(stream.start + 4, stream.end), sh = list.find(c => c.id === 'strh'), sf = list.find(c => c.id === 'strf')
    if (!sh || sh.end - sh.start < 56) throw new Error('animate_template_video_invalid')
    if (bytes.toString('ascii',sh.start,sh.start + 4) !== 'vids') return []
    if (!sf || sf.end - sf.start < 40 || bytes.readUInt32LE(sf.start) < 40) throw new Error('animate_template_video_invalid')
    const scale = bytes.readUInt32LE(sh.start + 20), rate = bytes.readUInt32LE(sh.start + 24), frames = bytes.readUInt32LE(sh.start + 32)
    const codec = bytes.toString('ascii',sf.start + 16,sf.start + 20)
    return [{ mimeType: 'video/x-msvideo', sizeBytes: bytes.length, width: bytes.readInt32LE(sf.start + 4),
      height: Math.abs(bytes.readInt32LE(sf.start + 8)), codec, durationSeconds: frames * scale / rate, framesPerSecond: rate / scale }]
  })
  if (videos.length !== 1) throw new Error('animate_template_video_invalid')
  return videos[0]!
}
/** Paths come from Main's native file dialog only. The Renderer never supplies paths or source facts. */
export const readAnimateAnyoneTemplateSource = async (path: string): Promise<AnimateAnyoneTemplateSource> => {
  const extension = extname(path).toLowerCase()
  if (extension !== '.mp4' && extension !== '.mov' && extension !== '.avi') throw new Error('animate_template_video_invalid')
  const bytes = await readBoundedRegularFile(path, 200 * 1024 * 1024)
  const facts = extension === '.avi' ? inspectAnimateAnyoneAvi(bytes) : inspectMp4Video(bytes)
  const mimeType = extension === '.avi' ? 'video/x-msvideo' : extension === '.mov' ? 'video/quicktime' : 'video/mp4'
  const verified = { ...facts, mimeType }
  assertAnimateAnyoneTemplateFacts(verified)
  return { bytes, extension, mimeType, contentHash: createHash('sha256').update(bytes).digest('hex'), facts: verified }
}
export const createAnimateAnyoneTemplateUpload = (options: Readonly<{
  directory: string; config(): Promise<ObjectStorageConfig>; storage: Pick<ObjectStorageService, 'headObject' | 'uploadFile'>
}>) => async (source: AnimateAnyoneTemplateSource): Promise<string> => {
  assertAnimateAnyoneTemplateFacts(source.facts)
  if (createHash('sha256').update(source.bytes).digest('hex') !== source.contentHash) throw new Error('animate_template_source_invalid')
  const config = await options.config()
  if (!config.enabled || config.archived) throw new Error('animate_template_storage_required')
  const key = 'animate-anyone-template-inputs/sha256/' + source.contentHash + source.extension
  let publicUrl = buildPublicUrl(config, key)
  const validateUrl = (value: string): void => {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !isPublicHttpUrl(value)) throw new Error('animate_template_storage_required')
  }
  validateUrl(publicUrl)
  const existing = await options.storage.headObject(key, config)
  if (existing.exists) {
    if (existing.size !== source.bytes.length || existing.contentHash !== source.contentHash) throw new Error('animate_template_source_invalid')
  } else {
    await mkdir(options.directory, { recursive: true })
    const temporary = join(options.directory, randomUUID() + source.extension)
    try {
      await writeFile(temporary, source.bytes, { flag: 'wx' })
      const uploaded = await options.storage.uploadFile({ filePath: temporary, fileName: 'action-template-source' + source.extension,
        mimeType: source.mimeType, size: source.bytes.length, objectKey: key, contentHash: source.contentHash }, config)
      if (uploaded.size !== source.bytes.length || uploaded.key !== key) throw new Error('animate_template_source_invalid')
      publicUrl = uploaded.publicUrl; validateUrl(publicUrl)
    } finally { await unlink(temporary).catch(() => undefined) }
  }
  return publicUrl
}
