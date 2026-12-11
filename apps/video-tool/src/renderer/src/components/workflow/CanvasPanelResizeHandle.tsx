import type { KeyboardEventHandler, PointerEventHandler } from 'react'

export type CanvasPanelResizeHandleProps = Readonly<{
  label: string
  side: 'start' | 'end'
  value: number
  minimum: number
  maximum: number
  onBlur: () => void
  onKeyDown: KeyboardEventHandler<HTMLHRElement>
  onPointerDown: PointerEventHandler<HTMLHRElement>
}>

export const CanvasPanelResizeHandle = ({
  label,
  side,
  value,
  minimum,
  maximum,
  onBlur,
  onKeyDown,
  onPointerDown,
}: CanvasPanelResizeHandleProps) => (
  <hr
    aria-label={label}
    aria-orientation="vertical"
    aria-valuemax={maximum}
    aria-valuemin={minimum}
    aria-valuenow={value}
    className="canvas-panel-resize-handle"
    data-side={side}
    onBlur={onBlur}
    onKeyDown={onKeyDown}
    onPointerDown={onPointerDown}
    tabIndex={0}
  />
)
