export const LIBRARY_CONTENT_KINDS = ['text', 'image', 'video', 'audio', 'file'] as const
export type LibraryContentKind = typeof LIBRARY_CONTENT_KINDS[number]
export type LibraryCategory = 'all' | 'text' | 'image' | 'video' | 'audio' | 'other'
export type LibraryScope = Readonly<{ kind: 'local' } | { kind: 'cloud'; connectionId: string }>
export type LibrarySourceRef = Readonly<
  | { kind: 'legacy_asset'; assetId: string }
  | { kind: 'text_item'; textItemId: string }
  | { kind: 'generation_artifact'; artifactId: string }
  | { kind: 'legacy_image_artifact'; artifactId: string }
  | { kind: 'legacy_video_task'; taskId: string }
  | { kind: 'imported_result'; snapshotId: string; outputId: string }
  | { kind: 'managed_file'; fileId: string }
  | { kind: 'creative_text'; fileId: string }
  | { kind: 'director_export'; exportId: string }
>
export type LibraryPreviewStatus = 'ready' | 'unsupported' | 'failed' | 'missing' | 'unverified' | 'unreadable' | 'remote' | 'remote-unavailable'
export type LibraryEntry = Readonly<{
  categories?: readonly 'portrait'[]
  legacyRegistrationUnavailable?: boolean
  id: string; contentKind: LibraryContentKind; source: LibrarySourceRef; title: string
  revision: number; createdAt: string; updatedAt: string
  mimeType?: string; sizeBytes?: number; width?: number; height?: number; durationMs?: number; previewUrl?: string
  /** Ephemeral Main projection: original checks and derived thumbnails are independent. */
  thumbnailUrl?: string | undefined; previewState?: LibraryPreviewStatus
  /** Ephemeral Main projection from an actual original file or registered object key, never the display title. */
  originalFileExtension?: string | undefined
  /** Ephemeral source provenance, separate from the placement's current storage scope. */
  recordedOrigin?: 'local' | 'cloud' | undefined
  availability: 'available' | 'missing' | 'remote' | 'unknown'
}>
export type LibraryPlacement = Readonly<{
  id: string; entryId: string; scope: LibraryScope; folderId: string | null; revision: number; deletedAt?: string
}>
export type LibraryFolder = Readonly<{
  id: string; name: string; scope: LibraryScope; parentId: string | null; position: number; revision: number
}>
export type LibraryListQuery = Readonly<{
  collection?: 'portrait' | 'outputs'
  scope: LibraryScope; category?: LibraryCategory; folderId?: string | null; recursive?: boolean
  search?: string; trash?: boolean; cursor?: string; limit?: number
}>
export type LibraryPage = Readonly<{
  items: readonly { entry: LibraryEntry; placement: LibraryPlacement }[]; folders: readonly LibraryFolder[]
  total: number; nextCursor?: string; revision: number; scope: LibraryScope; searchScope: 'known-library'
}>
export type LibraryMutation = Readonly<{ operationId: string } & (
  | { type: 'set_entry_category'; entryId: string; expectedRevision: number; category: 'portrait'; included: boolean }
  | { type: 'rename_entry'; entryId: string; expectedRevision: number; title: string }
  | { type: 'create_folder'; scope: LibraryScope; parentId: string | null; name: string }
  | { type: 'rename_folder'; folderId: string; expectedRevision: number; name: string }
  | { type: 'move_folder'; folderId: string; expectedRevision: number; parentId: string | null; position: number }
  | { type: 'delete_folder'; folderId: string; expectedRevision: number; mode: 'empty_only' | 'move_to_root' | 'trash_contents'; confirmedPlacementCount: number; expectedImpactFingerprint: string }
  | { type: 'move_placements'; placementIds: readonly string[]; expectedRevisions: readonly number[]; folderId: string | null }
  | { type: 'trash_placements' | 'restore_placements'; placementIds: readonly string[]; expectedRevisions: readonly number[] }
)>
export type LibraryMutationReceipt = Readonly<{ operationId: string; revision: number; folderId?: string; changedPlacementIds: readonly string[] }>
export type LibraryFolderImpact = Readonly<{ folderId: string; revision: number; childFolderCount: number; placementCount: number; activePlacementCount: number; fingerprint: string }>
export type LibraryPreview = Readonly<{
  entry: LibraryEntry; kind: LibraryContentKind; text?: string; format?: 'plain' | 'markdown'; mediaUrl?: string
  previewError?: 'size-limit' | 'content-mismatch'
  warning?: 'remote-content' | 'missing-content' | 'download-only' | 'unreadable-content' | 'preview-unavailable' | 'remote-unavailable'
}>
export type LibraryImportItemState = 'queued' | 'preparing' | 'uploading' | 'registering' | 'succeeded' | 'failed' | 'cancelled' | 'not_started'
export type LibraryImportItem = Readonly<{
  id: string; name: string; state: LibraryImportItemState; progress?: number; entryId?: string
  /** Exact local receipt for an importer that immediately adopts this original into an editor. */
  placementId?: string; entryRevision?: number
  reusedExisting?: boolean; errorCode?: string; retryable?: boolean
  reason?: 'paused' | 'batch_limit' | 'source_unavailable' | 'interrupted'
}>
export type LibraryImportBatch = Readonly<{
  category?: 'portrait'
  id: string; scope: LibraryScope; folderId: string | null
  state: 'running' | 'completed' | 'partial' | 'cancelled' | 'interrupted'
  items: readonly LibraryImportItem[]; createdAt: string; updatedAt: string; cancelRequested: boolean
}>
export type LibraryImportTarget = Readonly<{ scope: LibraryScope; folderId: string | null; category?: 'portrait' }>
export type LibraryImportRequest = Readonly<{ operationId: string; target: LibraryImportTarget; source: { kind: 'native_picker' } }>
export type LibraryConnectionSummary = Readonly<{ id: string; name: string; bucket: string; enabled: boolean; archived: boolean }>
export type LibraryRuntimeStatus = Readonly<{ project?: { id: string; title: string }; connections: readonly LibraryConnectionSummary[]; interruptedBatchCount: number; publicationWarnings: number; searchScope: 'known-library' }>
export type LibraryUsage = Readonly<{
  selection: LibraryOriginalSelection
  locations: readonly {kind:string; ownerId:string; referenceId:string}[]
  writable: boolean
  fingerprint: string
}>
export type LibraryChange = Readonly<LibraryOriginalSelection & {fingerprint:string; action:'replace'|'relink'}>
export type LibraryOriginalSelection = Readonly<{ entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision: number }>
export type LibraryImportFilesRequest = Readonly<{ operationId: string; target: LibraryImportTarget }>
export type CreateLibraryTextRequest = Readonly<{ operationId: string; title: string; content: string; format: 'plain' | 'markdown'; folderId: string | null; copiedFromEntryId?: string }>
export type WorkbenchLibraryApi = import('../canvasPlugins').CanvasPluginApi & Readonly<{
  classifyWorkbenchAsset(request: { assetId: string; category: 'portrait' }): Promise<void>
  getWorkbenchLibraryStatus(): Promise<LibraryRuntimeStatus>
  importWorkbenchFiles(request: LibraryImportFilesRequest, files: readonly File[]): Promise<LibraryImportBatch | undefined>
  copyWorkbenchLibrary(entryId: string, placementId: string): Promise<{ kind: 'text' | 'link'; value: string }>
  listWorkbenchLibrary(query: LibraryListQuery): Promise<LibraryPage>
  prepareWorkbenchLibraryAsset(request: LibraryOriginalSelection): Promise<import('@hoodmagic/video-core').AssetItem>
  mutateWorkbenchLibrary(mutation: LibraryMutation): Promise<LibraryMutationReceipt>
  getWorkbenchFolderImpact(folderId: string): Promise<LibraryFolderImpact>
  inspectLibraryUsage(entryId:string,placementId:string):Promise<LibraryUsage>
  changeLibraryOriginal(input:LibraryChange):Promise<{cancelled:boolean}>
  previewWorkbenchLibrary(entryId: string, placementId: string): Promise<LibraryPreview>
  exportWorkbenchLibrary(entryId: string, placementId: string): Promise<{ cancelled: boolean }>
  createWorkbenchText(request: CreateLibraryTextRequest): Promise<LibraryEntry>
  importWorkbenchLibrary(request: LibraryImportRequest): Promise<LibraryImportBatch | undefined>
  listWorkbenchImports(): Promise<readonly LibraryImportBatch[]>
  cancelWorkbenchImport(batchId: string): Promise<LibraryImportBatch>
  retryWorkbenchImport(batchId: string): Promise<LibraryImportBatch>
  uploadWorkbenchLibrary(request: { operationId: string; entryIds: readonly string[]; connectionId: string; folderId: string | null }): Promise<LibraryImportBatch>
  onWorkbenchLibraryChanged(callback: () => void): () => void
}>
