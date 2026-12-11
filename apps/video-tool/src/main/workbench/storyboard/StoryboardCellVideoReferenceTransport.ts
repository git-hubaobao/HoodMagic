import type { GenerationRun } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import type { CanonicalVideoGenerationReference, ResolvedVideoGenerationReference } from '../../features/generation/video/VideoGenerationReferences'
import { parseVideoInputReference } from '../../features/generation/video/VideoGenerationInputReferences'
import { uploadManagedMedia } from '../../videos/videoOperationSourceTransport'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { assertStoryboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'
import type { StoryboardPreparedInvocation } from './StoryboardCellGenerationService'

type CellReference = Extract<CanonicalVideoGenerationReference, { kind: 'storyboard_cell_content' }>
type Dependencies = Readonly<{
  store: WorkbenchStorePort
  library: WorkbenchLibraryService
  storage: Pick<ObjectStorageService, 'uploadFile'> & Partial<Pick<ObjectStorageService, 'headObject'>>
  readData(): Promise<VideoToolData>
  getRun(runId: string): Promise<GenerationRun | undefined>
  resolveVideoBinding(modelConfigId: string): Promise<MainOnlyResolvedProviderRuntimeBinding>
}>

/** Execution-only access to the originals frozen by a durable cell invocation.
 * A cell does not acquire authority from a Canvas node, a preview URL, or a live selection.
 */
export function createStoryboardCellVideoReferenceTransport(d: Dependencies) {
  return async (input: { workflowId: string; runId: string; modelConfigId: string; reference: CellReference; signal?: AbortSignal }): Promise<ResolvedVideoGenerationReference> => {
    input.signal?.throwIfAborted()
    const reference = parseVideoInputReference(input.reference)
    const run = await d.getRun(input.runId), owner = run?.owner
    if (!reference || reference.kind !== 'storyboard_cell_content' || !run || owner?.kind !== 'storyboard' ||
      run.id !== input.runId || run.mediaKind !== 'video' || run.workflowId !== input.workflowId || run.nodeId !== owner.cellId ||
      run.configurationSnapshot.modelConfigId !== input.modelConfigId || reference.bookId !== owner.bookId ||
      reference.rowId !== owner.rowId || reference.columnId !== owner.columnId || reference.cellId !== owner.cellId)
      throw new StoryboardInputError('storyboard_owner_invalid', 'This video invocation does not authorize the requested original.')
    const validation = await new StoryboardGenerationOwnerGuard(d.store, d.resolveVideoBinding).validateRun(run)
    if (!validation.ok) throw new StoryboardInputError('storyboard_owner_invalid', 'The accepted cell invocation could not be verified.')
    const record = await d.store.workbench({ type: 'getStoryboardGenerationRecord', input: {
      commandId: run.commandId, target: { bookId: owner.bookId, rowId: owner.rowId, columnId: owner.columnId, cellId: owner.cellId },
    } })
    const frozen = record?.frozenInput as StoryboardPreparedInvocation | undefined
    const references = frozen?.inputSnapshot.references
    if (!record || record.executionScopeId !== run.workflowId || record.view.runId && record.view.runId !== run.id ||
      !frozen?.contentIds.includes(reference.contentId) || !Array.isArray(references) ||
      !references.some(candidate => canonicalWorkbenchJson(candidate) === canonicalWorkbenchJson(reference)))
      throw new StoryboardInputError('storyboard_owner_invalid', 'The original is absent from the accepted cell recipe.')
    await d.library.initialize()
    const original = await d.library.managed.resolve(reference.contentId)
    if (original.content.sha256 !== reference.contentHash || original.content.contentKind !== reference.mediaKind ||
      original.content.sizeBytes !== reference.sizeBytes)
      throw new StoryboardInputError('storyboard_reference_missing', 'The accepted original identity changed.')
    const binding = await d.resolveVideoBinding(input.modelConfigId)
    assertStoryboardVideoBindingIdentity(frozen.videoBindingIdentity, binding)
    input.signal?.throwIfAborted()
    const resolved = await uploadManagedMedia(d.storage, original.filePath,
      reference.mediaKind === 'image' ? 'Image' : reference.mediaKind === 'video' ? 'Video' : 'Audio',
      await d.readData(), true, binding.adapterId === 'google.video')
    input.signal?.throwIfAborted()
    if (resolved.contentHash !== reference.contentHash || resolved.facts.sizeBytes !== reference.sizeBytes)
      throw new StoryboardInputError('storyboard_reference_missing', 'The transported original differs from the accepted bytes.')
    return { kind: 'storyboard_cell_content', origin: 'storyboard', bookId: owner.bookId, rowId: owner.rowId,
      columnId: owner.columnId, cellId: owner.cellId, contentId: reference.contentId, runId: run.id,
      commandId: run.commandId, workflowId: run.workflowId, contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash, mediaKind: reference.mediaKind, sizeBytes: reference.sizeBytes,
      mediaFacts: resolved.facts, availability: 'available', url: resolved.url }
  }
}
