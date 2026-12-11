import { CHAT_MEDIA_WINDOW_CHANNELS as C, type ChatMediaSessionsApi, type ChatMediaWindowMainApi } from '../shared/ipc/chatMediaWindow'
type Transport = { invoke(channel: string, ...args: unknown[]): Promise<any>; on(channel: string, listener: (event: unknown, value: any) => void): unknown; removeListener(channel: string, listener: (event: unknown, value: any) => void): unknown }
function subscribe<T>(ipc: Transport, channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => callback(value)
  ipc.on(channel, listener)
  return () => { ipc.removeListener(channel, listener) }
}
export function createChatMediaWindowMainApi(ipc: Transport): ChatMediaWindowMainApi {
  return {
    chatMediaSessions: createChatMediaSessionsApi(ipc),
    readChatVideoOperationDraft: value => ipc.invoke(C.readOperationDraft, value),
    writeChatVideoOperationDraft: value => ipc.invoke(C.writeOperationDraft, value),
    saveChatVideoAnnotationTarget: value => ipc.invoke(C.saveOperationAnnotation, value),
    onChatVideoOperationDraftChanged: callback => subscribe(ipc, C.operationDraftChanged, callback),
    openChatMediaWindow: value => ipc.invoke(C.open, value),
    notifyChatMediaPlayback: value => ipc.invoke(C.playback, value),
    onChatMediaPlayback: callback => subscribe(ipc, C.playbackChanged, callback),
  }
}
export function createChatMediaSessionsApi(ipc: Transport): ChatMediaSessionsApi {
  return {
    projectVideoAnnotationDocument: (sessionId, value) => ipc.invoke(C.projectAnnotation, sessionId, value),
    saveVideoAnnotationTarget: (sessionId, value) => ipc.invoke(C.saveAnnotationTarget, sessionId, value),
    readSession: sessionId => ipc.invoke(C.read, sessionId),
    setMode: (sessionId, value) => ipc.invoke(C.mode, sessionId, value),
    saveDraft: (sessionId, value) => ipc.invoke(C.save, sessionId, value),
    download: sessionId => ipc.invoke(C.download, sessionId),
    submit: (sessionId, value) => ipc.invoke(C.submit, sessionId, value),
    close: sessionId => ipc.invoke(C.close, sessionId),
    onSessionChanged: callback => subscribe(ipc, C.changed, callback),
    notifyPlayback: (sessionId, value) => ipc.invoke(C.playback, sessionId, value),
    onPlaybackChanged: callback => subscribe(ipc, C.playbackChanged, callback),
    captureVideoAnnotationFrame: (sessionId, value) => ipc.invoke(C.capture, sessionId, value),
    loadVideoAnnotationDocument: (sessionId, value) => ipc.invoke(C.loadAnnotation, sessionId, value),
    saveVideoAnnotationDocument: (sessionId, value) => ipc.invoke(C.saveAnnotation, sessionId, value),
    listAssets: sessionId => ipc.invoke(C.listAssets, sessionId),
    importVideoDocument: sessionId => ipc.invoke(C.importDocument, sessionId),
    importLocalAssets: (sessionId, value) => ipc.invoke(C.importAssets, sessionId, value),
    markDraftChanged: (sessionId, value) => ipc.invoke(C.draftChanged, sessionId, value),
  }
}
