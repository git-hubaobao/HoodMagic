import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import { basename } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, VideoGenerationRequest } from '@hoodmagic/video-core'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { sha256LocalFile } from '../assets/LocalAssetUploadByteVerification'
import { buildPublicUrl, ObjectStorageConfigurationError } from '../services/objectStorage/objectStorageService'
import type { ObjectStorageService } from '../services/objectStorage/objectStorageService'
import type { VideoOperationSource } from '../features/generation/video/VideoOperationCompiler'
import { safeVideoGenerationTransportUrl } from '../features/generation/video/VideoGenerationReferenceTransport'
import { BoundedRegularFileReadError } from '../images/readBoundedRegularFile'
import { VideoReferencePreparationError } from './VideoReferencePreparationError'

export const uploadManagedMedia = async (
  storage: Pick<ObjectStorageService, 'uploadFile'> & Partial<Pick<ObjectStorageService, 'headObject'>>,
  path: string,
  kind: 'Image' | 'Video' | 'Audio',
  data: VideoToolData,
  reuseVerifiedObject = false,
  inlineGoogle = false,
) => {
  const facts = await inspectVideoInputFile(path, kind).catch(error => {
    if (error instanceof BoundedRegularFileReadError) throw new VideoReferencePreparationError('video_reference_original_unreadable')
    throw new VideoReferencePreparationError('video_reference_media_invalid')
  })
  const contentHash = await sha256LocalFile(path, facts.sizeBytes)
  if(inlineGoogle) {
    if(!['image/png','image/jpeg','image/webp','video/mp4'].includes(facts.mimeType)||facts.sizeBytes>128*1024*1024)throw new Error('Google video inline source format is unsupported.')
    const bytes=await readFile(path)
    if(bytes.length!==facts.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==contentHash)throw new Error('Source changed while reading.')
    return {url:'data:'+facts.mimeType+';base64,'+bytes.toString('base64'),facts,contentHash}
  }
  const objectKey = `video-operation-sources/${contentHash}/${basename(path)}`
  if (reuseVerifiedObject && storage.headObject) {
    const existing = await storage.headObject(objectKey, data.settings.objectStorage).catch(error => {
      throw new VideoReferencePreparationError(error instanceof ObjectStorageConfigurationError ? 'video_reference_storage_unconfigured' : 'video_reference_storage_lookup_failed')
    })
    if (existing.exists) {
      if (existing.contentHash !== contentHash || existing.size !== facts.sizeBytes) throw new VideoReferencePreparationError('video_reference_cached_object_invalid')
      const url = safeVideoGenerationTransportUrl(buildPublicUrl(data.settings.objectStorage, objectKey))
      if (!url) throw new VideoReferencePreparationError('video_reference_transport_invalid')
      return { url, facts, contentHash }
    }
  }
  const uploaded = await storage.uploadFile(
    {
      filePath: path,
      fileName: basename(path),
      mimeType: path.toLowerCase().endsWith('.mov') ? 'video/quicktime' : facts.mimeType,
      size: facts.sizeBytes,
      contentHash,
      objectKey,
    },
    { ...data.settings.objectStorage },
  ).catch(error => {
    throw new VideoReferencePreparationError(error instanceof ObjectStorageConfigurationError ? 'video_reference_storage_unconfigured' : 'video_reference_upload_failed')
  })
  if ((await sha256LocalFile(path, facts.sizeBytes)) !== contentHash) throw new VideoReferencePreparationError('video_reference_source_changed')
  const url = safeVideoGenerationTransportUrl(uploaded.publicUrl)
  if (!url) throw new VideoReferencePreparationError('video_reference_transport_invalid')
  return { url, facts, contentHash }
}

export const createLocalVideoReferenceTransport =
  (storage: Pick<ObjectStorageService, 'uploadFile'> & Partial<Pick<ObjectStorageService, 'headObject'>>) =>
  async (asset: AssetItem, data: VideoToolData, request?: VideoGenerationRequest): Promise<VideoOperationSource | undefined> => {
    if (!asset.localFilePath || asset.libraryKind !== 'local' || asset.status !== 'Active') return undefined
    const resolved = await uploadManagedMedia(storage, asset.localFilePath, asset.assetType, data, /^video-annotation-[a-f0-9]{64}$/u.test(asset.id), request?.provider==='google')
    return { identity: { kind: 'asset', assetId: asset.id }, ...resolved }
  }

/** Resolve the original managed file. A Renderer URL is never used as task identity. */
export const createVideoOperationSourceTransport =
  (storage: Pick<ObjectStorageService, 'uploadFile'> & Partial<Pick<ObjectStorageService, 'headObject'>>, resolveGenerationSource?: (source: Extract<import('@hoodmagic/video-core').VideoPrimarySourceIdentity, { kind: 'generation_artifact' }>, conversationId: string | undefined) => Promise<{ filePath: string; generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}> } | undefined>) =>
  async (request: VideoGenerationRequest, data: VideoToolData): Promise<VideoOperationSource | undefined> => {
    const source = request.primarySource
    if (!source || (request.mode !== 'edit' && request.mode !== 'extend')) return undefined
    const task = source.kind === 'video_task' ? data.tasks.find((item) => item.id === source.taskId) : undefined
    const asset = source.kind === 'asset' ? data.assetCache.items.find((item) => item.id === source.assetId) : undefined
    if (source.kind === 'generation_artifact') {
      const original = await resolveGenerationSource?.(source, request.conversationId)
      if (!original) throw new Error('主源视频原件不可用或不属于当前会话。')
      return Object.freeze({ identity: source, ...(original.generatedBy?{generatedBy:original.generatedBy}:{}), ...(await uploadManagedMedia(storage, original.filePath, 'Video', data, false, request.provider==='google')) })
    }
    if (
      source.kind === 'video_task' &&
      (!task ||
        task.status !== 'succeeded' ||
        !task.localFilePath ||
        (request.conversationId && task.conversationId !== request.conversationId))
    )
      throw new Error('原视频尚未保存或不属于当前会话。')
    if (source.kind === 'asset' && (!asset || asset.assetType !== 'Video' || asset.status !== 'Active'))
      throw new Error('主源视频不可用。')
    const path = task?.localFilePath ?? asset?.localFilePath
    if (!path) return undefined
    return Object.freeze({ identity: source, ...(task?.provider && task.providerConnectionId ? {generatedBy:{provider:task.provider,model:task.model,accountScope:task.providerConnectionId,generatedAt:task.completedAt??task.updatedAt}}:{}), ...(await uploadManagedMedia(storage, path, 'Video', data, false, request.provider==='google')) })
  }
