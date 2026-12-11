import type { VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
export function MiniMaxVideoControls({ value, policy, onChange, chinese, disabled = false }: Readonly<{
  value?: VideoOperationParameters['minimax'] | undefined
  policy?: VideoOperationParameterPolicy | undefined
  onChange(value: VideoOperationParameters['minimax']): void
  chinese: boolean; disabled?: boolean
}>) {
  const expansion = policy?.minimaxParameters?.includes('promptExpansionMode') === true
  const agent = policy?.minimaxParameters?.includes('videoAgent') === true
  const retained = value !== undefined && Object.keys(value).length > 0
  if (!expansion && !agent && !retained) return null
  const templates = policy?.videoAgentTemplates ?? []
  const selected = templates.find(template => template.id === value?.videoAgent?.templateId)
  const unsupported = retained && (Object.keys(value).some(key => !policy?.minimaxParameters?.includes(key as NonNullable<VideoOperationParameterPolicy['minimaxParameters']>[number])) || value?.promptExpansionMode !== undefined && !['disabled', 'balanced', 'quality'].includes(value.promptExpansionMode) || value?.videoAgent !== undefined && (!selected || Object.keys(value.videoAgent).some(key => key !== 'templateId')))
  return <div className="video-minimax-controls">
    {expansion ? <label>{chinese ? '提示词扩展' : 'Prompt expansion'}<select aria-label={chinese ? '提示词扩展' : 'Prompt expansion'} disabled={disabled} value={value?.promptExpansionMode ?? ''} onChange={event => {
      const {promptExpansionMode: _old, ...rest} = value ?? {}
      const next = {...rest, ...(event.target.value ? {promptExpansionMode: event.target.value as 'disabled' | 'balanced' | 'quality'} : {})}
      onChange(Object.keys(next).length ? next : undefined)
    }}>
      <option value="">{chinese ? '服务商默认（未指定）' : 'Provider default (unspecified)'}</option>
      <option value="disabled">{chinese ? '关闭扩展' : 'Disabled'}</option><option value="balanced">{chinese ? '平衡' : 'Balanced'}</option><option value="quality">{chinese ? '质量优先' : 'Quality'}</option>
    </select></label> : null}
    {agent ? <div>
      <p>{chinese ? 'Video Agent 是官方已标记 deprecated 的历史服务，不会自动改用其他模型。' : 'Video Agent is an officially deprecated legacy service. No model is substituted automatically.'}</p>
      <label>{chinese ? '明确选择视频模板' : 'Choose a video template explicitly'}<select aria-label={chinese ? '视频模板' : 'Video template'} disabled={disabled} value={value?.videoAgent?.templateId ?? ''} onChange={event => {
        const {videoAgent: _old, ...rest} = value ?? {}
        const next = {...rest, ...(event.target.value ? {videoAgent: {templateId:event.target.value}} : {})}
        onChange(Object.keys(next).length ? next : undefined)
      }}>
        <option value="">{chinese ? '请选择模板（无默认）' : 'Choose a template (no default)'}</option>
        {value?.videoAgent?.templateId && !selected ? <option value={value.videoAgent.templateId} disabled>{chinese ? '已保存但不适用于当前模式：' : 'Saved but unavailable in this mode: '}{value.videoAgent.templateId}</option> : null}
        {templates.map(template => <option key={template.id} value={template.id}>{chinese ? template.labelZh : template.labelEn}</option>)}
      </select></label>
      {selected ? <p>{selected.requiresImage ? (chinese ? '需要一张首帧图片。' : 'Requires one first-frame image.') : (chinese ? '此模板不使用图片。' : 'This template does not use an image.')}{selected.requiresText ? (chinese ? '需要非空提示词。' : 'Requires a nonempty prompt.') : ''}</p> : null}
    </div> : null}
    {unsupported ? <p>{chinese ? '已保存的 MiniMax 专用参数不适用于当前型号，内容仍保留。' : 'Saved MiniMax-specific settings are not supported by this model and are retained.'}<button type="button" disabled={disabled} onClick={() => onChange(undefined)}>{chinese ? '移除不支持的 MiniMax 参数' : 'Remove unsupported MiniMax settings'}</button></p> : null}
  </div>
}
