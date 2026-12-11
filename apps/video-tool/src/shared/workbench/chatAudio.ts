import type { GenerationArtifact, GenerationExecutionScope, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { AudioModelParameterSchemaProjection } from '../ipc/audioParameterSchema'
import type { AudioGenerationNodeViewDto } from '../ipc/audioGeneration'

export type ChatTimelineEntry = Readonly<{ kind: 'image' | 'video' | 'audio'; id: string; createdAt: string; legacyDeleted?: boolean }>
export type ChatTimelineQuery = Readonly<{ workspaceItemId: string; cursor?: string; limit?: number }>
export type ChatTimelinePage = Readonly<{ workspaceItemId: string; items: readonly ChatTimelineEntry[]; total: number; hasMore: boolean; nextCursor?: string }>
export type ChatAudioMode = 'speech' | 'music' | 'video_to_sound' | 'text_to_sound'
export type ChatAudioParameterState = Readonly<{ schemaId: string; values: Readonly<Record<string, boolean | number | string>> }>
export type ChatAudioReferenceSelection = Readonly<{ entryId: string; placementId: string; expectedRevision: number }>
/** A standalone Chat draft: there is no workflow/node document or Canvas graph hidden in it. */
export type ChatAudioModeDraft = Readonly<{
  prompt: string
  modelConfigId: string | null
  parameterState?: ChatAudioParameterState
  references: readonly ChatAudioReferenceSelection[]
  lyrics: string
  instrumental: boolean
  musicInputMode: 'description' | 'lyrics' | 'auto_lyrics'
  speechInstruction: string
}>
export type ChatAudioDraft = Readonly<{ version: 1 | 2; mode: ChatAudioMode; speech: ChatAudioModeDraft; music: ChatAudioModeDraft; video_to_sound: ChatAudioModeDraft; text_to_sound: ChatAudioModeDraft }>
export type ChatAudioDraftRecord = Readonly<{ workspaceItemId: string; revision: number; updatedAt: string; draft: ChatAudioDraft }>
export type ChatAudioScopeState = Readonly<{ scope: Extract<GenerationExecutionScope, { kind: 'canvas' | 'chat' }>; draft: ChatAudioDraftRecord }>
export type ChatAudioDraftSaveRequest = Readonly<{ operationId: string; workspaceItemId: string; expectedRevision: number; draft: ChatAudioDraft }>
export type ChatAudioSubmitRequest = Readonly<{ commandId: string; workspaceItemId: string; expectedDraftRevision: number; coverPreparationOperationId?: string }>
export type ChatAudioAccepted = Readonly<{ workspaceItemId: string; messageId: string; acceptedDraftRevision: number; run: GenerationRun }>
export type ChatAudioMessage = Readonly<{
  id: string; workspaceItemId: string; executionScopeId: string; firstRunId: string; revision: number
  mode: ChatAudioMode; prompt: string; lyrics: string; createdAt: string; updatedAt: string; deletedAt?: string
  attemptCount: number; latestRunId: string
}>
export type ChatAudioMessageView = Readonly<{ message: ChatAudioMessage; generation: AudioGenerationNodeViewDto; nextAttemptCursor?: string }>
export type ChatAudioPageQuery = Readonly<{ workspaceItemId: string; trash?: boolean; cursor?: string; limit?: number }>
export type ChatAudioMessagePage = Readonly<{ workspaceItemId: string; items: readonly ChatAudioMessageView[]; total: number; nextCursor?: string }>
export type ChatAudioMessageTarget = Readonly<{ workspaceItemId: string; messageId: string }>
export type ChatAudioCopyRequest = ChatAudioMessageTarget &
  Readonly<{ kind: 'prompt' } | { kind: 'lyrics'; runId: string }>
export type ChatAudioRunTarget = ChatAudioMessageTarget & Readonly<{ runId: string }>
export type ChatAudioArtifactTarget = ChatAudioRunTarget & Readonly<{ artifactId: string }>
export type ChatAudioArtifactToCanvasRequest = ChatAudioArtifactTarget & Readonly<{ operationId: string; targetWorkspaceItemId: string; expectedGraphRevision: number }>
export type ChatAudioModel = Readonly<{
  id: string; name: string; providerConnectionId: string; upstreamModel: string; mode: ChatAudioMode
  parameters: AudioModelParameterSchemaProjection; maxInputChars: number
  references: Readonly<{ acceptedMedia: readonly ('audio' | 'image' | 'video')[]; maxAudio: number; maxImage: number; maxVideo?: number; maxTotal: number; allowsMixed: boolean }>
  supportsLyrics: boolean; supportsLyricsGeneration: boolean; supportsCoverPreparation: boolean; requiresCoverPreparation: boolean; supportsVoiceClone: boolean; supportsVoiceDesign?: boolean; canListVoices?: boolean
  creation?: Readonly<{ promptMax: number; promptMin: number; lyricsMax: number; lyricsMin: number; hanLyricsMax?: number; musicInputModes: readonly ChatAudioModeDraft['musicInputMode'][]; supportsInstrumental: boolean; supportsSpeechInstruction: boolean; vocalLyricsRequired: boolean }>
}>
export type ChatAudioConfiguration = Readonly<{ enabled: boolean; models: readonly ChatAudioModel[] }>
export type ChatAudioCommandRecord = Readonly<{ runId: string; messageId: string; executionScopeId: string; ownerWorkspaceItemId: string; acceptedDraftRevision: number }>
export type ChatAudioAuxiliaryRequest = Readonly<{ operationId: string; workspaceItemId: string; expectedDraftRevision: number }>
export type ChatAudioLyricsResult = Readonly<{ operationId: string; workspaceItemId: string; draftRevision: number; lyrics: string }>
export type ChatAudioCoverResult = Readonly<{ operationId: string; workspaceItemId: string; draftRevision: number; state: 'ready'; lyrics?: string }>
export type ChatAudioRecipe = Readonly<{ mode: ChatAudioMode; draft: ChatAudioModeDraft; unavailableReferenceCount: number }>
export type ChatAudioApi = Readonly<{
  listChatTimeline(query: ChatTimelineQuery): Promise<ChatTimelinePage>
  getChatAudioConfiguration(): Promise<ChatAudioConfiguration>
  getChatAudioDraft(workspaceItemId: string): Promise<ChatAudioDraftRecord>
  saveChatAudioDraft(request: ChatAudioDraftSaveRequest): Promise<ChatAudioDraftRecord>
  submitChatAudio(request: ChatAudioSubmitRequest): Promise<ChatAudioAccepted>
  getChatAudioAcceptance(request: { workspaceItemId: string; commandId: string }): Promise<ChatAudioAccepted | undefined>
  listChatAudioMessages(query: ChatAudioPageQuery): Promise<ChatAudioMessagePage>
  getChatAudioMessage(request: ChatAudioMessageTarget & { cursor?: string; runId?: string }): Promise<ChatAudioMessageView>
  copyChatAudioMessageContent(request: ChatAudioCopyRequest): Promise<void>
  getChatAudioRecipe(request: ChatAudioRunTarget): Promise<ChatAudioRecipe>
  regenerateChatAudio(request: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted>
  retryChatAudio(request: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted>
  recoverChatAudioResult(request: ChatAudioRunTarget & { commandId: string }): Promise<ChatAudioAccepted>
  refreshChatAudioRun(request: ChatAudioRunTarget): Promise<GenerationRun>
  cancelChatAudio(request: ChatAudioRunTarget & { commandId: string }): Promise<GenerationRun>
  pinChatAudioArtifact(request: ChatAudioArtifactTarget & { commandId: string; expectedSelectionRevision: number }): Promise<GenerationSelection>
  resumeChatAudioSelection(request: ChatAudioMessageTarget & { commandId: string; expectedSelectionRevision: number }): Promise<GenerationSelection>
  exportChatAudioArtifact(request: ChatAudioArtifactTarget): Promise<{ cancelled: boolean }>
  saveChatAudioArtifactToLibrary(request: ChatAudioArtifactTarget & { operationId: string; title: string; folderId: string | null }): Promise<{ entryId: string }>
  addChatAudioArtifactToCanvas(request: ChatAudioArtifactToCanvasRequest): Promise<{ workspaceItemId: string; nodeId: string }>
  generateChatAudioLyrics(request: ChatAudioAuxiliaryRequest): Promise<ChatAudioLyricsResult>
  prepareChatAudioCover(request: ChatAudioAuxiliaryRequest): Promise<ChatAudioCoverResult>
  cancelChatAudioAuxiliary(request: { operationId: string; workspaceItemId: string }): Promise<void>
  onChatAudioChanged(callback: (workspaceItemId: string) => void): () => void
}>
export type ChatAudioOutput = Readonly<{ artifact: GenerationArtifact; run: GenerationRun }>
