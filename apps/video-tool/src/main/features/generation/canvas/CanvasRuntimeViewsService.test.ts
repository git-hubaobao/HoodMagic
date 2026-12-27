import { describe, expect, it, vi } from 'vitest'

import type { ImageGenerationNodeViewDto } from '../../../../shared/ipc/imageGeneration'
import type { TextGenerationNodeViewDto } from '../../../../shared/ipc/textGeneration'
import type { VideoGenerationNodeViewDto } from '../../../../shared/ipc/videoGeneration'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { TextGenerationRuntime } from '../text/TextGenerationRuntime'
import { VideoGenerationRuntime } from '../video/VideoGenerationRuntime'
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

  it('bounds concurrent reads across media and boards while retaining order and identity', async () => {
    let active = 0, peak = 0
    const visit = async <T>(view: T) => {
      peak = Math.max(peak, ++active)
      await new Promise<void>(resolve => setImmediate(resolve))
      active--
      return view
    }
    const service = new CanvasRuntimeViewsService({
      textRuntime: { getNodeView: () => visit(emptyTextView) },
      imageRuntime: { getNodeView: () => visit(populatedImageView) },
      videoRuntime: { getNodeView: () => visit(emptyVideoView) },
    })
    const ids = Array.from({ length: 500 }, (_, i) => String(i))
    const boards = await Promise.all(['a', 'b'].map(workflowId => service.getViews({
      workflowId, textNodeIds: ids.slice(0, 200), imageNodeIds: ids.slice(200, 400), videoNodeIds: ids.slice(400),
    })))
    expect(peak).toBe(8)
    expect(active).toBe(0)
    for (const board of boards) {
      const entries = [...board.textViews, ...board.imageViews, ...board.videoViews]
      expect(entries.map(([id]) => id)).toEqual(ids)
      expect(entries.every(Object.isFrozen)).toBe(true)
      expect(Object.isFrozen(board.imageViews)).toBe(true)
      expect(board.imageViews.every(([, view]) => view === populatedImageView)).toBe(true)
    }
  })

  it('propagates a failed read and releases the slots for later projections', async () => {
    const service = new CanvasRuntimeViewsService({
      textRuntime: { getNodeView: async workflow => {
        if (workflow === 'bad') throw new Error('read_failed')
        return emptyTextView
      } },
      imageRuntime: { getNodeView: async () => populatedImageView },
      videoRuntime: { getNodeView: async () => emptyVideoView },
    })
    const request = { textNodeIds: Array.from({ length: 500 }, (_, i) => String(i)), imageNodeIds: [], videoNodeIds: [] }
    await expect(service.getViews({ ...request, workflowId: 'bad' })).rejects.toThrow('read_failed')
    expect((await service.getViews({ ...request, workflowId: 'good' })).textViews).toHaveLength(500)
  })

  it('reads one lazy workflow per media projection and never reuses it across requests or boards', async () => {
    const host = {
      registerRunUpdatedListener: () => () => {},
      queries: { listNodeRuns: async () => ({ items: [] }), getSelection: async () => undefined },
    } as unknown as GenerationRuntimeHost
    let revision = 1
    const getWorkflow = vi.fn(async (id: string) => ({
      id, edges: [], nodes: Array.from({ length: 100 }, (_, i) => ({
        type: 'text_generation', id: String(i), data: { documentText: `${id}/${revision}/${i}` },
      })),
    }) as unknown as WorkflowDocument)
    const service = new CanvasRuntimeViewsService({
      textRuntime: new TextGenerationRuntime({ host, getWorkflow }),
      imageRuntime: { getNodeView: async () => populatedImageView },
      videoRuntime: new VideoGenerationRuntime({ host, getWorkflow, resolveAssetMediaFacts: async () => undefined }),
    })
    const ids = Array.from({ length: 100 }, (_, i) => String(i))
    const request = (workflowId: string) => service.getViews({ workflowId, textNodeIds: ids, imageNodeIds: [], videoNodeIds: ids.map(id => 'v' + id) })
    const [a, b] = await Promise.all([request('a'), request('b')])
    expect(getWorkflow).toHaveBeenCalledTimes(4)
    expect(a.textViews[99]?.[1].activeText).toBe('a/1/99')
    expect(b.textViews[0]?.[1].activeText).toBe('b/1/0')
    revision++
    expect((await request('a')).textViews[99]?.[1].activeText).toBe('a/2/99')
    expect(getWorkflow).toHaveBeenCalledTimes(6)
  })
})
