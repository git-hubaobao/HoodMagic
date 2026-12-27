import { WORKBENCH_LIBRARY_IPC, type WorkbenchLibraryReply } from '../../../shared/ipc/workbenchLibrary'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { WorkbenchLibraryService } from './WorkbenchLibraryService'

type Sender = Readonly<{ id: number; mainFrame?: unknown; send?: (channel: string) => void; isDestroyed?: () => boolean }>
type Event = Readonly<{ sender: Sender; senderFrame?: unknown }>
export type WorkbenchLibraryIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, ...args: unknown[]) => Promise<unknown>): void; removeHandler?(channel: string): void }>
type Service = Pick<WorkbenchLibraryService, 'usage' | 'changeOriginal' | 'status' | 'list' | 'classifyAsset' | 'prepareAsset' | 'mutate' | 'folderImpact' | 'preview' | 'exportOriginal' | 'copy' | 'createText' | 'importNative' | 'importGranted' | 'imports' | 'cancelImport' | 'retryImport' | 'upload' | 'subscribe'>

export function registerWorkbenchLibraryIpc(registrar: WorkbenchLibraryIpcRegistrar, getService: () => Service, trusted: WorkflowRuntimeSenderTrustPolicy): Readonly<{ dispose(): void }> {
  const senders = new Map<number, Sender>(), channels: string[] = []
  let subscribed: Service | undefined, unsubscribe: (() => void) | undefined
  const register = (channel: string, operation: (service: Service, value: unknown) => Promise<unknown>) => {
    channels.push(channel)
    registrar.handle(channel, async (event, ...args): Promise<WorkbenchLibraryReply<unknown>> => {
      if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Library IPC sender is not trusted.')
      if (args.length !== 1) throw new TypeError('Library operations require exactly one argument.')
      try {
        const service = getService()
        for (const [id, sender] of senders) if (sender.isDestroyed?.()) senders.delete(id)
        senders.set(event.sender.id, event.sender)
        if (subscribed !== service) {
          unsubscribe?.(); subscribed = service
          unsubscribe = service.subscribe(() => {
            for (const [id, sender] of senders) {
              if (sender.isDestroyed?.()) { senders.delete(id); continue }
              try { sender.send?.(WORKBENCH_LIBRARY_IPC.changed) } catch { senders.delete(id) }
            }
          })
        }
        return { ok: true, value: await operation(service, args[0]) }
      } catch (error) {
        if (error instanceof WorkbenchInputError) return { ok: false, error: { code: error.code, message: error.message } }
        return { ok: false, error: { code: 'library_operation_failed', message: 'The library operation did not finish. Existing originals and accepted operation records have been preserved.' } }
      }
    })
  }
  const selection = (value: unknown): { entryId: string; placementId: string } => {
    if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_library_selection', 'Select a library entry.')
    return { entryId: libraryIdentity(value.entryId), placementId: libraryIdentity(value.placementId) }
  }
  const empty = (value: unknown) => { if (value !== null) throw new WorkbenchInputError('invalid_request', 'This library operation does not accept an argument.') }
  register(WORKBENCH_LIBRARY_IPC.status, (service, value) => { empty(value); return service.status() })
  register(WORKBENCH_LIBRARY_IPC.list, (service, value) => service.list(value as Parameters<Service['list']>[0]))
  register(WORKBENCH_LIBRARY_IPC.classifyAsset, (service, value) => service.classifyAsset(value as Parameters<Service['classifyAsset']>[0]))
  register(WORKBENCH_LIBRARY_IPC.prepareAsset, (service, value) => service.prepareAsset(value as Parameters<Service['prepareAsset']>[0]))
  register(WORKBENCH_LIBRARY_IPC.mutate, (service, value) => service.mutate(value as Parameters<Service['mutate']>[0]))
  register(WORKBENCH_LIBRARY_IPC.folderImpact, (service, value) => service.folderImpact(libraryIdentity(value)))
  register(WORKBENCH_LIBRARY_IPC.usage,(service,value)=>service.usage(selection(value)))
  register(WORKBENCH_LIBRARY_IPC.changeOriginal,(service,value)=>service.changeOriginal(value as Parameters<Service['changeOriginal']>[0]))
  register(WORKBENCH_LIBRARY_IPC.preview, (service, value) => { const ids = selection(value); return service.preview(ids.entryId, ids.placementId) })
  register(WORKBENCH_LIBRARY_IPC.copy, (service, value) => { const ids = selection(value); return service.copy(ids.entryId, ids.placementId) })
  register(WORKBENCH_LIBRARY_IPC.exportOriginal, (service, value) => { const ids = selection(value); return service.exportOriginal(ids.entryId, ids.placementId) })
  register(WORKBENCH_LIBRARY_IPC.createText, (service, value) => service.createText(value as Parameters<Service['createText']>[0]))
  register(WORKBENCH_LIBRARY_IPC.importNative, (service, value) => service.importNative(value as Parameters<Service['importNative']>[0]))
  register(WORKBENCH_LIBRARY_IPC.importFiles, (service, value) => {
    if (!libraryRecord(value) || !Array.isArray(value.files)) throw new WorkbenchInputError('invalid_file_selection', 'Drop or select actual files.')
    return service.importGranted(value.request as Parameters<Service['importGranted']>[0], value.files as Parameters<Service['importGranted']>[1])
  })
  register(WORKBENCH_LIBRARY_IPC.imports, (service, value) => { empty(value); return service.imports() })
  register(WORKBENCH_LIBRARY_IPC.cancel, (service, value) => service.cancelImport(libraryIdentity(value)))
  register(WORKBENCH_LIBRARY_IPC.retry, (service, value) => service.retryImport(libraryIdentity(value)))
  register(WORKBENCH_LIBRARY_IPC.upload, (service, value) => service.upload(value as Parameters<Service['upload']>[0]))
  return { dispose() { unsubscribe?.(); unsubscribe = undefined; subscribed = undefined; senders.clear(); for (const channel of channels) registrar.removeHandler?.(channel) } }
}
