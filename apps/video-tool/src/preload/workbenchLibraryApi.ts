import { WORKBENCH_LIBRARY_IPC, WorkbenchLibraryClientError, type WorkbenchLibraryReply } from '../shared/ipc/workbenchLibrary'
import type { WorkbenchLibraryApi } from '../shared/workbench/libraryContracts'

type Ipc = Readonly<{ invoke(channel: string, ...args: unknown[]): Promise<unknown>; on(channel: string, listener: (...args: any[]) => void): unknown; removeListener(channel: string, listener: (...args: any[]) => void): unknown }>
type FileUtilities = Readonly<{ getPathForFile(file: File): string }>
const CLIPBOARD_BYTES = 64 * 1024 * 1024
/** File paths originate in Electron's native File lookup, never in a renderer-supplied string. */
export function createWorkbenchLibraryApi(ipc: Ipc, files: FileUtilities): WorkbenchLibraryApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const reply = await ipc.invoke(channel, value) as WorkbenchLibraryReply<T>
    if (!reply || typeof reply !== 'object' || typeof reply.ok !== 'boolean') throw new WorkbenchLibraryClientError('library_reply_invalid', 'The library returned an invalid response.')
    if (!reply.ok) {
      if (!reply.error || typeof reply.error.code !== 'string' || typeof reply.error.message !== 'string') throw new WorkbenchLibraryClientError('library_reply_invalid', 'The library returned an invalid error response.')
      throw new WorkbenchLibraryClientError(reply.error.code, reply.error.message)
    }
    return reply.value
  }
  return Object.freeze<WorkbenchLibraryApi>({
    classifyWorkbenchAsset: (request) => invoke(WORKBENCH_LIBRARY_IPC.classifyAsset, request),
    getWorkbenchLibraryStatus: () => invoke(WORKBENCH_LIBRARY_IPC.status, null),
    listWorkbenchLibrary: (query) => invoke(WORKBENCH_LIBRARY_IPC.list, query),
    prepareWorkbenchLibraryAsset: (request) => invoke(WORKBENCH_LIBRARY_IPC.prepareAsset, request),
    mutateWorkbenchLibrary: (mutation) => invoke(WORKBENCH_LIBRARY_IPC.mutate, mutation),
    getWorkbenchFolderImpact: (folderId) => invoke(WORKBENCH_LIBRARY_IPC.folderImpact, folderId),
    inspectLibraryUsage:(entryId,placementId)=>invoke(WORKBENCH_LIBRARY_IPC.usage,{entryId,placementId}),
    changeLibraryOriginal:input=>invoke(WORKBENCH_LIBRARY_IPC.changeOriginal,input),
    previewWorkbenchLibrary: (entryId, placementId) => invoke(WORKBENCH_LIBRARY_IPC.preview, { entryId, placementId }),
    copyWorkbenchLibrary: (entryId, placementId) => invoke(WORKBENCH_LIBRARY_IPC.copy, { entryId, placementId }),
    exportWorkbenchLibrary: (entryId, placementId) => invoke(WORKBENCH_LIBRARY_IPC.exportOriginal, { entryId, placementId }),
    createWorkbenchText: (request) => invoke(WORKBENCH_LIBRARY_IPC.createText, request),
    importWorkbenchLibrary: (request) => invoke(WORKBENCH_LIBRARY_IPC.importNative, request),
    importWorkbenchFiles: async (request, selected) => {
      if (!Array.isArray(selected) || selected.length < 1 || selected.length > 500) throw new WorkbenchLibraryClientError('batch_size_limit', 'Choose between 1 and 500 files.')
      // Validate all real File handles and bound aggregate memory before reading any bytes.
      const descriptions = selected.map((file) => ({ file, path: files.getPathForFile(file) }))
      const pastedBytes = descriptions.filter((item) => !item.path).reduce((sum, item) => sum + item.file.size, 0)
      if (!Number.isSafeInteger(pastedBytes) || pastedBytes < 0 || pastedBytes > CLIPBOARD_BYTES) throw new WorkbenchLibraryClientError('clipboard_size_limit', 'Pasted files exceed 64 MiB. Use the native file picker instead.')
      const granted: ({ kind: 'path'; path: string } | { kind: 'bytes'; bytes: ArrayBuffer; name: string })[] = []
      for (const { file, path } of descriptions) {
        if (path) granted.push({ kind: 'path', path })
        else { const bytes = await file.arrayBuffer(); if (bytes.byteLength !== file.size) throw new WorkbenchLibraryClientError('source_changed', 'The pasted file changed.'); granted.push({ kind: 'bytes', bytes, name: file.name }) }
      }
      return invoke(WORKBENCH_LIBRARY_IPC.importFiles, { request, files: granted })
    },
    listWorkbenchImports: () => invoke(WORKBENCH_LIBRARY_IPC.imports, null),
    cancelWorkbenchImport: (batchId) => invoke(WORKBENCH_LIBRARY_IPC.cancel, batchId),
    retryWorkbenchImport: (batchId) => invoke(WORKBENCH_LIBRARY_IPC.retry, batchId),
    uploadWorkbenchLibrary: (request) => invoke(WORKBENCH_LIBRARY_IPC.upload, request),
    onWorkbenchLibraryChanged: (listener) => {
      if (typeof listener !== 'function') throw new TypeError('A library listener is required.')
      let live = true
      const receive = () => { if (live) listener() }
      ipc.on(WORKBENCH_LIBRARY_IPC.changed, receive)
      return () => { if (!live) return; live = false; ipc.removeListener(WORKBENCH_LIBRARY_IPC.changed, receive) }
    },
  })
}
