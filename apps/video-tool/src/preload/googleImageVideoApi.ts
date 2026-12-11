import type { IpcRenderer } from 'electron'
import { googleImageVideoChannels as channels, type GoogleImageVideoApi } from '../shared/ipc/googleImageVideoInputs'
export const createGoogleImageVideoApi = (ipc: Pick<IpcRenderer, 'invoke'>): GoogleImageVideoApi => ({
  listGoogleImageVideoInputs: (input) => ipc.invoke(channels.list, input),
  attachGoogleImageYoutube: (input) => ipc.invoke(channels.youtube, input),
  uploadGoogleImageVideo: (input) => ipc.invoke(channels.upload, input),
  queryGoogleImageVideoInput: (input) => ipc.invoke(channels.query, input),
  deleteGoogleImageVideoInput: (input) => ipc.invoke(channels.delete, input),
  cancelGoogleImageVideoUpload: (input) => ipc.invoke(channels.cancel, input),
})
