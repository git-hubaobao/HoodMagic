import type {
  VideoAnnotationCaptureRequest,
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationFrame,
  VideoAnnotationMaterialProjection,
  VideoAnnotationPrompt,
  VideoAnnotationSaveRequest,
  VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'

export type VideoAnnotationApi = {
  /** Renderer owner adapter extension; never registered as a standalone privileged IPC endpoint. */
  saveVideoAnnotationSnapshot?(
    request: VideoAnnotationSaveRequest,
    snapshot: { prompt: string; annotationPrompt: VideoAnnotationPrompt },
  ): Promise<VideoAnnotationDocumentRef>
  captureVideoAnnotationFrame(request: VideoAnnotationCaptureRequest): Promise<VideoAnnotationFrame>
  loadVideoAnnotationDocument(reference: VideoAnnotationDocumentRef): Promise<VideoAnnotationDocument>
  saveVideoAnnotationDocument(request: VideoAnnotationSaveRequest): Promise<VideoAnnotationDocumentRef>
  projectVideoAnnotationDocument(
    reference: VideoAnnotationDocumentRef,
  ): Promise<readonly VideoAnnotationMaterialProjection[]>
}

/** Success means local materials and the fixed business target are durable. */
export type AnnotationSaveReceipt = {
  operationId: string
  document: VideoAnnotationDocumentRef
  materials: readonly VideoAnnotationMaterialProjection[]
  targetRevision: number
  targetNodeId?: string
  prompt?: string
  annotationPrompt?: VideoAnnotationPrompt
}
export type VideoAnnotationTargetSaveRequest = {
  operationId: string
  expectedAnnotationDocument?: VideoAnnotationDocumentRef
  annotation: VideoAnnotationSaveRequest
  prompt?: string
  annotationPrompt?: VideoAnnotationPrompt
  expectedPrompt?: string
  expectedAnnotationPrompt?: VideoAnnotationPrompt
}
export type CanvasVideoAnnotationTargetSaveRequest = VideoAnnotationTargetSaveRequest & { saveAsNew?: boolean }
export type ChatVideoOperationDraftIdentity = { workspaceItemId: string; source: VideoPrimarySourceIdentity }
export type ChatVideoOperationDraftSnapshot = {
  revision: number
  draft?: import('./chatMediaWindow').ChatMediaOperationDraft
  materials: readonly VideoAnnotationMaterialProjection[]
}
export type ChatVideoOperationDraftWriteRequest = ChatVideoOperationDraftIdentity & {
  operationId: string
  expectedRevision: number
  draft: import('./chatMediaWindow').ChatMediaOperationDraft
  migrateIfEmpty?: boolean
  activate?: boolean
}
export type ChatVideoOperationDraftReadRequest = { workspaceItemId: string; source?: VideoPrimarySourceIdentity }
export type ChatVideoOperationDraftChanged = ChatVideoOperationDraftIdentity & {
  revision: number
  receipt?: AnnotationSaveReceipt
}
export type SaveCanvasVideoAnnotationTargetRequest = VideoAnnotationTargetSaveRequest & {
  workflowId: string
  nodeId: string
  source: VideoPrimarySourceIdentity
}

export type CanvasVideoAnnotationSavedEvent = {
  receipt: AnnotationSaveReceipt
  beforeWorkflow: import('@hoodmagic/video-core').WorkflowDocument
  workflow: import('@hoodmagic/video-core').WorkflowDocument
}
