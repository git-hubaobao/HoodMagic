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
import type { AnnotationSaveReceipt, VideoAnnotationTargetSaveRequest } from './videoAnnotation'

export type ChatMediaSource =
  | { kind: 'image_artifact'; artifactId: string }
  | { kind: 'video_task'; taskId: string }
  | { kind: 'generation_artifact'; runId: string; artifactId: string }
  | { kind: 'asset'; assetId: string }

export type ChatMediaOperationDraft = {
  officialRegistrations?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['officialRegistrations']>
  providerResources?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['providerResources']>
  bailian?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['bailian']>
  kling?: NonNullable<import('@hoodmagic/video-core').VideoOperationParameters['kling']>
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

export type ChatMediaWindowDraft =
  | { kind: 'video'; operationDraft: ChatMediaOperationDraft }
  | {
      kind: 'image'
      modelConfigId: string
      prompt: string
      size: string
      quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      outputFormat: 'png' | 'jpeg' | 'webp'
      mask?: { base64: string; mimeType: 'image/png' }
    }

export type ChatMediaSubmission = {
  status: 'idle' | 'submitting' | 'accepted' | 'acceptance_unknown' | 'failed'
  taskId?: string
  error?: string
}
export type ChatMediaWindowSession = {
  sessionId: string
  workspaceItemId: string
  source: ChatMediaSource
  kind: 'image' | 'video'
  primarySource?: VideoPrimarySourceIdentity | undefined
  mediaUrl: string
  title: string
  width?: number | undefined
  height?: number | undefined
  durationSeconds?: number | undefined
  initialFrameId?: string | undefined
  frameSelectionRevision?: number | undefined
  mode: 'preview' | 'edit'
  theme: 'dark' | 'light'
  language: 'zh' | 'en'
  models: readonly RendererGenerationRuntimeModelDto[]
  originalModelConfigId?: string | undefined
  availability: 'available' | 'missing' | 'local_save_failed'
  draft?: ChatMediaWindowDraft | undefined
  /** Legacy journals without a draft counter are revision zero. */
  draftRevision: number
  submission?: ChatMediaSubmission | undefined
  /** Saving a new revision is distinct from repeating an already accepted command. */
  draftMatchesSubmission?: boolean
  /** The saved authored draft is retained, but the recovered original changed. */
  savedDraftSourceChanged?: boolean
}
export type ChatMediaPlayback = { playerId: string; webContentsId: number }
/** Same callable shape as the reusable editor, without group/path/upload fields. Main requires an explicit type. */
export type ChatMediaLocalAssetImportRequest = Pick<ImportLocalAssetsRequest, 'assetType' | 'allowMultiple'>
export const CHAT_MEDIA_WINDOW_CHANNELS = {
  open: 'hoodmagic:chat-media:open',
  read: 'hoodmagic:chat-media:read',
  mode: 'hoodmagic:chat-media:mode',
  save: 'hoodmagic:chat-media:save',
  download: 'hoodmagic:chat-media:download',
  submit: 'hoodmagic:chat-media:submit',
  close: 'hoodmagic:chat-media:close',
  changed: 'hoodmagic:chat-media:changed',
  playback: 'hoodmagic:chat-media:playback',
  playbackChanged: 'hoodmagic:chat-media:playback-changed',
  capture: 'hoodmagic:chat-media:annotation-capture',
  loadAnnotation: 'hoodmagic:chat-media:annotation-load',
  saveAnnotation: 'hoodmagic:chat-media:annotation-save',
  listAssets: 'hoodmagic:chat-media:list-assets',
  importDocument: 'hoodmagic:chat-media:import-document',
  importAssets: 'hoodmagic:chat-media:import-local-assets',
  projectAnnotation: 'hoodmagic:chat-media:annotation-project',
  saveAnnotationTarget: 'hoodmagic:chat-media:annotation-save-target',
  readOperationDraft: 'hoodmagic:chat-media:operation-draft-read',
  writeOperationDraft: 'hoodmagic:chat-media:operation-draft-write',
  saveOperationAnnotation: 'hoodmagic:chat-media:operation-annotation-save',
  operationDraftChanged: 'hoodmagic:chat-media:operation-draft-changed',
  draftChanged: 'hoodmagic:chat-media:draft-changed',
} as const
export type OpenChatMediaWindowRequest = {
  workspaceItemId: string
  source: ChatMediaSource
  initialMode: 'preview' | 'edit'
  /** Display-only focus hint; excluded from journal/source identity. */
  initialFrameId?: string
}
export type ChatMediaWindowMainApi = {
  chatMediaSessions: ChatMediaSessionsApi
  readChatVideoOperationDraft(
    request: import('./videoAnnotation').ChatVideoOperationDraftReadRequest,
  ): Promise<import('./videoAnnotation').ChatVideoOperationDraftSnapshot>
  writeChatVideoOperationDraft(
    request: import('./videoAnnotation').ChatVideoOperationDraftWriteRequest,
  ): Promise<import('./videoAnnotation').ChatVideoOperationDraftSnapshot>
  saveChatVideoAnnotationTarget(
    request: import('./videoAnnotation').ChatVideoOperationDraftIdentity & VideoAnnotationTargetSaveRequest,
  ): Promise<AnnotationSaveReceipt>
  onChatVideoOperationDraftChanged(
    callback: (event: import('./videoAnnotation').ChatVideoOperationDraftChanged) => void,
  ): () => void
  openChatMediaWindow(request: OpenChatMediaWindowRequest): Promise<{ sessionId: string }>
  notifyChatMediaPlayback(request: { playerId: string; playing: boolean }): Promise<void>
  onChatMediaPlayback(callback: (event: ChatMediaPlayback) => void): () => void
}
export type ChatMediaWindowApi = {
  readSession(): Promise<ChatMediaWindowSession>
  setMode(request: { mode: 'preview' | 'edit' }): Promise<ChatMediaWindowSession>
  saveDraft(request: { draft: ChatMediaWindowDraft; expectedDraftRevision?: number }): Promise<ChatMediaWindowSession>
  download(): Promise<{ cancelled: boolean }>
  submit(request: {
    commandId: string
    draft: ChatMediaWindowDraft
    expectedDraftRevision?: number
  }): Promise<ChatMediaSubmission>
  close(): Promise<void>
  onSessionChanged(callback: (session: ChatMediaWindowSession) => void): () => void
  notifyPlayback(request: { playerId: string; playing: boolean }): Promise<void>
  onPlaybackChanged(callback: (event: ChatMediaPlayback) => void): () => void
  captureVideoAnnotationFrame(request: {
    source: VideoPrimarySourceIdentity
    timestamp: number
  }): Promise<VideoAnnotationFrame>
  loadVideoAnnotationDocument(reference: VideoAnnotationDocumentRef): Promise<VideoAnnotationDocument>
  saveVideoAnnotationDocument(request: VideoAnnotationSaveRequest): Promise<VideoAnnotationDocumentRef>
  projectVideoAnnotationDocument(
    reference: VideoAnnotationDocumentRef,
  ): Promise<readonly import('@hoodmagic/video-core').VideoAnnotationMaterialProjection[]>
  saveVideoAnnotationTarget(request: VideoAnnotationTargetSaveRequest): Promise<AnnotationSaveReceipt>
  listAssets(): Promise<readonly AssetItem[]>
  importVideoDocument(): Promise<{ cancelled: boolean; document?: { assetId: string; name: string } }>
  importLocalAssets(request?: ChatMediaLocalAssetImportRequest): Promise<LocalAssetImportResult>
  markDraftChanged(request: { dirty: boolean }): Promise<void>
}

/** Main-window bridge. Session authority is always explicit, never inferred from a window role. */
export type ChatMediaSessionsApi = {
  [K in Exclude<keyof ChatMediaWindowApi, 'onSessionChanged' | 'onPlaybackChanged'>]: ChatMediaWindowApi[K] extends (
    ...args: infer A
  ) => infer R
    ? (sessionId: string, ...args: A) => R
    : never
} & Pick<ChatMediaWindowApi, 'onSessionChanged' | 'onPlaybackChanged'>

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
export const mediaWindowIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)
export function parseChatMediaLocalAssetImport(value: unknown): Required<ChatMediaLocalAssetImportRequest> {
  if (
    !object(value) ||
    !Object.hasOwn(value, 'assetType') ||
    Object.keys(value).some((key) => !['assetType', 'allowMultiple'].includes(key)) ||
    !['Image', 'Video', 'Audio'].includes(value.assetType as string) ||
    (Object.hasOwn(value, 'allowMultiple') && typeof value.allowMultiple !== 'boolean')
  ) {
    throw new TypeError('Invalid media window import request.')
  }
  return {
    assetType: value.assetType as Required<ChatMediaLocalAssetImportRequest>['assetType'],
    allowMultiple: value.allowMultiple === true,
  }
}
export function parseOpenChatMediaWindow(value: unknown): OpenChatMediaWindowRequest {
  if (
    !object(value) ||
    Object.keys(value).some((key) => !['workspaceItemId', 'source', 'initialMode', 'initialFrameId'].includes(key)) ||
    !mediaWindowIdentifier(value.workspaceItemId) ||
    (value.initialFrameId !== undefined && !mediaWindowIdentifier(value.initialFrameId)) ||
    (value.initialMode !== 'preview' && value.initialMode !== 'edit') ||
    !object(value.source)
  )
    throw new TypeError('Invalid Chat media window intent.')
  const source = value.source
  const keys =
    source.kind === 'video_task'
      ? ['kind', 'taskId']
      : source.kind === 'image_artifact'
        ? ['kind', 'artifactId']
        : source.kind === 'generation_artifact'
          ? ['kind', 'runId', 'artifactId']
          : source.kind === 'asset'
            ? ['kind', 'assetId']
            : []
  if (
    !keys.length ||
    Object.keys(source).length !== keys.length ||
    Object.keys(source).some((key) => !keys.includes(key)) ||
    keys.slice(1).some((key) => !mediaWindowIdentifier(source[key]))
  )
    throw new TypeError('Invalid Chat media source identity.')
  const canonical: ChatMediaSource =
    source.kind === 'video_task'
      ? { kind: 'video_task', taskId: source.taskId as string }
      : source.kind === 'image_artifact'
        ? { kind: 'image_artifact', artifactId: source.artifactId as string }
        : source.kind === 'asset'
          ? { kind: 'asset', assetId: source.assetId as string }
          : { kind: 'generation_artifact', runId: source.runId as string, artifactId: source.artifactId as string }
  return {
    workspaceItemId: value.workspaceItemId,
    source: canonical,
    initialMode: value.initialMode,
    ...(value.initialFrameId !== undefined ? { initialFrameId: value.initialFrameId as string } : {}),
  }
}
