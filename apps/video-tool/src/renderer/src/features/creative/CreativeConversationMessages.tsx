import type { CreativeObjectOpener } from './creativeObjectNavigation'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import { ActionMenu } from '../../components/ActionMenu'
import type { CreativeConversationEvent, CreativeInputReference, CreativeMessage } from '../../../../shared/creative/contracts'
import type { CreativeReviewToolLocation } from '../../../../shared/creative/reviewLocations'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeArtifactCard } from './CreativeArtifactCard'
import { CreativeConversationArtifacts } from './CreativeConversationArtifacts'
import { CreativeMarkdown } from './CreativeMarkdown'
import { CreativePositionedTools, CreativeTurnActivity } from './CreativeTurnActivity'
import type { CreativeTurnExecution } from './CreativeTurnActivity'
import { answerKey, creativeToolKey, indexCreativeAnswerEvents, projectCreativeAnswer, projectCreativeToolSummaries } from './creativeMessageProjection'
import { creativeObjectIdentity } from './creativeObjectNavigation'
import { creativeReplyDeliveryFeedback } from './creativeRuntimePresentation'
import { CreativeInputReferences } from './CreativeReferenceChips'

/** Reviews without exact call ownership stay with their proven turn. */
export type CreativeTurnReview = Readonly<{ id: string; turnId: string; content: ReactNode; pending?: boolean; toolLocation?: CreativeReviewToolLocation }>

export function CreativeConversationMessages({ messages, events, sessionId, projectId, execution, compactExecution = false, turnReviews = [], api, language, onCopy, onSave, onOpen, onPreviewReference, onResend, onReanswer, onContinueAnswer, canContinueAnswer, actionsBusy = false }: Readonly<{
  messages: readonly CreativeMessage[]; events: readonly CreativeConversationEvent[]; sessionId: string; projectId: string
  api: VideoToolApi; language: 'zh' | 'en'; onCopy: (text: string) => void
  onSave?: (message: CreativeMessage) => void; onOpen: CreativeObjectOpener
  onResend?: (messageId: string, text: string) => Promise<void>
  onReanswer?: (sourceTurnId: string) => Promise<void>
  onContinueAnswer?: (sourceAnswerId: string) => Promise<void>
  canContinueAnswer?: (sourceAnswerId: string) => boolean
  compactExecution?: boolean
  actionsBusy?: boolean
  onPreviewReference?: (reference: CreativeInputReference) => void
  execution?: CreativeTurnExecution | undefined
  turnReviews?: readonly CreativeTurnReview[] | undefined
}>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [edit, setEdit] = useState<{ sessionId: string; messageId: string; text: string }>()
  const [pending, setPending] = useState(false)
  const pendingAction = useRef(false)
  const transcript = useRef<HTMLDivElement>(null)
  const runAction = async (action: () => Promise<void>, onSuccess?: () => void) => {
    if (pendingAction.current) return
    pendingAction.current = true
    setPending(true)
    try { await action(); onSuccess?.() } catch { /* Workspace displays the Main error. */ }
    finally { pendingAction.current = false; setPending(false) }
  }
  const focusVersion = (messageId: string, control?: string) => {
    const message = [...transcript.current?.querySelectorAll<HTMLElement>('[data-message-id]') ?? []]
      .find(element => element.dataset.messageId === messageId)
    if (!message) return
    message.scrollIntoView({ block: 'nearest' })
    ;(control ? message.querySelector<HTMLElement>(control) ?? message : message).focus({ preventScroll: true })
  }
  const visible = messages.filter(message => message.role !== 'system')
  const byId = new Map(visible.map(message => [message.id, message]))
  const versions = new Map<string, CreativeMessage[]>()
  const historyByMessage = new Map<string, CreativeMessage[]>()
  for (const message of visible) {
    if (message.role !== 'user') continue
    // Versions are written in admission order. A missing older page keeps its
    // source ID as a grouping key without inventing a message for it.
    const priorVersions = message.editOfMessageId ? historyByMessage.get(message.editOfMessageId) : undefined
    const key = message.editOfMessageId ?? message.id
    const group = priorVersions ?? versions.get(key) ?? []
    versions.set(key, group)
    group.push(message)
    historyByMessage.set(message.id, group)
  }
  const owners = new Map<string, number>()
  const finalTargets = new Map<string, NonNullable<CreativeMessage['refs']>>()
  for (const [index, message] of visible.entries()) {
    if (!message.turnId) continue
    if (message.role === 'assistant' && message.refs?.length) finalTargets.set(message.turnId, [...finalTargets.get(message.turnId) ?? [], ...message.refs])
    const previous = owners.get(message.turnId)
    if (message.role === 'assistant' || previous === undefined || visible[previous]?.role !== 'assistant') owners.set(message.turnId, index)
  }
  const scopedEvents = events.filter(event => event.sessionId === sessionId && event.projectId === projectId)
  const summaries = projectCreativeToolSummaries(scopedEvents, sessionId)
  const receipts = new Map(summaries.map(event => [creativeToolKey(event), event]))
  const indexed = indexCreativeAnswerEvents(scopedEvents)
  const positioned = new Set<string>()
  const answers = new Map<string, ReturnType<typeof projectCreativeAnswer>>()
  const answerText = new Map<string, string[]>()
  for (const message of visible) {
    if (message.role !== 'assistant' || !message.turnId) continue
    const key = answerKey(message.turnId, message.id)
    const answer = projectCreativeAnswer(message, indexed.get(key) ?? [], receipts)
    answers.set(key, answer)
    for (const id of answer.positioned) positioned.add(id)
    if (answer.text.trim()) {
      const bodies = answerText.get(message.turnId) ?? []
      bodies.push(answer.text)
      answerText.set(message.turnId, bodies)
    }
  }
  const inlineReviews = new Map<string, CreativeTurnReview[]>()
  const inlineReviewIds = new Set<string>()
  for (const review of turnReviews) {
    const location = review.toolLocation
    if (!location) continue
    const key = JSON.stringify([projectId, sessionId, review.turnId, location.partId])
    const answer = answers.get(answerKey(review.turnId, location.messageId))
    if (!answer?.positioned.has(key)) continue
    inlineReviews.set(key, [...inlineReviews.get(key) ?? [], review])
    inlineReviewIds.add(review.id)
  }
  const renderReview = (review: CreativeTurnReview, label: string) => (
    <section key={review.id} id={`creative-review-${review.id}`} className="creative-turn-review" data-review-id={review.id}
      data-session-id={sessionId} data-turn-id={review.turnId} tabIndex={-1} aria-label={label}>{review.content}</section>
  )
  const executionFor = (turnId: string | undefined) => execution?.sessionId === sessionId && execution.turnId === turnId ? execution : undefined
  const tools = new Map<number, CreativeConversationEvent[]>()
  const turnTools = new Map<string, CreativeConversationEvent[]>()
  for (const event of summaries) {
    turnTools.set(event.turnId, [...turnTools.get(event.turnId) ?? [], event])
    if (!compactExecution && positioned.has(creativeToolKey(event))) continue
    const owner = owners.get(event.turnId)
    if (owner !== undefined) tools.set(owner, [...tools.get(owner) ?? [], event])
  }
  // Keep a single expandable log at the first observed slot in the owning
  // reply. The receipt replaces the matching position, never the review UI.
  if (compactExecution) {
    const pendingPositions = new Set<string>()
    for (const event of scopedEvents) {
      if (event.type !== 'tool_position') continue
      const key = creativeToolKey(event), owner = owners.get(event.turnId)
      if (owner === undefined || receipts.has(key) || pendingPositions.has(key)) continue
      pendingPositions.add(key)
      tools.set(owner, [...tools.get(owner) ?? [], event])
    }
  }
  const statuses = new Map<string, CreativeConversationEvent>()
  for (const event of scopedEvents) {
    if (event.type !== 'status') continue
    if ((statuses.get(event.turnId)?.sequence ?? -1) < event.sequence) statuses.set(event.turnId, event)
  }
  const activity = (index: number) => {
    const turnId = visible[index]?.turnId, entries = tools.get(index)
    const current = executionFor(turnId)
    if (!turnId || owners.get(turnId) !== index) return null
    const reviews = turnReviews.filter(review => review.turnId === turnId)
    const pendingReviews = reviews.filter(review => !inlineReviewIds.has(review.id) && review.pending !== false)
    const locate = () => {
      const first = pendingReviews.map(review => document.getElementById(`creative-review-${review.id}`)).find(Boolean)
      const action = first?.querySelector<HTMLElement>('button:not(:disabled), textarea:not(:disabled), input:not(:disabled), select:not(:disabled)')
      ;(action ?? first)?.scrollIntoView({ block: 'center', behavior: 'auto' })
      ;(action ?? first)?.focus({ preventScroll: true })
    }
    return <Fragment key={`${sessionId}:${turnId}`}>
      {entries?.length || current || statuses.has(turnId) || pendingReviews.length ? <CreativeTurnActivity compact={compactExecution} tools={entries??[]} historical={!!entries?.length && visible[index]?.role === 'assistant'} status={statuses.get(turnId)} execution={current} sessionId={sessionId} turnId={turnId} finalTargets={finalTargets.get(turnId) ?? []} api={api} language={language} onOpen={onOpen} {...(pendingReviews.length ? { attention: { count: pendingReviews.length, onLocate: locate } } : {})} /> : null}
      {reviews.filter(review => !inlineReviewIds.has(review.id)).map(review => renderReview(review, c('本轮待办', 'Requests for this turn')))}
    </Fragment>
  }
  const unmatchedExecution = execution?.sessionId === sessionId && execution.turnId && !owners.has(execution.turnId) ? execution : undefined
  return <div className="creative-transcript" ref={transcript}>{visible.map((message, index) => {
    const turnId = message.turnId
    const answer = turnId ? answers.get(answerKey(turnId, message.id)) : undefined
    const firstSlot = compactExecution && turnId && owners.get(turnId) === index ? answer?.slots.find(slot => slot.type === 'tools') : undefined
    const status = turnId ? statuses.get(turnId) : undefined
    const current = executionFor(turnId)
    const delivery = turnId && owners.get(turnId) === index
      ? creativeReplyDeliveryFeedback(turnTools.get(turnId) ?? [], finalTargets.get(turnId)?.some(ref => ref.kind === 'image_task') ?? false, language)
      : undefined
    // A final text part is not a completed turn; background tools may still run.
    const settled = current && (current.synchronizing || current.state !== 'idle')
      ? !current.synchronizing && (current.state === 'completed' || current.state === 'paused' && current.outcome === 'stopped')
      : message.status === 'completed' || status?.state === 'completed' || status?.outcome === 'stopped' || !turnId && !!message.createdAt
    const copyText = turnId ? answerText.get(turnId)?.join('\n\n') : message.text
    const editing = edit?.sessionId === sessionId && edit.messageId === message.id ? edit : undefined
    const group = historyByMessage.get(message.id)
    const position = group?.indexOf(message) ?? -1
    const previous = group?.[position - 1]
    const next = group?.[position + 1]
    const sourceTurn = message.answerSourceTurnId ?? (!message.createdAt || status?.outcome === 'stopped' || current?.outcome === 'stopped' ? undefined : turnId)
    const sourceAnswerIndex = message.answerSourceTurnId ? owners.get(message.answerSourceTurnId) : undefined
    const canEdit = onResend && !['queued', 'cancelled'].includes(message.status ?? '') && (message.inputReferences || !message.refs?.length)
    const disabled = pending || actionsBusy
    return <Fragment key={message.id}>
    <article className={`creative-message ${message.role}`} aria-label={message.role === 'user' ? c('你的消息', 'Your message') : c('创作助手回复', 'Assistant reply')} data-message-id={message.id} data-session-id={sessionId} data-turn-id={message.turnId} tabIndex={-1}>
      {message.role === 'assistant' ? answer?.slots.length ? answer.slots.map(slot => slot.type === 'text'
        ? <CreativeMarkdown key={`text:${slot.id}`} text={slot.text} />
        : <Fragment key={`tools:${slot.id}`}>
          {compactExecution ? slot === firstSlot ? activity(index) : null : <CreativePositionedTools tools={slot.tools} finalTargets={finalTargets.get(turnId!) ?? []} api={api} language={language} onOpen={onOpen} />}
          {slot.tools.flatMap(tool => (inlineReviews.get(creativeToolKey(tool)) ?? []).map(review => renderReview(review, c('工具审批', 'Tool approval'))))}
        </Fragment>)
        : <CreativeMarkdown text={answer?.text ?? message.text} /> : editing ? <form className="creative-edit-message" onSubmit={event => {
          event.preventDefault()
          if (disabled || !editing.text.trim() || !onResend) return
          void runAction(() => onResend(message.id, editing.text), () => setEdit(current => current?.sessionId === sessionId && current.messageId === message.id ? undefined : current))
        }}>
          <textarea autoFocus aria-label={c('编辑消息正文', 'Edit message text')} value={editing.text} maxLength={200000} rows={4} onChange={event => setEdit({ ...editing, text: event.target.value })} />
          <div className="creative-message-actions"><button type="button" disabled={pending} onClick={() => {
            setEdit(undefined)
            requestAnimationFrame(() => focusVersion(message.id, '[data-edit-message]'))
          }}>{c('取消', 'Cancel')}</button><button type="submit" disabled={disabled || !editing.text.trim() || editing.text === message.text}>{c('发送修订版', 'Send revision')}</button></div>
        </form> : <div className="creative-user-text">{message.text}</div>}
      {message.role === 'user' && message.inputReferences?.length ? <CreativeInputReferences references={message.inputReferences} language={language} onPreview={onPreviewReference} /> : null}
      {message.role === 'user' && message.status === 'cancelled' ? <small className="creative-input-status">{c('已取消', 'Cancelled')}</small> : null}
      {delivery?.label ? <p className="creative-reply-delivery" data-severity={delivery.severity} role="status">
        {delivery.label}
      </p> : null}
      {message.role === 'assistant' && message.refs?.length ? <CreativeConversationArtifacts targets={message.refs} compactTasks={delivery?.compactTasks ?? false} api={api} projectId={projectId} language={language} onOpen={onOpen} /> : !message.inputReferences?.length ? message.refs?.map(reference => <CreativeArtifactCard key={creativeObjectIdentity(reference)} api={api} projectId={projectId} target={reference} language={language} onOpen={onOpen} />) : null}
      {message.role === 'assistant' && !firstSlot ? activity(index) : null}
      {message.role === 'user' && message.text && !editing ? <div className="creative-message-actions creative-user-message-actions">
        <button type="button" onClick={() => onCopy(message.text)}>{c('复制消息', 'Copy message')}</button>
        {canEdit ? <button type="button" data-edit-message disabled={disabled} onClick={() => setEdit({ sessionId, messageId: message.id, text: message.text })}>{c('编辑', 'Edit')}</button> : null}
      </div> : null}
      {group && (group.length > 1 || message.editOfMessageId) ? <nav className="creative-message-versions" aria-label={c('消息版本', 'Message versions')}>
        {previous || message.editOfMessageId && byId.has(message.editOfMessageId) ? <button type="button" onClick={() => focusVersion(previous?.id ?? message.editOfMessageId!)}>{c('上一版', 'Previous version')}</button> : null}
        {group.length > 1 ? <small>{position + 1} / {group.length}</small> : <small>{c('修订版', 'Revised message')}</small>}
        {next ? <button type="button" onClick={() => focusVersion(next.id)}>{c('下一版', 'Next version')}</button> : null}
      </nav> : null}
      {sourceAnswerIndex !== undefined ? <button type="button" className="creative-source-answer" onClick={() => focusVersion(visible[sourceAnswerIndex]!.id)}>{c('查看原回答与成果', 'View original answer and results')}</button> : null}
      {message.role === 'assistant' && settled && copyText && (!turnId || owners.get(turnId) === index) ? <div className="creative-message-actions" data-testid="creative-answer-actions" role="group" aria-label={c('回答操作', 'Answer actions')}>
        <button type="button" onClick={() => onCopy(copyText)}>{c('复制', 'Copy')}</button>
        {onContinueAnswer && turnId && message.status === 'completed' && canContinueAnswer?.(message.id) && status?.outcome !== 'stopped' ? <button type="button" disabled={disabled} onClick={() => { void runAction(() => onContinueAnswer(message.id)) }}>{c('继续写', 'Continue writing')}</button> : null}
        {onReanswer && sourceTurn ? <button type="button" disabled={disabled} onClick={() => { void runAction(() => onReanswer(sourceTurn)) }}>{c('重新回答', 'Re-answer')}</button> : null}
        {onSave?<ActionMenu iconOnly label={c('更多回答操作', 'More answer actions')} items={[{ id: 'save', label: c('存为项目文档', 'Save as project document'), onSelect: () => onSave({ ...message, text: copyText }) }]} />:null}
      </div> : null}
    </article>
    {message.role === 'user' ? activity(index) : null}
  </Fragment>
  })}
    {unmatchedExecution ? <CreativeTurnActivity compact={compactExecution} tools={summaries.filter(event=>event.turnId===unmatchedExecution.turnId)} status={statuses.get(unmatchedExecution.turnId)} execution={unmatchedExecution} sessionId={sessionId} turnId={unmatchedExecution.turnId} finalTargets={[]} api={api} language={language} onOpen={onOpen}/> : null}
    {turnReviews.filter(review => !owners.has(review.turnId)).map(review => <section key={review.id} id={`creative-review-${review.id}`} className="creative-turn-review" data-review-id={review.id} data-session-id={sessionId} data-turn-id={review.turnId} tabIndex={-1} aria-label={c('待办', 'Pending request')}>{review.content}</section>)}
  </div>
}
