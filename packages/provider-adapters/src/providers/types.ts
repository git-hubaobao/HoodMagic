import type {
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoProviderType,
  VideoTask,
  VideoTaskListFilter,
} from '@hoodmagic/video-core'

/**
 * Ephemeral transport controls for a single provider operation.
 *
 * Existing callers may omit this object. It is deliberately not part of the
 * durable video task shape, because signals and correlation IDs must not be
 * persisted with a task snapshot.
 */
export type VideoProviderCallOptions = Readonly<{
  signal?: AbortSignal
  timeoutMs?: number
  maxResponseBytes?: number
  correlationId?: string
}>

export type VideoProviderAdapter = {
  type: VideoProviderType | 'mock'
  createTask: (
    request: VideoGenerationRequest,
    config: VideoProviderConfig,
    options?: VideoProviderCallOptions,
  ) => Promise<VideoTask>
  getTask: (
    taskId: string,
    config: VideoProviderConfig,
    previousTask?: VideoTask,
    options?: VideoProviderCallOptions,
  ) => Promise<VideoTask>
  cancelTask: (
    taskId: string,
    config: VideoProviderConfig,
    previousTask?: VideoTask,
    options?: VideoProviderCallOptions,
  ) => Promise<VideoTask | undefined>
  listTasks?: (
    config: VideoProviderConfig,
    filter?: VideoTaskListFilter,
    options?: VideoProviderCallOptions,
  ) => Promise<VideoTask[]>
}
