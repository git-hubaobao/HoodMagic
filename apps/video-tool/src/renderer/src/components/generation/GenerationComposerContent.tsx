import type { ComponentProps, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { effectiveTextParameters } from '@hoodmagic/video-core'
import type { TextInputPolicyPublicDto } from '../../../../shared/textInputPolicy'
import { getCopy } from '../../i18n'
import { ComposerSelect, MediaComposer, type ComposerChoice } from './MediaComposer'
import { VideoParameterPopover } from './VideoParameterPopover'

/** Placement, persistence and submission remain the responsibility of the host. */
export function GenerationComposerContent(props: Omit<ComponentProps<typeof MediaComposer>, 'variant' | 'parameters'> & { parameters?: ReactNode }) {
  return <MediaComposer {...props} parameters={props.parameters ?? null} variant="canvas" />
}

export function TextGenerationComposerControlsContent({ model, disabled, disabledReason, language, parameters }: {
  model: ComposerChoice
  disabled: boolean
  disabledReason?: string | undefined
  language: 'zh' | 'en'
  parameters: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const label = getCopy(language).canvas.textSettings
  return <div className="workflow-node-parameter-row">
    <ComposerSelect model choice={model} />
    <button ref={trigger} type="button" className="video-composer-control" disabled={disabled} title={disabledReason}
      aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
    {open ? <VideoParameterPopover anchor={trigger} onClose={() => setOpen(false)} label={label} className="text-parameter-popover">
      {parameters}
    </VideoParameterPopover> : null}
  </div>
}

export function TextGenerationParameterFields({ language, disabled, disabledReason, temperature, maxTokens,
  policy, issue, onChange, children }: {
  language: 'zh' | 'en'
  disabled: boolean
  disabledReason?: string | undefined
  temperature?: number | undefined
  maxTokens?: number | undefined
  policy?: TextInputPolicyPublicDto | undefined
  issue?: string | undefined
  onChange(patch: { temperature?: number; maxTokens?: number }): void
  children?: ReactNode
}) {
  const copy = getCopy(language).canvas
  const limit = policy?.parameters?.maxOutputTokens ?? 32768
  const effective = effectiveTextParameters({ temperature, maxTokens }, policy?.parameters)
  const temperatureSupported = policy?.parameters?.supportsTemperature !== false
  const [tokenDraft, setTokenDraft] = useState<string | undefined>()
  const [temperatureDraft, setTemperatureDraft] = useState<string | undefined>()
  useEffect(() => { setTokenDraft(undefined); setTemperatureDraft(undefined) }, [maxTokens, temperature, policy])
  const temperatureMax = policy?.parameters?.temperatureMaxExclusive === undefined ? 2 : policy.parameters.temperatureMaxExclusive - 0.1
  const accessibility = (label: string) => ({ 'aria-label': disabled && disabledReason ? `${label}. ${disabledReason}` : label,
    title: disabled && disabledReason ? `${label}. ${disabledReason}` : label, 'data-disabled-reason': disabled ? disabledReason : undefined })
  const finite = (value: number, min: number, max: number) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined
  return <div className="workflow-inspector-configuration-fields text-generation-parameter-rows">
    <label><span>{copy.temperatureLabel}</span>{temperatureSupported ? <input type="number" min={0} max={temperatureMax} step={0.1} disabled={disabled}
      {...accessibility(copy.temperatureLabel)} value={temperatureDraft ?? effective.temperature ?? 0.7} onBlur={() => { setTemperatureDraft(undefined); if (temperatureDraft === '') onChange({ temperature: effective.temperature ?? 0.7 }) }} onChange={event => {
        if (event.currentTarget.value === '') { setTemperatureDraft(''); return }
        setTemperatureDraft(undefined)
        const value = finite(event.currentTarget.valueAsNumber, 0, temperatureMax)
        if (value !== undefined) onChange({ temperature: value })
      }} /> : <span aria-label={copy.temperatureLabel}>{language === 'zh' ? '模型默认' : 'Model default'}</span>}</label>
    <label><span>{copy.maxTokensLabel} (tokens)</span><input type="number" min={1} max={limit} step={1} disabled={disabled}
      {...accessibility(copy.maxTokensLabel)} value={tokenDraft ?? effective.maxTokens} onBlur={() => { setTokenDraft(undefined); if (tokenDraft === '') onChange({ maxTokens: effective.maxTokens }) }} onChange={event => {
        if (event.currentTarget.value === '') { setTokenDraft(''); return }
        setTokenDraft(undefined)
        const value = finite(event.currentTarget.valueAsNumber, 1, limit)
        if (value !== undefined) onChange({ maxTokens: Math.trunc(value) })
      }} /></label>
    {issue ? <p role="status">{issue}</p> : null}
    <p role="note">{language === 'zh' ? `最多 ${limit} tokens${policy?.parameters?.includesReasoningTokens ? '，包含推理预算，并非可见字数' : '，并非可见字数'}${policy?.parameters?.limitSource === 'conservative' ? '；当前使用保守上限' : ''}` : `Up to ${limit} tokens${policy?.parameters?.includesReasoningTokens ? ', including reasoning' : ''}; not a visible character count${policy?.parameters?.limitSource === 'conservative' ? '. Conservative limit' : ''}.`}</p>
    {policy?.accountRestriction === 'existing-active-users-only' ? <p role="note">{language === 'zh'
      ? 'Google 仅向已有活跃用户继续提供此历史型号；本地接入不代表所选账号已获授权。'
      : 'Google serves this legacy model only to existing active users. Local integration does not verify access for this account.'}</p> : null}
    {policy?.regionRestriction ? <p role="note">{language === 'zh'
      ? `此型号仅允许使用${policy.regionRestriction === 'beijing' ? '北京' : '新加坡'}服务区域；不会自动切换连接或账号。`
      : `This model requires the ${policy.regionRestriction === 'beijing' ? 'Beijing' : 'Singapore'} service region. Connections and accounts are never switched automatically.`}</p> : null}
    {children}
  </div>
}
