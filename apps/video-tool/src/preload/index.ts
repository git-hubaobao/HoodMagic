import { createArkPortraitApi } from './arkPortraitApi'
import { CANVAS_LOCAL_MEDIA_IPC } from '../shared/ipc/canvasLocalMedia'
import { WORKFLOW_INSTANCE_IPC } from '../shared/ipc/workflowInstance'
import { createGoogleImageVideoApi } from './googleImageVideoApi'
import { createArkAssetDraftApi } from './arkAssetDraftApi'
import { createGoogleGroundedImageApi } from './googleGroundedImageApi'
import { createOpenAiConversationApi } from './openAiConversationApi'
import { createAnimateAnyoneResourceApi } from './animateAnyoneResourceApi'
import { KLING_ELEMENT_IPC_CHANNELS, type KlingElementApi } from '../shared/ipc/klingElements'
import {MINIMAX_REGENERATION_CHANNEL,type H3RegenerationApi} from '../shared/ipc/miniMaxRegeneration'
import {KLING_EDIT_SESSION_CHANNEL,type KlingEditSessionApi} from '../shared/ipc/klingEditSession'
import {MINIMAX_CONTEXT_CHANNEL,type H3ContextApi} from '../shared/ipc/miniMaxContext'
import { windowLifecyclePreloadApi } from './windowLifecyclePreloadApi'
import { createChatMediaWindowMainApi } from './chatMediaWindowApi'
import { createCanvasMediaWindowMainApi } from './canvasMediaWindowApi'
import { createChatResultCanvasTransferApi } from './chatResultCanvasTransferApi'
import { createCanonicalUsageApi } from './canonicalUsageApi'
import { createWorkbenchLibraryApi } from './workbenchLibraryApi'
import { createWorkbenchProjectApi } from './workbenchProjectApi'
import { createWorkbenchTemplatesApi } from './workbenchTemplatesApi'
import { createChatAudioApi } from './chatAudioApi'
import { createAssociatedAudioVideoApi } from './associatedAudioVideoApi'
import { createDirectorApi } from './directorApi'
import { createStoryboardApi } from './storyboardApi'
import { createCreativeApi } from './creativeApi'
import { createEditProjectAssetApi } from './editProjectAssetApi'
import { createEditProjectApi } from './editProjectApi'
import { VOICE_RESOURCE_IPC_CHANNELS, type VoiceResourceApi } from '../shared/ipc/voiceResources'
import type { ImageTaskEvent } from '@hoodmagic/image-core'
import type { ChatVideoDraft, VideoToolSettings } from '@hoodmagic/storage'
import type {
  CreateAssetRequest,
  ImportLocalAssetsRequest,
  LocalFileUploadRequest,
  ObjectStorageConfig,
  VideoGenerationRequest,
  VideoTaskEvent,
  VideoTaskEventCallback,
  WorkflowEvent,
  WorkflowEventCallback,
} from '@hoodmagic/video-core'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { invokeCanvasCommand } from './canvasCommandApi'
import {
  ASSET_PROMOTION_IPC_CHANNEL,
  ASSET_PROMOTION_SOURCE_IPC_CHANNEL,
  IMAGE_IPC_CHANNELS,
  PROMPT_TEMPLATE_IPC_CHANNELS,
  TEXT_LIBRARY_IPC_CHANNELS,
  USAGE_IPC_CHANNELS,
  type VideoToolApi,
  type VideoToolAssetListRequest,
  WORKFLOW_IPC_CHANNELS,
  WORKSPACE_IPC_CHANNELS,
} from '../shared/video'
import { createGenerationV2IpcApi } from './generationV2IpcApi'
import { createPreloadMaintenanceIpcApi } from './preloadMaintenanceIpcApi'
import { createProviderInstallationIpcApi, type ProviderInstallationIpcApi } from './providerInstallationIpcApi'
import { createWorkflowRuntimeIpcApi } from './workflowRuntimeApi'
import { createWindowFrameApi } from './windowFrameApi'
import { createNetworkConfigurationIpcApi } from './networkConfigurationIpcApi'

console.info('[video-tool preload] loaded')

type ProviderInstallationPreloadApi = VideoToolApi & ProviderInstallationIpcApi

const api: ProviderInstallationPreloadApi = {
  ...createArkAssetDraftApi(ipcRenderer),
  ...createArkPortraitApi(ipcRenderer),
  ...createChatMediaWindowMainApi(ipcRenderer),
  ...createCanvasMediaWindowMainApi(ipcRenderer),
  ...createChatResultCanvasTransferApi(ipcRenderer),
  ...windowLifecyclePreloadApi,
  ...createCanonicalUsageApi(ipcRenderer),
  ...createWorkbenchLibraryApi(ipcRenderer, webUtils),
  ...createWorkbenchProjectApi(ipcRenderer),
  ...createWorkbenchTemplatesApi(ipcRenderer),
  ...createChatAudioApi(ipcRenderer),
  ...createAssociatedAudioVideoApi(ipcRenderer),
  ...createDirectorApi(ipcRenderer),
  ...createStoryboardApi(ipcRenderer),
  ...createCreativeApi(ipcRenderer),
  ...createEditProjectApi(ipcRenderer),
  ...createEditProjectAssetApi(ipcRenderer, webUtils),
  checkpointCanvasRecovery: (request) => ipcRenderer.invoke('video-tool:canvas-recovery:checkpoint', request),
  prepareCanvasLeave: (request) => ipcRenderer.invoke('video-tool:canvas-recovery:prepare-leave', request),
  importCanvasRecovery: (workflowId) => ipcRenderer.invoke('video-tool:canvas-recovery:import', workflowId),
  listCanvasRecovery: (workflowId) => ipcRenderer.invoke('video-tool:canvas-recovery:list', workflowId),
  confirmCanvasRecovery: (request) => ipcRenderer.invoke('video-tool:canvas-recovery:confirm', request),
  discardCanvasRecovery: (request) => ipcRenderer.invoke('video-tool:canvas-recovery:discard', request),
  prepareCanvasRecoveryRestore: (request) => ipcRenderer.invoke('video-tool:canvas-recovery:prepare-restore', request),
  importVideoDocument: () => ipcRenderer.invoke('video-tool:import-video-document') as ReturnType<VideoToolApi['importVideoDocument']>,
  captureVideoAnnotationFrame: (request) => ipcRenderer.invoke('video-tool:annotation-capture', request),
  loadVideoAnnotationDocument: (reference) => ipcRenderer.invoke('video-tool:annotation-load', reference),
  saveVideoAnnotationDocument: (request) => ipcRenderer.invoke('video-tool:annotation-save', request),
  projectVideoAnnotationDocument: (reference) => ipcRenderer.invoke('video-tool:annotation-project', reference),
  ...createGenerationV2IpcApi(ipcRenderer),
  ...createPreloadMaintenanceIpcApi(ipcRenderer),
  ...createProviderInstallationIpcApi(ipcRenderer),
  ...createNetworkConfigurationIpcApi(ipcRenderer),
  ...createWorkflowRuntimeIpcApi(ipcRenderer),
  getSettings: () => ipcRenderer.invoke('video-tool:get-settings') as Promise<VideoToolSettings>,
  saveSettings: (settings) => ipcRenderer.invoke('video-tool:save-settings', settings) as Promise<VideoToolSettings>,
  patchUserPreferences: (request) => ipcRenderer.invoke('video-tool:patch-user-preferences', request) as ReturnType<VideoToolApi['patchUserPreferences']>,
  getSessionState: () =>
    ipcRenderer.invoke('video-tool:get-session-state') as ReturnType<VideoToolApi['getSessionState']>,
  createFolder: (name) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.createFolder, name) as ReturnType<VideoToolApi['createFolder']>,
  renameFolder: (folderId, name) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.renameFolder, folderId, name) as ReturnType<VideoToolApi['renameFolder']>,
  deleteFolder: (folderId) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.deleteFolder, folderId) as ReturnType<VideoToolApi['deleteFolder']>,
  createWorkspaceItem: (request) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.createWorkspaceItem, request) as ReturnType<
      VideoToolApi['createWorkspaceItem']
    >,
  setActiveWorkspaceItem: (itemId) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.setActiveWorkspaceItem, itemId) as ReturnType<
      VideoToolApi['setActiveWorkspaceItem']
    >,
  renameWorkspaceItem: (itemId, title) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.renameWorkspaceItem, itemId, title) as ReturnType<
      VideoToolApi['renameWorkspaceItem']
    >,
  moveWorkspaceItem: (itemId, folderId) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.moveWorkspaceItem, itemId, folderId) as ReturnType<
      VideoToolApi['moveWorkspaceItem']
    >,
  setChatVideoDraft: (itemId, draft) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.setChatVideoDraft, itemId, draft) as Promise<ChatVideoDraft | void>,
  setChatGenerationMode: (itemId, mode) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.setChatGenerationMode, itemId, mode) as Promise<void>,
  deleteWorkspaceItem: (itemId) =>
    ipcRenderer.invoke(WORKSPACE_IPC_CHANNELS.deleteWorkspaceItem, itemId) as ReturnType<
      VideoToolApi['deleteWorkspaceItem']
    >,
  createConversation: (projectId?: string | null) =>
    ipcRenderer.invoke('video-tool:create-conversation', projectId) as ReturnType<VideoToolApi['createConversation']>,
  setActiveConversation: (conversationId: string) =>
    ipcRenderer.invoke('video-tool:set-active-conversation', conversationId) as ReturnType<
      VideoToolApi['setActiveConversation']
    >,
  setActiveProject: (projectId: string) =>
    ipcRenderer.invoke('video-tool:set-active-project', projectId) as ReturnType<VideoToolApi['setActiveProject']>,
  createProject: (name: string) =>
    ipcRenderer.invoke('video-tool:create-project', name) as ReturnType<VideoToolApi['createProject']>,
  deleteProject: (projectId: string) =>
    ipcRenderer.invoke('video-tool:delete-project', projectId) as ReturnType<VideoToolApi['deleteProject']>,
  deleteConversation: (conversationId: string) =>
    ipcRenderer.invoke('video-tool:delete-conversation', conversationId) as ReturnType<
      VideoToolApi['deleteConversation']
    >,
  renameConversation: (conversationId: string, title: string) =>
    ipcRenderer.invoke('video-tool:rename-conversation', conversationId, title) as ReturnType<
      VideoToolApi['renameConversation']
    >,
  moveConversation: (conversationId: string, projectId?: string | null) =>
    ipcRenderer.invoke('video-tool:move-conversation', conversationId, projectId) as ReturnType<
      VideoToolApi['moveConversation']
    >,
  createVideoTask: (request: VideoGenerationRequest) =>
    ipcRenderer.invoke('video-tool:create-video-task', request) as ReturnType<VideoToolApi['createVideoTask']>,
  refreshVideoTask: (taskId: string) =>
    ipcRenderer.invoke('video-tool:refresh-video-task', taskId) as ReturnType<VideoToolApi['refreshVideoTask']>,
  cancelVideoTask: (taskId: string) =>
    ipcRenderer.invoke('video-tool:cancel-video-task', taskId) as ReturnType<VideoToolApi['cancelVideoTask']>,
  deleteVideoTask: (taskId: string) =>
    ipcRenderer.invoke('video-tool:delete-video-task', taskId) as ReturnType<VideoToolApi['deleteVideoTask']>,
  listVideoTasks: () => ipcRenderer.invoke('video-tool:list-video-tasks') as ReturnType<VideoToolApi['listVideoTasks']>,
  downloadVideo: (taskId: string) =>
    ipcRenderer.invoke('video-tool:download-video', taskId) as ReturnType<VideoToolApi['downloadVideo']>,
  listUsageRecords: (filters) =>
    filters === undefined
      ? (ipcRenderer.invoke(USAGE_IPC_CHANNELS.listRecords) as ReturnType<VideoToolApi['listUsageRecords']>)
      : (ipcRenderer.invoke(USAGE_IPC_CHANNELS.listRecords, filters) as ReturnType<VideoToolApi['listUsageRecords']>),
  exportUsageCsv: (request) =>
    ipcRenderer.invoke(USAGE_IPC_CHANNELS.exportCsv, request) as ReturnType<VideoToolApi['exportUsageCsv']>,
  createTextLibraryItem: (request) =>
    ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.create, request) as ReturnType<VideoToolApi['createTextLibraryItem']>,
  listTextLibraryItems: (request) =>
    request === undefined
      ? (ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.list) as ReturnType<VideoToolApi['listTextLibraryItems']>)
      : (ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.list, request) as ReturnType<
          VideoToolApi['listTextLibraryItems']
        >),
  getTextLibraryItem: (request) =>
    ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.get, request) as ReturnType<VideoToolApi['getTextLibraryItem']>,
  removeTextLibraryItem: (request) =>
    ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.remove, request) as ReturnType<VideoToolApi['removeTextLibraryItem']>,
  exportTextDocument: (request) =>
    ipcRenderer.invoke(TEXT_LIBRARY_IPC_CHANNELS.exportDocument, request) as ReturnType<
      VideoToolApi['exportTextDocument']
    >,
  getPrimaryWorkflow: (projectId: string) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow, projectId) as ReturnType<
      VideoToolApi['getPrimaryWorkflow']
    >,
  getWorkflowForCanvasItem: (itemId: string) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem, itemId) as ReturnType<
      VideoToolApi['getWorkflowForCanvasItem']
    >,
  saveWorkflow: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.saveWorkflow, request) as ReturnType<VideoToolApi['saveWorkflow']>,
  createCanvasGenerationNodeFromMaterial: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, request) as ReturnType<
      VideoToolApi['createCanvasGenerationNodeFromMaterial']
    >,
  applyCanvasCommand: (command) =>
    invokeCanvasCommand((channel, input) => ipcRenderer.invoke(channel, input), command),
  exportCanvasAvFilm: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.exportFilm, request),
  listCanvasAvFilms: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.films, request),
  getCanvasSequenceOutput: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.sequenceOutput, request),
  getCanvasSequencePlayback: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.playback, request),
  saveCanvasLocalMediaOriginal: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.save, request),
  getCanvasSequenceSource: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.source, request),
  getWorkflowInstance: request => ipcRenderer.invoke(WORKFLOW_INSTANCE_IPC.get, request),
  startWorkflowInstance: request => ipcRenderer.invoke(WORKFLOW_INSTANCE_IPC.start, request),
  exportWorkflowInstanceOriginal: request => ipcRenderer.invoke(WORKFLOW_INSTANCE_IPC.export, request),
  startCanvasLocalMedia: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.start, request),
  getCanvasLocalMedia: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.get, request),
  cancelCanvasLocalMedia: request => ipcRenderer.invoke(CANVAS_LOCAL_MEDIA_IPC.cancel, request),
  runWorkflowNode: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.runWorkflowNode, request) as ReturnType<VideoToolApi['runWorkflowNode']>,
  retryWorkflowRun: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.retryWorkflowRun, request) as ReturnType<VideoToolApi['retryWorkflowRun']>,
  listWorkflowRuns: (workflowId: string, nodeId?: string) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.listWorkflowRuns, workflowId, nodeId) as ReturnType<
      VideoToolApi['listWorkflowRuns']
    >,
  selectWorkflowRun: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, request) as ReturnType<
      VideoToolApi['selectWorkflowRun']
    >,
  cancelWorkflowRun: (request) =>
    ipcRenderer.invoke(WORKFLOW_IPC_CHANNELS.cancelWorkflowRun, request) as ReturnType<
      VideoToolApi['cancelWorkflowRun']
    >,
  listAssetGroups: (libraryKind, forceRefresh) =>
    ipcRenderer.invoke('video-tool:list-asset-groups', libraryKind, forceRefresh) as ReturnType<
      VideoToolApi['listAssetGroups']
    >,
  createAssetGroup: (name: string, libraryKind) =>
    ipcRenderer.invoke('video-tool:create-asset-group', name, libraryKind) as ReturnType<
      VideoToolApi['createAssetGroup']
    >,
  deleteAssetGroup: (id: number, libraryKind) =>
    ipcRenderer.invoke('video-tool:delete-asset-group', id, libraryKind) as ReturnType<
      VideoToolApi['deleteAssetGroup']
    >,
  listAssets: (request?: VideoToolAssetListRequest) =>
    ipcRenderer.invoke('video-tool:list-assets', request) as ReturnType<VideoToolApi['listAssets']>,
  getAsset: (id: string) => ipcRenderer.invoke('video-tool:get-asset', id) as ReturnType<VideoToolApi['getAsset']>,
  renameAsset: (id: string, name: string) =>
    ipcRenderer.invoke('video-tool:rename-asset', id, name) as ReturnType<VideoToolApi['renameAsset']>,
  deleteAsset: (id: string) =>
    ipcRenderer.invoke('video-tool:delete-asset', id) as ReturnType<VideoToolApi['deleteAsset']>,
  importLocalAssets: (request?: ImportLocalAssetsRequest) =>
    ipcRenderer.invoke('video-tool:import-local-assets', request) as ReturnType<VideoToolApi['importLocalAssets']>,
  uploadLocalAssetFile: (request: LocalFileUploadRequest) =>
    ipcRenderer.invoke('video-tool:upload-local-asset-file', request) as ReturnType<
      VideoToolApi['uploadLocalAssetFile']
    >,
  promoteGenerationArtifact: (request) =>
    ipcRenderer.invoke(ASSET_PROMOTION_IPC_CHANNEL, request) as ReturnType<VideoToolApi['promoteGenerationArtifact']>,
  resolveGenerationArtifactPromotionSource: (request) =>
    ipcRenderer.invoke(ASSET_PROMOTION_SOURCE_IPC_CHANNEL, request) as ReturnType<
      VideoToolApi['resolveGenerationArtifactPromotionSource']
    >,
  planLocalAssetUpload: () =>
    ipcRenderer.invoke('video-tool:plan-local-asset-upload') as ReturnType<VideoToolApi['planLocalAssetUpload']>,
  getObjectStorageConfig: () =>
    ipcRenderer.invoke('video-tool:get-object-storage-config') as ReturnType<VideoToolApi['getObjectStorageConfig']>,
  saveObjectStorageConfig: (config: ObjectStorageConfig) =>
    ipcRenderer.invoke('video-tool:save-object-storage-config', config) as ReturnType<
      VideoToolApi['saveObjectStorageConfig']
    >,
  klingEditSession:(request:Parameters<KlingEditSessionApi['klingEditSession']>[0])=>ipcRenderer.invoke(KLING_EDIT_SESSION_CHANNEL,request) as ReturnType<KlingEditSessionApi['klingEditSession']>,
  miniMaxContext:(request:Parameters<H3ContextApi['miniMaxContext']>[0])=>ipcRenderer.invoke(MINIMAX_CONTEXT_CHANNEL,request) as ReturnType<H3ContextApi['miniMaxContext']>,
  miniMaxRegeneration:(request:Parameters<H3RegenerationApi['miniMaxRegeneration']>[0])=>ipcRenderer.invoke(MINIMAX_REGENERATION_CHANNEL,request) as ReturnType<H3RegenerationApi['miniMaxRegeneration']>,
  previewVoiceResource: (request: Parameters<VoiceResourceApi['previewVoiceResource']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.preview, request) as ReturnType<VoiceResourceApi['previewVoiceResource']>,
  deleteRemoteVoiceResource: (request: Parameters<VoiceResourceApi['deleteRemoteVoiceResource']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.deleteRemote, request) as ReturnType<VoiceResourceApi['deleteRemoteVoiceResource']>,
  getVoiceCloneRequirements: (request: Parameters<VoiceResourceApi['getVoiceCloneRequirements']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.cloneRequirements, request),
  getVoiceResourceScope: (request: Parameters<VoiceResourceApi['getVoiceResourceScope']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.getScope, request) as ReturnType<VoiceResourceApi['getVoiceResourceScope']>,
  designVoiceResource: (request: Parameters<VoiceResourceApi['designVoiceResource']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.design, request) as ReturnType<VoiceResourceApi['designVoiceResource']>,
  cloneVoiceResource: (request: Parameters<VoiceResourceApi['cloneVoiceResource']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.clone, request) as ReturnType<VoiceResourceApi['cloneVoiceResource']>,
  listVoiceResources: (request: Parameters<VoiceResourceApi['listVoiceResources']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.list, request) as ReturnType<VoiceResourceApi['listVoiceResources']>,
  syncVoiceResources: (request: Parameters<VoiceResourceApi['syncVoiceResources']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.sync, request) as ReturnType<VoiceResourceApi['syncVoiceResources']>,
  setVoiceResourceEnabled: (request: Parameters<VoiceResourceApi['setVoiceResourceEnabled']>[0]) => ipcRenderer.invoke(VOICE_RESOURCE_IPC_CHANNELS.setEnabled, request) as ReturnType<VoiceResourceApi['setVoiceResourceEnabled']>,
  ...createAnimateAnyoneResourceApi(ipcRenderer),
  ...createGoogleImageVideoApi(ipcRenderer),
  ...createGoogleGroundedImageApi(ipcRenderer),
  ...createOpenAiConversationApi(ipcRenderer),
  listKlingElementModels: () => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.models) as ReturnType<KlingElementApi['listKlingElementModels']>,
  listKlingElements: (request: Parameters<KlingElementApi['listKlingElements']>[0]) => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.list, request) as ReturnType<KlingElementApi['listKlingElements']>,
  syncKlingElements: (request: Parameters<KlingElementApi['syncKlingElements']>[0]) => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.sync, request) as ReturnType<KlingElementApi['syncKlingElements']>,
  createKlingElement: (request: Parameters<KlingElementApi['createKlingElement']>[0]) => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.create, request) as ReturnType<KlingElementApi['createKlingElement']>,
  refreshKlingElement: (request: Parameters<KlingElementApi['refreshKlingElement']>[0]) => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.refresh, request) as ReturnType<KlingElementApi['refreshKlingElement']>,
  deleteKlingElement: (request: Parameters<KlingElementApi['deleteKlingElement']>[0]) => ipcRenderer.invoke(KLING_ELEMENT_IPC_CHANNELS.delete, request) as ReturnType<KlingElementApi['deleteKlingElement']>,
  listObjectStorageConnections: () => ipcRenderer.invoke('video-tool:list-object-storage-connections') as ReturnType<VideoToolApi['listObjectStorageConnections']>,
  saveObjectStorageConnection: (config: ObjectStorageConfig) => ipcRenderer.invoke('video-tool:save-object-storage-connection', config) as ReturnType<VideoToolApi['saveObjectStorageConnection']>,
  setDefaultObjectStorageConnection: (connectionId: string) => ipcRenderer.invoke('video-tool:set-default-object-storage-connection', connectionId) as ReturnType<VideoToolApi['setDefaultObjectStorageConnection']>,
  archiveObjectStorageConnection: (connectionId: string) => ipcRenderer.invoke('video-tool:archive-object-storage-connection', connectionId) as ReturnType<VideoToolApi['archiveObjectStorageConnection']>,
  testObjectStorageConnection: (config?: ObjectStorageConfig) =>
    ipcRenderer.invoke('video-tool:test-object-storage-connection', config) as ReturnType<
      VideoToolApi['testObjectStorageConnection']
    >,
  testObjectStorageSts: (config?: ObjectStorageConfig) =>
    ipcRenderer.invoke('video-tool:test-object-storage-sts', config) as ReturnType<VideoToolApi['testObjectStorageSts']>,
  testObjectStorageUploadFile: (config?: ObjectStorageConfig) =>
    ipcRenderer.invoke('video-tool:test-object-storage-upload-file', config) as ReturnType<
      VideoToolApi['testObjectStorageUploadFile']
    >,
  pickAndStageImageReferences: () =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.pickAndStageReferences) as ReturnType<
      VideoToolApi['pickAndStageImageReferences']
    >,
  stageImageReferences: (request) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.stageReferences, request) as ReturnType<VideoToolApi['stageImageReferences']>,
  stageImageArtifactReference: (request) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.stageArtifactReference, request) as ReturnType<
      VideoToolApi['stageImageArtifactReference']
    >,
  stageLocalAssetReference: (assetId) =>
    ipcRenderer.invoke('video-tool:stage-local-asset-reference', assetId) as ReturnType<
      VideoToolApi['stageLocalAssetReference']
    >,
  releaseImageReferences: (request) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.releaseReferences, request) as ReturnType<
      VideoToolApi['releaseImageReferences']
    >,
  getImageTaskRecipe: (request) => ipcRenderer.invoke(IMAGE_IPC_CHANNELS.taskRecipe, request),
  regenerateImageTask: (request) => ipcRenderer.invoke(IMAGE_IPC_CHANNELS.regenerateTask, request),
  getVideoTaskRecipe: (request) => ipcRenderer.invoke('video-tool:video-task-recipe', request),
  regenerateVideoTask: (request) => ipcRenderer.invoke('video-tool:regenerate-video-task', request),
  createImageTask: (request) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.createTask, request) as ReturnType<VideoToolApi['createImageTask']>,
  cancelImageTask: (taskId) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.cancelTask, taskId) as ReturnType<VideoToolApi['cancelImageTask']>,
  deleteImageTask: (taskId) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.deleteTask, taskId) as ReturnType<VideoToolApi['deleteImageTask']>,
  listImageTasks: () => ipcRenderer.invoke(IMAGE_IPC_CHANNELS.listTasks) as ReturnType<VideoToolApi['listImageTasks']>,
  listImageArtifacts: (request) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.listArtifacts, request) as ReturnType<VideoToolApi['listImageArtifacts']>,
  downloadImageArtifact: (artifactId) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.downloadArtifact, artifactId) as ReturnType<
      VideoToolApi['downloadImageArtifact']
    >,
  revealImageArtifact: (artifactId) =>
    ipcRenderer.invoke(IMAGE_IPC_CHANNELS.revealArtifact, artifactId) as ReturnType<
      VideoToolApi['revealImageArtifact']
    >,
  listPromptTemplateCategories: () =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.listCategories) as ReturnType<
      VideoToolApi['listPromptTemplateCategories']
    >,
  upsertPromptTemplateCategory: (request) =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, request) as ReturnType<
      VideoToolApi['upsertPromptTemplateCategory']
    >,
  removePromptTemplateCategory: (request) =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.removeCategory, request) as ReturnType<
      VideoToolApi['removePromptTemplateCategory']
    >,
  listPromptTemplates: (filters) =>
    filters === undefined
      ? (ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.listTemplates) as ReturnType<
          VideoToolApi['listPromptTemplates']
        >)
      : (ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.listTemplates, filters) as ReturnType<
          VideoToolApi['listPromptTemplates']
        >),
  upsertPromptTemplate: (request) =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, request) as ReturnType<
      VideoToolApi['upsertPromptTemplate']
    >,
  removePromptTemplate: (request) =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.removeTemplate, request) as ReturnType<
      VideoToolApi['removePromptTemplate']
    >,
  importPromptTemplateFile: () =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.importFile) as ReturnType<VideoToolApi['importPromptTemplateFile']>,
  exportPromptTemplatePack: (request) =>
    ipcRenderer.invoke(PROMPT_TEMPLATE_IPC_CHANNELS.exportPack, request) as ReturnType<
      VideoToolApi['exportPromptTemplatePack']
    >,
  onImageTaskEvent: (callback): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, imageEvent: ImageTaskEvent) => {
      callback(imageEvent)
    }
    ipcRenderer.on(IMAGE_IPC_CHANNELS.taskEvent, listener)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      ipcRenderer.removeListener(IMAGE_IPC_CHANNELS.taskEvent, listener)
    }
  },
  onVideoTaskEvent: (callback: VideoTaskEventCallback): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, taskEvent: VideoTaskEvent) => {
      callback(taskEvent)
    }

    ipcRenderer.on('video-tool:video-task-event', listener)
    return () => {
      ipcRenderer.removeListener('video-tool:video-task-event', listener)
    }
  },
  onWorkflowEvent: (callback: WorkflowEventCallback): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, workflowEvent: WorkflowEvent) => {
      callback(workflowEvent)
    }

    ipcRenderer.on(WORKFLOW_IPC_CHANNELS.workflowEvent, listener)
    return () => {
      ipcRenderer.removeListener(WORKFLOW_IPC_CHANNELS.workflowEvent, listener)
    }
  },
}

contextBridge.exposeInMainWorld('videoTool', api)
if (process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE === '1') {
  contextBridge.exposeInMainWorld('hoodmagicCanvasRemoteAssetSmoke', {
    cleanup: (assetIds: readonly string[]) =>
      ipcRenderer.invoke('video-tool:canvas-remote-asset-smoke-cleanup', assetIds) as Promise<
        Readonly<{ deletedObjectCount: number; removedAssetCount: number }>
      >,
    verify: (assetId: string) =>
      ipcRenderer.invoke('video-tool:canvas-remote-asset-smoke-verify', assetId) as Promise<
        Readonly<{ contentHashMatchesHead: boolean; imageDimensions?: Readonly<{ width: number; height: number }> }>
      >,
  })
}
contextBridge.exposeInMainWorld('hoodmagic', {
  windowFrame: createWindowFrameApi(ipcRenderer, {
    titleBarOverlay: process.platform === 'win32' && process.argv.includes('--hoodmagic-themed-titlebar'),
    initialTheme: process.argv.includes('--hoodmagic-window-theme=light') ? 'light' : 'dark',
  }),
  objectStorage: {
    getConfig: api.getObjectStorageConfig,
    saveConfig: api.saveObjectStorageConfig,
    testConnection: api.testObjectStorageConnection,
    uploadLocalFile: api.uploadLocalAssetFile,
  },
})
