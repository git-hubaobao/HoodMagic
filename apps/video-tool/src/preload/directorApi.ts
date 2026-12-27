import { DIRECTOR_CHANGED, DIRECTOR_IPC, DirectorClientError, type DirectorReply, type DirectorIpcMethod } from '../shared/ipc/director'
import type { DirectorApi } from '../shared/workbench/director'

type Ipc = Readonly<{ invoke(channel: string, value: unknown): Promise<unknown>; on(channel: string, listener: (...args: any[]) => void): unknown; removeListener(channel: string, listener: (...args: any[]) => void): unknown }>
/** Normal application API: only named director actions, not raw file paths, frame
 * packets, encoder arguments, arbitrary JS or the isolated renderer's job token. */
export function createDirectorApi(ipc: Ipc): DirectorApi {
  const invoke = async <T>(method: DirectorIpcMethod, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(DIRECTOR_IPC[method], value) as DirectorReply<T>
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw new DirectorClientError('director_reply_invalid', true)
    if (!reply.ok) {
      if (!reply.error || typeof reply.error.code !== 'string' || typeof reply.error.retryable !== 'boolean') throw new DirectorClientError('director_reply_invalid', true)
      throw new DirectorClientError(reply.error.code, reply.error.retryable, reply.error.detail)
    }
    return reply.value
  }
  return Object.freeze<DirectorApi>({
    listDirectorScenes: (request) => invoke('listDirectorScenes', request), getDirectorScene: (id) => invoke('getDirectorScene', id),
    createDirectorScene: (request) => invoke('createDirectorScene', request), saveDirectorScene: (request) => invoke('saveDirectorScene', request), trashDirectorScene: (request) => invoke('trashDirectorScene', request),
    purgeDirectorScene: request => invoke('purgeDirectorScene', request),
    listDirectorRecoveries: (id) => invoke('listDirectorRecoveries', id), checkpointDirectorScene: (request) => invoke('checkpointDirectorScene', request), restoreDirectorRecovery: (request) => invoke('restoreDirectorRecovery', request), discardDirectorRecovery: (request) => invoke('discardDirectorRecovery', request),
    listDirectorVersions: (id) => invoke('listDirectorVersions', id), restoreDirectorVersion: (request) => invoke('restoreDirectorVersion', request), importDirectorTexture: (request) => invoke('importDirectorTexture', request), readDirectorTexture: (asset) => invoke('readDirectorTexture', asset),
    saveDeskMedia:input=>invoke('saveDeskMedia',input),
    pickSolidAsset: () => invoke('pickSolidAsset', null), exportSolid: request => invoke('exportSolid', request),
    buildSolidModel: request => invoke('buildSolidModel', request),
    chooseDeskFiles: request => invoke('chooseDeskFiles', request),
    chooseDirectorProp: request => invoke('chooseDirectorProp', request),
    exportDirectorKeyframes: (request) => invoke('exportDirectorKeyframes', request),
    startDirectorExport: (request) => invoke('startDirectorExport', request), getDirectorExport: (id) => invoke('getDirectorExport', id), listDirectorExports: (id) => invoke('listDirectorExports', id ?? null),
    cancelDirectorExport: (id) => invoke('cancelDirectorExport', id), retryDirectorExport: (request) => invoke('retryDirectorExport', request), exportDirectorOriginal: (id) => invoke('exportDirectorOriginal', id),
    openDirectorExportScene: (id) => invoke('openDirectorExportScene', id), copyDirectorExportScene: (request) => invoke('copyDirectorExportScene', request), attachDirectorExport: (request) => invoke('attachDirectorExport', request),
    directorStageOutput: request => invoke('directorStageOutput', request),
    lookupDirectorRender: id => invoke('lookupDirectorRender', id),
    prepareDirectorCanvasAsset: (id) => invoke('prepareDirectorCanvasAsset', id),
    onDirectorChanged: (listener) => {
      if (typeof listener !== 'function') throw new TypeError('A director event listener is required.')
      let live = true
      const receive = (_event: unknown, sceneId: unknown) => { if (live && typeof sceneId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/u.test(sceneId)) listener(sceneId) }
      ipc.on(DIRECTOR_CHANGED, receive)
      return () => { if (live) { live = false; ipc.removeListener(DIRECTOR_CHANGED, receive) } }
    },
  })
}
