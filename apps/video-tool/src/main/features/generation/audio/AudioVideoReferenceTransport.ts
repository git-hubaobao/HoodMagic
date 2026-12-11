import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import type { ObjectStorageService } from '../../../services/objectStorage/objectStorageService'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { publicAudioReferenceUrl } from './AudioProtocolTransport'
import type { AudioReferenceResolverDependencies } from './AudioReferenceResolver'

export const createAudioVideoReferenceTransport = (
  storage: Pick<ObjectStorageService, 'uploadFile'>,
  readData: () => Promise<VideoToolData>,
): NonNullable<AudioReferenceResolverDependencies['resolveVideoTransport']> => async (candidate, bytes, signal) => {
  signal.throwIfAborted()
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  if (candidate.contentHash && candidate.contentHash !== contentHash) throw new Error('audio_reference_unavailable')
  const data = await readData()
  const uploaded = await storage.uploadFile({
    filePath: candidate.filePath, fileName: basename(candidate.filePath),
    mimeType: candidate.mimeType === 'video/quicktime' ? 'video/quicktime' : 'video/mp4',
    size: bytes.length, contentHash, objectKey: 'audio-video-references/' + contentHash + '/' + basename(candidate.filePath),
  }, { ...data.settings.objectStorage })
  signal.throwIfAborted()
  const current = await readBoundedRegularFile(candidate.filePath, 100 * 1024 * 1024)
  if (createHash('sha256').update(current).digest('hex') !== contentHash) throw new Error('audio_reference_unavailable')
  return publicAudioReferenceUrl(uploaded.publicUrl)
}

/** Explicit clone command only; never called by listing, selection, or preview. */
export const createVoiceSourceTransport = (
  storage: Pick<ObjectStorageService, 'uploadFile'>,
  readData: () => Promise<VideoToolData>,
) => async (filePath: string, source: Readonly<{ bytes: Uint8Array; mimeType: string; extension: string }>): Promise<string> => {
  const contentHash = createHash('sha256').update(source.bytes).digest('hex')
  const current = await readBoundedRegularFile(filePath, 20 * 1024 * 1024)
  if (createHash('sha256').update(current).digest('hex') !== contentHash) throw new Error('Voice source changed.')
  const data = await readData()
  const uploaded = await storage.uploadFile({
    filePath, fileName: 'voice-source' + source.extension, mimeType: source.mimeType,
    size: source.bytes.length, contentHash, objectKey: 'voice-references/' + contentHash + '/source' + source.extension,
  }, { ...data.settings.objectStorage })
  const after = await readBoundedRegularFile(filePath, 20 * 1024 * 1024)
  if (createHash('sha256').update(after).digest('hex') !== contentHash) throw new Error('Voice source changed.')
  return publicAudioReferenceUrl(uploaded.publicUrl)
}
