import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  createPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowImageGenerationNode,
  type WorkflowNodeRun,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'

vi.mock('@xyflow/react', async () => {
  const { createElement: createMockElement } = await import('react')
  return {
    Handle: ({ position, type, ...props }: Record<string, unknown>) =>
      createMockElement('span', {
        ...props,
        'data-position': position,
        'data-type': type,
      }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => undefined,
  }
})

import {
  ImageGenerationWorkflowNode,
  VideoGenerationWorkflowNode,
  WorkflowNodeActionsProvider,
  type WorkflowNodeActions,
} from './WorkflowNodes'

const renderNode = (
  workflow: WorkflowDocument,
  nodeId: string,
  Node: ComponentType<any>,
  data: WorkflowImageGenerationNode['data'] | WorkflowVideoGenerationNode['data'],
  runs: readonly WorkflowNodeRun[],
): string => {
  const actions = {
    language: 'en',
    workflow,
    mutationsDisabled: false,
    runsByNodeId: new Map([[nodeId, runs]]),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    imageArtifacts: [],
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
  } satisfies WorkflowNodeActions

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      children: createElement(Node, { id: nodeId, data, selected: true }),
    }),
  )
}

describe('G0 generated-media preview defects', () => {
  it('renders a selected image run from its immutable output snapshot while live artifacts are still unavailable', () => {
    const base = createPrimaryWorkflow('g0-image-snapshot', '2026-07-27T00:00:00.000Z')
    const node: WorkflowImageGenerationNode = {
      id: 'image-generation-1',
      type: 'image_generation',
      position: { x: 720, y: 120 },
      data: {
        label: 'Generated image',
        providerProfileId: 'image-provider-1',
        modelConfigId: 'image-model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        selectedRunId: 'image-run-1',
        selectedOutputId: 'image-output-1',
      },
    }
    const snapshotUrl = 'hoodmagic-image://artifact/image-artifact-1'
    const snapshot = {
      id: 'image-artifact-1',
      taskId: 'image-task-1',
      outputId: 'image-output-1',
      outputIndex: 0,
      fileUrl: snapshotUrl,
      mimeType: 'image/png',
      sizeBytes: 4,
      source: 'provider_base64' as const,
      contentHash: 'a'.repeat(64),
      contentIdentity: 'image-content-1',
      promotions: [],
      createdAt: '2026-07-27T00:00:01.000Z',
    } as const
    const run = {
      mediaKind: 'image',
      id: 'image-run-1',
      commandId: 'image-command-1',
      workflowId: base.id,
      nodeId: node.id,
      status: 'succeeded',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'Create an image',
        references: [],
        providerProfileId: 'image-provider-1',
        modelConfigId: 'image-model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'image-input-1',
      taskId: 'image-task-1',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: base.id,
              runId: 'image-run-1',
              outputId: 'image-output-1',
              artifactId: 'image-artifact-1',
            },
            outputIndex: 0,
            contentHash: snapshot.contentHash,
            snapshot,
          },
        ],
        createdAt: '2026-07-27T00:00:01.000Z',
      },
      createdAt: '2026-07-27T00:00:00.000Z',
      updatedAt: '2026-07-27T00:00:01.000Z',
      completedAt: '2026-07-27T00:00:01.000Z',
    } as const satisfies WorkflowNodeRun
    const workflow = { ...base, nodes: [...base.nodes, node] }

    const markup = renderNode(workflow, node.id, ImageGenerationWorkflowNode as ComponentType<any>, node.data, [run])

    expect(markup).toContain(`src="${snapshotUrl}"`)
  })

  it('plays a succeeded video run when its only durable preview locator is local', () => {
    const base = createPrimaryWorkflow('g0-video-local', '2026-07-27T00:00:00.000Z')
    const original = base.nodes.find(
      (candidate): candidate is WorkflowVideoGenerationNode => candidate.type === 'video_generation',
    )
    if (!original) throw new Error('Expected starter video node.')
    const provider = 'hoodmagic' as const
    const model = 'preview-test-model'
    const node: WorkflowVideoGenerationNode = {
      ...original,
      data: {
        ...original.data,
        provider,
        model,
        selectedRunId: 'video-run-1',
      },
    }
    const localUrl = 'hoodmagic-media://artifact/video-artifact-1'
    const run = {
      mediaKind: 'video',
      id: 'video-run-1',
      commandId: 'video-command-1',
      workflowId: base.id,
      nodeId: node.id,
      status: 'succeeded',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'Create a video',
        references: [],
        provider,
        providerProfileFingerprint: 'video-profile-1',
        model,
        resolution: node.data.resolution,
        ratio: node.data.ratio,
        duration: node.data.duration,
        generateAudio: node.data.generateAudio,
        enableWebSearch: node.data.enableWebSearch,
        watermark: node.data.watermark,
        returnLastFrame: node.data.returnLastFrame,
      },
      inputFingerprint: 'video-input-1',
      request: {
        provider,
        model,
        prompt: 'Create a video',
        mode: 'text_only',
        content: [{ type: 'text', text: 'Create a video' }],
        resolution: node.data.resolution,
        ratio: node.data.ratio,
        duration: node.data.duration,
        generateAudio: node.data.generateAudio,
      },
      output: {
        availability: 'available',
        localFileUrl: localUrl,
        createdAt: '2026-07-27T00:00:01.000Z',
      },
      createdAt: '2026-07-27T00:00:00.000Z',
      updatedAt: '2026-07-27T00:00:01.000Z',
      completedAt: '2026-07-27T00:00:01.000Z',
    } as const satisfies WorkflowNodeRun
    const workflow = {
      ...base,
      nodes: base.nodes.map((candidate) => (candidate.id === node.id ? node : candidate)),
    }

    const markup = renderNode(workflow, node.id, VideoGenerationWorkflowNode as ComponentType<any>, node.data, [run])

    expect(markup).toContain(`src="${localUrl}"`)
  })
})
