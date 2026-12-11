import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { VideoToolApi } from '../../../../../shared/video'
import { submitCanvasAudioRun } from './canvasAudioRunCommand'
import { submitCanvasImageRun } from './canvasImageRunCommand'
import { submitCanvasTextRun } from './canvasTextRunCommand'

const workflow = { id: 'canvas-identity-workflow', revision: 4, nodes: [], edges: [] } as unknown as WorkflowDocument
const run = {
  id: 'canvas-run-1',
  workflowId: workflow.id,
  nodeId: 'node-1',
  mediaKind: 'text',
} as unknown as GenerationRun

const assertIdentityOnly = (start: ReturnType<typeof vi.fn>, mediaKind: string) => {
  expect(start).toHaveBeenCalledOnce()
  const request = start.mock.calls[0]?.[0]
  expect(Object.keys(request).sort()).toEqual(['commandId', 'expectedWorkflowRevision', 'nodeId', 'workflowId'])
  expect(request).toMatchObject({
    workflowId: workflow.id,
    nodeId: 'node-1',
    expectedWorkflowRevision: workflow.revision,
  })
  expect(request).not.toHaveProperty('prompt')
  expect(request).not.toHaveProperty('model')
  expect(request).not.toHaveProperty('provider')
  expect(request).not.toHaveProperty('contentIdentity')
  expect(mediaKind).toBeDefined()
}

describe('Canvas node run commands', () => {
  it('uses the identity-only Canvas start for text nodes', async () => {
    const start = vi.fn(async () => run)
    await submitCanvasTextRun({
      api: { startCanvasNodeGeneration: start } as Pick<VideoToolApi, 'startCanvasNodeGeneration'>,
      node: { id: 'node-1', type: 'text_generation', data: {} } as never,
      setTextGenerationViews: vi.fn(),
      workflow,
    })
    assertIdentityOnly(start, 'text')
  })

  it('does not project a late text reply into a different task', async () => {
    let current = true
    const setViews = vi.fn()
    await submitCanvasTextRun({
      api: { startCanvasNodeGeneration: async () => { current = false; return run } },
      node: { id: 'node-1', type: 'text_generation', data: {} } as never,
      setTextGenerationViews: setViews,
      workflow,
      isCurrent: () => current,
    })
    expect(setViews).not.toHaveBeenCalled()
  })

  it('preserves a newer event projection when its accepted reply arrives late', async () => {
    const completed = { ...run, status: 'succeeded', revision: 5 }
    const views = new Map([['node-1', { runtimeV2Enabled: true, runs: [completed], artifacts: [], activeText: 'Done' }]])
    const setViews = vi.fn((update: (current: typeof views) => typeof views) => {
      expect(update(views)).toBe(views)
    })
    await submitCanvasTextRun({
      api: { startCanvasNodeGeneration: async () => run },
      node: { id: 'node-1', type: 'text_generation', data: {} } as never,
      setTextGenerationViews: setViews as never,
      workflow,
    })
    expect(setViews).toHaveBeenCalledOnce()
  })

  it('rejects a mismatched reply instead of projecting another node run', async () => {
    const setViews = vi.fn()
    await expect(submitCanvasTextRun({
      api: { startCanvasNodeGeneration: async () => ({ ...run, nodeId: 'other-node' }) },
      node: { id: 'node-1', type: 'text_generation', data: {} } as never,
      setTextGenerationViews: setViews,
      workflow,
    })).rejects.toThrow('does not belong')
    expect(setViews).not.toHaveBeenCalled()
  })

  it('uses the identity-only Canvas start for image nodes', async () => {
    const start = vi.fn(async () => run)
    await submitCanvasImageRun({
      api: { startCanvasNodeGeneration: start } as Pick<VideoToolApi, 'startCanvasNodeGeneration'>,
      node: { id: 'node-1', type: 'image_generation', data: {} } as never,
      setImageGenerationViews: vi.fn(),
      workflow,
    })
    assertIdentityOnly(start, 'image')
  })

  it('uses the identity-only Canvas start for audio nodes', async () => {
    const start = vi.fn(async () => run)
    await submitCanvasAudioRun({
      api: { startCanvasNodeGeneration: start } as Pick<VideoToolApi, 'startCanvasNodeGeneration'>,
      node: { id: 'node-1', type: 'audio_generation', data: {} } as never,
      workflow,
    })
    assertIdentityOnly(start, 'audio')
  })
})
