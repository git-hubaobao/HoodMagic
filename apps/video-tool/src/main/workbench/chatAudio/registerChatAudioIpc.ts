import { CHAT_AUDIO_CHANGED, CHAT_AUDIO_IPC, type ChatAudioMethod, type ChatAudioReply, type ChatAudioWireError } from '../../../shared/ipc/chatAudio'
import { canvasGenerationFailureCode } from '../../../shared/ipc/canvasGenerationFailure'
import { chatAudioIdentity } from '../../../shared/workbench/chatAudioValidation'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { ChatAudioService } from './ChatAudioService'
import type { ChatAudioAuxiliaryService } from './ChatAudioAuxiliaryService'
import type { ChatAudioOutputService } from './ChatAudioOutputService'
import { readChatAudioCopyContent } from './ChatAudioClipboard'

type TrustedEvent = Parameters<WorkflowRuntimeSenderTrustPolicy>[0]
type Event = Omit<TrustedEvent, 'senderFrame'> & { senderFrame?: TrustedEvent['senderFrame'] | null }
type Sender = Event['sender'] & { send(channel: string, value: string): void; isDestroyed(): boolean }
export type ChatAudioIpcRegistrar = Readonly<{
  handle(channel: string, listener: (event: Event, value: unknown, ...extra: unknown[]) => Promise<unknown>): void
  removeHandler(channel: string): void
}>
export type ChatAudioIpcServices = Readonly<{ audio(): ChatAudioService; auxiliary(): ChatAudioAuxiliaryService; output(): ChatAudioOutputService; writeClipboardText(text: string): void }>
const definiteRejections = new Set([
  'invalid_chat_audio_request', 'invalid_chat_audio_revision', 'invalid_chat_audio_text', 'invalid_chat_audio_parameters', 'invalid_chat_audio_draft', 'invalid_chat_audio_reference',
  'generation_owner_invalid', 'chat_audio_owner_missing', 'chat_audio_message_missing', 'chat_audio_disabled', 'chat_audio_draft_conflict', 'chat_audio_snapshot_mismatch', 'chat_audio_submission_record_invalid',
  'chat_audio_model_required', 'chat_audio_model_mode_mismatch', 'chat_audio_prompt_too_long', 'chat_audio_reference_changed', 'chat_audio_reference_invalid',
  'chat_audio_helper_unavailable', 'chat_audio_lyrics_input_invalid', 'chat_audio_cover_reference_required', 'chat_audio_cover_changed', 'chat_audio_cover_expired', 'chat_audio_cover_invalid',
  'audio_reference_invalid', 'audio_parameter_invalid', 'audio_parameter_schema_mismatch', 'audio_model_unavailable', 'chat_audio_attempt_active', 'operation_conflict',
])
const observableErrors = new Set([
  ...definiteRejections, 'runtime_closing', 'chat_audio_storage_unavailable', 'chat_audio_artifact_unavailable', 'chat_audio_target_missing', 'canvas_revision_conflict',
  'chat_audio_cover_receipt_unavailable', 'chat_audio_helper_target_changed', 'chat_audio_helper_outcome_unknown', 'chat_audio_helper_cancelled', 'chat_audio_helper_receipt_invalid',
  'chat_audio_submission_record_invalid', 'audio_original_missing', 'audio_original_mismatch', 'audio_output_publication_failed', 'audio_output_receipt_invalid',
  'audio_output_material_conflict', 'audio_output_identity_unconfirmed', 'content_missing', 'content_integrity_failed', 'folder_missing', 'folder_scope_mismatch',
  'export_target_changed', 'unsafe_export_target', 'source_changed', 'submission_unknown', 'revision_conflict',
])
export function chatAudioWireError(error: unknown): ChatAudioWireError {
  const candidate = (error as { code?: unknown } | null)?.code
  const known = typeof candidate === 'string' && (observableErrors.has(candidate) || canvasGenerationFailureCode(candidate))
  const code = known ? candidate as string : error instanceof TypeError ? 'invalid_chat_audio_request' : 'chat_audio_operation_failed'
  // A plain failure is not evidence that a submitted remote operation was rejected.
  // Never send provider error messages, stack traces, paths or secrets over this bridge.
  return { code, retryable: !definiteRejections.has(code), outcome: definiteRejections.has(code) ? 'rejected' : 'unknown' }
}

export function registerChatAudioIpc(registrar: ChatAudioIpcRegistrar, services: ChatAudioIpcServices, trusted: WorkflowRuntimeSenderTrustPolicy): Readonly<{ dispose(): void }> {
  const assertTrusted = (event: Event) => {
    if (event.senderFrame === null || !trusted({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) }))
      throw new Error('Untrusted Chat audio sender.')
  }
  const senders = new Map<number, Sender>()
  let source: ChatAudioService | undefined, unsubscribe: (() => void) | undefined
  const observe = (event: Event) => {
    const audio = services.audio()
    const sender = event.sender as Sender
    for (const [id, previous] of senders) if (previous.isDestroyed()) senders.delete(id)
    senders.set(sender.id, sender)
    if (source !== audio) {
      unsubscribe?.(); source = audio
      unsubscribe = audio.subscribe((workspaceItemId) => {
        for (const [id, target] of senders) {
          if (target.isDestroyed()) { senders.delete(id); continue }
          try { target.send(CHAT_AUDIO_CHANGED, workspaceItemId) } catch { senders.delete(id) }
        }
      })
    }
    return audio
  }
  const bind = <A, R>(action: (input: A) => Promise<R>) => (input: unknown): Promise<R> => action(input as A)
  const actions: Record<ChatAudioMethod, (input: unknown, event: Event) => Promise<unknown>> = {
    listChatTimeline: bind((input: Parameters<ChatAudioService['timeline']>[0]) => services.audio().timeline(input)),
    getChatAudioConfiguration: async (input) => { if (input !== null) throw new TypeError('No arguments expected.'); return services.audio().configuration() },
    getChatAudioDraft: (input) => services.audio().draft(chatAudioIdentity(input)),
    saveChatAudioDraft: bind((input: Parameters<ChatAudioService['saveDraft']>[0]) => services.audio().saveDraft(input)),
    submitChatAudio: bind((input: Parameters<ChatAudioService['submit']>[0]) => services.audio().submit(input)),
    getChatAudioAcceptance: bind((input: Parameters<ChatAudioService['acceptance']>[0]) => services.audio().acceptance(input)),
    listChatAudioMessages: bind((input: Parameters<ChatAudioService['messages']>[0]) => services.audio().messages(input)),
    getChatAudioMessage: bind((input: Parameters<ChatAudioService['message']>[0]) => services.audio().message(input)),
    copyChatAudioMessageContent: async (input, event) => {
      const content = await readChatAudioCopyContent(services.audio(), input)
      // A late read cannot write after the caller has closed or navigated away.
      assertTrusted(event)
      services.writeClipboardText(content)
    },
    getChatAudioRecipe: bind((input: Parameters<ChatAudioService['recipe']>[0]) => services.audio().recipe(input)),
    regenerateChatAudio: bind((input: Parameters<ChatAudioService['regenerate']>[0]) => services.audio().regenerate(input)),
    retryChatAudio: bind((input: Parameters<ChatAudioService['retry']>[0]) => services.audio().retry(input)),
    recoverChatAudioResult: bind((input: Parameters<ChatAudioService['recover']>[0]) => services.audio().recover(input)),
    refreshChatAudioRun: bind((input: Parameters<ChatAudioService['refresh']>[0]) => services.audio().refresh(input)),
    cancelChatAudio: bind((input: Parameters<ChatAudioService['cancel']>[0]) => services.audio().cancel(input)),
    pinChatAudioArtifact: bind((input: Parameters<ChatAudioService['pin']>[0]) => services.audio().pin(input)),
    resumeChatAudioSelection: bind((input: Parameters<ChatAudioService['resume']>[0]) => services.audio().resume(input)),
    exportChatAudioArtifact: bind((input: Parameters<ChatAudioOutputService['export']>[0]) => services.output().export(input)),
    saveChatAudioArtifactToLibrary: bind((input: Parameters<ChatAudioOutputService['saveToLibrary']>[0]) => services.output().saveToLibrary(input)),
    addChatAudioArtifactToCanvas: bind((input: Parameters<ChatAudioOutputService['addToCanvas']>[0]) => services.output().addToCanvas(input)),
    generateChatAudioLyrics: bind((input: Parameters<ChatAudioAuxiliaryService['generateLyrics']>[0]) => services.auxiliary().generateLyrics(input)),
    prepareChatAudioCover: bind((input: Parameters<ChatAudioAuxiliaryService['prepareCover']>[0]) => services.auxiliary().prepareCover(input)),
    cancelChatAudioAuxiliary: bind((input: Parameters<ChatAudioAuxiliaryService['cancel']>[0]) => services.auxiliary().cancel(input)),
  }
  for (const method of Object.keys(CHAT_AUDIO_IPC) as ChatAudioMethod[]) {
    registrar.handle(CHAT_AUDIO_IPC[method], async (event, value, ...extra): Promise<ChatAudioReply<unknown>> => {
      assertTrusted(event)
      if (extra.length || value === undefined) return { ok: false, error: chatAudioWireError(new TypeError('One argument required.')) }
      try { observe(event); return { ok: true, value: await actions[method](value, event) } }
      catch (error) { return { ok: false, error: chatAudioWireError(error) } }
    })
  }
  return { dispose() { unsubscribe?.(); unsubscribe = undefined; source = undefined; senders.clear(); for (const channel of Object.values(CHAT_AUDIO_IPC)) registrar.removeHandler(channel) } }
}
