import type { GenerationRunError } from '@hoodmagic/generation-core'
import { StoryboardInputError } from '../../shared/workbench/storyboardValidation'

/** Closed, public diagnostics. Raw storage responses, paths and signed URLs
 * remain in Main and are never used as user-facing failure messages. */
const messages = {
  video_reference_original_unreadable: '参考素材原件不可读取。',
  video_reference_media_invalid: '参考素材格式或媒体信息不符合要求。',
  video_reference_storage_unconfigured: '请先配置并启用对象存储。',
  video_reference_storage_lookup_failed: '参考素材存储校验失败，请重试。',
  video_reference_cached_object_invalid: '已缓存的参考素材校验失败。',
  video_reference_upload_failed: '参考素材上传失败，请检查对象存储配置。',
  video_reference_source_changed: '参考素材原件已变化，请重新选择。',
  video_reference_transport_invalid: '参考素材上传后地址不可用。',
} as const

export type VideoReferencePreparationErrorCode = keyof typeof messages
export class VideoReferencePreparationError extends Error {
  constructor(readonly code: VideoReferencePreparationErrorCode) {
    super(messages[code])
    this.name = 'VideoReferencePreparationError'
  }
}

export function safeVideoReferencePreparationError(error: unknown): GenerationRunError | undefined {
  if (error instanceof VideoReferencePreparationError) return Object.freeze({ code: error.code, message: messages[error.code], retryable: false })
  if (error instanceof StoryboardInputError) {
    const storyboardMessages: Readonly<Record<string, string>> = {
      storyboard_owner_invalid: '分镜参考不属于当前生成任务。',
      storyboard_reference_missing: '分镜参考原件不可用或身份已变化。',
      storyboard_model_unavailable: '当前模型不支持所选分镜参考。',
    }
    if (Object.hasOwn(storyboardMessages, error.code)) return Object.freeze({ code: error.code, message: storyboardMessages[error.code]!, retryable: false })
  }
  return undefined
}
