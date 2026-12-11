import type { WorkflowDocument, WorkflowImageGenerationNode, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasWorkflowNodeActionsProvider } from '../../../components/workflow/AudioWorkflowNodes'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActionTypes'
import { CanvasNodeTopToolsLayer } from './CanvasNodeTopToolsLayer'

const baseWorkflow = createPrimaryWorkflow('node-top-tools-layer', '2026-08-27T00:00:00.000Z')
const baseVideoNode = baseWorkflow.nodes.find(
  (node): node is WorkflowVideoGenerationNode => node.type === 'video_generation',
)
if (!baseVideoNode) throw new Error('Video top-tools fixture is required.')
const imageNode: WorkflowImageGenerationNode = {
  id: 'image-1',
  type: 'image_generation',
  position: { x: 120, y: 160 },
  data: {
    label: 'Image',
    providerProfileId: 'image-provider',
    modelConfigId: 'image-model',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
}
const videoNode: WorkflowVideoGenerationNode = {
  ...baseVideoNode,
  id: 'video-top-tools-1',
  position: { x: 480, y: 160 },
  data: {
    ...baseVideoNode.data,
    label: 'Video',
  },
}
const imageEditorNode: WorkflowImageGenerationNode = {
  ...imageNode,
  id: 'image-editor-1',
  position: { x: 840, y: 160 },
  data: { ...imageNode.data, functionMode: 'image_editor', label: 'Image editor' },
}
const imageNodeWithSourceAsset: WorkflowImageGenerationNode = {
  ...imageNode,
  id: 'image-with-source-asset-1',
  data: {
    ...imageNode.data,
    sourceAsset: {
      assetId: 'asset-image-1',
    },
  } as unknown as WorkflowImageGenerationNode['data'],
}
const workflow: WorkflowDocument = {
  ...baseWorkflow,
  nodes: [...baseWorkflow.nodes, imageNode, videoNode, imageEditorNode, imageNodeWithSourceAsset,
    { id: 'audio-guard', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Audio', prompt: '', providerId: 'audio', model: 'audio' } }],
}

const workflowActions: WorkflowNodeActions = {
  language: 'en',
  workflow,
  mutationsDisabled: false,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  getMentionCandidates: () => [],
  getRunDisabledReason: () => undefined,
  hasMentionConsumers: () => false,
  onOpenAssetPicker: () => undefined,
  onOpenContextPicker: () => undefined,
  onUploadContextFiles: () => undefined,
  onDetachAsset: () => undefined,
  onPromptChange: () => undefined,
  onPromptMentionSelect: () => false,
  onRunNode: () => undefined,
}

const renderTopTools = (
  selectedNodeId: string | undefined,
  options: Readonly<{
    actionOverrides?: Partial<WorkflowNodeActions>
    audioViews?: import('../../../components/workflow/AudioWorkflowNodes').AudioWorkflowNodeActions['views']
    editingImageNodeId?: string
    selectedNodeCount?: number
    selectionGestureActive?: boolean
  }> = {},
): string =>
  renderToStaticMarkup(
    createElement(
      CanvasWorkflowNodeActionsProvider,
      {
        value: {
          workflow: { ...workflowActions, ...options.actionOverrides },
          audio: {
            views: options.audioViews ?? new Map(),
            enabled: true,
            modelOptions: [],
            onUpdate: () => undefined,
            onCancel: () => undefined,
            onRetry: () => undefined,
          },
        },
      },
      createElement(
        ReactFlowProvider,
        null,
        createElement(CanvasNodeTopToolsLayer, {
          activeComposerNodeId: imageNode.id,
          editingImageNodeId: options.editingImageNodeId,
          selectedNodeCount: options.selectedNodeCount ?? 1,
          selectedNodeId,
          selectionGestureActive: options.selectionGestureActive ?? false,
          stageRef: { current: null },
          topToolsRef: { current: null },
          workflow,
        }),
      ),
    ),
  )

describe('CanvasNodeTopToolsLayer', () => {
  it('hides upload for retained V2 image/video/audio results even without graph selection fields', () => {
    const view = { runtimeV2Enabled: true, runs: [{ status: 'succeeded', purpose: 'generation', artifactIds: ['saved'] }], artifacts: [] }
    expect(renderTopTools(imageNode.id, { actionOverrides: { imageGenerationViews: new Map([[imageNode.id, view]]) as never } })).toBe('')
    expect(renderTopTools(videoNode.id, { actionOverrides: { videoGenerationViews: new Map([[videoNode.id, view]]) as never } })).toBe('')
    expect(renderTopTools('audio-guard', { audioViews: new Map([['audio-guard', view]]) as never })).toBe('')
  })
  it('preserves missing-result and V1 history while retaining material replacement for adoption-only baselines', () => {
    expect(renderTopTools(imageNode.id, { actionOverrides: { imageGenerationViews: new Map([[imageNode.id,
      { runs: [], artifacts: [{ origin: 'provider_generation', availability: 'missing' }] },
    ]]) as never } })).toBe('')
    expect(renderTopTools(videoNode.id, { actionOverrides: { runsByNodeId: new Map([[videoNode.id, [{ status: 'succeeded', output: {} }]]]) as never } })).toBe('')
    expect(renderTopTools(imageNode.id, { actionOverrides: { imageGenerationViews: new Map([[imageNode.id,
      { runs: [{ status: 'succeeded', purpose: 'asset_adoption' }], artifacts: [{ origin: 'uploaded_asset' }] },
    ]]) as never } })).toContain('workflow-node-upload-trigger')
  })
  it('renders one screen-space upload host for ordinary image and video nodes', () => {
    for (const node of [imageNode, videoNode]) {
      const markup = renderTopTools(node.id)

      expect(markup).toContain('class="canvas-node-top-tools nodrag nopan nowheel"')
      expect(markup).toContain(`data-node-id="${node.id}"`)
      expect(markup).toContain('data-node-control="asset-upload"')
      expect(markup).toContain('workflow-node-upload-trigger')
    }
  })

  it('omits conversion controls for derived image editing nodes', () => {
    expect(renderTopTools(imageEditorNode.id)).toBe('')
  })

  it('removes tools for multi-selection, selection gestures, fullscreen editing, and missing nodes', () => {
    expect(renderTopTools(imageNode.id, { selectedNodeCount: 2 })).toBe('')
    expect(renderTopTools(imageNode.id, { selectionGestureActive: true })).toBe('')
    expect(renderTopTools(imageNode.id, { editingImageNodeId: imageEditorNode.id })).toBe('')
    expect(renderTopTools('deleted-node')).toBe('')
  })

  it('only shows an accessible compact detach control for image or video nodes with a bound source asset', () => {
    expect(renderTopTools(imageNode.id)).not.toContain('Remove current asset')
    expect(renderTopTools(imageNodeWithSourceAsset.id)).toContain('aria-label="Remove current asset"')
    expect(renderTopTools(imageNodeWithSourceAsset.id)).toContain('canvas-node-top-tools__detach')
  })

  it('disables the detach control during workflow mutations, node runs, and detach activity', () => {
    for (const actionOverrides of [
      { mutationsDisabled: true },
      { runningNodeIds: new Set([imageNodeWithSourceAsset.id]) },
      { detachingAssetNodeIds: new Set([imageNodeWithSourceAsset.id]) },
    ]) {
      const markup = renderTopTools(imageNodeWithSourceAsset.id, { actionOverrides })
      expect(markup).toMatch(/<button[^>]*canvas-node-top-tools__detach[^>]*disabled=""/u)
    }
    const busyMarkup = renderTopTools(imageNodeWithSourceAsset.id, {
      actionOverrides: { detachingAssetNodeIds: new Set([imageNodeWithSourceAsset.id]) },
    })
    expect(busyMarkup).toContain('aria-busy="true"')
    expect(busyMarkup).toContain('aria-label="Removing current asset"')
  })
})
