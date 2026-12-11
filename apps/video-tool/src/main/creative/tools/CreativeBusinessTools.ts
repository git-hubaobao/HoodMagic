import type { EditProject, EditProjectCommandResult, EditProjectReceipt } from '../../../shared/ipc/editProjects'
import {nativeObservationInputSchema,validateNativeObservationInput} from './NativeMediaObservation'
import { nativeAssetToolFields,nativeAssetToolInputSchemas,validateNativeAssetToolInput } from './NativeAssetToolContract'
import { creativeDomainToolFields, validateCreativeDomainToolInput } from './CreativeDomainToolContract'
import { additionalCreativeDomainToolSpecs } from './NativeDomainToolRegistry'
import { nativeChatToolFields, validateNativeChatToolInput } from './NativeChatToolContract'
import { nativeObservationFields, type NativeMediaObservationRequest, type NativeObservationResult } from './NativeMediaObservation'
import { nativeCanvasMaskEditFields, type NativeCanvasMaskEditRequest } from './NativeCanvasMaskEdit'
import { nativeReceiptSchema, projectNativeReceipt, versionNativeDescriptor, nativeDiagnostics } from './NativeToolProjection'
import { schemaForNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'
import { nativeCanvasCreateNodesSchema, type NativeCanvasCreateNode } from '../../../shared/nativeTools/canvasContract'
import type { CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../shared/video'
import type { ChatTextApi } from '../../../shared/workbench/chatText'
import type { ChatAudioService } from '../../workbench/chatAudio/ChatAudioService'
import { exactSelectedFirstFramePin } from './CreativeCanvasFirstFrameAuthority'
import type { CreativeObjectRef, CreativeToolCapability, CreativeToolDescriptor, CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { DirectorEditRequest, DirectorImagePlaneRequest } from './DirectorSceneEditingService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { atLocalCasBoundary } from '../CreativeLocalCasRejection'
import type { CreativeCanvasCommand, CreativeCanvasHistoryRequest } from './CreativeCanvasHistoryService'
import type { AddChatResultToCanvasRequest } from '../../../shared/ipc/chatResultCanvasTransfer'
import type { PortableProjectApi } from '../../../shared/workbench/portableProject'
import type { CreativeChatMediaDraftWrite } from './CreativeChatMediaDraftService'
import type { LibraryMutation, LibraryMutationReceipt } from '../../../shared/workbench/libraryContracts'
import { assertCreativeCanvasNodeData, creativeCanvasOperationsSchema, isCreativeCanvasPlaceholderNode } from './CreativeCanvasToolContract'
import { creativeObjectIdentity } from '../CreativeObjectIdentity'
import type { CanvasGenerationApplicationService, CanvasGenerationTransferRequirements } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { NativeRenderGoalProofPorts } from '../CreativeGoalNativeRenderProof'
import { canvasLinkedSequencePatchFields, canvasLinkedSequenceTargetFields, type NativeLinkedSequenceTarget, canvasSequenceCreateFields, canvasSequencePatchFields, canvasSequencePatchTargets, canvasSequenceTargets, type NativeCanvasSequenceCreateRequest, type NativeCanvasSequencePatchRequest } from './NativeCanvasSequence'

import type { CanvasLocalMediaReceipt } from '../../../shared/ipc/canvasLocalMedia'
import { CANVAS_RENDER_SEQUENCE, CANVAS_RENDER_SEQUENCE_READ, canvasRenderFields, canvasRenderReadFields, CANVAS_RUN_LOCAL_MEDIA_RECIPE, CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ, canvasRecipeFields, canvasRecipeRunFields, isCanvasLocalMediaStart, isCanvasLocalMediaTool, type NativeCanvasRecipeRequest, type NativeCanvasRenderRead, type NativeCanvasRenderRequest } from './NativeCanvasRender'

type MainMethods =
  | 'preflightCanvasNodeGeneration' | 'startCanvasNodeGeneration' | 'bindAndAdoptCanvasAsset' | 'detachCanvasAsset'
  | 'getChatAudioDraft' | 'saveChatAudioDraft' | 'submitChatAudio' | 'getChatAudioMessage' | 'listChatAudioMessages' | 'cancelChatAudio' | 'pinChatAudioArtifact'
  | 'listStoryboardBooks' | 'getStoryboardBook' | 'createStoryboardBook' | 'applyStoryboardCommand' | 'undoStoryboardCommand' | 'redoStoryboardCommand'
  | 'previewStoryboardShot' | 'startStoryboardCellGeneration' | 'cancelStoryboardGeneration' | 'createStoryboardOnCanvas' | 'addStoryboardToCanvas' | 'attachStoryboardDirectorExport' | 'exportStoryboardExcel'
  | 'previewStoryboardCellGeneration' | 'attachStoryboardLibrarySelection' | 'attachStoryboardDraftLibrarySelection' | 'listStoryboardCellVersions' | 'getStoryboardGeneration' | 'recoverStoryboardMaterialization' | 'detachStoryboardInput'
  | 'listDirectorScenes' | 'getDirectorScene' | 'createDirectorScene' | 'saveDirectorScene' | 'startDirectorExport' | 'getDirectorExport' | 'cancelDirectorExport' | 'attachDirectorExport'
  | 'listWorkbenchLibrary' | 'getWorkbenchFolderImpact' | 'prepareWorkbenchLibraryAsset' | 'previewWorkbenchLibrary' | 'exportWorkbenchLibrary' | 'cancelWorkbenchImport' | 'listWorkbenchImports'
  | 'queryWorkbenchTemplates' | 'getWorkbenchTemplate' | 'prepareCanvasTemplate' | 'commitCanvasTemplateSave' | 'prepareCanvasTemplateInstance' | 'publishCanvasProject'
  | 'prepareCanvasProjectExport' | 'exportCanvasProject' | 'inspectCanvasProject' | 'getCanvasProjectImport' | 'cancelProjectTransfer'
  | 'listProviderRuntimeCatalog' | 'setChatVideoDraft' | 'createImageTask' | 'createVideoTask' | 'listImageTasks' | 'listVideoTasks' | 'cancelImageTask' | 'cancelVideoTask'
  | 'getStoryboardSheetWindow' | 'getStoryboardDraftReferencePreviews' | 'getStoryboardDocumentReferenceText' | 'previewStoryboardVersionRetry' | 'retryStoryboardCellVersion' | 'listStoryboardCellGenerations'
  | 'listDirectorVersions' | 'restoreDirectorVersion' | 'listDirectorExports' | 'openDirectorExportScene' | 'copyDirectorExportScene'

/** Bind these to Main application services. No Electron IPC invocation is used here. */
export type CreativeBusinessPorts = Partial<Pick<VideoToolApi, Exclude<MainMethods, 'startCanvasNodeGeneration' | 'bindAndAdoptCanvasAsset'>> & ChatTextApi> & NativeRenderGoalProofPorts & {
  startCanvasNodeGeneration?: CanvasGenerationApplicationService['start']
  bindAndAdoptCanvasAsset?(input: Parameters<VideoToolApi['bindAndAdoptCanvasAsset']>[0] & { scope: CreativeToolScope }): Promise<Awaited<ReturnType<VideoToolApi['bindAndAdoptCanvasAsset']>> & { adoptedCandidate?: { runId: string; artifactId: string; active: boolean } }>
  authorizeCanvasGenerationTransfer?(input: CanvasGenerationTransferRequirements, scope: CreativeToolScope): Promise<void>
  recoverChatAudio?: ChatAudioService['recover']
  /** Native mutation queue invokes this Main-only guard immediately before writing. */
  mutateWorkbenchLibrary?(input: LibraryMutation, authorize?: () => Promise<void>): Promise<LibraryMutationReceipt>
  createWorkbenchText?(input: Parameters<VideoToolApi['createWorkbenchText']>[0], authorize?: () => Promise<void>): ReturnType<VideoToolApi['createWorkbenchText']>
  uploadWorkbenchLibrary?(input: Parameters<VideoToolApi['uploadWorkbenchLibrary']>[0], authorize?: () => Promise<void>): ReturnType<VideoToolApi['uploadWorkbenchLibrary']>
  saveChatAudioArtifactToLibrary?(input: Parameters<VideoToolApi['saveChatAudioArtifactToLibrary']>[0], authorize?: () => Promise<void>): ReturnType<VideoToolApi['saveChatAudioArtifactToLibrary']>
  /** Main-only provenance lookup. A model-supplied batch or entry identity grants no authority. */
  resolveImportedLibraryEntry?(scope: CreativeToolScope, entryId: string, placementId?: string): Promise<CreativeObjectRef | undefined>
  listGrantedImports?(input: { scope: CreativeToolScope }): Promise<unknown>
  cancelGrantedImport?(input: { batchId: string; scope: CreativeToolScope }): Promise<unknown>
  getWorkflow?(workflowId: string): Promise<WorkflowDocument>
  createCanvasNodes?(input: {workflowId:string;expectedGraphRevision:number;nodes:readonly NativeCanvasCreateNode[];commandId:string;scope:CreativeToolScope}): Promise<CanvasCommandResult>
  createCanvasSequence?(input: NativeCanvasSequenceCreateRequest, authorize: () => Promise<void>): Promise<CanvasCommandResult>
  readLinkedEditProject?(input: NativeLinkedSequenceTarget, authorize: () => Promise<void>): Promise<EditProject>
  patchLinkedEditProject?(input: NativeCanvasSequencePatchRequest, authorize: () => Promise<void>): Promise<EditProjectCommandResult>
  readLinkedEditProjectOperation?(input: NativeLinkedSequenceTarget & { originalOperationId: string }, authorize: () => Promise<void>): Promise<EditProjectReceipt | null>
  patchCanvasSequence?(input: NativeCanvasSequencePatchRequest, authorize: () => Promise<void>): Promise<CanvasCommandResult>
  renderCanvasSequence?(input: NativeCanvasRenderRequest, authorize: () => Promise<void>): Promise<CanvasLocalMediaReceipt>
  readCanvasSequenceRender?(input: NativeCanvasRenderRead, authorize: () => Promise<void>): Promise<CanvasLocalMediaReceipt | null>
  runCanvasLocalMediaRecipe?(input: NativeCanvasRecipeRequest, authorize: () => Promise<void>): Promise<CanvasLocalMediaReceipt>
  readCanvasLocalMediaRecipe?(input: NativeCanvasRenderRead, authorize: () => Promise<void>): Promise<CanvasLocalMediaReceipt | null>
  prepareCanvasMaskEdit?(input: NativeCanvasMaskEditRequest): Promise<CanvasCommandResult>
  applyCanvasCommand?(command: CreativeCanvasCommand): Promise<CanvasCommandResult>
  proveOriginalCanvasPrepared?(command: CreativeCanvasCommand): Promise<boolean>
  retryOriginalCanvasPrepared?(command: CreativeCanvasCommand): Promise<CanvasCommandResult>
  undoCanvasCommand?(command: CreativeCanvasHistoryRequest, authorize?: () => Promise<void>): Promise<CanvasCommandResult>
  redoCanvasCommand?(command: CreativeCanvasHistoryRequest, authorize?: () => Promise<void>): Promise<CanvasCommandResult>
  inspectCreativeCanvas?(input: Parameters<PortableProjectApi['inspectCanvasProject']>[0] & { scope: CreativeToolScope }): Promise<unknown>
  prepareCreativeCanvasTemplate?(input: Parameters<VideoToolApi['prepareCanvasTemplateInstance']>[0] & { scope: CreativeToolScope }): Promise<unknown>
  prepareCreativeTemplateSave?(input: Parameters<VideoToolApi['prepareCanvasTemplate']>[0] & { scope: CreativeToolScope }, authorize: () => Promise<void>): ReturnType<VideoToolApi['prepareCanvasTemplate']>
  commitCreativeTemplateSave?(input: { preparedOperationId: string; scope: CreativeToolScope }, authorize: () => Promise<void>): ReturnType<VideoToolApi['commitCanvasTemplateSave']>
  cancelCreativeDirectorExport?(input: { exportId: string; scope: CreativeToolScope }, authorize: () => Promise<void>): ReturnType<VideoToolApi['cancelDirectorExport']>
  publishCreativeCanvas?(input: Parameters<PortableProjectApi['publishCanvasProject']>[0] & { scope: CreativeToolScope }): Promise<unknown>
  readCreativeCanvasImport?(input: { preparedOperationId: string; scope: CreativeToolScope }): Promise<unknown>
  transferChatResultToCanvas?(input: AddChatResultToCanvasRequest & { scope: CreativeToolScope }): Promise<unknown>
  transferChatTextToCanvas?(input: { workspaceItemId: string; messageId: string; expectedMessageRevision: number; sourceRevision?: number; targetWorkspaceItemId: string; expectedGraphRevision: number; operationId: string; scope: CreativeToolScope }): Promise<unknown>
  saveChatTextToLibrary?(input: { workspaceItemId: string; messageId: string; expectedMessageRevision: number; title: string; folderId: string | null; operationId: string; scope: CreativeToolScope }, authorize?: () => Promise<void>): Promise<unknown>
  readChatMediaDraft?(input: { workspaceItemId: string; scope: CreativeToolScope }): Promise<unknown>
  saveChatMediaDraft?(input: CreativeChatMediaDraftWrite): Promise<unknown>
  createTask?(request: { kind: 'chat' | 'canvas'; title: string; operationId: string; scope: CreativeToolScope }): Promise<unknown>
  listTasks?(request: { scope: CreativeToolScope }): Promise<unknown>
  /** Main resolves a directory grant; the model supplies relative paths, never absolute paths. */
  importGrantedFiles?(request: { grantId: string; relativePaths: readonly string[]; operationId: string; scope: CreativeToolScope }): Promise<unknown>
  /** Optional host operations must retain explicit native Chat ownership. */
  submitChatImage?(request: Record<string, unknown>, authorizePrepared?: (request: object) => Promise<void>): Promise<unknown>
  submitChatVideo?(request: Record<string, unknown>, authorizePrepared?: (request: object) => Promise<void>): Promise<unknown>
  getChatImageTask?(request: { workspaceItemId: string; taskId: string }): Promise<unknown>
  cancelChatImageTask?(request: { workspaceItemId: string; taskId: string }): Promise<unknown>
  recoverChatVideoTask?(request: import('./NativeChatVideoRecovery').NativeChatVideoRecoveryRequest, authorize: () => Promise<void>): Promise<unknown>
  getChatVideoTask?(request: { workspaceItemId: string; taskId: string }): Promise<unknown>
  cancelChatVideoTask?(request: { workspaceItemId: string; taskId: string }): Promise<unknown>
  getGenerationRun?(request: { runId: string; scope: CreativeToolScope }): Promise<unknown>
  /** Main-only authoritative selection read. Editable graph display fields do
   * not establish the current SQLite generation selection. */
  getCanvasGenerationSelection?(request: { workflowId: string; nodeId: string; scope: CreativeToolScope }): Promise<import('@hoodmagic/generation-core').GenerationSelection | undefined>
  getCanvasGenerationSelectionProof?(request: { workflowId: string; nodeId: string; scope: CreativeToolScope }): Promise<import('./NativeCanvasSelectionProof').NativeCanvasSelectionProof | undefined>
  /** Main-only proof for a native Chat result transferred into Canvas. */
  getCanvasTransferredResultProof?(request: { workflowId: string; nodeId: string; runId: string; artifactId: string; scope: CreativeToolScope }): Promise<Readonly<{ run: import('@hoodmagic/generation-core').GenerationRun; artifact: import('@hoodmagic/generation-core').GenerationArtifact; original: Readonly<{ id: string; sha256: string; sizeBytes: number }> }>>
  /** Main-only exact Library preparation and both local original copies. Binding
   * that media as a Canvas reference never fabricates a generation run. */
  getLibraryPreparedAssetProof?(request: { entryId: string; placementId: string; contentId: string; assetId: string; scope: CreativeToolScope }): Promise<Readonly<{ asset: import('@hoodmagic/video-core').AssetItem; original: Readonly<{ id: string; sha256: string; sizeBytes: number }>; libraryOriginal: Readonly<{ id: string; sha256: string; sizeBytes: number }> }>>
  getChatAudioSelectionProof?(request: { workspaceItemId: string; messageId: string; scope: CreativeToolScope }): Promise<Readonly<{ message: import('../../../shared/workbench/chatAudio').ChatAudioMessage; proof?: import('./NativeCanvasSelectionProof').NativeCanvasSelectionProof }>>
  getNativeLibraryTextContent?(request: { entryId: string; placementId: string; expectedRevision: number; scope: CreativeToolScope }): Promise<Readonly<{ entry: import('../../../shared/workbench/libraryContracts').LibraryEntry; text: string }>>
  cancelGenerationRun?(request: { runId: string; commandId: string; scope: CreativeToolScope }, authorize: () => Promise<void>): Promise<unknown>
  collectCreativeDelivery?(request: { sourceOperationId: string; scope: CreativeToolScope }): Promise<CreativeToolReceipt>
  authorizeGenerationCloudTransfer?(tool: string, input: Readonly<Record<string, unknown>>, scope: CreativeToolScope): Promise<void>
  resolveBusinessToolTargets?(tool: string, input: Readonly<Record<string, unknown>>, scope: CreativeToolScope): Promise<readonly CreativeObjectRef[]>
  editDirectorScene?(request: DirectorEditRequest): Promise<unknown>
  addDirectorImagePlane?(request: DirectorImagePlaneRequest): Promise<unknown>
  observeNativeMedia?(request:NativeMediaObservationRequest):Promise<NativeObservationResult>
}
export type CanvasHumanRetryControl = Readonly<{ turnId:string; expectedOperationRevision?:number }>
export type CreativeToolJournal = {
  run(input: { operationId: string; fingerprint: string; tool: string; scope: CreativeToolScope; args?: Readonly<Record<string, unknown>>; canvasHumanRetry?:CanvasHumanRetryControl }, execute: () => Promise<CreativeToolReceipt>): Promise<CreativeToolReceipt>
}
type Field = Readonly<Record<string, unknown>>
type Spec = { name: string; method: keyof CreativeBusinessPorts; description: string; fields: Record<string, Field>; required?: string[]; write?: boolean; charge?: boolean; upload?: boolean; cancel?: boolean; positional?: string; op?: 'commandId' | 'operationId'; capability?: string }
const id: Field = { type: 'string', minLength: 1, maxLength: 200 }
// Opaque native page tokens contain serialized owner/filter/version data; they
// are not object identities. Keep each bound aligned with its Main validator.
const cursor = (maxLength = 4096): Field => ({ type: 'string', minLength: 1, maxLength })
const text: Field = { type: 'string', maxLength: 1_000_000 }
const revision: Field = { type: 'integer', minimum: 0 }
const object: Field = { type: 'object' }
const array: Field = { type: 'array', maxItems: 1000 }
const title: Field = { type: 'string', minLength: 1, maxLength: 120 }
const scopeFields = { workspaceItemId: id }
const workflowFields = { workflowId: id, nodeId: id, expectedWorkflowRevision: revision }
const baseSpecs: readonly Spec[] = [
  {name:'native_observe',method:'observeNativeMedia',description:'Read exact authorized local media bytes for observation. Supply the original content hash and native owner/version; generation/image tasks require an explicit artifact. For director_export/animation_render supply the exact render id, parentId of its scene/animation and frozen source revision; no Library grant or prepare is needed. Video is up to four requested timestamped frames; audio is available only to clients with adapted audio content support. Metadata/previews are not proof of observation.',fields:{...nativeObservationFields},required:['source','expectedContentHash','method']},
  { name:'canvas_prepare_mask_edit',method:'prepareCanvasMaskEdit',description:'Prepare an editable native masked-image node using exact existing source and same-size PNG mask originals. This does not generate an image. Then run canvas_preflight and canvas_generate, inspect and adopt the returned original.',fields:nativeCanvasMaskEditFields,required:Object.keys(nativeCanvasMaskEditFields).filter(key=>key!=='position'),write:true,op:'commandId'},
  { name:'canvas_create_nodes',method:'createCanvasNodes',description:'Create native text, image, video, audio, prompt or upload-slot nodes with the same configured defaults as the manual UI. Main assigns permanent IDs and resolves exact usable models. reference_image uses ordinary image generation; masked editing requires a separate managed source and mask. Read the graph first and preserve its exact revision.',fields:{workflowId:id,expectedGraphRevision:revision,nodes:nativeCanvasCreateNodesSchema},required:['workflowId','expectedGraphRevision','nodes'],write:true,op:'commandId' },
  { name: 'project_create_task', method: 'createTask', description: 'Create a real Chat or Canvas child task in this project. Returned identities are authoritative.', fields: { kind: { enum: ['chat', 'canvas'] }, title }, required: ['kind', 'title'], write: true, op: 'operationId' },
  { name: 'project_list_tasks', method: 'listTasks', description: 'List this project’s real creative child tasks.', fields: {} },
  { name: 'canvas_read', method: 'getWorkflow', description: 'Read the current Canvas graph including graph revision before preparing edits.', fields: { workflowId: id }, required: ['workflowId'], positional: 'workflowId' },
  { name: 'canvas_sequence_create', method: 'createCanvasSequence', description: 'Create a native editable timeline and both source links in one local Canvas command. Pass two distinct attached Canvas video_asset node IDs in playback order and half-open source intervals in milliseconds. By default each clip keeps its original audio. Main resolves and probes the local originals. No rendering, upload, or generation. Read back the committed edit_sequence with canvas_read.', fields: canvasSequenceCreateFields, required: Object.keys(canvasSequenceCreateFields), write: true, op: 'commandId' },
  { name: CANVAS_RENDER_SEQUENCE, method: 'renderCanvasSequence', description: 'Render a frozen editable Canvas sequence to a managed local video using exact graph and sequence revisions from canvas_read. Requires an explicit export request. Keeps the graph unchanged and uses no model or upload. Read the job with canvas_render_sequence_read and the original operationId.', fields: canvasRenderFields, required: Object.keys(canvasRenderFields), write: true, op: 'operationId' },
  { name: CANVAS_RENDER_SEQUENCE_READ, method: 'readCanvasSequenceRender', description: 'Read the live result of an original local sequence render in this Canvas by its Main operationId. Null means no readable job for this identity. A receipt with current=false is an older sequence version. An unknown result must not be resubmitted.', fields: canvasRenderReadFields, required: Object.keys(canvasRenderReadFields) },
  { name: CANVAS_RUN_LOCAL_MEDIA_RECIPE, method: 'runCanvasLocalMediaRecipe', description: 'On explicit user request run a saved local recipe at the exact graph revision. For a named AV film run the render_sequence output node with name: video -> separate_av (video to localMedia), silentVideo -> sequencePicture and separatedAudio -> sequenceAudio on the same empty edit_sequence, then sequence -> localMedia on render_sequence. Main runs only those dependencies and accepts no file or artifact override. Read the original job. Only when the read returns workflow_av_resume_required, call this tool with resumeOperationId (the original job operationId), the same node and graph revision, and no name. Never use resume to retry an unknown job. No model or upload.', fields: canvasRecipeRunFields, required: Object.keys(canvasRecipeFields), write: true, op: 'operationId' },
  { name: CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ, method: 'readCanvasLocalMediaRecipe', description: 'Read this actor’s original saved recipe job by workflowId and Main operationId. Null means no readable recipe job. This is observation-only. workflow_av_resume_required means a downstream step is confirmed not yet dispatched; only original-operation resume may continue it. current=false means the recipe or its input has changed since the job was admitted. Do not resubmit an unknown outcome.', fields: canvasRenderReadFields, required: Object.keys(canvasRenderReadFields) },
  { name: 'canvas_edit_project_read', method: 'readLinkedEditProject', description: 'Read the live independent edit project and revision of an authorized Canvas timeline with editProjectId. The legacy sequence embedded in the graph is only a recovery snapshot.', fields: canvasLinkedSequenceTargetFields, required: Object.keys(canvasLinkedSequenceTargetFields) },
  { name: 'canvas_edit_project_patch', method: 'patchLinkedEditProject', description: 'Edit a linked independent timeline using the exact graph and live project revisions. Patch timings/mute, split a clip, or set/remove one subtitle track. Use canvas_edit_project_operation with the original operation ID if the result is unknown; do not resend the edit.', fields: canvasLinkedSequencePatchFields, required: Object.keys(canvasLinkedSequencePatchFields), write: true, op: 'commandId' },
  { name: 'canvas_edit_project_operation', method: 'readLinkedEditProjectOperation', description: 'Read the durable edit receipt from this session by its original operation ID. A missing receipt is not permission to resubmit.', fields: { ...canvasLinkedSequenceTargetFields, originalOperationId: id }, required: [...Object.keys(canvasLinkedSequenceTargetFields), 'originalOperationId'] },
  { name: 'canvas_sequence_patch', method: 'patchCanvasSequence', description: 'Patch timing or mute by clip ID, split one clip at an interior timeline millisecond, or set/remove one text-only subtitle track. Use a singleton edits array with outputInsert to place exact completed silentVideo or separatedAudio outputs, or with outputAdopt to switch existing output clips to a specified completed job. Read the exact graph and sequence revisions with canvas_read. Timing uses half-open millisecond intervals. For a timeline with editProjectId use canvas_edit_project_read and canvas_edit_project_patch instead. Use canvas_undo only for legacy completed edits.', fields: canvasSequencePatchFields, required: Object.keys(canvasSequencePatchFields), write: true, op: 'commandId' },
  { name: 'canvas_apply', method: 'applyCanvasCommand', description: 'Build or edit a real connected Canvas workflow in one undoable semantic batch. Pass operation objects, never JSON strings. Nodes use {id,type,position:{x,y},data}; edges use {id,sourceNodeId,sourceHandle,targetNodeId,targetHandle,order}. For image-to-image add an image upload slot, prompt and image_generation, then connect image to referenceImages and text to prompt. This builds an editable draft without calling a paid model. Use the revision read; never bypass conflicts by merely changing it. Main returns permanent nodeIdentityAssignments.', fields: { workflowId: id, expectedGraphRevision: revision, operations: creativeCanvasOperationsSchema }, required: ['workflowId', 'expectedGraphRevision', 'operations'], write: true, op: 'commandId' },
  { name: 'canvas_undo', method: 'undoCanvasCommand', description: 'Undo your completed Canvas apply/redo operation using its sourceOperationId and exact returned graph revision. Later human or sibling edits cause a conflict; do not bypass it by changing the revision.', fields: { workflowId: id, sourceOperationId: id, expectedGraphRevision: revision }, required: ['workflowId', 'sourceOperationId', 'expectedGraphRevision'], write: true, op: 'commandId' },
  { name: 'canvas_redo', method: 'redoCanvasCommand', description: 'Redo your completed canvas_undo using the undo operation sourceOperationId and exact returned graph revision. Restores original permanent node identities.', fields: { workflowId: id, sourceOperationId: id, expectedGraphRevision: revision }, required: ['workflowId', 'sourceOperationId', 'expectedGraphRevision'], write: true, op: 'commandId' },
  { name: 'canvas_preflight', method: 'preflightCanvasNodeGeneration', description: 'Validate current node model, prompt, media references and version without submitting or charging.', fields: workflowFields, required: Object.keys(workflowFields) },
  { name: 'canvas_generate', method: 'startCanvasNodeGeneration', description: 'Submit text/image/video/audio using the existing validated node configuration. Accepted is not completed; inspect the returned run. Unknown submissions must be reconciled using the same identity.', fields: workflowFields, required: Object.keys(workflowFields), write: true, charge: true, op: 'commandId' },
  { name: 'canvas_bind_asset', method: 'bindAndAdoptCanvasAsset', description: 'Bind a verified managed original to the exact Canvas node. Ordinary media nodes retain their editable generation fields and receive an uploaded-original candidate; explicit upload slots and reference nodes retain reference semantics. Not a generation submission.', fields: { ...workflowFields, assetId: id, expectedExistingAssetId: id }, required: [...Object.keys(workflowFields), 'assetId'], write: true, op: 'commandId' },
  { name: 'canvas_detach_asset', method: 'detachCanvasAsset', description: 'Detach the expected asset from its Canvas target without deleting the original.', fields: { ...workflowFields, expectedAssetId: id }, required: [...Object.keys(workflowFields), 'expectedAssetId'], write: true, op: 'commandId' },
  { name: 'chat_text_draft', method: 'getChatTextDraft', description: 'Read the native Chat text draft and revision.', fields: scopeFields, required: ['workspaceItemId'], positional: 'workspaceItemId' },
  { name: 'chat_text_save_draft', method: 'saveChatTextDraft', description: 'Save only the input composer draft of the exact native Chat task with revision protection. Does not write a formal message or submit it.', fields: { ...scopeFields, expectedRevision: revision, text, modelConfigId: { anyOf: [id, { type: 'null' }] } }, required: ['workspaceItemId', 'expectedRevision', 'text', 'modelConfigId'], write: true, op: 'operationId' },
  { name: 'chat_text_list', method: 'listChatTextMessages', description: 'Read paginated native Chat text messages. These are child-task contents, separate from this assistant session.', fields: { ...scopeFields, cursor: cursor(), limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['workspaceItemId'] },
  { name: 'chat_text_read', method: 'getChatTextMessage', description: 'Read the exact native Chat message and revision before editing or adopting it.', fields: { ...scopeFields, messageId: id }, required: ['workspaceItemId', 'messageId'] },
  { name: 'chat_text_write', method: 'writeChatText', description: 'Write a formal editable message into the exact native Chat child task, not the composer draft or creative assistant conversation. New messages require expectedRevision=0. For an existing message, read its exact revision; on conflict reread and compare rather than overwriting human edits.', fields: { ...scopeFields, messageId: id, expectedRevision: revision, text }, required: ['workspaceItemId', 'expectedRevision', 'text'], write: true, op: 'operationId' },
  { name: 'chat_text_versions', method: 'listChatTextVersions', description: 'Read immutable text versions for a Chat message.', fields: { ...scopeFields, messageId: id }, required: ['workspaceItemId', 'messageId'] },
  { name: 'chat_text_restore', method: 'restoreChatTextVersion', description: 'Restore a prior Chat text version by writing a new protected version.', fields: { ...scopeFields, messageId: id, expectedRevision: revision, sourceRevision: revision }, required: ['workspaceItemId', 'messageId', 'expectedRevision', 'sourceRevision'], write: true, op: 'operationId' },
  { name: 'chat_text_generate', method: 'submitChatText', description: 'Generate into a native Chat text message from the exact saved draft. The production Main text runtime owns the run and artifacts. Unknown acceptance must be inspected with the original command.', fields: { ...scopeFields, expectedDraftRevision: revision }, required: ['workspaceItemId', 'expectedDraftRevision'], write: true, charge: true, op: 'commandId' },
  { name: 'chat_text_generation_read', method: 'getChatTextGeneration', description: 'Read the native Chat text run, immutable output artifacts and human-edit adoption outcome.', fields: { ...scopeFields, runId: id }, required: ['workspaceItemId', 'runId'] },
  { name: 'chat_text_generations', method: 'listChatTextGenerations', description: 'List native Chat text runs with persisted artifacts and adoption outcomes.', fields: scopeFields, required: ['workspaceItemId'] },
  { name: 'chat_text_cancel', method: 'cancelChatText', description: 'Cancel this existing native Chat text run without submitting a replacement.', fields: { ...scopeFields, runId: id }, required: ['workspaceItemId', 'runId'], write: true, cancel: true, op: 'commandId' },
  { name: 'chat_text_recover', method: 'recoverChatText', description: 'Recover already persisted native Chat text artifacts. Unknown submissions remain unknown and are never resubmitted.', fields: { ...scopeFields, runId: id }, required: ['workspaceItemId', 'runId'], write: true },
  { name: 'chat_text_to_canvas', method: 'transferChatTextToCanvas', description: 'Copy an exact formal native Chat message version to documentText in a normal editable Canvas text_generation node, with no generation. Pass the CURRENT message revision as expectedMessageRevision and, to adopt a specific older version, the selected sourceRevision from chat_text_versions. Omit sourceRevision for current text. The Canvas copy is independent; read the created node by its permanent ID, never an older lookalike.', fields: { ...scopeFields, messageId: id, expectedMessageRevision: revision, sourceRevision: { ...revision, minimum: 1 }, targetWorkspaceItemId: id, expectedGraphRevision: revision }, required: ['workspaceItemId', 'messageId', 'expectedMessageRevision', 'targetWorkspaceItemId', 'expectedGraphRevision'], write: true, op: 'operationId' },
  { name: 'chat_text_to_library', method: 'saveChatTextToLibrary', description: 'Save the exact native Chat text version as a managed local library original. Does not regenerate the text.', fields: { ...scopeFields, messageId: id, expectedMessageRevision: revision, title, folderId: { anyOf: [id, { type: 'null' }] } }, required: ['workspaceItemId', 'messageId', 'expectedMessageRevision', 'title', 'folderId'], write: true, op: 'operationId' },
  { name: 'chat_audio_draft', method: 'getChatAudioDraft', description: 'Read native Chat speech/music/sound draft and model selection.', fields: scopeFields, required: ['workspaceItemId'], positional: 'workspaceItemId' },
  { name: 'chat_audio_save_draft', method: 'saveChatAudioDraft', description: 'Save native Chat audio draft; the actual service validates model, parameters and managed references.', fields: { ...scopeFields, expectedRevision: revision, draft: object }, required: ['workspaceItemId', 'expectedRevision', 'draft'], write: true, op: 'operationId' },
  { name: 'chat_audio_generate', method: 'submitChatAudio', description: 'Submit the exact saved Chat audio draft. Uses native Chat owner, never a hidden Canvas.', fields: { ...scopeFields, expectedDraftRevision: revision, coverPreparationOperationId: id }, required: ['workspaceItemId', 'expectedDraftRevision'], write: true, charge: true, op: 'commandId' },
  { name: 'chat_audio_list', method: 'listChatAudioMessages', description: 'List native Chat audio message generations and candidates.', fields: { ...scopeFields, cursor: cursor(2048), limit: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['workspaceItemId'] },
  { name: 'chat_audio_read', method: 'getChatAudioMessage', description: 'Read an exact native Chat audio message, selection revision and existing runs.', fields: { ...scopeFields, messageId: id, runId: id, cursor: cursor(2048) }, required: ['workspaceItemId', 'messageId'] },
  { name: 'chat_audio_pin', method: 'pinChatAudioArtifact', description: 'Formally adopt a verified native Chat audio candidate using its exact selection revision.', fields: { ...scopeFields, messageId: id, runId: id, artifactId: id, expectedSelectionRevision: revision }, required: ['workspaceItemId', 'messageId', 'runId', 'artifactId', 'expectedSelectionRevision'], write: true, op: 'commandId' },
  { name: 'chat_audio_to_library', method: 'saveChatAudioArtifactToLibrary', description: 'Register a verified local native Chat audio original in the managed library without a provider call.', fields: { ...scopeFields, messageId: id, runId: id, artifactId: id, title, folderId: { anyOf: [id, { type: 'null' }] } }, required: ['workspaceItemId', 'messageId', 'runId', 'artifactId', 'title', 'folderId'], write: true, op: 'operationId' },
  { name: 'chat_result_to_canvas', method: 'transferChatResultToCanvas', description: 'Adopt a real Chat image_artifact, video_task or native audio generation_artifact into a standard editable Canvas generation node with frozen original history. source is the returned exact Chat identity; target is {kind:existing,workspaceItemId,expectedGraphRevision} or {kind:new,title}. Never regenerates media.', fields: { source: object, target: object }, required: ['source', 'target'], write: true, op: 'operationId' },
  { name: 'chat_media_draft', method: 'readChatMediaDraft', description: 'Read the existing native Chat shared image/video composer draft and exact revision. Text and audio use their separate native draft tools.', fields: scopeFields, required: ['workspaceItemId'] },
  { name: 'chat_media_save_draft', method: 'saveChatMediaDraft', description: 'Save the native Chat image/video composer draft with exact revision and Main-managed image references. Preserves image/video parameters, prompts and media references; does not submit generation.', fields: { ...scopeFields, expectedRevision: revision, draft: object }, required: ['workspaceItemId', 'expectedRevision', 'draft'], write: true, op: 'operationId' },
  { name: 'chat_audio_cancel', method: 'cancelChatAudio', description: 'Request cancellation for an existing Chat-owned run. The returned state remains authoritative.', fields: { ...scopeFields, messageId: id, runId: id }, required: ['workspaceItemId', 'messageId', 'runId'], write: true, cancel: true, op: 'commandId' },
  { name: 'chat_audio_recover', method: 'recoverChatAudio', description: 'Recover a previously received native Chat audio result under its exact original message/run identity. Reads the persisted supplier receipt and retries local materialization only; never resubmits generation or bypasses an unknown submission.', fields: { ...scopeFields, messageId: id, runId: id }, required: ['workspaceItemId', 'messageId', 'runId'], write: true, op: 'commandId' },
  { name: 'chat_image_generate', method: 'submitChatImage', description: 'Submit a Main-validated image request into the specified real Chat task. No Canvas owner is created.', fields: { ...scopeFields, request: object }, required: ['workspaceItemId', 'request'], write: true, charge: true, op: 'commandId' },
  { name: 'chat_video_generate', method: 'submitChatVideo', description: 'Submit a Main-validated video request into the specified real Chat task.', fields: { ...scopeFields, request: object }, required: ['workspaceItemId', 'request'], write: true, charge: true, op: 'commandId' },
  { name: 'chat_image_read', method: 'getChatImageTask', description: 'Read an existing real Chat image task and its result without submitting again.', fields: { ...scopeFields, taskId: id }, required: ['workspaceItemId', 'taskId'] },
  { name: 'chat_image_cancel', method: 'cancelChatImageTask', description: 'Cancel the existing image task owned by this Chat; keep any uncertain submission outcome.', fields: { ...scopeFields, taskId: id }, required: ['workspaceItemId', 'taskId'], write: true, cancel: true },
  { name: 'chat_video_recover', method: 'recoverChatVideoTask', description: 'Recover only the local original of this exact succeeded Chat video provider task. Read its current providerTaskId and updatedAt first. Reuses the original task and provider result; never submits generation, resolves an unknown submission or scans other tasks.', fields: { ...scopeFields, taskId: id, expectedProviderTaskId: id, expectedUpdatedAt: { type: 'string', minLength: 1, maxLength: 64 } }, required: ['workspaceItemId', 'taskId', 'expectedProviderTaskId', 'expectedUpdatedAt'], write: true },
  { name: 'chat_video_read', method: 'getChatVideoTask', description: 'Read an existing real Chat video task and its result without submitting again.', fields: { ...scopeFields, taskId: id }, required: ['workspaceItemId', 'taskId'] },
  { name: 'chat_video_cancel', method: 'cancelChatVideoTask', description: 'Cancel the existing video task owned by this Chat without replacing the original generation.', fields: { ...scopeFields, taskId: id }, required: ['workspaceItemId', 'taskId'], write: true, cancel: true },
  { name: 'generation_read', method: 'getGenerationRun', description: 'Reconcile an existing generation by run identity. Never submits a replacement.', fields: { runId: id }, required: ['runId'] },
  { name: 'generation_cancel', method: 'cancelGenerationRun', description: 'Request cancellation of an existing run; unknown remote outcome is retained.', fields: { runId: id }, required: ['runId'], write: true, cancel: true, op: 'commandId' },
  { name: 'delivery_collect', method: 'collectCreativeDelivery', description: 'Collect the verified delivery from your original content-producing operation. Main checks the original project/session/work item, current execution and readable immutable originals. This never submits a replacement generation. Accepted, unknown or missing originals do not count as delivered.', fields: { sourceOperationId: id }, required: ['sourceOperationId'], write: true },
  { name: 'storyboard_create', method: 'createStoryboardBook', description: 'Create a formal editable Storyboard book and link it to this project.', fields: { title }, required: ['title'], write: true, op: 'commandId' },
  { name: 'storyboard_read', method: 'getStoryboardBook', description: 'Read a formal Storyboard book with stable row/column/cell identities.', fields: { bookId: id }, required: ['bookId'], positional: 'bookId' },
  { name: 'storyboard_apply', method: 'applyStoryboardCommand', description: 'Apply a formal Storyboard operation using a write guard. For a motion-only edit, resolve the shot and camera column with storyboard_read or storyboard_window, then use operation={kind:setCameraMotionText,cellId,text} and guard.cells=[{cellId,expectedValueRevision}]. This preserves adopted motion media, generation draft, main image, dialogue and other cells. On conflict compare the new value rather than overwriting. Verify the exact changed cell and storyboard_compile_shot; no generation is needed.', fields: { bookId: id, guard: object, operation: object }, required: ['bookId', 'guard', 'operation'], write: true, op: 'commandId' },
  { name: 'storyboard_undo', method: 'undoStoryboardCommand', description: 'Undo a formal Storyboard command through its native conflict-protected semantic history. Billed generations are not refunded or resubmitted.', fields: { bookId: id, targetCommandId: id }, required: ['bookId', 'targetCommandId'], write: true, op: 'commandId' },
  { name: 'storyboard_redo', method: 'redoStoryboardCommand', description: 'Redo a formal Storyboard undo command through native identity and version guards.', fields: { bookId: id, targetCommandId: id }, required: ['bookId', 'targetCommandId'], write: true, op: 'commandId' },
  { name: 'storyboard_compile_shot', method: 'previewStoryboardShot', description: 'Compile a formal row into a frozen shot input. Pass overrides.configuration.modelConfigId for the selected video model; compilation does not submit generation.', fields: { bookId: id, rowId: id, overrides: object }, required: ['bookId', 'rowId'] },
  { name: 'storyboard_generate', method: 'startStoryboardCellGeneration', description: 'Submit a generation owned by the exact Storyboard cell through existing model validation. Read preflight contextToken before submitting.', fields: { target: object, expectedValueRevision: revision, expectedDraftRevision: revision, expectedContextToken: id, coverPreparationOperationId: id }, required: ['target', 'expectedValueRevision', 'expectedDraftRevision', 'expectedContextToken'], write: true, charge: true, op: 'commandId' },
  { name: 'storyboard_add_canvas', method: 'addStoryboardToCanvas', description: 'Link a formal Storyboard into an existing Canvas; Main allocates actual node identities. createVideoNodes optionally creates ordinary editable video targets but does not submit generation.', fields: { bookId: id, workspaceItemId: id, expectedGraphRevision: revision, rowIds: array, createVideoNodes: { type: 'boolean' } }, required: ['bookId', 'workspaceItemId', 'expectedGraphRevision'], write: true, op: 'commandId' },
  { name: 'storyboard_preflight', method: 'previewStoryboardCellGeneration', description: 'Preflight an exact Storyboard cell and obtain the context token required for generation.', fields: { bookId: id, rowId: id, columnId: id, cellId: id }, required: ['bookId', 'rowId', 'columnId', 'cellId'] },
  { name: 'storyboard_generation_read', method: 'getStoryboardGeneration', description: 'Reconcile a submitted Storyboard generation using its existing command identity.', fields: { existingCommandId: id, target: object }, required: ['existingCommandId', 'target'] },
  { name: 'storyboard_cancel', method: 'cancelStoryboardGeneration', description: 'Request cancellation of an existing Storyboard generation, preserving an unknown remote outcome.', fields: { existingCommandId: id, target: object }, required: ['existingCommandId', 'target'], write: true, cancel: true },
  { name: 'storyboard_recover', method: 'recoverStoryboardMaterialization', description: 'Recover already generated local materialization. Does not submit a new billable generation.', fields: { existingCommandId: id, target: object }, required: ['existingCommandId', 'target'], write: true },
  { name: 'storyboard_attach_library', method: 'attachStoryboardLibrarySelection', description: 'Adopt a validated managed original into a formal cell at the expected value revision.', fields: { target: object, expectedValueRevision: revision, entryId: id, placementId: id, expectedEntryRevision: revision, expectedPlacementRevision: revision, role: text, slotId: id }, required: ['target', 'expectedValueRevision', 'entryId', 'placementId', 'expectedEntryRevision', 'role'], write: true, op: 'commandId' },
  { name: 'storyboard_attach_director', method: 'attachStoryboardDirectorExport', description: 'Reference a completed managed Director export in the formal Storyboard cell.', fields: { target: object, expectedValueRevision: revision, exportId: id, role: text, slotId: id }, required: ['target', 'expectedValueRevision', 'exportId', 'role'], write: true, op: 'commandId' },
  { name: 'storyboard_excel_export', method: 'exportStoryboardExcel', description: 'Export the real formal Storyboard and media to Excel using the native save dialog. Requires user selection of a destination.', fields: { bookId: id, rowIds: array, columnOrder: array }, required: ['bookId'] },
  { name: 'director_create', method: 'createDirectorScene', description: 'Create a persisted editable Director scene with real object/camera identities.', fields: { title }, required: ['title'], write: true, op: 'operationId' },
  { name: 'director_read', method: 'getDirectorScene', description: 'Read the current saved Director scene, revision, activeShotId, shots and camera tracks. The saved selection does not include unsaved changes in the editor.', fields: { sceneId: id }, required: ['sceneId'], positional: 'sceneId' },
  { name: 'director_save', method: 'saveDirectorScene', description: 'Save validated objects, cameras, positions, keyframes and shots in the formal Director scene. Uses expectedRevision.', fields: { sceneId: id, expectedRevision: revision, content: object }, required: ['sceneId', 'expectedRevision', 'content'], write: true, op: 'operationId' },
  { name: 'director_edit', method: 'editDirectorScene', description: 'Apply shared Director edits. For a slow push-in use only {type:slow_push_in,shotId} with the saved activeShotId and revision from director_read. Main writes native camera keyframes, preserves scenery and other shots, and refuses complex or concurrently changed target tracks. Reread and resolve conflicts before retrying. Other edits: add/change/delete/duplicate object, add/change/delete camera, set/move/delete camera keys, set/delete position keys, bind_target.', fields: { sceneId: id, expectedRevision: revision, edits: { type: 'array', minItems: 1, maxItems: 200, items: object } }, required: ['sceneId', 'expectedRevision', 'edits'], write: true, op: 'operationId' },
  { name: 'director_render', method: 'startDirectorExport', description: 'Render a version-frozen real Director reference image/video and register its managed original.', fields: { sceneId: id, expectedRevision: revision, shotId: id, spec: object, kind: { enum: ['video', 'image'] }, imageFrame: revision, trajectory: object }, required: ['sceneId', 'expectedRevision', 'shotId', 'spec', 'kind'], write: true, cancel: true, op: 'operationId' },
  { name: 'director_export_read', method: 'getDirectorExport', description: 'Read actual Director render progress and managed result identity.', fields: { exportId: id }, required: ['exportId'], positional: 'exportId' },
  { name: 'director_render_cancel', method: 'cancelCreativeDirectorExport', description: 'Cancel only the specified Director export after Main authorizes its actual scene owner, without changing source or completed results.', fields: { exportId: id }, required: ['exportId'], write: true, cancel: true },
  { name: 'director_attach', method: 'attachDirectorExport', description: 'Adopt a completed managed Director export into an explicit Chat or Canvas target.', fields: { exportId: id, target: object }, required: ['exportId', 'target'], write: true, op: 'operationId' },
  { name: 'library_search', method: 'listWorkbenchLibrary', description: 'Search/paginate known managed originals, including recycled placements with trash:true. Preserve exact entry/placement identities and revisions; this read grants no restore, mutation, upload or filesystem authority.', fields: { scope: object, category: text, folderId: { anyOf: [id, { type: 'null' }] }, search: text, cursor: cursor(2048), limit: { type: 'integer', minimum: 1, maximum: 100 }, recursive: { type: 'boolean' }, trash: { type: 'boolean' } }, required: ['scope'] },
  { name: 'library_folder_impact', method: 'getWorkbenchFolderImpact', description: 'Read the exact native folder revision, descendant/placement counts and current deletion fingerprint within the granted folder subtree. This read does not confirm or perform deletion and grants no new authority.', fields: { folderId: id }, required: ['folderId'], positional: 'folderId' },
  { name: 'library_import', method: 'importGrantedFiles', description: 'Import relative files inside a previously granted project directory. Main resolves real paths and rejects traversal/symlinks. This is local import only.', fields: { grantId: id, relativePaths: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 2048 }, minItems: 1, maxItems: 500 } }, required: ['grantId', 'relativePaths'], write: true, cancel: true, op: 'operationId' },
  { name: 'library_text', method: 'createWorkbenchText', description: 'Register real editable text as a local managed library original.', fields: { title, content: text, format: { enum: ['plain', 'markdown'] }, folderId: { anyOf: [id, { type: 'null' }] } }, required: ['title', 'content', 'format', 'folderId'], write: true, op: 'operationId' },
  { name: 'library_preview', method: 'previewWorkbenchLibrary', description: 'Read a controlled original preview, not a user filesystem path.', fields: { entryId: id, placementId: id }, required: ['entryId', 'placementId'] },
  { name: 'library_export', method: 'exportWorkbenchLibrary', description: 'Export an actual managed library original through the native save dialog. Main validates the selected original and writes the user-selected local destination.', fields: { entryId: id, placementId: id }, required: ['entryId', 'placementId'], write: true },
  { name: 'library_prepare_asset', method: 'prepareWorkbenchLibraryAsset', description: 'Resolve a managed library original into a validated real generation asset.', fields: { entryId: id, placementId: id, expectedEntryRevision: revision, expectedPlacementRevision: revision }, required: ['entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'], write: true },
  { name: 'library_mutate', method: 'mutateWorkbenchLibrary', description: 'Organize the real library using validated semantic rename/category/folder/move/trash/restore operations. Revisions and any folder impact fingerprint are required by the business service.', fields: { type: text, entryId: id, expectedRevision: revision, category: text, included: { type: 'boolean' }, title, scope: object, parentId: { anyOf: [id, { type: 'null' }] }, name: title, folderId: { anyOf: [id, { type: 'null' }] }, position: revision, mode: text, confirmedPlacementCount: revision, expectedImpactFingerprint: id, placementIds: array, expectedRevisions: array }, required: ['type'], write: true, op: 'operationId' },
  { name: 'library_upload', method: 'uploadWorkbenchLibrary', description: 'Upload explicit managed originals to a configured connection only within a separate project cloud-transfer grant. Local directory import does not grant this operation.', fields: { entryIds: { type: 'array', items: id, minItems: 1, maxItems: 500 }, connectionId: id, folderId: { anyOf: [id, { type: 'null' }] } }, required: ['entryIds', 'connectionId', 'folderId'], write: true, upload: true, op: 'operationId' },
  { name: 'library_imports', method: 'listGrantedImports', description: 'Read this project\'s actual import batches and exact managed-original receipts.', fields: {} },
  { name: 'library_import_cancel', method: 'cancelGrantedImport', description: 'Cancel this project\'s existing import batch without deleting completed managed originals.', fields: { batchId: id }, required: ['batchId'], write: true, cancel: true },
  { name: 'template_search', method: 'queryWorkbenchTemplates', description: 'Search installed prompt and Canvas templates.', fields: { kind: text, search: text, cursor: cursor(2048), limit: revision, folderId: { anyOf: [id, { type: 'null' }] } } },
  { name: 'template_read', method: 'getWorkbenchTemplate', description: 'Read the exact installed prompt or Canvas template and optional immutable version before using it.', fields: { templateId: id, version: revision }, required: ['templateId'] },
  { name: 'template_apply', method: 'prepareCreativeCanvasTemplate', description: 'Preflight an installed Canvas template version. For a required media slot, prepare the selected local asset and pass slotBindings with slotId and assetId. Sequence recipes create independent editable tasks and do not execute at preflight or publication. Call project_publish_canvas with the returned operation to publish.', fields: { templateId: id, version: revision, title }, required: ['templateId', 'version', 'title'], write: true, op: 'operationId' },
  { name: 'template_save_prepare', method: 'prepareCreativeTemplateSave', description: 'Capture a real Canvas and referenced originals for a reusable template. Main freezes the source Canvas and optional template target under this exact project/session/work actor.', fields: { workspaceItemId: id, expectedGraphRevision: revision, metadata: object, includeExamples: { type: 'boolean' }, templateId: id, expectedTemplateRevision: revision }, required: ['workspaceItemId', 'expectedGraphRevision', 'metadata'], write: true, op: 'operationId' },
  { name: 'template_save_commit', method: 'commitCreativeTemplateSave', description: 'Publish your prepared template in the same project/session/work context. Main reauthorizes its frozen Canvas/template targets; the existing native operation is reused without regenerating media.', fields: { preparedOperationId: id }, required: ['preparedOperationId'], write: true },
  { name: 'project_publish_canvas', method: 'publishCreativeCanvas', description: 'Publish your inspected template/project import. A current_canvas destination merges into that exact existing graph at its captured revision; new_canvas creates a real task. Main revalidates the saved target and project scope.', fields: { preparedOperationId: id, title, confirmedExternalDependencyIds: array }, required: ['preparedOperationId'], write: true },
  { name: 'project_canvas_export_prepare', method: 'prepareCanvasProjectExport', description: 'Freeze an exact existing Canvas graph and required original closure for portable export.', fields: { workspaceItemId: id, expectedRevision: revision, format: { enum: ['folder', 'zip'] } }, required: ['workspaceItemId', 'expectedRevision', 'format'], write: true, op: 'operationId' },
  { name: 'project_canvas_export', method: 'exportCanvasProject', description: 'Export a real Canvas project through the native save destination. The capture remains version-bound.', fields: { workspaceItemId: id, expectedRevision: revision, format: { enum: ['folder', 'zip'] }, allowExternalDependencies: { type: 'boolean' } }, required: ['workspaceItemId', 'expectedRevision', 'format'], write: true, op: 'operationId' },
  { name: 'project_canvas_import_inspect', method: 'inspectCreativeCanvas', description: 'Inspect an actual folder/archive selected in the native dialog. Optional destination {kind:current_canvas,workspaceItemId,workflowId,expectedRevision} prepares a merge; omit it for a new Canvas. Review then project_publish_canvas.', fields: { format: { enum: ['folder', 'zip'] }, destination: object }, required: ['format'], write: true, op: 'operationId' },
  { name: 'project_canvas_import_read', method: 'readCreativeCanvasImport', description: 'Read your previously inspected import or merge and its exact saved destination without publishing again.', fields: { preparedOperationId: id }, required: ['preparedOperationId'] },
  { name: 'models_available', method: 'listProviderRuntimeCatalog', description: 'Read the public configured model catalog without credentials. Discovery alone does not prove runnable support.', fields: {} },
]
const specs: readonly Spec[] = [...baseSpecs.filter(spec=>!additionalCreativeDomainToolSpecs.some(extra=>extra.name===spec.name)),...additionalCreativeDomainToolSpecs]

function validate(input: unknown, spec: Spec): Record<string, unknown> {
  if (!libraryRecord(input)) throw new WorkbenchInputError('creative_tool_input_invalid', 'Invalid field: input')
  const unknownField = Object.keys(input).find(key => !(key in spec.fields))
  if (unknownField) throw new WorkbenchInputError('creative_tool_input_invalid', `Unknown field: ${unknownField}`)
  for (const field of spec.required ?? []) if (input[field] === undefined) throw new WorkbenchInputError('creative_tool_input_invalid', `Required field: ${field}`)
  for (const [key, value] of Object.entries(input)) checkSchema(value, spec.fields[key]!, key)
  if (spec.name === 'canvas_apply') assertCreativeCanvasNodeData(input.operations as readonly unknown[])
  validateCreativeDomainToolInput(spec.name,input)
  validateNativeChatToolInput(spec.name,input)
  validateNativeAssetToolInput(spec.name,input)
  if(spec.name==='native_observe')validateNativeObservationInput(input)
  rejectAuthorityFields(input)
  return structuredClone(input)
}
function checkSchema(value: unknown, schema: Field, field: string): void {
  if (Array.isArray(schema.type)) {
    if ((schema.type as string[]).some(type => { try { checkSchema(value, { ...schema, type }, field); return true } catch { return false } })) return
    throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  }
  if (Array.isArray(schema.oneOf)) {
    if (libraryRecord(value)) {
      const candidates=(schema.oneOf as Field[]).filter(candidate=>libraryRecord(candidate.properties)&&Object.entries(candidate.properties).some(([key,raw])=>libraryRecord(raw)&&Object.hasOwn(raw,'const')&&raw.const===value[key]))
      if(candidates.length===1){checkSchema(value,candidates[0]!,field);return}
    }
    const matches = (schema.oneOf as Field[]).filter(candidate => { try { checkSchema(value,candidate,field); return true } catch { return false } })
    if (matches.length === 1) return
    throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  }
  if (Object.hasOwn(schema,'const') && value !== schema.const || typeof value === 'string' && typeof schema.pattern === 'string' && !new RegExp(schema.pattern,'u').test(value)) throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  if (Array.isArray(schema.anyOf)) {
    if ((schema.anyOf as Field[]).some(candidate => { try { checkSchema(value, candidate, field); return true } catch { return false } })) return
    throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  const valid = schema.type === undefined || schema.type === 'null' && value === null || schema.type === 'string' && typeof value === 'string' && value.length >= Number(schema.minLength ?? 0) && value.length <= Number(schema.maxLength ?? 1_000_000) || schema.type === 'number' && typeof value === 'number' && Number.isFinite(value) && value >= Number(schema.minimum ?? -Number.MAX_VALUE) && value <= Number(schema.maximum ?? Number.MAX_VALUE) || schema.type === 'integer' && Number.isSafeInteger(value) && Number(value) >= Number(schema.minimum ?? 0) && Number(value) <= Number(schema.maximum ?? Number.MAX_SAFE_INTEGER) || schema.type === 'boolean' && typeof value === 'boolean' || schema.type === 'object' && libraryRecord(value) || schema.type === 'array' && Array.isArray(value) && value.length >= Number(schema.minItems ?? 0) && value.length <= Number(schema.maxItems ?? 1000)
  if (!valid) throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
  if (Array.isArray(value) && schema.items) value.forEach((entry,index)=>checkSchema(entry,schema.items as Field,`${field}[${index}]`))
  if (libraryRecord(value) && schema.type === 'object') {
    if (Object.keys(value).length < Number(schema.minProperties ?? 0) || Object.keys(value).length > Number(schema.maxProperties ?? Number.MAX_SAFE_INTEGER)) throw new WorkbenchInputError('creative_tool_input_invalid', `Invalid field: ${field}`)
    const properties = libraryRecord(schema.properties) ? schema.properties as Record<string, Field> : {}
    for (const key of schema.required as readonly string[] ?? []) if (value[key] === undefined) throw new WorkbenchInputError('creative_tool_input_invalid', `Required field: ${field}.${key}`)
    for (const [key, nested] of Object.entries(value)) {
      if (properties[key]) checkSchema(nested, properties[key], `${field}.${key}`)
      else if (schema.additionalProperties === false) throw new WorkbenchInputError('creative_tool_input_invalid', `Unknown field: ${field}.${key}`)
      else if (libraryRecord(schema.additionalProperties)) checkSchema(nested, schema.additionalProperties, `${field}.${key}`)
    }
  }
}
function rejectAuthorityFields(value: unknown, depth = 0): void {
  if (depth > 40) throw new WorkbenchInputError('creative_tool_input_invalid', 'Tool input nesting exceeds the limit.')
  if (Array.isArray(value)) { for (const item of value) rejectAuthorityFields(item, depth + 1); return }
  if (!libraryRecord(value)) return
  for (const [key, nested] of Object.entries(value)) {
    if (['actorId', 'actor', 'creativeProjectId', 'projectId', 'sessionId', 'workItemId', 'provenance', 'capabilityGrant', 'apiKey', 'credential', 'authorization', 'filePath', 'absolutePath'].includes(key)) throw new WorkbenchInputError('creative_tool_authority_invalid', 'Model arguments cannot supply authority, credentials or filesystem paths.')
    rejectAuthorityFields(nested, depth + 1)
  }
}
const refKeys: Readonly<Record<string, CreativeObjectRef['kind']>> = { workspaceItemId: 'task', targetWorkspaceItemId: 'task', workflowId: 'workflow', bookId: 'storyboard', sceneId: 'director_scene', exportId: 'director_export', entryId: 'library_entry', assetId: 'asset', templateId: 'template', runId: 'generation_run', sourceRunId: 'generation_run', animationId: 'animation' }
function references(value: unknown, canvasPlaceholders = false): CreativeObjectRef[] {
  const found = new Map<string, CreativeObjectRef>()
  const visit = (item: unknown, depth: number) => {
    if (depth > 12) return
    if (Array.isArray(item)) { for (const child of item.slice(0, 1000)) visit(child, depth + 1); return }
    if (!libraryRecord(item)) return
    // Frozen clip sources are provenance, not assets created or granted by a graph write.
    if (canvasPlaceholders && item.type === 'edit_sequence') return
    if (canvasPlaceholders && isCreativeCanvasPlaceholderNode(item)) {
      // An exact native upload placeholder names a local slot, not an existing
      // original. Keep checking every other field; a real asset node still
      // requires normal Main authorization for its actual assetId.
      for (const [key, child] of Object.entries(item)) if (key !== 'data' && child && typeof child === 'object') visit(child, depth + 1)
      return
    }
    for (const [key, kind] of Object.entries(refKeys)) if (typeof item[key] === 'string') {
      const version = (kind === 'template' ? item.expectedTemplateRevision : kind === 'library_entry' ? item.expectedEntryRevision : undefined) ?? item.expectedRevision ?? item.expectedGraphRevision ?? item.expectedWorkflowRevision ?? item.revision ?? item.graphRevision
      const ref = { kind, id: item[key] as string, ...(typeof version === 'number' ? { revision: version } : {}), ...(kind === 'library_entry' && typeof item.placementId === 'string' ? { parentId: item.placementId } : {}) }
      found.set(`${kind}:${ref.id}`, ref)
    }
    // Bulk selection carries exactly the same authority as a singular entryId.
    // Iterating string array values alone cannot recover their semantic kind.
    if (Array.isArray(item.entryIds)) for (const value of item.entryIds) if (typeof value === 'string') {
      found.set(`library_entry:${value}`, { kind: 'library_entry', id: value })
    }
    for (const child of Object.values(item)) if (child && typeof child === 'object') visit(child, depth + 1)
  }
  visit(value, 0)
  return [...found.values()]
}
function safeResult(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return value.map(item => safeResult(item, depth + 1))
  if (!libraryRecord(value)) return value
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== undefined && !/^(?:apiKey|key|secret|password|authorization|credential.*|filePath|localFilePath|absolutePath|relativePath|sourcePath|mediaDirectoryPath|privateData|private_json|requestHeaders|responseHeaders)$/iu.test(key)).map(([key, item]) => [key, safeResult(item, depth + 1)]))
}
function phase(result: unknown, readOnly = false): CreativeToolReceipt['phase'] {
  if (Array.isArray(result)) {
    const phases = result.map(item => phase(item, readOnly))
    // Lists may contain an unresolved generation beside completed history.
    // The receipt must expose that uncertainty; reads still never grant delivery credit.
    return phases.includes('outcome_unknown') ? 'outcome_unknown' : phases.includes('accepted') ? 'accepted' : phases.includes('waiting') ? 'waiting' : phases.length > 0 && phases.every(value => value === 'cancelled') ? 'cancelled' : 'completed'
  }
  if (!libraryRecord(result)) return 'completed'
  if (result.unknown || ['submission_unknown', 'cancel_unknown', 'interrupted'].includes(String(result.status ?? result.state))) return 'outcome_unknown'
  if (libraryRecord(result.task) && libraryRecord(result.task.error) && ['video_task_submission_unknown', 'video_task_cancellation_unknown'].includes(String(result.task.error.code))) return 'outcome_unknown'
  if (result.cancelled === true || result.status === 'cancelled' || result.state === 'cancelled') return 'cancelled'
  if (result.ok === false && !readOnly) throw new KnownToolRejectionError(String(libraryRecord(result.rejected) ? result.rejected.code : libraryRecord(result.conflict) ? result.conflict.code : result.code ?? 'creative_business_rejected'), 'The native service rejected this operation. Read its field diagnostics before correcting it.', 'not_executed', nativeDiagnostics(result, ''))
  if (['queued', 'accepted', 'running', 'preparing', 'prepared', 'submitting', 'submitted', 'finalizing', 'rendering', 'encoding', 'verifying', 'publishing', 'materialization_pending'].includes(String(result.status ?? result.state))) return 'accepted'
  if (result.status === 'failed' || result.state === 'failed') {
    if (readOnly) return 'completed'
    throw new KnownToolRejectionError('creative_execution_failed', 'The business execution failed; its existing result and history were retained.', 'failed')
  }
  if (libraryRecord(result.run)) return phase(result.run, readOnly)
  return 'completed'
}

/** Read responses are context, never proof of a newly delivered work product. */
function deliveries(spec: Spec, input: Record<string, unknown>, result: unknown): CreativeObjectRef[] {
  if (!spec.write || isCanvasLocalMediaStart(spec.name) || !libraryRecord(result)) return []
  // Original provenance describes the source, not a newly owned delivery.
  // A prepared asset must never promote its read-only Library selection into
  // project ownership or grant later mutations of the original.
  // A Storyboard document contains a projection workflow plus source media
  // provenance. Those are not new editable Canvas owners or new originals.
  if (spec.name === 'canvas_edit_project_patch') {
    const project = libraryRecord(result.project) ? result.project : undefined
    return project && typeof project.id === 'string' && typeof project.revision === 'number'
      ? [{ kind: 'edit_project', id: project.id, revision: project.revision }] : []
  }
  const refs = spec.name === 'library_prepare_asset' || spec.name.startsWith('canvas_sequence_') || spec.name.startsWith('storyboard_') && spec.name !== 'storyboard_add_canvas' ? [] : references(result, true)
  const add = (kind: CreativeObjectRef['kind'], value: unknown, parentId?: string) => {
    if (!libraryRecord(value) || typeof value.id !== 'string') return
    const ref: CreativeObjectRef = { kind, id: value.id, ...(typeof value.revision === 'number' ? { revision: value.revision } : {}), ...(parentId ? { parentId } : {}) }
    if (!refs.some(old => creativeObjectIdentity(old) === creativeObjectIdentity(ref) && old.revision === ref.revision)) refs.push(ref)
  }
  if (['director_create', 'director_save', 'director_edit', 'director_restore', 'director_copy_export_source', 'director_add_image_plane'].includes(spec.name)) add('director_scene', result)
  if (spec.name === 'director_render') add('director_export', { ...result, revision: result.sceneRevision }, typeof result.sceneId === 'string' ? result.sceneId : undefined)
  if (spec.name.startsWith('storyboard_') && spec.name !== 'storyboard_add_canvas') {
    const book = libraryRecord(result.book) ? result.book : libraryRecord(result.document) && libraryRecord(result.document.book) ? result.document.book : undefined
    const bookId = book?.bookId ?? result.bookId ?? input.bookId ?? (libraryRecord(input.target) ? input.target.bookId : undefined)
    if (typeof bookId === 'string') refs.push({ kind: 'storyboard', id: bookId, ...(typeof book?.revision === 'number' ? { revision: book.revision } : {}) })
  }
  if (['chat_text_write', 'chat_text_restore'].includes(spec.name)) add('chat_message', result, String(input.workspaceItemId))
  if (spec.name === 'library_text') add('library_entry', result)
  // The mutation receipt revision is the global library revision, not the
  // newly created folder's CAS revision. Record the real identity without it.
  if (spec.name === 'library_mutate' && input.type === 'create_folder' && typeof result.folderId === 'string') refs.push({ kind: 'library_folder', id: result.folderId })
  if (spec.name === 'library_prepare_asset') add('asset', result)
  if (spec.name === 'template_save_commit') add('template', result)
  if (['canvas_generate', 'generation_cancel'].includes(spec.name)) add('generation_run', result)
  if (libraryRecord(result.run)) add('generation_run', result.run)
  if (spec.name === 'canvas_bind_asset' && libraryRecord(result.adoptedCandidate)) {
    add('generation_run', { id: result.adoptedCandidate.runId })
  }
  if (libraryRecord(result.workflow)) {
    add('workflow', result.workflow)
    const ids = new Set(Array.isArray(result.changedNodeIds) ? result.changedNodeIds : [])
    if (Array.isArray(result.workflow.nodes)) for (const node of result.workflow.nodes) if (libraryRecord(node) && ids.has(node.id)) add('canvas_node', { ...node, revision: result.workflow.revision }, String(result.workflow.id))
  }
  if (spec.name === 'chat_image_generate' && typeof result.taskId === 'string') refs.push({ kind: 'image_task', id: result.taskId, parentId: String(input.workspaceItemId) })
  if (['chat_video_generate', 'chat_video_recover'].includes(spec.name) && typeof result.taskId === 'string') refs.push({ kind: 'video_task', id: result.taskId, parentId: String(input.workspaceItemId) })
  return refs
}

/** Registry exposes only operations backed by bound production Main services. */
export class CreativeBusinessTools {
  private readonly available: readonly Spec[]
  constructor(private readonly d: {
    ports: CreativeBusinessPorts; journal: CreativeToolJournal
    authorize(scope: CreativeToolScope, targets: readonly CreativeObjectRef[], access: 'read' | 'write', tool: string): Promise<void>
    onCreated?(scope: CreativeToolScope, refs: readonly CreativeObjectRef[], tool: string, result: unknown): Promise<void>
  }) { this.available = specs.filter(spec => typeof d.ports[spec.method] === 'function').map(spec=>({...spec,fields:{...spec.fields,...creativeDomainToolFields[spec.name],...nativeChatToolFields[spec.name],...nativeAssetToolFields[spec.name]}})) }
  catalog(): readonly CreativeToolDescriptor[] {
    return this.available.map(spec => versionNativeDescriptor({ name: spec.name, description: spec.description, inputSchema: spec.name==='native_observe'?nativeObservationInputSchema:nativeAssetToolInputSchemas[spec.name]??{ type: 'object', properties: spec.fields, required: spec.required ?? [], additionalProperties: false }, outputSchema: nativeReceiptSchema, access: spec.write ? 'write' : 'read', mayCharge: !!spec.charge, mayUpload: !!spec.upload, cancellable: !!spec.cancel, idempotency: spec.write ? 'operation_receipt' : 'read', capability: spec.capability ?? spec.name },String(spec.method)))
  }
  capabilities(): readonly CreativeToolCapability[] { return specs.map(spec => ({ capability: spec.capability ?? spec.name, tool: spec.name, status: this.available.some(item=>item.name===spec.name) ? 'implemented' : 'unsupported', ...(!this.available.some(item=>item.name===spec.name) ? { reason: 'No production Main application service is bound.' } : {}) })) }
  fingerprint(name:string,rawInput:unknown,scope:CreativeToolScope):string {
    const spec=this.available.find(item=>item.name===name)
    if(!spec)throw new KnownToolRejectionError('creative_tool_unavailable','This native tool is unavailable.')
    try{return workbenchFingerprint({tool:name,input:validate(rawInput,spec),projectId:scope.projectId,sessionId:scope.sessionId,workItemId:scope.workItemId})}catch(error){if(error instanceof WorkbenchInputError){const path=/(?:field: |Required field: |Unknown field: )(.+)$/u.exec(error.message)?.[1]??'input';throw new KnownToolRejectionError(error.code,error.message,'not_executed',[{code:error.code,category:'parameter',path,messageZh:`字段 ${path} 无效，尚未执行，请按契约修正。`,messageEn:error.message,effect:'none',operationId:scope.operationId,recovery:'after_correction'}])}throw error}
  }
  async execute(name: string, rawInput: unknown, scope: CreativeToolScope, canvasHumanRetry?: CanvasHumanRetryControl, firstFrameAuthority?: (candidate: NonNullable<ReturnType<typeof exactSelectedFirstFramePin>>) => Promise<CreativeObjectRef | undefined>): Promise<CreativeToolReceipt> {
    const spec = this.available.find(item => item.name === name)
    if (!spec) throw new WorkbenchInputError('creative_tool_unavailable', 'This tool has no registered production implementation.')
    libraryIdentity(scope.projectId); libraryIdentity(scope.sessionId); libraryIdentity(scope.operationId); if (scope.workItemId) libraryIdentity(scope.workItemId)
    // Only this pure validation boundary can prove that a malformed request has
    // not executed. Never apply the same conversion to service/receipt errors.
    let input: Record<string, unknown>
    try { input = validate(rawInput, spec) } catch (error) {
      if (error instanceof WorkbenchInputError) {
        const path = /(?:field: |Required field: |Unknown field: )(.+)$/u.exec(error.message)?.[1] ?? 'input'
        throw new KnownToolRejectionError(error.code, `工具参数无效，尚未执行。请按工具结构修正后重新操作。 Tool arguments were rejected before execution. ${error.message}${name === 'canvas_apply' ? ' canvas_apply.operations must contain native objects {type,nodes/edges/...}, not JSON strings; nodes require {id,type,position:{x,y},data} and edges require {id,sourceNodeId,sourceHandle,targetNodeId,targetHandle,order}.' : ''}`, 'not_executed', [{code:error.code,category:'parameter',path,messageZh:`字段 ${path} 无效，尚未执行，请按契约修正。`,messageEn:error.message,effect:'none',operationId:scope.operationId,recovery:'after_correction'}])
      }
      throw error
    }
    const exactPin = name === 'canvas_apply' && !scope.workItemId && canvasHumanRetry?.expectedOperationRevision === undefined && firstFrameAuthority
      ? exactSelectedFirstFramePin(input) : undefined
    const authorizationTargets = async () => {
      const resolved = await this.d.ports.resolveBusinessToolTargets?.(name, input, scope) ?? []
      // Only the trusted Main resolver may replace an audio execution identity
      // with its verified native Chat owner. A caller-supplied run/parent cannot.
      const verifiedAudioOwner = name.startsWith('chat_audio_') && typeof input.runId === 'string' && resolved.some(ref => ref.kind === 'task' && ref.id === input.workspaceItemId)
      const selectedSource = exactPin ? await firstFrameAuthority?.(exactPin) : undefined
      const targets = references(input, name === 'canvas_apply').filter(ref => ref.kind !== 'generation_run' ||
        !(verifiedAudioOwner || selectedSource?.kind === 'canvas_node' && ref.id === exactPin?.pin.runId))
      if (selectedSource?.kind === 'canvas_node') targets.push(selectedSource)
      if (name === 'canvas_sequence_create') targets.push(...canvasSequenceTargets(input as NativeCanvasSequenceCreateRequest))
      if (name.startsWith('canvas_edit_project_')) targets.push({ kind: 'canvas_node', id: String(input.nodeId), parentId: String(input.workflowId), revision: Number(input.expectedGraphRevision) })
      if (name === 'canvas_sequence_patch') targets.push(...canvasSequencePatchTargets(input as NativeCanvasSequencePatchRequest))
      if (isCanvasLocalMediaStart(name)) targets.push({ kind: 'canvas_node', id: String(input.nodeId), parentId: String(input.workflowId), revision: Number(input.expectedGraphRevision) })
      for (const target of resolved) if (!targets.some(existing => existing.kind === target.kind && existing.id === target.id)) targets.push(target)
      // Even a partial composition must retain the folder owner check. The
      // production resolver supplies its exact revision and complete subtree.
      if (name === 'library_folder_impact' && !targets.some(ref => ref.kind === 'library_folder' && ref.id === input.folderId)) targets.push({ kind: 'library_folder', id: libraryIdentity(input.folderId) })
      return targets
    }
    if(canvasHumanRetry && (name!=='canvas_apply'||scope.workItemId||!this.d.ports.proveOriginalCanvasPrepared||!this.d.ports.retryOriginalCanvasPrepared))
      throw new KnownToolRejectionError('canvas_retry_not_proven','The native human retry is unavailable for this action.')
    const targets = await authorizationTargets()
    await this.d.authorize(scope, targets, spec.write ? 'write' : 'read', name)
    const fingerprint = workbenchFingerprint({ tool: name, input, projectId: scope.projectId, sessionId: scope.sessionId, workItemId: scope.workItemId })
    return this.d.journal.run({ operationId: scope.operationId, fingerprint, tool: name, scope, ...(['canvas_bind_asset', 'library_prepare_asset'].includes(name)||canvasHumanRetry ? { args: structuredClone(input) } : {}), ...(canvasHumanRetry?{canvasHumanRetry}:{}) }, async () => {
      if (exactPin) {
        const latest = await authorizationTargets()
        // Refuse before dispatch if the current active frame proof vanished.
        if (targets.some(ref => ref.kind === 'canvas_node' && ref.id === exactPin.pin.sourceNodeId) &&
          !latest.some(ref => ref.kind === 'canvas_node' && ref.id === exactPin.pin.sourceNodeId))
          throw new KnownToolRejectionError('canvas_selected_first_frame_changed', 'The selected original or its active Canvas binding changed; select it again.')
        await this.d.authorize(scope, latest, 'write', name)
      }
      if (spec.charge) await this.d.ports.authorizeGenerationCloudTransfer?.(name, input, scope)
      if (spec.op) input[spec.op] = scope.operationId
      const canvasLocalMedia = isCanvasLocalMediaTool(name)
      const localMediaReader = name === CANVAS_RUN_LOCAL_MEDIA_RECIPE || name === CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ
        ? CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ : CANVAS_RENDER_SEQUENCE_READ
      const canvasHistory = name === 'canvas_undo' || name === 'canvas_redo'
      if (name.startsWith('canvas_sequence_') || name.startsWith('canvas_edit_project_') || canvasLocalMedia || canvasHistory) input.scope = scope
      if (name === 'chat_text_write') { input.role = 'assistant'; input.provenance = { sessionId: scope.sessionId, operationId: scope.operationId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}) } }
      if (name === 'storyboard_apply') input.clientId = `harness:${scope.sessionId}`
      if (['storyboard_generation_read', 'storyboard_cancel', 'storyboard_recover'].includes(name)) { input.commandId = input.existingCommandId; delete input.existingCommandId }
      if (['project_create_task', 'project_list_tasks', 'library_import', 'library_imports', 'library_import_cancel', 'generation_read', 'generation_cancel', 'director_render_cancel', 'delivery_collect', 'native_observe', 'canvas_bind_asset', 'canvas_create_nodes', 'canvas_prepare_mask_edit', 'canvas_apply', 'canvas_undo', 'canvas_redo', 'project_canvas_import_inspect', 'project_canvas_import_read', 'project_publish_canvas', 'template_apply', 'template_save_prepare', 'template_save_commit', 'chat_text_to_canvas', 'chat_text_to_library', 'chat_result_to_canvas', 'chat_media_draft', 'chat_media_save_draft', 'chat_video_recover'].includes(name)) input.scope = scope
      if (name === 'project_publish_canvas') { input.operationId = input.preparedOperationId; delete input.preparedOperationId }
      const fn = this.d.ports[spec.method] as (request: never, second?: never) => Promise<unknown>
      const invoke = async () => name === 'library_preview' || name === 'library_export'
        ? await fn(input.entryId as never, input.placementId as never)
        : canvasHumanRetry?.expectedOperationRevision!==undefined ? await this.d.ports.retryOriginalCanvasPrepared!(input as CreativeCanvasCommand)
        : name.startsWith('canvas_sequence_') || name.startsWith('canvas_edit_project_') || canvasLocalMedia || canvasHistory ? await fn(input as never, (async () => {
          await this.d.authorize(scope, targets, spec.write ? 'write' : 'read', name)
        }) as never)
        : name === 'canvas_generate' ? await fn(input as never, (async (requirements: CanvasGenerationTransferRequirements) => {
          const current = await authorizationTargets()
          await this.d.authorize(scope, current, 'write', name)
          await this.d.ports.authorizeCanvasGenerationTransfer?.(requirements, scope)
          targets.splice(0, targets.length, ...current)
        }) as never)
        : name === 'chat_image_generate' || name === 'chat_video_generate' ? await fn(input as never, (async (request: object) => {
          // Native preparation fixes the actual default model and managed media.
          // Recheck that exact request before a coordinator may admit a task;
          // a configuration/default change since initial admission grants nothing.
          const current = await authorizationTargets()
          await this.d.authorize(scope, current, 'write', name)
          await this.d.ports.authorizeGenerationCloudTransfer?.(name, { ...input, request }, scope)
          targets.splice(0, targets.length, ...current)
        }) as never)
        : name === 'template_read' ? await fn(input.templateId as never, input.version as never)
        : ['library_mutate', 'library_text', 'library_upload', 'chat_text_to_library', 'chat_audio_to_library', 'template_save_prepare', 'template_save_commit', 'generation_cancel', 'director_render_cancel', 'chat_video_recover'].includes(name) ? await fn(input as never, (async () => {
          // Recovery's native admission validates its live VideoToolData snapshot
          // inside the native transaction. Re-reading the same JSON path here
          // would deadlock its non-reentrant serialization queue. These exact
          // task targets were already resolved by Main before invocation.
          const current = name === 'chat_video_recover' ? [...targets] : await authorizationTargets()
          await this.d.authorize(scope, current, 'write', name)
          targets.splice(0, targets.length, ...current)
        }) as never)
        : await fn((spec.positional ? input[spec.positional] : input) as never)
      const result = name.startsWith('storyboard_') ? await atLocalCasBoundary('storyboard',invoke) : name.startsWith('director_') ? await atLocalCasBoundary('director',invoke) : name.startsWith('library_') ? await atLocalCasBoundary('library',invoke) : await invoke()
      if (name === 'delivery_collect') {
        const receipt = result as CreativeToolReceipt
        if (receipt.operationId !== scope.operationId || receipt.projectId !== scope.projectId || receipt.sessionId !== scope.sessionId || receipt.workItemId !== scope.workItemId || receipt.tool !== name) throw new WorkbenchInputError('creative_delivery_receipt_invalid', 'Main returned a delivery receipt for another operation.')
        if (this.d.onCreated && receipt.phase === 'completed') await this.d.onCreated(scope, receipt.artifacts, name, receipt.result)
        return projectNativeReceipt(receipt,true)
      }
      // The local job owns its terminal receipt, including failed and interrupted jobs.
      const localState = canvasLocalMedia && libraryRecord(result) ? result.state : undefined
      const state = localState === 'unknown' ? 'outcome_unknown' : phase(result, !spec.write || canvasLocalMedia)
      const artifacts = deliveries(spec, input, result)
      if (this.d.onCreated && spec.write && state !== 'outcome_unknown' && state !== 'cancelled') await this.d.onCreated(scope, artifacts, name, result)
      // Closed native DTOs have their own positive transport projection. A
      // generic secret-name filter would remove legitimate parameter `key`
      // fields before that projection and corrupt real model catalogs.
      const publicResult = schemaForNativeChatCanvasResult(name) ? result : safeResult(result)
      const awaitingAvAdoption = canvasLocalMedia && libraryRecord(result) && result.errorCode === 'workflow_av_resume_required'
      return projectNativeReceipt({ operationId: scope.operationId, tool: name, projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), phase: state, targets, readVersions: targets.filter(ref => ref.revision !== undefined), artifacts, result: publicResult, warnings: state === 'outcome_unknown' ? ['Execution outcome requires reconciliation. Do not submit a replacement.'] : [], nextActions: awaitingAvAdoption ? ['Use canvas_run_local_media_recipe with resumeOperationId, the original output node and graph revision, and no new name. This continues only the confirmed undispatched step.'] : canvasLocalMedia && (state === 'accepted' || state === 'outcome_unknown') ? [`Read ${localMediaReader} with the original job operationId and workflowId.`] : state === 'accepted' ? ['Read the existing execution by returned identity.'] : state === 'outcome_unknown' ? ['Reconcile the same operation identity.'] : [] }, !spec.write)
    })
  }
}
