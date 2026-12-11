import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoTask, WorkflowNodeRun } from '@hoodmagic/video-core'
import {
  createWorkflowRunnerContext,
  WorkflowRunNotFoundError,
  type WorkflowRunnerContext,
} from './workflowRunnerContext'
import type {
  CancelWorkflowRunRequest,
  RetryWorkflowRunRequest,
  RunWorkflowNodeRequest,
  WorkflowRunnerOptions,
} from './workflowRunnerContracts'
import { applyImageTaskToRun, reconcileImageTask } from './workflowRunnerImageExecution'
import { recoverPersistedWorkflowRuns } from './workflowRunnerRecovery'
import { executeRetryRun } from './workflowRunnerRetryUseCase'
import { executeRunNode } from './workflowRunnerRunNodeUseCase'
import {
  createWorkflowImageReconciliationDiagnostic,
  createWorkflowVideoReconciliationDiagnostic,
  isTerminalRun,
  type ResolvedWorkflowInput,
  retryRunCommandSignature,
  runNodeCommandSignature,
} from './workflowRunnerRuntime'
import { applyTaskToRun, getTaskBinding } from './workflowRunnerVideoExecution'
import { resolveStableInputs } from './workflowRunnerVideoReferences'

export type {
  CancelWorkflowRunRequest,
  RetryWorkflowRunRequest,
  RunWorkflowNodeRequest,
  WorkflowRunnerOptions,
  WorkflowTaskCoordinator,
} from './workflowRunnerContracts'
export { ActiveWorkflowRunError, CommandIdConflictError, WorkflowRunnerDisposedError } from './workflowRunnerErrors'

export class WorkflowRunner {
  private readonly context: WorkflowRunnerContext
  private readonly inFlight: WorkflowRunnerContext['inFlight']
  private readonly unsubscribeTaskEvents: () => void
  private readonly unsubscribeImageTaskEvents: () => void

  constructor(options: WorkflowRunnerOptions) {
    this.context = createWorkflowRunnerContext(options)
    this.inFlight = this.context.inFlight
    this.unsubscribeTaskEvents = this.context.legacyVideoWritesEnabled
      ? options.taskEventBus.subscribe((event) => {
          if (event.type === 'deleted') return
          this.inFlight.trackReconciliation(
            this.reconcileTask(event.task)
              .then(() => undefined)
              .catch((error) => {
                console.error(
                  '[video-tool main] workflow task reconciliation failed',
                  createWorkflowVideoReconciliationDiagnostic(error),
                )
              }),
          )
        })
      : () => undefined
    this.unsubscribeImageTaskEvents = this.context.legacyImageWritesEnabled
      ? options.imageTaskEventBus?.subscribe((event) => {
        if (event.type === 'deleted') return
        this.inFlight.trackReconciliation(
          this.reconcileImageTask(event.task)
            .then(() => undefined)
            .catch(() => {
              console.error(
                '[video-tool main] workflow image reconciliation failed',
                createWorkflowImageReconciliationDiagnostic(event.task.id),
              )
            }),
        )
      }) ?? (() => undefined)
      : () => undefined
  }

  dispose(): Promise<void> {
    return this.inFlight.dispose([this.unsubscribeTaskEvents, this.unsubscribeImageTaskEvents])
  }

  runNode(request: RunWorkflowNodeRequest): Promise<WorkflowNodeRun> {
    return this.inFlight.deliver(request.commandId, runNodeCommandSignature(request), () =>
      this.context.repository.withWorkflowSubmission(request.workflowId, () => executeRunNode(this.context, request)),
    )
  }

  retryRun(request: RetryWorkflowRunRequest): Promise<WorkflowNodeRun> {
    return this.inFlight.deliver(request.commandId, retryRunCommandSignature(request), () =>
      this.context.repository.withWorkflowSubmission(request.workflowId, () => executeRetryRun(this.context, request)),
    )
  }

  async cancelRun(request: CancelWorkflowRunRequest): Promise<WorkflowNodeRun> {
    this.inFlight.assertActive()
    const run = await this.context.repository.getRun(request.workflowId, request.runId)
    if (run.mediaKind === 'video' && !this.context.legacyVideoWritesEnabled) {
      throw new Error('Legacy video workflow cancellation is read-only while video generation V2 is enabled.')
    }
    if (isTerminalRun(run)) {
      if (run.mediaKind !== 'image' && run.taskId) this.inFlight.releaseTask(run.taskId)
      return run
    }
    if (!run.taskId) throw new Error(`Workflow run is not bound to a task: ${request.workflowId}/${request.runId}`)
    if (run.mediaKind === 'image') {
      if (!this.context.imageCoordinator) throw new Error('Image workflow coordinator is unavailable.')
      const task = await this.context.imageCoordinator.cancel(run.taskId)
      if (!task) throw new Error(`Workflow image task not found: ${run.taskId}`)
      return applyImageTaskToRun(this.context, request.workflowId, request.runId, task)
    }
    try {
      const task = await this.context.coordinator.cancelTask(run.taskId)
      if (!task) throw new Error(`Workflow task not found: ${run.taskId}`)
      return await this.applyTaskToRun(request.workflowId, request.runId, task)
    } catch (error) {
      this.inFlight.releaseTask(run.taskId)
      throw error
    }
  }

  async reconcileTask(task: VideoTask): Promise<WorkflowNodeRun | undefined> {
    this.inFlight.assertActive()
    if (!this.context.legacyVideoWritesEnabled) return undefined
    const binding = await getTaskBinding(this.context, task)
    if (!binding) return undefined
    try {
      return await this.applyTaskToRun(binding.workflowId, binding.runId, task)
    } catch (error) {
      this.inFlight.releaseTask(task.id)
      if (error instanceof WorkflowRunNotFoundError) return undefined
      throw error
    }
  }

  async reconcileImageTask(task: ImageTask): Promise<WorkflowNodeRun | undefined> {
    this.inFlight.assertActive()
    if (!this.context.legacyImageWritesEnabled) return undefined
    return reconcileImageTask(this.context, task)
  }

  // biome-ignore lint/correctness/noUnusedPrivateClassMembers: retained as a governance-test compatibility seam
  private resolveStableInputs(
    expectedWorkflowId: string,
    input: ResolvedWorkflowInput,
  ): Promise<ResolvedWorkflowInput> {
    return resolveStableInputs(this.context, expectedWorkflowId, input)
  }

  private applyTaskToRun(workflowId: string, runId: string, task: VideoTask): Promise<WorkflowNodeRun> {
    return applyTaskToRun(this.context, workflowId, runId, task)
  }

  async recoverPersistedRuns(): Promise<WorkflowNodeRun[]> {
    this.inFlight.assertActive()
    return recoverPersistedWorkflowRuns({
      repository: this.context.repository,
      dataStore: this.context.dataStore,
      imageCoordinator: this.context.imageCoordinator,
      now: this.context.now,
      applyImageTask: (workflowId, runId, task) => applyImageTaskToRun(this.context, workflowId, runId, task),
      applyVideoTask: (workflowId, runId, task) => this.applyTaskToRun(workflowId, runId, task),
      legacyImageWritesEnabled: this.context.legacyImageWritesEnabled,
      legacyVideoWritesEnabled: this.context.legacyVideoWritesEnabled,
    })
  }
}
