import type { AssetType } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useMemo } from 'react'

import {
  type CanvasInspectorBindingActions,
  type NodeRunActionResult,
  nodeRunActionSucceeded,
} from '../../../components/workflow/WorkflowNodeComponents'
import {
  removeWorkflowEdges,
  reorderWorkflowReference,
  setWorkflowEdgeBinding,
  type WorkflowAutosaveSnapshot,
} from '../../../workflow/canvasModel'
import { REFERENCE_PICKER_MEDIA, type ReferencePickerTargetHandle } from '../../../workflow/canvasReferencePickerModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  type CommitCanvasDocument,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasEdgeBatch,
} from '../application/canvasSemanticOperations'

type UseCanvasInspectorBindingActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  failureMessage: string
  historyRef: RefObject<WorkflowHistory>
  openInspectorReferencePicker: (
    nodeId: string,
    targetHandle: ReferencePickerTargetHandle,
    mediaType: AssetType,
    anchor: HTMLElement,
  ) => boolean
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
}>

export const useCanvasInspectorBindingActions = ({
  commitDocument,
  failureMessage,
  historyRef,
  openInspectorReferencePicker,
  persistenceRef,
}: UseCanvasInspectorBindingActionsOptions): CanvasInspectorBindingActions => {
  const reorderReference = useCallback(
    (nodeId: string, fromIndex: number, toIndex: number, targetHandle: ReferencePickerTargetHandle): boolean => {
      if (persistenceRef.current.status === 'conflict') return false
      const current = historyRef.current.present
      const next = reorderWorkflowReference(current, nodeId, fromIndex, toIndex, targetHandle)
      if (next === current) return true
      const edgeIds = next.edges
        .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === targetHandle)
        .map((edge) => edge.id)
      return commitDocument(next, replaceCanvasEdgeBatch(current, next, edgeIds))
    },
    [commitDocument, historyRef, persistenceRef],
  )
  const disconnectReference = useCallback(
    (edgeId: string): boolean => {
      if (persistenceRef.current.status === 'conflict') return false
      const current = historyRef.current.present
      const next = removeWorkflowEdges(current, [edgeId])
      return next === current
        ? true
        : commitDocument(next, exactCanvasOperationBatch(current, next, [disconnectCanvasEdges([edgeId])]))
    },
    [commitDocument, historyRef, persistenceRef],
  )
  const updateEdgeBinding = useCallback(
    (
      edgeId: string,
      binding: Readonly<{ mode: 'follow_active' }> | Readonly<{ mode: 'pinned'; runId: string; artifactId: string }>,
    ): boolean => {
      if (persistenceRef.current.status === 'conflict') return false
      const current = historyRef.current.present
      const next = setWorkflowEdgeBinding(current, edgeId, binding)
      return next === current ? true : commitDocument(next, replaceCanvasEdgeBatch(current, next, [edgeId]))
    },
    [commitDocument, historyRef, persistenceRef],
  )

  return useMemo(() => {
    const resultFor = (succeeded: boolean, code: string): NodeRunActionResult =>
      succeeded ? nodeRunActionSucceeded() : { ok: false, error: { code, message: failureMessage } }
    return {
      addReference: async (nodeId, targetHandle, mediaType, anchor) => {
        if (!Object.hasOwn(REFERENCE_PICKER_MEDIA, targetHandle)) {
          return resultFor(false, 'reference_target_invalid')
        }
        return resultFor(
          openInspectorReferencePicker(nodeId, targetHandle as ReferencePickerTargetHandle, mediaType, anchor),
          'reference_picker_failed',
        )
      },
      reorderReference: async (nodeId, targetHandle, fromIndex, toIndex) => {
        if (!Object.hasOwn(REFERENCE_PICKER_MEDIA, targetHandle)) {
          return resultFor(false, 'reference_target_invalid')
        }
        return resultFor(
          reorderReference(nodeId, fromIndex, toIndex, targetHandle as ReferencePickerTargetHandle),
          'reference_reorder_failed',
        )
      },
      disconnectReference: async (edgeId) => resultFor(disconnectReference(edgeId), 'reference_disconnect_failed'),
      setEdgeBinding: async (edgeId, binding) =>
        resultFor(updateEdgeBinding(edgeId, binding), 'reference_binding_failed'),
    }
  }, [disconnectReference, failureMessage, openInspectorReferencePicker, reorderReference, updateEdgeBinding])
}
