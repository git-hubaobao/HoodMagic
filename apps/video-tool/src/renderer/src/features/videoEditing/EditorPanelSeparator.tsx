import { useRef, type KeyboardEvent, type PointerEvent } from 'react'

type Props = Readonly<{
  className: string; label: string; orientation: 'horizontal' | 'vertical'; direction: 1 | -1
  value: number; min: number; max: number; onChange: (value: number) => void
}>

/** A layout preference, never part of an EditProject or its undo history. */
export function EditorPanelSeparator({ className, label, orientation, direction, value, min, max, onChange }: Props) {
  const drag = useRef<{ id: number; point: number; value: number } | undefined>(undefined)
  const point = (event: PointerEvent) => orientation === 'vertical' ? event.clientX : event.clientY
  const adjust = (next: number) => onChange(Math.max(min, Math.min(max, next)))
  const moveKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const [back, forward] = orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (![back, forward, 'Home', 'End'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    adjust(event.key === 'Home' ? min : event.key === 'End' ? max : value + direction * (event.key === forward ? 16 : -16))
  }
  // biome-ignore lint/a11y/useSemanticElements: The interactive pane splitter exposes a focusable ARIA range, not a decorative rule.
  return <div className={`ve-resize ${className}`} role="separator" aria-orientation={orientation} aria-label={label}
    tabIndex={0} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} onKeyDown={moveKey}
    onPointerDown={event => {
      if (event.button !== 0) return
      drag.current = { id: event.pointerId, point: point(event), value }
      event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId)
    }} onPointerMove={event => {
      const start = drag.current
      if (start?.id === event.pointerId) adjust(start.value + direction * (point(event) - start.point))
    }} onLostPointerCapture={() => { drag.current = undefined }} />
}
