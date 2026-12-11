import { normalizeWorkflowGroups } from '@hoodmagic/video-core'
import type { EdgeChange, NodeChange } from '@xyflow/react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import { removeWorkflowEdges, removeWorkflowNode, type WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import {
  type CanvasNodeController,
  type CanvasNodeTransition,
  transitionCanvasNodes,
} from '../../../workflow/canvasNodeController'
import type { WorkflowHistory } from '../../../workflow/history'
import type { WorkflowFlowEdge, WorkflowFlowNode } from '../../../workflow/workflowAdapter'
import {
  type CommitCanvasDocument,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  removeCanvasNodes,
  replaceCanvasEdges,
  replaceCanvasGroups,
  replaceCanvasNodes,
} from '../application/canvasSemanticOperations'

type UseCanvasGraphChangeActionsOptions = Readonly<{
  applyNodeTransition: (transition: CanvasNodeTransition) => void
  cancelPointer: () => void
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  nodeControllerRef: RefObject<CanvasNodeController>
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string, sync?: boolean) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  selectionGestureActiveRef: RefObject<boolean>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasGraphChangeActions = ({
  applyNodeTransition,
  cancelPointer,
  commitDocument,
  historyRef,
  nodeControllerRef,
  persistenceRef,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  selectionGestureActiveRef,
  setSelectedEdgeIds,
}: UseCanvasGraphChangeActionsOptions) => {
  const handleNodesChange = useCallback(
    (changes: NodeChange<WorkflowFlowNode>[]): void => {
      const mutationsDisabled = persistenceRef.current.status === 'conflict'
      const transition = transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
        type: 'changes',
        changes,
        mutationsDisabled,
      })
      applyNodeTransition(transition)

      if (!selectionGestureActiveRef.current && changes.some((change) => change.type === 'select' && change.selected)) {
        selectedEdgeIdsRef.current = new Set()
        setSelectedEdgeIds(new Set())
      }

      if (transition.abortFinalizerToken !== undefined) {
        const token = transition.abortFinalizerToken
        queueMicrotask(() => {
          applyNodeTransition(
            transitionCanvasNodes(nodeControllerRef.current, historyRef.current, { type: 'pointer-abort', token }),
          )
        })
      }

      const removed = changes.filter((change) => change.type === 'remove')
      if (removed.length === 0) return
      if (mutationsDisabled) {
        cancelPointer()
        return
      }
      let next = historyRef.current.present
      for (const change of removed) next = removeWorkflowNode(next, change.id)
      next = normalizeWorkflowGroups(next)
      const current = historyRef.current.present
      const replacementNodes = next.nodes.filter((node) => {
        const currentNode = current.nodes.find((candidate) => candidate.id === node.id)
        return currentNode !== undefined && JSON.stringify(currentNode) !== JSON.stringify(node)
      })
      const replacementEdges = next.edges.filter((edge) => {
        const currentEdge = current.edges.find((candidate) => candidate.id === edge.id)
        return currentEdge !== undefined && JSON.stringify(currentEdge) !== JSON.stringify(edge)
      })
      commitDocument(
        next,
        exactCanvasOperationBatch(current, next, [
          removeCanvasNodes(removed.map((change) => change.id)),
          ...(replacementNodes.length > 0 ? [replaceCanvasNodes(replacementNodes)] : []),
          ...(replacementEdges.length > 0 ? [replaceCanvasEdges(replacementEdges)] : []),
          replaceCanvasGroups(next.groups ?? []),
        ]),
      )
    },
    [
      applyNodeTransition,
      cancelPointer,
      commitDocument,
      historyRef,
      nodeControllerRef,
      persistenceRef,
      selectedEdgeIdsRef,
      selectionGestureActiveRef,
      setSelectedEdgeIds,
    ],
  )

  const handleEdgesChange = useCallback(
    (changes: EdgeChange<WorkflowFlowEdge>[]): void => {
      for (const change of changes) {
        if (change.type !== 'select') continue
        const next = new Set(selectedEdgeIdsRef.current)
        if (change.selected) {
          next.add(change.id)
          if (!selectionGestureActiveRef.current) selectCanvasNodes([])
        } else {
          next.delete(change.id)
        }
        selectedEdgeIdsRef.current = next
        setSelectedEdgeIds(next)
      }
      const removedIds = changes.filter((change) => change.type === 'remove').map((change) => change.id)
      if (removedIds.length === 0 || persistenceRef.current.status === 'conflict') return
      commitDocument(removeWorkflowEdges(historyRef.current.present, removedIds), [disconnectCanvasEdges(removedIds)])
      selectedEdgeIdsRef.current = new Set()
      setSelectedEdgeIds(new Set())
    },
    [
      commitDocument,
      historyRef,
      persistenceRef,
      selectCanvasNodes,
      selectedEdgeIdsRef,
      selectionGestureActiveRef,
      setSelectedEdgeIds,
    ],
  )

  return { handleEdgesChange, handleNodesChange }
}
