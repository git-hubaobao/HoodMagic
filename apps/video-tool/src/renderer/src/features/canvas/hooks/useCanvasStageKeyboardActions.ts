import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { useCallback } from 'react'

import {
  type CanvasCommand,
  type CanvasFocusTarget,
  type CanvasMenuTarget,
  type CanvasPoint,
  captureCanvasMenuFocusTarget,
  commandForCanvasKeydown,
  dispatchCanvasStageCommand,
  resolveFocusedCanvasTarget,
  shouldHandleCanvasShortcut,
} from '../../../workflow/canvasCommandModel'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  type CanvasNodeKeyboardIntent,
  canvasNodeKeyboardIntentForKeydown,
} from '../application/canvasKeyboardNodeActions'

type UseCanvasStageKeyboardActionsOptions = Readonly<{
  canvasElementRef: RefObject<HTMLDivElement | null>
  executeCanvasCommand: (command: CanvasCommand) => void
  executeNodeKeyboardIntent?: (intent: CanvasNodeKeyboardIntent) => boolean
  historyRef: RefObject<WorkflowHistory>
  mutationsDisabled: boolean
  showCanvasMenu: (target: CanvasMenuTarget, clientPoint: CanvasPoint, focusTarget?: CanvasFocusTarget) => void
  stageCenterClientPoint: () => CanvasPoint
}>

export const useCanvasStageKeyboardActions = ({
  canvasElementRef,
  executeCanvasCommand,
  executeNodeKeyboardIntent,
  historyRef,
  mutationsDisabled,
  showCanvasMenu,
  stageCenterClientPoint,
}: UseCanvasStageKeyboardActionsOptions): ((event: ReactKeyboardEvent<HTMLDivElement>) => void) =>
  useCallback(
    (event) => {
      const element = event.target instanceof HTMLElement ? event.target : undefined
      // Modal content can live inside the stage DOM. Let its own Escape,
      // editing and navigation handlers run without changing Canvas selection.
      if (element?.closest('dialog, [role="dialog"][aria-modal="true"]')) return
      const hasNoKeyAncestor = Boolean(element?.closest('.nokey'))
      const hasEditableAncestor = Boolean(element?.closest('[contenteditable="true"]'))
      if (
        !shouldHandleCanvasShortcut(
          {
            ...(element ? { tagName: element.tagName } : {}),
            contentEditable: element?.isContentEditable || hasEditableAncestor,
            classNames: hasNoKeyAncestor ? ['nokey'] : element ? [...element.classList] : [],
          },
          event.nativeEvent.isComposing,
        )
      ) {
        return
      }

      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault()
        const stage = canvasElementRef.current
        const active = document.activeElement
        const focused =
          stage && active instanceof Element && stage.contains(active)
            ? active.closest('.react-flow__node[data-id], .react-flow__edge[data-id], .react-flow__pane')
            : null
        const dataId = focused?.getAttribute('data-id') ?? undefined
        const nodeType = dataId ? historyRef.current.present.nodes.find((node) => node.id === dataId)?.type : undefined
        const target = focused
          ? resolveFocusedCanvasTarget({
              className: focused.getAttribute('class') ?? '',
              ...(dataId ? { dataId } : {}),
              ...(nodeType ? { nodeType } : {}),
            })
          : { kind: 'pane' as const }
        if (!target) return
        const clientPoint =
          target.kind === 'pane' || !focused
            ? stageCenterClientPoint()
            : (() => {
                const bounds = focused.getBoundingClientRect()
                return {
                  x: bounds.left + bounds.width / 2,
                  y: bounds.top + bounds.height / 2,
                }
              })()
        showCanvasMenu(target, clientPoint, captureCanvasMenuFocusTarget(focused, stage ?? undefined))
        return
      }

      const nodeIntent = canvasNodeKeyboardIntentForKeydown(event)
      if (nodeIntent) {
        if (mutationsDisabled && nodeIntent !== 'open-inspector') {
          event.preventDefault()
          return
        }
        if (!executeNodeKeyboardIntent?.(nodeIntent)) return
        event.preventDefault()
        event.stopPropagation()
        return
      }

      const command = commandForCanvasKeydown(event)
      if (!command) return
      if (mutationsDisabled && command !== 'fit-view' && command !== 'copy-selection') {
        event.preventDefault()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (command === 'open-create-menu') {
        showCanvasMenu({ kind: 'pane' }, stageCenterClientPoint(), canvasElementRef.current ?? undefined)
        return
      }
      // The focused node will be removed by this command. Keep native undo/redo
      // inside the Canvas instead of leaving focus on the document body.
      if (command === 'delete-selection') canvasElementRef.current?.focus({ preventScroll: true })
      dispatchCanvasStageCommand(command, executeCanvasCommand)
    },
    [
      canvasElementRef,
      executeCanvasCommand,
      executeNodeKeyboardIntent,
      historyRef,
      mutationsDisabled,
      showCanvasMenu,
      stageCenterClientPoint,
    ],
  )
