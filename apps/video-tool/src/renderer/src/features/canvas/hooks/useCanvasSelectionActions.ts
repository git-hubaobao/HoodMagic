import {
  nextWorkflowGroupName,
  normalizeWorkflowGroups,
  resolveWorkflowGroups,
  type WorkflowDocument,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'
import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasOverlays'
import type { CanvasCommand, CanvasPoint } from '../../../workflow/canvasCommandModel'
import {
  arrangeCanvasSelection,
  type CanvasMultiSelectionArrangeMode,
} from '../../../workflow/canvasMultiSelectionModel'
import type { CanvasNodeController } from '../../../workflow/canvasNodeController'
import { defaultCanvasNodeSize, getExpandedCanvasSelectionIds } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  type CommitCanvasDocument,
  exactCanvasOperationBatch,
  moveCanvasNodes,
  replaceCanvasGroups,
  replaceCanvasNodes,
} from '../application/canvasSemanticOperations'
import { resolveCanvasMultiSelectionToolbarState } from './canvasGroupFrameToolbarModel'
type UseCanvasSelectionActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  executeCanvasCommand: (command: CanvasCommand) => void
  historyRef: RefObject<WorkflowHistory>
  mutationsDisabled: boolean
  nodeControllerRef: RefObject<CanvasNodeController>
  setMultiSelectionToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>
}>
const automaticLayoutPositions = (
  workflow: WorkflowDocument,
  nodeSize: (node: WorkflowNode) => Readonly<{ width: number; height: number }>,
): ReadonlyMap<string, CanvasPoint> => {
  const levelById = new Map(workflow.nodes.map((node) => [node.id, 0]))
  for (let iteration = 0; iteration < workflow.nodes.length; iteration += 1) {
    let changed = false
    for (const edge of workflow.edges) {
      const nextLevel = (levelById.get(edge.sourceNodeId) ?? 0) + 1
      if (nextLevel > (levelById.get(edge.targetNodeId) ?? 0)) {
        levelById.set(edge.targetNodeId, nextLevel)
        changed = true
      }
    }
    if (!changed) break
  }

  const rowsByLevel = new Map<number, WorkflowNode[]>()
  for (const node of workflow.nodes) {
    const level = levelById.get(node.id) ?? 0
    rowsByLevel.set(level, [...(rowsByLevel.get(level) ?? []), node])
  }

  const positions = new Map<string, CanvasPoint>()
  let x = 80
  for (const [, nodesAtLevel] of [...rowsByLevel.entries()].sort(([left], [right]) => left - right)) {
    const orderedNodes = [...nodesAtLevel].sort(
      (left, right) => left.position.y - right.position.y || left.id.localeCompare(right.id),
    )
    let y = 80
    let columnWidth = 0
    for (const node of orderedNodes) {
      const size = nodeSize(node)
      positions.set(node.id, { x, y })
      y += size.height + 40
      columnWidth = Math.max(columnWidth, size.width)
    }
    x += columnWidth + 40
  }
  return positions
}
export const useCanvasSelectionActions = ({
  commitDocument,
  executeCanvasCommand,
  historyRef,
  mutationsDisabled,
  nodeControllerRef,
  setMultiSelectionToolbar,
}: UseCanvasSelectionActionsOptions) => {
  const selectedCanvasNodeIds = useCallback(
    (): Set<string> => getExpandedCanvasSelectionIds(nodeControllerRef.current, historyRef.current.present),
    [historyRef, nodeControllerRef],
  )
  const arrangeCanvasNodes = useCallback(
    (mode: 'auto' | CanvasMultiSelectionArrangeMode): void => {
      if (mutationsDisabled) return
      const current = historyRef.current.present
      const selectedIds = selectedCanvasNodeIds()
      if (mode !== 'auto' && selectedIds.size < 2) return

      let positions: ReadonlyMap<string, CanvasPoint>
      if (mode === 'auto') {
        const flowNodeById = new Map(nodeControllerRef.current.flowNodes.map((node) => [node.id, node]))
        positions = automaticLayoutPositions(current, (node) => {
          const measured = flowNodeById.get(node.id)?.measured
          const fallback = defaultCanvasNodeSize(node)
          return {
            width: measured?.width ?? fallback.width,
            height: measured?.height ?? fallback.height,
          }
        })
      } else {
        const flowNodeById = new Map(nodeControllerRef.current.flowNodes.map((node) => [node.id, node]))
        positions = arrangeCanvasSelection(
          current.nodes
            .filter((node) => selectedIds.has(node.id))
            .map((node) => {
              const flowNode = flowNodeById.get(node.id)
              const fallback = defaultCanvasNodeSize(node)
              return {
                id: node.id,
                ...(node.groupId ? { groupId: node.groupId } : {}),
                position: node.position,
                width: flowNode?.measured?.width ?? flowNode?.width ?? fallback.width,
                height: flowNode?.measured?.height ?? flowNode?.height ?? fallback.height,
              }
            }),
          mode,
        )
      }
      const moved = new Map<string, CanvasPoint>()
      for (const node of current.nodes) {
        const position = positions.get(node.id)
        if (position && (position.x !== node.position.x || position.y !== node.position.y)) {
          moved.set(node.id, position)
        }
      }
      // A repeated alignment must not allocate a graph revision or undo entry.
      if (moved.size === 0) return

      const next = {
        ...current,
        nodes: current.nodes.map((node) => {
          const position = moved.get(node.id)
          return position ? { ...node, position } : node
        }),
      }
      commitDocument(
        next,
        exactCanvasOperationBatch(current, next, [moveCanvasNodes(Object.fromEntries(moved))]),
      )
    },
    [commitDocument, historyRef, mutationsDisabled, nodeControllerRef, selectedCanvasNodeIds],
  )
  const setSelectedNodesGrouped = useCallback(
    (grouped: boolean): void => {
      if (mutationsDisabled) return
      const selectedIds = selectedCanvasNodeIds()
      if ((grouped && selectedIds.size < 2) || (!grouped && selectedIds.size < 1)) return
      const groupId = grouped ? `group-${Date.now().toString(36)}` : undefined
      const current = historyRef.current.present
      if (!grouped && !current.nodes.some((node) => selectedIds.has(node.id) && node.groupId)) return
      const nextNodes = current.nodes.map((node) => {
        if (!selectedIds.has(node.id)) return node
        if (groupId) return { ...node, groupId }
        const { groupId: _groupId, ...ungrouped } = node
        return ungrouped
      })
      const next = normalizeWorkflowGroups({
        ...current,
        nodes: nextNodes,
        ...(groupId
          ? {
              groups: [...resolveWorkflowGroups(current), { id: groupId, name: nextWorkflowGroupName(current) }],
            }
          : {}),
      })
      const replacedNodes = next.nodes.filter((node) => {
        const currentNode = current.nodes.find((candidate) => candidate.id === node.id)
        return currentNode !== undefined && JSON.stringify(currentNode) !== JSON.stringify(node)
      })
      if (
        !commitDocument(
          next,
          exactCanvasOperationBatch(current, next, [
            ...(replacedNodes.length > 0 ? [replaceCanvasNodes(replacedNodes)] : []),
            replaceCanvasGroups(next.groups ?? []),
          ]),
        )
      ) {
        return
      }
      setMultiSelectionToolbar((current) => {
        if (!current) return current
        return resolveCanvasMultiSelectionToolbarState(next.nodes, selectedIds, current.clientPoint)
      })
    },
    [commitDocument, historyRef, mutationsDisabled, selectedCanvasNodeIds, setMultiSelectionToolbar],
  )

  const deleteSelectedCanvasNodes = useCallback((): void => {
    executeCanvasCommand({ type: 'delete-selection' })
  }, [executeCanvasCommand])

  return {
    arrangeCanvasNodes,
    deleteSelectedCanvasNodes,
    selectedCanvasNodeIds,
    setSelectedNodesGrouped,
  }
}
