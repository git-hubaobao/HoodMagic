import { useRef, useState } from 'react'

export function AnimationKeyframeFrameInput({ frame, min, max, label, onMove }: Readonly<{
  frame: number; min: number; max: number; label: string; onMove: (frame: number) => void
}>) {
  const [draft, setDraft] = useState<string>()
  const cancel = useRef(false)
  const value = draft ?? String(frame)
  const next = value.trim() === '' ? NaN : Number(value)
  const valid = Number.isInteger(next) && next >= min && next <= max
  return <input className="animation-key-frame" type="number" aria-label={label} title={label}
    min={min} max={max} step={1} value={value} aria-invalid={draft !== undefined && !valid}
    onChange={(event) => setDraft(event.currentTarget.value)}
    onKeyDown={(event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel.current = event.key === 'Escape'
      event.currentTarget.blur()
    }}
    onBlur={() => {
      setDraft(undefined)
      if (!cancel.current && valid && next !== frame) onMove(next)
      cancel.current = false
    }} />
}
