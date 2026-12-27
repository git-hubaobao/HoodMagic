import type { CanvasNodeIdentityAssignment, WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useMemo, useRef, useState } from 'react'

import { reconcileCanvasSelection } from '../../../workflow/canvasCommandModel'
import { type CanvasNodeController, createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { toFlowEdges, type WorkflowFlowEdge, type WorkflowFlowNode } from '../../../workflow/workflowAdapter'

const remapNodeId = (nodeId: string, assignments: readonly CanvasNodeIdentityAssignment[]): string =>
  assignments.find((assignment) => assignment.draftNodeId === nodeId)?.permanentNodeId ?? nodeId

export const useCanvasWorkbenchSelectionState = ({
  initialSelectedNodeId,
  initialWorkflow,
  mountedRef,
}: Readonly<{
  initialSelectedNodeId: string | undefined
  initialWorkflow: WorkflowDocument
  mountedRef: RefObject<boolean>
}>) => {
  const [initialNodeController] = useState<CanvasNodeController>(() =>
    createCanvasNodeController(initialWorkflow.nodes, initialSelectedNodeId),
  )
  const nodeControllerRef = useRef(initialNodeController)
  const [flowNodes, setFlowNodes] = useState<WorkflowFlowNode[]>(initialNodeController.flowNodes)
  const selectedFlowNodeCount = useMemo(() => flowNodes.filter((node) => node.selected).length, [flowNodes])
  const [selectedNodeId, setSelectedNodeId] = useState<string | undefined>(initialNodeController.primarySelectedNodeId)
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<Set<string>>(() => new Set())
  const [initialFlowEdges] = useState(() => toFlowEdges(initialWorkflow.edges))
  const flowEdgesRef = useRef<WorkflowFlowEdge[]>(initialFlowEdges)
  const selectedNodeIdRef = useRef(selectedNodeId)
  const selectedEdgeIdsRef = useRef(selectedEdgeIds)
  selectedNodeIdRef.current = selectedNodeId
  selectedEdgeIdsRef.current = selectedEdgeIds

  const replaceNodeController = useCallback(
    (nextController: CanvasNodeController): void => {
      nodeControllerRef.current = nextController
      selectedNodeIdRef.current = nextController.primarySelectedNodeId
      if (mountedRef.current) {
        setFlowNodes(nextController.flowNodes)
        setSelectedNodeId(nextController.primarySelectedNodeId)
      }
    },
    [mountedRef],
  )

  const reconcileSelection = useCallback(
    (document: WorkflowDocument): void => {
      const next = reconcileCanvasSelection(document, {
        ...(selectedNodeIdRef.current ? { nodeId: selectedNodeIdRef.current } : {}),
        edgeIds: selectedEdgeIdsRef.current,
      })
      selectedNodeIdRef.current = next.nodeId
      selectedEdgeIdsRef.current = next.edgeIds
      if (mountedRef.current) {
        setSelectedNodeId(next.nodeId)
        setSelectedEdgeIds(next.edgeIds)
      }
    },
    [mountedRef],
  )

  const remapNodeIdentityAssignments = useCallback(
    (assignments: readonly CanvasNodeIdentityAssignment[]): void => {
      if (assignments.length === 0) return
      const controller = nodeControllerRef.current
      const remappedController: CanvasNodeController = {
        ...controller,
        flowNodes: controller.flowNodes.map(
          (node) => ({ ...node, id: remapNodeId(node.id, assignments) }) as WorkflowFlowNode,
        ),
        ...(controller.primarySelectedNodeId
          ? { primarySelectedNodeId: remapNodeId(controller.primarySelectedNodeId, assignments) }
          : {}),
      }
      flowEdgesRef.current = flowEdgesRef.current.map((edge) => ({
        ...edge,
        source: remapNodeId(edge.source, assignments),
        target: remapNodeId(edge.target, assignments),
      }))
      replaceNodeController(remappedController)
    },
    [replaceNodeController],
  )

  return {
    flowEdgesRef,
    flowNodes,
    nodeControllerRef,
    reconcileSelection,
    remapNodeIdentityAssignments,
    replaceNodeController,
    selectedEdgeIds,
    selectedEdgeIdsRef,
    selectedFlowNodeCount,
    selectedNodeId,
    selectedNodeIdRef,
    setSelectedEdgeIds,
  }
}
