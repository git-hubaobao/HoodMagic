import type { InterfaceLanguage, UsageRecord } from '@hoodmagic/storage'
import { canCancelVideoTask, type VideoTask } from '@hoodmagic/video-core'
import { Copy, Download, Trash2, XCircle } from 'lucide-react'
import type { JSX } from 'react'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { StatusBadge } from '../components/StatusBadge'
import {
  formatDateTime,
  formatMessage,
  formatNumber,
  type getCopy,
  providerLabel,
  rendererTaskFailureDetail,
} from '../i18n'
import type { TaskHistoryRunAction, TaskHistoryViewProps } from './TaskHistoryViewContracts'
import {
  formatTaskHistoryDuration,
  isTaskHistoryModelRetired,
  resolveTaskHistoryProviderName,
} from './taskHistorySupport'

type TaskHistoryVideoRowProps = Readonly<{
  task: VideoTask
  usageRecord: UsageRecord | undefined
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  language: InterfaceLanguage
  copy: ReturnType<typeof getCopy>['tasks']
  localSaveCopy: ReturnType<typeof getCopy>['generate']
  onCopy: TaskHistoryViewProps['onCopy']
  onDownloadTask: TaskHistoryViewProps['onDownloadTask']
  onCancelTask: TaskHistoryViewProps['onCancelTask']
  onDeleteTask: TaskHistoryViewProps['onDeleteTask']
  run: TaskHistoryRunAction
}>

export function TaskHistoryVideoRow({
  task,
  usageRecord,
  providerRuntimeCatalog,
  language,
  copy,
  localSaveCopy,
  onCopy,
  onDownloadTask,
  onCancelTask,
  onDeleteTask,
  run,
}: TaskHistoryVideoRowProps): JSX.Element {
  const videoResultUrl = task.localFileUrl ?? task.videoUrl
  const videoUsage = usageRecord?.mediaKind === 'video' ? usageRecord : undefined
  const modelName = videoUsage ? videoUsage.upstreamModelSnapshot : (task.upstreamModel ?? task.model)
  const providerName = resolveTaskHistoryProviderName(providerRuntimeCatalog, {
    providerProfileIds: [task.providerProfileId, videoUsage?.providerProfileId],
    modelConfigIds: [task.modelConfigId, videoUsage?.modelConfigId],
    providerNameSnapshot: videoUsage?.providerNameSnapshot,
    fallbackName: providerLabel(task.provider, language),
  })
  const endedAt = videoUsage
    ? (videoUsage.completedAt ?? task.completedAt ?? task.updatedAt)
    : (task.completedAt ?? task.updatedAt)
  const failed = ['failed', 'expired', 'unknown'].includes(task.status)
  const retiredModel = isTaskHistoryModelRetired(
    providerRuntimeCatalog,
    task.modelConfigId ?? videoUsage?.modelConfigId,
  )
  const failureDetail = retiredModel ? 'model_protocol_retired' : rendererTaskFailureDetail(task.error, language)
  const result =
    task.status === 'succeeded'
      ? formatMessage(copy.videoOutputs, { count: formatNumber(1, language) })
      : task.status === 'cancelled'
        ? copy.cancelledResult
        : failed
          ? formatMessage(copy.generationFailed, { error: failureDetail })
          : copy.generatingResult

  return (
    <tr className="task-table-row" key={`video:${task.id}`}>
      <td className="task-status-cell">
        <strong className="task-media-kind">{copy.mediaKind.video}</strong>
        <StatusBadge language={language} status={task.status} />
      </td>
      <td className="task-model-cell">
        <strong title={providerName}>{providerName}</strong>
        <small title={modelName}>{modelName}</small>
      </td>
      <td className="task-time-cell">
        <span>{formatDateTime(task.createdAt, language)}</span>
        <small>{formatTaskHistoryDuration(task.createdAt, endedAt, language, copy.durationSeconds)}</small>
      </td>
      <td className="result-cell">
        <span className={failed || task.status === 'cancelled' ? 'error-line' : 'task-result-summary'} title={result}>
          {result}
        </span>
      </td>
      <td aria-label={copy.actions} className="row-actions task-row-actions">
        <button
          className="icon-button"
          disabled={!videoResultUrl}
          onClick={() => void run(() => onCopy(videoResultUrl ?? '', copy.copiedLink))}
          title={copy.copyVideo}
          type="button"
        >
          <Copy size={14} />
        </button>
        <button
          className="icon-button"
          disabled={!task.videoUrl && !task.localFilePath}
          onClick={() => void run(() => onDownloadTask(task.id), 'download')}
          title={task.localSaveStatus === 'failed' ? localSaveCopy.retryLocalSave : copy.downloadVideo}
          type="button"
        >
          <Download size={14} />
        </button>
        <button
          className="icon-button"
          disabled={!canCancelVideoTask(task)}
          onClick={() => void run(() => onCancelTask(task.id))}
          title={copy.cancelTask}
          type="button"
        >
          <XCircle size={14} />
        </button>
        <button
          className="icon-button danger-icon"
          onClick={() => void run(() => onDeleteTask(task.id))}
          title={copy.deleteLocal}
          type="button"
        >
          <Trash2 size={14} />
        </button>
      </td>
    </tr>
  )
}
