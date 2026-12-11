import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { DownloadImageArtifactResult } from '../../../../shared/video'
import type { MediaViewerMaskedEditRequest } from '../generation/MediaViewer'
import type { AddChatResultToCanvasHandler } from '../../features/canvasTransfer/canvasTransferTypes'

export type ImageTaskCardProps = Readonly<{
  task: ImageTask
  artifacts: readonly ImageArtifactPublicDto[]
  language: InterfaceLanguage
  modelDisplayName?: string
  onCancel: (taskId: string) => Promise<void>
  onDelete?: (taskId: string) => Promise<void>
  onUsePromptAgain: (prompt: string) => void
  onEditPromptAndResend: (prompt: string) => void
  onRegenerate?: () => Promise<void>
  onDownloadArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
  onStageArtifactReference: (artifactId: string) => Promise<void>
  onAddArtifactToCanvas: (artifactId: string) => void
  /** The real App uses the shared three-media transfer flow. */
  onAddChatResultToCanvas?: AddChatResultToCanvasHandler | undefined
  maskedEditEnabled?: boolean
  onCreateMaskedEdit?: (request: MediaViewerMaskedEditRequest) => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
}>
