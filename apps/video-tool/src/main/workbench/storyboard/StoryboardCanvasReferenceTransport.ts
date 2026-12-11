import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { resolveGenerationCatalogCapabilityForIdentity } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { uploadManagedMedia } from '../../videos/videoOperationSourceTransport'
import { storyboardIdentity, StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { VideoReferencePreparationError } from '../../videos/VideoReferencePreparationError'
import type { StoryboardCompiledShot } from './StoryboardShotCompiler'
import type { FrozenCanvasStoryboardReference } from './StoryboardCanvasReferenceOriginals'

export type StoryboardCanvasReferenceRequest = Readonly<{
  snapshotId: string; bookId: string; rowId: string; contentId: string; sha256: string; workflowId: string; nodeId: string; modelConfigId: string; signal?: AbortSignal
}>
/** Execution-only transport. Preview and compilation never invoke this resolver. */
export function createStoryboardCanvasReferenceTransport(d: {
  store: WorkbenchStorePort; library: WorkbenchLibraryService
  storage: Pick<ObjectStorageService, 'uploadFile'> & Partial<Pick<ObjectStorageService, 'headObject'>>
  readData(): Promise<VideoToolData>; catalog(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
}) {
  return async (input: StoryboardCanvasReferenceRequest) => {
    input.signal?.throwIfAborted()
    const snapshotId = storyboardIdentity(input.snapshotId), contentId = storyboardIdentity(input.contentId)
    if (!/^[a-f0-9]{64}$/.test(input.sha256)) throw new StoryboardInputError('storyboard_reference_missing', 'The original identity is invalid.')
    const record = await d.store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId } })
    const snapshot = record?.snapshot as { canvasOwner?: { workflowId: string; nodeId: string; modelConfigId: string }; compiled?: StoryboardCompiledShot; canvasReferences?: readonly FrozenCanvasStoryboardReference[] } | undefined
    if (!record || record.bookId !== input.bookId || record.rowId !== input.rowId || !snapshot?.compiled || snapshot.canvasOwner?.workflowId !== input.workflowId ||
        snapshot.canvasOwner.nodeId !== input.nodeId || snapshot.canvasOwner.modelConfigId !== input.modelConfigId ||
        !record.contentIds.includes(contentId)) throw new StoryboardInputError('storyboard_owner_invalid', 'The accepted shot does not authorize this original.')
    const reference = [...snapshot.compiled.references,...snapshot.canvasReferences ?? []].find(item => item.original.contentId === contentId && item.original.sha256 === input.sha256)
    if (!reference) throw new StoryboardInputError('storyboard_reference_missing', 'The accepted original identity does not match.')
    const catalog = await d.catalog(), model = catalog.mediaModelConfigs.find(item => item.id === input.modelConfigId && item.mediaKind === 'video')
    const connection = model && catalog.providerConnections.find(item => item.id === model.providerConnectionId)
    const capability = model && connection && resolveGenerationCatalogCapabilityForIdentity({ mediaKind: 'video', modelConfigId: model.id, modelId: model.upstreamModel, providerId: connection.providerProfileId }, catalog)
    if (!model || !capability?.acceptedInputMediaKinds.includes(reference.original.mediaKind)) throw new StoryboardInputError('storyboard_model_unavailable', 'The selected model cannot consume this original.')
    const original = await d.library.managed.resolve(contentId).catch((error: unknown) => {
      // Keep cancellation/unknown failures intact. Only known local-original
      // failures become closed diagnostics before the host can expose raw paths.
      input.signal?.throwIfAborted()
      if (error instanceof WorkbenchInputError) {
        if (error.code === 'content_missing') throw new VideoReferencePreparationError('video_reference_original_unreadable')
        if (error.code === 'content_integrity_failed') throw new VideoReferencePreparationError('video_reference_source_changed')
      }
      if (error instanceof Error && ['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'EISDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw new VideoReferencePreparationError('video_reference_original_unreadable')
      throw error
    })
    if (original.content.sha256 !== input.sha256 || original.content.contentKind !== reference.original.mediaKind || original.content.sizeBytes !== reference.original.sizeBytes) throw new StoryboardInputError('storyboard_reference_missing', 'The managed original changed.')
    input.signal?.throwIfAborted()
    const resolved = await uploadManagedMedia(d.storage, original.filePath, reference.original.mediaKind === 'image' ? 'Image' : reference.original.mediaKind === 'audio' ? 'Audio' : 'Video', await d.readData(), true, model.adapterId === 'google.video')
    input.signal?.throwIfAborted()
    if (resolved.contentHash !== input.sha256 || resolved.facts.sizeBytes !== reference.original.sizeBytes) throw new StoryboardInputError('storyboard_reference_missing', 'The transported original changed.')
    return { ...resolved, mediaFacts: resolved.facts, mediaKind: reference.original.mediaKind, contentIdentity: 'sha256:' + input.sha256 }
  }
}
