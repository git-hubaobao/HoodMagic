import type { WorkflowImageNodeRun, WorkflowNodeRun } from '@hoodmagic/video-core'
import { useCallback } from 'react'

import { useAudioResultNodeCreation } from '../../../components/workflow/WorkflowNodeComponents'
import { rendererErrorMessage } from '../../../i18n'
import {
  createImageResultNodeFromGenerationArtifact,
  createImageResultNodeFromRun,
  createVideoResultNode,
  hasWorkflowCapacityFor,
} from '../../../workflow/canvasModel'
import { commitAddedCanvasGraph } from '../application/canvasSemanticOperations'
import type { UseCanvasResultActionsOptions } from './canvasResultActionTypes'
import { useCanvasRunArtifactActions } from './useCanvasRunArtifactActions'

export const useCanvasResultActions = ({
  api,
  audioGenerationViews,
  centerPosition,
  commitDocument,
  historyRef,
  imageGenerationViews,
  language,
  languageRef,
  noDownloadTaskMessage,
  onDownloadTask,
  onError,
  onToast,
  persistenceRef,
  resultCreatedMessage,
  runCancelledMessage,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setSelectedEdgeIds,
  upsertRun,
}: UseCanvasResultActionsOptions) => {
  const selectCreatedNode = useCallback(
    (nodeId: string | undefined): void => {
      selectCanvasNodes(nodeId ? [nodeId] : [], nodeId)
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
      onToast(resultCreatedMessage, undefined, 'success')
    },
    [onToast, resultCreatedMessage, selectCanvasNodes, selectedEdgeIdsRef, setSelectedEdgeIds],
  )

  const runArtifactActions = useCanvasRunArtifactActions({
    api,
    languageRef,
    noDownloadTaskMessage,
    onDownloadTask,
    onError,
    onToast,
    runCancelledMessage,
    upsertRun,
  })

  const createResult = useCallback(
    (run: WorkflowNodeRun): boolean => {
      if (
        persistenceRef.current.status === 'conflict' ||
        !hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })
      ) {
        return false
      }
      const generator = historyRef.current.present.nodes.find((node) => node.id === run.nodeId)
      const position = generator
        ? { x: generator.position.x + 380, y: generator.position.y + 40 }
        : centerPosition(160, 40)
      try {
        const current = historyRef.current.present
        const next = createVideoResultNode(current, run, position)
        if (!commitAddedCanvasGraph(commitDocument, current, next)) return false
        selectCreatedNode(next.nodes.at(-1)?.id)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
        return false
      }
    },
    [centerPosition, commitDocument, historyRef, languageRef, onError, persistenceRef, selectCreatedNode],
  )

  const createImageResult = useCallback(
    (run: WorkflowImageNodeRun, outputId: string): boolean => {
      if (
        persistenceRef.current.status === 'conflict' ||
        !hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })
      ) {
        return false
      }
      const generator = historyRef.current.present.nodes.find((node) => node.id === run.nodeId)
      const position = generator
        ? { x: generator.position.x + 380, y: generator.position.y + 40 }
        : centerPosition(160, 40)
      try {
        const current = historyRef.current.present
        const next = createImageResultNodeFromRun(current, run, outputId, position)
        if (!commitAddedCanvasGraph(commitDocument, current, next)) return false
        selectCreatedNode(next.nodes.at(-1)?.id)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
        return false
      }
    },
    [centerPosition, commitDocument, historyRef, languageRef, onError, persistenceRef, selectCreatedNode],
  )

  const createV2ImageResult = useCallback(
    (nodeId: string, runId: string, artifactId: string): boolean => {
      if (
        persistenceRef.current.status === 'conflict' ||
        !hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })
      ) {
        return false
      }
      const artifact = imageGenerationViews
        .get(nodeId)
        ?.artifacts.find(
          (candidate) =>
            candidate.id === artifactId &&
            candidate.runId === runId &&
            candidate.nodeId === nodeId &&
            candidate.mediaKind === 'image' &&
            candidate.availability === 'available',
        )
      if (!artifact) return false
      const generator = historyRef.current.present.nodes.find((node) => node.id === nodeId)
      const position = generator
        ? { x: generator.position.x + 380, y: generator.position.y + 40 }
        : centerPosition(160, 40)
      try {
        const current = historyRef.current.present
        const next = createImageResultNodeFromGenerationArtifact(current, artifact, position)
        if (!commitAddedCanvasGraph(commitDocument, current, next)) return false
        selectCreatedNode(next.nodes.at(-1)?.id)
        return true
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
        return false
      }
    },
    [
      centerPosition,
      commitDocument,
      historyRef,
      imageGenerationViews,
      languageRef,
      onError,
      persistenceRef,
      selectCreatedNode,
    ],
  )

  const createV2AudioResult = useAudioResultNodeCreation({
    views: audioGenerationViews,
    getWorkflow: () => historyRef.current.present,
    positionFor: (nodeId) => {
      const source = historyRef.current.present.nodes.find((node) => node.id === nodeId)
      return source ? { x: source.position.x + 380, y: source.position.y + 40 } : centerPosition(160, 40)
    },
    commit: (next) => {
      const current = historyRef.current.present
      return commitAddedCanvasGraph(commitDocument, current, next)
    },
    onCreated: (nodeId) => selectCreatedNode(nodeId),
    language,
    onError,
  })

  return {
    createImageResult,
    createResult,
    createV2AudioResult,
    createV2ImageResult,
    ...runArtifactActions,
  }
}
