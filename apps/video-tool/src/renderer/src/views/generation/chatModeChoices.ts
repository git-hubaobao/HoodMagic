import type { VideoGenerationMode } from '@hoodmagic/video-core'
import type { ComposerChoice } from '../../components/generation/MediaComposer'
import {
  VIDEO_OPERATION_MODES,
  type VideoOperationProjection,
  videoOperationLabel,
} from '../../components/generation/videoOperationModel'

export function chatMediaKindChoice(
  value: 'image' | 'video' | 'audio',
  chinese: boolean,
  onChange: (kind: 'image' | 'video' | 'audio') => void,
): ComposerChoice {
  return {
    label: chinese ? '生成模式' : 'Generation mode',
    value,
    options: [
      { value: 'image', label: chinese ? '图片生成' : 'Image generation' },
      { value: 'video', label: chinese ? '视频生成' : 'Video generation' },
      { value: 'audio', label: chinese ? '音频生成' : 'Audio generation' },
    ],
    onChange: (next) => {
      if (next === 'image' || next === 'video' || next === 'audio') onChange(next)
    },
  }
}

export function chatVideoOperationChoice(
  value: VideoGenerationMode,
  capabilities: { operations?: VideoOperationProjection['operations'] } | undefined,
  chinese: boolean,
  onChange: (mode: VideoGenerationMode) => void,
): ComposerChoice {
  return {
    label: chinese ? '视频操作' : 'Video operation',
    value,
    options: VIDEO_OPERATION_MODES.map((mode) => {
      const availability = capabilities?.operations?.[mode]
      const disabled = availability !== 'ready'
      const disabledReason = disabled
        ? !capabilities
          ? chinese
            ? '请先选择已就绪的视频模型'
            : 'Choose a configured video model'
          : availability === 'unsupported'
            ? chinese
              ? '当前模型不支持'
              : 'Not supported by this model'
            : chinese
              ? '此操作暂未接入'
              : 'Operation not integrated'
        : undefined
      return {
        value: mode,
        label: videoOperationLabel(mode, chinese),
        disabled,
        disabledReason,
      }
    }),
    onChange: (next) => {
      const mode = VIDEO_OPERATION_MODES.find((mode) => mode === next)
      if (mode && capabilities?.operations?.[mode] === 'ready') onChange(mode)
    },
  }
}
