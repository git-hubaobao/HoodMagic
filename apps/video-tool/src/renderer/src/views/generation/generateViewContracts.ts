import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { ChatVideoDraft, InterfaceLanguage, VideoToolSettings } from '@hoodmagic/storage'
import type { AssetGroup, AssetItem, VideoTask } from '@hoodmagic/video-core'
import type {
  DownloadImageArtifactResult,
  ProviderRuntimeCatalogPublicDto,
  VideoToolApi,
} from '../../../../shared/video'
import type { StagedReferenceTrayItem } from '../../image/imageReferenceModel'
import type { PromptTemplateOpenRequest } from '../PromptTemplateLibraryView'
import type { AddChatResultToCanvasHandler } from '../../features/canvasTransfer/canvasTransferTypes'

export type GenerateViewProps = {
  api: VideoToolApi
  /** Legacy UI callers may still pass settings; model selection never reads it. */
  settings?: VideoToolSettings
  workspaceItemId: string
  initialVideoDraft?: ChatVideoDraft | undefined
  onVideoDraftChange?: ((draft: ChatVideoDraft) => void) | undefined
  initialGenerationMode?: 'image' | 'video' | 'audio'
  onGenerationModeChange?: (mode: 'image' | 'video' | 'audio') => void
  language: InterfaceLanguage
  tasks: readonly VideoTask[]
  imageTasks: readonly ImageTask[]
  imageArtifacts: readonly ImageArtifactPublicDto[]
  /** Accepted only for preload-version compatibility and never read. */
  imageProviderProfiles?: readonly unknown[]
  providerRuntimeCatalog?: ProviderRuntimeCatalogPublicDto
  pendingImageReferences?: readonly StagedReferenceTrayItem[]
  imageReferences?: readonly StagedReferenceTrayItem[]
  assets: readonly AssetItem[]
  groups: readonly AssetGroup[]
  toastMessage?: string
  errorMessage?: string
  onDismissError?: () => void
  onRefreshTasks: () => Promise<void>
  onRefreshAssets: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  onCopy: (value: string, label?: string) => Promise<void>
  onDownloadTask: (taskId: string) => Promise<void>
  onCancelTask: (taskId: string) => Promise<void>
  onDeleteTask: (taskId: string) => Promise<void>
  onImageTaskCreated: (task: ImageTask) => void
  onImageReferencesChange?: (items: readonly StagedReferenceTrayItem[]) => void
  onCancelImageTask: (taskId: string) => Promise<void>
  onDeleteImageTask: (taskId: string) => Promise<void>
  onDownloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
  onAddImageArtifactToCanvas?: (artifactId: string) => void
  onAddChatResultToCanvas?: AddChatResultToCanvasHandler
  onConsumePendingImageReferences?: (
    selection: Readonly<{
      referenceIds: readonly string[]
      modelConfigId: string
      maxReferenceImages: number
    }>,
  ) => void
  onRejectPendingImageReferences?: (
    selection: Readonly<{
      referenceIds: readonly string[]
      modelConfigId: string
      maxReferenceImages: number
    }>,
  ) => Promise<void>
  onOpenPromptTemplates?: (request: PromptTemplateOpenRequest) => void
}
