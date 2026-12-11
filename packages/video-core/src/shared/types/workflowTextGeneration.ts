export type WorkflowTextImageAttachment = Readonly<{
  kind: 'image'
  inputId: string
  contentHash: string
  contentIdentity: string
  /** Sanitized display name retained for the Composer attachment chip. */
  name?: string
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  width: number
  height: number
  sizeBytes: number
}>

export type WorkflowTextMarkdownAttachment = Readonly<{
  kind: 'markdown'
  inputId: string
  contentHash: string
  contentIdentity: string
  name: string
  sizeBytes: number
  characterCount: number
}>

/** Main-owned original document identity; extracted text and PDF page bytes stay in Main. */
export type WorkflowTextDocumentAttachment = Readonly<{
  kind: 'document'
  inputId: string
  contentHash: string
  contentIdentity: string
  name: string
  format: 'txt' | 'md' | 'markdown' | 'doc' | 'docx' | 'pdf' | 'xlsx' | 'csv' | 'tsv'
  mimeType: string
  sizeBytes: number
  characterCount: number
  processing: 'text-extraction' | 'pdf-pages'
  pageCount?: number
}>

export type WorkflowTextVideoProcessing = Readonly<{
  mode: 'frame-analysis' | 'native'
  startSeconds: number
  endSeconds: number
  maxFrames: number
}>

export type WorkflowTextVideoAttachment = Readonly<{
  kind: 'video'
  inputId: string
  contentHash: string
  contentIdentity: string
  name: string
  mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime'
  sizeBytes: number
  durationSeconds: number
  width?: number
  height?: number
  /** An explicit visual-only sampling instruction; it never implies audio understanding. */
  processing: WorkflowTextVideoProcessing
}>

export type WorkflowTextAudioAttachment = Readonly<{
  kind: 'audio'
  inputId: string
  contentHash: string
  contentIdentity: string
  name: string
  mimeType: string
  sizeBytes: number
  durationSeconds?: number
  processing: WorkflowTextAudioProcessing
}>

export type WorkflowTextGenerationAttachment =
  | WorkflowTextImageAttachment
  | WorkflowTextMarkdownAttachment
  | WorkflowTextDocumentAttachment
  | WorkflowTextVideoAttachment
  | WorkflowTextAudioAttachment

/** A visible, explicit service choice; never inferred from a text model name. */
export type WorkflowTextAudioProcessing = Readonly<{
  mode: 'transcription-required' | 'native'
  transcriptionModelConfigId?: string
}>

/**
 * Bounds for Text-generation context retained in the durable workflow.
 * Provider capabilities may apply narrower limits, but no layer may widen these.
 */
export const textGenerationInputLimits = Object.freeze({
  maxAttachments: 16,
  maxMarkdownAttachments: 4,
  maxMarkdownBytes: 1_000_000,
  maxMarkdownCharacters: 1_000_000,
  maxDocumentBytes: 30 * 1024 * 1024,
  maxDocumentCharacters: 300_000,
  maxPdfPages: 16,
  maxTotalInputCharacters: 1_000_000,
  maxVideoFrames: 8,
  maxVideoBytes: 200 * 1024 * 1024,
  maxAudioBytes: 50 * 1024 * 1024,
  maxMediaDurationSeconds: 3600,
  maxVideoSampleSeconds: 120,
  maxVideoReferences: 4,
})

/** Structural node base keeps this focused Text-domain module independent of the aggregate workflow union. */
type WorkflowTextGenerationNodeBase = {
  id: string
  position: { x: number; y: number }
  groupId?: string
  importedSelection?: import('./workflowImportedResults').WorkflowImportedSelection
}

export type WorkflowTextGenerationNode = WorkflowTextGenerationNodeBase & {
  type: 'text_generation'
  data: WorkflowGenerationNodeLabelData & {
    /** Legacy generation instruction retained while local workflows migrate. */
    prompt: string
    /** Editable node body; downstream generation uses the selected text Artifact instead. */
    documentText?: string
    /** Main-owned instance and semantic body version; layout saves do not advance it. */
    documentGuard?: Readonly<{
      instanceId: string
      bodyRevision: number
      appliedGeneration?: Readonly<{ runId: string; artifactId: string }>
    }>
    /** Instruction submitted to the configured language model. */
    generationPrompt?: string
    /** When true, a non-empty node body is included in the next LLM input snapshot. */
    includeDocumentContext?: boolean
    /** Explicit opaque reference to an account-scoped remote context; never an upstream conversation ID. */
    remoteConversationReceipt?: string
    /** Main-owned input descriptors only; external paths and payload bytes are never persisted in the workflow. */
    attachments?: readonly WorkflowTextGenerationAttachment[]
    /** Shared sampling instruction for graph video references. Main resolves original duration. */
    videoContextProcessing?: WorkflowTextVideoProcessing
    audioContextProcessing?: WorkflowTextAudioProcessing
    /** Main-owned runtime identity for all newly created text generation nodes. */
    modelConfigId?: string
    /** Legacy display and one-time migration key. It is not an execution identity. */
    providerId: string
    /** Legacy display and one-time migration key. It is not an execution identity. */
    model: string
    temperature: number
    maxTokens: number
    output?: string
  }
}
import type { WorkflowGenerationNodeLabelData } from './workflowGenerationNodeLabel'
