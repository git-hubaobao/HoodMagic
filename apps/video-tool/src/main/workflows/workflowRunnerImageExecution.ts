import type { CreateImageTaskRequest, ImageTask, StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import {
  createWorkflowImageDiagnostic,
  projectWorkflowImageCreateDiagnostic,
  projectWorkflowImageTaskDiagnostic,
  type WorkflowDocument,
  type WorkflowImageDiagnosticSpec,
  type WorkflowImageNodeRun,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'
import { ImageTaskCoordinatorError } from '../images/imageTaskCoordinator'
import { StaleWorkflowRevisionError, WorkflowRunNotFoundError } from './workflowRepository'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import type { RetryWorkflowRunRequest, RunWorkflowNodeRequest } from './workflowRunnerContracts'
import { ActiveWorkflowRunError, CommandIdConflictError } from './workflowRunnerErrors'
import {
  lookupImageArtifact,
  requireImageDependencies,
  resolveImageRetryInput,
  resolveImageWorkflowInput,
} from './workflowRunnerImageReferences'
import {
  isTerminalRun,
  nextSubmissionSequence,
  type ResolvedImageReference,
  retryRunCommandSignature,
  runNodeCommandSignature,
} from './workflowRunnerRuntime'

const clone = <T>(value: T): T => structuredClone(value)

export async function executeImageRunNode(
  context: WorkflowRunnerContext,
  request: RunWorkflowNodeRequest,
): Promise<WorkflowNodeRun> {
  requireImageDependencies(context)
  const signature = runNodeCommandSignature(request)
  const initial = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) throw new CommandIdConflictError(request.commandId)
      return { kind: 'delivered' as const, run: delivered.run }
    }
    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }
    const node = workflow.nodes.find((candidate) => candidate.id === request.nodeId)
    if (!node || node.type !== 'image_generation') {
      throw new Error(`Workflow image generation node not found: ${request.nodeId}`)
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, request.nodeId)
    const active = nodeRuns.find((run) => !isTerminalRun(run))
    if (active) throw new ActiveWorkflowRunError(workflow.id, request.nodeId, active.id)
    return { kind: 'resolve' as const, workflow: clone(workflow) }
  })
  if (initial.kind === 'delivered') return initial.run

  const resolved = await resolveImageWorkflowInput(context, initial.workflow, request.nodeId)
  const prepared = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) throw new CommandIdConflictError(request.commandId)
      return { kind: 'delivered' as const, run: delivered.run }
    }
    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, request.nodeId)
    const active = nodeRuns.find((run) => !isTerminalRun(run))
    if (active) throw new ActiveWorkflowRunError(workflow.id, request.nodeId, active.id)
    const createdAt = context.now()
    const run: WorkflowImageNodeRun = {
      mediaKind: 'image',
      id: context.createRunId(),
      commandId: request.commandId,
      workflowId: workflow.id,
      nodeId: request.nodeId,
      status: 'preparing',
      submissionSequence: nextSubmissionSequence(nodeRuns),
      inputSnapshot: clone(resolved.inputSnapshot),
      inputFingerprint: resolved.inputFingerprint,
      createdAt,
      updatedAt: createdAt,
    }
    await context.repository.saveRun(run, { commandSignature: signature })
    return { kind: 'prepared' as const, run, workflow: clone(workflow) }
  })
  if (prepared.kind === 'delivered') return prepared.run
  return submitPreparedImageRun(context, prepared.workflow, prepared.run, resolved.references)
}

export async function executeImageRetryRun(
  context: WorkflowRunnerContext,
  request: RetryWorkflowRunRequest,
  originalSource: WorkflowImageNodeRun,
): Promise<WorkflowNodeRun> {
  requireImageDependencies(context)
  const signature = retryRunCommandSignature(request)
  const initial = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) throw new CommandIdConflictError(request.commandId)
      return { kind: 'delivered' as const, run: delivered.run }
    }
    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }
    const source = await context.repository.getRun(workflow.id, request.runId)
    if (source.mediaKind !== 'image' || !isTerminalRun(source)) {
      throw new Error('Workflow image retry requires a terminal image source run.')
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, source.nodeId)
    const active = nodeRuns.find((run) => !isTerminalRun(run))
    if (active) throw new ActiveWorkflowRunError(workflow.id, source.nodeId, active.id)
    return { kind: 'resolve' as const, workflow: clone(workflow), source: clone(source) }
  })
  if (initial.kind === 'delivered') return initial.run
  const resolved = await resolveImageRetryInput(context, initial.workflow, initial.source)
  const prepared = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) throw new CommandIdConflictError(request.commandId)
      return { kind: 'delivered' as const, run: delivered.run }
    }
    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }
    const source = await context.repository.getRun(workflow.id, request.runId)
    if (source.mediaKind !== 'image' || source.id !== originalSource.id) {
      throw new Error('Workflow image retry source changed.')
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, source.nodeId)
    const active = nodeRuns.find((run) => !isTerminalRun(run))
    if (active) throw new ActiveWorkflowRunError(workflow.id, source.nodeId, active.id)
    const createdAt = context.now()
    const run: WorkflowImageNodeRun = {
      mediaKind: 'image',
      id: context.createRunId(),
      commandId: request.commandId,
      workflowId: workflow.id,
      nodeId: source.nodeId,
      status: 'preparing',
      submissionSequence: nextSubmissionSequence(nodeRuns),
      inputSnapshot: clone(resolved.inputSnapshot),
      inputFingerprint: resolved.inputFingerprint,
      createdAt,
      updatedAt: createdAt,
    }
    await context.repository.saveRun(run, { commandSignature: signature })
    return { kind: 'prepared' as const, run, workflow: clone(workflow) }
  })
  if (prepared.kind === 'delivered') return prepared.run
  return submitPreparedImageRun(context, prepared.workflow, prepared.run, resolved.references)
}

export async function failImageRun(
  context: WorkflowRunnerContext,
  workflowId: string,
  runId: string,
  diagnostic: WorkflowImageDiagnosticSpec,
): Promise<WorkflowNodeRun> {
  return context.repository.updateRun(workflowId, runId, (current) => {
    if (isTerminalRun(current)) return current
    const completedAt = context.now()
    return {
      ...current,
      status: 'failed',
      error: projectWorkflowImageCreateDiagnostic(diagnostic),
      updatedAt: completedAt,
      completedAt,
    }
  })
}

export async function submitPreparedImageRun(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  run: WorkflowImageNodeRun,
  references: readonly ResolvedImageReference[],
): Promise<WorkflowNodeRun> {
  const dependencies = requireImageDependencies(context)
  const stagedIds: string[] = []
  try {
    const handles: Array<{ source: 'staged_file'; referenceId: string }> = []
    for (const reference of references) {
      let stagedReference: StagedImageReferencePublicDto
      if (reference.kind === 'artifact') {
        stagedReference = await dependencies.stagingService.stageArtifact(clone(reference.artifact))
      } else {
        const downloaded = await dependencies.download(reference.url)
        const validated = await dependencies.validate(downloaded.bytes)
        stagedReference = await dependencies.stagingService.stageBytes({
          name: reference.name,
          mimeType: validated.mimeType,
          bytes: new Uint8Array(validated.bytes),
        })
      }
      stagedIds.push(stagedReference.referenceId)
      handles.push({ source: 'staged_file', referenceId: stagedReference.referenceId })
    }
    const request: CreateImageTaskRequest = {
      providerProfileId: run.inputSnapshot.providerProfileId,
      modelConfigId: run.inputSnapshot.modelConfigId,
      prompt: run.inputSnapshot.prompt,
      size: run.inputSnapshot.size,
      quality: run.inputSnapshot.quality,
      outputFormat: run.inputSnapshot.outputFormat,
      count: run.inputSnapshot.count,
      origin: { kind: 'workflow', workflowId: workflow.id, nodeId: run.nodeId, runId: run.id },
      ...(handles.length > 0 ? { referenceImages: handles, editMode: 'reference' as const } : {}),
    }
    let task: ImageTask
    try {
      task = await dependencies.coordinator.create(request)
    } catch (error) {
      await dependencies.stagingService.release(stagedIds).catch(() => undefined)
      const diagnostic: WorkflowImageDiagnosticSpec =
        error instanceof ImageTaskCoordinatorError && error.code === 'image_task_prepare_failed'
          ? { kind: 'image_task_prepare_failed' }
          : { kind: 'image_task_create_failed' }
      return failImageRun(context, workflow.id, run.id, diagnostic)
    }
    const origin = task.request.origin
    if (
      origin.kind !== 'workflow' ||
      origin.workflowId !== workflow.id ||
      origin.nodeId !== run.nodeId ||
      origin.runId !== run.id
    ) {
      return failImageRun(context, workflow.id, run.id, { kind: 'image_task_origin_invalid' })
    }
    return applyImageTaskToRun(context, workflow.id, run.id, task)
  } catch {
    await dependencies.stagingService.release(stagedIds).catch(() => undefined)
    return failImageRun(context, workflow.id, run.id, { kind: 'image_reference_preparation_failed' })
  }
}

export async function buildImageRunOutput(
  context: WorkflowRunnerContext,
  run: WorkflowImageNodeRun,
  task: ImageTask,
): Promise<NonNullable<WorkflowImageNodeRun['output']>> {
  const artifactIds = task.result?.artifactIds ?? []
  if (artifactIds.length === 0 || new Set(artifactIds).size !== artifactIds.length) {
    throw new Error('Image task has no unique successful artifacts.')
  }
  const artifacts = await Promise.all(artifactIds.map((artifactId) => lookupImageArtifact(context, artifactId)))
  const outputIds = new Set<string>()
  const outputs = artifacts.map((artifact) => {
    if (artifact.taskId !== task.id || outputIds.has(artifact.outputId)) {
      throw new Error('Image task artifact ownership is invalid.')
    }
    outputIds.add(artifact.outputId)
    return {
      source: {
        kind: 'image_node_run' as const,
        workflowId: run.workflowId,
        runId: run.id,
        outputId: artifact.outputId,
        artifactId: artifact.id,
      },
      outputIndex: artifact.outputIndex,
      snapshot: {
        id: artifact.id,
        taskId: artifact.taskId,
        outputId: artifact.outputId,
        outputIndex: artifact.outputIndex,
        fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}` as const,
        mimeType: artifact.mimeType,
        ...(artifact.width === undefined ? {} : { width: artifact.width }),
        ...(artifact.height === undefined ? {} : { height: artifact.height }),
        sizeBytes: artifact.sizeBytes,
        source: artifact.source,
        ...(artifact.revisedPrompt === undefined ? {} : { revisedPrompt: artifact.revisedPrompt }),
        promotions: artifact.promotions.map((promotion) => ({
          targetKind: promotion.targetKind,
          status: promotion.status,
          updatedAt: promotion.updatedAt,
          ...(promotion.userMessage === undefined ? {} : { userMessage: promotion.userMessage }),
        })),
        createdAt: artifact.createdAt,
      },
    }
  })
  return {
    artifacts: outputs,
    ...(task.result?.outputCount === undefined ? {} : { outputCount: task.result.outputCount }),
    ...(task.result?.failedOutputCount === undefined ? {} : { failedOutputCount: task.result.failedOutputCount }),
    ...(task.result?.warnings === undefined
      ? {}
      : {
          warnings: (() => {
            const projected = []
            const seen = new Set<string>()
            let ordinaryWarningCount = 0
            for (const warning of task.result.warnings) {
              const diagnostic = projectWorkflowImageTaskDiagnostic(warning, 'task_warning')
              if (diagnostic.code === 'image_output_size_mismatch') {
                projected.push(diagnostic)
                continue
              }
              if (ordinaryWarningCount >= 16) continue
              ordinaryWarningCount += 1
              const key = `${diagnostic.code ?? ''}\u0000${diagnostic.message}`
              if (seen.has(key)) continue
              seen.add(key)
              projected.push(diagnostic)
            }
            return projected
          })(),
        }),
    createdAt: task.finishedAt ?? task.updatedAt,
  }
}

export async function applyImageTaskToRun(
  context: WorkflowRunnerContext,
  workflowId: string,
  runId: string,
  task: ImageTask,
): Promise<WorkflowNodeRun> {
  const origin = task.request.origin
  if (origin.kind !== 'workflow' || origin.workflowId !== workflowId || origin.runId !== runId) {
    return context.repository.getRun(workflowId, runId)
  }
  let output: NonNullable<WorkflowImageNodeRun['output']> | undefined
  let outputFailure = false
  if (task.status === 'succeeded') {
    try {
      output = await buildImageRunOutput(
        context,
        (await context.repository.getRun(workflowId, runId)) as WorkflowImageNodeRun,
        task,
      )
    } catch {
      outputFailure = true
    }
  }
  const taskError = task.error ? projectWorkflowImageTaskDiagnostic(task.error, 'task_error') : undefined
  const updated = await context.repository.updateRun(workflowId, runId, (current) => {
    if (current.mediaKind !== 'image' || current.nodeId !== origin.nodeId) return current
    if (current.taskId && current.taskId !== task.id) return current
    if (isTerminalRun(current)) return current
    if (current.status === 'running' && task.status === 'queued') return current
    const updatedAt = context.now()
    if (task.status === 'succeeded') {
      if (!output || outputFailure) {
        return {
          ...current,
          taskId: task.id,
          status: 'failed',
          error: createWorkflowImageDiagnostic({ kind: 'image_task_output_invalid' }),
          updatedAt,
          completedAt: task.finishedAt ?? updatedAt,
        }
      }
      return {
        ...current,
        taskId: task.id,
        status: 'succeeded',
        output,
        updatedAt,
        completedAt: task.finishedAt ?? updatedAt,
      }
    }
    if (task.status === 'failed' || task.status === 'cancelled' || task.status === 'submission_unknown') {
      return {
        ...current,
        taskId: task.id,
        status: task.status === 'submission_unknown' ? 'unknown' : task.status,
        ...(taskError ? { error: taskError } : {}),
        updatedAt,
        completedAt: task.finishedAt ?? updatedAt,
      }
    }
    return { ...current, taskId: task.id, status: task.status, updatedAt }
  })
  return updated
}

export async function reconcileImageTask(
  context: WorkflowRunnerContext,
  task: ImageTask,
): Promise<WorkflowNodeRun | undefined> {
  const origin = task.request.origin
  const binding = origin.kind === 'workflow' ? { workflowId: origin.workflowId, runId: origin.runId } : undefined
  if (!binding) return undefined
  try {
    return await applyImageTaskToRun(context, binding.workflowId, binding.runId, task)
  } catch (error) {
    if (error instanceof WorkflowRunNotFoundError) return undefined
    throw error
  }
}
