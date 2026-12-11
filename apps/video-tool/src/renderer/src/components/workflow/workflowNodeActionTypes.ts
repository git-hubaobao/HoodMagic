import type { CanvasAssetSaveTarget } from '../../workflow/canvasAssetSaveTarget'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type {
  AssetItem,
  CanvasTextDocumentSelection,
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowNodeRun,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { TextGenerationNodeViewDto, VideoGenerationNodeViewDto } from '../../../../shared/video'
import type { PromptMentionCandidate } from '../../workflow/promptMentionModel'
import type { ImageMaskEditorSubmission } from '../generation/ImageMaskEditor'
import type { ImageGenerationNodeViewDto, InterfaceLanguage } from './ImageGenerationRuntimeControls'
import type { ImageEditorSourceBinding } from './imageEditorSourceBinding'
import type { WorkflowArtifactPreviewError } from './nodeParts'
import type { WorkflowImageModelOption, WorkflowTextModelOption, WorkflowVideoModelOption } from './workflowNodeModels'

export type WorkflowNodeActions = Readonly<{
  language: InterfaceLanguage
  workflow: WorkflowDocument
  mutationsDisabled: boolean
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>
  textGenerationViews?: ReadonlyMap<string, TextGenerationNodeViewDto>
  imageGenerationViews?: ReadonlyMap<string, ImageGenerationNodeViewDto>
  videoGenerationViews?: ReadonlyMap<string, VideoGenerationNodeViewDto>
  runningNodeIds: ReadonlySet<string>
  modifiedNodeIds: ReadonlySet<string>
  uploadingAssetNodeIds?: ReadonlySet<string>
  detachingAssetNodeIds?: ReadonlySet<string>
  savingOutputNodeIds?: ReadonlySet<string>
  imageArtifacts?: readonly ImageArtifactPublicDto[]
  providerOptions?: readonly Readonly<{ id: string; name: string }>[]
  textModelOptions?: readonly WorkflowTextModelOption[]
  imageModelOptions?: readonly WorkflowImageModelOption[]
  videoModelOptions?: readonly WorkflowVideoModelOption[]
  editingImageNodeId?: string
  selectionGestureActive?: boolean
  selectedNodeCount?: number
  getMentionCandidates: (promptNodeId: string) => readonly PromptMentionCandidate[]
  hasMentionConsumers: (promptNodeId: string) => boolean
  onPromptChange: (nodeId: string, serializedText: string) => void
  onPromptMentionSelect: (
    promptNodeId: string,
    candidate: PromptMentionCandidate,
    nextSerializedText: string,
  ) => boolean
  onBindAsset?: (nodeId: string, assetId: string) => void
  onDetachAsset?: (nodeId: string) => unknown
  onOpenAssetPicker?: (nodeId: string, mediaType: 'Image' | 'Video' | 'Audio') => void
  onBindAudioVideoReference?: (
    asset: AssetItem,
    intent: import('../../features/canvas/application/canvasAudioVideoReferenceIntent').CanvasAudioVideoReferenceIntent,
    selectionIsCurrent?: () => boolean,
  ) => Promise<boolean>
  onOpenContextPicker?: (
    nodeId: string,
    targetHandle: 'referenceImages' | 'referenceVideos' | 'referenceAudios',
    mediaType: 'Image' | 'Video' | 'Audio',
    opener: HTMLElement,
    materialTarget?: import('../../features/canvas/application/canvasMaterialBinding').CanvasMaterialTarget,
    canRestoreFocus?: () => boolean,
  ) => void
  onUploadAssetFiles?: (
    nodeId: string,
    mediaType: 'Image' | 'Video' | 'Audio',
    files: readonly File[],
    targetLibrary: CanvasAssetSaveTarget,
  ) => void
  onUploadContextFiles?: (nodeId: string, files: readonly File[], targetLibrary: CanvasAssetSaveTarget, materialTarget?: import('../../features/canvas/application/canvasMaterialBinding').CanvasMaterialTarget) => void
  onSaveNodeOutput?: (nodeId: string, targetLibrary: CanvasAssetSaveTarget) => void
  onCaptureVideoContext?: (nodeId: string) => Promise<Extract<import('../../../../shared/ipc/miniMaxContext').H3ContextSource, { kind: 'canvas' }>>
  onUpdateVideo?: (nodeId: string, patch: Partial<WorkflowVideoGenerationNode['data']> & { clearEditRange?: true }) => void
  onUpdateImage?: (nodeId: string, patch: Partial<WorkflowImageGenerationNode['data']>) => void
  onRenameNode?: (nodeId: string, name: string) => boolean
  onUpdateText?: (nodeId: string, patch: Partial<WorkflowTextGenerationNode['data']>, selection?: CanvasTextDocumentSelection, visibleDocument?: string, importedSelection?: import('@hoodmagic/video-core').WorkflowImportedSelection | null) => void | Promise<void>
  onTextDocumentAction?: (
    request: Readonly<{
      action: 'library' | 'markdown' | 'text'
      content: string
      title: string
    }>,
  ) => Promise<void>
  onOpenTextInputSettings?: () => void
  onUpdateAudio?: (nodeId: string, patch: Partial<WorkflowAudioGenerationNode['data']>) => void
  onOpenNodeComposer?: (
    nodeId: string,
    opener: HTMLElement,
    options?: Readonly<{ focusPrimaryControl?: boolean }>,
  ) => void
  onCloseNodeComposer?: (options?: Readonly<{ restoreFocus?: boolean }>) => void
  onOpenGenerationVersions?: (nodeId: string) => void
  onOpenNodeDetails?: (nodeId: string) => void
  onArtifactPreviewError?: (error: WorkflowArtifactPreviewError) => void
  onOpenImageMaskEditor?: (nodeId: string) => void
  onCancelImageMaskEditor?: () => void
  onSubmitImageMaskEdit?: (
    nodeId: string,
    source: ImageEditorSourceBinding,
    submission: ImageMaskEditorSubmission,
  ) => Promise<void>
  onRunNode: (nodeId: string) => void
  onCancelTextGeneration?: (nodeId: string) => void | Promise<void>
  onRetryTextGeneration?: (nodeId: string) => void | Promise<void>
  onCopyTextGeneration?: (nodeId: string) => void | Promise<void>
  onCancelImageGeneration?: (nodeId: string) => void | Promise<void>
  onRetryImageGeneration?: (nodeId: string) => void | Promise<void>
  onPinImageArtifact?: (nodeId: string, runId: string, artifactId: string) => void | Promise<void>
  onResumeImageAutoSelection?: (nodeId: string) => void | Promise<void>
  onCancelVideoGeneration?: (nodeId: string) => void | Promise<void>
  onRetryVideoGeneration?: (nodeId: string) => void | Promise<void>
  onPinVideoArtifact?: (nodeId: string, runId: string, artifactId: string) => void | Promise<void>
  onResumeVideoAutoSelection?: (nodeId: string) => void | Promise<void>
  onCancelVideoRun?: (runId: string) => void | Promise<void>
  onRetryVideoRun?: (runId: string) => void | Promise<void>
  onSelectVideoRun?: (nodeId: string, runId: string) => void | Promise<void>
  getVideoRetryDisabledReason?: (run: WorkflowNodeRun) => string | undefined
  getRunDisabledReason: (nodeId: string) => string | undefined
}>
