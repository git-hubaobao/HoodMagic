import type { WorkflowAudioGenerationNode, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import { useMemo } from 'react'
import type { AudioGenerationNodeViewDto } from '../../../../shared/video'

export const generatedAudioReferencesFor = (
  workflow: WorkflowDocument,
  targetNodeId: string | undefined,
  views: ReadonlyMap<string, AudioGenerationNodeViewDto>,
): ReadonlyMap<string, import('@hoodmagic/video-core').ResolvedWorkflowGeneratedAudioReference> =>
  new Map(
    workflow.edges.flatMap((edge) => {
      if (
        (targetNodeId !== undefined && edge.targetNodeId !== targetNodeId) ||
        edge.targetHandle !== 'referenceAudios' ||
        edge.sourceHandle !== 'audio'
      ) {
        return []
      }
      const sourceNode = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (sourceNode?.type !== 'audio_generation' && sourceNode?.type !== 'audio_result') return []
      const sourceViewId = sourceNode.type === 'audio_result' ? sourceNode.data.binding.sourceNodeId : sourceNode.id
      const view = views.get(sourceViewId)
      const binding =
        sourceNode.type === 'audio_result'
          ? sourceNode.data.binding
          : edge.binding?.mode === 'pinned'
            ? edge.binding
            : view?.selection
      if (!binding) return []
      const artifact = view?.artifacts.find(
        (candidate) =>
          candidate.id === binding.artifactId &&
          candidate.runId === binding.runId &&
          candidate.workflowId === workflow.id &&
          candidate.nodeId === sourceViewId &&
          candidate.mediaKind === 'audio' &&
          candidate.availability === 'available' &&
          candidate.locator.kind === 'controlled_local',
      )
      const run = view?.runs.find(
        (candidate) =>
          candidate.id === binding.runId &&
          candidate.workflowId === workflow.id &&
          candidate.nodeId === sourceViewId &&
          candidate.mediaKind === 'audio' &&
          candidate.status === 'succeeded',
      )
      if (!artifact || !run || artifact.locator.kind !== 'controlled_local') return []
      return [
        [
          edge.id,
          {
            sourceNodeId: sourceNode.id,
            workflowId: workflow.id,
            runId: run.id,
            artifactId: artifact.id,
            contentIdentity: artifact.contentIdentity,
            resolvedUrl: artifact.locator.url,
          },
        ] as const,
      ]
    }),
  )

export const useGeneratedAudioReferences = (
  workflow: WorkflowDocument,
  views: ReadonlyMap<string, AudioGenerationNodeViewDto>,
): ReadonlyMap<string, import('@hoodmagic/video-core').ResolvedWorkflowGeneratedAudioReference> =>
  useMemo(() => generatedAudioReferencesFor(workflow, undefined, views), [views, workflow])

export const audioViewNodeIds = (nodes: readonly WorkflowNode[]): readonly string[] => [
  ...new Set(
    nodes.flatMap((node) =>
      node.type === 'audio_generation'
        ? [node.id]
        : node.type === 'audio_result'
          ? [node.data.binding.sourceNodeId]
          : [],
    ),
  ),
]

export const audioGenerationMutationsDisabled = (
  mutationsDisabled: boolean,
  availability: Readonly<{ available: boolean; runtimeV2Enabled: boolean }>,
  view: AudioGenerationNodeViewDto | undefined,
): boolean =>
  mutationsDisabled || !availability.available || !availability.runtimeV2Enabled || view?.runtimeV2Enabled === false

export const isAudioGenerationViewStale = (
  node: WorkflowAudioGenerationNode,
  currentText: string,
  view: AudioGenerationNodeViewDto | undefined,
): boolean => {
  const selectedRun = view?.selection?.runId
    ? view.runs.find((candidate) => candidate.id === view.selection?.runId)
    : undefined
  if (!selectedRun) return false
  const input = selectedRun.inputSnapshot as Readonly<Record<string, unknown>>
  const configuration = selectedRun.configurationSnapshot as Readonly<Record<string, unknown>>
  const snapshotParameterState = configuration.parameterState
  const nodeParameterState = node.data.parameterState
  const sameParameterState =
    snapshotParameterState !== undefined
      ? JSON.stringify(snapshotParameterState) === JSON.stringify(nodeParameterState)
      : configuration.voice === node.data.voice &&
        configuration.format === node.data.responseFormat &&
        configuration.speed === node.data.speed
  const sameModel = typeof configuration.modelConfigId === 'string'
    ? configuration.modelConfigId === node.data.modelConfigId
    : configuration.providerId === node.data.providerId && configuration.model === node.data.model
  return (
    (input.prompt ?? input.text) !== currentText ||
    (input.creation !== undefined &&
      (JSON.stringify(input.creation) !== JSON.stringify({
        intent: node.data.audioIntent ?? (input.creation as { intent?: string }).intent,
        ...((input.creation as { intent?: string }).intent === 'music'
          ? {
              instrumental: node.data.audioContent?.instrumental ?? false,
              musicInputMode: node.data.audioContent?.musicInputMode ?? 'description',
              ...(node.data.audioContent?.musicInputMode === 'lyrics' &&
                node.data.audioContent.instrumental !== true
                ? { lyrics: node.data.audioContent.lyrics }
                : {}),
            }
          : (input.creation as { intent?: string }).intent === 'speech' &&
              node.data.audioContent?.speechInstruction?.trim()
            ? { speechInstruction: node.data.audioContent.speechInstruction }
            : {}),
      }))) ||
    !sameModel ||
    !sameParameterState
  )
}
