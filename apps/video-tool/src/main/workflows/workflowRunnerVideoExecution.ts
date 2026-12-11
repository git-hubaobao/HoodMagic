import {
  buildWorkflowVideoRequestWithGeneratedImages,
  getWorkflowInputFingerprint,
  isTerminalVideoTaskStatus,
  isWorkflowGeneratedImageInputReference,
  type VideoGenerationRequest,
  type VideoProviderType,
  type VideoTask,
  type VideoTaskOrigin,
  type WorkflowDocument,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import type { WorkflowRunBinding } from './workflowRunnerInFlightRegistry'
import { getTaskOutput, isTerminalRun, toTaskError } from './workflowRunnerRuntime'
import { validateProviderConfiguration } from './workflowRunnerVideoValidation'
import { resolveGeneratedImageTransportReference } from './workflowV2ImageReferences'

const clone = <T>(value: T): T => structuredClone(value)

const resolveGeneratedImageReferenceRoute = (videoProvider: VideoProviderType) =>
  ({ videoProvider, referenceTransport: 'public_url' as const })

export async function submitPreparedRun(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  run: WorkflowVideoNodeRun,
  request: VideoGenerationRequest = run.request,
): Promise<WorkflowNodeRun> {
  const origin: VideoTaskOrigin = {
    kind: 'workflow',
    projectId: workflow.projectId,
    workflowId: workflow.id,
    nodeId: run.nodeId,
    runId: run.id,
  }

  let task: VideoTask
  try {
    task = await context.coordinator.createTask(clone(request), origin, {
      tokenEstimateSnapshot: clone(
        run.inputSnapshot.tokenEstimateSnapshot ?? {
          draftMode: 'off',
          minimumFloorRequired: false,
        },
      ),
      ...(run.inputSnapshot.routingSnapshot ? { routingSnapshot: clone(run.inputSnapshot.routingSnapshot) } : {}),
    })
  } catch (error) {
    return context.repository.updateRun(workflow.id, run.id, (current) => {
      if (isTerminalRun(current)) {
        return current
      }
      const completedAt = context.now()
      return {
        ...current,
        status: 'failed',
        error: toTaskError(error),
        updatedAt: completedAt,
        completedAt,
      }
    })
  }

  return applyTaskToRun(context, workflow.id, run.id, task)
}

export async function resolveAndSubmitPreparedRun(
  context: WorkflowRunnerContext,
  workflow: WorkflowDocument,
  run: WorkflowVideoNodeRun,
): Promise<WorkflowNodeRun> {
  const generatedReferences = run.inputSnapshot.references.filter(isWorkflowGeneratedImageInputReference)
  let finalRequest = clone(run.request)
  if (generatedReferences.length > 0) {
    const resolver = context.imageArtifactReferenceResolver
    if (!resolver) {
      return failPreparedRun(context, workflow.id, run.id, 'promotion_configuration_unavailable')
    }
    const data = await context.dataStore.read()
    const catalogRouting =
      !run.inputSnapshot.routingSnapshot && run.inputSnapshot.modelConfigId
        ? await context.resolveVideoGenerationConfig?.(run.inputSnapshot.modelConfigId)
        : undefined
    const requestLegacyProvider = run.request.provider
    if (!run.inputSnapshot.routingSnapshot && !catalogRouting && requestLegacyProvider === 'minimax') {
      return failPreparedRun(context, workflow.id, run.id, 'promotion_configuration_unavailable')
    }
    const providerConfig = run.inputSnapshot.routingSnapshot
      ? await context.resolveVideoRoutingConfig?.(run.inputSnapshot.routingSnapshot)
      : catalogRouting
        ? catalogRouting.config
        : requestLegacyProvider && requestLegacyProvider !== 'minimax'
          ? ((await context.resolveLegacyVideoConfig?.(requestLegacyProvider, run.request.model)) ??
            data.settings.providers?.[requestLegacyProvider])
          : undefined
    if (!providerConfig) return failPreparedRun(context, workflow.id, run.id, 'promotion_configuration_unavailable')
    const routedProvider =
      run.inputSnapshot.routingSnapshot?.legacyProvider ?? catalogRouting?.legacyProvider ?? requestLegacyProvider
    if (!routedProvider) return failPreparedRun(context, workflow.id, run.id, 'promotion_configuration_unavailable')
    const referenceRoute = resolveGeneratedImageReferenceRoute(routedProvider)
    const started = generatedReferences.map((reference) =>
      resolveGeneratedImageTransportReference({
        workflow,
        reference,
        ...(context.generationImageQueries ? { generationQueries: context.generationImageQueries } : {}),
        imageArtifacts: data.imageArtifacts,
        objectStorageConfig: data.settings.objectStorage,
        repository: context.repository,
        resolver,
        ...(context.generationArtifactTransport ? { artifactTransport: context.generationArtifactTransport } : {}),
        ...referenceRoute,
      }),
    )
    const settled = await Promise.allSettled(started)
    if (settled.some((result) => result.status === 'rejected')) {
      return failPreparedRun(context, workflow.id, run.id, 'workflow_reference_preparation_failed')
    }
    try {
      finalRequest = buildWorkflowVideoRequestWithGeneratedImages(
        run.request,
        run.inputSnapshot,
        settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
      )
    } catch {
      return failPreparedRun(context, workflow.id, run.id, 'workflow_reference_preparation_failed')
    }
  }
  try {
    const currentData = await context.dataStore.read()
    if (!finalRequest.modelConfigId) {
      const legacyProvider = finalRequest.provider
      if (!legacyProvider) throw new Error('Workflow run requires a legacy provider configuration.')
      if (legacyProvider === 'minimax') throw new Error('MiniMax workflow runs require a V5 model configuration.')
      const currentConfig =
        currentData.settings.providers?.[legacyProvider] ??
        (await context.resolveLegacyVideoConfig?.(legacyProvider, finalRequest.model))
      if (!currentConfig) throw new Error('Workflow run requires a legacy provider configuration.')
      validateProviderConfiguration(context, finalRequest, currentConfig)
    }
  } catch {
    return failPreparedRun(context, workflow.id, run.id, 'workflow_reference_preparation_failed')
  }
  const submitting = await context.repository.updateRun(workflow.id, run.id, (current) => ({
    ...current,
    status: 'submitting',
    updatedAt: context.now(),
  }))
  if (submitting.mediaKind === 'image') throw new Error('Workflow video run changed media kind during preparation.')
  return submitPreparedRun(context, workflow, submitting, finalRequest)
}

export function failPreparedRun(
  context: WorkflowRunnerContext,
  workflowId: string,
  runId: string,
  code: string,
): Promise<WorkflowNodeRun> {
  return context.repository.updateRun(workflowId, runId, (current) => {
    const completedAt = context.now()
    return {
      ...current,
      status: 'failed',
      error: { code, message: 'Workflow reference preparation failed.' },
      updatedAt: completedAt,
      completedAt,
    }
  })
}

export async function getTaskBinding(
  context: WorkflowRunnerContext,
  task: VideoTask,
): Promise<WorkflowRunBinding | undefined> {
  const knownBinding = context.inFlight.getTaskBinding(task.id)
  if (knownBinding) {
    return knownBinding
  }
  if (task.origin?.kind !== 'workflow') {
    const persisted = (await context.repository.listAllRuns()).filter(
      (run) => run.mediaKind !== 'image' && run.taskId === task.id,
    )
    if (persisted.length > 1) throw new Error(`Workflow task binding is ambiguous: ${task.id}`)
    const [match] = persisted
    return match ? { workflowId: match.workflowId, runId: match.id } : undefined
  }
  return { workflowId: task.origin.workflowId, runId: task.origin.runId }
}

export async function applyTaskToRun(
  context: WorkflowRunnerContext,
  workflowId: string,
  runId: string,
  task: VideoTask,
): Promise<WorkflowNodeRun> {
  let updated = await context.repository
    .updateRun(workflowId, runId, (current) => {
      if (current.mediaKind === 'image') {
        return current
      }
      if (current.taskId && current.taskId !== task.id) {
        return current
      }
      if (isTerminalRun(current)) {
        return current
      }

      const terminal = isTerminalVideoTaskStatus(task.status)
      const output = terminal ? getTaskOutput(task) : undefined
      const updatedAt = context.now()
      const routingSnapshot =
        task.protocol &&
        task.provider !== 'minimax' &&
        task.providerProfileId &&
        task.providerBaseUrl &&
        task.upstreamModel
          ? {
              providerProfileId: task.providerProfileId,
              providerBaseUrl: task.providerBaseUrl,
              protocol: task.protocol,
              upstreamModel: task.upstreamModel,
              legacyProvider: task.provider,
            }
          : undefined
      const inputSnapshot = routingSnapshot ? { ...current.inputSnapshot, routingSnapshot } : current.inputSnapshot
      const request = routingSnapshot
        ? {
            ...current.request,
            provider: task.provider,
            model: routingSnapshot.upstreamModel,
            ...(task.modelConfigId ? { modelConfigId: task.modelConfigId } : {}),
          }
        : current.request
      return {
        ...current,
        status: task.status,
        taskId: task.id,
        ...(routingSnapshot
          ? {
              inputSnapshot,
              inputFingerprint: getWorkflowInputFingerprint(inputSnapshot),
              request,
            }
          : {}),
        ...(terminal && output ? { output } : {}),
        ...(terminal && task.error ? { error: clone(task.error) } : {}),
        updatedAt,
        ...(terminal ? { completedAt: task.completedAt ?? updatedAt } : {}),
      }
    })
    .catch((error) => {
      context.inFlight.releaseTask(task.id)
      throw error
    })
  if (updated.taskId === task.id && isTerminalRun(updated) && (task.localFilePath || task.localFileUrl)) {
    updated = await context.repository
      .enrichTerminalRunOutput(workflowId, runId, task.id, {
        ...(task.localFilePath ? { localFilePath: task.localFilePath } : {}),
        ...(task.localFileUrl ? { localFileUrl: task.localFileUrl } : {}),
      })
      .catch((error) => {
        context.inFlight.releaseTask(task.id)
        throw error
      })
  }
  if (updated.taskId === task.id && !isTerminalRun(updated) && !isTerminalVideoTaskStatus(task.status)) {
    context.inFlight.bindTask(task.id, { workflowId, runId })
  } else {
    context.inFlight.releaseTask(task.id)
  }
  return updated
}
