import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { useState, type ReactNode } from 'react'
import { ChevronRight, CircleAlert, Clock3, List, LoaderCircle, Pause, Square } from 'lucide-react'
import type { CreativeConversationEvent, CreativeTarget } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { creativeRunStatusLabel, creativeToolActionLabel } from './creativeActivityLabel'
import { creativeToolKey } from './creativeMessageProjection'
import { CreativeToolSummary } from './CreativeToolSummary'
import { creativeActivitySteps, creativeTurnExecutionPresentation, creativeVisibleActivitySteps, type CreativeActivityStep, type CreativeTurnExecution } from './creativeRuntimePresentation'
import './creative-activity.css'

export { creativeTurnActivityState } from './creativeRuntimePresentation'
export type { CreativeTurnExecution } from './creativeRuntimePresentation'

type ActivityProps = Readonly<{
  tools: readonly CreativeConversationEvent[]; status?: CreativeConversationEvent | undefined; execution?: CreativeTurnExecution | undefined
  sessionId: string; turnId: string; finalTargets: readonly CreativeTarget[]
  api: VideoToolApi; language: 'zh' | 'en'; onOpen: CreativeObjectOpener
  compact?: boolean
  historical?: boolean
  attention?: Readonly<{ count: number; onLocate: () => void }> | undefined
}>

function ActivityStep({ step, finalTargets, api, language, onOpen }: Pick<ActivityProps, 'finalTargets' | 'api' | 'language' | 'onOpen'> & Readonly<{ step: CreativeActivityStep }>) {
  const [receiptsOpen, setReceiptsOpen] = useState(false)
  const event = step.latest, projection = event.activity
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  if (event.type === 'tool_position') return <li className="creative-execution-step" data-part-id={event.partId}>{creativeToolActionLabel(event, language)} · {c('等待操作回执', 'Awaiting receipt')}</li>
  const action = creativeToolActionLabel(event, language), object = projection?.object?.[language]
  const detail = projection?.detail?.[language], result = projection?.result?.[language]
  return <li className="creative-execution-step" data-testid="creative-execution-step" data-step-state={event.state ?? 'idle'}>
    <div className="creative-execution-step-heading"><span>{action}{object ? ` · ${object}` : ''}</span><span className="creative-execution-step-state">{event.state ? creativeRunStatusLabel(event.state, language) : ''}</span></div>
    {detail ? <p className="creative-execution-step-detail">{detail}</p> : null}
    {result ? <p className="creative-execution-step-result">{result}</p> : null}
    <details className="creative-execution-receipts" onToggle={change => setReceiptsOpen(change.currentTarget.open)}>
      <summary>{c('操作回执', 'Operation receipts')}{step.events.length > 1 ? c(` · ${step.events.length} 次读取`, ` · ${step.events.length} reads`) : ''}</summary>
      {receiptsOpen ? step.events.map(receipt => <CreativeToolSummary key={`${receipt.sessionId}:${receipt.turnId}:${receipt.partId ?? receipt.sequence}`} event={receipt} finalTargets={finalTargets} api={api} language={language} onOpen={onOpen} />) : null}
    </details>
  </li>
}

function EarlierSteps({ steps, ...props }: Pick<ActivityProps, 'finalTargets' | 'api' | 'language' | 'onOpen'> & Readonly<{ steps: readonly CreativeActivityStep[] }>) {
  const [open, setOpen] = useState(false)
  return <details className="creative-execution-earlier" data-testid="creative-execution-earlier" onToggle={change => setOpen(change.currentTarget.open)}>
    <summary>{props.language === 'zh' ? `较早的 ${steps.length} 个步骤` : `${steps.length} earlier steps`}</summary>
    {open ? <ol className="creative-execution-steps">{steps.map(step => <ActivityStep key={step.key} step={step} {...props} />)}</ol> : null}
  </details>
}

/** One disclosure per real session/turn. Individual receipts and original locators
 * remain available on demand, rather than occupying the transcript by default. */
export function CreativeTurnActivity({ tools, status, execution, sessionId, turnId, finalTargets, api, language, onOpen, historical, attention, compact }: ActivityProps) {
  const [expanded, setExpanded] = useState(false)
  const presentation = creativeTurnExecutionPresentation({ tools, status, execution, sessionId, turnId, language })
  if (!presentation.tools.length && !presentation.execution && !presentation.status && !attention?.count) return null
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const { state, phase, label, dynamic, action, unsubmitted, failed } = presentation
  const { earlier, visible } = creativeVisibleActivitySteps(creativeActivitySteps(presentation.tools))
  const StateIcon = dynamic ? LoaderCircle : phase === 'completed' ? List : phase === 'stopped' ? Square
    : phase === 'paused' ? Pause : ['queued', 'approval', 'decision', 'waiting_user'].includes(phase) ? Clock3 : CircleAlert
  const inProgress = dynamic && state !== 'stopping'
  const title = compact ? inProgress ? c('正在执行中', 'Running') : label
    : (historical ? c('本轮历史活动', 'Turn activity summary') : c('执行活动', 'Activity')) + ' · ' + label
  const reason = presentation.error?.[language === 'zh' ? 'messageZh' : 'messageEn']
  const stepProps = { finalTargets, api, language, onOpen }
  return <details className="creative-turn-activity creative-execution-activity" data-testid="creative-turn-activity" data-session-id={sessionId} data-turn-id={turnId} data-activity-state={state} data-execution-phase={phase} data-execution-dynamic={dynamic} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <StateIcon className="creative-execution-indicator" size={16} aria-hidden="true" />
      <span className="creative-execution-current" role="status" aria-live="polite" aria-atomic="true">
        <span className="creative-turn-activity-title">{title}{unsubmitted ? c(` · 含 ${unsubmitted} 项未执行`, ` · ${unsubmitted} not submitted`) : ''}{failed && phase !== 'failed' ? c(` · 含 ${failed} 项失败`, ` · ${failed} failed`) : ''}</span>
        {compact && reason ? <span className="creative-execution-error">{reason}</span> : null}
        {action && (!compact || !reason && ['failed','failed_before_submit','interrupted','reconciliation_required'].includes(state)) ? <span className="creative-turn-activity-latest">{action}</span> : null}
      </span>
      {!compact && presentation.tools.length ? <span className="creative-turn-activity-count">{c(`${presentation.tools.length} 项操作`, `${presentation.tools.length} ${presentation.tools.length === 1 ? 'action' : 'actions'}`)}</span> : null}
      {attention?.count ? <button type="button" className="ghost-button creative-execution-attention" onClick={event => { event.preventDefault(); event.stopPropagation(); attention.onLocate() }}>{c(`查看待办 · ${attention.count}`, `View requests · ${attention.count}`)}</button> : null}
      <ChevronRight className="creative-execution-chevron" size={14} aria-hidden="true" />
    </summary>
    {expanded ? <div className="creative-turn-activity-details">
      {!compact && reason ? <p className="creative-execution-error">{reason}</p> : null}
      {compact && (inProgress || execution?.synchronizing) && action ? <p>{action}</p> : null}
      {earlier.length ? <EarlierSteps key={`${sessionId}:${turnId}:earlier`} steps={earlier} {...stepProps} /> : null}
      {visible.length ? <ol className="creative-execution-steps">{visible.map(step => <ActivityStep key={step.key} step={step} {...stepProps} />)}</ol> : null}
    </div> : null}
  </details>
}

/** One stable disclosure for adjacent observed calls; receipt arrival only
 * changes each call's content. No legacy coalescing by display label. */
export function CreativePositionedTools({ tools, finalTargets, api, language, onOpen, reviews }: Pick<ActivityProps, 'tools' | 'finalTargets' | 'api' | 'language' | 'onOpen'> & { reviews?: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const first = tools[0]
  if (!first) return null
  const label = creativeToolActionLabel(first, language)
  return <><details className="creative-turn-activity creative-execution-activity" data-testid="creative-positioned-tools" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>
      <span className="creative-execution-current"><span className="creative-turn-activity-title">{label}{tools.length > 1 ? ` · ${c(`${tools.length} 项操作`, `${tools.length} actions`)}` : ''}</span></span>
      <ChevronRight className="creative-execution-chevron" size={14} aria-hidden="true" />
    </summary>
    {expanded ? <ol className="creative-execution-steps creative-turn-activity-details">{tools.map(event => {
      const key = creativeToolKey(event)
      return event.type === 'tool_position'
        ? <li key={key} className="creative-execution-step" data-part-id={event.partId}>{creativeToolActionLabel(event, language)} · {c('等待操作回执', 'Awaiting receipt')}</li>
        : <ActivityStep key={key} step={{ key, latest: event, events: [event] }} {...{ finalTargets, api, language, onOpen }} />
    })}</ol> : null}
  </details>{reviews}</>
}
