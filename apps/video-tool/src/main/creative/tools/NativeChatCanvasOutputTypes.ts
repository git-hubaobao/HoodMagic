import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { AssetItem, CanvasCommandResult, CanvasNodeIdentityAssignment, WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasNodeGenerationPreflightResult, BindAndAdoptCanvasAssetResult, DetachCanvasAssetResult } from '../../../shared/ipc/canvasNodeGeneration'
import type { EditProject, EditProjectCommandResult, EditProjectReceipt } from '../../../shared/ipc/editProjects'
import type { LibraryEntry, LibraryImportBatch, LibraryMutationReceipt, LibraryPage, LibraryPreview } from '../../../shared/workbench/libraryContracts'
import type { CanvasTemplateSaveInspection, CanvasTemplateVersionSummary, WorkbenchTemplateDetail, WorkbenchTemplatePage, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import type { CanvasProjectExportInspection, PortableProjectInspection } from '../../../shared/workbench/portableProject'
import type { CreativeTask } from '../../../shared/creative/contracts'
import type { NativeCanvasRecipeReceipt, NativeCanvasRenderReceipt } from './NativeCanvasRender'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/providerConfigurationV5Contracts'

/** Model-facing reads retain native identity/state and editable Canvas data.
 * Provider transport, raw snapshots, local paths and raw response data stay in Main. */
export type NativeRunOutput = Pick<GenerationRun, 'id' | 'commandId' | 'workflowId' | 'nodeId' | 'mediaKind' | 'owner' | 'purpose' | 'status' | 'revision' | 'submissionSequence' | 'retryMode' | 'retrySourceRunId' | 'submittedBy' | 'expectedNodeRevision' | 'artifactIds' | 'progress' | 'execution' | 'textAdoption' | 'cancellationReason' | 'interruptionReason' | 'acceptedAt' | 'updatedAt' | 'completedAt'> & {
  error?: Pick<NonNullable<GenerationRun['error']>, 'code' | 'message' | 'retryable' | 'recoveryAvailable' | 'providerFailureCategory' | 'providerDiagnosticCategory' | 'contractPath' | 'contractExpected' | 'outputSize'>
  outputSummary?: { failedOutputCount: number }
}
export type NativeArtifactOutput = Pick<GenerationArtifact, 'id' | 'runId' | 'workflowId' | 'nodeId' | 'mediaKind' | 'origin' | 'role' | 'outputIndex' | 'isPrimary' | 'availability' | 'contentIdentity' | 'createdAt' | 'legacyProjection'> & {
  locator: GenerationArtifact['locator']
  metadata: { mimeType?: string; width?: number; height?: number; durationSeconds?: number; durationMs?: number; sizeBytes?: number; text?: string; lyrics?: string; title?: string }
}
type WorkflowOutput = Omit<WorkflowDocument, 'appliedCanvasCommands'>
type CanvasResult = Omit<CanvasCommandResult, 'workflow'> & { workflow: WorkflowOutput }
type NativeCanvasAssetBindingResult =
  | Extract<BindAndAdoptCanvasAssetResult, { ok: false }>
  | (Extract<BindAndAdoptCanvasAssetResult, { ok: true }> & {
      adoptedCandidate?: { runId: string; artifactId: string; active: boolean }
    })
type LibraryEntryOutput = Omit<LibraryEntry, 'previewUrl' | 'thumbnailUrl'>
type LibraryPageOutput = Omit<LibraryPage, 'items'> & { items: readonly { entry: LibraryEntryOutput; placement: LibraryPage['items'][number]['placement'] }[] }
type LibraryPreviewOutput = Omit<LibraryPreview, 'entry' | 'mediaUrl'> & { entry: LibraryEntryOutput }
type LibraryAssetOutput = Pick<AssetItem, 'id' | 'name' | 'assetType' | 'status' | 'createdAt' | 'updatedAt' | 'error' | 'sourceType' | 'mimeType' | 'sizeBytes' | 'libraryKind' | 'contentHash' | 'width' | 'height' | 'videoInputMediaFacts' | 'directorExportId' | 'librarySelection' | 'libraryOrigin' | 'originalAvailability'>
type TemplateSummaryOutput = Omit<WorkbenchTemplateSummary, 'preview'>
type TemplateVersionOutput = Omit<CanvasTemplateVersionSummary, 'preview'>
type TemplateDetailOutput = Omit<WorkbenchTemplateDetail, 'template' | 'canvas' | 'versions'> & { template: TemplateSummaryOutput; canvas?: TemplateVersionOutput; versions: readonly TemplateVersionOutput[] }
type TemplatePageOutput = Omit<WorkbenchTemplatePage, 'items'> & { items: readonly TemplateSummaryOutput[] }
type TemplateSaveOutput = Omit<CanvasTemplateSaveInspection, 'savedTemplate'> & { savedTemplate?: TemplateSummaryOutput }

/** This map is the generator source of truth. The checked-in schemas are
 * reproducible with scripts/generate-native-output-schemas.mjs. */
export type NativeChatCanvasOutputTypes = {
  canvas_read: WorkflowOutput; canvas_create_nodes: CanvasResult; canvas_prepare_mask_edit: CanvasResult; canvas_apply: CanvasResult; canvas_undo: CanvasResult; canvas_redo: CanvasResult
  canvas_sequence_create: CanvasResult; canvas_sequence_patch: CanvasResult
  canvas_render_sequence: NativeCanvasRenderReceipt; canvas_render_sequence_read: NativeCanvasRenderReceipt | null
  canvas_run_local_media_recipe: NativeCanvasRecipeReceipt; canvas_run_local_media_recipe_read: NativeCanvasRecipeReceipt | null
  canvas_preflight: CanvasNodeGenerationPreflightResult; canvas_generate: NativeRunOutput; canvas_bind_asset: NativeCanvasAssetBindingResult; canvas_detach_asset: DetachCanvasAssetResult
  generation_read: NativeRunOutput; generation_cancel: NativeRunOutput
  project_create_task: { workspaceItemId: string; taskId: string; workflowId?: string; workflowRevision?: number }; project_list_tasks: (CreativeTask & { workflowId?: string })[]
  library_search: LibraryPageOutput; library_import: LibraryImportBatch; library_text: LibraryEntryOutput; library_preview: LibraryPreviewOutput
  library_export: { cancelled: boolean }; library_prepare_asset: LibraryAssetOutput; library_mutate: LibraryMutationReceipt
  library_upload: LibraryImportBatch; library_imports: LibraryImportBatch[]; library_import_cancel: LibraryImportBatch
  template_search: TemplatePageOutput; template_read: TemplateDetailOutput; template_apply: PortableProjectInspection
  template_save_prepare: TemplateSaveOutput; template_save_commit: TemplateSummaryOutput
  project_publish_canvas: { workspaceItemId: string; workflow: WorkflowOutput; beforeWorkflow?: WorkflowOutput }
  project_canvas_export_prepare: CanvasProjectExportInspection; project_canvas_export: { cancelled: boolean; files?: number; bytes?: number }
  project_canvas_import_inspect: PortableProjectInspection | null; project_canvas_import_read: PortableProjectInspection
  models_available: ProviderRuntimeCatalogPublicDto
  canvas_edit_project_read: EditProject
  canvas_edit_project_patch: EditProjectCommandResult
  canvas_edit_project_operation: EditProjectReceipt | null
}
export type NativeCanvasIdentityAssignments = readonly CanvasNodeIdentityAssignment[]
