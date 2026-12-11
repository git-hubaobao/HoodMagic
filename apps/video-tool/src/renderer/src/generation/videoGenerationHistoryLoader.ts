import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'

import type { VideoToolApi, VideoToolSessionState } from '../../../shared/video'

type VideoGenerationHistoryApi = Pick<VideoToolApi, 'getWorkflowForCanvasItem' | 'getWorkflowRuntimeSnapshot'>

export type VideoGenerationHistorySnapshot = Readonly<{
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
}>

export const loadVideoGenerationHistory = async (
  api: VideoGenerationHistoryApi,
  session: VideoToolSessionState,
): Promise<VideoGenerationHistorySnapshot> => {
  const canvasItems = session.workspaceItems.filter((item) => item.kind === 'canvas')
  const snapshots = await Promise.all(
    canvasItems.map(async (item) => {
      const workflow = await api.getWorkflowForCanvasItem(item.id)
      return api.getWorkflowRuntimeSnapshot({ workflowId: workflow.id })
    }),
  )
  const runsById = new Map<string, GenerationRun>()
  const artifactsById = new Map<string, GenerationArtifact>()
  for (const snapshot of snapshots) {
    for (const run of snapshot.runs) {
      if (run.mediaKind === 'video' || run.mediaKind === 'image' || run.mediaKind === 'audio') runsById.set(run.id, run)
    }
    for (const artifact of snapshot.artifacts) {
      if (artifact.mediaKind === 'video' || artifact.mediaKind === 'image' || artifact.mediaKind === 'audio') artifactsById.set(artifact.id, artifact)
    }
  }
  const runs = [...runsById.values()].sort(
    (left, right) => right.acceptedAt.localeCompare(left.acceptedAt) || left.id.localeCompare(right.id),
  )
  const visibleRunIds = new Set(runs.map((run) => run.id))
  const artifacts = [...artifactsById.values()]
    .filter((artifact) => visibleRunIds.has(artifact.runId))
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) ||
        left.outputIndex - right.outputIndex ||
        left.id.localeCompare(right.id),
    )
  return Object.freeze({ runs: Object.freeze(runs), artifacts: Object.freeze(artifacts) })
}
