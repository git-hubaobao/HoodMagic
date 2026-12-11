import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowImageNodeRun, WorkflowNodeRun, WorkflowPosition } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'
import { assertWorkflowCapacityFor } from './canvasCapacityModel'
import { cloneCanvasModelValue, createCanvasSequentialId, safeCanvasImageSnapshot } from './canvasModelInternals'

export const createVideoResultNode = (
  workflow: WorkflowDocument,
  run: WorkflowNodeRun,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  if (run.mediaKind === 'image' || run.status !== 'succeeded' || !run.output) {
    throw rendererError('successfulResultOnly')
  }

  const id = createCanvasSequentialId(workflow, 'video-result')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'video_result',
        position: cloneCanvasModelValue(position),
        data: {
          name: `Video result ${id.slice('video-result-'.length)}`,
          source: { kind: 'node_run', workflowId: workflow.id, runId: run.id },
          snapshot: cloneCanvasModelValue(run.output),
        },
      },
    ],
  }
}

export const createImageResultNodeFromArtifact = (
  workflow: WorkflowDocument,
  artifact: ImageArtifactPublicDto,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const snapshot = safeCanvasImageSnapshot(artifact)
  const id = createCanvasSequentialId(workflow, 'image-result')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'image_result',
        position: cloneCanvasModelValue(position),
        data: {
          name: `Image result ${id.slice('image-result-'.length)}`,
          source: { kind: 'image_artifact', artifactId: artifact.id },
          snapshot,
        },
      },
    ],
  }
}

export const createImageResultNodeFromRun = (
  workflow: WorkflowDocument,
  run: WorkflowNodeRun,
  outputId: string,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const sourceNode = workflow.nodes.find((node) => node.id === run.nodeId)
  if (
    run.mediaKind !== 'image' ||
    run.workflowId !== workflow.id ||
    run.status !== 'succeeded' ||
    !run.output ||
    sourceNode?.type !== 'image_generation' ||
    !outputId.trim()
  ) {
    throw rendererError('successfulResultOnly')
  }
  const outputs = run.output.artifacts.filter((output) => output.source.outputId === outputId)
  const output = outputs.length === 1 ? outputs[0] : undefined
  if (
    !output ||
    output.source.workflowId !== workflow.id ||
    output.source.runId !== run.id ||
    output.source.artifactId !== output.snapshot.id ||
    output.source.outputId !== output.snapshot.outputId ||
    output.snapshot.taskId !== run.taskId ||
    output.contentHash !== output.snapshot.contentHash
  ) {
    throw rendererError('successfulResultOnly')
  }
  const snapshot = safeCanvasImageSnapshot(output.snapshot)
  const id = createCanvasSequentialId(workflow, 'image-result')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'image_result',
        position: cloneCanvasModelValue(position),
        data: {
          name: `Image result ${id.slice('image-result-'.length)}`,
          source: cloneCanvasModelValue(output.source),
          snapshot,
        },
      },
    ],
  }
}

export const createImageResultNodeFromGenerationArtifact = (
  workflow: WorkflowDocument,
  artifact: GenerationArtifact,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const sourceNode = workflow.nodes.find((node) => node.id === artifact.nodeId)
  if (
    artifact.mediaKind !== 'image' ||
    artifact.workflowId !== workflow.id ||
    artifact.availability !== 'available' ||
    sourceNode?.type !== 'image_generation' ||
    !artifact.id.trim() ||
    !artifact.runId.trim()
  ) {
    throw rendererError('successfulResultOnly')
  }
  const id = createCanvasSequentialId(workflow, 'image-result')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'image_result',
        position: cloneCanvasModelValue(position),
        data: {
          name: `Image result ${id.slice('image-result-'.length)}`,
          binding: {
            mode: 'pinned',
            sourceNodeId: artifact.nodeId,
            runId: artifact.runId,
            artifactId: artifact.id,
          },
        },
      },
    ],
  }
}

export const createAudioResultNodeFromGenerationArtifact = (
  workflow: WorkflowDocument,
  artifact: GenerationArtifact,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const sourceNode = workflow.nodes.find((node) => node.id === artifact.nodeId)
  if (
    artifact.mediaKind !== 'audio' ||
    artifact.workflowId !== workflow.id ||
    artifact.availability !== 'available' ||
    artifact.locator.kind !== 'controlled_local' ||
    sourceNode?.type !== 'audio_generation' ||
    !artifact.id.trim() ||
    !artifact.runId.trim()
  ) {
    throw rendererError('successfulResultOnly')
  }
  const id = createCanvasSequentialId(workflow, 'audio-result')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'audio_result',
        position: cloneCanvasModelValue(position),
        data: {
          name: `Audio result ${id.slice('audio-result-'.length)}`,
          binding: {
            mode: 'pinned',
            sourceNodeId: artifact.nodeId,
            runId: artifact.runId,
            artifactId: artifact.id,
          },
        },
      },
    ],
  }
}

export const selectImageNodeRunOutput = (
  workflow: WorkflowDocument,
  nodeId: string,
  runId: string,
  outputId: string,
  runs: readonly WorkflowNodeRun[],
): WorkflowDocument => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  const run = runs.find(
    (candidate): candidate is WorkflowImageNodeRun =>
      candidate.mediaKind === 'image' &&
      candidate.id === runId &&
      candidate.workflowId === workflow.id &&
      candidate.nodeId === nodeId,
  )
  const outputs =
    run?.status === 'succeeded' && run.output
      ? run.output.artifacts.filter((output) => output.source.outputId === outputId)
      : []
  if (node?.type !== 'image_generation' || !runId.trim() || !outputId.trim() || outputs.length !== 1) {
    throw rendererError('canvasOperationFailed')
  }
  return {
    ...workflow,
    nodes: workflow.nodes.map((candidate) =>
      candidate.id === nodeId && candidate.type === 'image_generation'
        ? { ...candidate, data: { ...candidate.data, selectedRunId: runId, selectedOutputId: outputId } }
        : candidate,
    ),
  }
}
