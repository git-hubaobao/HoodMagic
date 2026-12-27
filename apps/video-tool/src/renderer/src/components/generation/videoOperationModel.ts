import type { VideoGenerationMode, VideoPrimarySourceIdentity } from '@hoodmagic/video-core'

/** Only these modes may be authored on a new Canvas. Historical labels and Chat remain decodable. */
export const CANVAS_VIDEO_MODES = ['reference', 'edit'] as const
export function canvasVideoMode(mode: VideoGenerationMode | undefined): VideoGenerationMode {
  return !mode || mode === 'text_only' ? 'reference' : mode
}
export const VIDEO_OPERATION_MODES = [
  'text_only',
  'reference',
  'first_frame',
  'last_frame',
  'first_last_frame',
  'edit',
  'extend',
  'avatar',
  'lip_sync',
  'motion_control',
] as const
export type VideoOperationAvailability = 'ready' | 'unsupported' | 'unintegrated'
export type VideoOperationProjection = Readonly<{
  operations?: Partial<Record<VideoGenerationMode, VideoOperationAvailability>>
  outputFormats?: readonly ('mp4' | 'mov')[]
}>
export const videoOperationLabel = (mode: VideoGenerationMode, chinese: boolean): string => {
  const index = VIDEO_OPERATION_MODES.indexOf(mode)
  return (
    (chinese
      ? ['文生视频', '全能参考', '首帧参考', '尾帧参考', '首尾帧参考', '视频编辑', '视频延长', '数字人', '对嘴型', '动作控制']
      : [
          'Text to video',
          'Omni reference',
          'First frame reference',
          'Last frame reference',
          'First and last frame references',
          'Edit video',
          'Extend video',
          'Avatar',
          'Lip sync',
          'Motion control',
        ])[index] ?? mode
  )
}
export type VideoOperationOpenRequest = Readonly<{
  context:
    | { surface: 'chat'; conversationId: string }
    | { surface: 'canvas'; workflowId: string; canvasItemId: string; nodeId?: string }
  operation: 'edit' | 'extend'
  modelConfigId?: string | undefined
  primarySource?: VideoPrimarySourceIdentity
  sourceNodeId?: string | undefined
  previewUrl?: string | undefined
  chinese: boolean
}>
export const openVideoOperation = (request: VideoOperationOpenRequest): void => {
  window.dispatchEvent(new CustomEvent('hoodmagic-video-operation', { detail: request }))
}
