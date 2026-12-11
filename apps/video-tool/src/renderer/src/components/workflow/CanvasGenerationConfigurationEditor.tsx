import { TextGenerationComposerControlsContent } from '../generation/GenerationComposerContent'
import type {
  WorkflowAudioGenerationNode,
  WorkflowImageGenerationNode,
  WorkflowTextGenerationNode,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { JSX, ReactNode } from 'react'
import { useState } from 'react'

import { getCopy } from '../../i18n'
import { matchesWorkflowVideoModelIdentity } from '../../workflow/mediaModelCapabilities'
import { type AudioConfigurationActions, AudioGenerationComposerControls } from './AudioGenerationComposerControls'
import {
  ImageGenerationOutputControls,
  TextGenerationAdvancedControls,
  VideoGenerationAdvancedControls,
} from './CanvasGenerationAdvancedControls'
import { useImageGenerationParameterControls, type WorkflowNodeOverlay } from './ImageGenerationParameterControls'
import { buildVideoGenerationParameterControls } from './VideoGenerationParameterControls'
import { WorkflowParameterPanel } from './WorkflowParameterControls'
import { useWorkflowNodeActions } from './workflowNodeActions'

type ComposerGeneratorNode =
  | WorkflowTextGenerationNode
  | WorkflowImageGenerationNode
  | WorkflowVideoGenerationNode
  | WorkflowAudioGenerationNode

type ComposerControlsProps = Readonly<{
  advancedContent?: ReactNode
  audioActions: AudioConfigurationActions
  disabled: boolean
  disabledReason?: string
  inlineEndControl?: ReactNode
  node: ComposerGeneratorNode
}>

const TextGenerationComposerControls = ({
  advancedContent,
  disabled,
  disabledReason,
  node,
}: Omit<ComposerControlsProps, 'audioActions' | 'node'> &
  Readonly<{ node: WorkflowTextGenerationNode }>): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const copy = getCopy(actions.language)
  const modelOptions = actions.textModelOptions ?? []
  const configuredModel = modelOptions.find((option) => option.id === node.data.modelConfigId)
  return <TextGenerationComposerControlsContent language={actions.language} disabled={disabled} disabledReason={disabledReason}
    model={{ disabled, value: configuredModel?.id ?? '', label: copy.canvas.modelLabel,
      options: modelOptions.map(option => ({ value: option.id, label: option.label })),
      onChange: modelId => {
        const selected = modelOptions.find(option => option.id === modelId)
        if (selected) actions.onUpdateText?.(node.id, { modelConfigId: selected.id, model: selected.model, providerId: selected.providerId })
      } }}
    parameters={<><TextGenerationAdvancedControls actions={actions} disabled={disabled} {...(disabledReason ? { disabledReason } : {})} node={node} />{advancedContent}</>} />
}

const ImageGenerationComposerControls = ({
  advancedContent,
  disabled,
  disabledReason,
  node,
}: Omit<ComposerControlsProps, 'audioActions' | 'node'> &
  Readonly<{ node: WorkflowImageGenerationNode }>): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const copy = getCopy(actions.language)
  const [activeOverlay, setActiveOverlay] = useState<WorkflowNodeOverlay>(null)
  const { imageParameterControls } = useImageGenerationParameterControls({
    id: node.id,
    data: node.data,
    actions,
    activeOverlay,
    setActiveOverlay,
    disabled,
    ...(disabledReason ? { disabledReason } : {}),
  })
  const selectedModel = actions.imageModelOptions?.find((option) => option.id === node.data.modelConfigId)
  return (
    <div className={'workflow-node-parameter-row'}>
      {imageParameterControls}
      <WorkflowParameterPanel
        disabled={disabled}
        {...(disabledReason ? { disabledReason } : {})}
        label={copy.canvas.imageSettings}
        summary={`${copy.canvas.formatLabel}: ${node.data.outputFormat}`}
        variant={'image'}
      >
        <ImageGenerationOutputControls
          actions={actions}
          disabled={disabled}
          {...(disabledReason ? { disabledReason } : {})}
          node={node}
          selectedModel={selectedModel}
        />
        {advancedContent}
      </WorkflowParameterPanel>
    </div>
  )
}

const VideoGenerationComposerControls = ({
  advancedContent,
  disabled,
  disabledReason,
  inlineEndControl,
  node,
}: Omit<ComposerControlsProps, 'audioActions' | 'node'> &
  Readonly<{ node: WorkflowVideoGenerationNode }>): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const copy = getCopy(actions.language)
  const [activeOverlay, setActiveOverlay] = useState<WorkflowNodeOverlay>(null)
  const selectedModel = actions.videoModelOptions?.find((option) =>
    matchesWorkflowVideoModelIdentity(node.data, option),
  )
  return (
    <div className={'workflow-node-parameter-row workflow-node-parameter-row--video'}>
      {buildVideoGenerationParameterControls({
        id: node.id,
        data: node.data,
        actions,
        activeOverlay,
        setActiveOverlay,
        disabled,
        ...(disabledReason ? { disabledReason } : {}),
      })}
      <WorkflowParameterPanel
        disabled={disabled}
        {...(disabledReason ? { disabledReason } : {})}
        label={copy.canvas.videoSettings}
        summary={copy.canvas.videoSettings}
        variant={'video'}
      >
        <VideoGenerationAdvancedControls
          actions={actions}
          disabled={disabled}
          {...(disabledReason ? { disabledReason } : {})}
          node={node}
          selectedModel={selectedModel}
        />
        {advancedContent}
      </WorkflowParameterPanel>
      {inlineEndControl}
    </div>
  )
}

export const CanvasGenerationComposerControls = (props: ComposerControlsProps): JSX.Element => {
  const { node } = props
  if (node.type === 'text_generation') return <TextGenerationComposerControls {...props} node={node} />
  if (node.type === 'image_generation') return <ImageGenerationComposerControls {...props} node={node} />
  if (node.type === 'video_generation') return <VideoGenerationComposerControls {...props} node={node} />
  return (
    <AudioGenerationComposerControls
      actions={props.audioActions}
      disabled={props.disabled}
      {...(props.advancedContent === undefined ? {} : { advancedContent: props.advancedContent })}
      {...(props.inlineEndControl === undefined ? {} : { inlineEndControl: props.inlineEndControl })}
      node={node}
    />
  )
}
