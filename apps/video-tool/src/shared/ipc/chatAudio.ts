import type { ChatAudioApi } from '../workbench/chatAudio'

export type ChatAudioMethod = Exclude<keyof ChatAudioApi, 'onChatAudioChanged'>
export const CHAT_AUDIO_IPC = Object.freeze({
  listChatTimeline: 'hoodmagic:chat:timeline',
  getChatAudioConfiguration: 'hoodmagic:chat-audio:configuration',
  getChatAudioDraft: 'hoodmagic:chat-audio:draft',
  saveChatAudioDraft: 'hoodmagic:chat-audio:save-draft',
  submitChatAudio: 'hoodmagic:chat-audio:submit',
  getChatAudioAcceptance: 'hoodmagic:chat-audio:acceptance',
  listChatAudioMessages: 'hoodmagic:chat-audio:messages',
  getChatAudioMessage: 'hoodmagic:chat-audio:message',
  copyChatAudioMessageContent: 'hoodmagic:chat-audio:copy-message',
  getChatAudioRecipe: 'hoodmagic:chat-audio:recipe',
  regenerateChatAudio: 'hoodmagic:chat-audio:regenerate',
  retryChatAudio: 'hoodmagic:chat-audio:retry',
  recoverChatAudioResult: 'hoodmagic:chat-audio:recover',
  refreshChatAudioRun: 'hoodmagic:chat-audio:refresh',
  cancelChatAudio: 'hoodmagic:chat-audio:cancel',
  pinChatAudioArtifact: 'hoodmagic:chat-audio:pin',
  resumeChatAudioSelection: 'hoodmagic:chat-audio:resume-selection',
  exportChatAudioArtifact: 'hoodmagic:chat-audio:export',
  saveChatAudioArtifactToLibrary: 'hoodmagic:chat-audio:save-library',
  addChatAudioArtifactToCanvas: 'hoodmagic:chat-audio:add-canvas',
  generateChatAudioLyrics: 'hoodmagic:chat-audio:lyrics',
  prepareChatAudioCover: 'hoodmagic:chat-audio:cover',
  cancelChatAudioAuxiliary: 'hoodmagic:chat-audio:cancel-helper',
} satisfies Record<ChatAudioMethod, string>)
export const CHAT_AUDIO_CHANGED = 'hoodmagic:chat-audio:changed'
export type ChatAudioWireError = Readonly<{ code: string; retryable: boolean; outcome: 'rejected' | 'unknown' }>
export type ChatAudioReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: ChatAudioWireError }>

/** A service error is separate from an IPC transport rejection with an unknown outcome. */
export class ChatAudioClientError extends Error {
  readonly code: string
  readonly retryable: boolean
  readonly outcome: 'rejected' | 'unknown'
  constructor(error: ChatAudioWireError) {
    super(`HOODMAGIC_CHAT_AUDIO:${error.code}:${error.outcome}:${error.retryable ? 'retry' : 'terminal'}`)
    this.name = 'ChatAudioClientError'
    this.code = error.code; this.retryable = error.retryable; this.outcome = error.outcome
  }
}

/** contextBridge preserves Error.message, not custom fields or class prototypes. */
export function readChatAudioFailure(value: unknown): ChatAudioWireError | undefined {
  const message = value && typeof value === 'object' && 'message' in value ? value.message : undefined
  if (typeof message !== 'string' || message.length > 8192) return undefined
  const match = /HOODMAGIC_CHAT_AUDIO:([a-z][a-z0-9_]{0,95}):(rejected|unknown):(retry|terminal)(?:$|[^a-z])/u.exec(message)
  return match ? { code: match[1]!, outcome: match[2] as 'rejected' | 'unknown', retryable: match[3] === 'retry' } : undefined
}
