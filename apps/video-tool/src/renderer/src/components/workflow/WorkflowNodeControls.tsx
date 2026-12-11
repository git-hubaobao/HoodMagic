import type { GenerationRunProgress } from '@hoodmagic/generation-core'
import { ArrowUp, LoaderCircle, Play } from 'lucide-react'
import type { JSX } from 'react'
import { SelectMenu } from '../SelectMenu'
import '../generation/composer-parameters.css'

export const WorkflowNodeGenerationStatus = ({
  active,
  label,
  placement = 'center',
  progress,
}: Readonly<{
  active: boolean
  label: string
  placement?: 'center' | 'image-editor-corner'
  progress?: GenerationRunProgress
}>): JSX.Element | null =>
  active ? <WorkflowNodeGenerationProgressRing label={label} placement={placement} progress={progress} /> : null

const WorkflowNodeGenerationProgressRing = ({
  label,
  placement,
  progress,
}: Readonly<{
  label: string
  placement: 'center' | 'image-editor-corner'
  progress: GenerationRunProgress | undefined
}>): JSX.Element => {
  const percent = progress?.percent ?? 0
  const dashOffset = 100 - percent
  const accessibleLabel = `${label}: ${percent}%`
  return (
    <output
      aria-label={accessibleLabel}
      aria-live="polite"
      className="workflow-node-generation-status"
      data-generation-progress-ring="true"
      data-generation-progress-placement={placement}
      data-progress-phase={progress?.phase ?? 'accepted'}
    >
      <svg
        aria-label={accessibleLabel}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percent}
        className="workflow-node-generation-ring"
        role="progressbar"
        viewBox="0 0 36 36"
      >
        <circle className="workflow-node-generation-ring__track" cx="18" cy="18" r="15.9155" />
        <circle
          className="workflow-node-generation-ring__value"
          cx="18"
          cy="18"
          r="15.9155"
          strokeDasharray={`${percent} ${dashOffset}`}
        />
      </svg>
      <span aria-hidden="true" className="workflow-node-generation-ring__label">
        {percent}%
      </span>
    </output>
  )
}

export const WorkflowNodeRunButton = ({
  running,
  disabled,
  disabledReason,
  idleLabel,
  runningLabel,
  onRun,
  variant = 'icon',
}: Readonly<{
  running: boolean
  disabled: boolean
  disabledReason?: string | undefined
  idleLabel: string
  runningLabel: string
  onRun: () => void
  variant?: 'icon' | 'text'
}>): JSX.Element => {
  const label = running ? runningLabel : idleLabel
  return (
    <button
      aria-busy={running}
      aria-disabled={disabled}
      aria-label={label}
      className="workflow-node-run-button"
      disabled={disabled}
      onClick={onRun}
      title={disabledReason ?? label}
      type="button"
    >
      {running ? (
        <LoaderCircle aria-hidden="true" className="workflow-node-run-spinner" size={16} />
      ) : variant === 'text' ? (
        <Play aria-hidden="true" size={14} />
      ) : (
        <ArrowUp aria-hidden="true" size={16} />
      )}
      {variant === 'text' ? <span>{label}</span> : null}
    </button>
  )
}

export type WorkflowCompactOption = Readonly<{
  value: string
  label: string
  disabled?: boolean
  disabledReason?: string
}>

export const WorkflowCompactOptionMenu = ({
  label,
  emptyLabel,
  value,
  options,
  disabled = false,
  disabledReason,
  wide = false,
  compact = false,
  className,
  searchLabel,
  open: controlledOpen,
  onOpenChange,
  onSelect,
}: Readonly<{
  label: string
  emptyLabel: string
  value: string
  options: readonly WorkflowCompactOption[]
  disabled?: boolean
  disabledReason?: string
  wide?: boolean
  compact?: boolean
  className?: string
  searchLabel?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSelect: (value: string) => void
}>): JSX.Element => {
  const currentLabel = options.find((option) => option.value === value)?.label ?? emptyLabel
  const unavailable = disabled || options.length === 0
  const triggerLabel =
    unavailable && disabledReason ? `${label}: ${currentLabel}. ${disabledReason}` : `${label}: ${currentLabel}`
  return (
    <SelectMenu
      appearance="text"
      value={value}
      options={options}
      onChange={onSelect}
      ariaLabel={triggerLabel}
      displayValue={currentLabel}
      disabled={unavailable}
      title={triggerLabel}
      searchLabel={searchLabel}
      open={controlledOpen}
      onOpenChange={onOpenChange}
      className={`workflow-compact-control${wide ? ' workflow-compact-control--wide' : ''}${className ? ` ${className}` : ''}`}
      menuClassName={compact ? 'select-menu-popover--compact' : ''}
    />
  )
}
