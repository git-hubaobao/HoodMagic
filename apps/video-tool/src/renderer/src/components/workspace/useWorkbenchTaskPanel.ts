import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useWorkbenchPanelPreferences } from './WorkbenchPanelPreferences'

/** Shared layout controls keep the task drawer reachable without a page banner. */
export function useWorkbenchTaskPanel(view: string, remember=true) {
  const preferences = useWorkbenchPanelPreferences(remember)
  const id = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)
  const narrowQuery = useMemo(
    () => (typeof window === 'undefined' ? null : window.matchMedia('(max-width: 860px)')),
    [],
  )
  const narrow = useSyncExternalStore(
    (listener) => {
      narrowQuery?.addEventListener('change', listener)
      return () => narrowQuery?.removeEventListener('change', listener)
    },
    () => narrowQuery?.matches ?? false,
    () => false,
  )
  const [overlayOpen, setOverlayOpen] = useState(false)
  const visible = view === 'workspace' && !preferences.collapsed && (!narrow || overlayOpen)
  useEffect(() => {
    if (!narrow || view !== 'workspace') setOverlayOpen(false)
  }, [narrow, view])
  useLayoutEffect(() => {
    if (!visible && document.getElementById(id)?.contains(document.activeElement)) {
      toggleRef.current?.focus({ preventScroll: true })
    }
  }, [visible, id])
  const collapse = () => {
    preferences.setCollapsed(true)
    setOverlayOpen(false)
    toggleRef.current?.focus({ preventScroll: true })
  }
  const toggle = () => {
    if (visible) collapse()
    else {
      preferences.setCollapsed(false)
      if (narrow) setOverlayOpen(true)
    }
  }
  const selectionComplete = () => {
    if (narrow) {
      setOverlayOpen(false)
      toggleRef.current?.focus({ preventScroll: true })
    }
  }
  return { preferences, id, toggleRef, narrow, visible, collapse, toggle, selectionComplete }
}

export type WorkbenchTaskPanelController = ReturnType<typeof useWorkbenchTaskPanel>
