import { VideoResultStoreError } from '../../../videos/videoResultStore'
import { VideoArtifactMaterializerError } from './VideoArtifactMaterializer'
import { VideoBoundTaskPreparerError } from './VideoBoundTaskPreparer'
import { VideoGenerationRequestPreparerError } from './VideoGenerationRequestPreparer'
import { VideoProviderGatewayError } from './VideoProviderGateway'

export type VideoGenerationExecutorErrorCode =
  | 'video_generation_bound_task_invalid'
  | 'video_generation_materialization_invalid'
  | 'video_generation_prepared_request_invalid'
  | 'video_generation_run_invalid'

/** URL-free errors that may safely reach the durable generation diagnostic surface. */
export class VideoGenerationExecutorError extends Error {
  constructor(readonly code: VideoGenerationExecutorErrorCode) {
    super(code)
    this.name = 'VideoGenerationExecutorError'
  }
}

export const videoGenerationMaterializationError = (error: unknown, retryableDownloadAllowed: boolean): Error => {
  if (error instanceof VideoArtifactMaterializerError || error instanceof VideoProviderGatewayError) return error
  if (error instanceof VideoResultStoreError) {
    return error.retryable && !retryableDownloadAllowed
      ? new VideoResultStoreError('video_download_timeout', false)
      : error
  }
  if (
    error instanceof VideoGenerationRequestPreparerError ||
    error instanceof VideoBoundTaskPreparerError ||
    error instanceof VideoGenerationExecutorError
  ) {
    return error
  }
  return new VideoGenerationExecutorError('video_generation_materialization_invalid')
}
