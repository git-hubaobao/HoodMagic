import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { ChatResultCanvasTransferController, type CanvasTransferUiApi } from './ChatResultCanvasTransferController'
import type { ChatResultCanvasTransferIntent } from './canvasTransferTypes'
import { pendingCanvasTransferStore } from './pendingCanvasTransferStore'
import { getCanvasTransferEventJournal } from './CanvasTransferEventJournal'

export function useChatResultCanvasTransfer(api: CanvasTransferUiApi | undefined) {
  const openerRef = useRef<HTMLElement | null>(null)
  const controller = useMemo(() => {
    let store: ReturnType<typeof pendingCanvasTransferStore> | undefined
    try { if (typeof window !== 'undefined') store = pendingCanvasTransferStore(window.localStorage) } catch { /* A denied profile store must not prevent normal UI use. */ }
    return new ChatResultCanvasTransferController({ api, eventJournal: getCanvasTransferEventJournal(), ...(store ? { store } : {}) })
  }, [api])
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  useEffect(() => controller.connect(), [controller])
  const open = useCallback((intent: ChatResultCanvasTransferIntent) => {
    // ActionMenu focuses its own trigger before invoking the action.
    if (!controller.snapshot().open && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement)
      openerRef.current = document.activeElement
    void controller.open(intent)
  }, [controller])
  return { controller, state, openerRef, open }
}
