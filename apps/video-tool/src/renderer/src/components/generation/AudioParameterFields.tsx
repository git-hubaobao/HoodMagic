import type { InterfaceLanguage } from '@hoodmagic/storage'
import { useId } from 'react'
import { audioControlLabel, audioOptionLabel, audioUiCopy } from '../../i18n/audioUi'
import { WorkflowCompactOptionMenu } from '../workflow/WorkflowNodeControls'
import {
  type AudioDisplaySchema,
  type AudioDisplayValues,
  audioDisplayControlDisabled,
} from './audioParameterPresentation'
import './audio-parameter-fields.css'

/** Shared schema/values UI only. Chat and Canvas own their change adapters. */
export function AudioParameterFields({
  schema,
  values,
  language,
  disabled = false,
  preserveAbsence = false,
  onChange,
  onReset,
}: Readonly<{
  schema: AudioDisplaySchema
  values: AudioDisplayValues
  language: InterfaceLanguage
  disabled?: boolean
  /** Restored Canvas history must not display today's defaults as saved values. */
  preserveAbsence?: boolean
  onChange(key: string, value: string | number | boolean): void
  onReset?(key: string): void
}>) {
  const id = useId()
  return (
    <div className="audio-shared-parameter-fields audio-compact-control-surface" data-audio-schema={schema.schemaId}>
      {schema.controls.map((control) => {
        const absent = preserveAbsence && !Object.hasOwn(values, control.key)
        const value = absent ? undefined : values[control.key] ?? control.defaultValue
        const label = audioControlLabel(control.key, control.label, language)
        const missingLabel = language === 'zh' ? '历史未记录，请选择' : 'Not recorded; choose a value'
        const locked = disabled || audioDisplayControlDisabled(schema, values, control.key)
        const controlId = `${id}-${control.key}`
        if (control.kind === 'select')
          return (
            <div className="audio-shared-parameter-field" key={control.key}>
              <span>{label}</span>
              <WorkflowCompactOptionMenu
                compact
                label={label}
                emptyLabel={absent ? missingLabel : audioUiCopy(language).unavailable}
                value={value === undefined ? '' : String(value)}
                disabled={locked}
                {...(locked && !disabled
                  ? { disabledReason: language === 'zh' ? 'Opus 使用 48000 Hz' : 'Opus uses 48000 Hz' }
                  : {})}
                {...(['voiceId', 'voice', 'speaker'].includes(control.key)
                  ? { searchLabel: audioUiCopy(language).searchVoice }
                  : {})}
                options={control.options.map((option) => ({
                  value: String(option.value),
                  label: audioOptionLabel(control.key, option, language),
                  disabled: option.value === '__voice_unavailable__',
                }))}
                onSelect={(next) => {
                  const option = control.options.find((option) => String(option.value) === next)
                  if (option) onChange(control.key, option.value)
                }}
              />
            </div>
          )
        if (control.kind === 'toggle')
          return (
            <label htmlFor={controlId} className="audio-shared-parameter-toggle" key={control.key}>
              <input
                id={controlId}
                aria-label={label}
                type="checkbox"
                disabled={locked}
                checked={value === true}
                onChange={(event) => onChange(control.key, event.currentTarget.checked)}
              />
              <span>{label}</span>
              {absent ? <small role="note">{missingLabel}</small> : null}
              {absent ? <button type="button" disabled={locked} onClick={() => onChange(control.key, false)}>{language === 'zh' ? '设为关闭' : 'Set off'}</button> : null}
            </label>
          )
        return (
          <label htmlFor={controlId} className="audio-shared-parameter-field" key={control.key}>
            <span>
              {label}
              <output>{absent ? missingLabel : String(value)}</output>
            </span>
            <input
              id={controlId}
              aria-label={label}
              type="number"
              min={control.min}
              max={control.max}
              step={control.step}
              disabled={locked}
              value={absent ? '' : typeof value === 'number' ? value : control.defaultValue}
              {...(absent ? { placeholder: missingLabel } : {})}
              onChange={(event) => {
                if (event.currentTarget.value === '') {
                  if (onReset) onReset(control.key)
                  else onChange(control.key, control.defaultValue)
                  return
                }
                const next = event.currentTarget.valueAsNumber
                if (Number.isFinite(next)) onChange(control.key, Math.min(control.max, Math.max(control.min, next)))
              }}
            />
          </label>
        )
      })}
    </div>
  )
}
