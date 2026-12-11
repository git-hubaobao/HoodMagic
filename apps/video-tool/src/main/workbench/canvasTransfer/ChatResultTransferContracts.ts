import type { GenerationArtifact, GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type {
  VideoAnnotationDocumentRef,
  VideoTask,
  WorkflowEmbeddedAsset,
  WorkflowImageInvocationInput,
  WorkflowNode,
} from '@hoodmagic/video-core'
import type { ChatResultSource } from '../../../shared/ipc/chatResultCanvasTransfer'
import type { ChatAudioArtifactTarget } from '../../../shared/workbench/chatAudio'

export type ChatResultMediaKind = 'image' | 'video' | 'audio'
export type ChatResultJsonPath = readonly (string | number)[]

/** Main-only verified original. Never send this object, paths or snapshots over IPC. */
export type ChatResultOriginal = Readonly<{
  filePath: string
  contentIdentity: string
  contentHash: string
  mimeType: string
  sizeBytes: number
  metadata: JsonObject
}>

export type ChatResultDependency = Readonly<{
  key: string
  mediaKind: ChatResultMediaKind | 'document'
  role: string
  order: number
  originalName: string
  /** Original accepted descriptor, not a Renderer-supplied location. */
  source: JsonObject
  status: 'available' | 'missing'
  filePath?: string
  contentIdentity?: string
  contentHash?: string
  mimeType?: string
  sizeBytes?: number
  metadata: JsonObject
  rewrite: Readonly<{
    strategy:
      | 'image_input'
      | 'video_reference'
      | 'video_primary'
      | 'audio_reference'
      | 'annotation_document'
      | 'document_attachment'
    inputPaths: readonly ChatResultJsonPath[]
    configurationPaths: readonly ChatResultJsonPath[]
    nodePaths: readonly ChatResultJsonPath[]
  }>
}>

export type ResolvedChatResult = Readonly<{
  mediaKind: ChatResultMediaKind
  title: string
  sourceCreatedAt: string
  /** Detached standard node. The publishing service owns permanent ID/position/version. */
  node: WorkflowNode
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  original: ChatResultOriginal
  dependencies: readonly ChatResultDependency[]
}>
export type ResolvedChatResultSource = ResolvedChatResult

export type RetainedChatResultDependency = Readonly<{
  contentId: string
  contentHash: string
  mimeType: string
  sizeBytes: number
  /** Required for masked image editing after registering the copied file with the native image input owner. */
  imageInput?: WorkflowImageInvocationInput
  /** Required for ordinary image references, video/audio references and video primary inputs. */
  asset?: WorkflowEmbeddedAsset
  /** Set after copying/re-registering the annotation document and its frames/source. */
  annotationDocument?: VideoAnnotationDocumentRef
  annotationPrompt?: import('@hoodmagic/video-core').VideoAnnotationPrompt
}>

export type ChatResultSourceResolverDependencies = Readonly<{
  /** Use the strict Main store reader, not public/Renderer task projections. */
  readData(): Promise<VideoToolData>
  getRun(runId: string): Promise<GenerationRun | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  /** Connect directly to ChatAudioService.output; resolves exact historical attempt. */
  readAudioOutput(target: ChatAudioArtifactTarget): Promise<{ run: GenerationRun; artifact: GenerationArtifact }>
  /** Must use an owned/root-controlled reader. Resolver checks bytes/hash again. */
  readImageOriginal(artifact: ImageArtifact): Promise<ChatResultOriginal | undefined>
  readVideoOriginal(task: VideoTask): Promise<ChatResultOriginal | undefined>
  /** Audio: AudioArtifactStore.get, video: materializer.resolveArtifact. */
  readGenerationOriginal(artifact: GenerationArtifact): Promise<ChatResultOriginal | undefined>
  /** Only accepted identities/descriptors passed here. No network or supplier calls. */
  readDependency(dependency: ChatResultDependency, source: ChatResultSource): Promise<ChatResultOriginal | undefined>
  /** Optional accepted operation reader. Never substitute current defaults/drafts. */
  readAcceptedVideoOperation?(task: VideoTask): Promise<
    | Readonly<{
        inputSnapshot: JsonObject
        configurationSnapshot: JsonObject
      }>
    | undefined
  >
}>
