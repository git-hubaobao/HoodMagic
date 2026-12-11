import { CANVAS_MEDIA_WINDOW_CHANNELS as C, type CanvasMediaSessionsApi, type CanvasMediaWindowMainApi } from '../shared/ipc/canvasMediaWindow'
type Transport = { invoke(channel: string, ...args: unknown[]): Promise<any>; on(channel: string, listener: (event: unknown, value: any) => void): unknown; removeListener(channel: string, listener: (event: unknown, value: any) => void): unknown }
function subscribe<T>(ipc: Transport, channel: string, callback: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => callback(value)
  ipc.on(channel, listener)
  return () => { ipc.removeListener(channel, listener) }
}
export function createCanvasMediaWindowMainApi(ipc: Transport): CanvasMediaWindowMainApi {
  return {
    canvasMediaSessions: createCanvasMediaSessionsApi(ipc),
    onCanvasVideoAnnotationSaved: callback => subscribe(ipc, C.annotationSaved, callback),
    listCanvasVideoAnnotationSaves: value => ipc.invoke(C.listAnnotationSaves, value),
    prepareCanvasNodePickBinding: value => ipc.invoke(C.preparePick, value),
    saveCanvasVideoAnnotationTarget: value => ipc.invoke(C.saveNodeAnnotation, value),
    openCanvasMediaWindow: value => ipc.invoke(C.open, value),
    notifyCanvasMediaPlayback: value => ipc.invoke(C.playback, value),
    onCanvasMediaPlayback: callback => subscribe(ipc, C.playbackChanged, callback),
  }
}
export function createCanvasMediaSessionsApi(ipc: Transport): CanvasMediaSessionsApi {
  return {
    projectVideoAnnotationDocument: (sessionId, value) => ipc.invoke(C.projectAnnotation, sessionId, value),
    saveVideoAnnotationTarget: (sessionId, value) => ipc.invoke(C.saveAnnotationTarget, sessionId, value),
    readSession: sessionId => ipc.invoke(C.read, sessionId),
    setMode: (sessionId, value) => ipc.invoke(C.mode, sessionId, value),
    saveDraft: (sessionId, value) => ipc.invoke(C.save, sessionId, value),
    submit: (sessionId, value) => ipc.invoke(C.submit, sessionId, value),
    recoverSubmission: sessionId => ipc.invoke(C.recover, sessionId),
    cancelGeneration: sessionId => ipc.invoke(C.cancel, sessionId),
    download: sessionId => ipc.invoke(C.download, sessionId),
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
