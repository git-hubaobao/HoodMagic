import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { getAssetLibraryKind, type AssetItem, type EditSequenceSource, type WorkflowDocument } from '@hoodmagic/video-core'
import { resolveAssetOriginal, type AssetOriginalDependencies } from '../assets/AssetOriginalResolver'
import { inspectAudioInputBytes, inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'

const MAX_SOURCE_BYTES = 200 * 1024 * 1024
const signature = (info: Awaited<ReturnType<typeof lstat>>) =>
  [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')
const localPath = (path: string) => isAbsolute(path) &&
  (process.platform !== 'win32' || /^(?:\\\\\?\\)?[A-Za-z]:[\\/]/u.test(path))

/** Use one bounded snapshot for both the hash and the real video track timing. */
export async function probeNativeSequenceVideo(filePath: string): Promise<{ contentHash: string; durationMs: number }> {
  if (!localPath(filePath)) throw new Error('sequence_source_not_local')
  const before = await lstat(filePath)
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('sequence_source_not_regular')
  const canonical = await realpath(filePath)
  if (!localPath(canonical)) throw new Error('sequence_source_not_local')
  const bytes = await readBoundedRegularFile(canonical, MAX_SOURCE_BYTES)
  const after = await lstat(filePath)
  if (!after.isFile() || after.isSymbolicLink() || signature(after) !== signature(before) ||
    bytes.length !== before.size || await realpath(filePath) !== canonical) throw new Error('sequence_source_changed')
  const { durationSeconds, frameCount } = inspectMp4Video(bytes)
  // Trims are integral milliseconds. Never round beyond the track end.
  const durationMs = Math.floor((durationSeconds ?? 0) * 1000)
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || !frameCount) throw new Error('sequence_source_timing_unavailable')
  return { contentHash: createHash('sha256').update(bytes).digest('hex'), durationMs }
}

export type NativeSequenceVideoSourceDependencies = Pick<AssetOriginalDependencies, 'managed'> & {
  findAsset(id: string): Promise<AssetItem | undefined>
}

export async function resolveNativeSequenceMediaSource(
  workflow: WorkflowDocument,
  ref: { workflowId: string; nodeId: string },
  dependencies: NativeSequenceVideoSourceDependencies,
): Promise<EditSequenceSource & { filePath: string }> {
  if (workflow.id !== ref.workflowId) throw new Error('sequence_source_workflow_mismatch')
  const node = workflow.nodes.find(node => node.id === ref.nodeId)
  if (node?.type === 'video_asset') return resolveNativeSequenceVideoSource(workflow, ref, dependencies)
  if ((node?.type !== 'image_asset' && node?.type !== 'audio_asset') || node.data.placeholder)
    throw new Error('sequence_source_binding_invalid')
  const expectedType = node.type === 'image_asset' ? 'Image' : 'Audio'
  const asset = await dependencies.findAsset(node.data.assetId)
  if (!asset || asset.id !== node.data.assetId || asset.assetType !== expectedType || getAssetLibraryKind(asset) !== 'local' ||
      asset.sourceType === 'remote' || asset.libraryOrigin === 'cloud' || asset.librarySelection?.origin === 'cloud' ||
      asset.pendingProjectImportId || asset.status !== 'Active' || (asset.localFilePath && !localPath(asset.localFilePath)))
    throw new Error('sequence_source_not_local')
  return verifyNativeSequenceLibraryAsset(asset, node.id, dependencies)
}

/** Resolve a trusted library record independently of any current graph node. */
export async function verifyNativeSequenceLibraryAsset(asset: AssetItem, nodeId: string, dependencies: Pick<NativeSequenceVideoSourceDependencies, 'managed'>): Promise<EditSequenceSource & { filePath: string }> {
  if (getAssetLibraryKind(asset) !== 'local' || asset.sourceType === 'remote' || asset.libraryOrigin === 'cloud' ||
    asset.librarySelection?.origin === 'cloud' || asset.pendingProjectImportId || asset.status !== 'Active' ||
    (asset.localFilePath && !localPath(asset.localFilePath)) || !['Image', 'Video', 'Audio'].includes(asset.assetType))
    throw new Error('sequence_source_not_local')
  let managedHash: string | undefined
  const original = await resolveAssetOriginal(asset, { managed: { resolve: async id => {
    const resolved = await dependencies.managed.resolve(id)
    managedHash = resolved.content.sha256
    return resolved
  } } })
  if (asset.assetType === 'Video') {
    const facts = await probeNativeSequenceVideo(original.filePath)
    if (asset.contentHash && asset.contentHash !== facts.contentHash || managedHash && managedHash !== facts.contentHash)
      throw new Error('sequence_source_changed')
    return { nodeId, assetId: asset.id, ...facts, filePath: original.filePath }
  }
  const expectedType = asset.assetType
  if (!localPath(original.filePath)) throw new Error('sequence_source_not_local')
  const before = await lstat(original.filePath)
  const canonical = await realpath(original.filePath)
  if (!before.isFile() || before.isSymbolicLink() || !localPath(canonical)) throw new Error('sequence_source_not_regular')
  const bytes = await readBoundedRegularFile(canonical, (expectedType === 'Image' ? 30 : 15) * 1024 * 1024)
  const after = await lstat(original.filePath)
  if (signature(before) !== signature(after) || await realpath(original.filePath) !== canonical || bytes.length !== before.size)
    throw new Error('sequence_source_changed')
  // Still photos have no source clock. A bounded synthetic duration allows a user to extend the hold.
  const durationMs = expectedType === 'Image' ? 86_400_000 : Math.floor(((await inspectAudioInputBytes(bytes)).durationSeconds ?? 0) * 1000)
  const contentHash = createHash('sha256').update(bytes).digest('hex')
  if (!durationMs || (asset.contentHash && asset.contentHash !== contentHash) || (managedHash && managedHash !== contentHash))
    throw new Error('sequence_source_changed')
  return { filePath: original.filePath, nodeId, assetId: asset.id, contentHash, durationMs }
}

/** Resolve only the saved node's local original; a node URL is never an input path. */
export async function resolveNativeSequenceVideoSource(
  workflow: WorkflowDocument,
  ref: { workflowId: string; nodeId: string; assetId?: string },
  dependencies: NativeSequenceVideoSourceDependencies,
): Promise<EditSequenceSource & { filePath: string }> {
  if (workflow.id !== ref.workflowId) throw new Error('sequence_source_workflow_mismatch')
  const node = workflow.nodes.find(node => node.id === ref.nodeId)
  if (node?.type !== 'video_asset' || node.data.placeholder || node.data.status !== 'Active' || !node.data.assetId ||
    (ref.assetId !== undefined && ref.assetId !== node.data.assetId)) throw new Error('sequence_source_binding_invalid')
  const asset = await dependencies.findAsset(node.data.assetId)
  if (asset?.id !== node.data.assetId || asset.assetType !== 'Video' || getAssetLibraryKind(asset) !== 'local' || asset.sourceType === 'remote' ||
    asset.libraryOrigin === 'cloud' || asset.librarySelection?.origin === 'cloud' || asset.pendingProjectImportId ||
    asset.status !== 'Active' || (asset.localFilePath && !localPath(asset.localFilePath))) throw new Error('sequence_source_not_local')
  return verifyNativeSequenceLibraryAsset(asset, node.id, dependencies)
}
