import { dirname, join } from 'node:path'
import type { ImageReferenceDescriptor } from '@hoodmagic/image-core'
import { sanitizeVideoTaskAcceptedRecipe, type VideoGenerationRequest, type VideoTaskAcceptedReference } from '@hoodmagic/video-core'
import { inspectAudioInputBytes, inspectMp4Video } from '../../assets/VideoInputMediaFacts'
import { sanitizeStagedReferenceIndex } from '../../images/imageReferenceStagingIndex'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../images/validateImageBinary'
import type { LegacySource } from './legacyProjectPreflight'
import type { LegacyChatOriginal } from './LegacyHistoryMedia'
import { legacyProse } from './LegacyHistory'

type Read = (path: string, limit: number) => Promise<{ bytes: Buffer; sha256: string }>
type Issue = { id: string; reason: string }
type Source = LegacySource['data']
const invalid = () => new Error('Unverified legacy reference.')
const formats = new Map([['image/png','png'], ['image/jpeg','jpg'], ['image/webp','webp'], ['video/mp4','mp4'], ['audio/mpeg','mp3'], ['audio/wav','wav']])
function extension(mime: string) {
  const ext = formats.get(mime)
  if (!ext) throw invalid()
  return ext
}

// Do not instantiate the live staging service. Its normal startup prunes expired
// handles. Only a matching retained draft or task grants access to these bytes.
async function stagedFile(profile: string, data: Source, chatId: string, ref: ImageReferenceDescriptor, read: Read) {
  const root = join(profile, 'image-references')
  const raw = JSON.parse((await read(join(root, 'image-reference-index.json'), 16 * 1024 ** 2)).bytes.toString('utf8'))
  const { index, invalid: ambiguous } = sanitizeStagedReferenceIndex(raw)
  const entry = index.entries[ref.referenceId]
  if (ambiguous || !entry || entry.referenceId !== ref.referenceId || entry.mimeType !== ref.mimeType || entry.size !== ref.size ||
      (ref.width !== undefined && ref.width !== entry.width) || (ref.height !== undefined && ref.height !== entry.height)) throw invalid()
  if (data.workspaceItems.some(item => item.kind === 'chat' && item.id !== chatId &&
    item.videoDraft?.composer?.image.references.some(other => other.referenceId === entry.referenceId))) throw invalid()
  const holders = data.imageTasks.filter(task => [...task.request.referenceImages ?? [], task.request.mask]
    .some(other => other?.source === 'staged_file' && other.referenceId === entry.referenceId))
  if ((entry.leaseTaskId && !holders.some(task => task.id === entry.leaseTaskId)) ||
      holders.some(task => task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== chatId)) throw invalid()
  const filePath = join(root, entry.fileName)
  const { bytes, sha256 } = await read(filePath, MAX_IMAGE_BINARY_BYTES)
  const facts = await validateImageBinary(bytes, { expectedMimeType: entry.mimeType })
  if (sha256 !== entry.contentHash || bytes.length !== entry.size || facts.width !== entry.width || facts.height !== entry.height) throw invalid()
  return { filePath, sha256, sizeBytes: bytes.length, mimeType: facts.mimeType, kind: 'image' as const, extension: extension(facts.mimeType) }
}

async function localAsset(profile: string, data: Source, assetId: string, read: Read) {
  const matches = data.assetCache?.items.filter(asset => asset.id === assetId) ?? []
  const asset = matches[0]
  if (!asset || matches.length !== 1 || !asset.contentHash || !asset.localFilePath || asset.localAssetOwner ||
      asset.pendingProjectImportId || asset.directorExportId || !['Image','Video','Audio'].includes(asset.assetType)) throw invalid()
  const filePath = asset.localFilePath, directory = dirname(filePath)
  const blobs = join(profile, 'workbench', 'blobs')
  if (directory !== join(profile, 'local-assets') && directory !== blobs) throw invalid()
  const kind = asset.assetType === 'Image' ? 'image' as const : asset.assetType === 'Audio' ? 'audio' as const : 'video' as const
  const { bytes, sha256 } = await read(filePath, kind === 'image' ? MAX_IMAGE_BINARY_BYTES : (kind === 'audio' ? 15 : 128) * 1024 ** 2)
  if (sha256 !== asset.contentHash || (asset.sizeBytes !== undefined && bytes.length !== asset.sizeBytes)) throw invalid()
  const facts = kind === 'image' ? await validateImageBinary(bytes) : kind === 'audio' ? await inspectAudioInputBytes(bytes) : inspectMp4Video(bytes)
  if ((asset.mimeType && facts.mimeType !== asset.mimeType) || (kind === 'video' && facts.mimeType !== 'video/mp4') ||
      (directory === blobs && filePath !== join(blobs, sha256 + '.' + extension(facts.mimeType)))) throw invalid()
  return { filePath, sha256, sizeBytes: bytes.length, mimeType: facts.mimeType, kind, extension: extension(facts.mimeType) }
}

export async function collectLegacyChatReferences(profile: string, data: Source, chatId: string, read: Read, issues: Issue[]) {
  const item = data.workspaceItems.find(row => row.id === chatId)
  if (item?.kind !== 'chat') throw invalid()
  const originals: LegacyChatOriginal[] = [], notes: string[] = []
  const draft = item.videoDraft
  const retain = (runId: string, role: string, id: string, original: Awaited<ReturnType<typeof localAsset>>) => {
    originals.push({ ...original, id, chatId, runId, role: 'reference', selected: false, createdAt: item.createdAt })
    notes.push([runId, role, id, 'sha256:' + original.sha256].map(legacyProse).join(' · '))
  }
  const image = async (runId: string, role: string, ref: ImageReferenceDescriptor) => {
    try {
      if (ref.source !== 'staged_file' && ref.source !== 'asset') throw invalid()
      const file = ref.source === 'staged_file' ? await stagedFile(profile, data, chatId, ref, read) : await localAsset(profile, data, ref.referenceId, read)
      if (file.kind !== 'image' || file.mimeType !== ref.mimeType || file.sizeBytes !== ref.size) throw invalid()
      retain(runId, role, ref.referenceId, file)
    } catch { issues.push({ id: runId, reason: 'unresolved-image-reference' }) }
  }
  for (const ref of draft?.composer?.image.references ?? []) await image(chatId, '图片草稿参考', ref)
  for (const task of data.imageTasks) {
    const request = task.request
    if (request.origin.kind !== 'chat' || request.origin.workspaceItemId !== chatId) continue
    const refs = request.referenceImages ?? []
    if (request.referenceImageCount !== undefined && refs.length !== request.referenceImageCount) issues.push({ id: task.id, reason: 'unresolved-image-reference' })
    for (const ref of refs) await image(task.id, '图片参考', ref)
    if (request.mask) await image(task.id, '蒙版', request.mask)
  }
  const video = async (runId: string, role: string, source: VideoTaskAcceptedReference['source'], kind: string, hash?: string) => {
    try {
      if (source.kind !== 'asset') throw invalid()
      const file = await localAsset(profile, data, source.assetId, read)
      if (file.kind !== kind || (hash && file.sha256 !== hash)) throw invalid()
      retain(runId, role, source.assetId, file)
    } catch { issues.push({ id: runId, reason: 'unresolved-video-reference' }) }
  }
  for (const ref of draft?.composer?.videoReferences ?? []) {
    const kind = ref.role === 'reference_video' ? 'video' : ref.role === 'reference_audio' ? 'audio' : 'image'
    await video(chatId, ref.role, { kind: 'asset', assetId: ref.assetId }, kind)
  }
  if (draft?.primarySource) await video(chatId, '视频来源', draft.primarySource, 'video')
  const attachments = (runId: string, refs: VideoGenerationRequest['attachments']) => {
    for (const ref of refs ?? []) {
      if (ref.kind === 'web_link') notes.push(legacyProse(runId) + ' · 网页引用保留在原资料中')
      else issues.push({ id: runId, reason: 'unresolved-document-reference' })
    }
  }
  attachments(chatId, draft?.attachments)
  if (draft?.bailian?.negativePrompt) notes.push('负面提示词 · ' + legacyProse(draft.bailian.negativePrompt))
  for (const task of data.tasks) {
    if (task.origin?.kind === 'workflow' || (task.conversationId ?? task.origin?.conversationId) !== chatId) continue
    const recipe = sanitizeVideoTaskAcceptedRecipe(task.acceptedRecipe)
    if (task.acceptedRecipe && !recipe) issues.push({ id: task.id, reason: 'unresolved-video-reference' })
    const config = recipe?.configurationSnapshot ?? task.request
    if (config?.primarySource) await video(task.id, '视频来源', config.primarySource, 'video')
    if (config?.bailian?.negativePrompt) notes.push(legacyProse(task.id) + ' · 负面提示词 · ' + legacyProse(config.bailian.negativePrompt))
    attachments(task.id, config?.attachments)
    if (!recipe) continue
    const { inputSnapshot, configurationSnapshot } = recipe
    const prompt = inputSnapshot.prompt
    if (prompt || configurationSnapshot.generationMode) notes.push([task.id, configurationSnapshot.generationMode ?? '', prompt ?? ''].map(legacyProse).join(' · '))
    for (const ref of inputSnapshot.references) await video(task.id, (ref.role ?? ref.mediaKind) + ' #' + ref.order, ref.source, ref.mediaKind, ref.contentHash)
  }
  return { originals, notes }
}
