import { extname, join } from 'node:path'
import type { AssetItem, WorkflowRecipeReferenceAsset } from '@hoodmagic/video-core'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import type { StoryboardPreparedInvocation } from './StoryboardCellGenerationService'

const unavailable = () => new StoryboardInputError('storyboard_reference_missing', 'The frozen cell original is missing or has changed.')

/** Use only retained originals, never a live selection, remote URL or renderer path.
 * Canvas assets are local verified copies; only public recipe fields enter the graph. */
export async function prepareStoryboardCanvasReferences(library: WorkbenchLibraryService, recipe: StoryboardPreparedInvocation): Promise<WorkflowRecipeReferenceAsset[]> {
  const { inputSnapshot: input, contentIds } = recipe
  const media = recipe.mediaKind === 'image' ? recipe.imageContentIds ?? contentIds :
    (input.references as readonly { contentId?: string; source?: { contentId?: string } }[]).map(r => r.contentId ?? r.source?.contentId)
  if (recipe.mediaKind === 'image') {
    const mode = input.mode as { type: string; additionalInputs?: unknown[] }
    if (media.length !== (mode.type === 'text_to_image' ? 0 : 1 + (mode.additionalInputs?.length ?? 0))) throw unavailable()
  }
  if (media.length > 32 || contentIds.some(id => !media.includes(id))) throw unavailable()
  if (!media.length) return []
  const { dataDirectory, transactData } = library.dependencies
  if (!transactData) throw unavailable()
  const assets = new Map<string, AssetItem>()
  const references: WorkflowRecipeReferenceAsset[] = []
  for (const [order, contentId] of media.entries()) {
    if (!contentId || !contentIds.includes(contentId)) throw unavailable()
    const { content, filePath } = await library.managed.resolve(contentId)
    const { contentKind: kind, sha256, sizeBytes } = content
    if (content.id !== contentId || !contentId.startsWith(`${sha256}.`) || !['image','audio','video'].includes(kind)) throw unavailable()
    const mediaType = kind === 'image' ? 'Image' : kind === 'audio' ? 'Audio' : 'Video'
    const original = (input.references as readonly { mediaKind: string; contentHash: string; role?: WorkflowRecipeReferenceAsset['role'] }[] | undefined)?.[order]
    if (original && (original.mediaKind !== kind || original.contentHash !== sha256)) throw unavailable()
    const assetId = `artifact-${workbenchFingerprint({ storyboardOriginal: contentId }).slice(0, 32)}`
    const fileName = assetId + extname(contentId), localFilePath = join(dataDirectory, 'local-assets', fileName)
    const assetUrl = `${kind === 'image' ? 'hoodmagic-image' : 'hoodmagic-media'}://artifact/${assetId}`
    await publishPreparedProjectFile(dataDirectory, localFilePath, { filePath, sha256, sizeBytes })
    const facts = await inspectVideoInputFile(localFilePath, mediaType)
    if (facts.mimeType !== content.mimeType || facts.sizeBytes !== sizeBytes) throw unavailable()
    assets.set(assetId, { id: assetId, assetType: mediaType, name: fileName, status: 'Active', assetUrl, url: assetUrl,
      libraryKind: 'local', sourceType: 'local_file', localFilePath, fileName, mimeType: content.mimeType,
      contentHash: sha256, sizeBytes, videoInputMediaFacts: facts, originalAvailability: 'available', createdAt: content.createdAt, updatedAt: content.createdAt })
    references.push({ assetId, assetUrl, mediaType, name: fileName, status: 'Active', namespace: 'hoodmagic', order,
      ...(original?.role ? { role: original.role } : {}) })
  }
  await transactData(data => {
    for (const item of data.assetCache.items) {
      const next = assets.get(item.id)
      if (!next) continue
      if (item.contentHash !== next.contentHash || item.localFilePath !== next.localFilePath || item.assetType !== next.assetType) throw unavailable()
      assets.delete(item.id)
    }
    return { ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, ...assets.values()] } }
  })
  return references
}
