import { useCallback } from 'react'

import { storyboardCanvasRemovalBarrier } from '../storyboard/storyboardCanvasSaveBarrier'
import { transitionCanvasNodes } from '../../../workflow/canvasNodeController'
import { useCanvasDocumentEditing } from './canvasWorkbenchHooks'
import type { CanvasSurfaceFoundation } from './useCanvasSurfaceFoundation'

type CanvasSurfaceDocumentViewOptions = Readonly<{
  foundation: CanvasSurfaceFoundation
  onError: (message: string) => void
}>

export const useCanvasSurfaceDocumentView = ({ foundation, onError }: CanvasSurfaceDocumentViewOptions) => {
  const {
    historyRef,
    persistenceActions: { reportHistoryIdentityConflict, scheduleAutosave },
    persistenceRef,
    reloadingRef,
    reconcileNodeController,
    replaceHistory,
    selection: { nodeControllerRef, reconcileSelection, replaceNodeController },
    viewport: { handleMoveEnd },
  } = foundation
  const cancelPointer = useCallback((): void => {
    const transition = transitionCanvasNodes(nodeControllerRef.current, historyRef.current, { type: 'cancel-pointer' })
    replaceNodeController(transition.controller)
  }, [historyRef, nodeControllerRef, replaceNodeController])
  const editing = useCanvasDocumentEditing({
    cancelPointer,
    mountedRef: foundation.mountedRef,
    beforeRemovingStoryboardNodes: (current, next) => {
      const pending = storyboardCanvasRemovalBarrier(current, next)
      return pending ? foundation.trackDocumentOperation(() => pending) : undefined
    },
    onStoryboardSaveError: (error) => onError(
      (foundation.language === 'zh' ? '分镜编辑尚未保存，画板操作未执行。请完成输入或重试保存。' : 'Storyboard edits are not saved, so the Canvas action was not applied. Finish typing or retry saving.') +
      (error instanceof Error ? ' (' + error.message + ')' : ''),
    ),
    historyRef,
    nodeControllerRef,
    persistenceRef,
    reloadingRef,
    reconcileNodeController,
    reconcileSelection,
    reportHistoryIdentityConflict,
    replaceHistory,
    scheduleAutosave,
  })

  return {
    ...editing,
    cancelPointer,
    handleCanvasMoveEnd: handleMoveEnd,
  }
}

export type CanvasSurfaceDocumentView = ReturnType<typeof useCanvasSurfaceDocumentView>
