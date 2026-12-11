import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowNode, WorkflowNodeRun } from '@hoodmagic/video-core'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
} from '../../../../../shared/video'

export type CanvasNodeKeyboardIntent =
  | 'open-inspector'
  | 'run-or-cancel'
  | 'select-previous-result'
  | 'select-next-result'

export type CanvasNodeKeyboardAction =
  | Readonly<{ type: 'open-inspector'; nodeId: string }>
  | Readonly<{ type: 'run-node'; nodeId: string }>
  | Readonly<{ type: 'cancel-legacy-run'; nodeId: string; runId: string }>
  | Readonly<{
      type: 'cancel-generation-run'
      mediaKind: 'audio' | 'image' | 'text'
      nodeId: string
      runId: string
    }>
  | Readonly<{ type: 'select-legacy-output'; nodeId: string; runId: string; outputId?: string }>
  | Readonly<{
      type: 'pin-generation-artifact'
      mediaKind: 'audio' | 'image' | 'text'
      nodeId: string
      runId: string
      artifactId: string
    }>

export type CanvasNodeKeyboardState = Readonly<{
  selectedNodeId?: string
  workflow: WorkflowDocument
  runs: readonly WorkflowNodeRun[]
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  audioGenerationViews: ReadonlyMap<string, AudioGenerationNodeViewDto>
}>

type KeyboardEventLike = Readonly<{
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}>

type ResultCandidate = Readonly<{
  action: Extract<CanvasNodeKeyboardAction, { type: 'pin-generation-artifact' | 'select-legacy-output' }>
  selectionKeys: readonly string[]
}>

const terminalGenerationStatuses = new Set(['cancelled', 'failed', 'interrupted', 'succeeded'])
const terminalLegacyStatuses = new Set(['cancelled', 'expired', 'failed', 'interrupted', 'succeeded'])

export const canvasNodeKeyboardIntentForKeydown = (event: KeyboardEventLike): CanvasNodeKeyboardIntent | undefined => {
  const commandModifier = event.ctrlKey || event.metaKey
  if (commandModifier && !event.altKey && !event.shiftKey && event.key === 'Enter') return 'run-or-cancel'
  if (!commandModifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'i') return 'open-inspector'
  if (!commandModifier && event.altKey && !event.shiftKey && event.key === 'ArrowLeft') {
    return 'select-previous-result'
  }
  if (!commandModifier && event.altKey && !event.shiftKey && event.key === 'ArrowRight') {
    return 'select-next-result'
  }
  return undefined
}

const selectedNode = (state: CanvasNodeKeyboardState): WorkflowNode | undefined =>
  state.selectedNodeId ? state.workflow.nodes.find((node) => node.id === state.selectedNodeId) : undefined

const generationViewFor = (
  state: CanvasNodeKeyboardState,
  node: WorkflowNode,
):
  | Readonly<{
      mediaKind: 'audio' | 'image' | 'text'
      view: AudioGenerationNodeViewDto | ImageGenerationNodeViewDto | TextGenerationNodeViewDto
    }>
  | undefined => {
  if (node.type === 'text_generation') {
    const view = state.textGenerationViews.get(node.id)
    return view?.runtimeV2Enabled === false ? undefined : view ? { mediaKind: 'text', view } : undefined
  }
  if (node.type === 'image_generation') {
    const view = state.imageGenerationViews.get(node.id)
    return view?.runtimeV2Enabled === false ? undefined : view ? { mediaKind: 'image', view } : undefined
  }
  if (node.type === 'audio_generation') {
    const view = state.audioGenerationViews.get(node.id)
    return view?.runtimeV2Enabled === false ? undefined : view ? { mediaKind: 'audio', view } : undefined
  }
  return undefined
}

const activeGenerationRun = (runs: readonly GenerationRun[]): GenerationRun | undefined =>
  runs.find((run) => !terminalGenerationStatuses.has(run.status))

const activeLegacyRun = (runs: readonly WorkflowNodeRun[], nodeId: string): WorkflowNodeRun | undefined =>
  runs.find((run) => run.nodeId === nodeId && !terminalLegacyStatuses.has(run.status))

const generationResultCandidates = (
  nodeId: string,
  mediaKind: 'audio' | 'image' | 'text',
  view: AudioGenerationNodeViewDto | ImageGenerationNodeViewDto | TextGenerationNodeViewDto,
): readonly ResultCandidate[] =>
  view.runs.flatMap((run) => {
    if (run.status !== 'succeeded') return []
    return view.artifacts
      .filter(
        (artifact) =>
          artifact.nodeId === nodeId &&
          artifact.runId === run.id &&
          artifact.mediaKind === mediaKind &&
          artifact.availability === 'available',
      )
      .sort(compareGenerationArtifacts)
      .map((artifact) => ({
        action: {
          type: 'pin-generation-artifact' as const,
          mediaKind,
          nodeId,
          runId: run.id,
          artifactId: artifact.id,
        },
        selectionKeys: [artifact.id],
      }))
  })

const compareGenerationArtifacts = (left: GenerationArtifact, right: GenerationArtifact): number =>
  left.outputIndex - right.outputIndex ||
  Number(right.isPrimary) - Number(left.isPrimary) ||
  left.id.localeCompare(right.id)

const legacyResultCandidates = (node: WorkflowNode, runs: readonly WorkflowNodeRun[]): readonly ResultCandidate[] => {
  if (node.type !== 'image_generation' && node.type !== 'video_generation') return []
  return runs.flatMap((run) => {
    if (run.nodeId !== node.id || run.status !== 'succeeded' || !run.output) return []
    const output = run.output
    if (run.mediaKind === 'image' && 'artifacts' in output) {
      return output.artifacts.map((candidate) => ({
        action: {
          type: 'select-legacy-output' as const,
          nodeId: node.id,
          runId: run.id,
          outputId: candidate.source.outputId,
        },
        selectionKeys: [candidate.source.outputId, candidate.source.artifactId],
      }))
    }
    if (
      !('availability' in output) ||
      output.availability !== 'available' ||
      !(output.localFileUrl ?? output.videoUrl)
    ) {
      return []
    }
    return [
      {
        action: { type: 'select-legacy-output' as const, nodeId: node.id, runId: run.id },
        selectionKeys: [run.id],
      },
    ]
  })
}

const currentSelectionKeys = (
  node: WorkflowNode,
  generationView:
    | Readonly<{
        view: AudioGenerationNodeViewDto | ImageGenerationNodeViewDto | TextGenerationNodeViewDto
      }>
    | undefined,
): readonly string[] => {
  if (generationView?.view.selection?.artifactId) return [generationView.view.selection.artifactId]
  if (node.type === 'image_generation') {
    return [
      node.data.selection?.artifactId,
      node.data.selection?.runId,
      node.data.selectedOutputId,
      node.data.selectedRunId,
    ].filter((value): value is string => typeof value === 'string')
  }
  if (node.type === 'video_generation') {
    return [node.data.selection?.artifactId, node.data.selection?.runId, node.data.selectedRunId].filter(
      (value): value is string => typeof value === 'string',
    )
  }
  return []
}

const adjacentResult = (
  candidates: readonly ResultCandidate[],
  selectedKeys: readonly string[],
  direction: -1 | 1,
): CanvasNodeKeyboardAction | undefined => {
  if (candidates.length === 0) return undefined
  const current = candidates.findIndex((candidate) => candidate.selectionKeys.some((key) => selectedKeys.includes(key)))
  const nextIndex =
    current < 0
      ? direction > 0
        ? 0
        : candidates.length - 1
      : (current + direction + candidates.length) % candidates.length
  if (current === nextIndex) return undefined
  return candidates[nextIndex]?.action
}

export const resolveCanvasNodeKeyboardAction = (
  intent: CanvasNodeKeyboardIntent,
  state: CanvasNodeKeyboardState,
): CanvasNodeKeyboardAction | undefined => {
  const node = selectedNode(state)
  if (!node) return undefined
  if (intent === 'open-inspector') return { type: 'open-inspector', nodeId: node.id }

  const generationView = generationViewFor(state, node)
  if (intent === 'run-or-cancel') {
    const activeV2 = generationView ? activeGenerationRun(generationView.view.runs) : undefined
    if (activeV2 && generationView) {
      return {
        type: 'cancel-generation-run',
        mediaKind: generationView.mediaKind,
        nodeId: node.id,
        runId: activeV2.id,
      }
    }
    const activeLegacy = activeLegacyRun(state.runs, node.id)
    if (activeLegacy) return { type: 'cancel-legacy-run', nodeId: node.id, runId: activeLegacy.id }
    return node.type.endsWith('_generation') ? { type: 'run-node', nodeId: node.id } : undefined
  }

  const candidates = generationView
    ? generationResultCandidates(node.id, generationView.mediaKind, generationView.view)
    : legacyResultCandidates(node, state.runs)
  return adjacentResult(
    candidates,
    currentSelectionKeys(node, generationView),
    intent === 'select-next-result' ? 1 : -1,
  )
}
