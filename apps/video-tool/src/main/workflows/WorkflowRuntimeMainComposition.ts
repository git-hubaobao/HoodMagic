import {
  createPersistentWorkflowRuntimeDataSource,
  type PersistentWorkflowRuntimeDataSourceOptions,
} from './PersistentWorkflowRuntimeDataSource'
import type { WorkflowRuntimeIpcSender } from './registerWorkflowRuntimeIpc'
import { registerWorkflowRuntimeIpc, type WorkflowRuntimeIpcRegistration } from './registerWorkflowRuntimeIpc'
import {
  createWorkflowRuntimeSenderTrustPolicy,
  type WorkflowRuntimeSenderFrame,
  type WorkflowRuntimeTrustSender,
} from './WorkflowRuntimeSenderTrust'
import { WorkflowRuntimeSubscriptionHub } from './WorkflowRuntimeSubscriptionHub'

export { workflowRemoteReferenceProbe } from './workflowRemoteReferenceProbe'

type ElectronInvokeEvent = Readonly<{
  sender: WorkflowRuntimeIpcSender
  senderFrame?: WorkflowRuntimeSenderFrame | null
}>

export type WorkflowRuntimeElectronIpcMain = Readonly<{
  handle: (channel: string, listener: (event: ElectronInvokeEvent, ...args: unknown[]) => unknown) => void
  removeHandler: (channel: string) => void
}>

export type WorkflowRuntimeMainCompositionOptions = Readonly<{
  ipcMain: WorkflowRuntimeElectronIpcMain
  workflowRepository: PersistentWorkflowRuntimeDataSourceOptions['workflowRepository']
  generationReadModel: PersistentWorkflowRuntimeDataSourceOptions['generationReadModel']
  developmentRendererUrl?: string
  packagedRendererPath: string
  isApplicationWebContents: (sender: WorkflowRuntimeTrustSender) => boolean
  pollIntervalMs?: number
  onFailure?: (failure: Readonly<{ code: string; workflowId: string }>) => void
}>

export const createWorkflowRuntimeMainComposition = (
  options: WorkflowRuntimeMainCompositionOptions,
): WorkflowRuntimeIpcRegistration => {
  const source = createPersistentWorkflowRuntimeDataSource(options.workflowRepository, options.generationReadModel)
  const hub = new WorkflowRuntimeSubscriptionHub({
    source,
    pollIntervalMs: options.pollIntervalMs ?? 5_000,
    ...(options.onFailure ? { onFailure: options.onFailure } : {}),
  })
  const workflowRuntimeRegistration = registerWorkflowRuntimeIpc(
    {
      handle: (channel, handler) => {
        options.ipcMain.handle(channel, (event, ...args) =>
          handler(
            {
              sender: event.sender,
              ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}),
            },
            ...args,
          ),
        )
      },
      removeHandler: (channel) => options.ipcMain.removeHandler(channel),
    },
    hub,
    createWorkflowRuntimeSenderTrustPolicy({
      ...(options.developmentRendererUrl ? { developmentRendererUrl: options.developmentRendererUrl } : {}),
      packagedRendererPath: options.packagedRendererPath,
      isApplicationWebContents: options.isApplicationWebContents,
    }),
  )
  return workflowRuntimeRegistration
}

type GenerationShutdownResult = Readonly<{ drained: boolean }>

export const createBeforeQuitHandler = (dependencies: {
  clearPolling(): void
  disposeWorkflowRuntime(): void | Promise<void>
  disposeGenerationRuntime(): Promise<GenerationShutdownResult>
  disposeImageRuntime(): Promise<void>
  disposeWorkflowRunner(): void | Promise<void>
  markCleanShutdown(): Promise<void>
  reportCleanShutdownMarkerFailure(error: unknown): Promise<void>
  disposeObservability(): Promise<void>
  quit(): void
}): ((event: { preventDefault(): void }) => Promise<void>) => {
  let reentering = false
  let disposalPromise: Promise<void> | undefined

  return async (event) => {
    if (reentering) return
    event.preventDefault()
    disposalPromise ??= (async () => {
      dependencies.clearPolling()
      await dependencies.disposeWorkflowRuntime()
      const generationShutdown = await dependencies.disposeGenerationRuntime()
      await dependencies.disposeImageRuntime()
      await dependencies.disposeWorkflowRunner()
      if (generationShutdown.drained) {
        try {
          await dependencies.markCleanShutdown()
        } catch (error) {
          try {
            await dependencies.reportCleanShutdownMarkerFailure(error)
          } catch {
            // The marker remains `running`, so strict recovery still protects the next launch.
            console.error('[video-tool shutdown] clean shutdown marker diagnostics could not be recorded.')
          }
        }
      }
      await dependencies.disposeObservability()
      reentering = true
      dependencies.quit()
    })()
    await disposalPromise
  }
}
