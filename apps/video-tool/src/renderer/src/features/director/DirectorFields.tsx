import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { DirectorVector3 } from '../../../../shared/workbench/director'

/** Flushes not-yet-blurred fields before save, selection changes or window close. */
export class DirectorFieldRegistry {
  private readonly fields = new Map<string, () => void>()
  private readonly dirty = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private revision = 0
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly getSnapshot = () => this.revision
  hasDraft(): boolean { return this.dirty.size > 0 }
  register(id: string, commit: () => void): () => void {
    this.fields.set(id, commit)
    return () => { if (this.fields.get(id) === commit) { this.fields.delete(id); this.mark(id, false) } }
  }
  mark(id: string, dirty: boolean): void {
    if (dirty === this.dirty.has(id)) return
    if (dirty) this.dirty.add(id); else this.dirty.delete(id)
    this.revision += 1; for (const listener of this.listeners) listener()
  }
  flush(): void { for (const commit of [...this.fields.values()]) commit() }
}
const Context = createContext<{ fields: DirectorFieldRegistry; error(error: unknown): void } | undefined>(undefined)
export function DirectorFieldScope({ fields, error, children }: Readonly<{ fields: DirectorFieldRegistry; error(error: unknown): void; children: ReactNode }>) {
  return <Context.Provider value={{ fields, error }}>{children}</Context.Provider>
}
const invalid = (code = 'director_field_invalid') => Object.assign(new Error(code), { code })
const format = (value: number | string) => typeof value === 'number' ? String(Number(value.toFixed(4))) : value
export function DirectorField({ label, ariaLabel, value, onCommit, min, max, step, disabled = false, className = '', type = 'text' }: Readonly<{
  label: string; ariaLabel?: string; value: string | number; onCommit(value: string | number): void
  min?: number; max?: number; step?: number; disabled?: boolean; className?: string; type?: 'text' | 'color'
}>) {
  const scope = useContext(Context), id = useId(), input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(format(value)), [error, setError] = useState(false)
  const props = useRef({ value, onCommit, min, max, step }); props.current = { value, onCommit, min, max, step }
  const draft = useRef<{ text: string; dirty: boolean; original: string | number; apply(value: string | number): void }>({ text: format(value), dirty: false, original: value, apply: onCommit })
  const flush = useRef<() => void>(() => {})
  flush.current = () => {
    const current = draft.current
    if (!current.dirty) return
    try {
      if (props.current.value !== current.original) throw invalid('director_field_changed')
      let parsed: string | number = current.text
      if (typeof current.original === 'number') {
        if (!current.text.trim()) throw invalid()
        parsed = Number(current.text)
        if (!Number.isFinite(parsed) || (props.current.min !== undefined && parsed < props.current.min) || (props.current.max !== undefined && parsed > props.current.max) || (props.current.step === 1 && !Number.isInteger(parsed))) throw invalid()
      } else if (!current.text.trim() || current.text.length > (props.current.max ?? 240)) throw invalid()
      current.apply(parsed)
      current.dirty = false; current.original = parsed; current.text = format(parsed)
      setText(current.text); setError(false); scope?.fields.mark(id, false)
    } catch (failure) { setError(true); input.current?.focus({ preventScroll: true }); throw failure }
  }
  useLayoutEffect(() => scope?.fields.register(id, () => flush.current()), [id, scope?.fields])
  useEffect(() => {
    if (!draft.current.dirty) { draft.current.text = format(value); draft.current.original = value; setText(format(value)) }
  }, [value])
  const edit = (text: string) => {
    if (!draft.current.dirty) { draft.current.original = props.current.value; draft.current.apply = props.current.onCommit }
    draft.current.text = text; draft.current.dirty = text !== format(props.current.value)
    setText(text); setError(false); scope?.fields.mark(id, draft.current.dirty)
  }
  return <label className={`director-field ${className}`}><span>{label}</span><input ref={input} type={type} inputMode={typeof value === 'number' ? 'decimal' : 'text'} aria-label={ariaLabel ?? label} aria-invalid={error || undefined} role={typeof value === 'number' ? 'spinbutton' : undefined} aria-valuemin={typeof value === 'number' ? min : undefined} aria-valuemax={typeof value === 'number' ? max : undefined} aria-valuenow={typeof value === 'number' && text.trim() && Number.isFinite(Number(text)) ? Number(text) : undefined} maxLength={typeof value === 'number' ? 32 : max ?? 240} value={text} disabled={disabled} onChange={(event) => edit(event.target.value)} onBlur={() => { try { flush.current() } catch (failure) { scope?.error(failure) } }} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); draft.current.dirty = false; draft.current.text = format(props.current.value); setText(draft.current.text); setError(false); scope?.fields.mark(id, false)
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation(); try { flush.current() } catch (failure) { scope?.error(failure) }
    } else if (typeof value === 'number' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault(); event.stopPropagation()
      const parsed = Number(text), delta = (step ?? 0.1) * (event.shiftKey ? 10 : 1) * (event.key === 'ArrowUp' ? 1 : -1)
      if (Number.isFinite(parsed)) edit(format(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, parsed + delta))))
    }
  }} /></label>
}
export function DirectorNumberField(props: Omit<Parameters<typeof DirectorField>[0], 'value' | 'onCommit'> & { value: number; onCommit(value: number): void }) {
  return <DirectorField {...props} onCommit={(value) => props.onCommit(Number(value))} />
}
export function DirectorTextField(props: Omit<Parameters<typeof DirectorField>[0], 'value' | 'onCommit'> & { value: string; onCommit(value: string): void }) {
  return <DirectorField {...props} onCommit={(value) => props.onCommit(String(value))} />
}
export function DirectorVectorField({ label, value, onCommit, min = -1000, max = 1000, step = 0.1, disabled = false }: Readonly<{ label: string; value: DirectorVector3; onCommit(value: DirectorVector3): void; min?: number; max?: number; step?: number; disabled?: boolean }>) {
  return <fieldset className="director-vector"><legend>{label}</legend>{(['X', 'Y', 'Z'] as const).map((axis, index) => <DirectorNumberField key={axis} label={axis} ariaLabel={`${label} ${axis}`} value={value[index]!} min={min} max={max} step={step} disabled={disabled} onCommit={(next) => { const copy: [number, number, number] = [...value]; copy[index] = next; onCommit(copy) }} />)}</fieldset>
}
