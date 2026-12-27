import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { canvasAudioDefaults, canvasImageDefaults, canvasVideoDefaults } from '../../../../../shared/nativeTools/canvasDefaults'
import type { ImageCreationPreferences } from '../../../../../shared/imageCreationPreferences'
import { rendererErrorMessage } from '../../../i18n'
import { type CanvasPoint, nodePositionForAnchor } from '../../../workflow/canvasCommandModel'
import { addAudioGenerationNode, addImageGenerationNode, addVideoGenerationNode } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import { addCanvasNodes, appendedCanvasNodes, type CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type { CanvasVideoDefaults } from '../CanvasVideoDefaults'

type UseCanvasGeneratorCreationActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  historicalRunNodeIds: ReadonlySet<string>
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  imagePreferences?: ImageCreationPreferences | undefined
  onError: (message: string) => void
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  videoDefaults: CanvasVideoDefaults
}>

export const useCanvasGeneratorCreationActions = ({
  commitDocument,
  historicalRunNodeIds,
  historyRef,
  languageRef,
  providerRuntimeCatalog,
  imagePreferences,
  onError,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setSelectedEdgeIds,
  videoDefaults,
}: UseCanvasGeneratorCreationActionsOptions) => {
  const selectCreatedNode = useCallback(
    (workflow: WorkflowDocument): void => {
      const nodeId = workflow.nodes.at(-1)?.id
      selectCanvasNodes(nodeId ? [nodeId] : [], nodeId)
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
    },
    [selectCanvasNodes, selectedEdgeIdsRef, setSelectedEdgeIds],
  )

  const addVideo = useCallback(
    (anchor: CanvasPoint): void => {
      try {
        const current = historyRef.current.present
        const next = addVideoGenerationNode(
          current,
          nodePositionForAnchor('video', anchor),
          canvasVideoDefaults(providerRuntimeCatalog, videoDefaults),
          historicalRunNodeIds,
        )
        const addedNodes = appendedCanvasNodes(current, next)
        if (addedNodes.length > 0 && commitDocument(next, [addCanvasNodes(addedNodes)])) selectCreatedNode(next)
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [
      commitDocument,
      historicalRunNodeIds,
      historyRef,
      languageRef,
      providerRuntimeCatalog,
      onError,
      selectCreatedNode,
      videoDefaults,
    ],
  )

  const addImage = useCallback(
    (anchor: CanvasPoint): void => {
      try {
        const current = historyRef.current.present
        const next = addImageGenerationNode(
          current,
          nodePositionForAnchor('image', anchor),
          canvasImageDefaults(providerRuntimeCatalog, undefined, 'canvas', imagePreferences),
          historicalRunNodeIds,
        )
        const addedNodes = appendedCanvasNodes(current, next)
        if (addedNodes.length > 0 && commitDocument(next, [addCanvasNodes(addedNodes)])) selectCreatedNode(next)
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [commitDocument, historicalRunNodeIds, historyRef, imagePreferences, languageRef, onError, providerRuntimeCatalog, selectCreatedNode],
  )

  const addAudio = useCallback(
    (anchor: CanvasPoint): void => {
      try {
        const defaults = canvasAudioDefaults(providerRuntimeCatalog)
        const current = historyRef.current.present
        const next = addAudioGenerationNode(
          current,
          nodePositionForAnchor('video', anchor),
          defaults ?? { modelConfigId: '', providerId: '', model: '' },
        )
        const addedNodes = appendedCanvasNodes(current, next)
        if (addedNodes.length > 0 && commitDocument(next, [addCanvasNodes(addedNodes)])) selectCreatedNode(next)
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [commitDocument, historyRef, languageRef, onError, providerRuntimeCatalog, selectCreatedNode],
  )

  return { addAudio, addImage, addVideo }
}
