import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { AssetItem } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { extensionFromMimeType } from '../../assets/LocalAssetUploadDomain'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { canvasMediaFail as fail } from './CanvasMediaWindowService'

/**
 * Called only after the legacy Canvas run/task owner and managed original were
 * verified. Retains those exact bytes as a Canvas-owned local input, not a Chat
 * task, projection, provider request, or new generation history.
 */
export async function retainLegacyCanvasVideoInput(input: {
  core: MainCoreRuntime; workspaceItemId: string; workflowId: string; nodeId: string
  runId: string; taskId: string; filePath: string; revision: string; createdAt: string
}): Promise<AssetItem> {
  const facts = await inspectVideoInputFile(input.filePath, 'Video')
  if (await sha256LocalFile(input.filePath, facts.sizeBytes) !== input.revision) return fail('The pinned legacy Canvas video changed before input retention.')
  const identity = createHash('sha256').update(JSON.stringify([
    input.workspaceItemId, input.workflowId, input.nodeId, input.runId, input.taskId, input.revision,
  ])).digest('hex')
  const id = `canvas-legacy-video-${identity}`
  const owner: NonNullable<AssetItem['localAssetOwner']> = {
    kind: 'canvas_input', workspaceItemId: input.workspaceItemId,
    operationId: id, dependencyKey: `sha256:${input.revision}`,
  }
  const verify = async (asset: AssetItem): Promise<AssetItem> => {
    const expectedFile = resolve(input.core.getLocalAssetResultsDir(), `${id}${extensionFromMimeType(facts.mimeType)}`)
    if (asset.id !== id || asset.status !== 'Active' || asset.assetType !== 'Video' ||
      asset.libraryKind !== 'local' || asset.sourceType !== 'local_file' ||
      asset.contentHash !== input.revision || asset.sizeBytes !== facts.sizeBytes ||
      asset.mimeType !== facts.mimeType || !asset.localFilePath ||
      asset.width !== facts.width || asset.height !== facts.height ||
      !isDeepStrictEqual(asset.videoInputMediaFacts, facts) ||
      resolve(asset.localFilePath) !== expectedFile ||
      !isDeepStrictEqual(asset.localAssetOwner, owner) ||
      asset.assetUrl !== `hoodmagic-media://artifact/${id}`)
      return fail('The retained legacy Canvas video input does not match its pinned owner and bytes.')
    const info = await lstat(expectedFile)
    if (!info.isFile() || info.isSymbolicLink() || info.size !== facts.sizeBytes ||
      await realpath(expectedFile) !== join(await realpath(input.core.getLocalAssetResultsDir()), basename(expectedFile)) ||
      await sha256LocalFile(expectedFile, facts.sizeBytes) !== input.revision)
      return fail('The retained legacy Canvas video input does not match its pinned owner and bytes.')
    return asset
  }
  // Runtime data-commit listeners re-resolve every open source. An exact
  // retained input must be verified read-only, not re-upserted as a no-op
  // transaction which would publish another commit and trigger itself again.
  const existing = (await input.core.readVideoToolData()).assetCache.items.find(asset => asset.id === id)
  if (existing) return verify(existing)
  const asset = await input.core.getLocalAssetUploadService().materializePromotedGenerationAsset({
    id, name: 'Retained Canvas video', assetType: 'Video', status: 'Active',
    libraryKind: 'local', sourceType: 'local_file', localAssetOwner: owner,
    localFilePath: input.filePath, assetUrl: `hoodmagic-media://artifact/${id}`,
    mimeType: facts.mimeType, sizeBytes: facts.sizeBytes, contentHash: input.revision,
    ...(facts.width === undefined ? {} : { width: facts.width }),
    ...(facts.height === undefined ? {} : { height: facts.height }), videoInputMediaFacts: facts,
    createdAt: input.createdAt, updatedAt: input.createdAt,
  })
  return verify(asset)
}
