import { useEffect, useRef } from 'react'
import { TemplateTextTarget, TemplateTextTargetError, type CapturedTemplateTextTarget, type TemplateTextOwner, type TemplateTextSelection } from './TemplateTextTarget'

/** Every owner/field change invalidates earlier captures, including tab and media-mode switches. */
export function useTemplateTextTarget(owner: TemplateTextOwner, value: string, set: (value: string) => void, revisionWitness?: () => unknown): Readonly<{ capture(label: string, selection?: TemplateTextSelection): CapturedTemplateTextTarget; set(value: string): void; invalidate(): void }> {
  const target = useRef<TemplateTextTarget | undefined>(undefined)
  target.current ??= new TemplateTextTarget()
  const current = useRef({ owner, value, set, revisionWitness }); current.current = { owner, value, set, revisionWitness }
  target.current.update(owner, value, set)
  useEffect(() => { target.current!.activate(); return () => { target.current!.close() } }, [])
  return {
    capture: (label, selection) => {
      const captured = target.current!.capture(label, selection), revision = current.current.revisionWitness?.()
      return Object.freeze({ ...captured, apply: (text: string, mode: 'insert' | 'replace') => {
        if (current.current.revisionWitness?.() !== revision) throw new TemplateTextTargetError()
        captured.apply(text, mode)
      } })
    },
    set: (text) => { target.current!.invalidate(); target.current!.update(current.current.owner, text, current.current.set); current.current.set(text) },
    invalidate: () => target.current!.invalidate(),
  }
}
