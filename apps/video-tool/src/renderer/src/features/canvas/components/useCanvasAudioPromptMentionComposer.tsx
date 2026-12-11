import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import {
  CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
} from '../../../../../shared/ipc/canvasMaterialMention'
import type { VideoToolApi } from '../../../../../shared/video'
import { useVideoPromptMentionEditorController } from '../../../components/workflow/useVideoPromptMentionEditorController'
import { VideoPromptMentionEditorSurface } from '../../../components/workflow/VideoPromptMentionEditorSurface'
import { VideoPromptMentionMenu } from '../../../components/workflow/VideoPromptMentionMenu'
import { VideoPromptMentionTrigger } from '../../../components/workflow/VideoPromptMentionTrigger'
import type { VideoPromptMaterialMentionCandidate } from '../../../components/workflow/videoPromptMaterialMentionModel'
import { useCanvasAudioPromptMaterialMention } from '../hooks/useCanvasAudioPromptMaterialMention'

/** The shared editor emits the video placeholder; only the audio Main service accepts this one. */
export const audioPromptWithPlaceholder = (prompt: string): string | undefined => {
  const marker = CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER
  const first = prompt.indexOf(marker)
  if (
    first === -1 ||
    prompt.indexOf(marker, first + marker.length) !== -1 ||
    prompt.includes(CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER)
  )
    return undefined
  return `${prompt.slice(0, first)}${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}${prompt.slice(first + marker.length)}`
}

/** Shared mention UI with an Audio-only Main candidate projection. */
export const useCanvasAudioPromptMentionComposer = ({
  api,
  ariaLabel,
  disabled,
  editorRef,
  enabled,
  flushWorkflow,
  language,
  onAuthoritativeWorkflow,
  onChange,
  onError,
  onOpenLibrary,
  placeholder,
  targetAudioNodeId,
  value,
  workflow,
}: Readonly<{
  api: Partial<Pick<VideoToolApi, 'chooseCanvasAudioPromptMaterialMention' | 'getAudioPromptMaterialMentionCandidates'>>
  ariaLabel: string
  disabled: boolean
  editorRef: RefObject<HTMLDivElement | null>
  enabled: boolean
  flushWorkflow?: () => Promise<WorkflowDocument>
  language: 'zh' | 'en'
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onChange: (prompt: string) => void
  onError: (message: string) => void
  /** Requires an audio-specific picker transaction; never forward to the video library command. */
  onOpenLibrary?: (serializedPromptWithPlaceholder: string) => void
  placeholder: string
  targetAudioNodeId: string
  value: string
  workflow: WorkflowDocument
}>) => {
  const material = useCanvasAudioPromptMaterialMention({
    api,
    enabled,
    ...(flushWorkflow ? { flushWorkflow } : {}),
    language,
    onError,
    targetAudioNodeId,
    workflow,
    ...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {}),
  })
  const controller = useVideoPromptMentionEditorController({
    ariaLabel,
    candidates: (enabled ? material.candidates : []) as readonly VideoPromptMaterialMentionCandidate[],
    disabled,
    editorRef,
    language,
    onChange,
    onMentionSelect: (candidate, nextPrompt) =>
      enabled &&
      candidate.mediaKind === 'audio' &&
      typeof candidate.bindingId === 'string' &&
      typeof candidate.sourceNodeId === 'string' &&
      candidate.targetHandle === 'referenceAudios' &&
      candidate.connected === true &&
      (candidate.bindingMode === 'follow_active' ||
        candidate.bindingMode === 'pinned' ||
        candidate.bindingMode === 'direct') &&
      candidate.group === 'connected'
        ? (() => {
            const audioPrompt = audioPromptWithPlaceholder(nextPrompt)
            if (!audioPrompt) return { ok: false }
            return material.selectMaterialMention(
              Object.freeze({
                bindingId: candidate.bindingId,
                sourceNodeId: candidate.sourceNodeId,
                mediaKind: 'audio',
                targetHandle: 'referenceAudios',
                name: candidate.name,
                connected: true,
                bindingMode: candidate.bindingMode,
                available: candidate.available,
                ...(candidate.disabledReason === undefined ? {} : { disabledReason: candidate.disabledReason }),
                ordinal: candidate.ordinal,
                group: 'connected',
              }),
              audioPrompt,
            )
          })()
        : { ok: false },
    ...(enabled && onOpenLibrary
      ? {
          onOpenLibrary: (prompt: string) => {
            const audioPrompt = audioPromptWithPlaceholder(prompt)
            if (audioPrompt) onOpenLibrary(audioPrompt)
          },
        }
      : {}),
    placeholder,
    value,
  })
  return {
    menu: controller.open ? <VideoPromptMentionMenu {...controller.menuProps} /> : null,
    surface: <VideoPromptMentionEditorSurface {...controller.surfaceProps} />,
    trigger: enabled ? <VideoPromptMentionTrigger {...controller.triggerProps} /> : null,
  }
}
