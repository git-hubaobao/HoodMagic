import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { useVideoPromptMentionEditorController } from '../../../components/workflow/useVideoPromptMentionEditorController'
import { VideoPromptMentionEditorSurface } from '../../../components/workflow/VideoPromptMentionEditorSurface'
import { VideoPromptMentionMenu } from '../../../components/workflow/VideoPromptMentionMenu'
import { VideoPromptMentionTrigger } from '../../../components/workflow/VideoPromptMentionTrigger'
import { useCanvasVideoPromptMaterialMention } from '../hooks/useCanvasVideoPromptMaterialMention'

/** Keeps Canvas material intent and all three projections on one controller. */
export const useCanvasVideoPromptMentionComposer = ({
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
  targetVideoNodeId,
  value,
  workflow,
}: Readonly<{
  api: Partial<Pick<VideoToolApi, 'chooseCanvasVideoPromptMaterialMention' | 'getVideoPromptMaterialMentionCandidates'>>
  ariaLabel: string
  disabled: boolean
  editorRef: RefObject<HTMLDivElement | null>
  enabled: boolean
  flushWorkflow?: () => Promise<WorkflowDocument>
  language: 'zh' | 'en'
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onChange: (prompt: string) => void
  onError: (message: string) => void
  onOpenLibrary?: (serializedPromptWithPlaceholder: string) => void
  placeholder: string
  targetVideoNodeId: string
  value: string
  workflow: WorkflowDocument
}>) => {
  const materialMention = useCanvasVideoPromptMaterialMention({
    api,
    enabled,
    ...(flushWorkflow ? { flushWorkflow } : {}),
    language,
    onError,
    targetVideoNodeId,
    workflow,
    ...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {}),
  })
  const controller = useVideoPromptMentionEditorController({
    ariaLabel,
    candidates: enabled ? materialMention.candidates : [],
    disabled,
    editorRef,
    language,
    onChange,
    onMentionSelect: (candidate, nextPrompt) =>
      enabled ? materialMention.selectMaterialMention(candidate, nextPrompt) : { ok: false },
    ...(enabled && onOpenLibrary ? { onOpenLibrary } : {}),
    placeholder,
    value,
  })
  return {
    menu: controller.open ? <VideoPromptMentionMenu {...controller.menuProps} /> : null,
    surface: <VideoPromptMentionEditorSurface {...controller.surfaceProps} />,
    trigger: enabled ? <VideoPromptMentionTrigger {...controller.triggerProps} /> : null,
  }
}
