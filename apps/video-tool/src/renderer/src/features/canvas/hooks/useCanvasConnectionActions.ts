import { storyboardRowIdFromHandle, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import type { CanvasPortCreateMenuState } from '../../../components/workflow/CanvasPortCreateMenu'
import type { Connection, FinalConnectionState, OnConnectStartParams } from '@xyflow/react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'
import { type CanvasPoint, portCreateOptionsFor } from '../../../workflow/canvasCommandModel'
import {
  type CanvasConnectionCandidate,
  type CanvasConnectionCapabilities,
  coordinateCanvasConnectionAttempt,
  rejectedCanvasConnectionFromRelease,
} from '../../../workflow/canvasConnectionFeedback'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { type CanvasPortDragIntent, pointerClientPoint } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  appendedCanvasEdges,
  type CommitCanvasDocument,
  changedReferenceAssetNodes,
  connectCanvasEdges,
  exactCanvasOperationBatch,
  replaceCanvasNodes,
} from '../application/canvasSemanticOperations'

export const canvasPortAssistantAttachmentAvailable = (
  origin: WorkflowNode | undefined,
  handleType: 'source' | 'target',
  handleId: string | undefined,
): boolean => {
  if (!origin || !handleId) return false
  if (origin.type !== 'storyboard_source') return true
  // A live "all rows" output is valid for Canvas edges but does not prove
  // that this exact row was explicitly selected in the saved graph.
  const rowId = storyboardRowIdFromHandle(handleId)
  const scope = origin.data.rowScope
  return handleType === 'source' && !!rowId && scope.kind === 'selected' && scope.rowIds.includes(rowId)
}

type UseCanvasConnectionActionsOptions = Readonly<{
  closeCanvasMenu: () => void
  closeReferencePicker: (options?: Readonly<{ restoreFocus: boolean }>) => void
  commitDocument: CommitCanvasDocument
  connectionCapabilities: CanvasConnectionCapabilities
  currentWorkflowWithAssetStatuses: () => WorkflowDocument
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<'en' | 'zh'>
  onError: (message: string) => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  portDragRef: RefObject<CanvasPortDragIntent | undefined>
  screenToFlowPosition: (point: CanvasPoint) => CanvasPoint
  setPortCreateMenu: Dispatch<SetStateAction<CanvasPortCreateMenuState | undefined>>
}>

export const useCanvasConnectionActions = ({
  closeCanvasMenu,
  closeReferencePicker,
  commitDocument,
  connectionCapabilities,
  currentWorkflowWithAssetStatuses,
  historyRef,
  languageRef,
  onError,
  persistenceRef,
  portDragRef,
  screenToFlowPosition,
  setPortCreateMenu,
}: UseCanvasConnectionActionsOptions) => {
  const attemptConnection = useCallback(
    (connection: CanvasConnectionCandidate): void => {
      if (persistenceRef.current.status === 'conflict') return
      const base = historyRef.current.present
      const current = currentWorkflowWithAssetStatuses()
      coordinateCanvasConnectionAttempt({
        workflow: current,
        connection,
        capabilities: connectionCapabilities,
        language: languageRef.current,
        commit: (next) => {
          const replacementNodes = [...changedReferenceAssetNodes(base, next), ...next.nodes.filter(node => node.type === 'video_generation' && node.data.storyboardInput && JSON.stringify(base.nodes.find(item=>item.id===node.id)?.data) !== JSON.stringify(node.data))].filter((node,index,all)=>all.findIndex(item=>item.id===node.id)===index)
          const addedEdges = appendedCanvasEdges(base, next)
          commitDocument(
            next,
            exactCanvasOperationBatch(base, next, [
              ...(replacementNodes.length > 0 ? [replaceCanvasNodes(replacementNodes)] : []),
              ...(addedEdges.length > 0 ? [connectCanvasEdges(addedEdges)] : []),
            ]),
          )
        },
        onError,
      })
    },
    [
      commitDocument,
      connectionCapabilities,
      currentWorkflowWithAssetStatuses,
      historyRef,
      languageRef,
      onError,
      persistenceRef,
    ],
  )

  const handleConnect = useCallback(
    (connection: Connection): void => attemptConnection(connection),
    [attemptConnection],
  )

  const handleConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, connection: OnConnectStartParams): void => {
      closeCanvasMenu()
      closeReferencePicker({ restoreFocus: false })
      setPortCreateMenu(undefined)
      if (!connection.nodeId || (connection.handleType !== 'source' && connection.handleType !== 'target')) {
        portDragRef.current = undefined
        return
      }
      portDragRef.current = { nodeId: connection.nodeId, handleType: connection.handleType, ...(connection.handleId ? {handleId:connection.handleId}:{}) }
    },
    [closeCanvasMenu, closeReferencePicker, portDragRef, setPortCreateMenu],
  )

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState): void => {
      const drag = portDragRef.current
      portDragRef.current = undefined
      if (persistenceRef.current.status === 'conflict') return
      const rejectedConnection = rejectedCanvasConnectionFromRelease(connectionState)
      if (rejectedConnection) attemptConnection(rejectedConnection)
      if (!drag || connectionState.toHandle || connectionState.toNode) return
      const origin = historyRef.current.present.nodes.find((node) => node.id === drag.nodeId)
      if (portCreateOptionsFor(origin, drag.handleType).length === 0) return
      const clientPoint = pointerClientPoint(event)
      setPortCreateMenu({
        originNodeId: drag.nodeId,
        ...(drag.handleId ? {handleId:drag.handleId}:{}),
        handleType: drag.handleType,
        assistantAttachmentAvailable: canvasPortAssistantAttachmentAvailable(origin, drag.handleType, drag.handleId),
        clientPoint,
        flowPoint: screenToFlowPosition(clientPoint),
      })
    },
    [attemptConnection, historyRef, persistenceRef, portDragRef, screenToFlowPosition, setPortCreateMenu],
  )

  return { handleConnect, handleConnectEnd, handleConnectStart }
}
