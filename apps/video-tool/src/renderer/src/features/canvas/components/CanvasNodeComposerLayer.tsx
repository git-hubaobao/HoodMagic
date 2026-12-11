import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { JSX } from 'react'
import type { VideoToolApi } from '../../../../../shared/video'
import type { CanvasNodeComposerState } from '../hooks/useCanvasWorkbenchOverlayState'
import { CanvasNodeComposer } from './CanvasNodeComposer'
import type { CanvasNodeComposerClose, CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import { composerRunState } from './canvasNodeComposerParts'
import type { CanvasNodeComposerScreenPosition } from './canvasNodeComposerPosition'

type ComposerApi = Pick<VideoToolApi, 'createTextLibraryItem' | 'exportTextDocument'> &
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

export const CanvasNodeComposerLayer = ({
  activeComposer,
  api,
  flushWorkflow,
  onClose,
  onError,
  onPlacementChange,
  onAuthoritativeWorkflow,
  onOpenMaterialLibrary,
  onOpenAudioMaterialLibrary,
  onTextLibraryChanged,
  onToast,
  nodeTopToolsRef,
  stageRef,
  workflow,
}: Readonly<{
  activeComposer: CanvasNodeComposerState
  api: ComposerApi
  flushWorkflow?: () => Promise<WorkflowDocument>
  onClose: CanvasNodeComposerClose
  onError: (message: string) => void
  onPlacementChange?: (placement: Readonly<{ nodeId: string; position: CanvasNodeComposerScreenPosition }>) => void
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onOpenMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  onOpenAudioMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  onTextLibraryChanged: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  nodeTopToolsRef?: Readonly<{ current: HTMLElement | null }> | undefined
  stageRef: CanvasNodeComposerStageRef
  workflow: WorkflowDocument
}>): JSX.Element | null => {
  const node = workflow.nodes.find((candidate) => candidate.id === activeComposer.nodeId)
  if (!node || !composerRunState.isGeneratorNode(node)) return null
  return (
    <CanvasNodeComposer
      api={api}
      focusPrimaryControl={activeComposer.focusPrimaryControl === true}
      {...(flushWorkflow ? { flushWorkflow } : {})}
      node={node}
      onClose={onClose}
      onError={onError}
      onPlacementChange={onPlacementChange}
      onTextLibraryChanged={onTextLibraryChanged}
      onToast={onToast}
      nodeTopToolsRef={nodeTopToolsRef}
      stageRef={stageRef}
      {...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {})}
      {...(onOpenMaterialLibrary ? { onOpenMaterialLibrary } : {})}
      {...(onOpenAudioMaterialLibrary ? { onOpenAudioMaterialLibrary } : {})}
    />
  )
}
