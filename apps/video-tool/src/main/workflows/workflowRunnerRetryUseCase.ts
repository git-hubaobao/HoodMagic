import {
  getWorkflowInputFingerprint,
  type WorkflowInputSnapshot,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { StaleWorkflowRevisionError } from './workflowRepository'
import type { WorkflowRunnerContext } from './workflowRunnerContext'
import type { RetryWorkflowRunRequest } from './workflowRunnerContracts'
import { ActiveWorkflowRunError, CommandIdConflictError } from './workflowRunnerErrors'
import { executeImageRetryRun } from './workflowRunnerImageExecution'
import {
  isTerminalRun,
  nextSubmissionSequence,
  type ResolvedWorkflowInput,
  retryRunCommandSignature,
} from './workflowRunnerRuntime'
import { resolveAndSubmitPreparedRun } from './workflowRunnerVideoExecution'
import { resolveStableInputs } from './workflowRunnerVideoReferences'

const clone = <T>(value: T): T => structuredClone(value)

export async function executeRetryRun(
  context: WorkflowRunnerContext,
  request: RetryWorkflowRunRequest,
): Promise<WorkflowNodeRun> {
  const signature = retryRunCommandSignature(request)
  if (!context.legacyImageWritesEnabled && !context.legacyVideoWritesEnabled) {
    throw new Error('Legacy workflow retry is read-only while generation V2 is enabled.')
  }
  const dispatchRun = await context.repository.getRun(request.workflowId, request.runId)
  if (dispatchRun.mediaKind === 'image') {
    if (!context.legacyImageWritesEnabled) {
      throw new Error('Legacy image workflow retry is read-only while image generation V2 is enabled.')
    }
  } else if (!context.legacyVideoWritesEnabled) {
    throw new Error('Legacy video workflow retry is read-only while video generation V2 is enabled.')
  }
  const delivered = await context.repository.findCommandDeliveryById(request.workflowId, request.commandId)
  if (delivered) {
    if (delivered.commandSignature !== signature) {
      throw new CommandIdConflictError(request.commandId)
    }
    return delivered.run
  }
  if (dispatchRun.mediaKind === 'image') return executeImageRetryRun(context, request, dispatchRun)
  const initial = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) {
        throw new CommandIdConflictError(request.commandId)
      }
      return { kind: 'delivered' as const, run: delivered.run }
    }

    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }

    const source = await context.repository.getRun(workflow.id, request.runId)
    if (source.mediaKind === 'image') {
      throw new Error('Workflow video retry source changed media kind.')
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, source.nodeId)
    const activeRun = nodeRuns.find((run) => !isTerminalRun(run))
    if (activeRun) {
      throw new ActiveWorkflowRunError(workflow.id, source.nodeId, activeRun.id)
    }

    const validatedSourceFingerprint = getWorkflowInputFingerprint(source.inputSnapshot)
    if (validatedSourceFingerprint !== source.inputFingerprint) {
      throw new Error('Workflow video retry source fingerprint is invalid.')
    }
    const hasCurrentSnapshot = source.inputSnapshot.tokenEstimateSnapshot !== undefined
    const inputSnapshot: WorkflowInputSnapshot = hasCurrentSnapshot
      ? clone(source.inputSnapshot)
      : {
          ...clone(source.inputSnapshot),
          tokenEstimateSnapshot: {
            draftMode: 'off',
            minimumFloorRequired: false,
          },
        }
    return {
      kind: 'resolve' as const,
      source: clone(source),
      input: {
        inputSnapshot,
        inputFingerprint: getWorkflowInputFingerprint(inputSnapshot),
        request: clone(source.request),
      } satisfies ResolvedWorkflowInput,
      ...(hasCurrentSnapshot ? {} : { legacySourceFingerprint: validatedSourceFingerprint }),
    }
  })

  if (initial.kind === 'delivered') {
    return initial.run
  }

  const resolved = await resolveStableInputs(context, request.workflowId, initial.input)
  const prepared = await context.repository.withWorkflowLock(request.workflowId, async (workflow) => {
    const delivered = await context.repository.findCommandDeliveryById(workflow.id, request.commandId)
    if (delivered) {
      if (delivered.commandSignature !== signature) {
        throw new CommandIdConflictError(request.commandId)
      }
      return { kind: 'delivered' as const, run: delivered.run }
    }

    if (workflow.revision !== request.expectedRevision) {
      throw new StaleWorkflowRevisionError(request.expectedRevision, workflow)
    }

    const source = await context.repository.getRun(workflow.id, request.runId)
    if (source.mediaKind === 'image') {
      throw new Error('Workflow video retry source changed media kind.')
    }
    const nodeRuns = await context.repository.listRuns(workflow.id, source.nodeId)
    const activeRun = nodeRuns.find((run) => !isTerminalRun(run))
    if (activeRun) {
      throw new ActiveWorkflowRunError(workflow.id, source.nodeId, activeRun.id)
    }

    const createdAt = context.now()
    const preparing: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: context.createRunId(),
      commandId: request.commandId,
      workflowId: workflow.id,
      nodeId: source.nodeId,
      status: 'preparing',
      submissionSequence: nextSubmissionSequence(nodeRuns),
      inputSnapshot: clone(resolved.inputSnapshot),
      inputFingerprint: resolved.inputFingerprint,
      ...('legacySourceFingerprint' in initial ? { legacySourceFingerprint: initial.legacySourceFingerprint } : {}),
      request: clone(resolved.request),
      createdAt,
      updatedAt: createdAt,
    }
    await context.repository.saveRun(preparing, { commandSignature: signature })
    return { kind: 'prepared' as const, workflow: clone(workflow), run: preparing }
  })

  if (prepared.kind === 'delivered') {
    return prepared.run
  }

  return resolveAndSubmitPreparedRun(context, prepared.workflow, prepared.run)
}
