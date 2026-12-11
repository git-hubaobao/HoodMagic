import {
  ChevronDown,
  type LucideIcon,
  RectangleHorizontal,
  RectangleVertical,
  Scan,
  SlidersHorizontal,
  Square,
} from 'lucide-react'
import { type JSX, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { PopoverSurface } from '../PopoverSurface'
import { SelectMenu } from '../SelectMenu'
import type { WorkflowCompactOption } from './WorkflowNodeControls'

export type WorkflowParameterPanelOption = WorkflowCompactOption &
  Readonly<{
    icon?: LucideIcon
  }>

export const WorkflowParameterOptionGroup = ({
  label,
  value,
  options,
  layout = 'segmented',
  onSelect,
}: Readonly<{
  label: string
  value: string
  options: readonly WorkflowParameterPanelOption[]
  layout?: 'segmented' | 'ratio' | 'generation-mode' | 'resolution' | 'count'
  onSelect: (value: string) => void
}>): JSX.Element => (
  <section className="workflow-parameter-panel__section">
    <strong>{label}</strong>
    {/* biome-ignore lint/a11y/useSemanticElements: Preserve the existing grid container and layout contract. */}
    <div aria-label={label} className="workflow-parameter-option-grid" data-layout={layout} role="group">
      {options.map((option) => {
        const selected = option.value === value
        const Icon = option.icon
        const optionLabel =
          option.disabled && option.disabledReason ? `${option.label}. ${option.disabledReason}` : option.label
        return (
          <button
            aria-label={optionLabel}
            aria-pressed={selected}
            className="workflow-parameter-option"
            data-disabled-reason={option.disabled ? option.disabledReason : undefined}
            data-selected={selected ? 'true' : 'false'}
            disabled={option.disabled}
            key={option.value}
            onClick={() => {
              if (!option.disabled) onSelect(option.value)
            }}
            title={optionLabel}
            type="button"
          >
            {Icon ? <Icon aria-hidden="true" size={14} /> : null}
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  </section>
)

const WorkflowDurationSelector = ({
  label,
  value,
  options,
  onSelect,
}: Readonly<{
  label: string
  value: string
  options: readonly WorkflowParameterPanelOption[]
  onSelect: (value: string) => void
}>): JSX.Element => {
  const adaptive = options.find((option) => option.value === '-1')
  const seconds = options.filter((option) => option.value !== '-1')
  return (
    <section className="workflow-parameter-panel__section workflow-duration-selector">
      <strong>{label}</strong>
      <div className="workflow-duration-selector__row">
        {adaptive ? (
          <button
            aria-label={
              adaptive.disabled && adaptive.disabledReason
                ? `${adaptive.label}. ${adaptive.disabledReason}`
                : adaptive.label
            }
            aria-pressed={adaptive.value === value}
            className="workflow-parameter-option workflow-duration-selector__adaptive"
            data-disabled-reason={adaptive.disabled ? adaptive.disabledReason : undefined}
            data-selected={adaptive.value === value ? 'true' : 'false'}
            disabled={adaptive.disabled}
            onClick={() => {
              if (!adaptive.disabled) onSelect(adaptive.value)
            }}
            title={adaptive.disabledReason ?? adaptive.label}
            type="button"
          >
            <span>{adaptive.label}</span>
          </button>
        ) : null}
        {/* biome-ignore lint/a11y: Preserve the established focusable horizontal scroller behavior. */}
        <div aria-label={label} className="workflow-duration-selector__scroller" role="group" tabIndex={0}>
          {seconds.map((option) => (
            <button
              aria-label={
                option.disabled && option.disabledReason ? `${option.label}. ${option.disabledReason}` : option.label
              }
              aria-pressed={option.value === value}
              className="workflow-parameter-option"
              data-disabled-reason={option.disabled ? option.disabledReason : undefined}
              data-selected={option.value === value ? 'true' : 'false'}
              disabled={option.disabled}
              key={option.value}
              onClick={(event) => {
                if (option.disabled) return
                onSelect(option.value)
                event.currentTarget.scrollIntoView({
                  behavior: 'smooth',
                  block: 'nearest',
                  inline: 'center',
                })
              }}
              title={option.disabledReason ?? option.label}
              type="button"
            >
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

export const WorkflowParameterPanel = ({
  label,
  summary,
  disabled = false,
  disabledReason,
  variant,
  directSelect,
  compact = false,
  children,
  open: controlledOpen,
  onOpenChange,
}: Readonly<{
  label: string
  summary: string
  disabled?: boolean
  disabledReason?: string
  variant: 'audio' | 'image' | 'text' | 'video'
  children: ReactNode
  compact?: boolean
  directSelect?: Readonly<{ value: string; options: readonly WorkflowCompactOption[]; onSelect(value: string): void }>
  open?: boolean
  onOpenChange?: (open: boolean) => void
}>): JSX.Element => {
  const [internalOpen, setInternalOpen] = useState(false)
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const open = controlledOpen ?? internalOpen
  const triggerLabel = disabled && disabledReason ? `${label}: ${summary}. ${disabledReason}` : `${label}: ${summary}`
  const setOpen = (next: boolean): void => {
    if (controlledOpen === undefined) setInternalOpen(next)
    onOpenChange?.(next)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: Close only on the disabled/open transition, preserving controlled state ownership.
  useEffect(() => {
    if (disabled && open) setOpen(false)
  }, [disabled, open])
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [open])
  const promptAnchor = useRef<HTMLElement | null>(null)
  promptAnchor.current =
    rootRef.current
      ?.closest('.image-mask-editor__window')
      ?.querySelector<HTMLElement>('.image-mask-editor__prompt-dock') ?? null
  const panel =
    open && !disabled ? (
      <PopoverSurface
        anchor={triggerRef}
        positionAnchor={promptAnchor}
        panelRef={panelRef}
        maxHeight={430}
        id={panelId}
        role="dialog"
        label={label}
        onClose={() => setOpen(false)}
        className={`workflow-parameter-panel workflow-parameter-panel--portal${compact ? ' workflow-parameter-panel--compact' : ''}`}
      >
        {children}
      </PopoverSurface>
    ) : null

  if (directSelect) return <SelectMenu
    appearance="text"
    className="workflow-parameter-control"
    triggerClassName="workflow-parameter-control__trigger"
    menuSize={directSelect.options.every((option) => option.label.length <= 16) ? 'compact' : 'standard'}
    value={directSelect.value}
    options={directSelect.options}
    onChange={directSelect.onSelect}
    ariaLabel={triggerLabel}
    displayValue={summary}
    disabled={disabled}
    leadingIcon={<SlidersHorizontal aria-hidden="true" size={14} />}
    open={open}
    onOpenChange={setOpen}
  />
  return (
    <div
      className="workflow-parameter-control"
      data-variant={variant}
      ref={(element) => {
        rootRef.current = element
        promptAnchor.current =
          element
            ?.closest('.image-mask-editor__window')
            ?.querySelector<HTMLElement>('.image-mask-editor__prompt-dock') ?? null
      }}
    >
      <button
        aria-controls={panelId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        className="workflow-parameter-control__trigger"
        data-disabled-reason={disabled ? disabledReason : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        ref={triggerRef}
        title={triggerLabel}
        type="button"
      >
        <SlidersHorizontal aria-hidden="true" size={14} />
        <span>{summary}</span>
        <ChevronDown aria-hidden="true" size={13} />
      </button>
      {panel}
    </div>
  )
}

export const ratioIconForValue = (value: string): LucideIcon => {
  if (value === 'adaptive') return Scan
  if (value === '1:1') return Square
  const [width = 1, height = 1] = value.split(/[:x]/u).map(Number)
  if (Number.isFinite(width) && Number.isFinite(height) && width < height) return RectangleVertical
  return RectangleHorizontal
}

export { WorkflowDurationSelector }
