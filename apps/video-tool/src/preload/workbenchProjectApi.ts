import { WORKBENCH_PROJECT_IPC as channels, WorkbenchProjectClientError, type WorkbenchProjectReply } from '../shared/ipc/workbenchProjects'
import type { ImportedResultsApi } from '../shared/workbench/importedResults'
import type { PortableProjectApi, ProjectTransferProgress } from '../shared/workbench/portableProject'

type Ipc = { invoke(channel: string, ...args: unknown[]): Promise<unknown>; on(channel: string, listener: (...args: any[]) => void): unknown; removeListener(channel: string, listener: (...args: any[]) => void): unknown }
export function createWorkbenchProjectApi(ipc: Ipc): PortableProjectApi & ImportedResultsApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(channel, value) as WorkbenchProjectReply<T>
    if (!reply || typeof reply.ok !== 'boolean') throw new WorkbenchProjectClientError('project_reply_invalid', 'The project service returned an invalid response.')
    if (!reply.ok) {
      if (!reply.error || typeof reply.error.code !== 'string' || typeof reply.error.message !== 'string') throw new WorkbenchProjectClientError('project_reply_invalid', 'The project service returned an invalid error.')
      throw new WorkbenchProjectClientError(reply.error.code, reply.error.message)
    }
    return reply.value
  }
  return Object.freeze<PortableProjectApi & ImportedResultsApi>({
    prepareCanvasProjectExport: (input) => invoke(channels.prepareExport, input),
    getCanvasProjectExport: (id) => invoke(channels.getExport, id),
    listCanvasProjectExports: () => invoke(channels.listExports, null),
    listPendingCanvasProjectExports: () => invoke(channels.pendingExports, null),
    exportCanvasProject: (input) => invoke(channels.export, input),
    inspectCanvasProject: (input) => invoke(channels.inspect, input),
    getCanvasProjectImport: (id) => invoke(channels.get, id),
    publishCanvasProject: (input) => invoke(channels.publish, input),
    cancelCanvasProjectImport: (id) => invoke(channels.cancel, id),
    cancelProjectTransfer: (id) => invoke(channels.cancel, id),
    listCanvasProjectImports: () => invoke(channels.list, null),
    listImportedCanvasResults: (workflowId) => invoke(channels.listResults, workflowId),
    previewImportedCanvasResult: (workflowId, reference) => invoke(channels.previewResult, { workflowId, reference }),
    exportImportedCanvasResult: (workflowId, reference) => invoke(channels.exportResult, { workflowId, reference }),
    selectImportedCanvasResult: (input) => invoke(channels.selectResult, input),
    onProjectTransferProgress: (listener) => {
      if (typeof listener !== 'function') throw new TypeError('A project transfer listener is required.')
      let live = true
      const receive = (_event: unknown, value: ProjectTransferProgress) => { if (live && value && typeof value.operationId === 'string' && typeof value.phase === 'string' && Number.isSafeInteger(value.completed) && Number.isSafeInteger(value.total) && Number.isSafeInteger(value.bytes)) listener(value) }
      ipc.on(channels.progress, receive)
      return () => { if (!live) return; live = false; ipc.removeListener(channels.progress, receive) }
    },
  })
}
