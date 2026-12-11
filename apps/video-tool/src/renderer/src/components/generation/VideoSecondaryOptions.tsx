import type { ReactNode } from 'react'
import './video-composer.css'

export type VideoSecondaryValues = {
  generateAudio?: boolean
  watermark?: boolean
  seed?: number | string
  enableWebSearch?: boolean
  returnLastFrame?: boolean
}

export type VideoSecondaryCapabilities = {
  supportsAudio?: boolean
  supportsWatermark?: boolean
  supportsSeed?: boolean
  supportsWebSearch?: boolean
  supportsLastFrame?: boolean
}

export type VideoSecondaryOptionsProps = {
  values: VideoSecondaryValues
  capabilities: VideoSecondaryCapabilities
  onChange(patch: Partial<VideoSecondaryValues>): void
  chinese?: boolean
  disabled?: boolean
  missingFields?: readonly string[]
  children?: ReactNode
}

/** Shared presentation only. Hosts retain values even when another model disables an option. */
export function VideoSecondaryOptions({
  values,
  capabilities,
  onChange,
  chinese = true,
  disabled = false,
  missingFields = [],
  children,
}: VideoSecondaryOptionsProps) {
  const unsupported = chinese ? '当前模型不支持' : 'Not supported by this model'
  const checkbox = (
    key: 'generateAudio' | 'watermark' | 'enableWebSearch' | 'returnLastFrame',
    label: string,
    supported: boolean | undefined,
  ) => (
    <label className="video-secondary-options__row" title={supported !== true ? unsupported : undefined}>
      <input
        type="checkbox"
        checked={values[key] ?? false}
        disabled={disabled || supported !== true}
        onChange={(event) => onChange({ [key]: event.target.checked })}
      />
      <span>{label}</span>
      {missingFields.includes(key) ? <small role="note">{chinese ? '历史未记录' : 'Not recorded'} <button type="button" disabled={disabled} onClick={() => onChange({ [key]: false })}>{chinese ? '设为关闭' : 'Set off'}</button></small> : null}
    </label>
  )

  return (
    <div className="video-secondary-options">
      {checkbox('generateAudio', chinese ? '音频' : 'Audio', capabilities.supportsAudio)}
      {checkbox('watermark', chinese ? '水印' : 'Watermark', capabilities.supportsWatermark)}
      <details className="video-secondary-options__professional">
        <summary>{chinese ? '专业设置' : 'Advanced settings'}</summary>
        <label
          className="video-secondary-options__seed"
          title={capabilities.supportsSeed !== true ? unsupported : undefined}
        >
          <span>{chinese ? '种子' : 'Seed'}</span>
          <input
            type="text"
            inputMode="numeric"
            aria-label={chinese ? '种子' : 'Seed'}
            value={values.seed ?? ''}
            placeholder={chinese ? '随机' : 'Random'}
            disabled={disabled || capabilities.supportsSeed !== true}
            onChange={(event) => onChange({ seed: event.target.value })}
          />
        </label>
        {checkbox('enableWebSearch', chinese ? '联网搜索' : 'Web search', capabilities.supportsWebSearch)}
        {checkbox('returnLastFrame', chinese ? '返回尾帧' : 'Return last frame', capabilities.supportsLastFrame)}
      </details>
      {children}
    </div>
  )
}
