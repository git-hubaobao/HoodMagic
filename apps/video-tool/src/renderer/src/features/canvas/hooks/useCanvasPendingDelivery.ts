import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowNode } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useEffect, useRef } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import type { CanvasCommandDelivery, CanvasCommandDeliveryResult } from '../../../workflow/canvasCommandDelivery'
import { applyInsertImageArtifactCommand } from '../../../workflow/canvasCommandModel'
import { isWorkflowRevisionConflict, type WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, type WorkflowHistory } from '../../../workflow/history'
import type { CanvasCommandClient } from '../application/CanvasCommandClient'
import {
  addedCanvasGraphBatch,
  appendedCanvasNodes,
  type CommitCanvasDocument,
} from '../application/canvasSemanticOperations'

type UseCanvasPendingDeliveryOptions = Readonly<{
  acknowledgeDelivery: (result: CanvasCommandDeliveryResult) => void
  autosave: WorkflowAutosaveQueue
  canvasCommandClient: CanvasCommandClient
  clearSaveTimer: () => void
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  imageArtifacts: readonly ImageArtifactPublicDto[]
  itemId: string
  languageRef: RefObject<'en' | 'zh'>
  onError: (message: string) => void
  pendingDelivery: CanvasCommandDelivery | undefined
  reconcileNodeController: (history: WorkflowHistory) => void
  replaceHistory: (history: WorkflowHistory) => void
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  focusInsertedNode: (node: WorkflowNode) => Promise<void>
}>

export const useCanvasPendingDelivery = ({
  acknowledgeDelivery,
  autosave,
  canvasCommandClient,
  clearSaveTimer,
  commitDocument,
  historyRef,
  imageArtifacts,
  itemId,
  languageRef,
  onError,
  pendingDelivery,
  reconcileNodeController,
  replaceHistory,
  selectCanvasNodes,
  focusInsertedNode,
}: UseCanvasPendingDeliveryOptions): void => {
  const consumedDeliveryIdsRef = useRef(new Set<string>())
  const insertedNodeIdsRef = useRef(new Map<string, string>())

  useEffect(() => {
    const delivery = pendingDelivery
    if (
      !delivery ||
      delivery.targetCanvasItemId !== itemId ||
      consumedDeliveryIdsRef.current.has(delivery.deliveryId)
    ) {
      return
    }
    consumedDeliveryIdsRef.current.add(delivery.deliveryId)
    void (async (): Promise<void> => {
      const matchingArtifacts = imageArtifacts.filter((artifact) => artifact.id === delivery.command.source.artifactId)
      if (matchingArtifacts.length !== 1) {
        consumedDeliveryIdsRef.current.delete(delivery.deliveryId)
        acknowledgeDelivery({
          deliveryId: delivery.deliveryId,
          status: 'rejected',
          code: 'artifact_missing',
        })
        return
      }
      clearSaveTimer()
      try {
        let nodeId = insertedNodeIdsRef.current.get(delivery.deliveryId)
        // A retry flushes the original pending command; it never creates a second node.
        const acknowledged = await autosave.flush(historyRef.current.present)
        const completed = acknowledged.appliedCanvasCommands?.find((record) => record.commandId === delivery.deliveryId)
        if (completed) {
          nodeId = completed.nodeIdentityAssignments?.[0]?.permanentNodeId ?? completed.changedNodeIds[0]
        } else if (!nodeId) {
          // Read current history after the await so edits made during flush are retained.
          const baseline = historyRef.current.present
          const next = applyInsertImageArtifactCommand(baseline, delivery.command, matchingArtifacts)
          const addedNodes = appendedCanvasNodes(baseline, next)
          canvasCommandClient.identifyNextCommand(delivery.deliveryId)
          if (
            addedNodes.length === 0 ||
            !commitDocument(
              next,
              addedCanvasGraphBatch(
                baseline,
                next,
                addedNodes.map((node) => node.id),
                [],
              ),
            )
          ) {
            throw new Error('Canvas is not accepting mutations.')
          }
          nodeId = addedNodes[0]?.id
          if (nodeId) insertedNodeIdsRef.current.set(delivery.deliveryId, nodeId)
        }
        clearSaveTimer()
        const saved = await autosave.flush(historyRef.current.present)
        const acknowledgement = autosave.getLastAcknowledgement()
        const current = historyRef.current
        replaceHistory(
          acknowledgement.workflow.id === saved.id && acknowledgement.workflow.revision === saved.revision
            ? acknowledgeCanvasHistory(current, saved, acknowledgement.nodeIdentityAssignments)
            : acknowledgeCanvasHistory(current, saved, []),
        )
        reconcileNodeController(historyRef.current)
        const journal = saved.appliedCanvasCommands?.find((record) => record.commandId === delivery.deliveryId)
        const permanentId =
          journal?.nodeIdentityAssignments?.find((assignment) => assignment.draftNodeId === nodeId)?.permanentNodeId ??
          acknowledgement.nodeIdentityAssignments.find((assignment) => assignment.draftNodeId === nodeId)
            ?.permanentNodeId ??
          nodeId
        const node = saved.nodes.find((candidate) => candidate.id === permanentId)
        if (!node) throw new Error('The saved image node is unavailable.')
        selectCanvasNodes([node.id], node.id)
        await focusInsertedNode(node)
        acknowledgeDelivery({
          deliveryId: delivery.deliveryId,
          status: 'applied',
        })
      } catch (error) {
        canvasCommandClient.identifyNextCommand(undefined)
        const conflict = isWorkflowRevisionConflict(error)
        if (conflict) autosave.reportConflict(error)
        // Keep the pending journal, history and later edits intact. The next
        // explicit retry reuses Main's command id, including an uncertain reply.
        consumedDeliveryIdsRef.current.delete(delivery.deliveryId)
        acknowledgeDelivery({
          deliveryId: delivery.deliveryId,
          status: 'rejected',
          code: conflict ? 'save_conflict' : 'save_failed',
        })
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    })()
  }, [
    acknowledgeDelivery,
    autosave,
    canvasCommandClient,
    clearSaveTimer,
    commitDocument,
    historyRef,
    imageArtifacts,
    itemId,
    languageRef,
    onError,
    pendingDelivery,
    reconcileNodeController,
    replaceHistory,
    selectCanvasNodes,
    focusInsertedNode,
  ])
}
