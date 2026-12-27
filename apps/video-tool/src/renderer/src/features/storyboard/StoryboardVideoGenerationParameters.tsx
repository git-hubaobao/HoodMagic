import { useRef, useState } from 'react'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { STORYBOARD_CELL_VIDEO_MODES, type StoryboardCellDraft, type StoryboardScalar } from '../../../../shared/workbench/storyboardContracts'
import { isVideoDurationValid } from '../../components/generation/VideoDurationPicker'
import { ComposerSelect, type ComposerChoice } from '../../components/generation/MediaComposer'
import { VideoParameterPopover } from '../../components/generation/VideoParameterPopover'
import { storyboardText, storyboardVideoModeLabel, type StoryboardLanguage } from './storyboardUi'

type VideoModel = Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'video' }>

/** Shared composer primitives, with cell-owned video draft persistence. */
export function StoryboardVideoGenerationControls({ choice, model, draft, language, disabled, onChange }: {
  choice: ComposerChoice; model?: VideoModel | undefined; draft: StoryboardCellDraft; language: StoryboardLanguage
  disabled: boolean; onChange(draft: StoryboardCellDraft): void
}) {
  const [open,setOpen]=useState(false),anchor=useRef<HTMLButtonElement>(null),t=storyboardText(language)
  const label=t('视频设置','Video settings')
  return <div className="workflow-node-parameter-row">
    <ComposerSelect model choice={choice}/>
    <button ref={anchor} type="button" className="video-composer-control" aria-label={label} aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}>{label}</button>
    {open ? <VideoParameterPopover anchor={anchor} onClose={()=>setOpen(false)} label={label}>
      {model ? <StoryboardVideoGenerationParameters model={model} draft={draft} language={language} disabled={disabled} onChange={onChange}/> : <span>{t('选择模型后显示参数','Choose a model to see parameters')}</span>}
    </VideoParameterPopover> : null}
  </div>
}

/** The saved draft keeps explicit overrides separate from book/column inheritance. */
export function StoryboardVideoGenerationParameters({ model, draft, inheritedDraft, language, onChange, disabled = false }: Readonly<{
  model: VideoModel
  draft: StoryboardCellDraft
  inheritedDraft?: Pick<StoryboardCellDraft, 'mode' | 'parameters'> | undefined
  language: StoryboardLanguage
  onChange(draft: StoryboardCellDraft): void
  disabled?: boolean
}>) {
  const t = storyboardText(language), capabilities = model.capabilities, p = draft.parameters
  const inheritedMode = inheritedDraft?.mode ?? 'reference'
  const effectiveMode = draft.mode ?? inheritedMode
  const modes = STORYBOARD_CELL_VIDEO_MODES.filter(mode => capabilities.operations?.[mode] === 'ready')
  const modeSupported = modes.some(mode => mode === effectiveMode)
  const policy = capabilities.parameterPolicies?.[effectiveMode as keyof NonNullable<typeof capabilities.parameterPolicies>]
  const inherited = (key: string) => inheritedDraft?.parameters[key]
  const inheritedLabel = (key: string) => {
    const value = inherited(key)
    return t('继承：', 'Inherit: ') + (value === undefined || value === null ? t('模型默认', 'Model default') :
      value === false ? t('关闭', 'Off') : value === true ? t('开启', 'On') :
      value === -1 ? key === 'seed' ? t('随机', 'Random') : t('自动', 'Automatic') : String(value))
  }
  const set = (key: string, value: StoryboardScalar | undefined) => {
    if(disabled)return
    const next = { ...p }
    if (value === undefined) delete next[key]
    else next[key] = value
    onChange({ ...draft, parameters: next })
  }
  const select = (key: string, label: string, values: readonly StoryboardScalar[]) => {
    const current = p[key], encoded = current === undefined ? '' : JSON.stringify(current)
    return <label key={key}>{label}<select aria-label={label} disabled={disabled} value={encoded} onChange={event => set(key, event.target.value ? JSON.parse(event.target.value) as StoryboardScalar : undefined)}>
      <option value="">{inheritedLabel(key)}</option>
      {values.map(value => <option key={JSON.stringify(value)} value={JSON.stringify(value)}>{typeof value === 'boolean' ? value ? t('开启', 'On') : t('关闭', 'Off') : String(value)}</option>)}
      {current !== undefined && !values.some(value => value === current) ? <option value={encoded} disabled>{String(current)} · {t('当前不可用', 'Unavailable')}</option> : null}
    </select></label>
  }
  const duration = p.durationSeconds ?? inherited('durationSeconds')
  const durationValid = duration === undefined || typeof duration === 'number' && isVideoDurationValid(duration, capabilities, false) && (!policy?.durationOptions || policy.durationOptions.some(value => value === duration))
  const seed = p.seed ?? inherited('seed')
  const seedValid = seed === undefined || typeof seed === 'number' && Number.isSafeInteger(seed) && seed >= -1 && seed <= 2147483647
  return <div className="storyboard-generation-parameters">
    <label>{t('生成模式', 'Generation mode')}<select aria-label={t('生成模式', 'Generation mode')} disabled={disabled} value={draft.mode ?? ''} onChange={event => {
      if(disabled)return
      const { mode: _previous, ...rest } = draft
      onChange({ ...rest, ...(event.target.value ? { mode: event.target.value } : {}) })
    }}>
      <option value="" disabled={inheritedMode !== 'reference'}>{inheritedMode === 'reference' ?
        t('继承：', 'Inherit: ') + storyboardVideoModeLabel(inheritedMode, language) : t('旧版默认值只读','Legacy default is read-only')}</option>
      {modes.map(mode => <option key={mode} value={mode}>{storyboardVideoModeLabel(mode, language)}</option>)}
      {draft.mode && !modes.some(mode => mode === draft.mode) ? <option value={draft.mode} disabled>{t('当前不可用', 'Unavailable')}</option> : null}
    </select></label>
    {!modeSupported ? <p role="alert">{storyboardVideoModeLabel(effectiveMode,language)} · {t('此单元格仅支持全能参考。','Only Omni reference is available in this cell.')}</p> : null}
    {select('aspectRatio', t('比例', 'Ratio'), capabilities.supportedRatios)}
    {select('resolution', t('清晰度', 'Resolution'), policy?.resolutionOptions ?? capabilities.supportedResolutions)}
    {policy?.durationOptions ? select('durationSeconds', t('时长（秒）', 'Duration (seconds)'), policy.durationOptions) : <label>{t('时长（秒）', 'Duration (seconds)')}<input
      aria-label={t('时长（秒）', 'Duration (seconds)')} disabled={disabled} type="number" min={capabilities.allowSmartDuration ? -1 : capabilities.durationMin} max={capabilities.durationMax} step={1}
      value={typeof p.durationSeconds === 'number' ? p.durationSeconds : ''} placeholder={inheritedLabel('durationSeconds')} aria-invalid={!durationValid}
      onChange={event => { if (!event.target.value) set('durationSeconds', undefined); else if (Number.isFinite(event.target.valueAsNumber)) set('durationSeconds', event.target.valueAsNumber) }}
    /></label>}
    {capabilities.supportsAudio || p.generateAudio !== undefined || inherited('generateAudio') !== undefined ? select('generateAudio', t('生成声音', 'Generate audio'), capabilities.supportsAudio ? [false, true] : [false]) : null}
    {capabilities.supportsWebSearch || p.enableWebSearch !== undefined || inherited('enableWebSearch') !== undefined ? select('enableWebSearch', t('联网搜索', 'Web search'), capabilities.supportsWebSearch ? [false, true] : [false]) : null}
    {capabilities.supportsWatermark || p.watermark !== undefined || inherited('watermark') !== undefined ? select('watermark', t('水印', 'Watermark'), capabilities.supportsWatermark ? [false, true] : [false]) : null}
    {capabilities.supportsLastFrame || p.returnLastFrame !== undefined || inherited('returnLastFrame') !== undefined ? select('returnLastFrame', t('返回尾帧', 'Return last frame'), capabilities.supportsLastFrame ? [false, true] : [false]) : null}
    {capabilities.supportsSeed || p.seed !== undefined ? <label>{t('随机种子', 'Seed')}<input
      aria-label={t('随机种子', 'Seed')} disabled={disabled} type="number" min={-1} max={2147483647} step={1} value={typeof p.seed === 'number' ? p.seed : ''}
      placeholder={inheritedLabel('seed')} aria-invalid={!seedValid || !capabilities.supportsSeed}
      onChange={event => { if (!event.target.value) set('seed', undefined); else if (Number.isFinite(event.target.valueAsNumber)) set('seed', event.target.valueAsNumber) }}
    /></label> : null}
    {!durationValid || !seedValid ? <p role="alert">{t('已保留参数草稿，请在生成前修正标记的数值。', 'The parameter draft is retained. Correct the marked values before generation.')}</p> : null}
  </div>
}
