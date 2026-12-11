import { ipcRenderer } from 'electron'
import {
  WINDOW_LIFECYCLE_CHANNELS,
  type WindowCloseRequest,
  type WindowLifecycleApi,
} from '../shared/ipc/windowLifecycle'

export const windowLifecyclePreloadApi: WindowLifecycleApi = {
  onWindowCloseRequested(callback) {
    const listener = (_event: unknown, value: WindowCloseRequest) => {
      if (value && typeof value.requestId === 'string') callback({ requestId: value.requestId })
    }
    ipcRenderer.on(WINDOW_LIFECYCLE_CHANNELS.requestClose, listener)
    return () => {
      ipcRenderer.removeListener(WINDOW_LIFECYCLE_CHANNELS.requestClose, listener)
    }
  },
  onWindowCloseAborted(callback) {
    const listener = (_event: unknown, value?: WindowCloseRequest) => {
      if (value && typeof value.requestId === 'string') callback({ requestId: value.requestId })
      else callback()
    }
    ipcRenderer.on(WINDOW_LIFECYCLE_CHANNELS.closeAborted, listener)
    return () => {
      ipcRenderer.removeListener(WINDOW_LIFECYCLE_CHANNELS.closeAborted, listener)
    }
  },
  completeWindowClose(result) {
    ipcRenderer.send(WINDOW_LIFECYCLE_CHANNELS.closeResult, {
      requestId: result.requestId,
      allowed: result.allowed === true,
    })
  },
  setWindowCloseDecisionPending(request) {
    ipcRenderer.send(WINDOW_LIFECYCLE_CHANNELS.decisionPending, {
      requestId: request.requestId,
      pending: request.pending === true,
    })
  },
}
