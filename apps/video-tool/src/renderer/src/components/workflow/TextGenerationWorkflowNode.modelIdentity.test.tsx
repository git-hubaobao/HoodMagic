import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { TextGenerationWorkflowNode } from './TextGenerationWorkflowNode'
import { WorkflowNodeActionsProvider } from './WorkflowNodes'
import type { WorkflowNodeActions } from './WorkflowNodes'

const renderNode = (
  data: WorkflowTextGenerationNode['data'],
  textModelOptions: NonNullable<WorkflowNodeActions['textModelOptions']>,
): string => {
  const workflow = createPrimaryWorkflow('text-model-identity', '2026-09-05T00:00:00.000Z')
  const actions = {
    language: 'en' as const,
    workflow,
    runsByNodeId: new Map(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    mutationsDisabled: false,
    textModelOptions,
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
  } satisfies WorkflowNodeActions
  return renderToStaticMarkup(
    <ReactFlowProvider>
      <WorkflowNodeActionsProvider value={actions}>
        <TextGenerationWorkflowNode
          data={data}
          deletable
          draggable
          dragging={false}
          id={`text-node-${data.modelConfigId ?? data.model}`}
          isConnectable
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          selected
          selectable
          type="text_generation"
          zIndex={0}
        />
      </WorkflowNodeActionsProvider>
    </ReactFlowProvider>,
  )
}

const baseData: WorkflowTextGenerationNode['data'] = {
  label: 'Text',
  prompt: 'Write',
  documentText: '',
  generationPrompt: '',
  providerId: 'legacy-provider',
  model: 'legacy-model',
  temperature: 0.7,
  maxTokens: 256,
}

const modelOptions: NonNullable<WorkflowNodeActions['textModelOptions']> = [
  {
    id: 'text-model-config',
    label: 'Reviewed text model',
    providerId: '',
    model: 'Reviewed text model',
    supportsImageInput: false,
  },
  {
    id: 'other-model-config',
    label: 'Legacy display collision',
    providerId: 'legacy-provider',
    model: 'legacy-model',
    supportsImageInput: false,
  },
]

describe('TextGenerationWorkflowNode model identity', () => {
  it('uses modelConfigId before incompatible legacy display fields', () => {
    const markup = renderNode({ ...baseData, modelConfigId: 'text-model-config' }, modelOptions)

    expect(markup).not.toContain('data-canvas-state="unconfigured"')
  })

  it('does not fall back to matching legacy fields when modelConfigId is present but unknown', () => {
    const markup = renderNode({ ...baseData, modelConfigId: 'missing-model-config' }, modelOptions)

    expect(markup).toContain('data-canvas-state="unconfigured"')
  })

  it('does not fall back to matching legacy fields when modelConfigId is explicitly empty', () => {
    const markup = renderNode({ ...baseData, modelConfigId: '' }, modelOptions)

    expect(markup).toContain('data-canvas-state="unconfigured"')
  })

  it('uses legacy provider and model fields only when modelConfigId is absent', () => {
    const markup = renderNode(baseData, modelOptions)

    expect(markup).not.toContain('data-canvas-state="unconfigured"')
  })
})
