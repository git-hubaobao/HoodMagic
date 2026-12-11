import type { VideoAttachmentResolver } from './features/generation/video/VideoOperationAttachments'
import { VideoProviderError, type VideoProviderCallOptions } from '@hoodmagic/provider-adapters'
import type {
  VideoAdapterId,
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoProviderProtocol,
  VideoProviderType,
  VideoTask,
  VideoTaskError,
  VideoTokenEstimateSnapshot,
} from '@hoodmagic/video-core'

import type { MediaProviderAdmission } from './media/mediaProviderAdmission'
import { redactSensitiveValue } from './observability/ObservabilityRedaction'
import type { TaskEventBus } from './taskEventBus'
import type { VideoResultStore } from './videos/videoResultStore'
import type { VideoToolDataStore } from './videoToolDataStore'

export type VideoTaskServiceLike = {
  createTask: (request: VideoGenerationRequest, config: VideoProviderConfig, options?: VideoProviderCallOptions) => Promise<VideoTask>
  refreshTask: (task: VideoTask, config: VideoProviderConfig, options?: VideoProviderCallOptions) => Promise<VideoTask>
  cancelTask: (task: VideoTask, config: VideoProviderConfig, options?: VideoProviderCallOptions) => Promise<VideoTask | undefined>
}

export type VideoTaskCoordinatorOptions = {
  resolveOfficialReferences?: (request: VideoGenerationRequest) => Promise<readonly import('@hoodmagic/video-core').OfficialAssetReference[]>
  resolveAnnotation?: import('./features/generation/video/VideoAnnotationPreparation').VideoAnnotationResolver
  resolveAnnotationAsset?: (id: string) => import('@hoodmagic/video-core').AssetItem | undefined | Promise<import('@hoodmagic/video-core').AssetItem | undefined>
  resolveAttachments?: VideoAttachmentResolver
  dataStore: VideoToolDataStore
  eventBus: TaskEventBus
  createProviderService: (provider: VideoProviderType) => VideoTaskServiceLike
  /** Main-owned V5 resolver. It never returns a Renderer DTO. */
  resolveVideoGenerationConfig?: (modelConfigId: string) => Promise<ActiveResolvedVideoGenerationConfig>
  providerAdmission?: MediaProviderAdmission
  videoResultStore?: Pick<VideoResultStore, 'persist'> & Partial<Pick<VideoResultStore,'persistBytes'>>
  localSaveRetryDelaysMs?: readonly number[]
  scheduleLocalSaveRetry?: (callback: () => Promise<void>, delayMs: number) => void
  defaultDownloadDirectory?: string
  resolveOperationSource?: (
    request: VideoGenerationRequest,
    data: import('@hoodmagic/storage').VideoToolData,
  ) => Promise<import('./features/generation/video/VideoOperationCompiler').VideoOperationSource | undefined>
  resolveLocalReference?: (
    asset: import('@hoodmagic/video-core').AssetItem,
    data: import('@hoodmagic/storage').VideoToolData,
    request?: VideoGenerationRequest,
  ) => Promise<import('./features/generation/video/VideoOperationCompiler').VideoOperationSource | undefined>
}

/** @deprecated V4 workflow compatibility shape. Direct quick tasks never receive this value. */
export type ResolvedVideoGenerationConfig = Readonly<{
  providerProfileId: string
  providerBaseUrl: string
  protocol: VideoProviderProtocol
  upstreamModel: string
  legacyProvider: VideoProviderType
  config: VideoProviderConfig
}>

/** Main-only V5 direct-video binding resolved for immediate provider execution. */
export type ActiveResolvedVideoGenerationConfig = Readonly<{
  providerProfileId: string
  providerConnectionId: string
  adapterId: VideoAdapterId
  contractVersion: 1
  upstreamModel: string
  /** Main-only executor routing, not a persisted protocol field. */
  legacyProvider: VideoProviderType
  /** Main-only endpoint and credential material used immediately for HTTP. */
  config: VideoProviderConfig
}>

export type VideoTaskCreationOptions = Readonly<{
  taskId?: string
  tokenEstimateSnapshot?: VideoTokenEstimateSnapshot
}>

export class VideoTaskCreateOutcomeUnknownError extends Error {
  readonly code = 'video_task_create_outcome_unknown'

  constructor() {
    super('The video Provider may have accepted the task, but no task ID was confirmed.')
    this.name = 'VideoTaskCreateOutcomeUnknownError'
  }
}

const toSafeVideoProviderError = (error: VideoProviderError): VideoProviderError => {
  const safe = new VideoProviderError(
    error.code,
    `Video provider request failed${error.status === undefined ? '' : ` (HTTP ${error.status})`}.`,
    error.status === undefined ? {} : { status: error.status },
  )
  delete safe.responseBody
  return safe
}

export const rethrowSafeVideoProviderError = (error: unknown): never => {
  if (error instanceof VideoProviderError) {
    throw toSafeVideoProviderError(error)
  }
  throw error
}

export const createSafeVideoTaskPollingDiagnostic = (taskId: string, error: unknown) =>
  [taskId, redactSensitiveValue(error)] as const

/** Closed preparation causes: none can mean that a generation POST was accepted. */
export const isVideoPreDispatchFailure = (error: unknown): error is VideoProviderError =>
  error instanceof VideoProviderError && new Set([
    'video_authoritative_media_required', 'video_avatar_media_invalid', 'video_face_scope_invalid', 'video_face_source_invalid', 'video_face_detection_stale', 'video_face_detection_invalid', 'video_face_detection_empty', 'video_face_selection_required', 'video_face_selection_invalid', 'video_face_detection_failed', 'video_lip_sync_audio_invalid', 'video_lip_sync_range_invalid', 'kling_operation_unsupported', 'kling_parameter_unsupported', 'kling_avatar_input_invalid', 'kling_face_detection_required', 'kling_lip_sync_range_invalid', 'kling_image_invalid', 'kling_video_invalid', 'kling_input_invalid', 'kling_resolution_invalid', 'kling_motion_input_invalid', 'kling_duration_invalid', 'kling_text_input_invalid', 'kling_frame_input_invalid', 'kling_edit_input_invalid', 'kling_reference_limit', 'google_video_model_unsupported', 'google_video_parameter_unsupported', 'google_video_input_invalid', 'google_video_inline_media_required', 'google_omni_operation_invalid', 'google_veo_operation_invalid', 'minimax_classic_operation_unsupported', 'minimax_classic_input_invalid', 'minimax_classic_parameters_invalid', 'minimax_classic_media_invalid', 'bailian_operation_unsupported', 'bailian_avatar_input_invalid', 'bailian_motion_input_invalid', 'bailian_motion_media_invalid', 'bailian_happyhorse_input_invalid', 'bailian_resolution_invalid', 'bailian_duration_invalid', 'bailian_happyhorse_media_invalid',
    'kling_edit_video_invalid', 'kling_edit_session_required', 'kling_edit_selection_required', 'kling_edit_parameter_invalid', 'kling_edit_image_count', 'kling_edit_image_invalid', 'kling_edit_prompt_invalid', 'kling_edit_submission_required', 'kling_edit_preparation_invalid',
    'official_video_endpoint_required', 'volcengine_official_endpoint_required',
    'third_party_video_endpoint_invalid', 'third_party_video_operation_unsupported',
    'third_party_video_reference_unsupported', 'third_party_video_model_unsupported',
    'third_party_video_prompt_required', 'third_party_video_parameter_unsupported',
    'video_generation_request_invalid', 'minimax_video_agent_input_invalid', 'moyu_video_request_invalid', 'third_party_video_dns_unavailable',
  ]).has(error.code)

/** Preserve only reviewed error categories, never arbitrary upstream response contents. */
export const createSafeVideoTaskSubmissionError = (error: unknown): VideoTaskError => {
  if (isVideoPreDispatchFailure(error)) {
    return { code: error.code, message: 'Video request was rejected before submission.' }
  }
  if (error instanceof VideoProviderError && error.code === 'third_party_video_http_error') {
    const status = error.status
    const safeStatus = typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599
      ? status : undefined
    return {
      code: error.code,
      ...(safeStatus === undefined ? {} : { type: `http_${safeStatus}` }),
      message: `Video task submission failed${safeStatus === undefined ? '' : ` (HTTP ${safeStatus})`}; upstream acceptance may be unknown.`,
    }
  }
  if (error instanceof VideoProviderError && error.code === 'third_party_video_business_error') {
    return {
      code: error.code,
      type: 'provider_business_error',
      message: 'Video provider reported a task submission failure; upstream acceptance may be unknown.',
    }
  }
  return {
    code: 'video_task_create_failed',
    message: 'Video task submission failed; upstream acceptance may be unknown.',
  }
}
