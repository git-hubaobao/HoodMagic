import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { VideoToolApi } from '../../../../../shared/video'
import type { CanvasNodeComposerClose, CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import type { CanvasNodeComposerScreenPosition } from './canvasNodeComposerPosition'

type GeneratorNode = Extract<WorkflowDocument['nodes'][number], { type: `${string}_generation` }>

export type CanvasNodeComposerProps = Readonly<{
  api: Pick<VideoToolApi, 'createTextLibraryItem' | 'exportTextDocument'> &
    Partial<
      Pick<
        VideoToolApi,
        | 'chooseCanvasVideoPromptMaterialMention'
        | 'getVideoPromptMaterialMentionCandidates'
        | 'chooseCanvasAudioPromptMaterialMention'
        | 'getAudioPromptMaterialMentionCandidates'
        | 'writeMiniMaxLyrics'
        | 'miniMaxCover'
      >
    >
  flushWorkflow?: () => Promise<WorkflowDocument>
  focusPrimaryControl: boolean
  node: GeneratorNode
  onClose: CanvasNodeComposerClose
  onError: (message: string) => void
  onPlacementChange?:
    | ((placement: Readonly<{ nodeId: string; position: CanvasNodeComposerScreenPosition }>) => void)
    | undefined
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onOpenMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  onOpenAudioMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  onTextLibraryChanged: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  nodeTopToolsRef?: Readonly<{ current: HTMLElement | null }> | undefined
  stageRef: CanvasNodeComposerStageRef
}>
