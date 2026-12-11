import { createHash, randomUUID } from 'node:crypto'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { isPublicHttpUrl } from '../assets/LocalAssetUploadDomain'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { validateImageBinary } from '../images/validateImageBinary'
import { buildPublicUrl, type ObjectStorageService } from '../services/objectStorage/objectStorageService'

export type KlingElementVideoSource = Readonly<{ bytes: Buffer; mimeType: string; extension: string; contentHash: string }>
/** Only Electron-selected paths enter here; neither paths nor provider URLs are accepted from Renderer. */
export const readKlingElementSource = async (
  filePaths: readonly string[], referenceType: 'image_refer' | 'video_refer',
  uploadVideo?: (source: KlingElementVideoSource) => Promise<string>,
): Promise<Readonly<{ images?: readonly string[]; videoUrl?: string }>> => {
  if (referenceType === 'image_refer') {
    if (filePaths.length < 2 || filePaths.length > 4) throw new Error('Choose a frontal image and one to three different reference views.')
    const hashes = new Set<string>(), images: string[] = []
    for (const path of filePaths) {
      const bytes = await readBoundedRegularFile(path, 10 * 1024 * 1024)
      const image = await validateImageBinary(bytes, { maxBytes: 10 * 1024 * 1024 })
      if (!['image/png','image/jpeg'].includes(image.mimeType) || image.width < 300 || image.height < 300 || image.width / image.height < 1 / 2.5 || image.width / image.height > 2.5) throw new Error('Each view must be PNG/JPEG, at least 300px, with aspect ratio 1:2.5 to 2.5:1.')
      const hash = createHash('sha256').update(bytes).digest('hex')
      if (hashes.has(hash)) throw new Error('Each additional view must differ from the frontal and other views.')
      hashes.add(hash); images.push(bytes.toString('base64'))
    }
    return { images }
  }
  if (referenceType !== 'video_refer' || filePaths.length !== 1 || !uploadVideo) throw new Error('Video elements require one source and configured public object storage.')
  const extension = extname(filePaths[0]!).toLowerCase()
  if (extension !== '.mp4' && extension !== '.mov') throw new Error('Video elements require MP4/MOV.')
  const bytes = await readBoundedRegularFile(filePaths[0]!, 200 * 1024 * 1024)
  const facts = inspectMp4Video(bytes)
  const width = facts.displayWidth ?? facts.width, height = facts.displayHeight ?? facts.height
  if (!facts.codec || !facts.durationSeconds || facts.durationSeconds < 3 || facts.durationSeconds > 8 ||
      !((width === 1920 && height === 1080) || (width === 1080 && height === 1920))) throw new Error('Video elements require a 3–8 second, 1920×1080 or 1080×1920 source.')
  const videoUrl = await uploadVideo({ bytes, extension, mimeType: extension === '.mov' ? 'video/quicktime' : 'video/mp4', contentHash: createHash('sha256').update(bytes).digest('hex') })
  return { videoUrl }
}
export const createKlingElementVideoUpload = (options: Readonly<{
  directory: string; config(): Promise<ObjectStorageConfig>; storage: Pick<ObjectStorageService, 'headObject' | 'uploadFile'>
}>) => async (source: KlingElementVideoSource): Promise<string> => {
  const config = await options.config()
  if (!config.enabled || config.archived) throw new Error('Public object storage is not configured.')
  const key = 'kling-element-inputs/sha256/' + source.contentHash + source.extension
  let publicUrl = buildPublicUrl(config, key)
  const existing = await options.storage.headObject(key, config)
  if (existing.exists) {
    if (existing.size !== source.bytes.length || existing.contentHash !== source.contentHash) throw new Error('Stored source identity does not match.')
  } else {
    await mkdir(options.directory, { recursive: true })
    const temporary = join(options.directory, randomUUID() + source.extension)
    try {
      await writeFile(temporary, source.bytes, { flag: 'wx' })
      const uploaded = await options.storage.uploadFile({ filePath: temporary, fileName: 'element-source' + source.extension, mimeType: source.mimeType, size: source.bytes.length, objectKey: key, contentHash: source.contentHash }, config)
      if (uploaded.size !== source.bytes.length || uploaded.key !== key) throw new Error('Uploaded source identity does not match.')
      publicUrl = uploaded.publicUrl
    } finally { await unlink(temporary).catch(() => undefined) }
  }
  const url = new URL(publicUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !isPublicHttpUrl(publicUrl)) throw new Error('Source storage requires an unsigned public HTTPS URL.')
  return publicUrl
}
