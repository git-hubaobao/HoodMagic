import type { UsageRecord } from '@hoodmagic/storage'
import { Download, RefreshCw, Trash2, XCircle } from 'lucide-react'
import type { JSX } from 'react'
import { buildGenerationHistoryRows } from '../generation/historyViewModel'
import {
  formatDateTime,
  formatMessage,
  formatNumber,
  getCopy,
  rendererErrorMessage,
  rendererTaskFailureDetail,
} from '../i18n'
import { isControlledImageArtifact, presentImageTask } from '../image/imageTaskPresentation'
import { TaskHistoryGenerationRunRow } from './TaskHistoryGenerationRunRow'
import { TaskHistoryVideoRow } from './TaskHistoryVideoRow'
import type { TaskHistoryRunAction, TaskHistoryViewProps } from './TaskHistoryViewContracts'
import {
  createTaskHistoryImageActionController,
  formatTaskHistoryDuration,
  isTaskHistoryModelRetired,
  resolveTaskHistoryProviderName,
} from './taskHistorySupport'

export type { TaskHistoryImageActionController } from './taskHistorySupport'
export { createTaskHistoryImageActionController } from './taskHistorySupport'

const emptyProviderRuntimeCatalog = {
  schemaVersion: 1 as const,
  models: [],
  retiredModels: [],
  defaults: {},
}

export function TaskHistoryView({
  tasks,
  imageTasks,
  imageArtifacts,
  generationRuns = [],
  generationArtifacts = [],
  usageRecords = [],
  providerRuntimeCatalog,
  language,
  onRefreshTasks,
  onCopy,
  onDownloadTask,
  onCancelTask,
  onDeleteTask,
  onDownloadImageArtifact,
  onCancelImageTask,
  onDeleteImageTask,
  onCancelGenerationRun,
  onReconcileGenerationRun,
  onToast,
  onError,
}: TaskHistoryViewProps): JSX.Element {
  const runtimeCatalog = providerRuntimeCatalog ?? emptyProviderRuntimeCatalog
  const t = getCopy(language).tasks
  const imageCopy = getCopy(language).generate.image
  const videoLocalSaveCopy = getCopy(language).generate
  const rows = buildGenerationHistoryRows(tasks, imageTasks, imageArtifacts, generationRuns, generationArtifacts)
  const usageByTaskId = new Map<string, UsageRecord>()
  for (const record of usageRecords) {
    if (!usageByTaskId.has(record.taskId)) {
      usageByTaskId.set(record.taskId, record)
    }
  }
  const imageActions = createTaskHistoryImageActionController({
    language,
    onDownloadImageArtifact,
    onCancelImageTask,
    onDeleteImageTask,
    onToast,
    onError,
  })
  const run: TaskHistoryRunAction = async (action, context = 'tasks.operation') => {
    try {
      await action()
    } catch (error) {
      console.warn('[task-history] operation failed', error)
      onError(rendererErrorMessage(error, language, context))
    }
  }
  return (
    <section className="page-panel task-history-page">
      <div className="panel-heading">
        <h2>{t.listTitle}</h2>
        <button className="icon-button" onClick={() => void run(onRefreshTasks)} title={t.refresh} type="button">
          <RefreshCw size={15} />
        </button>
      </div>
      {rows.length === 0 ? (
        <output className="empty-card">
          <strong>{t.empty}</strong>
        </output>
      ) : (
        <table aria-label={t.listTitle} className="task-table">
          <thead>
            <tr className="task-table-head">
              <th scope="col">{t.status}</th>
              <th scope="col">{t.model}</th>
              <th scope="col">{t.time}</th>
              <th scope="col">{t.resultOrError}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const usageRecord =
                (row.kind === 'video_v2' || row.kind === 'audio_v2')
                  ? undefined
                  : row.kind === 'image_v2'
                    ? row.imageTask
                      ? usageByTaskId.get(row.imageTask.id)
                      : undefined
                    : usageByTaskId.get(row.task.id)

              if ((row.kind === 'video_v2' || row.kind === 'audio_v2') || row.kind === 'image_v2') {
                return TaskHistoryGenerationRunRow({
                  artifacts: row.artifacts,
                  copy: t,
                  imageDownloadLabel: imageCopy.download,
                  ...(row.kind === 'image_v2'
                    ? {
                        ...(row.imageTask ? { imageTask: row.imageTask } : {}),
                        imageTaskArtifacts: row.imageTaskArtifacts,
                        ...(usageRecord?.mediaKind === 'image' ? { imageUsageRecord: usageRecord } : {}),
                      }
                    : {}),
                  language,
                  onCancelGenerationRun,
                  onCopy,
                  onDownloadImageArtifact: imageActions.download,
                  onReconcileGenerationRun,
                  providerRuntimeCatalog: runtimeCatalog,
                  runAction: run,
                  runRecord: row.run,
                })
              }

              if (row.kind === 'video') {
                return TaskHistoryVideoRow({
                  copy: t,
                  language,
                  localSaveCopy: videoLocalSaveCopy,
                  onCancelTask,
                  onCopy,
                  onDeleteTask,
                  onDownloadTask,
                  providerRuntimeCatalog: runtimeCatalog,
                  run,
                  task: row.task,
                  usageRecord,
                })
              }

              const task = row.task
              const presentation = presentImageTask(task, row.artifacts, language)
              const imageUsage = usageRecord?.mediaKind === 'image' ? usageRecord : undefined
              const modelName = imageUsage ? imageUsage.upstreamModelSnapshot : task.request.upstreamModelSnapshot
              const providerName = resolveTaskHistoryProviderName(runtimeCatalog, {
                providerProfileIds: [task.request.providerProfileId, imageUsage?.providerProfileId],
                modelConfigIds: [task.request.modelConfigId, imageUsage?.modelConfigId],
                providerNameSnapshot: imageUsage?.providerNameSnapshot,
                fallbackName: t.unknownProvider,
              })
              const endedAt = imageUsage
                ? (imageUsage.completedAt ?? task.finishedAt ?? task.updatedAt)
                : (task.finishedAt ?? task.updatedAt)
              const availableCount = presentation.outputs.filter((output) => output.kind === 'available').length
              const failed = task.status === 'failed'
              const retiredModel = isTaskHistoryModelRetired(
                runtimeCatalog,
                task.request.modelConfigId ?? imageUsage?.modelConfigId,
              )
              const failureDetail = retiredModel
                ? 'model_protocol_retired'
                : rendererTaskFailureDetail(task.error, language)
              const result =
                task.status === 'succeeded'
                  ? formatMessage(t.imageOutputs, {
                      count: formatNumber(availableCount, language),
                    })
                  : task.status === 'cancelled'
                    ? t.cancelledResult
                    : failed
                      ? formatMessage(t.generationFailed, {
                          error: failureDetail,
                        })
                      : t.generatingResult

              return (
                <tr className="task-table-row" key={`image:${task.id}`}>
                  <td className="task-status-cell">
                    <strong className="task-media-kind">{t.mediaKind.image}</strong>
                    <span className={`status-badge status-${presentation.status}`}>{presentation.statusLabel}</span>
                  </td>
                  <td className="task-model-cell">
                    <strong title={providerName}>{providerName}</strong>
                    <small title={modelName}>{modelName}</small>
                  </td>
                  <td className="task-time-cell">
                    <span>{formatDateTime(task.createdAt, language)}</span>
                    <small>{formatTaskHistoryDuration(task.createdAt, endedAt, language, t.durationSeconds)}</small>
                  </td>
                  <td className="result-cell">
                    <span
                      className={failed || task.status === 'cancelled' ? 'error-line' : 'task-result-summary'}
                      title={result}
                    >
                      {result}
                    </span>
                  </td>
                  <td aria-label={t.actions} className="row-actions task-row-actions">
                    {row.artifacts.map((artifact) =>
                      isControlledImageArtifact(artifact) ? (
                        <button
                          className="icon-button"
                          disabled={presentation.active}
                          key={`download:${artifact.id}`}
                          onClick={() => void imageActions.download(artifact.id)}
                          title={imageCopy.download}
                          type="button"
                        >
                          <Download size={14} />
                        </button>
                      ) : null,
                    )}
                    <button
                      className="icon-button"
                      disabled={!presentation.canCancel}
                      onClick={() => void imageActions.cancel(task.id)}
                      title={imageCopy.cancel}
                      type="button"
                    >
                      <XCircle size={14} />
                    </button>
                    <button
                      className="icon-button danger-icon"
                      onClick={() => void imageActions.delete(task.id)}
                      title={t.deleteLocal}
                      type="button"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
