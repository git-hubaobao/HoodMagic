import type { AssetItem, GenerationInputSnapshot } from '@hoodmagic/video-core'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { StoryboardMediaService } from './StoryboardMediaService'
import type { ResolvedStoryboardOriginal } from './StoryboardShotCompiler'

export type FrozenCanvasStoryboardReference = Readonly<{ role: string; original: ResolvedStoryboardOriginal }>
type Reference = GenerationInputSnapshot['references'][number]

/** Freeze exact Main-resolved Canvas bytes without creating a book cell or hidden graph. */
export async function freezeCanvasStoryboardReference(
  reference: Reference,
  asset: AssetItem | undefined,
  library: WorkbenchLibraryService,
  media: StoryboardMediaService,
): Promise<FrozenCanvasStoryboardReference> {
  await library.initialize()
  const artifacts = await library.dependencies.listControlledArtifacts()
  const resolvePath = createControlledGenerationArtifactPathResolver(library.dependencies.dataDirectory)
  let filePath: string | undefined, originalName: string | undefined
  if (reference.source.kind === 'asset' && asset?.id === reference.source.assetId) {
    const source = await resolveAssetOriginal(asset, {
      managed: library.managed,
      resolveControlledLocator: async url => {
        const artifact = artifacts.find(item => item.locator.kind === 'controlled_local' && item.locator.url === url)
        const path = artifact && await resolvePath(artifact)
        return path ? { filePath: path, mimeType: asset.mimeType ?? 'application/octet-stream' } : undefined
      },
    })
    filePath = source.filePath; originalName = source.originalName
  } else if (reference.source.kind === 'generation_artifact') {
    const source = reference.source
    const artifact = artifacts.find(item => item.id === source.artifactId && item.runId === source.runId && item.availability === 'available' && item.contentIdentity === reference.contentIdentity)
    if (artifact) { filePath = await resolvePath(artifact); originalName = artifact.id }
  }
  if (!filePath) throw Object.assign(new Error('画板参考原件尚未就绪，请重新选择可用素材。 / The Canvas reference original is not locally available. Select an available original.'), { code: 'storyboard_original_unavailable' })
  const imported = await library.managed.importFile(filePath, { ownerOperationId: 'storyboard-canvas-reference:' + reference.contentHash, ...(originalName ? { originalName } : {}) })
  const original = await media.original(imported.content.id)
  if (!original || original.sha256 !== reference.contentHash || original.mediaKind !== reference.mediaKind)
    throw Object.assign(new Error('The Canvas reference bytes changed before freezing.'), { code: 'content_identity_conflict' })
  return { role: reference.role, original }
}
