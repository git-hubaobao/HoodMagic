import type { StoryboardStoreCalls } from './storyboard/StoryboardStoreContracts'
import type { CreativeStoreCalls } from '../creative/CreativeStore'
import type { AnimationStoreRequest } from '../animation/AnimationStore'
import type { ChatTextStoreCalls } from './chatText/ChatTextStoreContracts'
import type { ImportedResultSnapshot } from '../../shared/workbench/importedResults'
import type { TemplateStoreCalls } from './templates/TemplateStoreContracts'
import type { ChatAudioStoreCalls } from './chatAudio/ChatAudioStoreContracts'
import type { DirectorStoreCalls } from './director/DirectorStoreContracts'
import type { LibraryContentKind, LibraryEntry, LibraryFolderImpact, LibraryListQuery, LibraryMutation, LibraryMutationReceipt, LibraryPage, LibraryPlacement, LibraryScope, LibrarySourceRef } from '../../shared/workbench/libraryContracts'

/** Main/worker-only locators. These filesystem fields never cross the renderer bridge. */
export type ManagedWorkbenchContent = Readonly<{
  id: string; sha256: string; relativePath: string; mimeType: string; sizeBytes: number
  contentKind: LibraryContentKind; originalName: string; createdAt: string
}>
export type WorkbenchSourceProjection = Readonly<{
  /** Initial legacy migration only; later source refresh must not undo user classification. */
  creativeOutput?: boolean
  legacyPortrait?: boolean
  aliases?: readonly LibrarySourceRef[]
  source: LibrarySourceRef; contentKind: LibraryContentKind; title: string; createdAt: string
  metadata: Pick<LibraryEntry, 'availability' | 'mimeType' | 'sizeBytes' | 'width' | 'height' | 'durationMs' | 'previewUrl' | 'legacyRegistrationUnavailable'>
  placements: readonly { scope: LibraryScope; folderId?: string | null; cloudObject?: WorkbenchCloudObject }[]
  legacyGroup?: { id: string; name: string }
}>
export type WorkbenchCloudObject = Readonly<{
  connectionId: string; vendor: string; bucket: string; key: string; publicUrl: string; contentHash: string
}>
export type WorkbenchOperation = Readonly<{
  id: string
  kind: 'library_import' | 'library_upload' | 'library_item' | 'library_text' | 'library_selection' | 'project_import' | 'project_export' | 'canvas_template' | 'template_save' | 'template_import' | 'template_export' | 'director_render' | 'director_reference' | 'create_generation' | 'chat_audio_lyrics' | 'chat_audio_cover' | 'chat_audio_materialize' | 'chat_result_canvas_transfer' | 'storyboard_canvas_create' | 'storyboard_canvas_add' | 'storyboard_cover'
  fingerprint: string; state: string
  /** Authorized paths and private transaction data, never renderer-visible. */
  privateData: unknown; publicResult: unknown; revision: number; createdAt: string; updatedAt: string
}>
export type WorkbenchRoot = Readonly<{ ownerKind: 'library' | 'project' | 'template' | 'recovery' | 'scene' | 'operation' | 'storyboard' | 'storyboard_snapshot'; ownerId: string; contentId: string; referenceId: string }>
export type WorkbenchStoredEntry = Readonly<{ entry: LibraryEntry; placements: readonly (LibraryPlacement & { cloudObject?: WorkbenchCloudObject })[] }>
export type WorkbenchStoreCalls = CreativeStoreCalls & ChatTextStoreCalls & StoryboardStoreCalls & DirectorStoreCalls & ChatAudioStoreCalls & TemplateStoreCalls & {
  animationCall: { input: AnimationStoreRequest; result: unknown }
  putImportedSnapshots: { input: { operationId: string; snapshots: readonly ImportedResultSnapshot[] }; result: void }
  getImportedSnapshot: { input: { snapshotId: string; workflowId?: string; includePrepared?: boolean }; result: ImportedResultSnapshot | undefined }
  listImportedSnapshots: { input: { workflowId?: string; operationId?: string; cursor?: string; limit?: number; includePrepared?: boolean }; result: { items: readonly ImportedResultSnapshot[]; nextCursor?: string } }
  commitImportedPublication: { input: { operationId: string; expectedRevision: number; publicResult: { workspaceItemId: string; workflowId: string } }; result: WorkbenchOperation }
  discardPreparedImportedSnapshots: { input: { operationId: string }; result: number }
  list: { input: LibraryListQuery; result: LibraryPage }
  mutate: { input: LibraryMutation; result: LibraryMutationReceipt }
  folderImpact: { input: { folderId: string }; result: LibraryFolderImpact }
  libraryUsage: {input:{entryId:string;placementId:string};result:import('../../shared/workbench/libraryContracts').LibraryUsage}
  changeLibraryOriginal: {input:{request:import('../../shared/workbench/libraryContracts').LibraryChange; contentId:string};result:void}
  getEntry: { input: { entryId: string }; result: WorkbenchStoredEntry | undefined }
  findSource: { input: { source: LibrarySourceRef }; result: WorkbenchStoredEntry | undefined }
  syncSources: { input: { sources: readonly WorkbenchSourceProjection[] }; result: readonly WorkbenchStoredEntry[] }
  getManagedContent: { input: { id: string }; result: ManagedWorkbenchContent | undefined }
  putManagedContent: { input: { content: ManagedWorkbenchContent }; result: ManagedWorkbenchContent }
  beginOperation: { input: Omit<WorkbenchOperation, 'revision' | 'createdAt' | 'updatedAt'>; result: WorkbenchOperation }
  getOperation: { input: { id: string }; result: WorkbenchOperation | undefined }
  listOperations: { input: { kinds: readonly WorkbenchOperation['kind'][]; limit?: number; state?: string; cursor?: { updatedAt: string; id: string } }; result: readonly WorkbenchOperation[] }
  updateOperation: { input: { id: string; expectedRevision: number; state: string; privateData: unknown; publicResult: unknown }; result: WorkbenchOperation }
  getManagedRoot: { input: Pick<WorkbenchRoot, 'ownerKind' | 'ownerId' | 'referenceId'>; result: ManagedWorkbenchContent | undefined }
  retainContentRoot: { input: WorkbenchRoot; result: void }
  replaceRoots: { input: { ownerKind: WorkbenchRoot['ownerKind']; ownerId: string; roots: readonly Omit<WorkbenchRoot, 'ownerKind' | 'ownerId'>[] }; result: void }
  listManagedRoots: { input: Record<string, never>; result: readonly ManagedWorkbenchContent[] }
  publicUploadConsent: { input: { connectionId: string; endpointFingerprint: string; accept?: boolean }; result: boolean }
}
export type WorkbenchStoreMethod = keyof WorkbenchStoreCalls
export type WorkbenchStoreRequest<K extends WorkbenchStoreMethod = WorkbenchStoreMethod> = Readonly<{ type: K; input: WorkbenchStoreCalls[K]['input'] }>
export type AnyWorkbenchStoreRequest = { [K in WorkbenchStoreMethod]: WorkbenchStoreRequest<K> }[WorkbenchStoreMethod]
export type WorkbenchStoreResult<K extends WorkbenchStoreMethod> = WorkbenchStoreCalls[K]['result']
export interface WorkbenchStorePort {
  workbench<K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>): Promise<WorkbenchStoreResult<K>>
}
export const WORKBENCH_READ_METHODS: readonly WorkbenchStoreMethod[] = ['captureStoryboardPortable', 'getStoryboardPortableImport', 'listStoryboardBooks', 'getStoryboardBook', 'getStoryboardSheetWindow', 'listStoryboardCellVersions', 'listStoryboardCheckpoints', 'getStoryboardViewPreferences', 'getStoryboardCell', 'getStoryboardVersion', 'getStoryboardGenerationRecord', 'listStoryboardGenerationRecords', 'getStoryboardCommandReceipt', 'getStoryboardCommandProof', 'getStoryboardShotSnapshot', 'list', 'folderImpact', 'libraryUsage', 'getEntry', 'findSource', 'getManagedContent', 'getManagedRoot', 'getOperation', 'listOperations', 'listManagedRoots', 'getImportedSnapshot', 'listImportedSnapshots', 'templateList', 'templateGet', 'templateVersion', 'templateVersions', 'templateFolderImpact', 'templateLegacyIds', 'templateReceipt', 'templateCapturePrompts', 'chatAudioState', 'chatAudioAcceptance', 'chatAudioMessages', 'chatAudioMessage', 'chatAudioAttempts', 'chatAudioScopes', 'getDirectorOutput', 'listDirectorScenes', 'getDirectorScene', 'listDirectorRecoveries', 'listDirectorVersions']
