/** Safe document DTOs. Original locators, credentials and supplier payloads stay in Main. */
export const STORYBOARD_SCHEMA_VERSION = 1 as const
export const STORYBOARD_COLUMN_KINDS = ['text', 'image', 'audio', 'video', 'motion', 'select', 'number', 'boolean', 'model', 'mode', 'parameter', 'linked_outputs'] as const
export type StoryboardColumnKind = typeof STORYBOARD_COLUMN_KINDS[number]
export const STORYBOARD_PROMPT_ROLES = ['style', 'visual', 'action', 'composition', 'camera', 'dialogue', 'sound', 'additional',
  'storyboard_visual', 'storyboard_video', 'shot_size', 'lighting_mood', 'subject_prompt', 'scene_prompt'] as const
export type StoryboardPromptRole = typeof STORYBOARD_PROMPT_ROLES[number]
export const STORYBOARD_REFERENCE_ROLES = ['first_frame', 'last_frame', 'reference_image', 'subject', 'scene', 'style', 'reference_video', 'reference_audio', 'postproduction'] as const
export type StoryboardReferenceRole = typeof STORYBOARD_REFERENCE_ROLES[number]
/** Cell drafts express these operations with explicit adopted slots and scalar controls. */
export const STORYBOARD_CELL_VIDEO_MODES = ['reference'] as const
export type StoryboardCellVideoMode = typeof STORYBOARD_CELL_VIDEO_MODES[number]
export const STORYBOARD_PARAMETER_KEYS = ['modelConfigId', 'mode', 'aspectRatio', 'resolution', 'durationSeconds', 'generateAudio', 'seed'] as const
export type StoryboardParameterKey = typeof STORYBOARD_PARAMETER_KEYS[number]
export type StoryboardScalar = string | number | boolean | null
export type StoryboardInheritedValue = Readonly<{ mode: 'inherit' } | { mode: 'value'; value: StoryboardScalar } | { mode: 'disabled' }>
export type StoryboardColumnBinding = Readonly<
  | { kind: 'record_only' | 'postproduction' | 'linked_outputs' }
  | { kind: 'prompt'; role: StoryboardPromptRole; semanticOrder: number }
  | { kind: 'parameter'; parameterKey: StoryboardParameterKey }
  | { kind: 'reference'; role: StoryboardReferenceRole; semanticOrder: number }
>
export type StoryboardCellAddress = Readonly<{ bookId: string; rowId: string; columnId: string; cellId: string }>
export type StoryboardMediaSlot = Readonly<{
  slotId: string; selectedVersionId?: string; role: StoryboardReferenceRole; order: number; includedInVideoInput: boolean
}>
export type StoryboardCellValue = Readonly<
  | { kind: 'empty' }
  | { kind: 'text'; text: string }
  | { kind: 'media'; slots: readonly StoryboardMediaSlot[] }
  | { kind: 'motion'; text: string; slots: readonly StoryboardMediaSlot[] }
  | { kind: 'scalar'; value: StoryboardScalar }
  | { kind: 'inherited'; value: StoryboardInheritedValue }
>
export type StoryboardDraftReference = Readonly<{
  referenceId: string; order: number; role?: StoryboardReferenceRole
  source: Readonly<
    | { kind: 'managed'; contentId: string; mediaKind: 'image' | 'video' | 'audio'; name: string }
    | { kind: 'library'; contentId: string; mediaKind: 'image' | 'video' | 'audio'; name: string; entryId: string; placementId: string }
    | { kind: 'storyboard_media'; cellId: string; slotId: string }
    | { kind: 'storyboard_context'; cellId: string }
    | { kind: 'document'; contentId: string; textContentId: string; name: string }
  >
}>
export type StoryboardCellDraft = Readonly<{
  prompt: string; modelConfigId?: string; mode?: string
  /** An intentionally blank prompt overrides the paired reference default. */
  promptCleared?: boolean
  parameters: Readonly<Record<string, StoryboardScalar | readonly import('@hoodmagic/video-core').OfficialRegistrationReference[]>>
  contextSelections: readonly string[]
  mediaSelections: readonly string[]
  /** Explicit inputs owned by this cell draft, independent from adopted cell contents. */
  references?: readonly StoryboardDraftReference[]
  imageAdvancedOptions?: import('@hoodmagic/video-core').WorkflowImageAdvancedOptions
  audioContent?: NonNullable<import('@hoodmagic/video-core').WorkflowAudioGenerationNode['data']['audioContent']>
  audioParameterState?: import('@hoodmagic/video-core').WorkflowAudioParameterState
  audioModeDrafts?: import('@hoodmagic/video-core').WorkflowAudioGenerationNode['data']['audioModeDrafts']
}>
export type StoryboardDefaults = Readonly<{
  configuration: Readonly<Partial<Record<StoryboardParameterKey, StoryboardScalar>>>
  textModelConfigId?: string; imageModelConfigId?: string; audioModelConfigId?: string
}>
export type StoryboardBook = Readonly<{
  bookId: string; title: string; schemaVersion: 1; revision: number; structureRevision: number; defaultsRevision: number
  defaults: StoryboardDefaults; globalContext: string; createdAt: string; updatedAt: string; deletedAt?: string
}>
export type StoryboardColumn = Readonly<{
  columnId: string; bookId: string; kind: StoryboardColumnKind; binding: StoryboardColumnBinding
  title: string; revision: number; options: readonly string[]; generationDefaults: StoryboardCellDraft; deletedAt?: string
}>
export type StoryboardRow = Readonly<{
  rowId: string; bookId: string; orderKey: number; shotNumber: string; title: string; revision: number; deletedAt?: string
}>
export type StoryboardCell = StoryboardCellAddress & Readonly<{
  value: StoryboardCellValue; currentValueVersionId?: string; valueRevision: number
  draft: StoryboardCellDraft; draftRevision: number; revision: number
}>
export type StoryboardMediaSource = Readonly<{
  contentId: string; mediaKind: 'image' | 'video' | 'audio'; name: string
  availability: 'available' | 'missing' | 'pending'; previewUrl?: string
  width?: number; height?: number; durationMs?: number
  sourceRunId?: string; sourceArtifactId?: string
  director?: Readonly<{ exportId: string; sceneId: string; sceneRevision: number; shotId: string; cameraId: string }>
}>
export type StoryboardCellVersion = Readonly<{
  versionId: string; cellId: string; origin: 'manual' | 'import' | 'generation' | 'restore'
  value?: StoryboardCellValue; text?: string; mediaSource?: StoryboardMediaSource
  createdAt: string; sourceRunId?: string; sourceArtifactId?: string; frozenInputId?: string; foreignHistory?: boolean
}>
export type StoryboardViewPreferences = Readonly<{
  columns: readonly Readonly<{ columnId: string; width: number; hidden: boolean }>[]
  rowHeights?: Readonly<Record<string, number>>
  rowHeight: 'compact' | 'media'; search: string; sort: 'manual' | 'shot_ascending' | 'shot_descending'
}>
export type StoryboardDocument = Readonly<{
  migrationDiagnostic?: StoryboardDiagnostic
  book: StoryboardBook; columns: readonly StoryboardColumn[]; rows: readonly StoryboardRow[]; cells: readonly StoryboardCell[]
}>
export type StoryboardBookSummary = StoryboardBook & Readonly<{ rowCount: number; cover?: StoryboardMediaSource }>
export type StoryboardBookQuery = Readonly<{ search?: string; trash?: boolean; offset?: number; limit?: number }>
export type StoryboardBookPage = Readonly<{ items: readonly StoryboardBookSummary[]; total: number }>
export type StoryboardWriteGuard = Readonly<{
  bookRevision?: number
  structureRevision?: number; defaultsRevision?: number
  cells?: readonly Readonly<{ cellId: string; expectedValueRevision?: number; expectedDraftRevision?: number }>[]
  rows?: readonly Readonly<{ rowId: string; expectedRevision: number }>[]
}>
export type StoryboardColumnDefinition = Readonly<{
  title: string; kind: StoryboardColumnKind; binding: StoryboardColumnBinding; options: readonly string[]
}>
export type StoryboardOperation = Readonly<
  | { kind: 'setCellValue'; cellId: string; value: StoryboardCellValue }
  | { kind: 'setCameraMotionText'; cellId: string; text: string }
  | { kind: 'saveCellDraft'; cellId: string; draft: StoryboardCellDraft }
  | { kind: 'setColumnGenerationDefaults'; columnId: string; draft: StoryboardCellDraft }
  | { kind: 'batchSetValues'; values: readonly Readonly<{ cellId: string; value: StoryboardCellValue }>[] }
  | { kind: 'insertRows'; count: number; afterRowId?: string }
  | { kind: 'copyRows'; rowIds: readonly string[] }
  | { kind: 'moveRows'; rowIds: readonly string[] }
  | { kind: 'deleteRows' | 'restoreRows'; rowIds: readonly string[] }
  | { kind: 'renameRow'; rowId: string; title: string; shotNumber: string }
  | { kind: 'insertColumn'; column: StoryboardColumnDefinition }
  | { kind: 'updateColumn'; columnId: string; column: StoryboardColumnDefinition; preserveIncompatible: boolean }
  | { kind: 'deleteColumn' | 'restoreColumn'; columnId: string }
  | { kind: 'setDefaults'; defaults: StoryboardDefaults; globalContext: string }
  | { kind: 'renameBook'; title: string }
  | { kind: 'adoptCellVersion'; cellId: string; versionId: string; slotId?: string }
>
export type StoryboardCommandEnvelope = Readonly<{
  commandId: string; clientId: string; bookId: string; guard: StoryboardWriteGuard; operation: StoryboardOperation
}>
export type StoryboardChangedEvent = Readonly<{
  bookId: string; sequence: number; operationId: string; changedRowIds: readonly string[]
  changedColumnIds: readonly string[]; changedCellIds: readonly string[]; structureChanged: boolean; effectiveInputsMayHaveChanged: boolean
  /** Present only when the event proves a pure book-default edit. Absence requires conservative invalidation. */
  defaultChanges?: Readonly<{ configurationKeys: readonly StoryboardParameterKey[]; globalContextChanged: boolean }>
  /** Main-only enrichment from the current reverse dependency index; storage never fills this. */
  affectedCanvasTargets?: readonly Readonly<{ workflowId: string; nodeId: string }>[]
}>
export type StoryboardCommandReceipt = Readonly<{ commandId: string; bookId: string; sequence: number; event: StoryboardChangedEvent }>
export type StoryboardCheckpoint = Readonly<{ checkpointId: string; bookId: string; title: string; createdAt: string; sequence: number }>
export type StoryboardDiagnostic = Readonly<{
  code: string; message: string; severity: 'error' | 'warning'; bookId: string; rowId?: string; columnId?: string; cellId?: string
}>
export type StoryboardShotPreview = Readonly<{
  /** Imported retained recipes require an explicit current-local-model choice; not execution authority. */
  requiresModelRebind?: boolean
  /** Automatically appended ordinary Canvas text context, projected for the same prompt editor. */
  contextPrompt?: string
  bookId: string; rowId: string; state: 'unconfigured' | 'missing' | 'incompatible' | 'preparing' | 'ready'
  prompt: string; segments: readonly Readonly<{ columnId: string; role: StoryboardPromptRole; text: string }>[]
  configuration: Readonly<Partial<Record<StoryboardParameterKey, StoryboardScalar>>>
  references: readonly Readonly<{ cellId: string; slotId: string; versionId: string; role: StoryboardReferenceRole; order: number; source: StoryboardMediaSource }>[]
  diagnostics: readonly StoryboardDiagnostic[]; contextToken: string; semanticHash: string
}>
export type StoryboardGenerationRequest = Readonly<{
  commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; expectedDraftRevision: number; expectedContextToken: string
  /** Explicit Main-only cover preparation selection; never a provider feature ID. */
  coverPreparationOperationId?: string
}>
export type StoryboardCoverRequest = Readonly<{ operationId: string; target: StoryboardCellAddress; expectedDraftRevision: number }>
export type StoryboardCoverResult = Readonly<{ operationId: string; target: StoryboardCellAddress; draftRevision: number; state: 'ready'; lyrics?: string }>
export type StoryboardGenerationView = Readonly<{
  /** Durable cell projection order, independent of event arrival or wall time. */
  projectionRevision?: number
  activeCommandId?: string | null
  activeRunId?: string | null

  execution?: import('@hoodmagic/generation-core').GenerationExecutionActions
  textDiagnostic?: import('@hoodmagic/generation-core').GenerationTextDiagnostic
  /** Incomplete visible text for this immutable task; never an adoptable version. */
  partialText?: string
  commandId: string; target: StoryboardCellAddress; runId?: string
  state: 'preparing' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'submission_unknown' | 'materialization_pending'
  versionIds: readonly string[]; errorCode?: string
  /** Result is saved in this cell's history because a later edit owns its body or inputs. */
  adoptionBlocked?: boolean
  /** Main-derived local result recovery capability, never permission to generate again. */
  recoveryAvailable?: boolean
}>
export type StoryboardApi = Readonly<{
  prepareStoryboardCover(request: StoryboardCoverRequest): Promise<StoryboardCoverResult>
  exportStoryboardExcel(request: { bookId: string; rowIds?: readonly string[]; columnOrder?: readonly string[] }): Promise<{ status: 'cancelled' } | { status: 'exported'; filePath: string; mediaDirectoryPath?: string; warnings: readonly string[]; rowCount: number; columnCount: number }>
  createStoryboardOnCanvas(request: import('./canvasStoryboardCreationContracts').CreateStoryboardOnCanvasRequest): Promise<import('./canvasStoryboardCreationContracts').StoryboardCanvasCreationReceipt>
  importStoryboardPackage(request: { commandId: string }): Promise<{ bookIds: readonly string[] } | undefined>
  exportStoryboardPackage(request: { commandId: string; bookId: string; includeHistory: boolean }): Promise<{ exported: true } | undefined>
  listCanvasStoryboardSnapshots(request: { workflowId: string; nodeId: string }): Promise<readonly Readonly<{ snapshotId: string; bookId: string; rowId: string; semanticHash: string; createdAt: string; promptSummary: string }>[]>
  previewCanvasStoryboardInput(request: { workflowId: string; nodeId: string }): Promise<StoryboardShotPreview>
  getStoryboardCellPreviews(target: StoryboardCellAddress): Promise<readonly Readonly<{ slotId: string; versionId: string; source: StoryboardMediaSource }>[]>
  addStoryboardToCanvas(request: { commandId: string; expectedBookRevision?: number; bookId: string; workspaceItemId: string; expectedGraphRevision: number; rowIds?: readonly string[]; createVideoNodes?: boolean }): Promise<{ workflowId: string; workspaceItemId: string; nodeId: string; graphRevision: number; createdVideoNodeIds: readonly string[] }>
  detachStoryboardInput(request: { commandId: string; workflowId: string; nodeId: string; expectedGraphRevision: number; mode: 'restore_local' | 'retain_effective'; snapshotId?: string }): Promise<{ workflowId: string; graphRevision: number }>
  listStoryboardBooks(query: StoryboardBookQuery): Promise<StoryboardBookPage>
  getStoryboardBook(bookId: string): Promise<StoryboardDocument>
  createStoryboardBook(request: { commandId: string; title: string }): Promise<StoryboardDocument>
  duplicateStoryboardBook(request: { commandId: string; bookId: string; title: string }): Promise<StoryboardDocument>
  trashStoryboardBook(request: { commandId: string; bookId: string; expectedRevision: number; restore: boolean }): Promise<StoryboardBook>
  /** Removes current editable content from the catalog; immutable generation evidence and shared originals remain retained. */
  purgeStoryboardBook(request: { commandId: string; bookId: string; expectedRevision: number }): Promise<{ bookId: string; deleted: true; preservedGenerationHistory: boolean }>
  applyStoryboardCommand(request: StoryboardCommandEnvelope): Promise<StoryboardCommandReceipt>
  getStoryboardSheetWindow(request: { bookId: string; offset: number; limit: number; sequence?: number }): Promise<StoryboardDocument>
  listStoryboardCellVersions(request: StoryboardCellAddress): Promise<readonly StoryboardCellVersion[]>
  undoStoryboardCommand(request: { commandId: string; bookId: string; targetCommandId: string }): Promise<StoryboardCommandReceipt>
  redoStoryboardCommand(request: { commandId: string; bookId: string; targetCommandId: string }): Promise<StoryboardCommandReceipt>
  listStoryboardCheckpoints(bookId: string): Promise<readonly StoryboardCheckpoint[]>
  restoreStoryboardCheckpoint(request: { commandId: string; bookId: string; checkpointId: string; expectedRevision: number }): Promise<StoryboardCommandReceipt>
  getStoryboardViewPreferences(request: { bookId: string; hostId: string }): Promise<StoryboardViewPreferences>
  saveStoryboardViewPreferences(request: { bookId: string; hostId: string; preferences: StoryboardViewPreferences }): Promise<void>
  previewStoryboardShot(request: { bookId: string; rowId: string; overrides?: import('@hoodmagic/video-core').WorkflowStoryboardOverrides }): Promise<StoryboardShotPreview>
  previewStoryboardCellGeneration(target: StoryboardCellAddress): Promise<{ contextToken: string; diagnostics: readonly StoryboardDiagnostic[] }>
  previewStoryboardVersionRetry(request: { target: StoryboardCellAddress; versionId: string }): Promise<{ sourceRunId: string; mediaKind: 'text' | 'image' | 'audio' | 'video'; promptSummary: string; contextToken: string; diagnostics: readonly StoryboardDiagnostic[] }>
  retryStoryboardCellVersion(request: StoryboardGenerationRequest & { versionId: string }): Promise<StoryboardGenerationView>
  startStoryboardCellGeneration(request: StoryboardGenerationRequest): Promise<StoryboardGenerationView>
  listStoryboardBookGenerations(request: { bookId: string }): Promise<readonly StoryboardGenerationView[]>
  listStoryboardCellGenerations(target: StoryboardCellAddress): Promise<readonly StoryboardGenerationView[]>
  getStoryboardGeneration(request: { commandId: string; target: StoryboardCellAddress }): Promise<StoryboardGenerationView | undefined>
  cancelStoryboardGeneration(request: { commandId: string; target: StoryboardCellAddress }): Promise<StoryboardGenerationView>
  recoverStoryboardMaterialization(request: { commandId: string; target: StoryboardCellAddress }): Promise<StoryboardGenerationView>
  importStoryboardCellMedia(request: { commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; role: StoryboardReferenceRole; slotId?: string }): Promise<StoryboardCommandReceipt | undefined>
  importStoryboardDraftReference(request: { commandId: string; target: StoryboardCellAddress; expectedDraftRevision: number; mediaKind: 'image' | 'video' | 'audio' | 'file' }): Promise<StoryboardCommandReceipt | undefined>
  attachStoryboardDraftLibrarySelection(request: { commandId: string; target: StoryboardCellAddress; expectedDraftRevision: number; entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision?: number }): Promise<StoryboardCommandReceipt>
  getStoryboardDraftReferencePreviews(target: StoryboardCellAddress): Promise<readonly Readonly<{ referenceId: string; source: StoryboardMediaSource }>[]>
  getStoryboardDocumentReferenceText(request: { target: StoryboardCellAddress; referenceId: string }): Promise<{name:string;text:string}>
  attachStoryboardLibrarySelection(request: { commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; entryId: string; placementId: string; expectedEntryRevision: number; expectedPlacementRevision?: number; role: StoryboardReferenceRole; slotId?: string }): Promise<StoryboardCommandReceipt>
  attachStoryboardDirectorExport(request: { commandId: string; target: StoryboardCellAddress; expectedValueRevision: number; exportId: string; role: StoryboardReferenceRole; slotId?: string }): Promise<StoryboardCommandReceipt>
  onStoryboardChanged(listener: (event: StoryboardChangedEvent) => void): () => void
  onStoryboardGenerationChanged(listener: (event: StoryboardGenerationView) => void): () => void
}>
