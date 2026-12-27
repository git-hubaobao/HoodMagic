import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { PopoverBoundaryRef } from './PopoverBoundaryContext'
import { PopoverSurface } from './PopoverSurface'
import type { ControlAppearance } from './SelectMenu'

export type ActionMenuItem = {
  id: string
  label: string
  onSelect(): void
  disabled?: boolean | undefined
  disabledReason?: string | undefined
  danger?: boolean | undefined
}
export function ActionMenu({
  label,
  items,
  className = '',
  disabled = false,
  iconOnly = false,
  icon = <MoreHorizontal size={16} />,
  appearance = iconOnly ? 'icon' : 'text',
  boundaryRef,
}: {
  label: string
  items: readonly ActionMenuItem[]
  className?: string
  disabled?: boolean
  appearance?: ControlAppearance
  iconOnly?: boolean
  icon?: ReactNode
  boundaryRef?: PopoverBoundaryRef | null
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const startAtEnd = useRef(false)
  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => {
        const choices = panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
        ;(choices?.[startAtEnd.current ? choices.length - 1 : 0] ?? panel.current)?.focus()
        startAtEnd.current = false
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [open])
  return (
    <div className={`action-menu ${className}`}>
      <button
        type="button"
        className="action-menu-trigger"
        data-appearance={appearance}
        ref={anchor}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          event.stopPropagation()
          startAtEnd.current = event.key === 'ArrowUp'
          setOpen(true)
        }}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {iconOnly ? null : <span>{label}</span>}
      </button>
      {open ? (
        <PopoverSurface
          anchor={anchor}
          boundaryRef={boundaryRef}
          panelRef={panel}
          id={id}
          role="menu"
          label={label}
          onClose={() => setOpen(false)}
          className="action-menu-popover"
        >
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Handles keys from descendant controls. */}
          <div
            role="presentation"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              if (event.key === 'Tab') {
                event.stopPropagation()
                setOpen(false)
                anchor.current?.focus()
                return
              }
              if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              event.stopPropagation()
              const buttons = Array.from(
                panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
              )
              const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
              buttons[next]?.focus({ preventScroll: true })
              buttons[next]?.scrollIntoView({ block: 'nearest' })
            }}
          >
            {items.map((item) => (
              <button
                type="button"
                role="menuitem"
                className="action-menu-item"
                data-danger={item.danger || undefined}
                key={item.id}
                disabled={item.disabled}
                title={item.disabled ? item.disabledReason : undefined}
                aria-description={item.disabled ? item.disabledReason : undefined}
                onClick={() => {
                  setOpen(false)
                  anchor.current?.focus()
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </PopoverSurface>
      ) : null}
    </div>
  )
}
