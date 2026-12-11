import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage, UsageRecord } from '@hoodmagic/storage'
import type { VideoTask } from '@hoodmagic/video-core'
import type { DownloadImageArtifactResult, ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import type { RendererErrorContext } from '../i18n'

export type TaskHistoryViewProps = {
  tasks: readonly VideoTask[]
  imageTasks: readonly ImageTask[]
  imageArtifacts: readonly ImageArtifactPublicDto[]
  generationRuns?: readonly GenerationRun[]
  generationArtifacts?: readonly GenerationArtifact[]
  usageRecords?: readonly UsageRecord[]
  providerRuntimeCatalog?: ProviderRuntimeCatalogPublicDto
  language: InterfaceLanguage
  onRefreshTasks: () => Promise<void>
  onCopy: (value: string, label?: string) => Promise<void>
  onDownloadTask: (taskId: string) => Promise<void>
  onCancelTask: (taskId: string) => Promise<void>
  onDeleteTask: (taskId: string) => Promise<void>
  onDownloadImageArtifact: (artifactId: string) => Promise<DownloadImageArtifactResult>
  onCancelImageTask: (taskId: string) => Promise<void>
  onDeleteImageTask: (taskId: string) => Promise<void>
  onCancelGenerationRun?: (runId: string, mediaKind?: GenerationRun['mediaKind']) => Promise<void>
  onRetryGenerationRun?: (runId: string) => Promise<void>
  onReconcileGenerationRun?: (runId: string, mediaKind?: GenerationRun['mediaKind']) => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
}

export type TaskHistoryRunAction = (action: () => Promise<void>, context?: RendererErrorContext) => Promise<void>
