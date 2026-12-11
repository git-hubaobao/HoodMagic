import { CHAT_AUDIO_CHANGED, CHAT_AUDIO_IPC, ChatAudioClientError, type ChatAudioReply } from '../shared/ipc/chatAudio'
import type { ChatAudioApi } from '../shared/workbench/chatAudio'

type Ipc = Readonly<{ invoke(channel: string, value: unknown): Promise<unknown>; on(channel: string, listener: (...args: any[]) => void): unknown; removeListener(channel: string, listener: (...args: any[]) => void): unknown }>
export function createChatAudioApi(ipc: Ipc): ChatAudioApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(channel, value) as ChatAudioReply<T>
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw new ChatAudioClientError({ code: 'chat_audio_reply_invalid', retryable: true, outcome: 'unknown' })
    if (!reply.ok) {
      const error = reply.error
      if (!error || typeof error.code !== 'string' || !/^[a-z][a-z0-9_]{0,95}$/u.test(error.code) || typeof error.retryable !== 'boolean' || error.outcome !== 'rejected' && error.outcome !== 'unknown') throw new ChatAudioClientError({ code: 'chat_audio_reply_invalid', retryable: true, outcome: 'unknown' })
      throw new ChatAudioClientError(error)
    }
    return reply.value
  }
  return Object.freeze<ChatAudioApi>({
    listChatTimeline: (input) => invoke(CHAT_AUDIO_IPC.listChatTimeline, input),
    getChatAudioConfiguration: () => invoke(CHAT_AUDIO_IPC.getChatAudioConfiguration, null),
    getChatAudioDraft: (input) => invoke(CHAT_AUDIO_IPC.getChatAudioDraft, input),
    saveChatAudioDraft: (input) => invoke(CHAT_AUDIO_IPC.saveChatAudioDraft, input),
    submitChatAudio: (input) => invoke(CHAT_AUDIO_IPC.submitChatAudio, input),
    getChatAudioAcceptance: (input) => invoke(CHAT_AUDIO_IPC.getChatAudioAcceptance, input),
    listChatAudioMessages: (input) => invoke(CHAT_AUDIO_IPC.listChatAudioMessages, input),
    getChatAudioMessage: (input) => invoke(CHAT_AUDIO_IPC.getChatAudioMessage, input),
    copyChatAudioMessageContent: (input) => invoke(CHAT_AUDIO_IPC.copyChatAudioMessageContent, input),
    getChatAudioRecipe: (input) => invoke(CHAT_AUDIO_IPC.getChatAudioRecipe, input),
    regenerateChatAudio: (input) => invoke(CHAT_AUDIO_IPC.regenerateChatAudio, input),
    retryChatAudio: (input) => invoke(CHAT_AUDIO_IPC.retryChatAudio, input),
    recoverChatAudioResult: (input) => invoke(CHAT_AUDIO_IPC.recoverChatAudioResult, input),
    refreshChatAudioRun: (input) => invoke(CHAT_AUDIO_IPC.refreshChatAudioRun, input),
    cancelChatAudio: (input) => invoke(CHAT_AUDIO_IPC.cancelChatAudio, input),
    pinChatAudioArtifact: (input) => invoke(CHAT_AUDIO_IPC.pinChatAudioArtifact, input),
    resumeChatAudioSelection: (input) => invoke(CHAT_AUDIO_IPC.resumeChatAudioSelection, input),
    exportChatAudioArtifact: (input) => invoke(CHAT_AUDIO_IPC.exportChatAudioArtifact, input),
    saveChatAudioArtifactToLibrary: (input) => invoke(CHAT_AUDIO_IPC.saveChatAudioArtifactToLibrary, input),
    addChatAudioArtifactToCanvas: (input) => invoke(CHAT_AUDIO_IPC.addChatAudioArtifactToCanvas, input),
    generateChatAudioLyrics: (input) => invoke(CHAT_AUDIO_IPC.generateChatAudioLyrics, input),
    prepareChatAudioCover: (input) => invoke(CHAT_AUDIO_IPC.prepareChatAudioCover, input),
    cancelChatAudioAuxiliary: (input) => invoke(CHAT_AUDIO_IPC.cancelChatAudioAuxiliary, input),
    onChatAudioChanged: (callback) => {
      if (typeof callback !== 'function') throw new TypeError('An audio change callback is required.')
      let live = true
      const receive = (_event: unknown, owner: unknown) => { if (live && typeof owner === 'string' && owner.length <= 256 && !/[\u0000-\u001f]/u.test(owner)) callback(owner) }
      ipc.on(CHAT_AUDIO_CHANGED, receive)
      return () => { if (live) { live = false; ipc.removeListener(CHAT_AUDIO_CHANGED, receive) } }
    },
  })
}
