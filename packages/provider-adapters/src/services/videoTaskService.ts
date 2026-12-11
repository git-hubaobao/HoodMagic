import {
  resolveVideoModelConfig,
  validateVideoGenerationRequest,
  type VideoGenerationRequest,
  type VideoProviderConfig,
  type VideoTask,
} from '@hoodmagic/video-core'

import { VideoProviderError } from '../common'
import type { VideoProviderAdapter, VideoProviderCallOptions } from '../providers/types'

export class VideoTaskService {
  constructor(private readonly provider: VideoProviderAdapter, private readonly validateRequest?: (request: VideoGenerationRequest, config: VideoProviderConfig) => void | Promise<void>) {}

  async createTask(
    request: VideoGenerationRequest,
    config: VideoProviderConfig,
    options?: VideoProviderCallOptions,
  ): Promise<VideoTask> {
    if (this.validateRequest) await this.validateRequest(request, config)
    const validation = this.validateRequest ? {ok: true as const} : validateVideoGenerationRequest(request, resolveVideoModelConfig(request.model, config.models))
    if (!validation.ok) {
      throw new VideoProviderError(
        'video_generation_request_invalid',
        validation.issues.map((issue) => issue.message).join('\n'),
      )
    }

    return this.provider.createTask(request, config, options)
  }

  async refreshTask(
    task: VideoTask,
    config: VideoProviderConfig,
    options?: VideoProviderCallOptions,
  ): Promise<VideoTask> {
    return this.provider.getTask(task.providerTaskId ?? task.id, config, task, options)
  }

  async cancelTask(
    task: VideoTask,
    config: VideoProviderConfig,
    options?: VideoProviderCallOptions,
  ): Promise<VideoTask | undefined> {
    return this.provider.cancelTask(task.providerTaskId ?? task.id, config, task, options)
  }
}
