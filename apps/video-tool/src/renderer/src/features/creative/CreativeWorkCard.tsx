import type { CreativeSnapshot } from '../../../../shared/creative/contracts'
import { creativeWorkIssue, creativeWorkStatusLabel } from './creativeActivityLabel'

export function CreativeWorkCard({ work, language, onControl, expandedAgent }: Readonly<{ expandedAgent?: boolean; work: CreativeSnapshot['work'][number]; language: 'zh' | 'en'; onControl: (action: 'pause' | 'resume' | 'takeover', workId: string, targetId?: string) => void }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const state = String(work.value.state ?? 'queued')
  const issue = creativeWorkIssue(state, work.value.error, language)
  const canPause = ['queued', 'ready', 'running', 'waiting_dependency', 'waiting_generation'].includes(state)
  const canResume = state === 'paused' && !work.value.reviewRequired
  const canTakeOver = canPause || state === 'paused' || state === 'waiting_user'
  // A receipt acknowledges an operation, not necessarily successful delivery.
  // Never infer completion from a runtime event or an arbitrary tool counter.
  const receipts = new Set(Array.isArray(work.value.deliveries) ? work.value.deliveries.flatMap(receipt =>
    receipt && typeof receipt === 'object' && typeof receipt.operationId === 'string' && receipt.operationId.trim() ? [receipt.operationId] : [],
  ) : [])
  const terminal = ['succeeded', 'failed', 'cancelled'].includes(state)
  const active = ['running', 'waiting_generation', 'waiting_user', 'reconciliation_required'].includes(state)
  const stamp = terminal ? work.value.finishedAt : active ? work.value.startedAt : undefined
  const time = typeof stamp === 'string' && Number.isFinite(Date.parse(stamp))
    ? new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en', { hour: 'numeric', minute: '2-digit' }).format(new Date(stamp))
    : undefined
  return <article className="creative-work-item" data-work-id={work.id}>
    {expandedAgent ? <>
      <strong>{c('指令', 'Instruction')}</strong>
      <p>{String(work.value.objective ?? work.value.title ?? c('无指令记录', 'No instruction recorded'))}</p>
      <strong>{c('回复', 'Reply')}</strong>
      <p>{typeof work.value.agentReply === 'string' && work.value.agentReply.trim() ? work.value.agentReply : c('暂无回复记录', 'No reply recorded')}</p>
    </> : <>
      <strong>{String(work.value.objective ?? work.value.title ?? c('协作任务', 'Agent task'))}</strong>
      <small data-work-state={state}>{creativeWorkStatusLabel(state, language)}</small>
    </>}
    {issue && <small data-work-evidence="issue" data-work-state={state}>{issue}</small>}
    {work.value.reviewRequired === true ? <small data-work-evidence="review">{c('等待核对更新后的决定', 'Review the updated decision')}</small> : null}
    {time ? <small data-work-evidence="time">{terminal ? c('结束：', 'Ended: ') : c('开始：', 'Started: ')}<time dateTime={String(stamp)}>{time}</time></small> : null}
    {receipts.size ? <small data-work-evidence="receipts">{c(`已记录 ${receipts.size} 条回执`, `${receipts.size} ${receipts.size === 1 ? 'receipt' : 'receipts'} recorded`)}</small> : null}
    {canPause || canResume || canTakeOver ? <div className="creative-row">
      {canPause || canResume ? <button type="button" onClick={() => onControl(canResume ? 'resume' : 'pause', work.id)}>{canResume ? c('继续此任务', 'Continue task') : c('暂停此任务', 'Pause task')}</button> : null}
      {canTakeOver && Array.isArray(work.value.targetRefs) ? work.value.targetRefs.filter((target): target is string => typeof target === 'string').map(target => <button key={target} type="button" onClick={() => onControl('takeover', work.id, target)}>{c('人工接管', 'Take over')}</button>) : null}
    </div> : null}
  </article>
}
