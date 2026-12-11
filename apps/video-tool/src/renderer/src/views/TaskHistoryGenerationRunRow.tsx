import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto, ImageTask } from '@hoodmagic/image-core'
import type { InterfaceLanguage, UsageRecord } from '@hoodmagic/storage'
import { Copy, Download, RefreshCw, XCircle } from 'lucide-react'
import type { JSX } from 'react'

import { audioErrorMessage } from '../i18n/audioErrors'
import { audioRecoveryLabel, isAudioResultRecoverable } from '../i18n/audioRecovery'
import { GenerationRunDetails } from '../components/workflow/GenerationRunDetails'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import {
  formatDateTime,
  formatMessage,
  formatNumber,
  generationRunStatusLabel,
  type getCopy,
  providerLabel,
} from '../i18n'
import { isControlledImageArtifact } from '../image/imageTaskPresentation'
import { isVideoProviderResultRecheckEligible } from '../workflow/videoGenerationState'
import type { TaskHistoryRunAction, TaskHistoryViewProps } from './TaskHistoryViewContracts'
import {
  formatTaskHistoryDuration,
  isTaskHistoryModelRetired,
  resolveTaskHistoryProviderName,
} from './taskHistorySupport'

type TaskHistoryGenerationRunRowProps = Readonly<{
  runRecord: GenerationRun
  artifacts: readonly GenerationArtifact[]
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  language: InterfaceLanguage
  copy: ReturnType<typeof getCopy>['tasks']
  onCopy: TaskHistoryViewProps['onCopy']
  onCancelGenerationRun: TaskHistoryViewProps['onCancelGenerationRun']
  onReconcileGenerationRun: TaskHistoryViewProps['onReconcileGenerationRun']
  runAction: TaskHistoryRunAction
  imageTask?: ImageTask
  imageTaskArtifacts?: readonly ImageArtifactPublicDto[]
  imageUsageRecord?: Extract<UsageRecord, { mediaKind: 'image' }>
  imageDownloadLabel: string
  onDownloadImageArtifact: (artifactId: string) => Promise<void>
}>

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined

const scalar = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : undefined

const artifactUrl = (artifact: GenerationArtifact | undefined): string | undefined => {
  if (!artifact || artifact.availability !== 'available') return undefined
  return artifact.locator.kind === 'controlled_local' || artifact.locator.kind === 'remote_reference'
    ? artifact.locator.url
    : undefined
}

const terminalStatuses = new Set<GenerationRun['status']>(['cancelled', 'failed', 'interrupted', 'succeeded'])

export function TaskHistoryGenerationRunRow({
  runRecord,
  artifacts,
  providerRuntimeCatalog,
  language,
  copy,
  onCopy,
  onCancelGenerationRun,
  onReconcileGenerationRun,
  runAction,
  imageTask,
  imageTaskArtifacts = [],
  imageUsageRecord,
  imageDownloadLabel,
  onDownloadImageArtifact,
}: TaskHistoryGenerationRunRowProps): JSX.Element {
  const configuration = record(runRecord.configurationSnapshot) ?? {}
  const modelConfigId = scalar(configuration.modelConfigId) ?? imageTask?.request.modelConfigId
  const configuredModel = providerRuntimeCatalog.models.find((model) => model.modelConfigId === modelConfigId)
  const modelName =
    scalar(configuration.upstreamModel) ??
    scalar(configuration.model) ??
    imageUsageRecord?.upstreamModelSnapshot ??
    imageTask?.request.upstreamModelSnapshot ??
    configuredModel?.display.modelLabel ??
    '-'
  const providerIdentity = runRecord.providerBinding?.provider
  const providerName = resolveTaskHistoryProviderName(providerRuntimeCatalog, {
    providerProfileIds: [
      providerIdentity,
      scalar(configuration.providerId),
      scalar(configuration.providerProfileId),
      imageTask?.request.providerProfileId,
      imageUsageRecord?.providerProfileId,
    ],
    modelConfigIds: [modelConfigId, imageUsageRecord?.modelConfigId],
    providerNameSnapshot: imageUsageRecord?.providerNameSnapshot,
    fallbackName: providerIdentity ? providerLabel(providerIdentity, language) : copy.unknownProvider,
  })
  const availableArtifacts = artifacts.filter((artifact) => artifact.availability === 'available')
  const resultUrl =
    runRecord.mediaKind === 'video'
      ? artifactUrl(availableArtifacts.find((artifact) => artifact.isPrimary) ?? availableArtifacts[0])
      : undefined
  const failed = runRecord.status === 'failed' || runRecord.status === 'interrupted'
  const retiredModel = isTaskHistoryModelRetired(providerRuntimeCatalog, modelConfigId)
  const result =
    runRecord.status === 'succeeded'
      ? runRecord.mediaKind === 'audio' ? (language === 'zh' ? `已保存 ${availableArtifacts.length} 个音频` : `${availableArtifacts.length} audio result(s) saved`) : formatMessage(runRecord.mediaKind === 'image' ? copy.imageOutputs : copy.videoOutputs, {
          count: formatNumber(availableArtifacts.length, language),
        })
      : runRecord.status === 'cancelled'
        ? copy.cancelledResult
        : failed
          ? formatMessage(copy.generationFailed, {
              error: retiredModel ? 'model_protocol_retired' : runRecord.mediaKind === 'audio' ? audioErrorMessage(runRecord.error, language, true)! : (runRecord.error?.message ?? copy.unknownFailure),
            })
          : copy.generatingResult
  const endedAt = runRecord.completedAt ?? runRecord.updatedAt

  return (
    <tr className="task-table-row" key={`${runRecord.mediaKind}-v2:${runRecord.id}`}>
      <td className="task-status-cell">
        <strong className="task-media-kind">
          {runRecord.mediaKind === 'audio' ? (language === 'zh' ? '音频' : 'Audio') : copy.mediaKind[runRecord.mediaKind === 'image' ? 'image' : 'video']}
        </strong>
        <span className={`status-badge status-${runRecord.status}`}>
          {generationRunStatusLabel(runRecord.status, language)}
        </span>
      </td>
      <td className="task-model-cell">
        <strong title={providerName}>{providerName}</strong>
        <small title={modelName}>{modelName}</small>
      </td>
      <td className="task-time-cell">
        <span>{formatDateTime(runRecord.acceptedAt, language)}</span>
        <small>{formatTaskHistoryDuration(runRecord.acceptedAt, endedAt, language, copy.durationSeconds)}</small>
      </td>
      <td className="result-cell">
        <span
          className={failed || runRecord.status === 'cancelled' ? 'error-line' : 'task-result-summary'}
          title={result}
        >
          {result}
        </span>
        {runRecord.mediaKind === 'audio' && runRecord.error ? <details>
          <summary>{language === 'zh' ? '查看诊断' : 'View diagnostics'}</summary>
          <GenerationRunDetails artifacts={artifacts} language={language} run={runRecord} />
        </details> : null}
      </td>
      <td aria-label={copy.actions} className="row-actions task-row-actions">
        {(isAudioResultRecoverable(runRecord) || isVideoProviderResultRecheckEligible(runRecord)) && !retiredModel ? (
          <button
            className="icon-button"
            disabled={!onReconcileGenerationRun}
            onClick={() =>
              void runAction(() =>
                onReconcileGenerationRun ? onReconcileGenerationRun(runRecord.id, runRecord.mediaKind) : Promise.resolve(),
              )
            }
            title={isAudioResultRecoverable(runRecord) ? audioRecoveryLabel(runRecord, language) : copy.reconcileResult}
            type="button"
          >
            <RefreshCw size={14} />
          </button>
        ) : null}
        {runRecord.mediaKind === 'video' ? (
          <button
            className="icon-button"
            disabled={!resultUrl}
            onClick={() => void runAction(() => onCopy(resultUrl ?? '', copy.copiedLink))}
            title={copy.copyVideo}
            type="button"
          >
            <Copy size={14} />
          </button>
        ) : null}
        {runRecord.mediaKind === 'image'
          ? imageTaskArtifacts.map((artifact) =>
              isControlledImageArtifact(artifact) ? (
                <button
                  className="icon-button"
                  key={`download:${artifact.id}`}
                  onClick={() => void onDownloadImageArtifact(artifact.id)}
                  title={imageDownloadLabel}
                  type="button"
                >
                  <Download size={14} />
                </button>
              ) : null,
            )
          : null}
        <button
          className="icon-button"
          disabled={terminalStatuses.has(runRecord.status) || !onCancelGenerationRun}
          onClick={() =>
            void runAction(() => (onCancelGenerationRun ? onCancelGenerationRun(runRecord.id, runRecord.mediaKind) : Promise.resolve()))
          }
          title={copy.cancelTask}
          type="button"
        >
          <XCircle size={14} />
        </button>
      </td>
    </tr>
  )
}
