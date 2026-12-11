import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { JSX } from 'react'

import {
  type CanvasOperationalState,
  type CanvasOperationalStateFlags,
  resolveCanvasOperationalStates,
} from './canvasNodeState'
import { canvasNodeStateLabel } from './canvasNodeStateCopy'

export type CanvasNodeStateBadgeProps = Readonly<{
  language: InterfaceLanguage
  state: CanvasOperationalState
}>

export const CanvasNodeStateBadge = ({ language, state }: CanvasNodeStateBadgeProps): JSX.Element => {
  const label = canvasNodeStateLabel(language, state)
  return (
    <output aria-label={label} className="canvas-state-badge" data-canvas-state={state} title={label}>
      {label}
    </output>
  )
}

export const CanvasNodeStateList = ({
  flags,
  language,
}: Readonly<{ flags: CanvasOperationalStateFlags; language: InterfaceLanguage }>): JSX.Element | null => {
  const states = resolveCanvasOperationalStates(flags)
  if (states.length === 0) return null
  return (
    <div className="canvas-node-state-list">
      {states.map((state) => (
        <CanvasNodeStateBadge key={state} language={language} state={state} />
      ))}
    </div>
  )
}
