import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { Download, ExternalLink, RotateCcw, Square } from 'lucide-react'
import type { JSX } from 'react'
import { formatDateTime, formatMessage, formatNumber, getCopy, workflowRunStatusLabel } from '../../i18n'
import { WORKFLOW_CAPACITY } from '../../workflow/workflowCapacity'
import { type CanvasInspectorSectionProps, getRunArtifactId } from './canvasInspectorTypes'

const terminal = new Set<WorkflowNodeRun['status']>(['succeeded', 'failed', 'cancelled', 'expired', 'interrupted'])

export const RunHistoryPanel = ({
  language,
  workflow,
  node,
  runs,
  disabled,
  actions,
  getRetryDisabledReason,
  actionInvoker,
}: CanvasInspectorSectionProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const ordered = [...runs].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt) || right.id.localeCompare(left.id),
  )
  const canCreateResult = WORKFLOW_CAPACITY.has(workflow, { nodes: 1 })
  return (
    <section className="workflow-inspector-section">
      <div className="workflow-section-heading">
        <h3>{copy.runHistory}</h3>
        <span>{formatNumber(ordered.length, language)}</span>
      </div>
      {ordered.length === 0 ? (
        <p>{copy.noVersions}</p>
      ) : (
        <ol className="workflow-version-list">
          {ordered.map((run, index) => {
            const retryReason = getRetryDisabledReason(run)
            const artifactId = getRunArtifactId(run)
            const outputId = run.mediaKind === 'image' ? run.output?.artifacts[0]?.source.outputId : undefined
            const retryKey = `retry:${run.id}`
            const cancelKey = `cancel:${run.id}`
            const downloadKey = `download:${artifactId ?? run.id}`
            const resultKey = `result:${run.id}:${outputId ?? ''}`
            const resultDisabled =
              disabled ||
              !canCreateResult ||
              run.status !== 'succeeded' ||
              !run.output ||
              actionInvoker.isPending(resultKey)
            return (
              <li className="workflow-version-card" key={run.id}>
                <header className="workflow-version-card-header">
                  <strong>
                    {formatMessage(copy.versionNumber, {
                      count: formatNumber(ordered.length - index, language),
                    })}
                  </strong>
                  <span>{workflowRunStatusLabel(run.status, language)}</span>
                </header>
                <small>{formatDateTime(run.createdAt, language)}</small>
                <div className="workflow-inspector-actions">
                  <button
                    aria-busy={actionInvoker.isPending(retryKey)}
                    disabled={disabled || Boolean(retryReason) || actionInvoker.isPending(retryKey)}
                    onClick={() => void actionInvoker.invoke(retryKey, () => actions.retry(run.id))}
                    title={retryReason}
                    type="button"
                  >
                    <RotateCcw aria-hidden="true" size={14} />
                    {copy.retry}
                  </button>
                  {!terminal.has(run.status) ? (
                    <button
                      aria-busy={actionInvoker.isPending(cancelKey)}
                      disabled={disabled || actionInvoker.isPending(cancelKey)}
                      onClick={() => void actionInvoker.invoke(cancelKey, () => actions.cancel(run.id))}
                      type="button"
                    >
                      <Square aria-hidden="true" size={13} />
                      {copy.cancel}
                    </button>
                  ) : null}
                  <button
                    aria-busy={actionInvoker.isPending(downloadKey)}
                    disabled={run.status !== 'succeeded' || !artifactId || actionInvoker.isPending(downloadKey)}
                    onClick={() => {
                      if (!artifactId) return
                      void actionInvoker.invoke(downloadKey, () => actions.downloadArtifact(artifactId))
                    }}
                    type="button"
                  >
                    <Download aria-hidden="true" size={14} />
                    {copy.download}
                  </button>
                  <button
                    aria-busy={actionInvoker.isPending(resultKey)}
                    aria-disabled={resultDisabled}
                    disabled={resultDisabled}
                    onClick={() =>
                      void actionInvoker.invoke(resultKey, () =>
                        actions.createResultNode({
                          nodeId: node.id,
                          runId: run.id,
                          ...(outputId ? { outputId } : {}),
                        }),
                      )
                    }
                    type="button"
                  >
                    <ExternalLink aria-hidden="true" size={14} />
                    {copy.resultNode}
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
