export const WORKSPACE_IPC_CHANNELS = {
  createFolder: 'video-tool:create-folder',
  renameFolder: 'video-tool:rename-folder',
  deleteFolder: 'video-tool:delete-folder',
  createWorkspaceItem: 'video-tool:create-workspace-item',
  setActiveWorkspaceItem: 'video-tool:set-active-workspace-item',
  renameWorkspaceItem: 'video-tool:rename-workspace-item',
  setChatVideoDraft: 'video-tool:set-chat-video-draft',
  setChatGenerationMode: 'video-tool:set-chat-generation-mode',
  moveWorkspaceItem: 'video-tool:move-workspace-item',
  deleteWorkspaceItem: 'video-tool:delete-workspace-item',
} as const

export const WORKFLOW_IPC_CHANNELS = {
  getWorkflowForCanvasItem: 'video-tool:get-workflow-for-canvas-item',
  getPrimaryWorkflow: 'video-tool:get-primary-workflow',
  saveWorkflow: 'video-tool:save-workflow',
  createCanvasGenerationNodeFromMaterial: 'video-tool:create-canvas-generation-node-from-material',
  runWorkflowNode: 'video-tool:run-workflow-node',
  retryWorkflowRun: 'video-tool:retry-workflow-run',
  listWorkflowRuns: 'video-tool:list-workflow-runs',
  selectWorkflowRun: 'video-tool:select-workflow-run',
  cancelWorkflowRun: 'video-tool:cancel-workflow-run',
  workflowEvent: 'video-tool:workflow-event',
} as const

export const IMAGE_IPC_CHANNELS = {
  taskRecipe: 'hoodmagic:image:task-recipe',
  regenerateTask: 'hoodmagic:image:regenerate-task',
  pickAndStageReferences: 'video-tool:pick-and-stage-image-references',
  stageReferences: 'video-tool:stage-image-references',
  stageArtifactReference: 'video-tool:stage-image-artifact-reference',
  releaseReferences: 'video-tool:release-image-references',
  createTask: 'video-tool:create-image-task',
  cancelTask: 'video-tool:cancel-image-task',
  deleteTask: 'video-tool:delete-image-task',
  listTasks: 'video-tool:list-image-tasks',
  listArtifacts: 'video-tool:list-image-artifacts',
  downloadArtifact: 'video-tool:download-image-artifact',
  revealArtifact: 'video-tool:reveal-image-artifact',
  taskEvent: 'video-tool:image-task-event',
} as const

export const MEDIA_IPC_CHANNELS = {
  listProviderCapabilityManifest: 'video-tool:list-provider-capability-manifest',
  listProviderRuntimeCatalog: 'video-tool:list-provider-runtime-catalog',
  listProviderInstallationDefinitions: 'video-tool:list-provider-installation-definitions',
  listProviderInstallations: 'video-tool:list-provider-installations',
  upsertProviderInstallation: 'video-tool:upsert-provider-installation',
  removeProviderInstallation: 'video-tool:remove-provider-installation',
  removeManagedProviderModel: 'video-tool:remove-managed-provider-model',
  removeManagedProviderModels: 'video-tool:remove-managed-provider-models',
  setProviderInstallationEnabled: 'video-tool:set-provider-installation-enabled',
  testProviderInstallation: 'video-tool:test-provider-installation',
  syncProviderModels: 'video-tool:sync-provider-models',
  listManagedProviderModels: 'video-tool:list-managed-provider-models',
  setManagedProviderModelEnabled: 'video-tool:set-managed-provider-model-enabled',
  setDefaultManagedProviderModel: 'video-tool:set-default-managed-provider-model',
  createProviderProfile: 'video-tool:create-provider-profile',
  configureProviderConnectionEndpoint: 'video-tool:configure-provider-connection-endpoint',
  setProviderConnectionCredentials: 'video-tool:set-provider-connection-credentials',
  createMediaModelFromPreset: 'video-tool:create-media-model-from-preset',
  createProviderModel: 'video-tool:create-provider-model',
  setProviderModelEnabled: 'video-tool:set-provider-model-enabled',
  setProviderModelDefault: 'video-tool:set-provider-model-default',
  executeProviderConnectionTest: 'video-tool:execute-provider-connection-test',
  /** Test-only channel; not registered by the normal media IPC composition. */
  provisionCanvasAcceptanceFixture: 'video-tool:provision-canvas-acceptance-fixture',
} as const

export const CANVAS_ACCEPTANCE_IPC_CHANNEL = 'video-tool:provision-canvas-acceptance-fixture'

export const PROMPT_TEMPLATE_IPC_CHANNELS = {
  listCategories: 'video-tool:list-prompt-template-categories',
  upsertCategory: 'video-tool:upsert-prompt-template-category',
  removeCategory: 'video-tool:remove-prompt-template-category',
  listTemplates: 'video-tool:list-prompt-templates',
  upsertTemplate: 'video-tool:upsert-prompt-template',
  removeTemplate: 'video-tool:remove-prompt-template',
  importFile: 'video-tool:import-prompt-template-file',
  exportPack: 'video-tool:export-prompt-template-pack',
} as const

export const USAGE_IPC_CHANNELS = {
  listRecords: 'video-tool:list-usage-records',
  exportCsv: 'video-tool:export-usage-csv',
} as const

export const TEXT_LIBRARY_IPC_CHANNELS = {
  create: 'video-tool:create-text-library-item',
  list: 'video-tool:list-text-library-items',
  get: 'video-tool:get-text-library-item',
  remove: 'video-tool:remove-text-library-item',
  exportDocument: 'video-tool:export-text-document',
} as const
