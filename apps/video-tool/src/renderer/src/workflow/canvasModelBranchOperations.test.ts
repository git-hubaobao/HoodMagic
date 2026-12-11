import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { duplicateImageBranch, duplicateVideoBranch } from './canvasModelBranchOperations'
import { addImageGenerationNode } from './canvasModelFactories'

const imageDefaults = {
  providerProfileId: 'provider-image',
  modelConfigId: 'model-image',
  size: '1024x1024',
  quality: 'auto' as const,
  outputFormat: 'png' as const,
  count: 1,
}

describe('Canvas generation branch duplication', () => {
  it('uses draft-only node IDs while retaining existing edge identities', () => {
    const withImage = addImageGenerationNode(
      createPrimaryWorkflow('duplicate-draft-identities', '2026-09-03T00:00:00.000Z'),
      { x: 120, y: 80 },
      imageDefaults,
    )
    const image = withImage.nodes.at(-1)
    if (!image || image.type !== 'image_generation') throw new Error('Expected image generation node.')
    const permanentImageWorkflow = {
      ...withImage,
      nodes: withImage.nodes.map((node) => (node.id === image.id ? { ...node, id: 'image-1' } : node)),
    }

    const duplicatedImage = duplicateImageBranch(permanentImageWorkflow, 'image-1')
    expect(duplicatedImage.nodes.at(-1)?.id).toBe('draft-image-1')
    expect(duplicatedImage.nodes.at(-1)?.data).toMatchObject({ label: 'Image', labelMode: 'default' })
    expect(duplicatedImage.edges).toEqual(permanentImageWorkflow.edges)

    const customImageWorkflow = {
      ...permanentImageWorkflow,
      nodes: permanentImageWorkflow.nodes.map((node) =>
        node.id === 'image-1' && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, label: 'Poster exploration', labelMode: 'custom' as const } }
          : node,
      ),
    }
    const duplicatedCustomImage = duplicateImageBranch(customImageWorkflow, 'image-1')
    expect(duplicatedCustomImage.nodes.at(-1)?.data).toMatchObject({
      label: 'Poster exploration',
      labelMode: 'custom',
    })

    const duplicatedVideo = duplicateVideoBranch(permanentImageWorkflow, 'video-1')
    expect(duplicatedVideo.nodes.at(-1)?.id).toBe('draft-video-1')
    expect(duplicatedVideo.nodes.at(-1)?.data).toMatchObject({ label: 'Video', labelMode: 'default' })
    expect(duplicatedVideo.edges).toEqual(expect.arrayContaining(permanentImageWorkflow.edges))
    const originalVideoInput = permanentImageWorkflow.edges.find((edge) => edge.targetNodeId === 'video-1')
    const duplicatedVideoInput = duplicatedVideo.edges.find((edge) => edge.targetNodeId === 'draft-video-1')
    expect(duplicatedVideoInput).toMatchObject({
      sourceNodeId: originalVideoInput?.sourceNodeId,
      targetNodeId: 'draft-video-1',
    })
    expect(duplicatedVideoInput?.id).not.toBe(originalVideoInput?.id)
  })
})
