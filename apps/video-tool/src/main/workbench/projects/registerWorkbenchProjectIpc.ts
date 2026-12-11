import { WORKBENCH_PROJECT_IPC as channels, type WorkbenchProjectReply } from '../../../shared/ipc/workbenchProjects'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { WorkbenchProjectRuntime } from './WorkbenchProjectRuntime'
import type { ProjectTransferProgress } from '../../../shared/workbench/portableProject'

type Sender = Readonly<{ id: number; mainFrame?: unknown; send?(channel: string, value: unknown): void; isDestroyed?(): boolean }>
type Event = Readonly<{ sender: Sender; senderFrame?: unknown }>
export type ProjectIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, ...args: unknown[]) => Promise<unknown>): void; removeHandler?(channel: string): void }>

export function registerWorkbenchProjectIpc(registrar: ProjectIpcRegistrar, getRuntime: () => WorkbenchProjectRuntime, trusted: WorkflowRuntimeSenderTrustPolicy): { dispose(): void } {
  const senders = new Map<number, Sender>(), registered: string[] = []
  let runtime: WorkbenchProjectRuntime | undefined, unsubscribe: (() => void) | undefined
  const broadcast = (progress: ProjectTransferProgress) => {
    for (const [id, sender] of senders) {
      if (sender.isDestroyed?.()) { senders.delete(id); continue }
      try { sender.send?.(channels.progress, progress) } catch { senders.delete(id) }
    }
  }
  const register = (channel: string, action: (runtime: WorkbenchProjectRuntime, input: unknown) => Promise<unknown>) => {
    registered.push(channel)
    registrar.handle(channel, async (event, ...args): Promise<WorkbenchProjectReply<unknown>> => {
      if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Project IPC sender is not trusted.')
      if (args.length !== 1) throw new TypeError('Project operations require one argument.')
      try {
        const next = getRuntime()
        if (runtime !== next) { unsubscribe?.(); runtime = next; unsubscribe = runtime.transfers.subscribe(broadcast) }
        for (const [id, sender] of senders) if (sender.isDestroyed?.()) senders.delete(id)
        senders.set(event.sender.id, event.sender)
        return { ok: true, value: await action(next, args[0]) }
      } catch (error) {
        if (error instanceof WorkbenchInputError) return { ok: false, error: { code: error.code, message: error.message } }
        return { ok: false, error: { code: 'project_operation_failed', message: 'The project operation did not finish. Existing projects, originals, and accepted recovery records have been preserved.' } }
      }
    })
  }
  register(channels.prepareExport, (runtime, input) => runtime.transfers.prepareExport(input as Parameters<typeof runtime.transfers.prepareExport>[0]))
  register(channels.getExport, (runtime, input) => runtime.transfers.getExport(libraryIdentity(input)))
  register(channels.pendingExports, (runtime, input) => { if (input !== null) throw new WorkbenchInputError('invalid_request', 'The pending export list does not accept a payload.'); return runtime.transfers.pendingExports() })
  register(channels.listExports, (runtime, input) => { if (input !== null) throw new WorkbenchInputError('invalid_request', 'The export list does not accept a payload.'); return runtime.transfers.exports() })
  register(channels.export, (runtime, input) => runtime.transfers.export(input as Parameters<typeof runtime.transfers.export>[0]))
  register(channels.inspect, (runtime, input) => runtime.transfers.inspect(input as Parameters<typeof runtime.transfers.inspect>[0]))
  register(channels.get, (runtime, input) => runtime.transfers.get(libraryIdentity(input)))
  register(channels.publish, (runtime, input) => runtime.transfers.publish(input as Parameters<typeof runtime.transfers.publish>[0]))
  register(channels.cancel, (runtime, input) => runtime.transfers.cancel(libraryIdentity(input)))
  register(channels.list, (runtime, input) => { if (input !== null) throw new WorkbenchInputError('invalid_request', 'The import list does not accept a payload.'); return runtime.transfers.list() })
  register(channels.listResults, (runtime, input) => runtime.results.list(libraryIdentity(input)))
  register(channels.previewResult, (runtime, input) => {
    if (!libraryRecord(input) || !libraryRecord(input.reference)) throw new WorkbenchInputError('invalid_result_reference', 'Choose an imported result.')
    return runtime.results.preview(libraryIdentity(input.workflowId), { snapshotId: libraryIdentity(input.reference.snapshotId), outputId: libraryIdentity(input.reference.outputId) })
  })
  register(channels.exportResult, (runtime, input) => {
    if (!libraryRecord(input) || !libraryRecord(input.reference)) throw new WorkbenchInputError('invalid_result_reference', 'Choose an imported result.')
    return runtime.resultExports.export(libraryIdentity(input.workflowId), { snapshotId: libraryIdentity(input.reference.snapshotId), outputId: libraryIdentity(input.reference.outputId) })
  })
  register(channels.selectResult, (runtime, input) => runtime.results.select(input as Parameters<typeof runtime.results.select>[0]))
  return { dispose() { unsubscribe?.(); unsubscribe = undefined; runtime = undefined; senders.clear(); for (const channel of registered) registrar.removeHandler?.(channel) } }
}
