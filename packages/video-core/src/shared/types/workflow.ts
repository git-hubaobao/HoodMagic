import type { VideoOperationParameters } from './videoGenerationPrimitives'
import type { WorkflowImportedResultNode, WorkflowImportedSelection } from './workflowImportedResults'

export type {
  WorkflowImportedResultNode,
  WorkflowImportedResultRef,
  WorkflowImportedSelection,
} from './workflowImportedResults'

import type { AppliedCanvasCommandRecord } from '../../workflowCommandTypes'
import type { WorkflowFrameInputs } from '../../workflowFrameInputs'
import type { WorkflowRecipeReferenceAsset } from '../../workflowRecipeReferenceAsset'
import type { WorkflowTransferRecipeData } from '../../workflowTransferRecipe'
import type { AssetStatus } from './assets'
import type {
  VideoGenerationMode,
  VideoGenerationRequest,
  VideoProviderType,
  VideoRatio,
  VideoResolution,
  VideoTaskError,
  VideoTaskRoutingSnapshot,
  VideoTaskUsage,
  VideoTokenEstimateSnapshot,
} from './videoGeneration'
import type { WorkflowAudioParameterState } from './workflowAudioParameters'
import type { WorkflowGenerationNodeLabelData } from './workflowGenerationNodeLabel'
import type {
  WorkflowImageArtifactPublicSnapshot,
  WorkflowImageArtifactSource,
  WorkflowImageNodeRunArtifactSource,
  WorkflowPinnedImageArtifactBinding,
} from './workflowImageArtifacts'
import type { WorkflowImageEditorSource, WorkflowImageInvocationInput } from './workflowImageInvocationInput'
import type { WorkflowImageOutputSize, WorkflowImageRunError } from './workflowImageRunError'
import type { WorkflowTextGenerationNode } from './workflowTextGeneration'

export type { WorkflowAudioParameterPrimitive, WorkflowAudioParameterState } from './workflowAudioParameters'
export type { WorkflowGenerationNodeLabelData, WorkflowGenerationNodeLabelMode } from './workflowGenerationNodeLabel'
export type {
  WorkflowImageArtifactPublicSnapshot,
  WorkflowImageArtifactRendererSnapshot,
  WorkflowImageArtifactSource,
  WorkflowImageNodeRunArtifactSource,
  WorkflowPinnedImageArtifactBinding,
} from './workflowImageArtifacts'
export type { WorkflowImageEditorSource, WorkflowImageInvocationInput } from './workflowImageInvocationInput'
export type { WorkflowImageOutputSize, WorkflowImageRunError } from './workflowImageRunError'
export {
  textGenerationInputLimits,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
  type WorkflowTextImageAttachment,
  type WorkflowTextMarkdownAttachment,
  type WorkflowTextDocumentAttachment,
  type WorkflowTextVideoAttachment,
  type WorkflowTextVideoProcessing,
  type WorkflowTextAudioAttachment,
  type WorkflowTextAudioProcessing,
} from './workflowTextGeneration'
export type WorkflowSequenceTrackSourceHandle = 'silentVideo' | 'separatedAudio'
export type WorkflowSequenceTrackTargetHandle = 'sequencePicture' | 'sequenceAudio'

export type WorkflowSourceHandle = 'image' | 'video' | 'audio' | 'text' | 'sequence' | WorkflowSequenceTrackSourceHandle | import('../../workflowStoryboard').StoryboardShotHandle

export type WorkflowTargetHandle = 'prompt' | 'referenceImages' | 'referenceVideos' | 'referenceAudios' | 'shotInput' | 'sequenceMedia' | 'localMedia' | WorkflowSequenceTrackTargetHandle

export type WorkflowHandle = WorkflowSourceHandle | WorkflowTargetHandle

export type WorkflowPersistedOutputSelection = Readonly<{
  policy: 'auto_latest_success' | 'pinned'
  runId?: string
  artifactId?: string
  acceptedAt?: string
  submissionSequence?: number
  availability: 'none' | 'available' | 'missing'
  hasNewerVersion: boolean
}>

export type WorkflowPosition = { x: number; y: number }

export type WorkflowViewport = WorkflowPosition & { zoom: number }

export type WorkflowNodeBase = {
  id: string
  position: WorkflowPosition
  groupId?: string
  /** Only generation nodes accept this field; it never creates a local run. */
  importedSelection?: WorkflowImportedSelection
}

export type WorkflowAssetNodeData = {
  assetId: string
  assetUrl: string
  publicUrl?: string
  previewUrl?: string
  name: string
  status: AssetStatus
  namespace: 'hoodmagic' | 'public'
  /** Display dimensions projected from verified original media facts. */
  width?: number
  height?: number
  placeholder?: true
}
export type WorkflowEmbeddedAsset = Omit<WorkflowAssetNodeData, 'placeholder'>

export type WorkflowImageAssetNode = WorkflowNodeBase & {
  type: 'image_asset'
  data: WorkflowAssetNodeData
  /** Editable generation intent retained by an in-place material conversion. */
  materialOrigin?: WorkflowMaterialOrigin
}

export type WorkflowVideoAssetNode = WorkflowNodeBase & {
  type: 'video_asset'
  data: WorkflowImageAssetNode['data']
  materialOrigin?: WorkflowMaterialOrigin
}

export type WorkflowAudioAssetNode = WorkflowNodeBase & {
  type: 'audio_asset'
  data: WorkflowImageAssetNode['data']
  materialOrigin?: WorkflowMaterialOrigin
}

export type WorkflowMaterialOrigin = Readonly<{
  node: WorkflowImageGenerationNode | WorkflowVideoGenerationNode | WorkflowAudioGenerationNode
  incomingEdges: readonly WorkflowEdge[]
}>

export type WorkflowReferenceAssetNode = WorkflowImageAssetNode | WorkflowVideoAssetNode | WorkflowAudioAssetNode

export type WorkflowPromptNode = WorkflowNodeBase & {
  type: 'prompt'
  data: {
    plugin?: import('../../workflowCanvasPlugin').WorkflowPluginData
    label: string
    text: string
  }
}

export type WorkflowAudioGenerationNode = WorkflowNodeBase & {
  type: 'audio_generation'
  data: WorkflowGenerationNodeLabelData &
    WorkflowTransferRecipeData & {
      prompt: string
      /** Creation intent is independent of the media type and historical output versions. */
      audioModeDrafts?: Partial<Record<'speech' | 'music' | 'video_to_sound' | 'text_to_sound', Readonly<{
        prompt: string
        providerId: string
        model: string
        modelConfigId?: string
        parameterState?: import('./workflowAudioParameters').WorkflowAudioParameterState
        voice?: string
        responseFormat?: 'mp3' | 'wav' | 'aac' | 'flac' | 'opus' | 'pcm'
        speed?: number
        audioReferenceAssets?: readonly WorkflowRecipeReferenceAsset[]
      }>>>
      audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound'
      /** Long-form writing is intentionally separate from short primitive model parameters. */
      audioContent?: {
        lyrics: string
        instrumental: boolean
        musicInputMode: 'description' | 'lyrics' | 'auto_lyrics'
        modePrompts?: Partial<Record<'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound' | 'legacySpeech', string>>
        speechInstruction?: string
      }
      /** Main-owned runtime identity for all newly created audio generation nodes. */
      modelConfigId?: string
      /** Legacy display and one-time migration key. It is not an execution identity. */
      providerId: string
      /** Legacy display and one-time migration key. It is not an execution identity. */
      model: string
      parameterState?: WorkflowAudioParameterState
      /** Legacy OpenAI Speech compatibility fields. New provider-neutral nodes use parameterState. */
      voice?: string
      /** Legacy OpenAI Speech compatibility fields. New provider-neutral nodes use parameterState. */
      responseFormat?: 'mp3' | 'wav' | 'aac' | 'flac' | 'opus' | 'pcm'
      /** Legacy OpenAI Speech compatibility field. New provider-neutral nodes use parameterState. */
      speed?: number
      /** Exact retained historical references; independent of selected output. */
      audioReferenceAssets?: readonly WorkflowRecipeReferenceAsset[]
      sourceAsset?: WorkflowEmbeddedAsset
      outputAssetId?: string
      outputUrl?: string
    }
}

export type WorkflowPinnedAudioArtifactBinding = Readonly<{
  mode: 'pinned'
  sourceNodeId: string
  runId: string
  artifactId: string
}>

export type WorkflowAudioResultNode = WorkflowNodeBase & {
  type: 'audio_result'
  data: {
    name: string
    binding: WorkflowPinnedAudioArtifactBinding
  }
}

/** Source-owned inactive prompt snapshots; model parameters remain owned by the current node. */
export type WorkflowVideoOperationSourcePromptDraft = Pick<
  VideoOperationParameters,
  'primarySource' | 'annotationDocument' | 'annotationPrompt' | 'editRange'
> & {
  generationMode: 'edit' | 'extend'
  prompt?: string
}

export type WorkflowVideoGenerationNode = WorkflowNodeBase & {
  type: 'video_generation'
  data: WorkflowGenerationNodeLabelData &
    WorkflowTransferRecipeData &
    VideoOperationParameters & {
      storyboardInput?: import('../../workflowStoryboard').WorkflowStoryboardInput
      prompt?: string
      requiredCapability?: 'text-to-video'
      provider?: VideoProviderType
      model?: string
      /** Catalog identity for new workflow video nodes; provider/model remain legacy history fields. */
      modelConfigId?: string
      resolution: VideoResolution
      ratio: VideoRatio
      duration: number
      generateAudio: boolean
      enableWebSearch: boolean
      watermark: boolean
      returnLastFrame: boolean
      seed?: number | undefined
      /** Explicit generation mode. Legacy nodes omit this and infer text_only/reference from inputs. */
      generationMode?: VideoGenerationMode
      /** Candidate edges are separate from these exact, Main-verified frame selections. */
      frameInputs?: WorkflowFrameInputs
      /** Host-owned inactive mode drafts; never compiled as active generation input. */
      /** Origin node for restoring a pinned operation source after mode switches. */
      primarySourceNodeId?: string
      operationReferenceAssets?: readonly WorkflowRecipeReferenceAsset[]
      videoOperationDrafts?: Partial<
        Record<'normal' | 'edit' | 'extend', Omit<WorkflowVideoGenerationNode['data'], 'videoOperationDrafts'>>
      >
      videoOperationSourceDrafts?: Record<string, WorkflowVideoOperationSourcePromptDraft>
      functionMode?: 'generate' | 'video_editor' | 'video_extender'
      sourceAsset?: WorkflowEmbeddedAsset
      selectedRunId?: string
      selection?: WorkflowPersistedOutputSelection
      stale?: boolean
    }
}

export type WorkflowImageGenerationNode = WorkflowNodeBase & {
  type: 'image_generation'
  data: WorkflowGenerationNodeLabelData &
    WorkflowTransferRecipeData & {
      advancedOptions?: import('../../workflowImageAdvancedOptions').WorkflowImageAdvancedOptions
      prompt?: string
      providerProfileId: string
      modelConfigId: string
      /** Persisted image-2 intent. Main compiles this to a provider pixel size. */
      aspectRatio?: 'smart' | '21:9' | '16:9' | '3:2' | '4:3' | '1:1' | '3:4' | '2:3' | '9:16' | '1:4' | '1:8' | '4:1' | '4:5' | '5:4' | '8:1'
      /** Persisted image-2 intent. Must be present with aspectRatio. */
      resolutionTier?: '512px' | '1k' | '2k' | '4k'
      size: string
      quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      outputFormat: 'png' | 'jpeg' | 'webp'
      count: number
      functionMode?: 'generate' | 'image_editor'
      invocationInputs?: readonly WorkflowImageInvocationInput[]
      /** Retained reference-mode inputs; the edit invocation channel remains image+mask only. */
      imageReferenceAssets?: readonly WorkflowRecipeReferenceAsset[]
      imageEditorSource?: WorkflowImageEditorSource
      editSizeOverride?: string
      sourceAsset?: WorkflowEmbeddedAsset
      selection?: WorkflowPersistedOutputSelection
      stale?: boolean
    } & (
      | {
          selectedRunId?: never
          selectedOutputId?: never
        }
      | {
          selectedRunId: string
          selectedOutputId: string
        }
    )
}

export type WorkflowImageResultNode = WorkflowNodeBase & {
  type: 'image_result'
  data:
    | {
        name: string
        binding: WorkflowPinnedImageArtifactBinding
      }
    | {
        /** Read-only V1 compatibility projection. New result nodes use binding. */
        name: string
        source: WorkflowImageArtifactSource
        snapshot: WorkflowImageArtifactPublicSnapshot
      }
}

export type VideoArtifactSource =
  | {
      kind: 'node_run'
      workflowId: string
      runId: string
    }
  | {
      kind: 'video_task'
      taskId: string
    }

export type WorkflowRunOutput = {
  availability: 'available' | 'remote_expired' | 'missing'
  videoUrl?: string
  localFilePath?: string
  localFileUrl?: string
  lastFrameUrl?: string
  usage?: VideoTaskUsage
  createdAt: string
}

export type WorkflowVideoResultNode = WorkflowNodeBase & {
  type: 'video_result'
  data: {
    name: string
    source: VideoArtifactSource
    snapshot: WorkflowRunOutput
  }
}

export type { WorkflowCompatibilityNode } from '../../workflowArchiveTypes'
export type WorkflowEditSequenceNode = WorkflowNodeBase & {
  type: 'edit_sequence'
  data: { name: string; sequence: import('../../editSequence').EditSequence; editProjectId?: string }
}
export type WorkflowLocalMediaRecipeNode = WorkflowNodeBase & {
  type: 'local_media_recipe'
  data: { name: string; recipe: import('../../localMediaRecipe').LocalMediaRecipe }
}
/** A local document binding, not the document body, a render or a generation selection. */
type WorkflowDocumentSourceData = {
  documentId: string
  label: string
  sourceRevision: number
}
export type WorkflowDirectorSceneNode = WorkflowNodeBase & {
  type: 'director_scene'
  data: WorkflowDocumentSourceData
}
export type WorkflowDirectorStageNode = WorkflowNodeBase & {
  type: 'director_stage'
  data: WorkflowDocumentSourceData
}
export type WorkflowPhotoEditorSourceNode = WorkflowNodeBase & {
  type: 'photocraft_source'
  data: WorkflowDocumentSourceData
}
export type WorkflowAnimationSourceNode = WorkflowNodeBase & {
  type: 'animation_source'
  data: WorkflowDocumentSourceData
}
export type WorkflowNode =
  | WorkflowDirectorSceneNode
  | WorkflowDirectorStageNode
  | WorkflowAnimationSourceNode
  | WorkflowPhotoEditorSourceNode
  | WorkflowLocalMediaRecipeNode
  | WorkflowEditSequenceNode
  | import('../../workflowStoryboard').WorkflowStoryboardSourceNode
  | import('../../workflowArchiveTypes').WorkflowCompatibilityNode
  | WorkflowImportedResultNode
  | WorkflowImageAssetNode
  | WorkflowVideoAssetNode
  | WorkflowAudioAssetNode
  | WorkflowPromptNode
  | WorkflowTextGenerationNode
  | WorkflowAudioGenerationNode
  | WorkflowAudioResultNode
  | WorkflowVideoGenerationNode
  | WorkflowVideoResultNode
  | WorkflowImageGenerationNode
  | WorkflowImageResultNode

export type WorkflowEdge = {
  id: string
  sourceNodeId: string
  sourceHandle: WorkflowSourceHandle
  targetNodeId: string
  targetHandle: WorkflowTargetHandle
  order: number
  /** Target input role, independent of the selected upstream output role. */
  inputRole?: 'first_frame' | 'last_frame'
  binding?:
    | { mode: 'storyboard_row'; sourceNodeId: string; bookId: string; rowId: string; policy: 'follow_latest' }
    | { mode: 'asset'; sourceNodeId: string; assetId: string; outputRole?: string }
    | {
        mode: 'imported'
        sourceNodeId: string
        snapshotId: string
        outputId: string
        outputRole?: string
      }
    | {
        mode: 'follow_active'
        sourceNodeId: string
        outputRole?: string
      }
    | {
        mode: 'pinned'
        sourceNodeId: string
        runId: string
        artifactId: string
        contentIdentity?: string
        outputRole?: string
      }
}

/** A sequence track refers to a separate_av output by graph edge, not by selected media. */
export type WorkflowSequenceTrackEdge = Pick<WorkflowEdge, 'id' | 'sourceNodeId' | 'targetNodeId'> & { order: 0 } & (
  | { sourceHandle: 'silentVideo'; targetHandle: 'sequencePicture' }
  | { sourceHandle: 'separatedAudio'; targetHandle: 'sequenceAudio' }
)

export type WorkflowGroupColor = 'neutral' | 'green' | 'blue' | 'purple' | 'amber' | 'rose'
export type WorkflowGroup = Readonly<{ id: string; name: string; color?: WorkflowGroupColor }>
export type WorkflowDocument = {
  id: string
  projectId: string
  name: string
  version: 1
  revision: number
  viewport: WorkflowViewport
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  /** Non-executing, typed archival records; never fed into graph connection or execution. */
  archivedEdges?: WorkflowEdge[]
  groups?: WorkflowGroup[]
  appliedCanvasCommands?: AppliedCanvasCommandRecord[]
  createdAt: string
  updatedAt: string
}

type WorkflowInputReferenceSnapshotBase = {
  nodeId: string
  contentIdentity: string
  resolvedUrl: string
  order: number
}

export type WorkflowAssetInputReferenceSnapshot = WorkflowInputReferenceSnapshotBase & {
  assetId: string
  source?: never
} & (
    | { mediaType: 'Image'; role: 'first_frame' | 'last_frame' | 'reference_image' }
    | { mediaType: 'Video'; role: 'reference_video' }
    | { mediaType: 'Audio'; role: 'reference_audio' }
  )

type WorkflowNodeRunReferenceSource = Extract<VideoArtifactSource, { kind: 'node_run' }> &
  Readonly<{ ownerNodeId?: string; artifactId?: string }>

type WorkflowNodeRunReferenceRole =
  | Readonly<{ mediaType: 'Video'; role: 'reference_video' }>
  | Readonly<{ mediaType: 'Audio'; role: 'reference_audio' }>

export type WorkflowRunInputReferenceSnapshot = WorkflowInputReferenceSnapshotBase &
  Readonly<{ assetId?: never; source: WorkflowNodeRunReferenceSource }> &
  WorkflowNodeRunReferenceRole

export type WorkflowGeneratedImageInputReferenceSnapshot = Readonly<{
  nodeId: string
  source: WorkflowImageNodeRunArtifactSource
  contentHash: string
  order: number
  mediaType: 'Image'
  role: 'first_frame' | 'last_frame' | 'reference_image'
}>

export type WorkflowInputReferenceSnapshot =
  | WorkflowAssetInputReferenceSnapshot
  | WorkflowRunInputReferenceSnapshot
  | WorkflowGeneratedImageInputReferenceSnapshot

export type WorkflowInputSnapshot = VideoOperationParameters & {
  promptNodeId: string
  prompt: string
  references: WorkflowInputReferenceSnapshot[]
  provider: VideoProviderType
  providerProfileFingerprint: string
  model: string
  /** Captured request mode. Legacy snapshots omit this and retain their original request/fingerprint. */
  generationMode?: VideoGenerationMode
  modelConfigId?: string
  routingSnapshot?: VideoTaskRoutingSnapshot
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  enableWebSearch: boolean
  watermark: boolean
  returnLastFrame: boolean
  tokenEstimateSnapshot?: VideoTokenEstimateSnapshot
}

export type WorkflowImageAssetInputReferenceSnapshot = Readonly<{
  nodeId: string
  source: Readonly<{
    kind: 'asset'
    assetId: string
  }>
  contentIdentity: string
  order: number
}>

export type WorkflowImageArtifactInputReferenceSnapshot = Readonly<{
  nodeId: string
  source: WorkflowImageArtifactSource
  contentHash: string
  order: number
}>

export type WorkflowImageInputReferenceSnapshot =
  | WorkflowImageAssetInputReferenceSnapshot
  | WorkflowImageArtifactInputReferenceSnapshot

export type WorkflowImageInputSnapshot = Readonly<{
  promptNodeId: string
  prompt: string
  references: readonly WorkflowImageInputReferenceSnapshot[]
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat: 'png' | 'jpeg' | 'webp'
  count: number
}>

export type WorkflowNodeRunStatus =
  | 'preparing'
  | 'submitting'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'interrupted'
  | 'unknown'

export type WorkflowVideoNodeRun = {
  mediaKind?: 'video'
  id: string
  commandId: string
  workflowId: string
  nodeId: string
  status: WorkflowNodeRunStatus
  /** Monotonic workflow-local acceptance order. Legacy records omit this field. */
  submissionSequence?: number
  inputSnapshot: WorkflowInputSnapshot
  inputFingerprint: string
  legacySourceFingerprint?: string
  request: VideoGenerationRequest
  taskId?: string
  output?: WorkflowRunOutput
  error?: VideoTaskError
  createdAt: string
  updatedAt: string
  completedAt?: string
}

export type WorkflowImageRunArtifactOutput = Readonly<{
  source: WorkflowImageNodeRunArtifactSource
  outputIndex: number
  contentHash?: string
  snapshot: WorkflowImageArtifactPublicSnapshot
}>

export type WorkflowImageRunWarning = Readonly<{
  code?: string
  message: string
  /** Main-derived tuple only for image_output_size_mismatch, without provider data. */
  outputSize?: WorkflowImageOutputSize
}>

export type WorkflowImageRunOutput = Readonly<{
  artifacts: readonly WorkflowImageRunArtifactOutput[]
  outputCount?: number
  failedOutputCount?: number
  warnings?: readonly WorkflowImageRunWarning[]
  createdAt: string
}>

export type WorkflowImageNodeRun = Readonly<
  {
    mediaKind: 'image'
    id: string
    commandId: string
    workflowId: string
    nodeId: string
    status: WorkflowNodeRunStatus
    /** Monotonic workflow-local acceptance order. Legacy records omit this field. */
    submissionSequence?: number
    inputSnapshot: WorkflowImageInputSnapshot
    inputFingerprint: string
    error?: WorkflowImageRunError
    createdAt: string
    updatedAt: string
    completedAt?: string
  } & (
    | {
        taskId?: string
        output?: never
      }
    | {
        taskId: string
        output: WorkflowImageRunOutput
      }
  )
>

export type WorkflowNodeRun = WorkflowVideoNodeRun | WorkflowImageNodeRun
export type ResolvedWorkflowTransportReference = Readonly<{
  source: WorkflowImageNodeRunArtifactSource
  contentHash: string
  resolvedUrl: string
}>

export type WorkflowEvent =
  | {
      type: 'document_updated'
      workflow: WorkflowDocument
    }
  | {
      type: 'run_updated'
      run: WorkflowNodeRun
    }
  | {
      type: 'selection_updated'
      workflowId: string
      nodeId: string
      revision: number
      selection: WorkflowPersistedOutputSelection
      occurredAt: string
      source: 'auto' | 'user'
      selectedRunId?: string
      selectedOutputId?: string
    }
export type WorkflowEventCallback = (event: WorkflowEvent) => void
