import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { TextGenerationNodeViewDto } from '../../../../shared/video'
import { CanvasInspector, type CanvasInspectorProps } from './CanvasInspector'

const props = (): CanvasInspectorProps => {
  const workflow = createPrimaryWorkflow('inspector', '2026-07-28T00:00:00.000Z')
  const node = workflow.nodes.find((candidate) => candidate.type === 'video_generation')
  if (!node) throw new Error('primary workflow must contain a video generator')
  const run = {
    id: 'run-1',
    commandId: 'command-1',
    workflowId: workflow.id,
    nodeId: node.id,
    status: 'succeeded',
    inputSnapshot: {},
    inputFingerprint: 'fingerprint',
    request: {},
    taskId: 'task-1',
    output: {
      availability: 'available',
      localFileUrl: 'hoodmagic-media://video/run-1',
      createdAt: '2026-07-28T00:00:01.000Z',
    },
    createdAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:01.000Z',
  } as CanvasInspectorProps['runs'][number]
  const ok = async () => ({ ok: true as const, value: undefined })
  return {
    language: 'en',
    workflow,
    node,
    runs: [run],
    allRuns: [run],
    disabled: false,
    running: false,
    nodeRunActions: {
      run: vi.fn(ok),
      cancel: vi.fn(ok),
      retry: vi.fn(ok),
      selectOutput: vi.fn(ok),
      createResultNode: vi.fn(ok),
      downloadArtifact: vi.fn(ok),
      revealArtifact: vi.fn(ok),
    },
    getRetryDisabledReason: () => undefined,
    onClose: vi.fn(),
  }
}

describe('CanvasInspector', () => {
  it('exposes configuration, inputs, history, output selection and diagnostics', () => {
    const markup = renderToStaticMarkup(createElement(CanvasInspector, props()))
    expect(markup).toContain('Node configuration')
    expect(markup).toContain('Input bindings')
    expect(markup).toContain('Run history')
    expect(markup).toContain('Output selection')
    expect(markup).toContain('Diagnostics')
    expect(markup).toContain('Retry')
    expect(markup).toContain('Download')
    expect(markup).toContain('Run current settings')
  })

  it('projects selected generated text in details input bindings without falling back to document or legacy output', () => {
    const current = props()
    if (current.node.type !== 'video_generation') throw new Error('expected a video generator')
    const generatedPrompt = {
      id: 'text-prompt-1',
      type: 'text_generation',
      position: { x: 160, y: 120 },
      data: {
        label: 'Prompt refiner',
        prompt: 'Refine the brief',
        providerId: 'provider-1',
        model: 'model-1',
        temperature: 0.3,
        maxTokens: 120,
        documentText: 'Editable document text must not become a downstream prompt.',
        output: 'Legacy text output must not become a downstream prompt.',
      },
    } as const
    const workflow = {
      ...current.workflow,
      nodes: [...current.workflow.nodes, generatedPrompt],
      edges: [
        {
          id: 'edge-generated-prompt-video',
          sourceNodeId: generatedPrompt.id,
          sourceHandle: 'text' as const,
          targetNodeId: current.node.id,
          targetHandle: 'prompt' as const,
          order: 0,
        },
      ],
    }

    const selectedView = {
      runtimeV2Enabled: true,
      activeText: 'Selected GenerationArtifact prompt',
      artifacts: [],
      runs: [],
    } as TextGenerationNodeViewDto
    const markup = renderToStaticMarkup(
      createElement(CanvasInspector, {
        ...current,
        textGenerationViews: new Map([[generatedPrompt.id, selectedView]]),
        workflow,
      }),
    )

    expect(markup).toContain('data-prompt-source="text_generation"')
    expect(markup).toContain('Selected GenerationArtifact prompt')
    expect(markup).not.toContain('Editable document text must not become a downstream prompt.')
    expect(markup).not.toContain('Legacy text output must not become a downstream prompt.')
    expect(markup).not.toContain('No prompt connected')

    const unresolvedMarkup = renderToStaticMarkup(createElement(CanvasInspector, { ...current, workflow }))
    expect(unresolvedMarkup).toContain('Source: Prompt refiner')
    expect(unresolvedMarkup).not.toContain('Editable document text must not become a downstream prompt.')
    expect(unresolvedMarkup).not.toContain('Legacy text output must not become a downstream prompt.')
  })

  it('does not expose a failed run as a selectable output', () => {
    const current = props()
    const source = current.runs[0]
    if (!source || source.mediaKind === 'image') throw new Error('expected a video run')
    const { output: _output, ...withoutOutput } = source
    const failed = { ...withoutOutput, status: 'failed' as const }
    const markup = renderToStaticMarkup(createElement(CanvasInspector, { ...current, runs: [failed] }))
    expect(markup).toContain('No selectable output.')
  })

  it('shows pinned, newer, missing and downstream stale selection state without fallback', () => {
    const current = props()
    if (current.node.type !== 'video_generation') throw new Error('expected a video generator')
    const node = {
      ...current.node,
      data: {
        ...current.node.data,
        selectedRunId: 'run-missing',
        selection: {
          policy: 'pinned' as const,
          runId: 'run-missing',
          artifactId: 'video:run-missing',
          acceptedAt: '2026-07-28T00:00:00.000Z',
          availability: 'missing' as const,
          hasNewerVersion: true,
        },
        stale: true,
      },
    }
    const workflow = {
      ...current.workflow,
      nodes: current.workflow.nodes.map((candidate) => (candidate.id === node.id ? node : candidate)),
    }
    const markup = renderToStaticMarkup(createElement(CanvasInspector, { ...current, node, workflow }))
    expect(markup).toContain('Pinned to a manually selected version')
    expect(markup).toContain('A newer successful version is available')
    expect(markup).toContain('The selected artifact is missing')
    expect(markup).toContain('An upstream selection changed')
    expect(markup).toContain('aria-pressed="false"')
  })

  it('labels a pinned generated-reference edge with a lock', () => {
    const current = props()
    if (current.node.type !== 'video_generation') throw new Error('expected a video generator')
    const source = { ...current.node, id: 'video-source' }
    const workflow = {
      ...current.workflow,
      nodes: [...current.workflow.nodes, source],
      edges: [
        ...current.workflow.edges,
        {
          id: 'edge-pinned-video',
          sourceNodeId: source.id,
          sourceHandle: 'video' as const,
          targetNodeId: current.node.id,
          targetHandle: 'referenceVideos' as const,
          order: 0,
          binding: {
            mode: 'pinned' as const,
            sourceNodeId: source.id,
            runId: 'run-source',
            artifactId: 'video:run-source',
          },
        },
      ],
    }
    const markup = renderToStaticMarkup(createElement(CanvasInspector, { ...current, workflow }))
    expect(markup).toContain('Pinned version binding')
    expect(markup).toContain('workflow-binding-lock')
  })

  it('exposes selection, download and pin actions for each successful image output', () => {
    const current = props()
    const imageNode = {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    } as const
    current.workflow.nodes.push(imageNode)
    const artifact = {
      id: 'artifact-1',
      taskId: 'task-image-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-1',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'a'.repeat(64),
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      promotions: [],
      createdAt: '2026-07-28T00:00:01.000Z',
    } as const
    const imageRun = {
      mediaKind: 'image',
      id: 'run-image-1',
      commandId: 'command-image-1',
      workflowId: current.workflow.id,
      nodeId: imageNode.id,
      status: 'succeeded',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'portrait',
        references: [],
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'fingerprint',
      taskId: artifact.taskId,
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: current.workflow.id,
              runId: 'run-image-1',
              outputId: artifact.outputId,
              artifactId: artifact.id,
            },
            outputIndex: 0,
            contentHash: artifact.contentHash,
            snapshot: artifact,
          },
        ],
        createdAt: artifact.createdAt,
      },
      createdAt: '2026-07-28T00:00:00.000Z',
      updatedAt: '2026-07-28T00:00:01.000Z',
    } as const
    const markup = renderToStaticMarkup(
      createElement(CanvasInspector, { ...current, node: imageNode, runs: [imageRun] }),
    )
    expect(markup).toContain('Output 1')
    expect(markup).toContain('Download')
    expect(markup).toContain('Pin version')
  })

  it('renders text artifact history, diagnostics, copy, retry and pinned selection controls', () => {
    const current = props()
    const node = {
      id: 'text-1',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: { label: 'Text', prompt: 'Prompt', providerId: 'provider-1', model: 'model-1', maxTokens: 100 },
    } as const
    const view = {
      runtimeV2Enabled: true,
      activeText: 'Selected text artifact',
      stale: true,
      selection: { policy: 'pinned', runId: 'run-text-1', artifactId: 'artifact-text-1', hasNewerVersion: true },
      runs: [
        {
          id: 'run-text-1',
          status: 'succeeded',
          acceptedAt: '2026-07-28T00:00:00.000Z',
          completedAt: '2026-07-28T00:00:01.000Z',
          configurationSnapshot: { model: 'model-1', temperature: 0.4, maxTokens: 100 },
        },
        {
          id: 'run-text-2',
          status: 'failed',
          acceptedAt: '2026-07-28T00:00:02.000Z',
          configurationSnapshot: { model: 'model-1', maxTokens: 100 },
          error: { code: 'provider_http_500', message: 'Provider failed.' },
        },
      ],
      artifacts: [
        {
          id: 'artifact-text-1',
          runId: 'run-text-1',
          isPrimary: true,
          metadata: { requestId: 'request-safe-1', usage: { totalTokens: 12 } },
        },
      ],
    } as unknown as TextGenerationNodeViewDto
    const markup = renderToStaticMarkup(
      createElement(CanvasInspector, {
        ...current,
        node: node as CanvasInspectorProps['node'],
        workflow: { ...current.workflow, nodes: [...current.workflow.nodes, node] } as CanvasInspectorProps['workflow'],
        textGeneration: {
          view,
          onCancel: vi.fn(),
          onRetry: vi.fn(),
          onCopy: vi.fn(),
          onPin: vi.fn(),
          onResumeAuto: vi.fn(),
        },
      }),
    )
    expect(markup).toContain('Selected text artifact')
    expect(markup).toContain('request-safe-1')
    expect(markup).toContain('totalTokens')
    expect(markup).toContain('Pinned to a manually selected version')
    expect(markup).toContain('A newer successful version is available')
    expect(markup).toContain('Retry this version')
    expect(markup).toContain('Copy')
    expect(markup).toContain('Modified since last run')
  })
})
