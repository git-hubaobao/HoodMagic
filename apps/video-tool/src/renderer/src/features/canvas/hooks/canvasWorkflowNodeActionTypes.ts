import type { WorkflowNodeActions } from '../../../components/workflow/WorkflowNodeComponents'

export type UseCanvasWorkflowNodeActionsOptions = Readonly<{
  captureVideoContext?: NonNullable<WorkflowNodeActions['onCaptureVideoContext']>
  bindAsset: NonNullable<WorkflowNodeActions['onBindAsset']>
  bindCanvasAudioVideoReference: NonNullable<WorkflowNodeActions['onBindAudioVideoReference']>
  cancelImageGeneration: NonNullable<WorkflowNodeActions['onCancelImageGeneration']>
  cancelTextGeneration: NonNullable<WorkflowNodeActions['onCancelTextGeneration']>
  copyTextGeneration: NonNullable<WorkflowNodeActions['onCopyTextGeneration']>
  detachAsset: NonNullable<WorkflowNodeActions['onDetachAsset']>
  detachingAssetNodeIds: NonNullable<WorkflowNodeActions['detachingAssetNodeIds']>
  editingImageNodeId: string | undefined
  getRunDisabledReason: WorkflowNodeActions['getRunDisabledReason']
  hasMentionConsumers: WorkflowNodeActions['hasMentionConsumers']
  imageArtifacts: NonNullable<WorkflowNodeActions['imageArtifacts']>
  imageGenerationViews: NonNullable<WorkflowNodeActions['imageGenerationViews']>
  videoGenerationViews: NonNullable<WorkflowNodeActions['videoGenerationViews']>
  imageModelOptions: NonNullable<WorkflowNodeActions['imageModelOptions']>
  language: WorkflowNodeActions['language']
  mentionCandidatesFor: WorkflowNodeActions['getMentionCandidates']
  modifiedNodeIds: WorkflowNodeActions['modifiedNodeIds']
  mutationsDisabled: WorkflowNodeActions['mutationsDisabled']
  closeNodeComposer: NonNullable<WorkflowNodeActions['onCloseNodeComposer']>
  openNodeComposer: NonNullable<WorkflowNodeActions['onOpenNodeComposer']>
  openGenerationVersions: NonNullable<WorkflowNodeActions['onOpenGenerationVersions']>
  openNodeDetails: NonNullable<WorkflowNodeActions['onOpenNodeDetails']>
  openAssetPickerForNode: NonNullable<WorkflowNodeActions['onOpenAssetPicker']>
  openContextPickerForNode: NonNullable<WorkflowNodeActions['onOpenContextPicker']>
  pinImageGenerationArtifact: NonNullable<WorkflowNodeActions['onPinImageArtifact']>
  pinVideoArtifact: NonNullable<WorkflowNodeActions['onPinVideoArtifact']>
  providers: readonly Readonly<{ enabled: boolean; id: string; name: string }>[]
  resumeImageAutoSelection: NonNullable<WorkflowNodeActions['onResumeImageAutoSelection']>
  resumeVideoAutoSelection: NonNullable<WorkflowNodeActions['onResumeVideoAutoSelection']>
  retryImageGeneration: NonNullable<WorkflowNodeActions['onRetryImageGeneration']>
  retryTextGeneration: NonNullable<WorkflowNodeActions['onRetryTextGeneration']>
  retryVideoGeneration: NonNullable<WorkflowNodeActions['onRetryVideoGeneration']>
  cancelVideoGeneration: NonNullable<WorkflowNodeActions['onCancelVideoGeneration']>
  runNode: (nodeId: string) => unknown
  runningNodeIds: WorkflowNodeActions['runningNodeIds']
  runsByNodeId: WorkflowNodeActions['runsByNodeId']
  saveNodeOutput: (...args: Parameters<NonNullable<WorkflowNodeActions['onSaveNodeOutput']>>) => unknown
  savingOutputNodeIds: NonNullable<WorkflowNodeActions['savingOutputNodeIds']>
  selectPromptMention: WorkflowNodeActions['onPromptMentionSelect']
  selectedNodeCount: number
  selectionGestureActive: boolean
  setEditingImageNodeId: (nodeId: string | undefined) => void
  submitImageMaskEdit: NonNullable<WorkflowNodeActions['onSubmitImageMaskEdit']>
  textGenerationViews: NonNullable<WorkflowNodeActions['textGenerationViews']>
  textModelOptions: NonNullable<WorkflowNodeActions['textModelOptions']>
  updateImage: NonNullable<WorkflowNodeActions['onUpdateImage']>
  updateAudio: NonNullable<WorkflowNodeActions['onUpdateAudio']>
  updatePrompt: (nodeId: string, patch: Readonly<{ text: string }>) => void
  renameNode: NonNullable<WorkflowNodeActions['onRenameNode']>
  updateText: NonNullable<WorkflowNodeActions['onUpdateText']>
  updateVideo: NonNullable<WorkflowNodeActions['onUpdateVideo']>
  uploadingAssetNodeIds: NonNullable<WorkflowNodeActions['uploadingAssetNodeIds']>
  uploadAssetFiles: (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadAssetFiles']>>) => unknown
  uploadContextFiles: (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadContextFiles']>>) => unknown
  videoModelOptions: NonNullable<WorkflowNodeActions['videoModelOptions']>
  workflow: WorkflowNodeActions['workflow']
}>
