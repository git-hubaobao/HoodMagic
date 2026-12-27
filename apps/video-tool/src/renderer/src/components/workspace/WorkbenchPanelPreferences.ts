import { useEffect, useCallback, useRef, useState } from 'react'

export const WORKBENCH_PANEL_PREFERENCE_KEY = 'hoodmagic.workbench.panel.v1'
export const WORKBENCH_PANEL_MIN_WIDTH = 200
export const WORKBENCH_PANEL_MAX_WIDTH = 320
export type WorkbenchPanelPreferences = Readonly<{ width: number; collapsed: boolean }>
const defaults: WorkbenchPanelPreferences = { width: 256, collapsed: false }

export const clampWorkbenchPanelWidth = (width: number): number =>
  Number.isFinite(width)
    ? Math.min(WORKBENCH_PANEL_MAX_WIDTH, Math.max(WORKBENCH_PANEL_MIN_WIDTH, Math.round(width)))
    : defaults.width

/** Local layout preferences contain no workspace content or execution configuration. */
export function readWorkbenchPanelPreferences(storage: Pick<Storage, 'getItem'>): WorkbenchPanelPreferences {
  try {
    const value: unknown = JSON.parse(storage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY) ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults
    const fields = value as Record<string, unknown>
    return {
      width: typeof fields.width === 'number' ? clampWorkbenchPanelWidth(fields.width) : defaults.width,
      collapsed: typeof fields.collapsed === 'boolean' ? fields.collapsed : defaults.collapsed,
    }
  } catch {
    return defaults
  }
}

export function useWorkbenchPanelPreferences(remember=true) {
  const [preferences, setPreferences] = useState<WorkbenchPanelPreferences>(() => {
    try {
      return readWorkbenchPanelPreferences(window.localStorage)
    } catch {
      return defaults
    }
  })
  const latest = useRef(preferences)
  const [saveFailed, setSaveFailed] = useState(false)
  const save = useCallback(() => {
    if (!remember) return
    try {
      window.localStorage.setItem(WORKBENCH_PANEL_PREFERENCE_KEY, JSON.stringify(latest.current))
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
  }, [remember])
  const update = useCallback(
    (patch: Partial<WorkbenchPanelPreferences>, persist = true) => {
      latest.current = { ...latest.current, ...patch }
      setPreferences(latest.current)
      if (persist) save()
    },
    [save],
  )
  useEffect(() => {
    if (!remember) update(defaults,false)
    const reset = () => update(defaults)
    window.addEventListener('hoodmagic:reset-panels',reset)
    return () => window.removeEventListener('hoodmagic:reset-panels',reset)
  }, [update,remember])
  const resize = useCallback(
    (width: number, persist = true) => {
      update({ width: clampWorkbenchPanelWidth(width) }, persist)
    },
    [update],
  )
  const setCollapsed = useCallback((collapsed: boolean) => update({ collapsed }), [update])
  return { ...preferences, resize, setCollapsed, save, saveFailed }
}
