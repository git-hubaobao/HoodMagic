import type { ReactNode } from 'react'

export type ImageSecondaryOptionsProps = {
  quality: string
  format: string
  count: number
  qualities: readonly string[]
  formats: readonly string[]
  maxCount: number
  onQuality(value: string): void
  onFormat(value: string): void
  onCount(value: number): void
  chinese?: boolean
  disabled?: boolean
  children?: ReactNode
  missingFields?: readonly string[]
}

const qualityLabel = (value: string, chinese: boolean): string => {
  if (!chinese) return value
  const labels: Record<string, string> = {
    auto: '自动',
    low: '低',
    medium: '中',
    high: '高',
    standard: '标准',
    hd: '高清',
  }
  return labels[value] ?? value
}

/** The host supplies the admitted options; retained unknown values are never silently replaced. */
export function ImageSecondaryOptions({
  quality,
  format,
  count,
  qualities,
  formats,
  maxCount,
  onQuality,
  onFormat,
  onCount,
  chinese = true,
  disabled = false,
  children,
  missingFields = [],
}: ImageSecondaryOptionsProps) {
  const unavailable = chinese ? '当前模型不支持此选项' : 'This option is not supported by the current model'
  const stringGroup = (
    label: string,
    current: string,
    options: readonly string[],
    onChange: (value: string) => void,
    display: (value: string) => string,
    missing: boolean,
  ) => (
    <fieldset className="image-secondary-options__group">
      <legend>{label}</legend>
      {missing ? <small role="note">{chinese ? '请选择' : 'Choose a value'}</small> : null}
      <div className="image-secondary-options__segments">
        {[...new Set([...options, ...(current && !options.includes(current) ? [current] : [])])].map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={!missing && value === current}
            disabled={disabled || !options.includes(value)}
            title={!options.includes(value) ? unavailable : undefined}
            onClick={() => onChange(value)}
          >
            <span className="selection-label">{display(value)}</span>
          </button>
        ))}
      </div>
    </fieldset>
  )
  const validMaxCount = Number.isFinite(maxCount) ? Math.max(0, Math.floor(maxCount)) : 0
  const counts = Array.from({ length: validMaxCount }, (_, index) => index + 1)
  if (!counts.includes(count)) counts.push(count)

  return (
    <div className="image-secondary-options">
      {stringGroup(
        chinese ? '质量' : 'Quality',
        quality,
        qualities,
        onQuality,
        (value) => qualityLabel(value, chinese),
        missingFields.includes('quality'),
      )}
      {stringGroup(
        chinese ? '格式' : 'Format',
        format,
        formats,
        onFormat,
        (value) => value.toUpperCase(),
        missingFields.includes('outputFormat'),
      )}
      <fieldset className="image-secondary-options__group">
        <legend>{chinese ? '数量' : 'Count'}</legend>
        {missingFields.includes('count') ? <small role="note">{chinese ? '请选择' : 'Choose a value'}</small> : null}
        <div className="image-secondary-options__segments">
          {counts.map((value) => {
            const supported = Number.isInteger(value) && value >= 1 && value <= validMaxCount
            return (
              <button
                key={value}
                type="button"
                aria-pressed={!missingFields.includes('count') && value === count}
                disabled={disabled || !supported}
                title={!supported ? unavailable : undefined}
                onClick={() => onCount(value)}
              >
                <span className="selection-label">{value}</span>
              </button>
            )
          })}
        </div>
      </fieldset>
      {children}
    </div>
  )
}
