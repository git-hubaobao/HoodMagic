import type { ImageTask } from '@hoodmagic/image-core'
import { createWorkflowImageDiagnostic, type VideoTask, type WorkflowNodeRun } from '@hoodmagic/video-core'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkflowRepository } from './workflowRepository'
import type { WorkflowRunnerOptions } from './workflowRunnerContracts'
import { isTerminalRun } from './workflowRunnerRuntime'

export type WorkflowRunnerRecoveryDependencies = Readonly<{
  repository: WorkflowRepository
  dataStore: VideoToolDataStore
  imageCoordinator?: WorkflowRunnerOptions['imageCoordinator']
  legacyImageWritesEnabled: boolean
  legacyVideoWritesEnabled: boolean
  now: () => string
  applyImageTask: (workflowId: string, runId: string, task: ImageTask) => Promise<WorkflowNodeRun>
  applyVideoTask: (workflowId: string, runId: string, task: VideoTask) => Promise<WorkflowNodeRun>
}>

export const recoverPersistedWorkflowRuns = async (
  dependencies: WorkflowRunnerRecoveryDependencies,
): Promise<WorkflowNodeRun[]> => {
  const { repository, dataStore, imageCoordinator, legacyImageWritesEnabled, legacyVideoWritesEnabled, now, applyImageTask, applyVideoTask } =
    dependencies
  const [runs, data, imageTasks] = await Promise.all([
    repository.listAllRuns(),
    dataStore.read(),
    imageCoordinator?.list() ?? Promise.resolve([]),
  ])
  const recovered: WorkflowNodeRun[] = []

  for (const run of runs) {
    if (run.mediaKind === 'image') {
      if (!legacyImageWritesEnabled) continue
      if (isTerminalRun(run)) continue
      const matchingTask = imageTasks.find((task) => {
        if (run.taskId && task.id !== run.taskId) return false
        const origin = task.request.origin
        return (
          origin.kind === 'workflow' &&
          origin.workflowId === run.workflowId &&
          origin.nodeId === run.nodeId &&
          origin.runId === run.id
        )
      })
      if (matchingTask) {
        recovered.push(await applyImageTask(run.workflowId, run.id, matchingTask))
        continue
      }
      if (run.status === 'preparing' || run.status === 'submitting' || run.taskId) {
        const completedAt = now()
        recovered.push(
          await repository.updateRun(run.workflowId, run.id, (current) => ({
            ...current,
            status: 'interrupted',
            error: createWorkflowImageDiagnostic({ kind: 'submission_outcome_unknown' }),
            updatedAt: completedAt,
            completedAt,
          })),
        )
      }
      continue
    }
    if (!legacyVideoWritesEnabled) continue
    if ((run.status !== 'preparing' && run.status !== 'submitting') || run.taskId) continue

    const matchingTask = data.tasks.find((task) => {
      const origin = task.origin
      return (
        origin?.kind === 'workflow' &&
        origin.workflowId === run.workflowId &&
        origin.nodeId === run.nodeId &&
        origin.runId === run.id
      )
    })
    let verifiedTask: VideoTask | undefined
    if (matchingTask?.origin?.kind === 'workflow') {
      try {
        const workflow = await repository.getWorkflow(run.workflowId)
        if (workflow.projectId === matchingTask.origin.projectId) verifiedTask = matchingTask
      } catch {
        verifiedTask = undefined
      }
    }

    if (verifiedTask) {
      recovered.push(await applyVideoTask(run.workflowId, run.id, verifiedTask))
      continue
    }

    const completedAt = now()
    recovered.push(
      await repository.updateRun(run.workflowId, run.id, (current) => ({
        ...current,
        status: 'interrupted',
        error:
          run.status === 'preparing'
            ? {
                code: 'workflow_preparation_interrupted',
                message: 'The app restarted before workflow reference preparation completed.',
                type: 'WorkflowPreparationInterrupted',
              }
            : {
                code: 'submission_outcome_unknown',
                message: 'The app restarted before task submission could be confirmed.',
                type: 'WorkflowSubmissionInterrupted',
              },
        updatedAt: completedAt,
        completedAt,
      })),
    )
  }

  return recovered
}
