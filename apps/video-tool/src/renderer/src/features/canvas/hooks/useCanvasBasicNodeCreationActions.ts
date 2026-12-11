import type { AssetType, WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import { findReadyRuntimeCatalogModel, runtimeCatalogDefaultModelId } from '../../../media/mediaCatalogModel'
import { type CanvasPoint, nodePositionForAnchor } from '../../../workflow/canvasCommandModel'
import { addEmptyAssetNode, addTextGenerationNode } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import { addCanvasNodes, appendedCanvasNodes, type CommitCanvasDocument } from '../application/canvasSemanticOperations'

type UseCanvasBasicNodeCreationActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  onError: (message: string) => void
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasBasicNodeCreationActions = ({
  commitDocument,
  historyRef,
  languageRef,
  onError,
  providerRuntimeCatalog,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setSelectedEdgeIds,
}: UseCanvasBasicNodeCreationActionsOptions) => {
  const commitCreatedNode = useCallback(
    (current: WorkflowDocument, workflow: WorkflowDocument): void => {
      const addedNodes = appendedCanvasNodes(current, workflow)
      if (addedNodes.length === 0 || !commitDocument(workflow, [addCanvasNodes(addedNodes)])) return
      const nodeId = workflow.nodes.at(-1)?.id
      selectCanvasNodes(nodeId ? [nodeId] : [], nodeId)
      const emptySelection = new Set<string>()
      selectedEdgeIdsRef.current = emptySelection
      setSelectedEdgeIds(emptySelection)
    },
    [commitDocument, selectCanvasNodes, selectedEdgeIdsRef, setSelectedEdgeIds],
  )
  const reportError = useCallback(
    (error: unknown): void => onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation')),
    [languageRef, onError],
  )

  const addText = useCallback(
    (anchor: CanvasPoint): void => {
      try {
        const current = historyRef.current.present
        const selected = findReadyRuntimeCatalogModel(
          providerRuntimeCatalog,
          runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'text'),
          'text',
          'canvas',
        )
        commitCreatedNode(
          current,
          addTextGenerationNode(current, nodePositionForAnchor('prompt', anchor), {
            modelConfigId: selected?.model.modelConfigId ?? '',
            model: selected?.model.display.modelLabel ?? '',
            providerId: '',
          }),
        )
      } catch (error) {
        reportError(error)
      }
    },
    [commitCreatedNode, historyRef, providerRuntimeCatalog, reportError],
  )

  const addTextDocument = useCallback(
    (title: string, documentText: string, anchor: CanvasPoint): void => {
      try {
        const current = historyRef.current.present
        const selected = findReadyRuntimeCatalogModel(
          providerRuntimeCatalog,
          runtimeCatalogDefaultModelId(providerRuntimeCatalog, 'text'),
          'text',
          'canvas',
        )
        const created = addTextGenerationNode(current, nodePositionForAnchor('prompt', anchor), {
          modelConfigId: selected?.model.modelConfigId ?? '',
          model: selected?.model.display.modelLabel ?? '',
          providerId: '',
        })
        const nodeId = created.nodes.at(-1)?.id
        if (!nodeId) return
        const workflow = {
          ...created,
          nodes: created.nodes.map((node) =>
            node.id === nodeId && node.type === 'text_generation'
              ? { ...node, data: { ...node.data, documentText, label: title, labelMode: 'custom' as const } }
              : node,
          ),
        }
        commitCreatedNode(current, workflow)
      } catch (error) {
        reportError(error)
      }
    },
    [commitCreatedNode, historyRef, providerRuntimeCatalog, reportError],
  )

  const addEmptyAsset = useCallback(
    (mediaType: AssetType, anchor: CanvasPoint): void => {
      try {
        const current = historyRef.current.present
        commitCreatedNode(
          current,
          addEmptyAssetNode(
            current,
            mediaType,
            nodePositionForAnchor(mediaType === 'Audio' ? 'video' : 'image', anchor),
          ),
        )
      } catch (error) {
        reportError(error)
      }
    },
    [commitCreatedNode, historyRef, reportError],
  )

  return { addEmptyAsset, addText, addTextDocument }
}
