import type { IpcRendererEvent } from 'electron'

import {
  parseGetWorkflowRuntimeSnapshotRequest,
  parseReadWorkflowEventsRequest,
  parseSubscribeWorkflowEventsRequest,
  parseSubscribeWorkflowEventsResponse,
  parseUnsubscribeWorkflowEventsRequest,
  parseUnsubscribeWorkflowEventsResponse,
  parseWorkflowEventBatch,
  parseWorkflowEventPage,
  parseWorkflowRuntimeSnapshot,
  WORKFLOW_RUNTIME_IPC_CHANNELS,
  type WorkflowRuntimeIpcApi,
} from '../shared/ipc/workflowRuntime'

type WorkflowRuntimeIpcListener = (event: IpcRendererEvent, ...args: unknown[]) => void

type WorkflowRuntimeIpcRenderer = Readonly<{
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  on: (channel: string, listener: WorkflowRuntimeIpcListener) => unknown
  removeListener: (channel: string, listener: WorkflowRuntimeIpcListener) => unknown
}>

export const createWorkflowRuntimeIpcApi = (ipcRenderer: WorkflowRuntimeIpcRenderer): WorkflowRuntimeIpcApi => ({
  getWorkflowRuntimeSnapshot: async (request) => {
    const parsed = parseGetWorkflowRuntimeSnapshotRequest(request)
    const response = (await ipcRenderer.invoke(WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, parsed)) as unknown
    return parseWorkflowRuntimeSnapshot(response, { workflowId: parsed.workflowId })
  },
  readWorkflowEvents: async (request) => {
    const parsed = parseReadWorkflowEventsRequest(request)
    const response = (await ipcRenderer.invoke(WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents, parsed)) as unknown
    return parseWorkflowEventPage(response, {
      workflowId: parsed.workflowId,
      afterSequence: parsed.afterSequence,
    })
  },
  subscribeWorkflowEvents: async (request) => {
    const parsed = parseSubscribeWorkflowEventsRequest(request)
    const response = (await ipcRenderer.invoke(WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, parsed)) as unknown
    return parseSubscribeWorkflowEventsResponse(response)
  },
  unsubscribeWorkflowEvents: async (request) => {
    const parsed = parseUnsubscribeWorkflowEventsRequest(request)
    const response = (await ipcRenderer.invoke(WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents, parsed)) as unknown
    return parseUnsubscribeWorkflowEventsResponse(response)
  },
  onWorkflowEventBatch: (callback) => {
    const listener = (_event: IpcRendererEvent, value: unknown) => {
      try {
        callback(parseWorkflowEventBatch(value))
      } catch {
        console.error('[video-tool preload] rejected malformed workflow runtime event batch')
      }
    }
    ipcRenderer.on(WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch, listener)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      ipcRenderer.removeListener(WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch, listener)
    }
  },
})
