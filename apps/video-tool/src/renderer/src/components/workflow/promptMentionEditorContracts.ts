import type { WorkflowPromptSegment } from '@hoodmagic/video-core'

import type { PromptMentionCandidate } from '../../workflow/promptMentionModel'

export type PromptMentionEditorProps = Readonly<{
  value: string
  candidates: readonly PromptMentionCandidate[]
  language: 'zh' | 'en'
  ariaLabel: string
  placeholder: string
  hasDownstreamConsumers: boolean
  disabled?: boolean
  className?: string
  onChange: (serializedText: string) => void
  onMentionSelect: (candidate: PromptMentionCandidate, nextSerializedText: string) => boolean
}>

export type PromptMentionRenderSegment = WorkflowPromptSegment | { type: 'asset'; assetId: undefined; marker: string }

export type PromptMentionSerializedSelection = Readonly<{
  start: number
  end: number
}>

export type PromptEditorSerializationTree =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'marker'; marker: string }>
  | Readonly<{ type: 'break' }>
  | Readonly<{
      type: 'element'
      children: readonly PromptEditorSerializationTree[]
    }>

export type DismissedPromptMentionQuery = Readonly<{
  serializedValue: string
  selection: PromptMentionSerializedSelection
}>
