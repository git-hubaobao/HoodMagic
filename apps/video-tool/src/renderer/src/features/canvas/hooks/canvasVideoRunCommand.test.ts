import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, SetStateAction } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasNodeGenerationStartRequest } from '../../../../../shared/ipc/canvasNodeGeneration'
import type { VideoGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import { submitCanvasVideoRun } from './canvasVideoRunCommand'

const workflow = {
  id: 'workflow-video-command',
  revision: 9,
  nodes: [
    {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video',
        prompt: 'A snowy valley',
        provider: 'hoodmagic',
        model: 'video-model',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    },
  ],
  edges: [],
} as unknown as WorkflowDocument

const run: GenerationRun = {
  id: 'video-run-1',
  commandId: 'video-command-1',
  commandFingerprint: 'video-fingerprint-1',
  workflowId: workflow.id,
  nodeId: 'video-1',
  mediaKind: 'video',
  status: 'accepted',
  revision: 0,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: workflow.revision,
  artifactIds: [],
  acceptedAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:00:00.000Z',
}

const v2View: VideoGenerationNodeViewDto = {
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
}

describe('submitCanvasVideoRun', () => {
  it('submits only the unified Canvas identity and projects the accepted run', async () => {
    const startCanvasNodeGeneration = vi.fn<(request: CanvasNodeGenerationStartRequest) => Promise<GenerationRun>>(
      async () => run,
    )
    const api = { startCanvasNodeGeneration } as Pick<VideoToolApi, 'startCanvasNodeGeneration'>
    let current: ReadonlyMap<string, VideoGenerationNodeViewDto> = new Map([['video-1', v2View]])
    const setVideoGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, VideoGenerationNodeViewDto>>> = (
      update,
    ) => {
      current = typeof update === 'function' ? update(current) : update
    }

    await submitCanvasVideoRun({
      api,
      node: workflow.nodes[0] as Extract<WorkflowDocument['nodes'][number], { type: 'video_generation' }>,
      videoGenerationViews: current,
      setVideoGenerationViews,
      workflow,
    })

    expect(startCanvasNodeGeneration).toHaveBeenCalledOnce()
    const request = startCanvasNodeGeneration.mock.calls[0]?.[0]
    expect(request).toMatchObject({
      workflowId: workflow.id,
      nodeId: 'video-1',
      expectedWorkflowRevision: workflow.revision,
    })
    expect(Object.keys(request ?? {}).sort()).toEqual(['commandId', 'expectedWorkflowRevision', 'nodeId', 'workflowId'])
    expect(request).not.toHaveProperty('prompt')
    expect(request).not.toHaveProperty('provider')
    expect(request).not.toHaveProperty('transportLocator')
    expect(current.get('video-1')?.runs).toEqual([run])
  })

  it('fails closed when a video run is already in progress', async () => {
    const startCanvasNodeGeneration = vi.fn<(request: CanvasNodeGenerationStartRequest) => Promise<GenerationRun>>()
    const api = { startCanvasNodeGeneration } as Pick<VideoToolApi, 'startCanvasNodeGeneration'>
    await expect(
      submitCanvasVideoRun({
        api,
        node: workflow.nodes[0] as Extract<WorkflowDocument['nodes'][number], { type: 'video_generation' }>,
        videoGenerationViews: new Map([['video-1', { ...v2View, runs: [{ ...run, status: 'running' }] }]]),
        setVideoGenerationViews: () => undefined,
        workflow,
      }),
    ).rejects.toThrow('Video generation is already in progress.')
    expect(startCanvasNodeGeneration).not.toHaveBeenCalled()
  })
})
