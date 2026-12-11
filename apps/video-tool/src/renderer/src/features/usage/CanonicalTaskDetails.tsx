import type {
  CanonicalTaskTarget,
  CanonicalTaskDetails as Details,
} from '../../../../shared/usage/canonicalTaskDetails'
import { formatDateTime } from '../../i18n'
import { audioErrorMessage } from '../../i18n/audioErrors'
import { taskHistoryCopy } from '../../i18n/features/taskHistory'
import { historyOutputFacts } from '../../views/TaskHistoryReadModel'
import { usageStatusLabel } from './usagePresentation'
import './canonicalTaskDetails.css'

export function CanonicalTaskDetails({
  details,
  language,
  onSelectAttempt,
}: Readonly<{
  details: Details
  language: 'zh' | 'en'
  onSelectAttempt(target: CanonicalTaskTarget): void
}>) {
  const c = taskHistoryCopy(language),
    { record } = details
  const errorMessage = record.mediaKind === 'audio' ? audioErrorMessage(details.error, language, true) : undefined
  const states = {
    saved: c.saved,
    missing: c.missing,
    unavailable: c.unavailable,
    pending: c.pending,
    save_failed: c.saveFailed,
  }
  return (
    <section className="canonical-task-details" aria-label={c.details} data-task-details-attempt={record.attemptId}>
      <dl className="canonical-task-facts">
        <div>
          <dt>{c.status}</dt>
          <dd>{usageStatusLabel(record, language)}</dd>
        </div>
        <div>
          <dt>{c.model}</dt>
          <dd>{record.modelLabelSnapshot}</dd>
        </div>
        <div>
          <dt>{c.provider}</dt>
          <dd>{record.providerLabelSnapshot}</dd>
        </div>
        <div>
          <dt>{c.created}</dt>
          <dd>{formatDateTime(record.acceptedAt, language)}</dd>
        </div>
        <div>
          <dt>{c.ended}</dt>
          <dd>{record.completedAt ? formatDateTime(record.completedAt, language) : c.notProvided}</dd>
        </div>
        {details.error ? (
          <div>
            <dt>{c.error}</dt>
            <dd>
              {errorMessage ? `${errorMessage} · ` : ''}
              {details.error.code}
              {details.error.category ? ` · ${details.error.category}` : ''}
            </dd>
          </div>
        ) : null}
        {details.failedOutputCount ? (
          <div>
            <dt>{c.failedOutputs}</dt>
            <dd>{details.failedOutputCount}</dd>
          </div>
        ) : null}
        {details.error?.code === 'audio_result_save_failed' ? (
          <div>
            <dt>{c.outputs}</dt>
            <dd>{c.saveFailed}</dd>
          </div>
        ) : null}
      </dl>
      {details.prompt ? (
        <section>
          <h3>{c.prompt}</h3>
          <p className="canonical-task-prompt">{details.prompt}</p>
        </section>
      ) : null}
      {details.textDiagnostic || details.timings ? <details><summary>{language === 'zh' ? '文本诊断' : 'Text diagnostics'}</summary><pre>{JSON.stringify({ ...details.textDiagnostic, ...(details.providerCode ? { providerCode: details.providerCode } : {}), ...(details.timings ? { timings: details.timings } : {}) }, null, 2)}</pre></details> : null}
      {details.lyrics ? (
        <details className="canonical-task-lyrics">
          <summary>{c.lyrics}</summary>
          <p>{details.lyrics}</p>
        </details>
      ) : null}
      <section>
        <h3>{c.parameters}</h3>
        {details.parameters.length ? (
          <dl className="canonical-task-facts">
            {details.parameters.map((parameter) => (
              <div key={parameter.key}>
                <dt>
                  {parameter.key === 'temperature' ? (language === 'zh' ? '温度' : 'Temperature')
                    : parameter.key === 'maxTokens' ? (language === 'zh' ? '输出上限' : 'Output limit')
                    : parameter.key === 'tokenParameter' ? (language === 'zh' ? '上限字段' : 'Token field')
                    : parameter.key === 'protocol' ? (language === 'zh' ? '协议' : 'Protocol')
                    : parameter.key === 'sampleRate'
                    ? c.sampleRateRequest
                    : parameter.key === 'referenceCount'
                      ? c.references
                      : parameter.key === 'editStartSeconds'
                        ? c.editStart
                        : parameter.key === 'editEndSeconds'
                          ? c.editEnd
                          : c[parameter.key]}
                </dt>
                <dd>
                  {((parameter.key === 'duration' && parameter.value === -1) ||
                    (['ratio', 'aspectRatio'].includes(parameter.key) && parameter.value === 'adaptive'))
                    ? (language === 'zh' ? '跟随原视频' : 'Follow source video')
                    : typeof parameter.value === 'boolean' ? (parameter.value ? c.on : c.off) : String(parameter.value)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p>{record.mediaKind === 'text' ? (language === 'zh' ? '历史未记录' : 'Not recorded in history') : c.notProvided}</p>
        )}
      </section>
      <section>
        <h3>{c.outputs}</h3>
        {details.outputs.length ? (
          <ul className="canonical-task-outputs">
            {details.outputs.map((output, index) => (
              <li key={`${output.outputIndex}:${index}`}>
                <strong>
                  {index + 1} · {states[output.state]}
                </strong>
                <dl className="canonical-task-facts">
                  {historyOutputFacts(output, language).map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                  {(record.mediaKind === 'image' || record.mediaKind === 'video') &&
                  (!output.width || !output.height) ? (
                    <div>
                      <dt>{c.actualSize}</dt>
                      <dd>{c.notProvided}</dd>
                    </div>
                  ) : null}
                  {(record.mediaKind === 'audio' || record.mediaKind === 'video') &&
                  output.durationSeconds === undefined ? (
                    <div>
                      <dt>{c.actualDuration}</dt>
                      <dd>{c.notProvided}</dd>
                    </div>
                  ) : null}
                </dl>
              </li>
            ))}
          </ul>
        ) : (
          <p>{c.noOutputs}</p>
        )}
      </section>
      <section>
        <h3>{c.attempts}</h3>
        <ol className="canonical-task-attempts">
          {details.attempts.map((attempt, index) => (
            <li key={attempt.attemptId}>
              <button
                type="button"
                className="ghost-button"
                disabled={!attempt.owner}
                aria-current={attempt.attemptId === record.attemptId ? 'true' : undefined}
                onClick={() => {
                  if (attempt.owner)
                    onSelectAttempt({ ...(attempt.owner.kind === 'storyboard' ? { bookId: attempt.owner.bookId, cellId: attempt.owner.cellId } : { workspaceItemId: attempt.owner.workspaceItemId }), attemptId: attempt.attemptId })
                }}
              >
                <span className="selection-label">{c.attempt}</span> <span className="selection-label">{details.attempts.length - index}</span> · <span className="selection-label">{usageStatusLabel(attempt, language)}</span>
              </button>
              <time dateTime={attempt.acceptedAt}>{formatDateTime(attempt.acceptedAt, language)}</time>
            </li>
          ))}
        </ol>
        {details.attemptsTruncated ? <p>{c.moreAttempts}</p> : null}
      </section>
    </section>
  )
}
