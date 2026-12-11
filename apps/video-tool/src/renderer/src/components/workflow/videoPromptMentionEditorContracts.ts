import type { RefObject } from 'react'

import type { VideoPromptMaterialMentionCandidate } from '../../../../shared/ipc/canvasMaterialMention'

export type VideoPromptMentionSelectionResult =
  | boolean
  | Readonly<{ ok: boolean; persisted?: boolean; serializedPrompt?: string }>

export type VideoPromptMentionEditorProps = Readonly<{
  value: string
  candidates: readonly VideoPromptMaterialMentionCandidate[]
  language: 'zh' | 'en'
  ariaLabel: string
  placeholder: string
  disabled?: boolean
  className?: string
  editorRef?: RefObject<HTMLDivElement | null>
  onChange: (serializedText: string) => void
  onMentionSelect: (
    candidate: VideoPromptMaterialMentionCandidate,
    nextSerializedText: string,
  ) => VideoPromptMentionSelectionResult | Promise<VideoPromptMentionSelectionResult>
  onOpenLibrary?: (serializedPromptWithPlaceholder: string) => void
}>
