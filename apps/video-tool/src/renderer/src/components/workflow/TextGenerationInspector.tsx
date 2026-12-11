import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { Copy, RefreshCw, Square } from 'lucide-react'
import type { JSX } from 'react'

import type { TextGenerationNodeViewDto } from '../../../../shared/video'
import { formatDate, formatNumber, generationRunStatusLabel, getCopy } from '../../i18n'
import type { CanvasInspectorLanguage } from './canvasInspectorTypes'
import { GenerationRunDetails } from './GenerationRunDetails'
import { generationResultComparisonEntries, ResultComparisonPanel } from './ResultComparisonPanel'
import { textNodeRunPresentation } from './textNodeRunPresentation'

type TextGenerationInspectorProps = Readonly<{
  language: CanvasInspectorLanguage
  view: TextGenerationNodeViewDto
  disabled: boolean
  onCancel(runId: string): void
  onRetry(runId: string): void
  onRecover?(runId: string): void
  onCopy(): void
  onPin(runId: string, artifactId: string): void
  onResumeAuto(): void
}>

const retryable = new Set(['cancelled', 'failed', 'interrupted'])

const artifactFor = (artifacts: readonly GenerationArtifact[], run: GenerationRun): GenerationArtifact | undefined =>
  artifacts.find((artifact) => artifact.runId === run.id && artifact.isPrimary) ??
  artifacts.find((artifact) => artifact.runId === run.id)

export const TextGenerationInspector = ({
  language,
  view,
  disabled,
  onCancel,
  onRetry,
  onRecover,
  onCopy,
  onPin,
  onResumeAuto,
}: TextGenerationInspectorProps): JSX.Element => {
  const copy = getCopy(language).inspector
  const canvasCopy = getCopy(language).canvas
  const common = getCopy(language).common
  const selectedRun = view.selection?.runId ? view.runs.find((run) => run.id === view.selection?.runId) : undefined
  const selectedArtifact = selectedRun ? artifactFor(view.artifacts, selectedRun) : undefined
  const comparisonEntries = generationResultComparisonEntries({
    artifacts: view.artifacts,
    language,
    mediaKind: 'text',
    previewLabel: copy.output,
    runs: view.runs,
  })
  return (
    <>
      <section className="workflow-inspector-section">
        <h3>{copy.outputSelection}</h3>
        {view.stale ? <output>{canvasCopy.modifiedTitle}</output> : null}
        <p>{view.selection?.policy === 'pinned' ? copy.selectionPinned : copy.selectionAutomatic}</p>
        {view.selection?.hasNewerVersion ? <p>{copy.selectionNewerVersion}</p> : null}
        {view.activeText ? (
          <>
            <pre className="workflow-text-inspector-output">{view.activeText}</pre>
            <button disabled={disabled} onClick={onCopy} type="button">
              <Copy aria-hidden="true" size={13} /> {common.copy}
            </button>
          </>
        ) : (
          <p>{copy.noSelectableOutput}</p>
        )}
        {view.selection?.policy === 'pinned' ? (
          <button disabled={disabled} onClick={onResumeAuto} type="button">
            {copy.selectionAutomatic}
          </button>
        ) : null}
      </section>
      <ResultComparisonPanel entries={comparisonEntries} language={language} unavailableLabel={common.unavailable} />
      <section className="workflow-inspector-section">
        <h3>{copy.runHistory}</h3>
        {view.runs.length === 0 ? <p>{copy.noVersions}</p> : null}
        <ol className="workflow-run-history-list">
          {view.runs.map((run, index) => {
            const artifact = artifactFor(view.artifacts, run)
            const isSelected = selectedArtifact?.id === artifact?.id
            return (
              <li data-selected={isSelected ? 'true' : 'false'} key={run.id}>
                <strong>{`${copy.versionNumber.replace('{count}', formatNumber(view.runs.length - index, language))} · ${generationRunStatusLabel(run.status, language)}`}</strong>
                <time>{formatDate(run.acceptedAt, language)}</time>
                {run.status === 'submission_unknown' ? <p role="status">{language === 'zh'
                  ? '提交结果待确认。请先核对供应商任务记录；结束本地等待无法确认供应商已取消或未计费。'
                  : 'Submission awaiting confirmation. Check provider task history; ending local waiting does not confirm upstream cancellation or charging.'}</p> : null}
                <GenerationRunDetails artifacts={view.artifacts} language={language} run={run} />
                {run.error ? <output>{`${run.error.code}: ${run.error.message}`}</output> : null}
                <div role="toolbar">
                  {textNodeRunPresentation([run]).canCancel ? (
                    <button disabled={disabled} onClick={() => onCancel(run.id)} type="button">
                      <Square aria-hidden="true" size={12} /> {language === 'zh' ? '停止本地等待' : 'Stop local waiting'}
                    </button>
                  ) : null}
                  {run.execution?.canRecoverLocal && onRecover ? <button disabled={disabled} onClick={() => onRecover(run.id)} type="button">
                    {language === 'zh' ? '恢复结果保存' : 'Recover result saving'}
                  </button> : null}
                  {retryable.has(run.status) && !run.execution?.canRecoverLocal && run.error?.recoveryAvailable !== true ? (
                    <button disabled={disabled} onClick={() => onRetry(run.id)} type="button"
                      title={language === 'zh' ? '使用此历史版本保存的模型、连接和素材重试' : 'Retry with this historical model, connection and materials'}>
                      <RefreshCw aria-hidden="true" size={13} /> {copy.retry}
                    </button>
                  ) : null}
                  {artifact && !isSelected ? (
                    <button disabled={disabled} onClick={() => onPin(run.id, artifact.id)} type="button">
                      {copy.pinVersion}
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ol>
      </section>
    </>
  )
}
