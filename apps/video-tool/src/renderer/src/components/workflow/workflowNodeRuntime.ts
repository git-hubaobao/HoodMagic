import {
  selectWorkflowNodeRunVersion,
  type WorkflowDocument,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'

import type { ArtifactPreviewError } from './ArtifactPreview'

export type WorkflowArtifactPreviewError = ArtifactPreviewError & Readonly<{ nodeId: string; runId?: string }>

export const reportWorkflowArtifactPreviewError = (
  reporter: ((error: WorkflowArtifactPreviewError) => void) | undefined,
  nodeId: string,
  runId: string | undefined,
  error: ArtifactPreviewError,
): WorkflowArtifactPreviewError => {
  const report = { ...error, nodeId, ...(runId ? { runId } : {}) }
  if (reporter) reporter(report)
  else console.warn('[workflow-artifact-preview]', report)
  return report
}

export const selectVideoRunForPreview = (
  workflow: WorkflowDocument,
  nodeId: string,
  runs: readonly WorkflowNodeRun[],
): WorkflowVideoNodeRun | undefined => {
  try {
    return selectWorkflowNodeRunVersion(workflow, nodeId, runs)
  } catch {
    return undefined
  }
}

const terminalStatuses = new Set<WorkflowNodeRun['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'interrupted',
])

export const isWorkflowNodeGenerationActive = (
  nodeId: string,
  runningNodeIds: ReadonlySet<string>,
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>,
): boolean =>
  runningNodeIds.has(nodeId) || (runsByNodeId.get(nodeId) ?? []).some((run) => !terminalStatuses.has(run.status))

export const clampNumber = (value: number, minimum: number, maximum: number): number =>
  Math.min(maximum, Math.max(minimum, value))
