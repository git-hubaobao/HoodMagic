import type { CanvasNodeIdentityAssignment, WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback } from 'react'

import type { CanvasWorkflowAcknowledgement } from '../../../workflow/canvasModel'
import { acknowledgeCanvasHistory, type WorkflowHistory } from '../../../workflow/history'

type CanvasIdentityAcknowledgementDependencies = Readonly<{
  historyRef: RefObject<WorkflowHistory>
  reconcileNodeController: (history: WorkflowHistory) => void
  reconcileSelection: (document: WorkflowDocument) => void
  remapNodeIdentityAssignments: (assignments: readonly CanvasNodeIdentityAssignment[]) => void
  remapOverlayNodeIdentityAssignments: (assignments: readonly CanvasNodeIdentityAssignment[]) => void
  remapPanelNodeIdentityAssignments: (assignments: readonly CanvasNodeIdentityAssignment[]) => void
  replaceHistory: (history: WorkflowHistory) => void
}>

const applyCanvasIdentityAcknowledgement = (
  acknowledgement: CanvasWorkflowAcknowledgement,
  {
    historyRef,
    reconcileNodeController,
    reconcileSelection,
    remapNodeIdentityAssignments,
    remapOverlayNodeIdentityAssignments,
    remapPanelNodeIdentityAssignments,
    replaceHistory,
  }: CanvasIdentityAcknowledgementDependencies,
): void => {
  const nextHistory = acknowledgeCanvasHistory(
    historyRef.current,
    acknowledgement.workflow,
    acknowledgement.nodeIdentityAssignments,
    acknowledgement.sequenceOutputPatch,
  )
  remapNodeIdentityAssignments(acknowledgement.nodeIdentityAssignments)
  remapPanelNodeIdentityAssignments(acknowledgement.nodeIdentityAssignments)
  remapOverlayNodeIdentityAssignments(acknowledgement.nodeIdentityAssignments)
  replaceHistory(nextHistory)
  reconcileNodeController(nextHistory)
  reconcileSelection(nextHistory.present)
}

export const useCanvasIdentityAcknowledgement = ({
  historyRef,
  reconcileNodeController,
  reconcileSelection,
  remapNodeIdentityAssignments,
  remapOverlayNodeIdentityAssignments,
  remapPanelNodeIdentityAssignments,
  replaceHistory,
}: CanvasIdentityAcknowledgementDependencies) =>
  useCallback(
    (acknowledgement: CanvasWorkflowAcknowledgement): void =>
      applyCanvasIdentityAcknowledgement(acknowledgement, {
        historyRef,
        reconcileNodeController,
        reconcileSelection,
        remapNodeIdentityAssignments,
        remapOverlayNodeIdentityAssignments,
        remapPanelNodeIdentityAssignments,
        replaceHistory,
      }),
    [
      reconcileNodeController,
      reconcileSelection,
      remapNodeIdentityAssignments,
      remapOverlayNodeIdentityAssignments,
      remapPanelNodeIdentityAssignments,
      replaceHistory,
      historyRef,
    ],
  )
