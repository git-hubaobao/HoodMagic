import type { VideoToolSettings } from '@hoodmagic/storage'
import type { AssetGroup, AssetItem, WorkflowDocument } from '@hoodmagic/video-core'
import type { ReactNode } from 'react'

import type { CanvasAssistantSelectionScope, CanvasAssistantSelectionValidator } from './hooks/canvasAssistantSelection'
import type { CreativeInputReference } from '../../../../shared/creative/contracts'
import type { ProviderRuntimeCatalogPublicDto, VideoToolApi } from '../../../../shared/video'
import type { PromptTemplateOpenRequest } from '../../views/PromptTemplateLibraryView'
import type { CanvasQueryClient } from '../../workflow/canvasWorkflowLoader'
import type { CanvasEditProjectIntent } from '../videoEditing/VideoEditingNavigation'

export type { WorkflowFlowEdge, WorkflowFlowNode } from '../../workflow/workflowAdapter'

export type CanvasWorkbenchProps = Readonly<{
  api: VideoToolApi
  itemId: string
  assets: readonly AssetItem[]
  groups?: readonly AssetGroup[]
  settings: VideoToolSettings
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  onRefreshAssets: () => Promise<void>
  onProjectPublished?: () => Promise<void>
  onOpenCanvas?: (workspaceItemId: string) => Promise<void>
  editProjectReturn?: CanvasEditProjectIntent
  onEditProjectReturn?: (found: boolean) => void
  assistantSelectionScope?: CanvasAssistantSelectionScope
  onAttachAssistantSelection?: (reference: CreativeInputReference) => boolean
  onAttachAssistantSelections?: (references: readonly CreativeInputReference[]) => boolean
  onAssistantSelectionBarrierChange?: (validator: CanvasAssistantSelectionValidator | undefined) => void
  /** App-owned parent classification; filtering never changes the native graph owner. */
  assistantAction?: ReactNode
  onOpenStoryboard?: (bookId: string, rowId?: string) => void
  onDownloadTask: (taskId: string) => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  /** Capture before reloading; success only dismisses the error captured then. */
  captureErrorDismissal?: (resolvedMessages?: readonly string[]) => () => void
  onOpenTaskHistory?: () => void
  onOpenTextInputSettings?: () => void
  onOpenPromptTemplates?: (request: PromptTemplateOpenRequest) => void
}>

export type CanvasSurfaceProps = CanvasWorkbenchProps & {
  initialWorkflow: WorkflowDocument
  queryClient: CanvasQueryClient
}
