import type { GenerationRun } from '@hoodmagic/generation-core'
import {
  createPrimaryWorkflow,
  type WorkflowVideoGenerationNode,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { VideoGenerationWorkflowNode } from './VideoGenerationWorkflowNode'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from './WorkflowNodes'

vi.mock('../../features/canvas/components/CanvasVideoEditorHost', () => ({
  useCanvasVideoEditor: () => () => undefined,
}))

const workflow = createPrimaryWorkflow('compact-video-node-interaction', '2026-08-06T00:00:00.000Z')

const actions = (): WorkflowNodeActions => ({
  language: 'en',
  workflow,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  mutationsDisabled: false,
  videoModelOptions: [],
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
})

const flowProps = {
  deletable: true,
  draggable: true,
  dragging: false,
  isConnectable: true,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
  selected: true,
  selectable: true,
  zIndex: 0,
} as const

const editorNode: WorkflowVideoGenerationNode = {
  id: 'video-editor-1',
  type: 'video_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Video edit',
    functionMode: 'video_editor',
    generationMode: 'edit',
    primarySource: { kind: 'asset', assetId: 'original-video' },
    prompt: 'Keep the landscape.',
    provider: 'hoodmagic',
    model: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
}

const renderEditor = (overrides: Partial<WorkflowNodeActions> = {}): string =>
  renderToStaticMarkup(
    <ReactFlowProvider>
      <WorkflowNodeActionsProvider
        value={{ ...actions(), workflow: { ...workflow, nodes: [...workflow.nodes, editorNode] }, ...overrides }}
      >
        <VideoGenerationWorkflowNode {...flowProps} data={editorNode.data} id={editorNode.id} type={editorNode.type} />
      </WorkflowNodeActionsProvider>
    </ReactFlowProvider>,
  )

const legacyRun = (status: WorkflowVideoNodeRun['status']): WorkflowVideoNodeRun => ({
  id: 'legacy-editor-run',
  commandId: 'legacy-editor-command',
  workflowId: workflow.id,
  nodeId: editorNode.id,
  mediaKind: 'video',
  status,
  inputSnapshot: {
    promptNodeId: editorNode.id,
    prompt: 'Keep the landscape.',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: '',
    model: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'legacy-editor-input',
  request: {
    provider: 'hoodmagic',
    model: 'video-model',
    prompt: 'Keep the landscape.',
    mode: 'edit',
    content: [{ type: 'text', text: 'Keep the landscape.' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  createdAt: '2026-10-12T00:00:00.000Z',
  updatedAt: '2026-10-12T00:00:00.000Z',
})

const v2Run = (status: GenerationRun['status']): GenerationRun => ({
  id: 'v2-editor-run',
  commandId: 'v2-editor-command',
  commandFingerprint: 'v2-editor-command-fingerprint',
  workflowId: workflow.id,
  nodeId: editorNode.id,
  mediaKind: 'video',
  status,
  revision: 1,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 0,
  artifactIds: [],
  progress: {
    percent: 63,
    phase: 'running',
    source: 'provider',
    updatedAt: '2026-10-12T00:00:00.000Z',
  },
  acceptedAt: '2026-10-12T00:00:00.000Z',
  updatedAt: '2026-10-12T00:00:00.000Z',
})

const withV2Run = (status: GenerationRun['status']): Partial<WorkflowNodeActions> => ({
  videoGenerationViews: new Map([[editorNode.id, { runtimeV2Enabled: true, runs: [v2Run(status)], artifacts: [] }]]),
})

describe('VideoGenerationWorkflowNode interaction', () => {
  it('keeps the static Video card compact and delegates run history controls to Canvas Inspector', () => {
    const node: WorkflowVideoGenerationNode = {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video',
        prompt: 'A train crosses a snowy valley.',
        provider: 'hoodmagic',
        model: 'video-model',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    }
    const markup = renderToStaticMarkup(
      <ReactFlowProvider>
        <WorkflowNodeActionsProvider value={actions()}>
          <VideoGenerationWorkflowNode {...flowProps} data={node.data} id={node.id} type={node.type} />
        </WorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    expect(markup).toContain('workflow-node-video-generator workflow-node-unified')
    expect(markup).toContain('aria-label="Video generator: Video"')
    expect(markup).toContain('data-preview-state="empty"')
    expect(markup).toContain('role="img"')
    expect(markup).toContain('<svg')
    expect(markup).not.toContain('No playable result is available')
    expect(markup).toContain('id="context-in"')
    expect(markup).toContain('id="reference-out"')
    expect(markup).not.toContain('Select this version')
    expect(markup).not.toContain('aria-label="Cancel"')
    expect(markup).not.toContain('aria-label="Retry"')
    expect(markup).not.toContain('workflow-version-card')
  })

  it('shows progress without the central edit button during local submission', () => {
    const markup = renderEditor({ runningNodeIds: new Set([editorNode.id]) })

    expect(markup).toContain('data-generation-progress-placement="center"')
    expect(markup).toContain('role="progressbar"')
    expect(markup.includes('workflow-image-editor-trigger')).toBe(false)
  })

  it.each(['queued', 'running'] as const)(
    'shows progress without the central edit button for a persisted legacy %s run',
    (status) => {
      const markup = renderEditor({ runsByNodeId: new Map([[editorNode.id, [legacyRun(status)]]]) })

      expect(markup).toContain('role="progressbar"')
      expect(markup.includes('workflow-image-editor-trigger')).toBe(false)
    },
  )

  it.each([
    'accepted',
    'preparing',
    'prepared',
    'submitting',
    'queued',
    'running',
    'finalizing',
    'submission_unknown',
  ] as const)('shows progress without the central edit button for a V2 %s run', (status) => {
    const markup = renderEditor(withV2Run(status))

    expect(markup).toContain('data-generation-progress-placement="center"')
    expect(markup).toContain('role="progressbar"')
    expect(markup).toContain(`aria-valuenow="${status === 'submission_unknown' ? 0 : 63}"`)
    expect(markup.includes('workflow-image-editor-trigger')).toBe(false)
  })

  it('keeps the direct edit action enabled while idle', () => {
    const markup = renderEditor()

    expect(markup).toMatch(
      /<button[^>]*class="nodrag workflow-image-editor-trigger"[^>]*aria-label="Advanced edit"[^>]*>/u,
    )
    expect(markup.match(/<button[^>]*aria-label="Advanced edit"[^>]*>/u)?.[0]).not.toContain('disabled')
    expect(markup.includes('role="progressbar"')).toBe(false)
  })

  it.each(['failed', 'succeeded'] as const)('restores direct editing after a legacy %s run', (status) => {
    const markup = renderEditor({ runsByNodeId: new Map([[editorNode.id, [legacyRun(status)]]]) })

    expect(markup.match(/<button[^>]*aria-label="Advanced edit"[^>]*>/u)?.[0]).toBeDefined()
    expect(markup.match(/<button[^>]*aria-label="Advanced edit"[^>]*>/u)?.[0]).not.toContain('disabled')
    expect(markup.includes('role="progressbar"')).toBe(false)
  })

  it.each(['failed', 'succeeded', 'cancelled', 'interrupted'] as const)(
    'restores direct editing after a V2 %s run',
    (status) => {
      const markup = renderEditor(withV2Run(status))

      expect(markup.match(/<button[^>]*aria-label="Advanced edit"[^>]*>/u)?.[0]).toBeDefined()
      expect(markup.match(/<button[^>]*aria-label="Advanced edit"[^>]*>/u)?.[0]).not.toContain('disabled')
      expect(markup.includes('role="progressbar"')).toBe(false)
    },
  )
})
