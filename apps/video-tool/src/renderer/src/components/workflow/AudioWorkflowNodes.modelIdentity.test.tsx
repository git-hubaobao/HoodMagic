import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { WorkflowAudioModelOption } from './audioGenerationController'
import { AudioGenerationWorkflowNode, AudioWorkflowNodeActionsProvider } from './AudioWorkflowNodes'
import { WorkflowNodeActionsProvider } from './WorkflowNodes'
import type { WorkflowNodeActions } from './WorkflowNodes'

const renderNode = (data: WorkflowAudioGenerationNode['data']): string => {
  const workflow = createPrimaryWorkflow('audio-model-identity', '2026-09-05T00:00:00.000Z')
  const workflowActions = {
    language: 'en' as const,
    workflow,
    runsByNodeId: new Map(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    mutationsDisabled: false,
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
  } satisfies WorkflowNodeActions
  const modelOptions = [
    {
      id: 'audio-model-config',
      label: 'Reviewed audio model',
      providerId: '',
      model: 'Reviewed audio model',
      parameterSchemaId: 'audio.reviewed.v1',
      parameterControls: [],
      legacyDisplayBindings: [],
      maxInputChars: 1_000,
      legacyOpenAiSpeech: false,
    },
    {
      id: 'other-audio-model-config',
      label: 'Legacy display collision',
      providerId: 'legacy-provider',
      model: 'legacy-model',
      parameterSchemaId: 'audio.legacy.v1',
      parameterControls: [],
      legacyDisplayBindings: [],
      maxInputChars: 1_000,
      legacyOpenAiSpeech: false,
    },
  ] satisfies readonly WorkflowAudioModelOption[]
  return renderToStaticMarkup(
    <ReactFlowProvider>
      <AudioWorkflowNodeActionsProvider
        value={{
          views: new Map(),
          enabled: true,
          modelOptions,
          onUpdate: () => undefined,
          onCancel: () => undefined,
          onRetry: () => undefined,
        }}
      >
        <WorkflowNodeActionsProvider value={workflowActions}>
          <AudioGenerationWorkflowNode
            data={data}
            deletable
            draggable
            dragging={false}
            id={`audio-node-${data.modelConfigId ?? data.model}`}
            isConnectable
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            selected
            selectable
            type="audio_generation"
            zIndex={0}
          />
        </WorkflowNodeActionsProvider>
      </AudioWorkflowNodeActionsProvider>
    </ReactFlowProvider>,
  )
}

const baseData: WorkflowAudioGenerationNode['data'] = {
  label: 'Audio',
  prompt: 'Narrate',
  providerId: 'legacy-provider',
  model: 'legacy-model',
}

describe('AudioGenerationWorkflowNode model identity', () => {
  it('uses modelConfigId before incompatible legacy display fields', () => {
    const markup = renderNode({ ...baseData, modelConfigId: 'audio-model-config' })

    expect(markup).not.toContain('data-canvas-state="unconfigured"')
  })

  it('does not fall back to matching legacy fields when modelConfigId is present but unknown', () => {
    const markup = renderNode({ ...baseData, modelConfigId: 'missing-audio-model-config' })

    expect(markup).toContain('data-canvas-state="unconfigured"')
  })

  it('does not fall back to matching legacy fields when modelConfigId is explicitly empty', () => {
    const markup = renderNode({ ...baseData, modelConfigId: '' })

    expect(markup).toContain('data-canvas-state="unconfigured"')
  })

  it('uses legacy provider and model fields only when modelConfigId is absent', () => {
    const markup = renderNode(baseData)

    expect(markup).not.toContain('data-canvas-state="unconfigured"')
  })
})
