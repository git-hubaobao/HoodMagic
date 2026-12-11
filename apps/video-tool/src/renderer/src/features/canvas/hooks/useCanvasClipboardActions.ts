import type { RefObject } from 'react'
import { useCallback, useRef } from 'react'

import {
  applyCanvasPasteSelection,
  CanvasClipboardError,
  type CanvasClipboardSnapshot,
  copyCanvasSelection,
  createCanvasPasteIdentity,
  DEFAULT_CANVAS_PASTE_OFFSET,
} from '../../../workflow/canvasClipboardModel'
import type { CanvasCommand } from '../../../workflow/canvasCommandModel'
import type { CanvasNodeController } from '../../../workflow/canvasNodeController'
import { getExpandedCanvasSelectionIds } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import { addedCanvasGraphBatch, type CommitCanvasDocument } from '../application/canvasSemanticOperations'

type CanvasClipboardCommand = Extract<CanvasCommand, { type: 'copy-selection' | 'paste-selection' }>

type UseCanvasClipboardActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  createStableId?: () => string
  historyRef: RefObject<WorkflowHistory>
  nodeControllerRef: RefObject<CanvasNodeController>
  selectCanvasNodes: (
    nodeIds: readonly string[],
    primarySelectedNodeId?: string,
    openPrimaryInspector?: boolean,
  ) => void
}>

export const useCanvasClipboardActions = ({
  commitDocument,
  createStableId,
  historyRef,
  nodeControllerRef,
  selectCanvasNodes,
}: UseCanvasClipboardActionsOptions) => {
  const clipboardRef = useRef<CanvasClipboardSnapshot | undefined>(undefined)
  const pasteSequenceRef = useRef(0)

  const copySelection = useCallback((): CanvasClipboardSnapshot => {
    const clipboard = copyCanvasSelection(
      historyRef.current.present,
      getExpandedCanvasSelectionIds(nodeControllerRef.current, historyRef.current.present),
    )
    clipboardRef.current = clipboard
    pasteSequenceRef.current = 0
    return clipboard
  }, [historyRef, nodeControllerRef])

  const pasteSelection = useCallback((): readonly string[] => {
    const clipboard = clipboardRef.current
    if (!clipboard) {
      throw new CanvasClipboardError('empty_clipboard', 'Copy canvas nodes before pasting.')
    }
    const sequence = pasteSequenceRef.current + 1
    const current = historyRef.current.present
    const result = applyCanvasPasteSelection(current, {
      type: 'paste-selection',
      clipboard,
      identity: createCanvasPasteIdentity(clipboard, createStableId),
      offset: {
        x: DEFAULT_CANVAS_PASTE_OFFSET.x * sequence,
        y: DEFAULT_CANVAS_PASTE_OFFSET.y * sequence,
      },
    })
    if (
      !commitDocument(
        result.workflow,
        addedCanvasGraphBatch(current, result.workflow, result.pastedNodeIds, result.pastedEdgeIds),
      )
    ) {
      throw new CanvasClipboardError('commit_rejected', 'Canvas paste was rejected before it could be saved.')
    }
    pasteSequenceRef.current = sequence
    selectCanvasNodes(result.pastedNodeIds, result.pastedNodeIds[0])
    return result.pastedNodeIds
  }, [commitDocument, createStableId, historyRef, selectCanvasNodes])

  const executeCanvasClipboardCommand = useCallback(
    (command: CanvasClipboardCommand): CanvasClipboardSnapshot | readonly string[] => {
      return command.type === 'copy-selection' ? copySelection() : pasteSelection()
    },
    [copySelection, pasteSelection],
  )

  const hasClipboard = useCallback((): boolean => clipboardRef.current !== undefined, [])

  return {
    copySelection,
    executeCanvasClipboardCommand,
    hasClipboard,
    pasteSelection,
  }
}
