import type { EditPictureTransform } from '@hoodmagic/video-core'
import { Move } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'

type Position = Pick<EditPictureTransform, 'x' | 'y'>
type Drag = { pointer: number; startX: number; startY: number; width: number; height: number }
const limit = (value: number) => Math.max(-2, Math.min(2, Math.round(value * 1000) / 1000))
const locator = (value: number) => `${Math.max(4, Math.min(96, 50 + 100 * value))}%`

export function MonitorMoveHandle({ picture, transform, language, onDraft, onCommit }: {
  picture: { width: number; height: number }; transform: EditPictureTransform; language: 'en' | 'zh';
  onDraft: (position: Position | undefined) => void; onCommit: (position: Position) => void;
}) {
  const button = useRef<HTMLButtonElement>(null)
  const input = useRef<Drag | undefined>(undefined)
  const callbacks = useRef(onDraft)
  const [draft, setDraft] = useState<Position>()
  useLayoutEffect(() => { callbacks.current = onDraft }, [onDraft])
  useLayoutEffect(() => {
    const clear = () => {
      const drag = input.current
      if (!drag) return
      input.current = undefined
      if (button.current?.hasPointerCapture(drag.pointer)) button.current.releasePointerCapture(drag.pointer)
      setDraft(undefined)
      callbacks.current(undefined)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !input.current) return
      event.preventDefault(); event.stopPropagation(); clear()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', clear)
      if (input.current) { input.current = undefined; callbacks.current(undefined) }
    }
  }, [])
  const position = (drag: Drag, event: PointerEvent): Position => ({
    x: limit(transform.x + (event.clientX - drag.startX) / drag.width),
    y: limit(transform.y + (event.clientY - drag.startY) / drag.height),
  })
  const finish = (event: PointerEvent, commit: boolean) => {
    const drag = input.current
    if (drag?.pointer !== event.pointerId) return
    input.current = undefined
    setDraft(undefined); onDraft(undefined)
    if (commit && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 3) {
      const value = position(drag, event)
      if (value.x !== transform.x || value.y !== transform.y) onCommit(value)
    }
  }
  const label = language === 'zh' ? '拖动画面片段' : 'Drag picture layer'
  return <div className="sequence-monitor__edit-overlay" style={{ aspectRatio: `${picture.width}/${picture.height}`, '--monitor-ratio': picture.width / picture.height } as CSSProperties}>
    <button ref={button} type="button" className="sequence-monitor__move" aria-label={label} title={label}
      style={{ left: locator((draft ?? transform).x), top: locator((draft ?? transform).y) }}
      onPointerDown={event => {
        if (event.button !== 0 || input.current) return
        const bounds = event.currentTarget.parentElement?.getBoundingClientRect()
        if (!bounds?.width || !bounds.height) return
        input.current = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, width: bounds.width, height: bounds.height }
        event.currentTarget.setPointerCapture(event.pointerId)
        onDraft({ x: transform.x, y: transform.y })
      }} onPointerMove={event => {
        const drag = input.current
        if (drag?.pointer !== event.pointerId) return
        const value = position(drag, event)
        setDraft(value); onDraft(value)
      }} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)}
      onLostPointerCapture={event => finish(event, false)}
      onKeyDown={event => {
        if (input.current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault(); event.stopPropagation()
        const step = event.shiftKey ? .05 : .01
        onCommit({ x: limit(transform.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0)),
          y: limit(transform.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0)) })
      }}><Move size={15} aria-hidden="true" /></button>
  </div>
}
