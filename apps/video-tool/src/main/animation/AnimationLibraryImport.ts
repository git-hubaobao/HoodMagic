import { createHash } from 'node:crypto'
import type { AnimationApi, AnimationDocument } from '../../shared/animation/contracts'
import { animationIdentity, AnimationError, parseAnimationContent } from '../../shared/animation/model'
import type { LibraryOriginalSelection } from '../../shared/workbench/libraryContracts'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { withContentPublication } from '../persistence/ContentPublicationGate'

export type AnimationLibraryImportRequest = Readonly<{ operationId: string; animationId: string; expectedRevision: number } & LibraryOriginalSelection>
/** Use the current project's library from Main or the authorized Harness. This helper
 * accepts only an exact registered local placement, never a native path, URL,
 * caller-supplied MIME/hash or an interactive file chooser. */
export async function importAnimationLibraryAsset(
  dependencies: Readonly<{ animation: Pick<AnimationApi, 'get' | 'save' | 'versions'>; library: WorkbenchLibraryService }>,
  input: AnimationLibraryImportRequest,
  editorId?: string,
): Promise<AnimationDocument> {
  const { animation, library } = dependencies
  if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['operationId', 'animationId', 'expectedRevision', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'].includes(key)) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || !Number.isSafeInteger(input.expectedEntryRevision) || input.expectedEntryRevision < 1 || !Number.isSafeInteger(input.expectedPlacementRevision) || input.expectedPlacementRevision < 0) throw new AnimationError('animation_library_selection_invalid', 'Select an exact current registered library original.')
  animationIdentity(input.operationId); animationIdentity(input.animationId); animationIdentity(input.entryId); animationIdentity(input.placementId)
  return withContentPublication(library.dependencies.dataDirectory, async () => {
    await library.initialize()
    await library.sources.requireSelection(input.entryId, input.placementId, input.expectedEntryRevision, input.expectedPlacementRevision)
    const stored = await library.sources.requireEntry(input.entryId), placement = stored.placements.find(item => item.id === input.placementId && !item.deletedAt)
    if (!placement || placement.scope.kind !== 'local' || stored.entry.source.kind !== 'managed_file') throw new AnimationError('animation_managed_original_required', 'Choose an available managed original in the local library.')
    const original = await library.managed.resolve(stored.entry.source.fileId)
    if (!['image', 'video', 'audio'].includes(original.content.contentKind) || original.content.sizeBytes > 256 * 1024 ** 2) throw new AnimationError('animation_asset_invalid', 'Choose a supported image, video or audio original within the animation size limit.')
    const current = await animation.get(input.animationId)
    const base = current.revision === input.expectedRevision ? current.content : (await animation.versions(current.id)).find(version => version.revision === input.expectedRevision)?.content
    if (!base) throw new AnimationError('animation_revision_conflict', 'The selected animation source version is unavailable. Re-read it before importing.')
    const content = original.content, assetId = `animation-asset-${createHash('sha256').update(`${current.id}:${content.id}`).digest('hex').slice(0, 32)}`
    const next = parseAnimationContent({ ...base, assets: [...base.assets.filter(asset => asset.id !== assetId), { id: assetId, contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, name: content.originalName }] })
    await library.sources.requireSelection(input.entryId, input.placementId, input.expectedEntryRevision, input.expectedPlacementRevision)
    // The native SQLite save receipt protects acknowledgement loss; exact source
    // versions reconstruct the same request even after a newer human edit.
    return animation.save({ operationId: input.operationId, animationId: current.id, expectedRevision: input.expectedRevision, content: next,
      ...(editorId ? {editorId} : {}) })
  })
}
