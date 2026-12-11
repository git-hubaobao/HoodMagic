import type { CanvasProjectExportInspection, PortableExternalDependency, PortableProjectInspection, PortableRuntimeBindingHint, ProjectImportDestination } from './portableProject'

export type WorkbenchTemplateKind = 'prompt' | 'canvas'
export type WorkbenchTemplateFolder = Readonly<{ id: string; name: string; parentId: string | null; position: number; revision: number }>
export type WorkbenchTemplateSummary = Readonly<{
  id: string; kind: WorkbenchTemplateKind; title: string; description: string; tags: readonly string[]; favorite: boolean
  folderId: string | null; revision: number; version: number; createdAt: string; updatedAt: string; deletedAt?: string
  preview?: import('./canvasTemplatePreview').CanvasTemplatePreview
  legacyCompatibility: boolean; previewText?: string; nodeCount?: number; outputCount?: number; requiredSlotCount?: number
}>
export type TemplateRequiredSlot = Readonly<{
  id: string; nodeId: string; field: string; label: string; mediaKind?: 'text' | 'image' | 'video' | 'audio'
  required: boolean; reason: 'missing_original' | 'example_not_included' | 'rebind_model' | 'rebind_voice' | 'bind_sequence_video' | 'bind_sequence_media'
}>
export type CanvasTemplateVersionSummary = Readonly<{
  templateId: string; version: number; createdAt: string; title: string; nodeCount: number; edgeCount: number; outputCount: number; originalBytes: number
  preview?: import('./canvasTemplatePreview').CanvasTemplatePreview
  includesExamples: boolean; requiredSlots: readonly TemplateRequiredSlot[]
  externalDependencies: readonly PortableExternalDependency[]; runtimeBindingHints: readonly PortableRuntimeBindingHint[]
}>
export const isSequenceTemplateSlot = (slot: TemplateRequiredSlot): boolean =>
  slot.reason === 'bind_sequence_video' || slot.reason === 'bind_sequence_media'

type SequenceTemplateTimedClip = Readonly<{ slot: number; startMs: number; inMs: number; outMs: number }>
/** On a picture track, an omitted mediaKind denotes video (legacy DTO). Still images have no source audio. */
export type SequenceTemplateClipTiming = SequenceTemplateTimedClip & Readonly<
  | { videoTrack: number; mediaKind?: 'video'; muted: boolean }
  | { videoTrack: number; mediaKind: 'image' }
>
export type SequenceTemplateAudioClipTiming = SequenceTemplateTimedClip & Readonly<{ audioTrack: number; muted: boolean }>
export type SequenceTemplateSubtitleCue = Readonly<{ subtitleTrack: number; startMs: number; endMs: number; text: string }>
/** Static images have no minimum source duration. An omitted mediaKind denotes video. */
export type SequenceTemplateDiffSlot = Readonly<
  | { label: string; mediaKind?: 'video' | 'audio'; minDurationMs: number }
  | { label: string; mediaKind: 'image' }
>
export type SequenceTemplateChange<T> = Readonly<{ position: number; before?: T; after?: T }>
export type SequenceTemplateVersionDiff = Readonly<
  | { fromVersion: number; toVersion: number; status: 'unavailable' }
  | {
      fromVersion: number; toVersion: number; status: 'compared'
      durationMs: Readonly<{ before: number; after: number }>
      clips: readonly SequenceTemplateChange<SequenceTemplateClipTiming>[]
      slots: readonly SequenceTemplateChange<SequenceTemplateDiffSlot>[]
      audioClips?: readonly SequenceTemplateChange<SequenceTemplateAudioClipTiming>[]
      subtitleCues?: readonly SequenceTemplateChange<SequenceTemplateSubtitleCue>[]
    }
>
export type WorkbenchTemplateDetail = Readonly<{
  sequenceVersionDiff?: SequenceTemplateVersionDiff
  template: WorkbenchTemplateSummary; prompt?: string; canvas?: CanvasTemplateVersionSummary; versions: readonly CanvasTemplateVersionSummary[]
}>
export type WorkbenchTemplateQuery = Readonly<{
  kind?: WorkbenchTemplateKind; folderId?: string | null; recursive?: boolean; search?: string; tag?: string; favorite?: boolean; trash?: boolean; cursor?: string; limit?: number
}>
export type WorkbenchTemplatePage = Readonly<{ items: readonly WorkbenchTemplateSummary[]; folders: readonly WorkbenchTemplateFolder[]; total: number; revision: number; nextCursor?: string }>
export type TemplateMetadataInput = Readonly<{ title: string; description: string; tags: readonly string[]; favorite: boolean; folderId: string | null }>
export type WorkbenchTemplateMutation = Readonly<{ operationId: string } & (
  | { type: 'save_prompt'; id?: string; expectedRevision?: number; prompt: string; metadata: TemplateMetadataInput }
  | { type: 'metadata'; id: string; expectedRevision: number; metadata: TemplateMetadataInput }
  | { type: 'trash'; ids: readonly string[]; expectedRevisions: readonly number[] }
  | { type: 'restore'; ids: readonly string[]; expectedRevisions: readonly number[] }
  | { type: 'purge'; ids: readonly string[]; expectedRevisions: readonly number[] }
  | { type: 'create_folder'; name: string; parentId: string | null }
  | { type: 'rename_folder'; id: string; expectedRevision: number; name: string }
  | { type: 'move_folder'; id: string; expectedRevision: number; parentId: string | null; position: number }
  | { type: 'delete_folder'; id: string; expectedRevision: number; mode: 'empty_only' | 'move_to_root' | 'trash_contents'; confirmedTemplateCount: number }
)>
export type WorkbenchTemplateReceipt = Readonly<{ operationId: string; revision: number; templateIds: readonly string[]; folderId?: string }>
export type WorkbenchTemplateFolderImpact = Readonly<{ folderId: string; revision: number; folderCount: number; templateCount: number; activeTemplateCount: number }>
export type CanvasTemplateEditContext = Readonly<{ workspaceItemId: string; title: string; folderId: string | null; templateId?: string; baseTemplateVersion?: number; templateRevision?: number; savedGraphRevision?: number }>
export type CanvasTemplateSaveRequest = Readonly<{
  operationId: string; workspaceItemId: string; expectedGraphRevision: number; templateId?: string; expectedTemplateRevision?: number
  metadata: TemplateMetadataInput; includeExamples?: boolean
  sequenceSelection?: Readonly<{ outputNodeId: string; nodeIds: readonly string[] }>
}>
export type CanvasTemplateImportRequest = Readonly<{ operationId: string; format: 'folder' | 'zip'; folderId: string | null; includeExamples?: boolean }>
export type CanvasSequenceSlotBinding = Readonly<{ slotId: string; assetId: string }>
export type CanvasTemplateInstanceRequest = Readonly<{ operationId: string; templateId: string; version: number; title: string; destination?: ProjectImportDestination; slotBindings?: readonly CanvasSequenceSlotBinding[] }>
export type CanvasTemplateExportRequest = Readonly<{ operationId: string; templateId: string; version: number; format: 'folder' | 'zip' }>
export type PromptTemplateExportRequest = Readonly<{ operationId: string; templateIds: readonly string[]; name: string }>
export type TemplateOperationResume = Readonly<
  | { kind: 'canvas_save'; request: CanvasTemplateSaveRequest }
  | { kind: 'canvas_import'; request: CanvasTemplateImportRequest }
  | { kind: 'canvas_instance'; request: CanvasTemplateInstanceRequest }
  | { kind: 'canvas_export'; request: CanvasTemplateExportRequest }
  | { kind: 'prompt_export'; request: PromptTemplateExportRequest }
  | { kind: 'prompt_import' }
  | { kind: 'library_copy'; request: { operationId: string; entryId: string; placementId: string; metadata: TemplateMetadataInput } }
  | { kind: 'blank'; request: { operationId: string; metadata: TemplateMetadataInput } }
>
export type WorkbenchTemplateOperation = Readonly<{ operationId: string; title: string; updatedAt: string; running: boolean; state: 'preparing' | 'captured' | 'inspected' | 'writing' | 'completed' | 'cancelled' | 'failed'; resume: TemplateOperationResume }>
export type RecomputedSequenceClip = Readonly<{
  port: 'silentVideo' | 'separatedAudio'; trackIndex: number; startMs: number; inMs: number; outMs: number
}>
export type SequenceAvTemplate = Readonly<{ inputNodeId: string; splitterNodeId: string; clips: readonly RecomputedSequenceClip[] }>
export type SequenceAvTemplatePreview = Readonly<{
  fixedOriginals: readonly { label: string; sha256: string }[]
  subtitles: readonly { text: string; startMs: number; endMs: number }[]
  input: { label: string; minDurationMs: number; audioTrack: number }
  clips: readonly RecomputedSequenceClip[]
}>
export type CanvasTemplateSaveInspection = Readonly<{
  operationId: string; templateId?: string; expectedTemplateRevision?: number; metadata: TemplateMetadataInput; graphRevision: number | null; sourceKind: 'canvas' | 'package' | 'blank'
  state: 'captured' | 'completed' | 'cancelled'; nodeCount: number; edgeCount: number; outputCount: number; originalBytes: number
  includesExamples: boolean; requiredSlots: readonly TemplateRequiredSlot[]; externalDependencies: readonly PortableExternalDependency[]; runtimeBindingHints: readonly PortableRuntimeBindingHint[]
  savedTemplate?: WorkbenchTemplateSummary
  avRecipe?: SequenceAvTemplatePreview
}>
export type CanvasTemplateSaveStatus = Readonly<{
  operationId: string; state: 'not_found' | 'accepted' | 'preparing' | 'captured' | 'committing' | 'completed' | 'cancelled' | 'failed'
  running: boolean; canResume: boolean; canCancel: boolean
  inspection?: CanvasTemplateSaveInspection; savedTemplate?: WorkbenchTemplateSummary
}>
export type TemplateOperationCancelResult = Readonly<{ operationId: string; state: 'not_found' | 'cancelled' | 'completed' }>
export type PromptTemplateImportInspection = Readonly<{ operationId: string; templateCount: number; folderCount: number; titles: readonly string[]; legacyCompatibilityCount: number; state: 'inspected' | 'completed' | 'cancelled'; templateIds?: readonly string[] }>
export type WorkbenchTemplatesApi = Readonly<{
  createCanvasTemplateDraft(request: { operationId: string; folderId: string | null; title: string }): Promise<CanvasTemplateEditContext>
  openCanvasTemplateEditor(request: CanvasTemplateInstanceRequest): Promise<CanvasTemplateEditContext>
  getCanvasTemplateEditContext(workspaceItemId: string): Promise<CanvasTemplateEditContext | undefined>
  listWorkbenchTemplateOperations(): Promise<readonly WorkbenchTemplateOperation[]>
  inspectCanvasTemplateImport(request: CanvasTemplateImportRequest): Promise<CanvasTemplateSaveInspection | undefined>
  queryWorkbenchTemplates(query: WorkbenchTemplateQuery): Promise<WorkbenchTemplatePage>
  getWorkbenchTemplate(id: string, version?: number): Promise<WorkbenchTemplateDetail>
  mutateWorkbenchTemplates(request: WorkbenchTemplateMutation): Promise<WorkbenchTemplateReceipt>
  getWorkbenchTemplateFolderImpact(folderId: string): Promise<WorkbenchTemplateFolderImpact>
  createPromptTemplateFromLibrary(request: { operationId: string; entryId: string; placementId: string; metadata: TemplateMetadataInput }): Promise<WorkbenchTemplateSummary>
  inspectPromptTemplateImport(operationId: string): Promise<PromptTemplateImportInspection | undefined>
  getPromptTemplateImport(operationId: string): Promise<PromptTemplateImportInspection | undefined>
  publishPromptTemplateImport(operationId: string): Promise<PromptTemplateImportInspection>
  exportPromptTemplates(request: { operationId: string; templateIds: readonly string[]; name: string }): Promise<{ cancelled: boolean; count?: number }>
  createBlankCanvasTemplate(request: { operationId: string; metadata: TemplateMetadataInput }): Promise<WorkbenchTemplateSummary>
  prepareCanvasTemplate(request: CanvasTemplateSaveRequest): Promise<CanvasTemplateSaveInspection>
  getCanvasTemplateSave(operationId: string): Promise<CanvasTemplateSaveInspection | undefined>
  getCanvasTemplateSaveStatus(operationId: string): Promise<CanvasTemplateSaveStatus>
  commitCanvasTemplateSave(operationId: string): Promise<WorkbenchTemplateSummary>
  prepareCanvasTemplateInstance(request: CanvasTemplateInstanceRequest): Promise<PortableProjectInspection>
  prepareCanvasTemplateExport(request: { operationId: string; templateId: string; version: number; format: 'zip' | 'folder' }): Promise<CanvasProjectExportInspection>
  cancelTemplateOperation(operationId: string): Promise<TemplateOperationCancelResult>
  onWorkbenchTemplatesChanged(listener: () => void): () => void
  onWorkbenchTemplateProgress(listener: (progress: import('./portableProject').ProjectTransferProgress) => void): () => void
}>
