import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { CommandIdConflictError, WorkflowRunnerDisposedError } from './workflowRunnerErrors'

type CommandDelivery = Readonly<{
  signature: string
  result: Promise<WorkflowNodeRun>
}>

export type WorkflowRunBinding = Readonly<{
  workflowId: string
  runId: string
}>

export class WorkflowRunnerInFlightRegistry {
  private readonly commandDeliveries = new Map<string, CommandDelivery>()
  private readonly taskBindings = new Map<string, WorkflowRunBinding>()
  private readonly reconciliations = new Set<Promise<void>>()
  private disposePromise: Promise<void> | undefined
  private disposed = false

  assertActive(): void {
    if (this.disposed) throw new WorkflowRunnerDisposedError()
  }

  deliver(commandId: string, signature: string, operation: () => Promise<WorkflowNodeRun>): Promise<WorkflowNodeRun> {
    if (this.disposed) return Promise.reject(new WorkflowRunnerDisposedError())
    const existing = this.commandDeliveries.get(commandId)
    if (existing) {
      if (existing.signature !== signature) {
        return Promise.reject(new CommandIdConflictError(commandId))
      }
      return existing.result
    }

    const result = Promise.resolve()
      .then(operation)
      .finally(() => {
        if (this.commandDeliveries.get(commandId)?.result === result) {
          this.commandDeliveries.delete(commandId)
        }
      })
    this.commandDeliveries.set(commandId, { signature, result })
    return result
  }

  trackReconciliation(reconciliation: Promise<void>): void {
    this.reconciliations.add(reconciliation)
    void reconciliation.finally(() => this.reconciliations.delete(reconciliation))
  }

  getTaskBinding(taskId: string): WorkflowRunBinding | undefined {
    return this.taskBindings.get(taskId)
  }

  bindTask(taskId: string, binding: WorkflowRunBinding): void {
    this.taskBindings.set(taskId, binding)
  }

  releaseTask(taskId: string): void {
    this.taskBindings.delete(taskId)
  }

  diagnostics(): Readonly<{ activeCommandCount: number; taskBindingCount: number; reconciliationCount: number }> {
    return {
      activeCommandCount: this.commandDeliveries.size,
      taskBindingCount: this.taskBindings.size,
      reconciliationCount: this.reconciliations.size,
    }
  }

  dispose(unsubscribers: readonly (() => void)[]): Promise<void> {
    if (this.disposePromise) return this.disposePromise
    this.disposed = true
    for (const unsubscribe of unsubscribers) unsubscribe()
    const activeCommands = [...this.commandDeliveries.values()].map((delivery) => delivery.result)
    this.commandDeliveries.clear()
    this.taskBindings.clear()
    this.disposePromise = Promise.allSettled([this.drainReconciliations(), ...activeCommands]).then(() => {
      this.commandDeliveries.clear()
      this.taskBindings.clear()
      this.reconciliations.clear()
    })
    return this.disposePromise
  }

  private async drainReconciliations(): Promise<void> {
    while (this.reconciliations.size > 0) {
      await Promise.allSettled([...this.reconciliations])
    }
  }
}
