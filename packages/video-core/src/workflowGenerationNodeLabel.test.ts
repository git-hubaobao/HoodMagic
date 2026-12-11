import { describe, expect, it } from 'vitest'

import type { WorkflowDocument, WorkflowNode } from './shared/types/workflow'
import {
  canonicalWorkflowGenerationNodeLabel,
  normalizeWorkflowGenerationNodeLabel,
  normalizeWorkflowGenerationNodeLabels,
} from './workflowGenerationNodeLabel'
import { sanitizeWorkflowNodeValue } from './workflowNodeSanitizer'

const imageNode = (id: string, label: string, labelMode?: 'default' | 'custom'): WorkflowNode => ({
  id,
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label,
    ...(labelMode === undefined ? {} : { labelMode }),
    prompt: 'Create an image.',
    providerProfileId: 'provider-image',
    modelConfigId: 'model-image',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
})

const workflowWith = (nodes: WorkflowNode[]): WorkflowDocument => ({
  id: 'workflow-label-migration',
  projectId: 'project-label-migration',
  name: 'Label migration',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes,
  edges: [],
  createdAt: '2026-09-03T00:00:00.000Z',
  updatedAt: '2026-09-03T00:00:00.000Z',
})

describe('workflow generation node labels', () => {
  it.each([
    ['text_generation', 'Text'],
    ['image_generation', 'Image'],
    ['video_generation', 'Video'],
    ['audio_generation', 'Audio'],
  ] as const)('defines the canonical %s default as %s', (nodeType, label) => {
    expect(canonicalWorkflowGenerationNodeLabel(nodeType)).toBe(label)
  })

  it.each([
    ['text_generation', 'text-3', 'Text 3', 'Text'],
    ['image_generation', 'image-7', 'Image 7', 'Image'],
    ['video_generation', 'video-2', 'Video 2', 'Video'],
    ['audio_generation', 'audio-4', 'Audio 4', 'Audio'],
  ] as const)(
    'migrates the exact legacy %s family and ordinal label to default semantics',
    (nodeType, nodeId, label, canonical) => {
      expect(normalizeWorkflowGenerationNodeLabel({ nodeType, nodeId, label })).toEqual({
        label: canonical,
        labelMode: 'default',
      })
    },
  )

  it.each([
    ['wrong ordinal', 'image-7', 'Image 2'],
    ['leading zero', 'image-1', 'Image 01'],
    ['custom suffix', 'image-1', 'Poster exploration 1'],
    ['wrong ID family', 'video-7', 'Image 7'],
  ])('preserves %s as a custom label', (_caseName, nodeId, label) => {
    expect(
      normalizeWorkflowGenerationNodeLabel({
        nodeType: 'image_generation',
        nodeId,
        label,
      }),
    ).toEqual({ label, labelMode: 'custom' })
  })

  it('preserves explicit custom labels and canonicalizes explicit defaults', () => {
    expect(
      normalizeWorkflowGenerationNodeLabel({
        nodeType: 'image_generation',
        nodeId: 'image-7',
        label: 'Image 7.png',
        labelMode: 'custom',
      }),
    ).toEqual({ label: 'Image 7.png', labelMode: 'custom' })
    expect(
      normalizeWorkflowGenerationNodeLabel({
        nodeType: 'image_generation',
        nodeId: 'image-7',
        label: 'Image 7',
        labelMode: 'default',
      }),
    ).toEqual({ label: 'Image', labelMode: 'default' })
  })

  it('normalizes legacy document labels idempotently without changing Workflow V1', () => {
    const workflow = workflowWith([
      imageNode('image-7', 'Image 7'),
      imageNode('image-8', 'Materials Image 8'),
      imageNode('image-9', 'Image', undefined),
    ])

    const migrated = normalizeWorkflowGenerationNodeLabels(workflow)

    expect(migrated.version).toBe(1)
    expect(migrated.nodes.map((node) => (node.type === 'image_generation' ? node.data.label : undefined))).toEqual([
      'Image',
      'Materials Image 8',
      'Image',
    ])
    expect(migrated.nodes.map((node) => ('labelMode' in node.data ? node.data.labelMode : undefined))).toEqual([
      'default',
      'custom',
      'default',
    ])
    expect(normalizeWorkflowGenerationNodeLabels(migrated)).toEqual(migrated)
  })

  it('sanitizes an explicit legal label mode and rejects an unknown value', () => {
    const defaultNode = imageNode('image-1', 'Image 1', 'default')
    const invalidNode = imageNode('image-1', 'Image', 'custom')
    ;(invalidNode.data as { labelMode?: unknown }).labelMode = 'generated'

    expect(sanitizeWorkflowNodeValue(defaultNode)).toEqual({
      node: imageNode('image-1', 'Image', 'default'),
    })
    expect(sanitizeWorkflowNodeValue(invalidNode)).toEqual({ code: 'invalid_image_node' })
  })
})
