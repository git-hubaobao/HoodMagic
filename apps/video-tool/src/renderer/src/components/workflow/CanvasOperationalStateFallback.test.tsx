import {
  createPrimaryWorkflow,
  type WorkflowAudioGenerationNode,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AudioGenerationWorkflowNode, AudioWorkflowNodeActionsProvider } from './AudioWorkflowNodes'
import { TextGenerationWorkflowNode } from './TextGenerationWorkflowNode'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from './WorkflowNodes'

const workflow = createPrimaryWorkflow('operational-state-fallback', '2026-07-30T00:00:00.000Z')

const workflowActions = (overrides: Partial<WorkflowNodeActions> = {}): WorkflowNodeActions => ({
  language: 'en',
  workflow,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  mutationsDisabled: false,
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
  ...overrides,
})

const flowProps = {
  deletable: true,
  draggable: true,
  dragging: false,
  isConnectable: true,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
  selected: false,
  selectable: true,
  zIndex: 0,
} as const

describe('Canvas operational state fallback', () => {
  it('does not show legacy text when the authoritative selection is missing', () => {
    const node: WorkflowTextGenerationNode = {
      id: 'text-missing',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text',
        prompt: 'Write',
        providerId: 'provider',
        model: 'model',
        temperature: 0.7,
        maxTokens: 256,
        output: 'Legacy text must stay hidden',
      },
    }
    const markup = renderToStaticMarkup(
      <ReactFlowProvider>
        <WorkflowNodeActionsProvider
          value={workflowActions({
            textGenerationViews: new Map([
              [
                node.id,
                {
                  runtimeV2Enabled: true,
                  runs: [],
                  artifacts: [],
                  selection: {
                    id: 'selection-text-missing',
                    workflowId: workflow.id,
                    nodeId: node.id,
                    policy: 'auto_latest_success',
                    availability: 'missing',
                    revision: 0,
                    hasNewerVersion: false,
                    updatedAt: '2026-08-11T00:00:00.000Z',
                  },
                },
              ],
            ]),
          })}
        >
          <TextGenerationWorkflowNode {...flowProps} data={node.data} id={node.id} type="text_generation" />
        </WorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    expect(markup).toContain('data-canvas-state="missing"')
    expect(markup).not.toContain('Legacy text must stay hidden')
  })

  it('does not play legacy audio when the authoritative selection is missing', () => {
    const node: WorkflowAudioGenerationNode = {
      id: 'audio-missing',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio',
        prompt: 'Read',
        providerId: 'provider',
        model: 'model',
        voice: 'nova',
        responseFormat: 'mp3',
        outputUrl: 'https://example.invalid/legacy-audio.mp3',
      },
    }
    const markup = renderToStaticMarkup(
      <ReactFlowProvider>
        <AudioWorkflowNodeActionsProvider
          value={{
            availabilityReason: 'configuration_required',
            enabled: false,
            modelOptions: [],
            onCancel: () => undefined,
            onRetry: () => undefined,
            onUpdate: () => undefined,
            views: new Map([
              [
                node.id,
                {
                  runtimeV2Enabled: true,
                  runs: [],
                  artifacts: [],
                  selection: {
                    id: 'audio-selection',
                    workflowId: workflow.id,
                    nodeId: node.id,
                    policy: 'pinned',
                    availability: 'missing',
                    revision: 1,
                    hasNewerVersion: false,
                    runId: 'missing-run',
                    artifactId: 'missing-artifact',
                    submissionSequence: 1,
                    acceptedAt: '2026-07-30T00:00:00.000Z',
                    updatedAt: '2026-07-30T00:00:00.000Z',
                  },
                },
              ],
            ]),
          }}
        >
          <WorkflowNodeActionsProvider value={workflowActions()}>
            <AudioGenerationWorkflowNode {...flowProps} data={node.data} id={node.id} type="audio_generation" />
          </WorkflowNodeActionsProvider>
        </AudioWorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    expect(markup).toContain('data-canvas-state="missing"')
    expect(markup).toContain('data-canvas-state="unconfigured"')
    expect(markup).not.toContain('<audio')
    expect(markup).not.toContain(node.data.outputUrl)
    expect(markup).not.toContain('Audio generation is disabled')
  })
})
