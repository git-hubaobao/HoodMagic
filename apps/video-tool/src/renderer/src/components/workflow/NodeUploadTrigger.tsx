import { Plus, Upload } from 'lucide-react'
import { type ButtonHTMLAttributes, forwardRef, type RefObject, useLayoutEffect, useRef } from 'react'
import './node-upload-menu.css'

export type NodeUploadTriggerVariant = 'labelled' | 'icon-only' | 'text-only'

/** Upload dialogs use ordinary Tab navigation, not a command-menu key model. */
export function useNodeUploadDialogFocus(open: boolean, trigger: RefObject<HTMLButtonElement | null>) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const surface = panel.current
    const frame = requestAnimationFrame(() => {
      const first = surface?.querySelector<HTMLElement>(
        'button:not(:disabled), summary, input:not([hidden]):not(:disabled)',
      )
      ;(first ?? surface)?.focus({ preventScroll: true })
    })
    return () => {
      cancelAnimationFrame(frame)
      // A picker/modal or an outside focusable action owns its new focus.
      // Only return abandoned dialog/body focus to this still-live trigger.
      requestAnimationFrame(() => {
        if (
          trigger.current?.isConnected &&
          !trigger.current.disabled &&
          (document.activeElement === document.body || surface?.contains(document.activeElement))
        )
          trigger.current.focus({ preventScroll: true })
      })
    }
  }, [open, trigger])
  return panel
}

/** Shared appearance only; callers own their media-specific import contracts. */
export const NodeUploadTrigger = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; variant?: NodeUploadTriggerVariant }
>(function NodeUploadTrigger({ label, variant = 'labelled', className = '', ...props }, ref) {
  const Icon = variant === 'icon-only' ? Plus : Upload
  return (
    <button
      {...props}
      ref={ref}
      type="button"
      aria-label={props['aria-label'] ?? label}
      title={props.title ?? label}
      data-upload-variant={variant}
      className={`node-upload-trigger ${className}`}
    >
      {variant !== 'text-only' ? <Icon aria-hidden="true" size={16} /> : null}
      {variant !== 'icon-only' ? <span>{label}</span> : null}
    </button>
  )
})
