import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { useCallback, useMemo } from 'react'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../../shared/video'
import { isAudioGenerationViewStale } from '../../../components/workflow/audioGenerationController'
import { textNodeRunPresentation } from '../../../components/workflow/textNodeRunPresentation'
import { formatLocalizedCount, formatMessage, formatNumber, type LocalizedCountForms } from '../../../i18n'
import { connectedTextInput } from '../../../workflow/canvasWorkflowLoader'
import { isTextGenerationViewStale } from '../../../workflow/textGenerationState'
import {
  canvasGenerationDeletionImpact,
  shouldConfirmCanvasGenerationDeletion,
} from '../application/canvasDestructiveActionPolicy'

type CanvasWorkbenchDerivedStateOptions = Readonly<{
  activeGenerationCount: LocalizedCountForms
  audioGenerationViews: ReadonlyMap<string, AudioGenerationNodeViewDto>
  confirmGenerationNodeDeletion: string
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  language: InterfaceLanguage
  runs: readonly WorkflowNodeRun[]
  selectedNodeId: string | undefined
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
  workflow: WorkflowDocument
}>

const terminalGenerationStatuses = new Set(['cancelled', 'expired', 'failed', 'interrupted', 'succeeded'])

export const useCanvasWorkbenchDerivedState = ({
  activeGenerationCount,
  audioGenerationViews,
  confirmGenerationNodeDeletion,
  imageGenerationViews,
  language,
  runs,
  selectedNodeId,
  textGenerationViews,
  videoGenerationViews,
  workflow,
}: CanvasWorkbenchDerivedStateOptions) => {
  const selectedNode = workflow.nodes.find((node) => node.id === selectedNodeId)
  const selectedTextGenerationView =
    selectedNode?.type === 'text_generation' ? textGenerationViews.get(selectedNode.id) : undefined
  const selectedImageGenerationView =
    selectedNode?.type === 'image_generation' ? imageGenerationViews.get(selectedNode.id) : undefined
  const selectedRuns = useMemo(
    () => (selectedNodeId ? runs.filter((run) => run.nodeId === selectedNodeId) : []),
    [runs, selectedNodeId],
  )
  const generationRunsForDeletion = useMemo(() => {
    const runsById = new Map<string, Readonly<{ id: string; nodeId: string; status: string }>>()
    const add = (run: Readonly<{ id: string; nodeId: string; status: string }>): void => {
      if (!runsById.has(run.id)) runsById.set(run.id, run)
    }
    for (const run of runs) add(run)
    for (const view of textGenerationViews.values()) for (const run of view.runs) add(run)
    for (const view of imageGenerationViews.values()) for (const run of view.runs) add(run)
    for (const view of audioGenerationViews.values()) for (const run of view.runs) add(run)
    for (const view of videoGenerationViews.values()) for (const run of view.runs) add(run)
    return [...runsById.values()]
  }, [audioGenerationViews, imageGenerationViews, runs, textGenerationViews, videoGenerationViews])
  const activeCount = generationRunsForDeletion.filter((run) => {
      const textRun = textGenerationViews.get(run.nodeId)?.runs.find((candidate) => candidate.id === run.id)
      return textRun ? textNodeRunPresentation([textRun]).active : !terminalGenerationStatuses.has(run.status)
    }).length
  const activeRunsLabel = activeCount ? formatLocalizedCount(activeCount, language, activeGenerationCount) : ''

  const runsByNodeId = useMemo(() => {
    const grouped = new Map<string, WorkflowNodeRun[]>()
    for (const run of runs) {
      const nodeRuns = grouped.get(run.nodeId) ?? []
      nodeRuns.push(run)
      grouped.set(run.nodeId, nodeRuns)
    }
    return grouped
  }, [runs])
  const confirmNodeRemoval = useCallback(
    (nodeIds: ReadonlySet<string>): boolean => {
      const impact = canvasGenerationDeletionImpact(workflow, nodeIds, generationRunsForDeletion)
      if (!impact || !shouldConfirmCanvasGenerationDeletion(impact)) return true
      return window.confirm(
        formatMessage(confirmGenerationNodeDeletion, {
          activeCount: formatNumber(impact.activeRunCount, language),
          nodeCount: formatNumber(impact.generationNodeCount, language),
          runCount: formatNumber(impact.historicalRunCount, language),
        }),
      )
    },
    [confirmGenerationNodeDeletion, generationRunsForDeletion, language, workflow],
  )
  const historicalRunNodeIds = useMemo(
    () => new Set(generationRunsForDeletion.map((run) => run.nodeId)),
    [generationRunsForDeletion],
  )
  const modifiedNodeIds = useMemo(() => {
    const modified = new Set<string>()
    for (const node of workflow.nodes) {
      // Without a selected run there is no snapshot to compare against. Avoid resolving its upstream input.
      if (node.type === 'text_generation') {
        const view = textGenerationViews.get(node.id)
        if (!view?.selection?.runId) continue
        const input = connectedTextInput(workflow, node.id, node.data.prompt, textGenerationViews)
        if (isTextGenerationViewStale(node, input, view)) modified.add(node.id)
      }
      if (node.type === 'audio_generation') {
        const view = audioGenerationViews.get(node.id)
        if (!view?.selection?.runId) continue
        const input = connectedTextInput(workflow, node.id, node.data.prompt, textGenerationViews)
        if (isAudioGenerationViewStale(node, input, view)) modified.add(node.id)
      }
      if (node.type === 'video_generation' && videoGenerationViews.get(node.id)?.stale === true) {
        modified.add(node.id)
      }
    }
    return modified
  }, [audioGenerationViews, textGenerationViews, videoGenerationViews, workflow])

  return {
    activeRunsLabel,
    confirmNodeRemoval,
    historicalRunNodeIds,
    modifiedNodeIds,
    runsByNodeId,
    selectedImageGenerationView,
    selectedNode,
    selectedRuns,
    selectedTextGenerationView,
  }
}
