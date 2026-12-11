import { Clock3 } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { VideoParameterPopover } from './VideoParameterPopover'
import './video-composer.css'

export type VideoDurationCapabilities = {
  inputFactsReady?: boolean
  inputFactsState?: 'unresolved' | 'loading' | 'ready' | 'missing' | 'failed'
  durationMin?: number
  durationMax?: number
  durationStep?: number
  allowSmartDuration?: boolean
  inputRules?: {
    editDurationFollowsSource?: boolean
    frameRatioAdaptive?: boolean
    operationRatioFollowsSource?: { edit?: boolean; extend?: boolean }
  }
}

export function isVideoDurationValid(
  value: number,
  capabilities: VideoDurationCapabilities,
  followsSource = false,
): boolean {
  if (
    capabilities.inputFactsReady === false ||
    (capabilities.durationMin !== undefined &&
      capabilities.durationMax !== undefined &&
      capabilities.durationMax < capabilities.durationMin)
  )
    return false
  if (value === -1) return followsSource || capabilities.allowSmartDuration === true
  const min = capabilities.durationMin
  const max = capabilities.durationMax
  const step = Math.max(Number.EPSILON, capabilities.durationStep ?? 1)
  return (
    min !== undefined &&
    max !== undefined &&
    Number.isFinite(value) &&
    step > 0 &&
    value >= min &&
    value <= max &&
    Math.abs((value - min) / step - Math.round((value - min) / step)) < 0.00001
  )
}

export function VideoDurationPicker({
  duration,
  onChange,
  capabilities,
  chinese = true,
  disabled = false,
  inline = false,
  followsSource = false,
}: {
  duration: number | undefined
  onChange(value: number): void
  capabilities: VideoDurationCapabilities
  chinese?: boolean
  disabled?: boolean
  inline?: boolean
  followsSource?: boolean
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [inputValue, setInputValue] = useState(duration === undefined || duration === -1 ? '' : String(duration))
  const [inputError, setInputError] = useState(false)
  const savedValueInvalid =
    duration !== undefined &&
    capabilities.inputFactsReady !== false &&
    capabilities.durationMin !== undefined &&
    capabilities.durationMax !== undefined &&
    !isVideoDurationValid(duration, capabilities, followsSource)
  useEffect(() => {
    setInputValue(duration === undefined || duration === -1 ? '' : String(duration))
    setInputError(savedValueInvalid)
  }, [duration, savedValueInvalid])
  const min = capabilities.durationMin ?? 0
  const max = capabilities.durationMax ?? min
  const step = Math.max(Number.EPSILON, capabilities.durationStep ?? 1)
  const intervals = Math.max(0, Math.floor((max - min) / step))
  const tickCount = Math.min(5, intervals + 1)
  const ticks = [
    ...new Set(
      Array.from(
        { length: tickCount },
        (_, index) => min + Math.round((index * intervals) / Math.max(1, tickCount - 1)) * step,
      ),
    ),
  ]
  const unavailable =
    disabled ||
    capabilities.inputFactsReady === false ||
    followsSource ||
    max < min ||
    capabilities.durationMin === undefined ||
    capabilities.durationMax === undefined
  const sliderValue = duration === undefined || duration === -1 ? min : Math.max(min, Math.min(max, duration))
  const label =
    duration === undefined
      ? chinese
        ? '时长待选'
        : 'Duration pending'
      : followsSource
        ? chinese
          ? '跟随原视频'
          : 'Follow source'
        : duration === -1
          ? chinese
            ? '自动'
            : 'Auto'
          : `${duration}${chinese ? '秒' : 's'}`
  const controls = (
    // biome-ignore lint/a11y/useSemanticElements: the group isolates native controls from Canvas navigation.
    <div
      role="group"
      className="video-duration-controls nodrag nowheel"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (
          ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)
        )
          event.stopPropagation()
      }}
    >
      {!inline ? (
        <div className="video-duration-controls__title">{chinese ? '本次输出时长' : 'Output duration'}</div>
      ) : null}
      <div className="video-duration-controls__inputs">
        <div
          className="video-duration-controls__slider"
          style={
            {
              '--duration-progress': `${max > min ? Math.max(0, Math.min(100, ((sliderValue - min) / (max - min)) * 100)) : 0}%`,
            } as CSSProperties
          }
        >
          <input
            aria-label={chinese ? '时长滑块' : 'Duration slider'}
            type="range"
            min={min}
            max={max}
            step={capabilities.durationStep ?? 1}
            value={sliderValue}
            aria-valuetext={duration === undefined ? (chinese ? '未选时长' : 'Duration not selected') : undefined}
            disabled={unavailable || duration === -1}
            onChange={(event) => {
              const value = Number(event.target.value)
              if (!unavailable && isVideoDurationValid(value, capabilities)) onChange(value)
            }}
          />
          <div className="video-duration-controls__ticks" aria-hidden="true">
            {ticks.map((value) => (
              <span key={value} style={{ left: `${max > min ? ((value - min) / (max - min)) * 100 : 0}%` }}>
                {value}
              </span>
            ))}
          </div>
        </div>
        <input
          aria-label={chinese ? '时长秒数' : 'Duration seconds'}
          aria-invalid={inputError}
          type="number"
          min={min}
          max={max}
          step={capabilities.durationStep ?? 1}
          value={inputValue}
          disabled={unavailable || duration === -1}
          onChange={(event) => {
            const text = event.target.value
            setInputValue(text)
            const valid = Boolean(text) && isVideoDurationValid(Number(text), capabilities)
            setInputError(Boolean(text) && !valid)
            if (valid) onChange(Number(text))
          }}
          onBlur={() => setInputError(!inputValue || !isVideoDurationValid(Number(inputValue), capabilities))}
        />
        <span>{chinese ? '秒' : 's'}</span>
      </div>
      {capabilities.inputFactsReady === false ? (
        <output>{capabilities.inputFactsState === 'failed' || capabilities.inputFactsState === 'missing' ? (chinese ? '无法读取素材时长' : 'Source duration unavailable') : (chinese ? '正在读取素材时长' : 'Reading source duration')}</output>
      ) : max < min ? (
        <small role="alert">
          {chinese ? '素材已用尽时长预算，请更换素材' : 'Source exceeds the duration budget. Choose another source.'}
        </small>
      ) : null}
      {inputError ? (
        <small role="alert">
          {chinese
            ? `${min}–${max} 秒 · 步长 ${capabilities.durationStep ?? 1} · 当前 ${inputValue || duration || '未选'} 秒`
            : `${min}–${max}s · step ${capabilities.durationStep ?? 1} · current ${inputValue || duration || 'unset'}s`}
        </small>
      ) : null}
      {capabilities.allowSmartDuration && !followsSource ? (
        <label className="video-duration-controls__auto">
          <input
            type="checkbox"
            checked={duration === -1}
            disabled={unavailable}
            onChange={(event) => onChange(event.target.checked ? -1 : min)}
          />
          {chinese ? '自动时长' : 'Automatic duration'}
        </label>
      ) : null}
      {followsSource ? <small>{chinese ? '时长跟随原视频' : 'Duration follows source'}</small> : null}
    </div>
  )
  if (followsSource) return <small>{chinese ? '时长跟随原视频' : 'Duration follows source'}</small>
  if (inline) return controls
  return (
    <div className="video-parameter-picker nodrag nowheel" onPointerDown={(event) => event.stopPropagation()}>
      <button
        ref={trigger}
        type="button"
        className="video-composer-control video-duration-trigger"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <Clock3 size={14} aria-hidden="true" />
        {label}
      </button>
      {open ? (
        <VideoParameterPopover anchor={trigger} onClose={() => setOpen(false)}>
          {controls}
        </VideoParameterPopover>
      ) : null}
    </div>
  )
}
