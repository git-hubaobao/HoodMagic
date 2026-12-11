import { readFileSync } from 'node:fs'

import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@xyflow/react', async () => {
  const { createElement: createMockElement } = await import('react')
  return {
    Handle: ({ position, type, ...props }: Record<string, unknown>) =>
      createMockElement('span', { ...props, 'data-position': position, 'data-type': type }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => undefined,
  }
})

import { WorkflowNodeActionsProvider, type WorkflowNodeActions } from './workflowNodeActions'
import {
  NodeUploadControl,
  WorkflowNodePortLegend,
  WorkflowNodePromptControl,
  WorkflowNodeReferenceControls,
} from './WorkflowNodeMediaControls'

const promptControlSource = readFileSync(new URL('./GenerationNodePromptControl.tsx', import.meta.url), 'utf8')
const referenceControlsSource = readFileSync(new URL('./WorkflowNodeReferenceControls.tsx', import.meta.url), 'utf8')
const mediaControlsSource = readFileSync(new URL('./WorkflowNodeMediaControls.tsx', import.meta.url), 'utf8')
const canvasStyles = readFileSync(new URL('../../canvas.css', import.meta.url), 'utf8')

const actionsFor = (workflow: ReturnType<typeof createPrimaryWorkflow>): WorkflowNodeActions => ({
  language: 'en',
  workflow,
  mutationsDisabled: false,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  getMentionCandidates: () => [],
  hasMentionConsumers: () => false,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onOpenContextPicker: () => undefined,
  onRunNode: () => undefined,
  getRunDisabledReason: () => undefined,
})

describe('generation node prompt and reference controls', () => {
  it('keeps the local prompt inactive when an upstream Prompt node wins compilation', () => {
    const base = createPrimaryWorkflow('generation-node-prompt-control', '2026-08-03T00:00:00.000Z')
    const workflow = {
      ...base,
      nodes: base.nodes.map((node) => {
        if (node.type === 'prompt') return { ...node, data: { ...node.data, text: 'Upstream scene direction' } }
        if (node.type === 'video_generation') return { ...node, data: { ...node.data, prompt: 'Ignored local prompt' } }
        return node
      }),
    }
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actionsFor(workflow)}>
        <WorkflowNodePromptControl nodeId="video-1" onChange={() => undefined} prompt="Ignored local prompt" />
      </WorkflowNodeActionsProvider>,
    )

    expect(markup).toContain('data-prompt-source="prompt"')
    expect(markup).toContain('data-local-prompt-inactive="true"')
    expect(markup).toMatch(/<textarea[^>]*disabled[^>]*>Ignored local prompt<\/textarea>/u)
    expect(markup).toContain('Source: Prompt')
    expect(markup).toContain('Upstream scene direction')
    expect(markup).toContain('aria-label="Edit Source"')
  })

  it('shows semantic media reference entry points with the current graph counts', () => {
    const base = createPrimaryWorkflow('generation-node-reference-control', '2026-08-03T00:00:00.000Z')
    const workflow = {
      ...base,
      edges: [
        ...base.edges,
        {
          id: 'reference-image-1',
          sourceNodeId: 'prompt-1',
          sourceHandle: 'text' as const,
          targetNodeId: 'video-1',
          targetHandle: 'referenceImages' as const,
          order: 0,
        },
        {
          id: 'reference-video-1',
          sourceNodeId: 'prompt-1',
          sourceHandle: 'text' as const,
          targetNodeId: 'video-1',
          targetHandle: 'referenceVideos' as const,
          order: 0,
        },
      ],
    }
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={actionsFor(workflow)}>
        <WorkflowNodeReferenceControls mediaTypes={['Image', 'Video', 'Audio']} nodeId="video-1" />
      </WorkflowNodeActionsProvider>,
    )

    expect(markup).toContain('aria-label="Add Image reference"')
    expect(markup).toContain('aria-label="Add Video reference"')
    expect(markup).toContain('aria-label="Add Audio reference"')
    expect(markup).toMatch(/Add Image reference<\/span><small>1<\/small>/u)
    expect(markup).toMatch(/Add Video reference<\/span><small>1<\/small>/u)
    expect(markup).toMatch(/Add Audio reference<\/span><small>0<\/small>/u)
  })

  it('routes Prompt-source editing through the existing shared prompt callbacks', () => {
    expect(promptControlSource).toContain('actions.onPromptChange(promptSource.id, serializedText)')
    expect(promptControlSource).toContain(
      'actions.onPromptMentionSelect(promptSource.id, candidate, nextSerializedText)',
    )
    expect(referenceControlsSource).toContain(
      'actions.onOpenContextPicker?.(nodeId, targetHandle, mediaType, event.currentTarget)',
    )
  })

  it('keeps upload actions reusable from the shared screen-space top-tools host', () => {
    const workflow = createPrimaryWorkflow('generation-node-inline-upload', '2026-08-03T00:00:00.000Z')
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={{ ...actionsFor(workflow), onOpenAssetPicker: () => undefined }}>
        <section className="canvas-node-top-tools">
          <NodeUploadControl mediaType="Image" nodeId="video-1" />
        </section>
      </WorkflowNodeActionsProvider>,
    )

    expect(markup).toContain('canvas-node-top-tools')
    expect(markup).toContain('workflow-node-inline-upload')
    expect(markup).toContain('data-node-control="asset-upload"')
    expect(markup).not.toContain('class="nodrag workflow-node-upload"')
  })

  it('keeps top-tools upload menus reusable from the shared host', () => {
    const workflow = createPrimaryWorkflow('generation-node-inline-upload-menu', '2026-08-03T00:00:00.000Z')
    const markup = renderToStaticMarkup(
      <WorkflowNodeActionsProvider value={{ ...actionsFor(workflow), onOpenAssetPicker: () => undefined }}>
        <section className="canvas-node-top-tools">
          <NodeUploadControl mediaType="Image" menuPlacement="inline" nodeId="video-1" open={true} />
        </section>
      </WorkflowNodeActionsProvider>,
    )

    expect(markup).toContain('popover-surface workflow-node-upload-menu')
    expect(markup).toContain('data-canvas-composer-portal="true"')
    expect(markup).not.toContain('workflow-node-upload-menu--portal')
    expect(mediaControlsSource).toMatch(/<PopoverSurface\s+anchor=\{triggerRef\}/u)
  })

  it('gives the viewport Portal an opaque theme-independent surface above Canvas controls', () => {
    const sharedStyles = readFileSync(new URL('../popover-controls.css', import.meta.url), 'utf8')
    expect(sharedStyles).toMatch(
      /\.popover-surface\s*\{[^}]*z-index:[^;]+;[^}]*background:\s*var\(--surface-raised\);/su,
    )
    expect(sharedStyles).toContain('var(--shadow-popover)')
  })

  it('separates multi-input port labels even before their layout rail is styled', () => {
    const markup = renderToStaticMarkup(
      <WorkflowNodePortLegend inputs={['Prompt', 'Image', 'Video', 'Audio']} output="Video" />,
    )

    expect(markup).toContain('data-input-port-count="4"')
    expect(markup).toContain('workflow-node-port-legend__separator')
    expect(markup).toContain('Prompt</span></span><span class="workflow-node-port-legend__separator"> / </span>')
  })
})
