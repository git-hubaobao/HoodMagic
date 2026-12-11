import {
  type GenerationCompatibilityView,
  type LegacyImageRun,
  type LegacyImageRunProjection,
  type LegacyVideoRun,
  type LegacyVideoRunProjection,
  projectLegacyImageRun,
  projectLegacyVideoRun,
  readGenerationCompatibilityView,
} from '@hoodmagic/generation-core'
import type { WorkflowImageNodeRun, WorkflowNodeRun, WorkflowVideoNodeRun } from '@hoodmagic/video-core'

export type GenerationCompatibilityShadow = Readonly<{
  runtimeV2Enabled: boolean
  readOnly: true
  legacyRunCount: number
  view: GenerationCompatibilityView
}>

const asLegacyImageRun = (run: WorkflowImageNodeRun): LegacyImageRun => ({
  id: run.id,
  commandId: run.commandId,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  status: run.status,
  inputSnapshot: run.inputSnapshot,
  ...(run.taskId ? { taskId: run.taskId } : {}),
  ...(run.output ? { output: run.output } : {}),
  ...(run.error ? { error: run.error } : {}),
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  ...(run.completedAt ? { completedAt: run.completedAt } : {}),
})

const asLegacyVideoRun = (run: WorkflowVideoNodeRun): LegacyVideoRun => ({
  id: run.id,
  commandId: run.commandId,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  status: run.status,
  inputSnapshot: run.inputSnapshot,
  request: run.request,
  ...(run.taskId ? { taskId: run.taskId } : {}),
  ...(run.output ? { output: run.output } : {}),
  ...(run.error ? { error: run.error } : {}),
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  ...(run.completedAt ? { completedAt: run.completedAt } : {}),
})

/**
 * Converts one persisted legacy workflow-run record with the same core
 * projectors used by the read-only compatibility view.  B13's indexed import
 * intentionally has no independent field mapping to keep its semantics
 * identical to rollback-mode presentation.
 */
export const projectWorkflowLegacyRun = (
  run: WorkflowNodeRun,
  submissionSequence: number,
): LegacyImageRunProjection | LegacyVideoRunProjection => {
  if (run.mediaKind === 'image') return projectLegacyImageRun(asLegacyImageRun(run), submissionSequence)
  if (run.mediaKind === 'video') return projectLegacyVideoRun(asLegacyVideoRun(run), submissionSequence)
  throw new Error(`Unsupported legacy workflow run media kind: ${(run as { mediaKind?: unknown }).mediaKind}`)
}

export const projectLegacyGenerationCompatibility = (
  legacyRuns: readonly WorkflowNodeRun[],
  runtimeV2Enabled: boolean,
): GenerationCompatibilityShadow => {
  const legacyImageRuns: LegacyImageRun[] = []
  const legacyVideoRuns: LegacyVideoRun[] = []
  for (const run of legacyRuns) {
    if (run.mediaKind === 'image') legacyImageRuns.push(asLegacyImageRun(run))
    else legacyVideoRuns.push(asLegacyVideoRun(run))
  }
  const view = readGenerationCompatibilityView({
    flags: { generationRuntimeV2: runtimeV2Enabled },
    legacyImageRuns,
    legacyVideoRuns,
  })
  return Object.freeze({
    runtimeV2Enabled,
    readOnly: true,
    legacyRunCount: legacyRuns.length,
    view,
  })
}
