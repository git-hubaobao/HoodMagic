import { createPrimaryWorkflow, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { validateCanvasImageEditorPreflight } from './CanvasImageEditorPreflight'
it('rejects unsupported auxiliary edges without dropping inputs and preserves mask and identity checks', () => {
  const node: WorkflowImageGenerationNode = {
    id: 'editor',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Editor',
      providerProfileId: 'p',
      modelConfigId: 'm',
      size: '1024x1024',
      quality: 'auto',
      outputFormat: 'png',
      count: 1,
      functionMode: 'image_editor',
      sourceAsset: {
        assetId: 'primary',
        assetUrl: 'asset://primary',
        name: 'Primary',
        status: 'Active',
        namespace: 'hoodmagic',
      },
      imageEditorSource: { sourceNodeId: 'editor', assetId: 'primary' },
      invocationInputs: [
        { kind: 'asset', assetId: 'primary', role: 'image', order: 0, contentIdentity: 'sha256:primary' },
        { kind: 'asset', assetId: 'mask', role: 'mask', order: 1, contentIdentity: 'sha256:mask' },
      ],
    },
  }
  const workflow = {
    ...createPrimaryWorkflow('preflight'),
    nodes: [node],
    edges: [
      {
        id: 'a',
        sourceNodeId: 'aux-a',
        sourceHandle: 'image' as const,
        targetNodeId: node.id,
        targetHandle: 'referenceImages' as const,
        order: 0,
      },
      {
        id: 'b',
        sourceNodeId: 'aux-b',
        sourceHandle: 'image' as const,
        targetNodeId: node.id,
        targetHandle: 'referenceImages' as const,
        order: 1,
      },
    ],
  }
  expect(validateCanvasImageEditorPreflight({ workflow, node })?.code).toBe('image_editor_source_ambiguous')
  expect(
    validateCanvasImageEditorPreflight({ workflow: { ...workflow, edges: workflow.edges.slice(0, 1) }, node })?.code,
  ).toBe('image_editor_source_ambiguous')
  expect(validateCanvasImageEditorPreflight({ workflow: { ...workflow, edges: [] }, node })).toBeUndefined()
  expect(
    validateCanvasImageEditorPreflight({
      workflow,
      node: { ...node, data: { ...node.data, invocationInputs: (node.data.invocationInputs ?? []).slice(0, 1) } },
    })?.code,
  ).toBe('image_editor_mask_missing')
  expect(
    validateCanvasImageEditorPreflight({
      workflow: { ...workflow, edges: [] },
      node: { ...node, data: { ...node.data, imageEditorSource: { sourceNodeId: node.id, assetId: 'other' } } },
    })?.code,
  ).toBe('image_editor_source_cross_node')
})
