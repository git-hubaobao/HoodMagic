import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { formatMessage, formatNumber, getCopy, rendererErrorMessage } from '../i18n'
import { imageDownloadFeedback } from '../image/imageTaskPresentation'
import type { TaskHistoryViewProps } from './TaskHistoryViewContracts'

const elapsedSeconds = (startedAt: string, endedAt: string): number => {
  const start = Date.parse(startedAt)
  const end = Date.parse(endedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0
  return Math.max(0, Math.round((end - start) / 1_000))
}

export const formatTaskHistoryDuration = (
  startedAt: string,
  endedAt: string,
  language: InterfaceLanguage,
  durationTemplate: string,
): string =>
  formatMessage(durationTemplate, {
    seconds: formatNumber(elapsedSeconds(startedAt, endedAt), language),
  })

type ProviderNameResolution = Readonly<{
  providerProfileIds: readonly (string | undefined)[]
  modelConfigIds: readonly (string | undefined)[]
  providerNameSnapshot: string | undefined
  fallbackName: string
}>

const normalizedValues = (values: readonly (string | undefined)[]): string[] =>
  values.flatMap((value) => {
    const normalized = value?.trim()
    return normalized ? [normalized] : []
  })

const looksLikeProviderIdentifier = (value: string, providerProfileIds: readonly string[]): boolean =>
  providerProfileIds.includes(value) ||
  /^legacy-video-provider:/iu.test(value) ||
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value)

export const resolveTaskHistoryProviderName = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
  { providerProfileIds, modelConfigIds, providerNameSnapshot, fallbackName }: ProviderNameResolution,
): string => {
  if (!catalog) return providerNameSnapshot?.trim() || fallbackName
  const normalizedProviderIds = normalizedValues(providerProfileIds)
  const normalizedModelIds = normalizedValues(modelConfigIds)
  for (const modelId of normalizedModelIds) {
    const model = catalog.models.find((candidate) => candidate.modelConfigId === modelId)
    if (model) return model.display.groupLabel
  }

  const normalizedSnapshot = providerNameSnapshot?.trim()
  return normalizedSnapshot && !looksLikeProviderIdentifier(normalizedSnapshot, normalizedProviderIds)
    ? normalizedSnapshot
    : fallbackName
}

export const isTaskHistoryModelRetired = (
  catalog: ProviderRuntimeCatalogPublicDto | undefined,
  modelConfigId: string | undefined,
): boolean => {
  const id = modelConfigId?.trim()
  if (!catalog || !id) return false
  return catalog.retiredModels.some((binding) => binding.modelConfigId === id)
}

type TaskHistoryImageActionOptions = Readonly<{
  language: InterfaceLanguage
  onDownloadImageArtifact: TaskHistoryViewProps['onDownloadImageArtifact']
  onCancelImageTask: TaskHistoryViewProps['onCancelImageTask']
  onDeleteImageTask: TaskHistoryViewProps['onDeleteImageTask']
  onToast: TaskHistoryViewProps['onToast']
  onError: TaskHistoryViewProps['onError']
}>

export type TaskHistoryImageActionController = Readonly<{
  download: (artifactId: string) => Promise<void>
  cancel: (taskId: string) => Promise<void>
  delete: (taskId: string) => Promise<void>
}>

export const createTaskHistoryImageActionController = ({
  language,
  onDownloadImageArtifact,
  onCancelImageTask,
  onDeleteImageTask,
  onToast,
  onError,
}: TaskHistoryImageActionOptions): TaskHistoryImageActionController => {
  const runTaskAction = async (action: () => Promise<void>): Promise<void> => {
    try {
      await action()
    } catch {
      onError(rendererErrorMessage(undefined, language, 'tasks.operation'))
    }
  }

  return {
    download: async (artifactId) => {
      try {
        const result = await onDownloadImageArtifact(artifactId)
        onToast(imageDownloadFeedback(result, language), undefined, result.cancelled ? 'info' : 'success')
      } catch {
        onError(getCopy(language).generate.image.downloadFailed)
      }
    },
    cancel: async (taskId) => runTaskAction(async () => onCancelImageTask(taskId)),
    delete: async (taskId) => runTaskAction(async () => onDeleteImageTask(taskId)),
  }
}
