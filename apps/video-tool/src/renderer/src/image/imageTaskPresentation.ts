import type { ImageArtifactPublicDto, ImageTask, ImageTaskStatus } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'

import type { DownloadImageArtifactResult } from '../../../shared/video'
import { formatMessage, formatNumber, getCopy } from '../i18n'
import { imageFailureMessage } from './imageFailurePresentation'

export type AvailableImageTaskOutput = Readonly<{
  kind: 'available'
  key: string
  outputId: string
  outputIndex: number
  displayIndex: number
  artifact: ImageArtifactPublicDto
  previewUrl: string
  alt: string
  revisedPrompt?: string
  actionsDisabled: boolean
}>

export type MissingImageTaskOutput = Readonly<{
  kind: 'missing'
  displayIndex: number
  key: string
  artifactId: string
  label: string
}>

export type ImageTaskOutputPresentation = AvailableImageTaskOutput | MissingImageTaskOutput

export type ImageTaskPresentation = Readonly<{
  taskId: string
  status: ImageTaskStatus
  statusLabel: string
  prompt: string
  active: boolean
  canCancel: boolean
  canUsePromptAgain: boolean
  canEditPromptAndResend: boolean
  outputs: readonly ImageTaskOutputPresentation[]
  partialMessage?: string
  emptyMessage?: string
  errorMessage?: string
}>

export const isControlledImageArtifact = (artifact: ImageArtifactPublicDto): boolean =>
  artifact.fileUrl === `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}`

const compareArtifacts = (left: ImageArtifactPublicDto, right: ImageArtifactPublicDto): number => {
  const outputIndexDifference = left.outputIndex - right.outputIndex
  if (outputIndexDifference !== 0) return outputIndexDifference

  const outputIdDifference = left.outputId < right.outputId ? -1 : left.outputId > right.outputId ? 1 : 0
  return outputIdDifference !== 0 ? outputIdDifference : left.id < right.id ? -1 : left.id > right.id ? 1 : 0
}

const copyPublicArtifact = (artifact: ImageArtifactPublicDto): ImageArtifactPublicDto => ({
  id: artifact.id,
  taskId: artifact.taskId,
  outputId: artifact.outputId,
  outputIndex: artifact.outputIndex,
  fileUrl: artifact.fileUrl,
  mimeType: artifact.mimeType,
  ...(artifact.width !== undefined ? { width: artifact.width } : {}),
  ...(artifact.height !== undefined ? { height: artifact.height } : {}),
  sizeBytes: artifact.sizeBytes,
  source: artifact.source,
  ...(artifact.revisedPrompt !== undefined ? { revisedPrompt: artifact.revisedPrompt } : {}),
  promotions: artifact.promotions.map((promotion) => ({
    targetKind: promotion.targetKind,
    status: promotion.status,
    updatedAt: promotion.updatedAt,
    ...(promotion.userMessage !== undefined ? { userMessage: promotion.userMessage } : {}),
  })),
  createdAt: artifact.createdAt,
})

export const presentImageTask = (
  task: ImageTask,
  artifacts: readonly ImageArtifactPublicDto[],
  language: InterfaceLanguage,
): ImageTaskPresentation => {
  const copy = getCopy(language).generate.image
  const active = task.status === 'queued' || task.status === 'running'
  const taskArtifacts = artifacts
    .filter((artifact) => artifact.taskId === task.id)
    .slice()
    .sort(compareArtifacts)
  const suppliedArtifactIds = new Set(taskArtifacts.map((artifact) => artifact.id))
  const outputs: ImageTaskOutputPresentation[] = taskArtifacts.map((artifact) => {
    if (!isControlledImageArtifact(artifact)) {
      return {
        kind: 'missing',
        displayIndex: artifact.outputIndex + 1,
        key: `unsafe:${artifact.outputId}`,
        artifactId: artifact.id,
        label: copy.missingArtifact,
      }
    }

    const displayIndex = artifact.outputIndex + 1
    return {
      kind: 'available',
      key: artifact.outputId,
      outputId: artifact.outputId,
      outputIndex: artifact.outputIndex,
      displayIndex,
      artifact: copyPublicArtifact(artifact),
      previewUrl: artifact.fileUrl,
      alt: formatMessage(copy.outputAlt, {
        index: formatNumber(displayIndex, language),
      }),
      ...(artifact.revisedPrompt !== undefined ? { revisedPrompt: artifact.revisedPrompt } : {}),
      actionsDisabled: active,
    }
  })

  for (const [index, artifactId] of (task.result?.artifactIds ?? []).entries()) {
    if (suppliedArtifactIds.has(artifactId)) continue
    outputs.push({
      kind: 'missing',
      displayIndex: index + 1,
      key: `missing:${artifactId}`,
      artifactId,
      label: copy.missingArtifact,
    })
  }

  outputs.sort((left, right) => left.displayIndex - right.displayIndex)

  const availableCount = outputs.filter((output) => output.kind === 'available').length
  const failedOutputCount =
    Number.isFinite(task.result?.failedOutputCount) &&
    Number.isInteger(task.result?.failedOutputCount) &&
    (task.result?.failedOutputCount ?? 0) >= 0
      ? (task.result?.failedOutputCount ?? 0)
      : 0
  const partial =
    availableCount > 0 && (task.status === 'failed' || task.status === 'cancelled' || failedOutputCount > 0)
  const errorMessage =
    (task.status === 'failed' || task.status === 'submission_unknown') &&
    task.error &&
    (task.error.code !== undefined || (typeof task.error.message === 'string' && task.error.message.trim().length > 0))
      ? imageFailureMessage(task.error, language)
      : undefined

  return {
    taskId: task.id,
    status: task.status,
    statusLabel: copy.status[task.status],
    prompt: task.request.prompt,
    active,
    canCancel: active,
    canUsePromptAgain: task.status === 'succeeded',
    canEditPromptAndResend: task.status === 'failed',
    outputs,
    ...(partial
      ? {
          partialMessage: formatMessage(copy.partialOutputs, {
            count: formatNumber(availableCount, language),
            failedCount: formatNumber(failedOutputCount, language),
          }),
        }
      : {}),
    ...(outputs.length === 0 ? { emptyMessage: active ? copy.activeEmpty : copy.terminalEmpty } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  }
}

export const imageDownloadFeedback = (result: DownloadImageArtifactResult, language: InterfaceLanguage): string =>
  result.cancelled
    ? getCopy(language).generate.image.downloadCancelled
    : getCopy(language).generate.image.downloadSucceeded
