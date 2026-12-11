import { storyboardErrorDto, type StoryboardErrorDto } from '../shared/workbench/storyboardErrors'
import { STORYBOARD_CHANGED, STORYBOARD_GENERATION_CHANGED, STORYBOARD_IPC, type StoryboardReply, type StoryboardIpcMethod } from '../shared/ipc/storyboard'
import type { StoryboardApi, StoryboardChangedEvent, StoryboardGenerationView } from '../shared/workbench/storyboardContracts'
type Ipc = Readonly<{ invoke(channel: string, value: unknown): Promise<unknown>; on(channel: string, listener: (event: unknown, value: unknown) => void): unknown; removeListener(channel: string, listener: (event: unknown, value: unknown) => void): unknown }>
// contextBridge drops custom Error properties. Only validated Main reply fields cross
// as a plain DTO; never infer a definitive rejection from transport exception text.
function storyboardBridgeFailure(code: string, retryable: boolean, detail?: StoryboardErrorDto) {
  return Object.freeze({ ...detail, name: 'StoryboardClientError', message: code, code, retryable })
}
export function createStoryboardApi(ipc: Ipc): StoryboardApi {
  const invoke = async <T>(method: StoryboardIpcMethod, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(STORYBOARD_IPC[method], value) as StoryboardReply<T>
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw storyboardBridgeFailure('storyboard_reply_invalid', true)
    if (!reply.ok) {
      const detail = storyboardErrorDto(reply.error)
      if (!detail) throw storyboardBridgeFailure('storyboard_reply_invalid', true)
      throw storyboardBridgeFailure(detail.code, detail.retryable, detail)
    }
    return reply.value
  }
  const subscribe = <T>(channel: string, listener: (value: T) => void, valid: (value: unknown) => boolean): (() => void) => {
    if (typeof listener !== 'function') throw new TypeError('A storyboard event listener is required.')
    let live = true
    const receive = (_event: unknown, value: unknown) => { if (live && valid(value)) listener(value as T) }
    ipc.on(channel, receive)
    return () => { if (live) { live = false; ipc.removeListener(channel, receive) } }
  }
  return Object.freeze<StoryboardApi>({
    prepareStoryboardCover: request => invoke('prepareStoryboardCover', request),
    importStoryboardPackage: request => invoke('importStoryboardPackage', request),
    exportStoryboardPackage: request => invoke('exportStoryboardPackage', request),
    exportStoryboardExcel: request => invoke('exportStoryboardExcel', request),
    importStoryboardDraftReference: request => invoke('importStoryboardDraftReference', request),
    attachStoryboardDraftLibrarySelection: request => invoke('attachStoryboardDraftLibrarySelection', request),
    getStoryboardDraftReferencePreviews: request => invoke('getStoryboardDraftReferencePreviews', request),
    getStoryboardDocumentReferenceText: request => invoke('getStoryboardDocumentReferenceText', request),
    listCanvasStoryboardSnapshots: request => invoke('listCanvasStoryboardSnapshots', request),
    previewCanvasStoryboardInput: request => invoke('previewCanvasStoryboardInput', request),
    getStoryboardCellPreviews: request => invoke('getStoryboardCellPreviews', request),
    createStoryboardOnCanvas: request => invoke('createStoryboardOnCanvas', request),
    addStoryboardToCanvas: request => invoke('addStoryboardToCanvas', request),
    detachStoryboardInput: request => invoke('detachStoryboardInput', request),
    listStoryboardBooks: (request) => invoke('listStoryboardBooks', request),
    getStoryboardBook: (request) => invoke('getStoryboardBook', request),
    createStoryboardBook: (request) => invoke('createStoryboardBook', request),
    duplicateStoryboardBook: (request) => invoke('duplicateStoryboardBook', request),
    trashStoryboardBook: (request) => invoke('trashStoryboardBook', request),
    purgeStoryboardBook: (request) => invoke('purgeStoryboardBook', request),
    applyStoryboardCommand: (request) => invoke('applyStoryboardCommand', request),
    getStoryboardSheetWindow: (request) => invoke('getStoryboardSheetWindow', request),
    listStoryboardCellVersions: (request) => invoke('listStoryboardCellVersions', request),
    undoStoryboardCommand: (request) => invoke('undoStoryboardCommand', request),
    redoStoryboardCommand: (request) => invoke('redoStoryboardCommand', request),
    listStoryboardCheckpoints: (request) => invoke('listStoryboardCheckpoints', request),
    restoreStoryboardCheckpoint: (request) => invoke('restoreStoryboardCheckpoint', request),
    getStoryboardViewPreferences: (request) => invoke('getStoryboardViewPreferences', request),
    saveStoryboardViewPreferences: (request) => invoke('saveStoryboardViewPreferences', request),
    previewStoryboardShot: (request) => invoke('previewStoryboardShot', request),
    previewStoryboardCellGeneration: (request) => invoke('previewStoryboardCellGeneration', request),
    previewStoryboardVersionRetry: request => invoke('previewStoryboardVersionRetry', request),
    retryStoryboardCellVersion: request => invoke('retryStoryboardCellVersion', request),
    startStoryboardCellGeneration: (request) => invoke('startStoryboardCellGeneration', request),
    listStoryboardBookGenerations: request => invoke('listStoryboardBookGenerations', request),
    listStoryboardCellGenerations: (request) => invoke('listStoryboardCellGenerations', request),
    getStoryboardGeneration: (request) => invoke('getStoryboardGeneration', request),
    cancelStoryboardGeneration: (request) => invoke('cancelStoryboardGeneration', request),
    recoverStoryboardMaterialization: (request) => invoke('recoverStoryboardMaterialization', request),
    importStoryboardCellMedia: (request) => invoke('importStoryboardCellMedia', request),
    attachStoryboardLibrarySelection: (request) => invoke('attachStoryboardLibrarySelection', request),
    attachStoryboardDirectorExport: (request) => invoke('attachStoryboardDirectorExport', request),
    onStoryboardChanged: (listener) => subscribe<StoryboardChangedEvent>(STORYBOARD_CHANGED, listener, value => { const e = value as StoryboardChangedEvent; return Boolean(e && typeof e.bookId === 'string' && Number.isSafeInteger(e.sequence) && e.sequence >= 0 && Array.isArray(e.changedCellIds) && Array.isArray(e.changedRowIds) && Array.isArray(e.changedColumnIds)) }),
    onStoryboardGenerationChanged: (listener) => subscribe<StoryboardGenerationView>(STORYBOARD_GENERATION_CHANGED, listener, value => { const e = value as StoryboardGenerationView; return Boolean(e && typeof e.commandId === 'string' && e.target && typeof e.target.cellId === 'string' && typeof e.state === 'string' && Array.isArray(e.versionIds)) }),
  })
}
