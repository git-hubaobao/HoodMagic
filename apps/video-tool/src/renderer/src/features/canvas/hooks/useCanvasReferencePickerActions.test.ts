import type { WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { REFERENCE_ASSET_OFFSET_X } from '../../../workflow/canvasWorkflowLoader'
import { referencePickerIntentForNode } from './canvasReferencePickerIntent'

const targetNode = (type: WorkflowNode['type']): WorkflowNode =>
  ({
    id: `${type}-1`,
    type,
    position: { x: 640, y: 220 },
  }) as WorkflowNode

const openerBounds = { left: 10, top: 20, width: 30, height: 40 }

describe('referencePickerIntentForNode', () => {
  it('builds a centered picker intent and reference insertion point for video nodes', () => {
    expect(
      referencePickerIntentForNode({
        mediaType: 'Image',
        openerBounds,
        source: 'inspector',
        targetHandle: 'referenceImages',
        targetNode: targetNode('video_generation'),
        token: 7,
      }),
    ).toEqual({
      token: 7,
      targetNodeId: 'video_generation-1',
      targetHandle: 'referenceImages',
      mediaType: 'Image',
      clientPoint: { x: 25, y: 40 },
      flowPosition: { x: 640 - REFERENCE_ASSET_OFFSET_X, y: 220 },
    })
  })

  it('allows image-generation context pickers but keeps the inspector video-only', () => {
    const imageNode = targetNode('image_generation')
    expect(
      referencePickerIntentForNode({
        mediaType: 'Image',
        openerBounds,
        source: 'context',
        targetHandle: 'referenceImages',
        targetNode: imageNode,
        token: 1,
      }),
    ).toBeDefined()
    expect(
      referencePickerIntentForNode({
        mediaType: 'Image',
        openerBounds,
        source: 'inspector',
        targetHandle: 'referenceImages',
        targetNode: imageNode,
        token: 1,
      }),
    ).toBeUndefined()
  })

  it('rejects handle media mismatches and unsupported target nodes', () => {
    expect(
      referencePickerIntentForNode({
        mediaType: 'Video',
        openerBounds,
        source: 'context',
        targetHandle: 'referenceImages',
        targetNode: targetNode('video_generation'),
        token: 1,
      }),
    ).toBeUndefined()
    expect(
      referencePickerIntentForNode({
        mediaType: 'Image',
        openerBounds,
        source: 'context',
        targetHandle: 'referenceImages',
        targetNode: targetNode('prompt'),
        token: 1,
      }),
    ).toBeUndefined()
  })
})
