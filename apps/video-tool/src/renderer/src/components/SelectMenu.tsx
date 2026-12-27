import { Check, ChevronDown } from 'lucide-react'
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { PopoverBoundaryRef } from './PopoverBoundaryContext'
import { PopoverSurface } from './PopoverSurface'

export type SelectMenuOption = {
  value: string
  label: string
  menuLabel?: string | undefined
  disabled?: boolean | undefined
  disabledReason?: string | undefined
  group?: string | undefined
}
export type ControlAppearance = 'text' | 'icon' | 'field' | 'primary'

export type SelectMenuProps = {
  menuSize?: 'standard' | 'compact' | undefined
  appearance?: ControlAppearance | undefined
  value: string
  options: readonly SelectMenuOption[]
  onChange: (value: string) => void
  ariaLabel?: string | undefined
  ariaDescribedBy?: string | undefined
  className?: string | undefined
  disabled?: boolean | undefined
  id?: string | undefined
  leadingIcon?: ReactNode
  placement?: 'auto' | 'bottom' | 'top' | undefined
  testId?: string | undefined
  title?: string | undefined
  searchLabel?: string | undefined
  displayValue?: string | undefined
  open?: boolean | undefined
  onOpenChange?: ((open: boolean) => void) | undefined
  menuClassName?: string | undefined
  triggerClassName?: string | undefined
  boundaryRef?: PopoverBoundaryRef | null | undefined
}
export function SelectMenu({
  menuSize = 'standard',
  appearance = 'field',
  value,
  options,
  onChange,
  ariaLabel,
  ariaDescribedBy,
  className = '',
  disabled = false,
  id,
  leadingIcon,
  placement = 'auto',
  testId,
  title,
  searchLabel: suppliedSearchLabel,
  displayValue,
  open: controlledOpen,
  onOpenChange,
  menuClassName = '',
  triggerClassName = '',
  boundaryRef,
}: SelectMenuProps) {
  const [internalOpen, setInternalOpen] = useState(false)
  const [query, setQuery] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const initialIndex = useRef<'selected' | 'first' | 'last'>('selected')
  const typeAhead = useRef({ text: '', at: 0 })
  const listId = useId()
  const open = controlledOpen ?? internalOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next)
    if (!next) {
      setQuery('')
      typeAhead.current = { text: '', at: 0 }
    }
    onOpenChange?.(next)
  }
  const chinese = /[\u3400-\u9fff]/u.test(ariaLabel ?? options[0]?.label ?? '')
  const searchLabel = suppliedSearchLabel ?? (options.length > 10 ? (chinese ? '搜索选项' : 'Search options') : undefined)
  const selected = options.find((option) => option.value === value)
  const filtered = options.filter(
    (option) =>
      !query ||
      `${option.label} ${option.menuLabel ?? ''} ${option.value} ${option.group ?? ''}`
        .toLocaleLowerCase()
        .includes(query.toLocaleLowerCase()),
  )
  useLayoutEffect(() => {
    if (!open) { setQuery(''); return }
    const buttons = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
    )
    const target =
      initialIndex.current === 'first'
        ? buttons[0]
        : initialIndex.current === 'last'
          ? buttons.at(-1)
          : (buttons.find((button) => button.getAttribute('aria-selected') === 'true') ?? buttons[0])
    ;((searchLabel ? searchRef.current : target) ?? panelRef.current)?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
    initialIndex.current = 'selected'
  }, [open, searchLabel])
  // biome-ignore lint/correctness/useExhaustiveDependencies: Close only on the disabled/open transition, preserving controlled state ownership.
  useEffect(() => {
    if (disabled && open) setOpen(false)
  }, [disabled, open])
  const closeAndFocus = () => {
    setOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }
  return (
    <div className={`select-menu-root ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className={`select-menu-button ${triggerClassName}`}
        data-appearance={appearance}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-controls={listId}
        data-testid={testId}
        data-value={value}
        disabled={disabled}
        title={title ?? selected?.menuLabel ?? selected?.label}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault()
            event.stopPropagation()
            initialIndex.current = event.key === 'End' || event.key === 'ArrowUp' ? 'last' : 'first'
            setOpen(true)
          }
        }}
      >
        {leadingIcon ? (
          <span aria-hidden="true" className="select-menu-button__leading">
            {leadingIcon}
          </span>
        ) : null}
        <span>{displayValue ?? selected?.label ?? value}</span>
        <ChevronDown aria-hidden="true" className="select-menu-button__chevron" size={14} />
      </button>
      {open && !disabled ? (
        <PopoverSurface
          anchor={triggerRef}
          boundaryRef={boundaryRef}
          panelRef={panelRef}
          id={listId}
          label={ariaLabel}
          placement={placement}
          maxHeight={320}
          onClose={() => setOpen(false)}
          className={`select-menu-popover ${menuSize === 'compact' ? 'select-menu-popover--compact' : ''} ${menuClassName}`}
        >
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Handles keys from descendant controls. */}
          <div
            role="presentation"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                event.stopPropagation()
                return
              }
              if (event.key === 'Tab') {
                event.stopPropagation()
                closeAndFocus()
                return
              }
              if (event.target === searchRef.current && event.key === 'Enter') {
                event.stopPropagation()
                event.preventDefault()
                if (!event.repeat) panelRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')?.click()
                return
              }
              if (event.target === searchRef.current && ['Home', 'End'].includes(event.key)) return
              if (
                event.target !== searchRef.current &&
                event.key !== ' ' &&
                event.key.length === 1 &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey
              ) {
                event.preventDefault()
                event.stopPropagation()
                const now = Date.now()
                typeAhead.current = {
                  text: now - typeAhead.current.at < 700 ? typeAhead.current.text + event.key : event.key,
                  at: now,
                }
                const buttons = Array.from(
                  panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
                )
                const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
                const ordered = [...buttons.slice(current + 1), ...buttons.slice(0, current + 1)]
                const target = ordered.find((button) =>
                  button.textContent?.trim().toLocaleLowerCase().startsWith(typeAhead.current.text.toLocaleLowerCase()),
                )
                target?.focus({ preventScroll: true })
                target?.scrollIntoView({ block: 'nearest' })
                return
              }
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              event.stopPropagation()
              const buttons = Array.from(
                panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
              )
              const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
              const index =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : current < 0
                      ? event.key === 'ArrowDown'
                        ? 0
                        : buttons.length - 1
                      : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
              buttons[index]?.focus({ preventScroll: true })
              buttons[index]?.scrollIntoView({ block: 'nearest' })
            }}
          >
            {searchLabel ? (
              <div className="select-menu-search-header">
                <input
                  ref={searchRef}
                  className="select-menu-search"
                  type="search"
                  aria-label={searchLabel}
                  placeholder={searchLabel}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              </div>
            ) : null}
            <div className="select-menu-options" role="listbox" aria-label={ariaLabel}>
              {filtered.length === 0 ? (
                <output className="select-menu-empty">
                  {chinese ? '没有匹配选项' : 'No matching options'}
                  {query ? (
                    <button className="link-button" type="button" onClick={() => {
                      setQuery('')
                      searchRef.current?.focus()
                    }}>{chinese ? '清空搜索' : 'Clear search'}</button>
                  ) : null}
                </output>
              ) : null}
              {filtered.map((option, index) => (
                <div key={option.value}>
                  {option.group && option.group !== filtered[index - 1]?.group ? (
                    <div className="select-menu-group media-composer__option-group">{option.group}</div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    className="select-menu-option"
                    aria-selected={option.value === value}
                    aria-disabled={option.disabled || undefined}
                    disabled={option.disabled}
                    data-value={option.value}
                    data-disabled-reason={option.disabled ? option.disabledReason : undefined}
                    aria-label={
                      option.disabledReason
                        ? `${option.menuLabel ?? option.label}: ${option.disabledReason}`
                        : (option.menuLabel ?? option.label)
                    }
                    title={option.disabledReason ?? option.menuLabel ?? option.label}
                    onClick={() => {
                      if (option.disabled) return
                      closeAndFocus()
                      onChange(option.value)
                    }}
                  >
                    <span>
                      {option.menuLabel ?? option.label}
                      {option.disabled && option.disabledReason ? (
                        <small className="select-menu-option__reason">{option.disabledReason}</small>
                      ) : null}
                    </span>
                    {option.value === value ? <Check aria-hidden="true" size={14} /> : null}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </PopoverSurface>
      ) : null}
    </div>
  )
}
