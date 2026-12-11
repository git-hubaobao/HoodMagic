import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../shared/video'
import type { WorkflowRuntimeState } from './workflowRuntimeState'

const runsForNode = (
  state: WorkflowRuntimeState,
  nodeId: string,
  mediaKind: GenerationRun['mediaKind'],
): readonly GenerationRun[] =>
  Object.freeze(
    state.runIds
      .map((runId) => state.runsById[runId])
      .filter(
        (run): run is GenerationRun =>
          run?.workflowId === state.workflowId && run.nodeId === nodeId && run.mediaKind === mediaKind,
      )
      .sort(
        (left, right) =>
          right.submissionSequence - left.submissionSequence ||
          right.acceptedAt.localeCompare(left.acceptedAt) ||
          left.id.localeCompare(right.id),
      ),
  )

const artifactsForRuns = (
  state: WorkflowRuntimeState,
  runs: readonly GenerationRun[],
): readonly GenerationArtifact[] => {
  const runIds = new Set(runs.map((run) => run.id))
  return Object.freeze(
    state.artifactIds
      .map((artifactId) => state.artifactsById[artifactId])
      .filter(
        (artifact): artifact is GenerationArtifact =>
          artifact?.workflowId === state.workflowId && runIds.has(artifact.runId),
      )
      .sort(
        (left, right) =>
          left.outputIndex - right.outputIndex ||
          left.createdAt.localeCompare(right.createdAt) ||
          left.id.localeCompare(right.id),
      ),
  )
}

const activeArtifactFor = (
  artifacts: readonly GenerationArtifact[],
  artifactId: string | undefined,
): GenerationArtifact | undefined => (artifactId ? artifacts.find((artifact) => artifact.id === artifactId) : undefined)

export const projectTextGenerationView = (
  state: WorkflowRuntimeState,
  nodeId: string,
  previous?: TextGenerationNodeViewDto,
): TextGenerationNodeViewDto => {
  const previousRuns = new Map(previous?.runs.map((run) => [run.id, run]))
  const runs = Object.freeze(runsForNode(state, nodeId, 'text').map((run) => {
    const loaded = previousRuns.get(run.id)
    // Durable snapshots/events do not carry Main's transient execution facts.
    // Keep a node-view projection only while its exact durable identity is current;
    // a newer run revision must obtain fresh actions from Main, never infer them.
    if (run.execution || !loaded?.execution || loaded.revision !== run.revision ||
      loaded.workflowId !== run.workflowId || loaded.nodeId !== run.nodeId ||
      loaded.commandId !== run.commandId || loaded.commandFingerprint !== run.commandFingerprint ||
      loaded.status !== run.status || loaded.updatedAt !== run.updatedAt) return run
    return Object.freeze({ ...run, execution: loaded.execution })
  }))
  const artifacts = artifactsForRuns(state, runs)
  const selectionId = state.selectionIdByNodeId[nodeId]
  const selection = selectionId ? state.selectionsById[selectionId] : undefined
  const activeArtifact = activeArtifactFor(artifacts, selection?.artifactId)
  const activeText =
    activeArtifact?.locator.kind === 'inline_text'
      ? activeArtifact.locator.text
      : previous && previous.selection?.artifactId === selection?.artifactId
        ? previous.activeText
        : selection
          ? undefined
          : previous?.activeText
  return Object.freeze({
    runtimeV2Enabled: previous?.runtimeV2Enabled ?? true,
    runs,
    artifacts,
    ...(selection ? { selection } : {}),
    ...(activeText ? { activeText } : {}),
    ...(!selection && previous?.legacyProjection ? { legacyProjection: true as const } : {}),
    ...(previous?.stale === undefined ? {} : { stale: previous.stale }),
  })
}

export const projectImageGenerationView = (
  state: WorkflowRuntimeState,
  nodeId: string,
  previous?: ImageGenerationNodeViewDto,
): ImageGenerationNodeViewDto => {
  const runs = runsForNode(state, nodeId, 'image')
  const artifacts = artifactsForRuns(state, runs)
  const selectionId = state.selectionIdByNodeId[nodeId]
  const selection = selectionId ? state.selectionsById[selectionId] : undefined
  const activeArtifact = activeArtifactFor(artifacts, selection?.artifactId)
  return Object.freeze({
    runtimeV2Enabled: previous?.runtimeV2Enabled ?? true,
    runs,
    artifacts,
    ...(selection ? { selection } : {}),
    ...(activeArtifact ? { activeArtifact } : {}),
    ...(previous?.stale === undefined ? {} : { stale: previous.stale }),
  })
}

export const projectVideoGenerationView = (
  state: WorkflowRuntimeState,
  nodeId: string,
  previous?: VideoGenerationNodeViewDto,
): VideoGenerationNodeViewDto => {
  const runs = runsForNode(state, nodeId, 'video')
  const artifacts = artifactsForRuns(state, runs)
  const selectionId = state.selectionIdByNodeId[nodeId]
  const selection = selectionId ? state.selectionsById[selectionId] : undefined
  const activeArtifact = activeArtifactFor(artifacts, selection?.artifactId)
  return Object.freeze({
    runtimeV2Enabled: previous?.runtimeV2Enabled ?? true,
    runs,
    artifacts,
    ...(selection ? { selection } : {}),
    ...(activeArtifact ? { activeArtifact } : {}),
  })
}

export const projectAudioGenerationViews = (
  state: WorkflowRuntimeState,
  previous: ReadonlyMap<string, AudioGenerationNodeViewDto>,
): ReadonlyMap<string, AudioGenerationNodeViewDto> => {
  const nodeIds = new Set(
    state.runIds
      .map((runId) => state.runsById[runId])
      .filter((run): run is GenerationRun => run?.mediaKind === 'audio')
      .map((run) => run.nodeId),
  )
  for (const nodeId of previous.keys()) nodeIds.add(nodeId)
  const views = new Map<string, AudioGenerationNodeViewDto>()
  for (const nodeId of nodeIds) {
    const previousView = previous.get(nodeId)
    const runs = runsForNode(state, nodeId, 'audio')
    const artifacts = artifactsForRuns(state, runs)
    const selectionId = state.selectionIdByNodeId[nodeId]
    const selection = selectionId ? state.selectionsById[selectionId] : undefined
    const activeArtifact = activeArtifactFor(artifacts, selection?.artifactId)
    views.set(
      nodeId,
      Object.freeze({
        runtimeV2Enabled: previousView?.runtimeV2Enabled ?? true,
        runs,
        artifacts,
        ...(selection ? { selection } : {}),
        ...(activeArtifact ? { activeArtifact } : {}),
        ...(previousView?.stale === undefined ? {} : { stale: previousView.stale }),
      }),
    )
  }
  return views
}
