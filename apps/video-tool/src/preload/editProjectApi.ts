import type { IpcRenderer, IpcRendererEvent } from 'electron'
import { EDIT_PROJECT_IPC, type EditProject, type EditProjectIpcApi } from '../shared/ipc/editProjects'

export function createEditProjectApi(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>): EditProjectIpcApi {
  return {
    changeEditProjectState: input => ipc.invoke(EDIT_PROJECT_IPC.lifecycle, input),
    listEditProjects: includeTrash => ipc.invoke(EDIT_PROJECT_IPC.list, includeTrash),
    createEditProject: request => ipc.invoke(EDIT_PROJECT_IPC.create, request),
    getEditProject: id => ipc.invoke(EDIT_PROJECT_IPC.get, id),
    adoptCanvasEditProject: request => ipc.invoke(EDIT_PROJECT_IPC.adopt, request),
    applyEditProjectCommand: command => ipc.invoke(EDIT_PROJECT_IPC.apply, command),
    getEditProjectOperation: identity => ipc.invoke(EDIT_PROJECT_IPC.operation, identity),
    getEditProjectThumbnails: request => ipc.invoke(EDIT_PROJECT_IPC.thumbnails, request),
    getEditProjectWaveform: request => ipc.invoke(EDIT_PROJECT_IPC.waveform, request),
    getEditProjectPlayback: request => ipc.invoke(EDIT_PROJECT_IPC.playback, request),
    exchangeClassicEdit: request => ipc.invoke(EDIT_PROJECT_IPC.classic, request),
    exportEditProject: request => ipc.invoke(EDIT_PROJECT_IPC.export, request),
    startEditProjectExport: request => ipc.invoke(EDIT_PROJECT_IPC.startExport, request),
    getEditProjectExport: request => ipc.invoke(EDIT_PROJECT_IPC.exportStatus, request),
    cancelEditProjectExport: request => ipc.invoke(EDIT_PROJECT_IPC.cancelExport, request),
    getLatestEditProjectExport: id => ipc.invoke(EDIT_PROJECT_IPC.latestExport, id),
    onEditProjectChanged: callback => {
      const listener = (_event: IpcRendererEvent, project: EditProject) => callback(project)
      ipc.on(EDIT_PROJECT_IPC.changed, listener)
      return () => { ipc.removeListener(EDIT_PROJECT_IPC.changed, listener) }
    },
  }
}
