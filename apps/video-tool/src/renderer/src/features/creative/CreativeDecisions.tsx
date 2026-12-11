import { creativeErrorMessage } from './creativeErrorMessage'
import { useRef, useState } from 'react'
import type { CreativeRecord } from '../../../../shared/creative/contracts'
import { FormSelect } from '../../components/FormSelect'

type Choice = Readonly<{ id: string; label: string }>
export type CreativeHumanDecisionAnswer = Readonly<{ operationId: string; projectId: string; decisionId: string; expectedRevision: number; answer: string }>
export type CreativeHumanDecisionReview = Readonly<{ operationId: string; projectId: string; decisionId: string; expectedRevision: number; reason: string }>
export type CreativeDecisionsProps = Readonly<{
  documents: readonly CreativeRecord[]; projectId: string; language: 'zh' | 'en'
  decisionIds?: readonly string[] | undefined
  onAnswer: (input: CreativeHumanDecisionAnswer) => Promise<unknown>
  onRevise: (input: CreativeHumanDecisionAnswer) => Promise<unknown>
  onResolveReview: (input: CreativeHumanDecisionReview) => Promise<unknown>
  onAnswered: () => Promise<void>
}>
type HumanAction = 'answer' | 'revise' | 'review'
export type CreativeHumanDecisionReceipt = Readonly<{
  decisionId: string; projectId: string; revision: number; status: 'answered'; answer: string
  contextRevision?: number; workspaceId?: string; affectedWorkIds?: readonly string[]; reviewRequired?: boolean
}>
/** Accepted writes use Main's acknowledged revision. A subsequent refresh
 * failure must retry the read, rather than generate another operation. */
export function readCreativeDecisionReceipt(raw: unknown, input: CreativeHumanDecisionAnswer | CreativeHumanDecisionReview, action: HumanAction): CreativeHumanDecisionReceipt {
  const envelope = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined
  const value = (envelope?.result ?? raw) as Partial<CreativeHumanDecisionReceipt> | undefined
  if (!value || value.decisionId !== input.decisionId || value.projectId !== input.projectId || value.revision !== input.expectedRevision + 1 || value.status !== 'answered' || typeof value.answer !== 'string' || 'answer' in input && value.answer !== input.answer) throw new Error('creative_decision_receipt_mismatch')
  if (action !== 'answer' && (!Number.isSafeInteger(value.contextRevision) || Number(value.contextRevision) < 1 || typeof value.workspaceId !== 'string' || !Array.isArray(value.affectedWorkIds) || !value.affectedWorkIds.every(id => typeof id === 'string') || value.reviewRequired !== (action === 'revise'))) throw new Error('creative_decision_review_receipt_mismatch')
  return value as CreativeHumanDecisionReceipt
}
/** Human-only actions retain their operation identity after failed writes.
 * Revision and review do not resume a model or media request. */
export function CreativeDecisions(props: CreativeDecisionsProps) {
  const decisions = props.documents.filter(document => document.projectId === props.projectId && (!props.decisionIds || props.decisionIds.includes(document.id)) && document.value.kind === 'decision' && ['pending', 'answered'].includes(String(document.value.status)))
  if (!decisions.length) return null
  return <section className="creative-decisions" aria-label={props.language === 'zh' ? '需要你决定' : 'Your decisions'}>
    <strong>{props.language === 'zh' ? '需要你决定' : 'Your decisions'}</strong>
    {decisions.map(decision => <DecisionCard key={`${props.projectId}:${decision.id}`} {...props} decision={decision} />)}
  </section>
}
function DecisionCard({ decision, projectId, language, onAnswer, onRevise, onResolveReview, onAnswered }: Omit<CreativeDecisionsProps, 'documents'> & { decision: CreativeRecord }) {
  const zh = language === 'zh'
  const [selection, setSelection] = useState(''), [reason, setReason] = useState(''), [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [refreshNeeded, setRefreshNeeded] = useState(false)
  const [accepted, setAccepted] = useState<CreativeHumanDecisionReceipt>()
  const retry = useRef<{ action: HumanAction; input: CreativeHumanDecisionAnswer | CreativeHumanDecisionReview } | undefined>(undefined)
  const current: Readonly<{ revision: number; value: Record<string, unknown> }> = accepted && accepted.revision >= decision.revision ? { revision: accepted.revision, value: { ...decision.value, ...accepted } } : decision
  const choices = Array.isArray(current.value.choices) ? current.value.choices.filter((value): value is Choice => Boolean(value && typeof value === 'object' && typeof value.id === 'string' && typeof value.label === 'string')) : []
  const textAnswer = current.value.answerType === 'text'
  const answerLimit = Number.isSafeInteger(current.value.maxLength) && Number(current.value.maxLength) >= 1 && Number(current.value.maxLength) <= 8000 ? Number(current.value.maxLength) : 2000
  const validSelection = textAnswer ? !!selection.trim() && selection.length <= answerLimit : choices.some(choice => choice.id === selection)
  const answer = current.value.status === 'answered' ? String(current.value.answer) : undefined, answered = answer !== undefined
  const question = String(current.value.question), reviewRequired = current.value.reviewRequired === true
  const refresh = async () => { await onAnswered(); setRefreshNeeded(false) }
  const perform = async (action: HumanAction) => {
    if (busy || refreshNeeded || action === 'answer' && answered || action === 'revise' && (!answered || selection === answer) || action === 'review' && (!reviewRequired || !reason.trim())) return
    if (action !== 'review' && !validSelection) return
    const previous = retry.current, same = previous?.action === action && previous.input.expectedRevision === current.revision && (action === 'review' ? 'reason' in previous.input && previous.input.reason === reason.trim() : 'answer' in previous.input && previous.input.answer === selection)
    const base = { operationId: crypto.randomUUID(), projectId, decisionId: decision.id, expectedRevision: current.revision }
    const input = same ? previous.input : action === 'review' ? { ...base, reason: reason.trim() } : { ...base, answer: selection }
    retry.current = { action, input }; setBusy(true); setError('')
    try {
      const raw = action === 'review' ? await onResolveReview(input as CreativeHumanDecisionReview) : await (action === 'revise' ? onRevise : onAnswer)(input as CreativeHumanDecisionAnswer)
      const receipt = readCreativeDecisionReceipt(raw, input, action)
      setAccepted(receipt); setEditing(false); setRefreshNeeded(true)
      await refresh()
    } catch (failure) { setError(creativeErrorMessage(failure,language)) }
    finally { setBusy(false) }
  }
  return <article className="creative-work-item" data-decision-id={decision.id} data-decision-revision={current.revision} data-review-required={reviewRequired}>
    <strong>{question}</strong>
    <small>{answered ? (zh ? '已由你决定' : 'Answered by you') : textAnswer ? (zh ? '等待你的回答' : 'Waiting for your answer') : (zh ? '等待你的选择' : 'Waiting for your choice')}</small>
    {answered ? <p>{choices.find(choice => choice.id === answer)?.label ?? answer}</p> : null}
    {answered && !editing ? <button type="button" disabled={busy || refreshNeeded} onClick={() => { setSelection(answer); setEditing(true); setError('') }}>{zh ? '修改决定' : 'Revise decision'}</button> : null}
    {!answered || editing ? <>
      {editing ? <p>{zh ? '修改会提升项目上下文版本，并暂停受影响的工作及后续依赖以供重审。已有成果会保留；不会自动重新生成或继续执行。' : 'Revising advances the project context and pauses affected work and its dependents for review. Existing deliveries stay available. Generation and execution require an explicit continuation.'}</p> : null}
      {textAnswer ? <textarea aria-label={`${zh ? '决定回答' : 'Decision answer'}: ${question}`} value={selection} maxLength={answerLimit} disabled={busy || refreshNeeded} onChange={event => setSelection(event.target.value)} /> : <FormSelect aria-label={`${zh ? '决定选项' : 'Decision choice'}: ${question}`} value={selection} disabled={busy || refreshNeeded} onChange={event => setSelection(event.target.value)}>
        <option value="">{zh ? '选择一个选项' : 'Choose an option'}</option>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </FormSelect>}
      <button type="button" disabled={busy || refreshNeeded || !validSelection || editing && selection === answer} onClick={() => { void perform(editing ? 'revise' : 'answer') }}>{busy ? (zh ? '正在保存…' : 'Saving…') : editing ? (zh ? '保存修改并重审' : 'Save revision for review') : (zh ? '提交决定' : 'Submit decision')}</button>
      {editing ? <button type="button" disabled={busy} onClick={() => setEditing(false)}>{zh ? '取消修改' : 'Cancel revision'}</button> : null}
    </> : null}
    {typeof current.value.contextRevision === 'number' ? <small>{zh ? '上下文版本' : 'Context revision'} {current.value.contextRevision} · {zh ? '受影响工作' : 'Affected work'} {Array.isArray(current.value.affectedWorkIds) ? current.value.affectedWorkIds.length : 0}</small> : null}
    {reviewRequired ? <>
      <p role="status">{zh ? '需要重审：检查已保留的成果和依赖后填写结论。确认重审只解除本决定的重审限制，后续执行仍需明确继续。' : 'Review required: inspect retained deliveries and dependencies, then record your finding. Confirming only clears this decision’s review gate. Continuing work remains an explicit action.'}</p>
      <textarea aria-label={`${zh ? '重审结论' : 'Review finding'}: ${question}`} value={reason} maxLength={500} disabled={busy || refreshNeeded} onChange={event => setReason(event.target.value)} />
      <button type="button" disabled={busy || refreshNeeded || !reason.trim()} onClick={() => { void perform('review') }}>{zh ? '确认已重审' : 'Confirm review complete'}</button>
    </> : typeof current.value.contextRevision === 'number' ? <p role="status">{zh ? '已重审；需要明确继续后才执行。' : 'Reviewed; explicit continuation is required to execute.'}</p> : null}
    {refreshNeeded ? <button type="button" disabled={busy} onClick={() => { setBusy(true); setError(''); void refresh().catch(failure => setError(creativeErrorMessage(failure,language))).finally(() => setBusy(false)) }}>{zh ? '已保存，重新读取' : 'Saved; refresh'}</button> : null}
    {error ? <p role="alert">{error}</p> : null}
  </article>
}
