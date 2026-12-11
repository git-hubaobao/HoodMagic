import type { WorkflowNodeRun, WorkflowPosition } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import type { ImageGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import type { useAudioGenerationState } from '../../../components/workflow/WorkflowNodeComponents'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'

export type UseCanvasResultActionsOptions = Readonly<{
  api: VideoToolApi
  audioGenerationViews: ReturnType<typeof useAudioGenerationState>['views']
  centerPosition: (offsetX?: number, offsetY?: number) => WorkflowPosition
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  language: 'en' | 'zh'
  languageRef: RefObject<'en' | 'zh'>
  noDownloadTaskMessage: string
  onDownloadTask: (taskId: string) => Promise<void>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  resultCreatedMessage: string
  runCancelledMessage: string
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  upsertRun: (run: WorkflowNodeRun) => void
}>
