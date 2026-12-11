import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  isWorkflowRunInputReference,
  resolveWorkflowGeneratedVideoReference,
  type WorkflowDocument,
  type WorkflowNodeRun,
  type WorkflowRunInputReferenceSnapshot,
} from '@hoodmagic/video-core'

import { getCopy, rendererError } from '../i18n'
import type { WorkflowAutosaveSnapshot } from './canvasLegacyAutosave'

const terminalRunStatuses = new Set<WorkflowNodeRun['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
])

const historicalReferenceWorkflow = (
  sourceRun: WorkflowNodeRun,
  reference: WorkflowRunInputReferenceSnapshot,
): WorkflowDocument => {
  if (sourceRun.mediaKind === 'image') {
    throw rendererError('canvasOperationFailed')
  }
  return {
    id: sourceRun.workflowId,
    projectId: sourceRun.workflowId,
    name: sourceRun.workflowId,
    version: 1,
    revision: 0,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      {
        id: reference.nodeId,
        type: 'video_generation',
        position: { x: 0, y: 0 },
        data: {
          label: reference.nodeId,
          provider: sourceRun.inputSnapshot.provider,
          model: sourceRun.inputSnapshot.model,
          resolution: sourceRun.inputSnapshot.resolution,
          ratio: sourceRun.inputSnapshot.ratio,
          duration: sourceRun.inputSnapshot.duration,
          generateAudio: sourceRun.inputSnapshot.generateAudio,
          enableWebSearch: sourceRun.inputSnapshot.enableWebSearch,
          watermark: sourceRun.inputSnapshot.watermark,
          returnLastFrame: sourceRun.inputSnapshot.returnLastFrame,
          selectedRunId: reference.source.runId,
        },
      },
    ],
    edges: [],
    createdAt: sourceRun.createdAt,
    updatedAt: sourceRun.updatedAt,
  }
}

const historicalGeneratedReferencesAvailable = (
  sourceRun: WorkflowNodeRun,
  runs: readonly WorkflowNodeRun[],
): boolean => {
  if (sourceRun.mediaKind === 'image') {
    return true
  }
  return sourceRun.inputSnapshot.references.filter(isWorkflowRunInputReference).every((reference) => {
    if (reference.source.workflowId !== sourceRun.workflowId) {
      return false
    }
    try {
      const resolved = resolveWorkflowGeneratedVideoReference(
        historicalReferenceWorkflow(sourceRun, reference),
        reference.nodeId,
        runs,
      )
      return (
        resolved.workflowId === reference.source.workflowId &&
        resolved.runId === reference.source.runId &&
        resolved.contentIdentity === reference.contentIdentity
      )
    } catch {
      return false
    }
  })
}

export type RetryRunPreflightInput = Readonly<{
  sourceRun: WorkflowNodeRun
  runs: readonly WorkflowNodeRun[]
  persistence: WorkflowAutosaveSnapshot
  providerReady?: boolean
  selectionInFlight: boolean
  locallySubmitting: boolean
  language?: InterfaceLanguage
}>

export const getRetryRunDisabledReason = ({
  sourceRun,
  runs,
  persistence,
  providerReady,
  selectionInFlight,
  locallySubmitting,
  language = 'en',
}: RetryRunPreflightInput): string | undefined => {
  const reasons = getCopy(language).canvas.reasons
  const messages = {
    conflict: reasons.retryConflict,
    selection: reasons.retrySelection,
    submitting: reasons.retrySubmitting,
    terminal: reasons.retryTerminal,
    active: reasons.activeVersion,
    provider: reasons.retryProvider,
    upstream: reasons.upstreamRunRequired,
  }

  if (persistence.status === 'conflict') {
    return messages.conflict
  }
  if (selectionInFlight) {
    return messages.selection
  }
  if (locallySubmitting) {
    return messages.submitting
  }
  if (!terminalRunStatuses.has(sourceRun.status)) {
    return messages.terminal
  }
  if (
    runs.some(
      (run) => run.id !== sourceRun.id && run.nodeId === sourceRun.nodeId && !terminalRunStatuses.has(run.status),
    )
  ) {
    return messages.active
  }
  if (!historicalGeneratedReferencesAvailable(sourceRun, runs)) {
    return messages.upstream
  }

  if (sourceRun.mediaKind === 'image') {
    return messages.provider
  }
  return providerReady === false ? messages.provider : undefined
}

export type RetrySubmissionPreflightOptions<Acknowledged, Result> = Readonly<{
  getDisabledReason: () => string | undefined
  waitForSelection: () => Promise<unknown>
  flush: () => Promise<Acknowledged>
  submit: (acknowledged: Acknowledged) => Promise<Result>
}>

export const submitRetryWithPreflight = async <Acknowledged, Result>({
  getDisabledReason,
  waitForSelection,
  flush,
  submit,
}: RetrySubmissionPreflightOptions<Acknowledged, Result>): Promise<Result> => {
  const initialReason = getDisabledReason()
  if (initialReason) {
    throw new Error(initialReason)
  }

  await waitForSelection()
  const acknowledged = await flush()
  const finalReason = getDisabledReason()
  if (finalReason) {
    throw new Error(finalReason)
  }
  return submit(acknowledged)
}
