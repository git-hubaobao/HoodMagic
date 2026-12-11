import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { WORKFLOW_INSTANCE_IPC } from '../../shared/ipc/workflowInstance'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision } from '../../shared/workbench/libraryValidation'
import type { WorkflowInstanceRunner } from './WorkflowInstanceRunner'
import type { WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'

export function registerWorkflowInstanceIpc(ipc: Pick<IpcMain, 'handle' | 'removeHandler'>, runner: WorkflowInstanceRunner,
  trusted: WorkflowRuntimeSenderTrustPolicy, exportOriginal: (run: NonNullable<Awaited<ReturnType<WorkflowInstanceRunner['getRun']>>>, authorize: () => Promise<void>) => Promise<{ cancelled: boolean }>) {
  const authorize = (event: IpcMainInvokeEvent) => async () => {
    if (!event.senderFrame || !trusted({ sender: event.sender, senderFrame: event.senderFrame })) throw new Error('workflow_instance_sender_denied')
  }
  const parse = (input: unknown, keys: readonly string[]) => {
    if (!libraryRecord(input) || Object.keys(input).length !== keys.length || !keys.every(key => Object.hasOwn(input, key)))
      throw new Error('workflow_instance_request_invalid')
    return input
  }
  ipc.handle(WORKFLOW_INSTANCE_IPC.get, (event, input) => runner.get(libraryIdentity(parse(input, ['workspaceItemId']).workspaceItemId), authorize(event)))
  ipc.handle(WORKFLOW_INSTANCE_IPC.start, (event, input) => {
    const value = parse(input, ['workspaceItemId', 'operationId', 'name', 'expectedGraphRevision', 'expectedSequenceRevision'])
    return runner.start({ workspaceItemId: libraryIdentity(value.workspaceItemId), operationId: libraryIdentity(value.operationId),
      name: libraryName(value.name), expectedGraphRevision: libraryRevision(value.expectedGraphRevision),
      expectedSequenceRevision: libraryRevision(value.expectedSequenceRevision) }, authorize(event))
  })
  ipc.handle(WORKFLOW_INSTANCE_IPC.export, async (event, input) => {
    const value = parse(input, ['workspaceItemId', 'operationId'])
    const workspaceItemId = libraryIdentity(value.workspaceItemId), operationId = libraryIdentity(value.operationId)
    const check = authorize(event)
    const run = await runner.getRun(workspaceItemId, operationId, check)
    if (run?.state !== 'succeeded') throw new Error('workflow_instance_render_unavailable')
    return exportOriginal(run, async () => {
      const current = await runner.getRun(workspaceItemId, operationId, check)
      if (current?.state !== 'succeeded') throw new Error('workflow_instance_render_unavailable')
    })
  })
  return { dispose: () => { for (const channel of Object.values(WORKFLOW_INSTANCE_IPC)) ipc.removeHandler(channel) } }
}
