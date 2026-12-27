import { readFileSync } from 'node:fs'
import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasRuntimeViewsDto, CanvasRuntimeViewsRequest } from '../../../../../shared/ipc/canvasRuntimeViews'
import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../../shared/video'
import { type CanvasQueryApi, CanvasQueryClient } from './CanvasQueryClient'

const audioControllerSource = readFileSync(
  new URL('../../../components/workflow/audioGenerationController.ts', import.meta.url),
  'utf8',
)

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

const textView = (activeText: string): TextGenerationNodeViewDto => ({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
  activeText,
})

const imageView = (): ImageGenerationNodeViewDto => ({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
})

const audioView = (): AudioGenerationNodeViewDto => ({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
})

const videoView = (): VideoGenerationNodeViewDto => ({
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
})

const queryApi = (overrides: Partial<CanvasQueryApi> = {}): CanvasQueryApi => ({
  getAudioGenerationAvailability: vi.fn(async () => ({
    available: true,
    runtimeV2Enabled: true,
    reason: 'available' as const,
  })),
  getAudioGenerationNodeView: vi.fn(async () => audioView()),
  getCanvasRuntimeViews: vi.fn(
    async (request: CanvasRuntimeViewsRequest): Promise<CanvasRuntimeViewsDto> => ({
      workflowId: request.workflowId,
      textViews: request.textNodeIds.map((nodeId) => [nodeId, textView(nodeId)] as const),
      imageViews: request.imageNodeIds.map((nodeId) => [nodeId, imageView()] as const),
      videoViews: request.videoNodeIds.map((nodeId) => [nodeId, videoView()] as const),
    }),
  ),
  getWorkflowForCanvasItem: vi.fn(async (itemId) => createPrimaryWorkflow(itemId)),
  listWorkflowRuns: vi.fn(async () => []),
  getTextGenerationNodeView: vi.fn(async ({ nodeId }) => textView(nodeId)),
  getImageGenerationNodeView: vi.fn(async () => imageView()),
  readAudioGenerationEvents: vi.fn(async () => []),
  ...overrides,
})

describe('CanvasQueryClient', () => {
  it('loads a typed runtime snapshot through the Main-owned batch projection', async () => {
    const api = queryApi()
    const client = new CanvasQueryClient(api)

    const outcome = await client.loadRuntime({
      workflowId: 'workflow-runtime',
      textNodeIds: ['text-1', 'text-1', 'text-2'],
      imageNodeIds: ['image-1', 'image-1'],
      videoNodeIds: [],
    })

    expect(outcome).toEqual({
      status: 'ready',
      value: {
        workflowId: 'workflow-runtime',
        workflowRuns: [],
        textViews: [
          ['text-1', textView('text-1')],
          ['text-2', textView('text-2')],
        ],
        imageViews: [['image-1', imageView()]],
        videoViews: [],
      },
    })
    expect(api.listWorkflowRuns).toHaveBeenCalledWith('workflow-runtime')
    expect(api.getCanvasRuntimeViews).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-runtime',
      textNodeIds: ['text-1', 'text-2'],
      imageNodeIds: ['image-1'],
      videoNodeIds: [],
    })
    expect(api.getTextGenerationNodeView).not.toHaveBeenCalled()
    expect(api.getImageGenerationNodeView).not.toHaveBeenCalled()
  })

  it('passes each distinct video identity to the batch endpoint once', async () => {
    const getCanvasRuntimeViews = vi.fn(
      async (request: CanvasRuntimeViewsRequest): Promise<CanvasRuntimeViewsDto> => ({
        workflowId: request.workflowId,
        textViews: [],
        imageViews: [],
        videoViews: request.videoNodeIds.map((nodeId) => [nodeId, videoView()] as const),
      }),
    )
    const api = queryApi({ getCanvasRuntimeViews })
    const client = new CanvasQueryClient(api)

    const outcome = await client.loadRuntime({
      workflowId: 'workflow-video-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds: ['video-1', 'video-1', 'video-2'],
    })

    expect(outcome).toEqual({
      status: 'ready',
      value: {
        workflowId: 'workflow-video-runtime',
        workflowRuns: [],
        textViews: [],
        imageViews: [],
        videoViews: [
          ['video-1', videoView()],
          ['video-2', videoView()],
        ],
      },
    })
    expect(getCanvasRuntimeViews).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-video-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds: ['video-1', 'video-2'],
    })
  })

  it('loads 100 video runtime views through one Main-owned batch query', async () => {
    const videoNodeIds = Array.from({ length: 100 }, (_, index) => `video-${index + 1}`)
    const getCanvasRuntimeViews = vi.fn(
      async (request: CanvasRuntimeViewsRequest): Promise<CanvasRuntimeViewsDto> => ({
        workflowId: request.workflowId,
        textViews: request.textNodeIds.map((nodeId) => [nodeId, textView(nodeId)] as const),
        imageViews: request.imageNodeIds.map((nodeId) => [nodeId, imageView()] as const),
        videoViews: request.videoNodeIds.map((nodeId) => [nodeId, videoView()] as const),
      }),
    )
    const getVideoGenerationNodeView = vi.fn(async () => videoView())
    const api = queryApi({ getCanvasRuntimeViews, getVideoGenerationNodeView })
    const client = new CanvasQueryClient(api)

    const outcome = await client.loadRuntime({
      workflowId: 'workflow-batched-video-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds,
    })

    expect(outcome).toMatchObject({
      status: 'ready',
      value: {
        workflowId: 'workflow-batched-video-runtime',
        videoViews: expect.arrayContaining([[videoNodeIds[0], videoView()]]),
      },
    })
    expect(getCanvasRuntimeViews).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-batched-video-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds,
    })
    expect(api.getVideoGenerationNodeView).not.toHaveBeenCalled()
  })

  it('cancels an obsolete runtime batch response instead of applying stale node views', async () => {
    const firstBatch = deferred<CanvasRuntimeViewsDto>()
    const secondBatch = deferred<CanvasRuntimeViewsDto>()
    const getCanvasRuntimeViews = vi
      .fn()
      .mockImplementationOnce(() => firstBatch.promise)
      .mockImplementationOnce(() => secondBatch.promise)
    const client = new CanvasQueryClient(queryApi({ getCanvasRuntimeViews }))

    const obsolete = client.loadRuntime({
      workflowId: 'workflow-stale-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds: ['video-old'],
    })
    await Promise.resolve()
    const current = client.loadRuntime({
      workflowId: 'workflow-stale-runtime',
      textNodeIds: [],
      imageNodeIds: [],
      videoNodeIds: ['video-current'],
    })
    secondBatch.resolve({
      workflowId: 'workflow-stale-runtime',
      textViews: [],
      imageViews: [],
      videoViews: [['video-current', videoView()]],
    })

    await expect(obsolete).resolves.toEqual({ status: 'cancelled' })
    await expect(current).resolves.toMatchObject({
      status: 'ready',
      value: { videoViews: [['video-current', videoView()]] },
    })
    expect(getCanvasRuntimeViews).toHaveBeenCalledTimes(2)

    firstBatch.resolve({
      workflowId: 'workflow-stale-runtime',
      textViews: [],
      imageViews: [],
      videoViews: [['video-old', videoView()]],
    })
    await Promise.resolve()
  })

  it('cancels an older same-scope query before its IPC invocation settles', async () => {
    const first = deferred<WorkflowDocument>()
    const second = deferred<WorkflowDocument>()
    const getWorkflowForCanvasItem = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    const client = new CanvasQueryClient(queryApi({ getWorkflowForCanvasItem }))

    const obsolete = client.getWorkflow('canvas-1')
    const current = client.getWorkflow('canvas-1')
    second.resolve(createPrimaryWorkflow('canvas-1-current'))

    await expect(obsolete).resolves.toEqual({ status: 'cancelled' })
    await expect(current).resolves.toMatchObject({
      status: 'ready',
      value: { id: 'workflow-canvas-1-current-primary' },
    })

    first.resolve(createPrimaryWorkflow('canvas-1-obsolete'))
    await Promise.resolve()
  })

  it('loads one atomic audio runtime snapshot and queries each distinct node once', async () => {
    const api = queryApi()
    const client = new CanvasQueryClient(api)

    const outcome = await client.loadAudioRuntime({
      workflowId: 'workflow-audio',
      nodeIds: ['audio-1', 'audio-1', 'audio-2'],
      afterSequence: 7,
      limit: 200,
    })

    expect(outcome).toEqual({
      status: 'ready',
      value: {
        availability: { available: true, runtimeV2Enabled: true, reason: 'available' },
        views: [
          ['audio-1', audioView()],
          ['audio-2', audioView()],
        ],
        events: [],
      },
    })
    expect(api.getAudioGenerationAvailability).toHaveBeenCalledOnce()
    expect(api.getAudioGenerationNodeView).toHaveBeenCalledTimes(2)
    expect(api.getAudioGenerationNodeView).toHaveBeenNthCalledWith(1, {
      workflowId: 'workflow-audio',
      nodeId: 'audio-1',
    })
    expect(api.getAudioGenerationNodeView).toHaveBeenNthCalledWith(2, {
      workflowId: 'workflow-audio',
      nodeId: 'audio-2',
    })
    expect(api.readAudioGenerationEvents).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-audio',
      afterSequence: 7,
      limit: 200,
    })
  })

  it('bounds a large audio refresh while preserving all distinct views in request order', async () => {
    const ids = Array.from({ length: 500 }, (_, index) => `audio-${index}`)
    const first = deferred<void>()
    const views = new Map(ids.map((id) => [id, audioView()]))
    let active = 0
    let peak = 0
    const getAudioGenerationNodeView = vi.fn(async ({ nodeId }: { nodeId: string }) => {
      peak = Math.max(peak, ++active)
      try {
        if (nodeId === ids[0]) await first.promise
        await Promise.resolve()
        const view = views.get(nodeId)
        if (!view) throw new Error('Unexpected audio node')
        return view
      } finally {
        active--
      }
    })
    const client = new CanvasQueryClient(queryApi({ getAudioGenerationNodeView }))
    const pending = client.loadAudioRuntime({
      workflowId: 'large',
      nodeIds: [...ids, ...ids],
      afterSequence: 7,
      limit: 200,
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    first.resolve()
    const outcome = await pending
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(4)
    expect(getAudioGenerationNodeView).toHaveBeenCalledTimes(ids.length)
    if (outcome.status !== 'ready') throw new Error('Missing audio snapshot')
    expect(outcome.value.views.map(([id]) => id)).toEqual(ids)
    for (const [id, view] of outcome.value.views) expect(view).toBe(views.get(id))
  })

  it('retains occupied audio slots across replacements, caller cancellation and remounts', async () => {
    const held = deferred<AudioGenerationNodeViewDto>()
    const api = queryApi({ getAudioGenerationNodeView: vi.fn(async () => held.promise) })
    const first = new CanvasQueryClient(api)
    const second = new CanvasQueryClient(api)
    const request = {
      workflowId: 'first',
      nodeIds: Array.from({ length: 100 }, (_, i) => `old-${i}`),
      afterSequence: 0,
      limit: 200,
    }
    const original = first.loadAudioRuntime(request)
    await new Promise<void>((resolve) => setImmediate(resolve))
    const caller = new AbortController()
    const replacement = first.loadAudioRuntime(request, { signal: caller.signal })
    await expect(original).resolves.toEqual({ status: 'cancelled' })
    caller.abort()
    await expect(replacement).resolves.toEqual({ status: 'cancelled' })
    const unmounted = first.loadAudioRuntime(request)
    await new Promise<void>((resolve) => setImmediate(resolve))
    first.cancelAll()
    await expect(unmounted).resolves.toEqual({ status: 'cancelled' })
    const current = second.loadAudioRuntime({ ...request, workflowId: 'second', nodeIds: ['new'] })
    await new Promise<void>((resolve) => setImmediate(resolve))
    const issued = vi.mocked(api.getAudioGenerationNodeView).mock.calls.length
    const availabilityReads = vi.mocked(api.getAudioGenerationAvailability).mock.calls.length
    const eventReads = vi.mocked(api.readAudioGenerationEvents).mock.calls.length
    held.resolve(audioView())
    await expect(current).resolves.toMatchObject({ status: 'ready', value: { views: [['new', audioView()]] } })
    expect(issued).toBe(4)
    expect(availabilityReads).toBe(1)
    expect(eventReads).toBe(1)
    expect(api.getAudioGenerationNodeView).toHaveBeenCalledTimes(5)
    expect(api.getAudioGenerationNodeView).toHaveBeenLastCalledWith({ workflowId: 'second', nodeId: 'new' })
  })

  it('stops pending audio reads on failure and releases slots for the next snapshot', async () => {
    const failed = deferred<AudioGenerationNodeViewDto>()
    const held = deferred<AudioGenerationNodeViewDto>()
    const api = queryApi({
      getAudioGenerationNodeView: vi.fn(async () => held.promise).mockImplementationOnce(() => failed.promise),
    })
    const request = {
      workflowId: 'failed',
      nodeIds: Array.from({ length: 100 }, (_, i) => `audio-${i}`),
      afterSequence: 3,
      limit: 200,
    }
    const client = new CanvasQueryClient(api)
    const pending = client.loadAudioRuntime(request)
    await new Promise<void>((resolve) => setImmediate(resolve))
    failed.reject(new Error('Audio read failed'))
    await expect(pending).rejects.toThrow('Audio read failed')
    held.resolve(audioView())
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(api.getAudioGenerationNodeView).toHaveBeenCalledTimes(4)
    vi.mocked(api.getAudioGenerationNodeView).mockResolvedValue(audioView())
    await expect(client.loadAudioRuntime(request)).resolves.toMatchObject({ status: 'ready' })
    expect(api.getAudioGenerationNodeView).toHaveBeenCalledTimes(104)
  })

  it('still refreshes availability and the event cursor without audio nodes, but skips superseded reads', async () => {
    const api = queryApi()
    const client = new CanvasQueryClient(api)
    const request = { workflowId: 'empty', nodeIds: [], afterSequence: 11, limit: 200 }
    const stale = client.loadAudioRuntime({ ...request, nodeIds: ['stale'] })
    const current = client.loadAudioRuntime(request)
    await expect(stale).resolves.toEqual({ status: 'cancelled' })
    await expect(current).resolves.toMatchObject({ status: 'ready', value: { views: [], events: [] } })
    expect(api.getAudioGenerationNodeView).not.toHaveBeenCalled()
    expect(api.getAudioGenerationAvailability).toHaveBeenCalledOnce()
    expect(api.readAudioGenerationEvents).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'empty',
      afterSequence: 11,
      limit: 200,
    })
  })

  it('keeps audio reads behind the query client instead of calling the bridge from the React controller', () => {
    expect(audioControllerSource).toMatch(/queryClient\.loadAudioRuntime\(\s*\{/u)
    expect(audioControllerSource).not.toMatch(
      /api\.(?:getAudioGenerationAvailability|getAudioGenerationNodeView|readAudioGenerationEvents)\(/u,
    )
  })

  it('suppresses a stale failure but preserves a current query failure', async () => {
    const obsolete = deferred<readonly WorkflowNodeRun[]>()
    const current = deferred<readonly WorkflowNodeRun[]>()
    const listWorkflowRuns = vi
      .fn()
      .mockImplementationOnce(() => obsolete.promise)
      .mockImplementationOnce(() => current.promise)
      .mockRejectedValueOnce(new Error('current read failed'))
    const client = new CanvasQueryClient(queryApi({ listWorkflowRuns }))

    const staleQuery = client.listRuns('workflow-1')
    const liveQuery = client.listRuns('workflow-1')
    obsolete.reject(new Error('obsolete read failed'))
    current.resolve([])

    await expect(staleQuery).resolves.toEqual({ status: 'cancelled' })
    await expect(liveQuery).resolves.toEqual({ status: 'ready', value: [] })
    await expect(client.listRuns('workflow-1')).rejects.toThrow('current read failed')
  })

  it('supports caller cancellation and cancelling every active query', async () => {
    const workflowRead = deferred<WorkflowDocument>()
    const runsRead = deferred<WorkflowNodeRun[]>()
    const client = new CanvasQueryClient(
      queryApi({
        getWorkflowForCanvasItem: vi.fn(() => workflowRead.promise),
        listWorkflowRuns: vi.fn(() => runsRead.promise),
      }),
    )
    const caller = new AbortController()

    const workflowQuery = client.getWorkflow('canvas-abort', { signal: caller.signal })
    caller.abort()
    await expect(workflowQuery).resolves.toEqual({ status: 'cancelled' })

    const runsQuery = client.listRuns('workflow-abort')
    client.cancelAll()
    await expect(runsQuery).resolves.toEqual({ status: 'cancelled' })

    workflowRead.resolve(createPrimaryWorkflow('canvas-abort'))
    runsRead.resolve([])
    await Promise.resolve()
  })

  it('does not invoke the bridge for an already-aborted request', async () => {
    const api = queryApi()
    const client = new CanvasQueryClient(api)
    const caller = new AbortController()
    caller.abort()

    await expect(client.getTextNodeView('workflow-1', 'text-1', { signal: caller.signal })).resolves.toEqual({
      status: 'cancelled',
    })
    expect(api.getTextGenerationNodeView).not.toHaveBeenCalled()
  })
})
