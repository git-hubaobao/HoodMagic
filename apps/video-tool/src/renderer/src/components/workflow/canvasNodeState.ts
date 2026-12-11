export type CanvasOperationalState = 'stale' | 'missing' | 'unconfigured' | 'offline'

export type CanvasOperationalStateFlags = Readonly<Partial<Record<CanvasOperationalState, boolean>>>

export const CANVAS_OPERATIONAL_STATE_ORDER = [
  'missing',
  'unconfigured',
  'stale',
  'offline',
] as const satisfies readonly CanvasOperationalState[]

export const resolveCanvasOperationalStates = (flags: CanvasOperationalStateFlags): readonly CanvasOperationalState[] =>
  CANVAS_OPERATIONAL_STATE_ORDER.filter((state) => flags[state] === true)
