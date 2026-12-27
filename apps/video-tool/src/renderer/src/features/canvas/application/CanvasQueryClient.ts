import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
  VideoToolApi,
} from '../../../../../shared/video'
import { getVideoGenerationV2ReadApi, type VideoGenerationV2Api } from '../../../workflow/videoGenerationState'

type VideoGenerationNodeViewQueryApi = Pick<VideoGenerationV2Api, 'getVideoGenerationNodeView'>

export type CanvasQueryApi = Pick<
  VideoToolApi,
  | 'getAudioGenerationAvailability'
  | 'getCanvasRuntimeViews'
  | 'getAudioGenerationNodeView'
  | 'getImageGenerationNodeView'
  | 'getTextGenerationNodeView'
  | 'getWorkflowForCanvasItem'
  | 'listWorkflowRuns'
  | 'readAudioGenerationEvents'
> &
  Partial<VideoGenerationNodeViewQueryApi>

export type CanvasQueryOptions = Readonly<{
  signal?: AbortSignal
}>

export type CanvasQueryOutcome<T> =
  | Readonly<{
      status: 'ready'
      value: T
    }>
  | Readonly<{
      status: 'cancelled'
    }>

export type CanvasRuntimeQuery = Readonly<{
  workflowId: string
  textNodeIds: readonly string[]
  imageNodeIds: readonly string[]
  videoNodeIds: readonly string[]
}>

export type CanvasRuntimeQuerySnapshot = Readonly<{
  workflowId: string
  workflowRuns: readonly WorkflowNodeRun[]
  textViews: readonly (readonly [nodeId: string, view: TextGenerationNodeViewDto])[]
  imageViews: readonly (readonly [nodeId: string, view: ImageGenerationNodeViewDto])[]
  videoViews: readonly (readonly [nodeId: string, view: VideoGenerationNodeViewDto])[]
}>

export type CanvasAudioRuntimeQuery = Readonly<{
  workflowId: string
  nodeIds: readonly string[]
  afterSequence: number
  limit: number
}>

export type CanvasAudioRuntimeQuerySnapshot = Readonly<{
  availability: Awaited<ReturnType<CanvasQueryApi['getAudioGenerationAvailability']>>
  views: readonly (readonly [nodeId: string, view: AudioGenerationNodeViewDto])[]
  events: Awaited<ReturnType<CanvasQueryApi['readAudioGenerationEvents']>>
}>

const cancelledOutcome = Object.freeze({ status: 'cancelled' as const })

const readyOutcome = <T>(value: T): CanvasQueryOutcome<T> => Object.freeze({ status: 'ready' as const, value })

const distinctIds = (ids: readonly string[]): readonly string[] => [...new Set(ids)]

// A remount can replace the client while Main is still processing earlier IPCs.
// Share slots across canvas audio snapshots, including their event and availability reads.
const audioReadLimit = 4
let freeAudioSlots = audioReadLimit
const waitingAudioReads = new Set<() => void>()

const acquireAudioSlot = async (signal: AbortSignal): Promise<void> => {
  signal.throwIfAborted()
  if (freeAudioSlots > 0) {
    freeAudioSlots--
    return
  }
  await new Promise<void>((resolve, reject) => {
    const admit = () => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }
    const cancel = () => {
      waitingAudioReads.delete(admit)
      reject(signal.reason)
    }
    waitingAudioReads.add(admit)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

const releaseAudioSlot = (): void => {
  const next = waitingAudioReads.values().next().value
  if (!next) {
    freeAudioSlots++
    return
  }
  waitingAudioReads.delete(next)
  next()
}

const readAudioSnapshot = async (
  api: CanvasQueryApi,
  { workflowId, nodeIds, afterSequence, limit }: CanvasAudioRuntimeQuery,
  cancellation: AbortSignal,
): Promise<CanvasAudioRuntimeQuerySnapshot> => {
  const failure = new AbortController()
  const signal = AbortSignal.any([cancellation, failure.signal])
  const read = async <T>(invoke: () => Promise<T>): Promise<T> => {
    await acquireAudioSlot(signal)
    try {
      signal.throwIfAborted()
      return await invoke()
    } catch (error) {
      failure.abort(error)
      throw error
    } finally {
      // An issued IPC keeps its slot until it actually settles, even after cancellation.
      releaseAudioSlot()
    }
  }

  const ids = distinctIds(nodeIds)
  const views: Array<CanvasAudioRuntimeQuerySnapshot['views'][number]> = []
  // Workers pull from one iterator, so a large board doesn't queue one promise per node.
  const pending = ids.entries()
  const loadViews = async () => {
    for (const [index, nodeId] of pending) {
      const view = await read(() => api.getAudioGenerationNodeView({ workflowId, nodeId }))
      views[index] = [nodeId, view]
    }
  }
  const [availability, events] = await Promise.all([
    read(() => api.getAudioGenerationAvailability()),
    read(() => api.readAudioGenerationEvents({ workflowId, afterSequence, limit })),
    ...Array.from({ length: Math.min(audioReadLimit, ids.length) }, loadViews),
  ])
  return Object.freeze({ availability, views, events })
}

/**
 * Owns Canvas read requests at the renderer application boundary.
 *
 * Electron IPC cannot abort an invocation that Main has already received, so cancellation
 * here is deliberately consumer-facing: starting a newer request for the same scope, aborting
 * its signal, or cancelling the client prevents the obsolete result or error from being applied.
 */
export class CanvasQueryClient {
  private readonly activeQueries = new Map<string, AbortController>()

  constructor(private readonly api: CanvasQueryApi) {}

  readonly getWorkflow = (
    itemId: string,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<WorkflowDocument>> =>
    this.runLatest(`workflow:${itemId}`, () => this.api.getWorkflowForCanvasItem(itemId), options)

  readonly listRuns = (
    workflowId: string,
    nodeId?: string,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<readonly WorkflowNodeRun[]>> =>
    this.runLatest(`runs:${workflowId}:${nodeId ?? '*'}`, () => this.api.listWorkflowRuns(workflowId, nodeId), options)

  readonly getTextNodeView = (
    workflowId: string,
    nodeId: string,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<TextGenerationNodeViewDto>> =>
    this.runLatest(
      `text-view:${workflowId}:${nodeId}`,
      () => this.api.getTextGenerationNodeView({ workflowId, nodeId }),
      options,
    )

  readonly getImageNodeView = (
    workflowId: string,
    nodeId: string,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<ImageGenerationNodeViewDto>> =>
    this.runLatest(
      `image-view:${workflowId}:${nodeId}`,
      () => this.api.getImageGenerationNodeView({ workflowId, nodeId }),
      options,
    )

  readonly getVideoNodeView = (
    workflowId: string,
    nodeId: string,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<VideoGenerationNodeViewDto>> =>
    this.runLatest(
      `video-view:${workflowId}:${nodeId}`,
      async () => {
        const api = getVideoGenerationV2ReadApi(this.api)
        if (!api) throw new Error('Video generation runtime V2 is unavailable.')
        return api.getVideoGenerationNodeView({ workflowId, nodeId })
      },
      options,
    )

  readonly loadAudioRuntime = (
    request: CanvasAudioRuntimeQuery,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<CanvasAudioRuntimeQuerySnapshot>> =>
    this.runLatest(
      `audio-runtime:${request.workflowId}`,
      (signal) => readAudioSnapshot(this.api, request, signal),
      options,
    )

  readonly loadRuntime = (
    request: CanvasRuntimeQuery,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<CanvasRuntimeQuerySnapshot>> =>
    this.runLatest(
      `runtime:${request.workflowId}`,
      async () => {
        const textNodeIds = distinctIds(request.textNodeIds)
        const imageNodeIds = distinctIds(request.imageNodeIds)
        const videoNodeIds = distinctIds(request.videoNodeIds)
        const [workflowRuns, runtimeViews] = await Promise.all([
          this.api.listWorkflowRuns(request.workflowId),
          this.api.getCanvasRuntimeViews({
            workflowId: request.workflowId,
            textNodeIds,
            imageNodeIds,
            videoNodeIds,
          }),
        ])
        return Object.freeze({
          workflowId: request.workflowId,
          workflowRuns,
          textViews: runtimeViews.textViews,
          imageViews: runtimeViews.imageViews,
          videoViews: runtimeViews.videoViews,
        })
      },
      options,
    )

  cancelAll(): void {
    for (const controller of this.activeQueries.values()) controller.abort()
    this.activeQueries.clear()
  }

  private async runLatest<T>(
    scope: string,
    read: (signal: AbortSignal) => Promise<T>,
    options?: CanvasQueryOptions,
  ): Promise<CanvasQueryOutcome<T>> {
    if (options?.signal?.aborted) return cancelledOutcome

    const previous = this.activeQueries.get(scope)
    previous?.abort()

    const controller = new AbortController()
    const cancelFromCaller = (): void => controller.abort()
    options?.signal?.addEventListener('abort', cancelFromCaller, { once: true })
    this.activeQueries.set(scope, controller)

    const cancellation = new Promise<typeof cancelledOutcome>((resolve) => {
      controller.signal.addEventListener('abort', () => resolve(cancelledOutcome), { once: true })
    })
    const readOutcome = Promise.resolve()
      .then(() => read(controller.signal))
      .then(readyOutcome)

    try {
      const outcome = await Promise.race([readOutcome, cancellation])
      return controller.signal.aborted || this.activeQueries.get(scope) !== controller ? cancelledOutcome : outcome
    } catch (error) {
      if (controller.signal.aborted || this.activeQueries.get(scope) !== controller) return cancelledOutcome
      throw error
    } finally {
      options?.signal?.removeEventListener('abort', cancelFromCaller)
      if (this.activeQueries.get(scope) === controller) this.activeQueries.delete(scope)
    }
  }
}
