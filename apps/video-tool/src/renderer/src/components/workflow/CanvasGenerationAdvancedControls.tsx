import { TextGenerationParameterFields } from '../generation/GenerationComposerContent'
import { TextAudioProcessingFields } from '../generation/TextAudioProcessingFields'
import { getVideoToolApi } from '../../api'
import { textInputPolicyForNode, textInputRunDisabledReason } from './textInputPresentation'
import { OpenAiConversationPicker } from '../generation/OpenAiConversationPicker'
import { FormSelect } from '../FormSelect'
import type {
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { JSX } from 'react'

import { getCopy } from '../../i18n'
import type { WorkflowNodeActions } from './workflowNodeActionTypes'
import type { WorkflowImageModelOption, WorkflowVideoModelOption } from './workflowNodeModels'

type ConfigurationControlProps<T> = Readonly<{
  actions: WorkflowNodeActions
  disabled: boolean
  disabledReason?: string
  node: T
}>

const finiteValue = (value: number, minimum: number, maximum: number): number | undefined =>
  Number.isFinite(value) ? Math.max(minimum, Math.min(maximum, value)) : undefined

const disabledControlAccessibility = (label: string, disabled: boolean, disabledReason?: string) => {
  const accessibleLabel = disabled && disabledReason ? `${label}. ${disabledReason}` : label
  return {
    'aria-label': accessibleLabel,
    'data-disabled-reason': disabled ? disabledReason : undefined,
    title: accessibleLabel,
  }
}

export const TextGenerationAdvancedControls = ({
  actions,
  disabled,
  disabledReason,
  node,
}: ConfigurationControlProps<WorkflowTextGenerationNode>): JSX.Element => {
  const policy = textInputPolicyForNode(node, actions.textModelOptions)
  return <TextGenerationParameterFields language={actions.language} disabled={disabled} disabledReason={disabledReason}
    temperature={node.data.temperature} maxTokens={node.data.maxTokens} policy={policy}
    issue={textInputRunDisabledReason(actions.workflow, node, actions.textModelOptions, actions.language)}
    onChange={patch => actions.onUpdateText?.(node.id, patch)}>
    <TextAudioProcessingFields language={actions.language} disabled={disabled} nativeSupported={policy.audio.mode === 'native'} value={node.data.audioContextProcessing}
      models={(actions.textModelOptions ?? []).filter(model => model.inputPolicy?.audio.mode === 'native').map(model => ({ id: model.id, label: model.label }))}
      onChange={processing => actions.onUpdateText?.(node.id, { audioContextProcessing: processing,
        ...(node.data.attachments?.some(a => a.kind === 'audio') ? { attachments: node.data.attachments.map(a => a.kind === 'audio' ? { ...a, processing } : a) } : {}) })} />
    <OpenAiConversationPicker api={typeof window==='undefined'?undefined:getVideoToolApi()} modelConfigId={node.data.modelConfigId} value={node.data.remoteConversationReceipt} onChange={remoteConversationReceipt=>actions.onUpdateText?.(node.id,{remoteConversationReceipt})} disabled={disabled} chinese={actions.language==='zh'}/>
  </TextGenerationParameterFields>
}

export const ImageGenerationOutputControls = ({
  actions,
  disabled,
  disabledReason,
  node,
  selectedModel,
}: ConfigurationControlProps<WorkflowImageGenerationNode> &
  Readonly<{ selectedModel?: WorkflowImageModelOption | undefined }>): JSX.Element | null => {
  const copy = getCopy(actions.language).canvas
  if (selectedModel?.supportedFormats?.length === 0) return null
  const formats = selectedModel?.supportedFormats?.length
    ? selectedModel.supportedFormats
    : ([node.data.outputFormat] as const)
  return (
    <div className="workflow-inspector-configuration-fields">
      <label>
        <span>{copy.formatLabel}</span>
        <FormSelect
          disabled={disabled}
          {...disabledControlAccessibility(copy.formatLabel, disabled, disabledReason)}
          onChange={(event) =>
            actions.onUpdateImage?.(node.id, {
              outputFormat: event.currentTarget.value as WorkflowImageGenerationNode['data']['outputFormat'],
            })
          }
          value={node.data.outputFormat}
        >
          {formats.map((format) => (
            <option key={format} value={format}>
              {format === 'jpeg' ? 'JPEG' : format.toUpperCase()}
            </option>
          ))}
        </FormSelect>
      </label>
    </div>
  )
}

const VideoToggle = ({
  checked,
  disabled,
  disabledReason,
  label,
  onChange,
}: Readonly<{
  checked: boolean
  disabled: boolean
  disabledReason?: string
  label: string
  onChange: (checked: boolean) => void
}>): JSX.Element => (
  <div className="workflow-compact-toggle-row" data-disabled={disabled ? 'true' : 'false'}>
    <span>{label}</span>
    <button
      aria-checked={checked}
      aria-label={disabled && disabledReason ? `${label}. ${disabledReason}` : label}
      className="workflow-compact-toggle-row__control"
      data-disabled-reason={disabled ? disabledReason : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      role="switch"
      title={disabledReason ?? label}
      type="button"
    >
      <span aria-hidden="true" />
    </button>
  </div>
)

export const VideoGenerationAdvancedControls = ({
  actions,
  disabled,
  disabledReason,
  node,
  selectedModel,
}: ConfigurationControlProps<WorkflowVideoGenerationNode> &
  Readonly<{ selectedModel?: WorkflowVideoModelOption | undefined }>): JSX.Element => {
  const copy = getCopy(actions.language).inspector
  const canvasCopy = getCopy(actions.language).canvas
  const modelUnavailable = selectedModel === undefined
  const webSearchUnsupported = modelUnavailable || !selectedModel.supportsWebSearch
  const lastFrameUnsupported = modelUnavailable || !selectedModel.supportsLastFrame
  const disabledBySurfaceReason = disabledReason ?? canvasCopy.parameterCanvasLocked
  const webSearchDisabledReason = disabled
    ? disabledBySurfaceReason
    : modelUnavailable
      ? canvasCopy.parameterConfigurationNotReady
      : canvasCopy.parameterUnsupportedByModel
  const lastFrameDisabledReason = disabled
    ? disabledBySurfaceReason
    : modelUnavailable
      ? canvasCopy.parameterConfigurationNotReady
      : canvasCopy.parameterUnsupportedByModel
  return (
    <div className="workflow-inspector-configuration-fields workflow-inspector-configuration-fields--toggles">
      <VideoToggle
        checked={node.data.generateAudio}
        disabled={disabled || !selectedModel?.supportsAudio}
        label={actions.language === 'zh' ? '生成音频' : 'Generate audio'}
        onChange={(generateAudio) => actions.onUpdateVideo?.(node.id, {generateAudio})}
      />
      <label className="field">
        <span>{actions.language === 'zh' ? '随机种子' : 'Seed'}</span>
        <input
          type="number"
          min={-1}
          max={2147483647}
          step={1}
          aria-label={actions.language === 'zh' ? '随机种子' : 'Seed'}
          disabled={disabled || !selectedModel?.supportsSeed}
          title={
            disabled
              ? disabledBySurfaceReason
              : !selectedModel?.supportsSeed
                ? canvasCopy.parameterUnsupportedByModel
                : undefined
          }
          value={node.data.seed ?? ''}
          onChange={(event) => {
            const value = event.currentTarget.value
            if (value === '') actions.onUpdateVideo?.(node.id, { seed: undefined })
            else {
              const seed = Number(value)
              if (Number.isInteger(seed) && seed >= -1 && seed <= 2147483647) actions.onUpdateVideo?.(node.id, { seed })
            }
          }}
        />
      </label>
      <VideoToggle
        checked={node.data.enableWebSearch}
        disabled={disabled || webSearchUnsupported}
        {...(disabled || webSearchUnsupported ? { disabledReason: webSearchDisabledReason } : {})}
        label={copy.webSearch}
        onChange={(enableWebSearch) => actions.onUpdateVideo?.(node.id, { enableWebSearch })}
      />
      <VideoToggle
        checked={node.data.watermark}
        disabled={disabled || modelUnavailable}
        {...(disabled || modelUnavailable
          ? {
              disabledReason: disabled ? disabledBySurfaceReason : canvasCopy.parameterConfigurationNotReady,
            }
          : {})}
        label={copy.watermark}
        onChange={(watermark) => actions.onUpdateVideo?.(node.id, { watermark })}
      />
      <VideoToggle
        checked={node.data.returnLastFrame}
        disabled={disabled || lastFrameUnsupported}
        {...(disabled || lastFrameUnsupported ? { disabledReason: lastFrameDisabledReason } : {})}
        label={copy.lastFrame}
        onChange={(returnLastFrame) => actions.onUpdateVideo?.(node.id, { returnLastFrame })}
      />
    </div>
  )
}
