import { describe, expect, it, vi } from 'vitest'

import type { ImageGenerationNodeViewDto } from '../../../../shared/ipc/imageGeneration'
import type { TextGenerationNodeViewDto } from '../../../../shared/ipc/textGeneration'
import type { VideoGenerationNodeViewDto } from '../../../../shared/ipc/videoGeneration'
import { CanvasRuntimeViewsService } from './CanvasRuntimeViewsService'

const emptyTextView: TextGenerationNodeViewDto = Object.freeze({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
})

const populatedImageView = Object.freeze({
  runtimeV2Enabled: true,
  runs: [{ id: 'image-run-1' }],
  artifacts: [{ id: 'image-artifact-1' }],
  activeArtifact: { id: 'image-artifact-1' },
}) as unknown as ImageGenerationNodeViewDto

const emptyVideoView: VideoGenerationNodeViewDto = Object.freeze({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
})

describe('CanvasRuntimeViewsService', () => {
  it('returns exact populated and empty node-view DTOs in one identity-only projection', async () => {
    const textRuntime = { getNodeView: vi.fn(async () => emptyTextView) }
    const imageRuntime = { getNodeView: vi.fn(async () => populatedImageView) }
    const videoRuntime = { getNodeView: vi.fn(async () => emptyVideoView) }
    const service = new CanvasRuntimeViewsService({ textRuntime, imageRuntime, videoRuntime })

    const result = await service.getViews({
      workflowId: 'workflow-runtime',
      textNodeIds: ['text-empty'],
      imageNodeIds: ['image-populated'],
      videoNodeIds: ['video-empty'],
    })

    expect(result).toEqual({
      workflowId: 'workflow-runtime',
      textViews: [['text-empty', emptyTextView]],
      imageViews: [['image-populated', populatedImageView]],
      videoViews: [['video-empty', emptyVideoView]],
    })
    expect(result.textViews[0]?.[1]).toBe(emptyTextView)
    expect(result.imageViews[0]?.[1]).toBe(populatedImageView)
    expect(result.videoViews[0]?.[1]).toBe(emptyVideoView)
    expect(textRuntime.getNodeView).toHaveBeenCalledExactlyOnceWith('workflow-runtime', 'text-empty')
    expect(imageRuntime.getNodeView).toHaveBeenCalledExactlyOnceWith('workflow-runtime', 'image-populated')
    expect(videoRuntime.getNodeView).toHaveBeenCalledExactlyOnceWith('workflow-runtime', 'video-empty')
  })
})
