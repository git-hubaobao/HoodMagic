import type { WorkflowViewport } from '@hoodmagic/video-core'
import { CANVAS_VIEWPORT_LIMITS } from '../../../shared/canvasViewport'

const CANVAS_VIEW_STATE_VERSION = 2
const keyPrefix = 'hoodmagic.canvas-view-state.v2:'
const legacyKeyPrefix = 'hoodmagic.canvas-view-state.v1:'

export const CANVAS_PANEL_WIDTH_LIMITS = Object.freeze({
  assets: Object.freeze({ minimum: 220, maximum: 640, defaultValue: 276 }),
  inspector: Object.freeze({ minimum: 280, maximum: 800, defaultValue: 326 }),
})

export type CanvasPanelWidthKey = keyof typeof CANVAS_PANEL_WIDTH_LIMITS

export type CanvasPanelWidths = Readonly<{
  assets?: number
  inspector?: number
}>

export type CanvasSharedViewState = Readonly<{
  enabled: boolean
  revision: number
}>

export type CanvasViewStateMigration = Readonly<{
  source: 'canvas-view-state-v1' | 'workflow-document-viewport'
}>

export type CanvasViewState = Readonly<{
  version: typeof CANVAS_VIEW_STATE_VERSION
  workflowId: string
  viewport: WorkflowViewport
  selectedNodeId?: string
  panelWidths: CanvasPanelWidths
  sharedView: CanvasSharedViewState
  migration?: CanvasViewStateMigration
  updatedAt: string
}>

export type CanvasViewStateStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>

type CanvasViewStateWrite = Omit<
  CanvasViewState,
  'migration' | 'panelWidths' | 'sharedView' | 'updatedAt' | 'version'
> &
  Partial<Pick<CanvasViewState, 'migration' | 'panelWidths' | 'sharedView'>>

const canonicalIdentifier = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 512 ? value : undefined

const finiteCoordinate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000

const boundedPanelWidth = (value: unknown, minimum: number, maximum: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum ? value : undefined

export const clampCanvasPanelWidth = (panel: CanvasPanelWidthKey, value: number): number => {
  const limits = CANVAS_PANEL_WIDTH_LIMITS[panel]
  if (!Number.isFinite(value)) return limits.defaultValue
  return Math.min(Math.max(value, limits.minimum), limits.maximum)
}

const parsePanelWidths = (value: unknown): CanvasPanelWidths | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Record<string, unknown>
  const assets =
    candidate.assets === undefined
      ? undefined
      : boundedPanelWidth(
          candidate.assets,
          CANVAS_PANEL_WIDTH_LIMITS.assets.minimum,
          CANVAS_PANEL_WIDTH_LIMITS.assets.maximum,
        )
  const inspector =
    candidate.inspector === undefined
      ? undefined
      : boundedPanelWidth(
          candidate.inspector,
          CANVAS_PANEL_WIDTH_LIMITS.inspector.minimum,
          CANVAS_PANEL_WIDTH_LIMITS.inspector.maximum,
        )
  if (
    (candidate.assets !== undefined && assets === undefined) ||
    (candidate.inspector !== undefined && inspector === undefined)
  ) {
    return undefined
  }
  return Object.freeze({
    ...(assets !== undefined ? { assets } : {}),
    ...(inspector !== undefined ? { inspector } : {}),
  })
}

const retiredSharedView = (): CanvasSharedViewState => Object.freeze({ enabled: false, revision: 0 })

const parseMigration = (value: unknown): CanvasViewStateMigration | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Record<string, unknown>
  if (candidate.source !== 'canvas-view-state-v1' && candidate.source !== 'workflow-document-viewport') {
    return undefined
  }
  return Object.freeze({ source: candidate.source })
}

export const parseCanvasViewport = (value: unknown): WorkflowViewport | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Record<string, unknown>
  if (
    !finiteCoordinate(candidate.x) ||
    !finiteCoordinate(candidate.y) ||
    typeof candidate.zoom !== 'number' ||
    !Number.isFinite(candidate.zoom) ||
    candidate.zoom < CANVAS_VIEWPORT_LIMITS.minimumZoom ||
    candidate.zoom > CANVAS_VIEWPORT_LIMITS.maximumZoom
  ) {
    return undefined
  }
  return Object.freeze({ x: candidate.x, y: candidate.y, zoom: candidate.zoom })
}

export const canvasViewStateKey = (workflowId: string): string => {
  const identity = canonicalIdentifier(workflowId)
  if (!identity) throw new Error('Canvas view-state workflowId is required.')
  return `${keyPrefix}${encodeURIComponent(identity)}`
}

const legacyCanvasViewStateKey = (workflowId: string): string => {
  const identity = canonicalIdentifier(workflowId)
  if (!identity) throw new Error('Canvas view-state workflowId is required.')
  return `${legacyKeyPrefix}${encodeURIComponent(identity)}`
}

export const parseCanvasViewState = (value: unknown, workflowId: string): CanvasViewState | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const candidate = value as Record<string, unknown>
  const viewport = parseCanvasViewport(candidate.viewport)
  const selectedNodeId =
    candidate.selectedNodeId === undefined ? undefined : canonicalIdentifier(candidate.selectedNodeId)
  const updatedAt =
    typeof candidate.updatedAt === 'string' && Number.isFinite(Date.parse(candidate.updatedAt))
      ? candidate.updatedAt
      : undefined
  if (
    (candidate.version !== 1 && candidate.version !== CANVAS_VIEW_STATE_VERSION) ||
    candidate.workflowId !== workflowId ||
    !viewport ||
    (candidate.selectedNodeId !== undefined && !selectedNodeId) ||
    !updatedAt
  ) {
    return undefined
  }
  if (candidate.version === 1) {
    return Object.freeze({
      version: CANVAS_VIEW_STATE_VERSION,
      workflowId,
      viewport,
      ...(selectedNodeId ? { selectedNodeId } : {}),
      panelWidths: Object.freeze({}),
      sharedView: Object.freeze({ enabled: false, revision: 0 }),
      migration: Object.freeze({ source: 'canvas-view-state-v1' }),
      updatedAt,
    })
  }
  const panelWidths = parsePanelWidths(candidate.panelWidths)
  const sharedView = retiredSharedView()
  const migration = candidate.migration === undefined ? undefined : parseMigration(candidate.migration)
  if (!panelWidths || !sharedView || (candidate.migration !== undefined && !migration)) return undefined
  return Object.freeze({
    version: CANVAS_VIEW_STATE_VERSION,
    workflowId,
    viewport,
    ...(selectedNodeId ? { selectedNodeId } : {}),
    panelWidths,
    sharedView,
    ...(migration ? { migration } : {}),
    updatedAt,
  })
}

const browserStorage = (): CanvasViewStateStorage | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export const readCanvasViewState = (
  workflowId: string,
  legacyViewport: WorkflowViewport,
  storage: CanvasViewStateStorage | undefined = browserStorage(),
): CanvasViewState => {
  const fallback = (): CanvasViewState =>
    Object.freeze({
      version: CANVAS_VIEW_STATE_VERSION,
      workflowId,
      viewport: Object.freeze({ ...legacyViewport }),
      panelWidths: Object.freeze({}),
      sharedView: Object.freeze({ enabled: false, revision: 0 }),
      migration: Object.freeze({ source: 'workflow-document-viewport' }),
      updatedAt: new Date(0).toISOString(),
    })
  if (!storage) return fallback()
  const key = canvasViewStateKey(workflowId)
  const legacyKey = legacyCanvasViewStateKey(workflowId)
  for (const candidateKey of [key, legacyKey]) {
    let serialized: string | null
    try {
      serialized = storage.getItem(candidateKey)
    } catch {
      return fallback()
    }
    if (!serialized) continue
    try {
      const candidate = JSON.parse(serialized) as unknown
      const parsed = parseCanvasViewState(candidate, workflowId)
      if (parsed) {
        if (
          candidateKey !== key ||
          (candidate &&
            typeof candidate === 'object' &&
            !Array.isArray(candidate) &&
            ((candidate as Record<string, unknown>).version === 1 ||
              JSON.stringify((candidate as Record<string, unknown>).sharedView) !== JSON.stringify(parsed.sharedView)))
        ) {
          try {
            storage.setItem(key, JSON.stringify(parsed))
            if (candidateKey !== key) storage.removeItem(candidateKey)
          } catch {
            // A valid legacy state remains usable for this session when durable migration is unavailable.
          }
        }
        return parsed
      }
    } catch {
      // Corrupt persisted state is quarantined before trying the previous schema or document viewport.
    }
    try {
      storage.removeItem(candidateKey)
    } catch {
      return fallback()
    }
  }
  try {
    const migrated = fallback()
    storage.setItem(key, JSON.stringify(migrated))
    return migrated
  } catch {
    // An unavailable local storage backend is equivalent to an ephemeral view state.
  }
  return fallback()
}

export const writeCanvasViewState = (
  state: CanvasViewStateWrite,
  storage: CanvasViewStateStorage | undefined = browserStorage(),
  now: () => string = () => new Date().toISOString(),
): CanvasViewState => {
  const workflowId = canonicalIdentifier(state.workflowId)
  const viewport = parseCanvasViewport(state.viewport)
  const selectedNodeId = state.selectedNodeId ? canonicalIdentifier(state.selectedNodeId) : undefined
  const updatedAt = now()
  let previous: CanvasViewState | undefined
  if (workflowId && storage) {
    for (const key of [canvasViewStateKey(workflowId), legacyCanvasViewStateKey(workflowId)]) {
      try {
        const serialized = storage.getItem(key)
        if (serialized) previous = parseCanvasViewState(JSON.parse(serialized) as unknown, workflowId)
      } catch {
        previous = undefined
      }
      if (previous) break
    }
  }
  const panelWidths = parsePanelWidths(state.panelWidths ?? previous?.panelWidths ?? {})
  const sharedView = retiredSharedView()
  const migrationValue = state.migration ?? previous?.migration
  const migration = migrationValue === undefined ? undefined : parseMigration(migrationValue)
  if (
    !workflowId ||
    !viewport ||
    (state.selectedNodeId && !selectedNodeId) ||
    !panelWidths ||
    !sharedView ||
    (migrationValue !== undefined && !migration) ||
    !Number.isFinite(Date.parse(updatedAt))
  ) {
    throw new Error('Canvas view state is invalid.')
  }
  const persisted = Object.freeze({
    version: CANVAS_VIEW_STATE_VERSION,
    workflowId,
    viewport,
    ...(selectedNodeId ? { selectedNodeId } : {}),
    panelWidths,
    sharedView,
    ...(migration ? { migration } : {}),
    updatedAt,
  })
  if (storage) {
    storage.setItem(canvasViewStateKey(workflowId), JSON.stringify(persisted))
    try {
      storage.removeItem(legacyCanvasViewStateKey(workflowId))
    } catch {
      // The current value is already durable; stale legacy cleanup can retry on the next write.
    }
  }
  return persisted
}
