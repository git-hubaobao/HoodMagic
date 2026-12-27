import type {
  CreateImageTaskRequest,
  ImageArtifactPublicDto,
  ImageTask,
  ImageTaskEvent,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import type {
  ActiveWorkspaceItem,
  ChatGenerationMode,
  ChatVideoDraft,
  PromptTemplate,
  PromptTemplateCategory,
  PromptTemplateCategoryDraft,
  PromptTemplateDraft,
  PromptTemplateFilters,
  TextLibraryFormat,
  TextLibraryItem,
  UsageFilters,
  UsageRecord,
  VideoFolder,
  VideoSessionState,
  VideoToolSettings,
  WorkspaceItem,
} from '@hoodmagic/storage'
import type { ApplicationRuntimeIpcApi } from './ipc/applicationRuntimeIpcApi'
import type { CreativeApi } from './creative/contracts'
import type { ChatTextRecordsApi } from './workbench/chatText'
import type { AnimationApi } from './animation/contracts'
import type {
  CreateCanvasGenerationNodeFromMaterialRequest,
  CreateCanvasGenerationNodeFromMaterialResult,
} from './ipc/canvasGenerationNodeCreation'
import type {
  AddManagedProviderModelRequest,
  ManagedProviderModelPublicDto,
  ProviderInstallationDefinitionsPublicDto,
  ProviderInstallationPublicDto,
  ProviderInstallationTestResultPublicDto,
  ProviderModelSyncResultPublicDto,
  ProviderRuntimeCatalogPublicDto,
  RemoveManagedProviderModelRequest,
  RemoveManagedProviderModelsRequest,
  RemoveProviderInstallationRequest,
  SetDefaultManagedProviderModelRequest,
  SetDefaultManagedProviderModelResultPublicDto,
  SetManagedProviderModelEnabledRequest,
  SetProviderInstallationEnabledRequest,
  SyncProviderModelsRequest,
  TestProviderInstallationRequest,
  UpsertProviderInstallationRequest,
} from './providerConfigurationV5Contracts'
import type {
  InspectProviderInstallationRemovalRequest,
  ProviderInstallationRemovalInspectionPublicDto,
  AddSelectedProviderModelsRequest,
  AddSelectedProviderModelsResultPublicDto,
  CancelProviderModelPreviewRequest,
  PreviewProviderModelsRequest,
  ProviderModelPreviewPublicDto,
  RenameManagedProviderModelRequest,
} from './providerInstallationContracts'

export type * from './providerConfigurationV5Contracts'
import type { ChatMediaWindowMainApi } from './ipc/chatMediaWindow'
import type { CanvasMediaWindowMainApi } from './ipc/canvasMediaWindow'
import type { NetworkConfigurationIpcApi } from './ipc/networkConfiguration'

export type TextLibraryItemSummary = Omit<TextLibraryItem, 'content'>
export type TextLibraryItemDto = TextLibraryItem

export type CreateTextLibraryItemRequest = Readonly<{
  title: string
  content: string
  format?: TextLibraryFormat
}>

export type CreateTextLibraryItemResult = Readonly<{
  item: TextLibraryItemSummary
  duplicate: boolean
}>

export type ListTextLibraryItemsRequest = Readonly<{
  search?: string
}>

export type GetTextLibraryItemRequest = Readonly<{
  id: string
}>

export type RemoveTextLibraryItemRequest = GetTextLibraryItemRequest

export type RemoveTextLibraryItemResult = Readonly<{
  removed: boolean
}>

export type ExportTextDocumentRequest = Readonly<{
  name: string
  content: string
  format: 'text' | 'markdown'
}>

export type ExportTextDocumentResult = Readonly<{
  cancelled: boolean
}>

import type {
  AssetGroup,
  AssetGroupListResult,
  AssetItem,
  AssetLibraryKind,
  AssetListRequest,
  AssetListResult,
  CreateAssetRequest,
  ImportLocalAssetsRequest,
  LocalAssetImportResult,
  LocalAssetUploadPlan,
  LocalFileUploadRequest,
  LocalFileUploadResult,
  ObjectStorageConfig,
  ObjectStorageTestResult,
  ObjectStorageUploadResult,
  VideoGenerationRequest,
  VideoTask,
  VideoTaskEventCallback,
  WorkflowDocument,
  WorkflowEventCallback,
  WorkflowNodeRun,
} from '@hoodmagic/video-core'
import type { AssetPromotionIpcApi } from './assetPromotion'

export type { VideoTaskEvent, WorkflowEvent } from '@hoodmagic/video-core'

export * from './assetPromotion'
export {
  CANVAS_GENERATION_IPC_CHANNELS,
  type CanvasTextGenerationRequest,
  type CanvasTextGenerationResult,
} from './ipc/canvasGeneration'
export * from './videoIpcChannels'

import type { CanvasTextGenerationRequest, CanvasTextGenerationResult } from './ipc/canvasGeneration'
import type { GenerationIpcApi } from './ipc/generationApi'
import type { UsageCsvKind } from './usageCsv'

export * from './ipc/generationApi'
export * from './videoContracts'

export type ExportUsageCsvRequest = {
  kind: UsageCsvKind
  filters?: UsageFilters
}

export type ExportUsageCsvResult = { cancelled: true } | { cancelled: false; filePath: string }

export type FileCommandResult<T> = { cancelled: true } | { cancelled: false; value: T }

export type PromptTemplateLibraryDto = {
  categories: PromptTemplateCategory[]
  templates: PromptTemplate[]
}

export type PromptTemplateImportSummaryDto = {
  importedCount: number
  updatedCount: number
  skippedCount: number
  errorCount: number
}

export type PromptTemplateImportValueDto = {
  library: PromptTemplateLibraryDto
  summary: PromptTemplateImportSummaryDto
}

export type PromptTemplateExportSummary = {
  schemaVersion: 2
  kind: 'media-prompt-pack'
  templateCount: number
  categoryCount: number
}

export type UpsertPromptTemplateCategoryRequest = {
  category: PromptTemplateCategoryDraft
}

export type RemovePromptTemplateCategoryRequest = { categoryId: string }
export type PromptTemplateUpsertInput = Omit<PromptTemplateDraft, 'source'>
export type UpsertPromptTemplateRequest = { template: PromptTemplateUpsertInput }
export type RemovePromptTemplateRequest = { templateId: string }

export type ExportPromptTemplatePackRequest = {
  templateIds: string[]
  name: string
  description?: string
}

export type ImageCredentialStatusPublicDto = {
  profileId: string
  hasApiKey: boolean
}

export type ImageConnectionTestPlanPublicDto = {
  confirmationToken: string
  providerProfileId: string
  modelConfigId: string
  expiresAt: string
  mayIncurCharge: true
  request: {
    prompt: string
    size: string
    quality: CreateImageTaskRequest['quality']
    outputFormat: CreateImageTaskRequest['outputFormat']
    count: 1
  }
}

export type ImageConnectionTestResultPublicDto = {
  providerProfileId: string
  modelConfigId: string
  succeeded: true
  mayIncurCharge: true
}

export type StageImageReferenceEntry = {
  name: string
  declaredMimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  bytes: ArrayBuffer
}

export type StageImageReferencesRequest = { entries: StageImageReferenceEntry[] }
export type StageImageArtifactReferenceRequest = { artifactId: string }
export type ReleaseImageReferencesRequest = { referenceIds: string[] }
export type ListImageArtifactsRequest = { taskId?: string }
export type DownloadImageArtifactResult = { cancelled: boolean }

export type SaveWorkflowRequest = {
  workflow: WorkflowDocument
  expectedRevision: number
}

export type RunWorkflowNodeRequest = {
  workflowId: string
  nodeId: string
  expectedRevision: number
  commandId: string
}

export type RetryWorkflowRunRequest = {
  workflowId: string
  runId: string
  expectedRevision: number
  commandId: string
}

export type SelectWorkflowRunRequest = {
  workflowId: string
  nodeId: string
  runId: string
  expectedRevision: number
  outputId?: string
}

export type CancelWorkflowRunRequest = {
  workflowId: string
  runId: string
}

export type CreateWorkspaceItemRequest = {
  kind: 'chat' | 'canvas'
  title: string
  folderId?: string
}

export type VideoToolSessionState = VideoSessionState & {
  folders: VideoFolder[]
  workspaceItems: WorkspaceItem[]
  activeWorkspaceItem?: ActiveWorkspaceItem
}

export type VideoToolAssetListRequest = AssetListRequest & {
  allPages?: boolean
  forceRefresh?: boolean
}

export type VideoToolApi = import('./ipc/arkPortraits').ArkPortraitApi & import('./ipc/arkAssetDrafts').ArkAssetDraftApi & import('./ipc/googleImageVideoInputs').GoogleImageVideoApi & import('./ipc/klingEditSession').KlingEditSessionApi & import('./ipc/miniMaxContext').H3ContextApi & import('./ipc/miniMaxRegeneration').H3RegenerationApi & import('./ipc/googleGroundedImages').GoogleGroundedImageApi & import('./ipc/openAiConversations').OpenAiConversationResourceApi & import('./ipc/animateAnyoneResources').AnimateAnyoneResourceApi & import('./ipc/klingElements').KlingElementApi & import('./workbench/storyboardContracts').StoryboardApi & import('./ipc/associatedAudioVideo').AssociatedAudioVideoApi & import('./ipc/chatResultCanvasTransfer').ChatResultCanvasTransferApi & import('./workbench/director').DirectorApi & import('./workbench/chatAudio').ChatAudioApi & import('./workbench/templates').WorkbenchTemplatesApi & import('./workbench/portableProject').PortableProjectApi & import('./workbench/importedResults').ImportedResultsApi & import('./workbench/libraryContracts').WorkbenchLibraryApi & import('./usage/canonicalUsageTypes').CanonicalUsageApi & import('./ipc/canvasRecovery').CanvasRecoveryApi & import('./ipc/windowLifecycle').WindowLifecycleApi & import('./ipc/videoAnnotation').VideoAnnotationApi & import('./ipc/voiceResources').VoiceResourceApi & AssetPromotionIpcApi &
  GenerationIpcApi &
  ApplicationRuntimeIpcApi & ChatMediaWindowMainApi & CanvasMediaWindowMainApi & NetworkConfigurationIpcApi & CreativeApi & ChatTextRecordsApi & import('./ipc/editProjects').EditProjectIpcApi & {
    photoEditor: import('./photo-editor').PhotoApi
    animation: AnimationApi
    generateCanvasText: (request: CanvasTextGenerationRequest) => Promise<CanvasTextGenerationResult>
    getSettings: () => Promise<VideoToolSettings>
    saveSettings: (settings: VideoToolSettings) => Promise<VideoToolSettings>
    patchUserPreferences: (request: import('@hoodmagic/storage').PatchUserPreferencesRequest) => Promise<import('@hoodmagic/storage').UserPreferenceReceipt>
    getSessionState: () => Promise<VideoToolSessionState>
    createFolder: (name: string) => Promise<VideoToolSessionState>
    renameFolder: (folderId: string, name: string) => Promise<VideoToolSessionState>
    deleteFolder: (folderId: string) => Promise<VideoToolSessionState>
    createWorkspaceItem: (request: CreateWorkspaceItemRequest) => Promise<VideoToolSessionState>
    setActiveWorkspaceItem: (itemId: string) => Promise<VideoToolSessionState>
    renameWorkspaceItem: (itemId: string, title: string) => Promise<VideoToolSessionState>
    setChatVideoDraft: (itemId: string, draft: ChatVideoDraft) => Promise<ChatVideoDraft | void>
    setChatGenerationMode: (itemId: string, mode: ChatGenerationMode) => Promise<void>
    moveWorkspaceItem: (itemId: string, folderId?: string) => Promise<VideoToolSessionState>
    deleteWorkspaceItem: (itemId: string) => Promise<VideoToolSessionState>
    createConversation: (projectId?: string | null) => Promise<VideoSessionState>
    setActiveConversation: (conversationId: string) => Promise<VideoSessionState>
    setActiveProject: (projectId: string) => Promise<VideoSessionState>
    createProject: (name: string) => Promise<VideoSessionState>
    deleteProject: (projectId: string) => Promise<VideoSessionState>
    deleteConversation: (conversationId: string) => Promise<VideoSessionState>
    renameConversation: (conversationId: string, title: string) => Promise<VideoSessionState>
    moveConversation: (conversationId: string, projectId?: string | null) => Promise<VideoSessionState>
    createVideoTask: (request: VideoGenerationRequest) => Promise<VideoTask>
    refreshVideoTask: (taskId: string) => Promise<VideoTask | undefined>
    cancelVideoTask: (taskId: string) => Promise<VideoTask | undefined>
    deleteVideoTask: (taskId: string) => Promise<void>
    listVideoTasks: () => Promise<VideoTask[]>
    downloadVideo: (taskId: string) => Promise<{ filePath: string }>
    listUsageRecords: (filters?: UsageFilters) => Promise<UsageRecord[]>
    exportUsageCsv: (request: ExportUsageCsvRequest) => Promise<ExportUsageCsvResult>
    createTextLibraryItem: (request: CreateTextLibraryItemRequest) => Promise<CreateTextLibraryItemResult>
    listTextLibraryItems: (request?: ListTextLibraryItemsRequest) => Promise<TextLibraryItemSummary[]>
    getTextLibraryItem: (request: GetTextLibraryItemRequest) => Promise<TextLibraryItemDto | undefined>
    removeTextLibraryItem: (request: RemoveTextLibraryItemRequest) => Promise<RemoveTextLibraryItemResult>
    exportTextDocument: (request: ExportTextDocumentRequest) => Promise<ExportTextDocumentResult>
    getPrimaryWorkflow: (projectId: string) => Promise<WorkflowDocument>
    getWorkflowForCanvasItem: (itemId: string) => Promise<WorkflowDocument>
    saveWorkflow: (request: SaveWorkflowRequest) => Promise<WorkflowDocument>
    createCanvasGenerationNodeFromMaterial: (
      request: CreateCanvasGenerationNodeFromMaterialRequest,
    ) => Promise<CreateCanvasGenerationNodeFromMaterialResult>
    runWorkflowNode: (request: RunWorkflowNodeRequest) => Promise<WorkflowNodeRun>
    retryWorkflowRun: (request: RetryWorkflowRunRequest) => Promise<WorkflowNodeRun>
    listWorkflowRuns: (workflowId: string, nodeId?: string) => Promise<WorkflowNodeRun[]>
    selectWorkflowRun: (request: SelectWorkflowRunRequest) => Promise<WorkflowDocument>
    cancelWorkflowRun: (request: CancelWorkflowRunRequest) => Promise<WorkflowNodeRun>
    listAssetGroups: (libraryKind?: AssetLibraryKind | 'all', forceRefresh?: boolean) => Promise<AssetGroupListResult>
    createAssetGroup: (name: string, libraryKind?: AssetLibraryKind) => Promise<AssetGroup>
    deleteAssetGroup: (id: number, libraryKind?: AssetLibraryKind) => Promise<void>
    listAssets: (request?: VideoToolAssetListRequest) => Promise<AssetListResult>
    getAsset: (id: string) => Promise<AssetItem>
    renameAsset: (id: string, name: string) => Promise<void>
    deleteAsset: (id: string) => Promise<void>
    importLocalAssets: (request?: ImportLocalAssetsRequest) => Promise<LocalAssetImportResult>
    importVideoDocument: () => Promise<{cancelled:boolean;document?:{assetId:string;name:string}}>
    uploadLocalAssetFile: (request: LocalFileUploadRequest) => Promise<LocalFileUploadResult>
    planLocalAssetUpload: () => Promise<LocalAssetUploadPlan>
    getObjectStorageConfig: () => Promise<ObjectStorageConfig>
    saveObjectStorageConfig: (config: ObjectStorageConfig) => Promise<ObjectStorageConfig>
    listObjectStorageConnections: () => Promise<ObjectStorageConfig[]>
    saveObjectStorageConnection: (config: ObjectStorageConfig) => Promise<ObjectStorageConfig>
    setDefaultObjectStorageConnection: (connectionId: string) => Promise<ObjectStorageConfig>
    archiveObjectStorageConnection: (connectionId: string) => Promise<ObjectStorageConfig[]>
    testObjectStorageConnection: (config?: ObjectStorageConfig) => Promise<ObjectStorageTestResult>
    testObjectStorageSts: (config?: ObjectStorageConfig) => Promise<ObjectStorageTestResult>
    testObjectStorageUploadFile: (config?: ObjectStorageConfig) => Promise<ObjectStorageUploadResult>
    listProviderRuntimeCatalog: () => Promise<ProviderRuntimeCatalogPublicDto>
    listProviderInstallationDefinitions: () => Promise<ProviderInstallationDefinitionsPublicDto>
    listProviderInstallations: () => Promise<readonly ProviderInstallationPublicDto[]>
    getProviderInstallationEditorData: (request: {
      providerInstallationId: string
    }) => Promise<import('./providerInstallationContracts').ProviderInstallationEditorDataPublicDto>
    upsertProviderInstallation: (request: UpsertProviderInstallationRequest) => Promise<ProviderInstallationPublicDto>
    inspectProviderInstallationRemoval: (request: InspectProviderInstallationRemovalRequest) => Promise<ProviderInstallationRemovalInspectionPublicDto>
    removeProviderInstallation: (request: RemoveProviderInstallationRequest) => Promise<void>
    removeManagedProviderModel: (request: RemoveManagedProviderModelRequest) => Promise<void>
    removeManagedProviderModels: (request: RemoveManagedProviderModelsRequest) => Promise<void>
    previewProviderModels: (request: PreviewProviderModelsRequest) => Promise<ProviderModelPreviewPublicDto>
    cancelProviderModelPreview: (request: CancelProviderModelPreviewRequest) => Promise<void>
    renameManagedProviderModel: (
      request: RenameManagedProviderModelRequest,
    ) => Promise<import('./providerInstallationContracts').ManagedProviderModelPublicDto>
    addSelectedProviderModels: (
      request: AddSelectedProviderModelsRequest,
    ) => Promise<AddSelectedProviderModelsResultPublicDto>
    addManagedProviderModel: (request: AddManagedProviderModelRequest) => Promise<ManagedProviderModelPublicDto>
    setProviderInstallationEnabled: (
      request: SetProviderInstallationEnabledRequest,
    ) => Promise<ProviderInstallationPublicDto>
    testProviderInstallation: (
      request: TestProviderInstallationRequest,
    ) => Promise<ProviderInstallationTestResultPublicDto>
    syncProviderModels: (request: SyncProviderModelsRequest) => Promise<ProviderModelSyncResultPublicDto>
    listManagedProviderModels: () => Promise<readonly ManagedProviderModelPublicDto[]>
    setManagedProviderModelEnabled: (
      request: SetManagedProviderModelEnabledRequest,
    ) => Promise<ManagedProviderModelPublicDto>
    setDefaultManagedProviderModel: (
      request: SetDefaultManagedProviderModelRequest,
    ) => Promise<SetDefaultManagedProviderModelResultPublicDto>
    provisionCanvasAcceptanceFixture: () => Promise<{
      imageModelConfigId: string
      videoModelConfigId: string
      registryFingerprint: string
    }>
    pickAndStageImageReferences: () => Promise<StagedImageReferencePublicDto[]>
    stageImageReferences: (request: StageImageReferencesRequest) => Promise<StagedImageReferencePublicDto[]>
    stageImageArtifactReference: (request: StageImageArtifactReferenceRequest) => Promise<StagedImageReferencePublicDto>
    stageLocalAssetReference: (assetId: string) => Promise<StagedImageReferencePublicDto>
    releaseImageReferences: (request: ReleaseImageReferencesRequest) => Promise<void>
    getImageTaskRecipe: (request: {workspaceItemId: string; taskId: string}) => Promise<{request: CreateImageTaskRequest; references: import('@hoodmagic/image-core').StagedImageReferencePublicDto[]; unavailableReferenceCount: number}>
    regenerateImageTask: (request: {workspaceItemId: string; taskId: string; commandId: string}) => Promise<ImageTask>
    getVideoTaskRecipe: (request: {workspaceItemId: string; taskId: string}) => Promise<{request: VideoGenerationRequest; references: readonly {assetId: string; role: import('@hoodmagic/video-core').VideoContentRole}[]; unavailableReferenceCount: number}>
    regenerateVideoTask: (request: {workspaceItemId: string; taskId: string; commandId: string}) => Promise<VideoTask>
    createImageTask: (request: CreateImageTaskRequest) => Promise<ImageTask>
    cancelImageTask: (taskId: string) => Promise<ImageTask | undefined>
    deleteImageTask: (taskId: string) => Promise<void>
    listImageTasks: () => Promise<ImageTask[]>
    listImageArtifacts: (request: ListImageArtifactsRequest) => Promise<ImageArtifactPublicDto[]>
    downloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
    revealImageArtifact: (artifactId: string) => Promise<void>
    listPromptTemplateCategories: () => Promise<PromptTemplateCategory[]>
    upsertPromptTemplateCategory: (request: UpsertPromptTemplateCategoryRequest) => Promise<PromptTemplateLibraryDto>
    removePromptTemplateCategory: (request: RemovePromptTemplateCategoryRequest) => Promise<PromptTemplateLibraryDto>
    listPromptTemplates: (filters?: PromptTemplateFilters) => Promise<PromptTemplate[]>
    upsertPromptTemplate: (request: UpsertPromptTemplateRequest) => Promise<PromptTemplateLibraryDto>
    removePromptTemplate: (request: RemovePromptTemplateRequest) => Promise<PromptTemplateLibraryDto>
    importPromptTemplateFile: () => Promise<FileCommandResult<PromptTemplateImportValueDto>>
    exportPromptTemplatePack: (
      request: ExportPromptTemplatePackRequest,
    ) => Promise<FileCommandResult<PromptTemplateExportSummary>>
    onImageTaskEvent: (callback: (event: ImageTaskEvent) => void) => () => void
    onVideoTaskEvent: (callback: VideoTaskEventCallback) => () => void
    onWorkflowEvent: (callback: WorkflowEventCallback) => () => void
  }

/** The installed desktop bridge has no legacy conversation, composer or direct
 * generation entry points. Older adapters carry the historical DTOs separately. */
export type DesktopVideoToolApi = Omit<VideoToolApi,
  | keyof ChatTextRecordsApi | keyof ChatMediaWindowMainApi
  | keyof import('./workbench/chatAudio').ChatAudioApi
  | keyof import('./ipc/chatResultCanvasTransfer').ChatResultCanvasTransferApi
  | 'setChatVideoDraft' | 'setChatGenerationMode' | 'createConversation' | 'setActiveConversation'
  | 'setActiveProject' | 'createProject' | 'deleteProject' | 'deleteConversation' | 'renameConversation'
  | 'moveConversation' | 'createVideoTask' | 'createImageTask' | 'regenerateImageTask' | 'regenerateVideoTask'
  | 'getImageTaskRecipe' | 'getVideoTaskRecipe'
  | 'miniMaxRegeneration' | 'klingEditSession' | 'miniMaxContext'
>
