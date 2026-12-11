import type { JSX } from 'react'
import { formatNumber, getCopy } from '../../i18n'
import type { CanvasInspectorSectionProps } from './canvasInspectorTypes'

export const DiagnosticsPanel = ({ language, node, runs, actionInvoker }: CanvasInspectorSectionProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const latestError = [...runs]
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .find((run) => run.error)?.error
  const visibleError = actionInvoker.error ?? latestError
  return (
    <section className="workflow-inspector-section">
      <h3>{copy.diagnostics}</h3>
      <dl className="workflow-inspector-diagnostics">
        <div>
          <dt>{copy.nodeId}</dt>
          <dd>{node.id}</dd>
        </div>
        <div>
          <dt>{copy.runs}</dt>
          <dd>{formatNumber(runs.length, language)}</dd>
        </div>
      </dl>
      {visibleError ? (
        <div className="workflow-run-error" role="alert">
          <strong>{visibleError.code ?? copy.error}</strong>
          <p>{visibleError.message}</p>
        </div>
      ) : (
        <p>{copy.noRecordedErrors}</p>
      )}
    </section>
  )
}
