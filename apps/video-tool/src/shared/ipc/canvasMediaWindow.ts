import type {
  AssetItem,
  ImportLocalAssetsRequest,
  LocalAssetImportResult,
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationFrame,
  VideoAnnotationSaveRequest,
  VideoPrimarySourceIdentity,
  VideoRatio,
  VideoResolution,
} from '@hoodmagic/video-core'
import type { RendererGenerationRuntimeModelDto } from '../providerConfigurationV5Contracts'
import type { AnnotationSaveReceipt } from './videoAnnotation'

/** Identity only. Main captures and rechecks the content revision; a preview URL is never an input. */
export type CanvasMediaSource =
  | { kind: 'generation_artifact'; runId: string; artifactId: string }
  | { kind: 'image_artifact'; artifactId: string }
  | { kind: 'video_task'; taskId: string }
  | { kind: 'asset'; assetId: string }
  | { kind: 'managed_input'; inputId: string }
  | { kind: 'imported_result'; snapshotId: string; outputId: string }
export type CanvasMediaEditTarget = { kind: 'derived' } | { kind: 'existing'; nodeId: string }
export type OpenCanvasMediaWindowRequest = {
  workspaceItemId: string
  workflowId: string
  nodeId: string
  source: CanvasMediaSource
  target: CanvasMediaEditTarget
  initialMode: 'preview' | 'edit'
  /** Display-only focus hint; never part of a durable target identity. */
  initialFrameId?: string
}
export type CanvasMediaOperationDraft = {
  source?: VideoPrimarySourceIdentity
  modelConfigId: string
  prompt: string
  duration: number
  resolution: VideoResolution
  aspectRatio?: VideoRatio
  outputFormat: 'mp4' | 'mov'
  direction: 'forward' | 'backward'
  referenceAssetIds?: string[]
  attachments?: ({ kind: 'web_link'; url: string } | { kind: 'document_asset'; assetId: string })[]
  annotationDocument?: VideoAnnotationDocumentRef
  annotationPrompt?: import('@hoodmagic/video-core').VideoAnnotationPrompt
  editRange?: { startSeconds: number; endSeconds: number }
  generateAudio?: boolean
  watermark?: boolean
  cameraFixed?: boolean
  seed?: number
  enableWebSearch?: boolean
  returnLastFrame?: boolean
}
export type CanvasMediaWindowDraft =
  | { kind: 'video'; operationDraft: CanvasMediaOperationDraft }
  | {
      kind: 'image'
      modelConfigId: string
      prompt: string
      size: string
      quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      outputFormat: 'png' | 'jpeg' | 'webp'
      mask?: { base64: string; mimeType: 'image/png' }
    }
export type CanvasMediaSubmission = {
  status: 'idle' | 'submitting' | 'accepted' | 'acceptance_unknown' | 'failed'
  commandId?: string
  runId?: string
  /** Alias for controlled editor UI. This is a Canvas generation run, never a Chat task. */
  taskId?: string
  workflowId?: string
  nodeId?: string
  runStatus?: string
  artifactIds?: string[]
  error?: string
  diagnostic?: { code: string; stage: string; field: string; requestId?: string } | undefined
}
export type CanvasMediaWindowSession = OpenCanvasMediaWindowRequest & {
  sessionId: string
  /** Monotonic display-only navigation signal; repeated clicks can select the same frame again. */
  frameSelectionRevision?: number | undefined
  kind: 'image' | 'video'
  primarySource?: VideoPrimarySourceIdentity | undefined
  mediaUrl: string
  title: string
  width?: number | undefined
  height?: number | undefined
  durationSeconds?: number | undefined
  mode: 'preview' | 'edit'
  theme: 'dark' | 'light'
  language: 'zh' | 'en'
  models: readonly RendererGenerationRuntimeModelDto[]
  originalModelConfigId?: string | undefined
  availability: 'available' | 'missing' | 'local_save_failed'
  sourceIssue?: string | undefined
  draft?: CanvasMediaWindowDraft | undefined
  draftRevision: number
  workflowRevision: number
  targetNodeId?: string | undefined
  submission?: CanvasMediaSubmission | undefined
  draftMatchesSubmission?: boolean
  savedDraftSourceChanged?: boolean
}
export type CanvasMediaPlayback = { playerId: string; webContentsId: number }
export type CanvasMediaLocalAssetImportRequest = Pick<ImportLocalAssetsRequest, 'assetType' | 'allowMultiple'>
export const CANVAS_MEDIA_WINDOW_CHANNELS = {
  preparePick: 'hoodmagic:canvas-media:prepare-pick',
  open: 'hoodmagic:canvas-media:open',
  read: 'hoodmagic:canvas-media:read',
  mode: 'hoodmagic:canvas-media:mode',
  save: 'hoodmagic:canvas-media:save',
  download: 'hoodmagic:canvas-media:download',
  submit: 'hoodmagic:canvas-media:submit',
  recover: 'hoodmagic:canvas-media:recover',
  cancel: 'hoodmagic:canvas-media:cancel',
  close: 'hoodmagic:canvas-media:close',
  changed: 'hoodmagic:canvas-media:changed',
  playback: 'hoodmagic:canvas-media:playback',
  // Stateless Main arbitration broadcasts both surfaces' display-only events.
  playbackChanged: 'hoodmagic:canvas-media:playback-changed',
  capture: 'hoodmagic:canvas-media:annotation-capture',
  loadAnnotation: 'hoodmagic:canvas-media:annotation-load',
  saveAnnotation: 'hoodmagic:canvas-media:annotation-save',
  listAssets: 'hoodmagic:canvas-media:list-assets',
  importDocument: 'hoodmagic:canvas-media:import-document',
  importAssets: 'hoodmagic:canvas-media:import-local-assets',
  projectAnnotation: 'hoodmagic:canvas-media:annotation-project',
  saveAnnotationTarget: 'hoodmagic:canvas-media:annotation-save-target',
  annotationSaved: 'hoodmagic:canvas-media:annotation-saved',
  listAnnotationSaves: 'hoodmagic:canvas-media:annotation-saves-list',
  saveNodeAnnotation: 'hoodmagic:canvas-media:node-annotation-save',
  draftChanged: 'hoodmagic:canvas-media:draft-changed',
} as const
export type CanvasNodePickBindingRequest = {
  workspaceItemId: string
  workflowId: string
  nodeId: string
  expectedGraphRevision: number
}
export type CanvasMediaWindowMainApi = {
  canvasMediaSessions: CanvasMediaSessionsApi
  onCanvasVideoAnnotationSaved(
    callback: (event: import('./videoAnnotation').CanvasVideoAnnotationSavedEvent) => void,
  ): () => void
  listCanvasVideoAnnotationSaves(request: {
    workflowId: string
  }): Promise<readonly import('./videoAnnotation').CanvasVideoAnnotationSavedEvent[]>
  saveCanvasVideoAnnotationTarget(
    request: import('./videoAnnotation').SaveCanvasVideoAnnotationTargetRequest,
  ): Promise<AnnotationSaveReceipt>
  prepareCanvasNodePickBinding(
    request: CanvasNodePickBindingRequest,
  ): Promise<import('@hoodmagic/video-core').WorkflowEdgeBinding>
  openCanvasMediaWindow(request: OpenCanvasMediaWindowRequest): Promise<{ sessionId: string }>
  notifyCanvasMediaPlayback(request: { playerId: string; playing: boolean }): Promise<void>
  onCanvasMediaPlayback(callback: (event: CanvasMediaPlayback) => void): () => void
}
export type CanvasMediaWindowApi = {
  readSession(): Promise<CanvasMediaWindowSession>
  setMode(request: { mode: 'preview' | 'edit' }): Promise<CanvasMediaWindowSession>
  saveDraft(request: {
    draft: CanvasMediaWindowDraft
    expectedDraftRevision?: number
  }): Promise<CanvasMediaWindowSession>
  submit(request: {
    commandId: string
    draft: CanvasMediaWindowDraft
    expectedDraftRevision?: number
  }): Promise<CanvasMediaSubmission>
  /** Query/recover the persisted command only. Never resubmits an unknown acceptance. */
  recoverSubmission(): Promise<CanvasMediaSubmission>
  cancelGeneration(): Promise<CanvasMediaSubmission>
  download(): Promise<{ cancelled: boolean }>
  close(): Promise<void>
  onSessionChanged(callback: (session: CanvasMediaWindowSession) => void): () => void
  notifyPlayback(request: { playerId: string; playing: boolean }): Promise<void>
  onPlaybackChanged(callback: (event: CanvasMediaPlayback) => void): () => void
  captureVideoAnnotationFrame(request: {
    source: VideoPrimarySourceIdentity
    timestamp: number
  }): Promise<VideoAnnotationFrame>
  loadVideoAnnotationDocument(reference: VideoAnnotationDocumentRef): Promise<VideoAnnotationDocument>
  saveVideoAnnotationDocument(request: VideoAnnotationSaveRequest): Promise<VideoAnnotationDocumentRef>
  projectVideoAnnotationDocument(
    reference: VideoAnnotationDocumentRef,
  ): Promise<readonly import('@hoodmagic/video-core').VideoAnnotationMaterialProjection[]>
  saveVideoAnnotationTarget(
    request: import('./videoAnnotation').CanvasVideoAnnotationTargetSaveRequest,
  ): Promise<AnnotationSaveReceipt>
  listAssets(): Promise<readonly AssetItem[]>
  importVideoDocument(): Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }>
  importLocalAssets(request?: CanvasMediaLocalAssetImportRequest): Promise<LocalAssetImportResult>
  markDraftChanged(request: { dirty: boolean }): Promise<void>
}
/** Canvas-owned sessions share presentation only, never Chat submission authority. */
export type CanvasMediaSessionsApi = {
  [K in Exclude<
    keyof CanvasMediaWindowApi,
    'onSessionChanged' | 'onPlaybackChanged'
  >]: CanvasMediaWindowApi[K] extends (...args: infer A) => infer R ? (sessionId: string, ...args: A) => R : never
} & Pick<CanvasMediaWindowApi, 'onSessionChanged' | 'onPlaybackChanged'>
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export const canvasMediaIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)
export function parseOpenCanvasMediaWindow(value: unknown): OpenCanvasMediaWindowRequest {
  if (
    !object(value) ||
    Object.keys(value).some(
      (key) =>
        !['workspaceItemId', 'workflowId', 'nodeId', 'source', 'target', 'initialMode', 'initialFrameId'].includes(key),
    ) ||
    !canvasMediaIdentifier(value.workspaceItemId) ||
    !canvasMediaIdentifier(value.workflowId) ||
    !canvasMediaIdentifier(value.nodeId) ||
    (value.initialFrameId !== undefined && !canvasMediaIdentifier(value.initialFrameId)) ||
    !['preview', 'edit'].includes(value.initialMode as string) ||
    !object(value.source) ||
    !object(value.target)
  )
    throw new TypeError('Invalid Canvas media window intent.')
  const keys =
    value.source.kind === 'generation_artifact'
      ? ['kind', 'runId', 'artifactId']
      : value.source.kind === 'image_artifact'
        ? ['kind', 'artifactId']
        : value.source.kind === 'video_task'
          ? ['kind', 'taskId']
          : value.source.kind === 'asset'
            ? ['kind', 'assetId']
            : value.source.kind === 'managed_input'
              ? ['kind', 'inputId']
              : value.source.kind === 'imported_result'
                ? ['kind', 'snapshotId', 'outputId']
                : []
  if (
    !keys.length ||
    Object.keys(value.source).some((key) => !keys.includes(key)) ||
    keys.slice(1).some((key) => !canvasMediaIdentifier((value.source as Record<string, unknown>)[key]))
  )
    throw new TypeError('Invalid Canvas media source identity.')
  const targetKeys =
    value.target.kind === 'derived' ? ['kind'] : value.target.kind === 'existing' ? ['kind', 'nodeId'] : []
  if (
    !targetKeys.length ||
    Object.keys(value.target).some((key) => !targetKeys.includes(key)) ||
    (value.target.kind === 'existing' && !canvasMediaIdentifier(value.target.nodeId))
  )
    throw new TypeError('Invalid Canvas media target identity.')
  return structuredClone(value) as OpenCanvasMediaWindowRequest
}
export function parseCanvasMediaLocalAssetImport(value: unknown): Required<CanvasMediaLocalAssetImportRequest> {
  if (
    !object(value) ||
    Object.keys(value).some((key) => !['assetType', 'allowMultiple'].includes(key)) ||
    !['Image', 'Video', 'Audio'].includes(value.assetType as string) ||
    (value.allowMultiple !== undefined && typeof value.allowMultiple !== 'boolean')
  )
    throw new TypeError('Invalid Canvas media import request.')
  return {
    assetType: value.assetType as Required<CanvasMediaLocalAssetImportRequest>['assetType'],
    allowMultiple: value.allowMultiple === true,
  }
}
