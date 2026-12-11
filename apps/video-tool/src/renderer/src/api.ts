import type { VideoToolApi } from '../../shared/video'
import { withMediaWorkspace } from './features/mediaWorkspace/MediaWorkspaceCoordinator'

export const getVideoToolApi = (): VideoToolApi | undefined => {
  const api = (window as Window & { videoTool?: VideoToolApi }).videoTool
  return api ? withMediaWorkspace(api) : undefined
}

export const hasVideoToolBridge = (api: VideoToolApi | undefined): api is VideoToolApi => {
  return Boolean(
    api &&
      typeof api.getSettings === 'function' &&
      typeof api.saveSettings === 'function' &&
      typeof api.getSessionState === 'function' &&
      typeof api.createConversation === 'function' &&
      typeof api.setActiveConversation === 'function' &&
      typeof api.setActiveProject === 'function' &&
      typeof api.createProject === 'function' &&
      typeof api.deleteProject === 'function' &&
      typeof api.deleteConversation === 'function' &&
      typeof api.moveConversation === 'function' &&
      typeof api.createVideoTask === 'function' &&
      typeof api.uploadLocalAssetFile === 'function' &&
      typeof api.stageLocalAssetReference === 'function' &&
      typeof api.getObjectStorageConfig === 'function' &&
      typeof api.saveObjectStorageConfig === 'function' &&
      typeof api.testObjectStorageUploadFile === 'function' &&
      typeof api.listAssetGroups === 'function' &&
      typeof api.listAssets === 'function' &&
      typeof api.listVideoTasks === 'function' &&
      typeof api.listUsageRecords === 'function' &&
      typeof api.exportUsageCsv === 'function' &&
      typeof api.onVideoTaskEvent === 'function' &&
      typeof api.getPrimaryWorkflow === 'function' &&
      typeof api.saveWorkflow === 'function' &&
      typeof api.runWorkflowNode === 'function' &&
      typeof api.startTextGeneration === 'function' &&
      typeof api.importTextGenerationInput === 'function' &&
      typeof api.retryTextGeneration === 'function' &&
      typeof api.cancelTextGeneration === 'function' &&
      typeof api.getTextGenerationNodeView === 'function' &&
      typeof api.readTextGenerationEvents === 'function' &&
      typeof api.pinTextArtifact === 'function' &&
      typeof api.resumeTextAutoSelection === 'function' &&
      typeof api.getAudioGenerationAvailability === 'function' &&
      typeof api.retryAudioGeneration === 'function' &&
      typeof api.cancelAudioGeneration === 'function' &&
      typeof api.getAudioGenerationNodeView === 'function' &&
      typeof api.readAudioGenerationEvents === 'function' &&
      typeof api.pinAudioArtifact === 'function' &&
      typeof api.resumeAudioAutoSelection === 'function' &&
      typeof api.downloadAudioArtifact === 'function' &&
      typeof api.revealAudioArtifact === 'function' &&
      typeof api.startImageGeneration === 'function' &&
      typeof api.retryImageGeneration === 'function' &&
      typeof api.cancelImageGeneration === 'function' &&
      typeof api.getImageGenerationNodeView === 'function' &&
      typeof api.pinImageArtifact === 'function' &&
      typeof api.resumeImageAutoSelection === 'function' &&
      typeof api.persistImageGenerationInput === 'function' &&
      typeof api.retryWorkflowRun === 'function' &&
      typeof api.listWorkflowRuns === 'function' &&
      typeof api.selectWorkflowRun === 'function' &&
      typeof api.cancelWorkflowRun === 'function' &&
      typeof api.onWorkflowEvent === 'function' &&
      typeof api.listProviderRuntimeCatalog === 'function' &&
      typeof api.pickAndStageImageReferences === 'function' &&
      typeof api.stageImageReferences === 'function' &&
      typeof api.stageImageArtifactReference === 'function' &&
      typeof api.releaseImageReferences === 'function' &&
      typeof api.createImageTask === 'function' &&
      typeof api.cancelImageTask === 'function' &&
      typeof api.deleteImageTask === 'function' &&
      typeof api.listImageTasks === 'function' &&
      typeof api.listImageArtifacts === 'function' &&
      typeof api.downloadImageArtifact === 'function' &&
      typeof api.revealImageArtifact === 'function' &&
      typeof api.listPromptTemplateCategories === 'function' &&
      typeof api.upsertPromptTemplateCategory === 'function' &&
      typeof api.removePromptTemplateCategory === 'function' &&
      typeof api.listPromptTemplates === 'function' &&
      typeof api.upsertPromptTemplate === 'function' &&
      typeof api.removePromptTemplate === 'function' &&
      typeof api.importPromptTemplateFile === 'function' &&
      typeof api.exportPromptTemplatePack === 'function' &&
      typeof api.getDiagnosticSnapshot === 'function' &&
      typeof api.exportDiagnosticBundle === 'function' &&
      typeof api.reportRendererCrash === 'function' &&
      typeof api.onImageTaskEvent === 'function',
  )
}

export const copyToClipboard = async (value: string): Promise<void> => {
  await navigator.clipboard.writeText(value)
}
