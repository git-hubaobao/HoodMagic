import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { CreativeInputReference, CreativeQueuedInput, CreativeRequest, CreativeResponse } from '../../../../shared/creative/contracts'
import { creativeBridgeError } from '../../../../shared/creative/errorBridge'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { creativeErrorMessage } from './creativeErrorMessage'
import { CreativeInputReferences } from './CreativeReferenceChips'
import { creativeQueuedInputDrafts, type CreativeQueueChange, type CreativeQueuedInputDrafts } from './CreativeQueuedInputDrafts'
import './creative-input-queue.css'

type QueueActions = Readonly<{
  language: 'zh' | 'en'; request: (request: CreativeRequest) => Promise<CreativeResponse>; onChanged?: () => Promise<void>
  onPreviewReference?: (reference: CreativeInputReference) => void
  onUseDraft?: (draft: Readonly<{ text: string; context: readonly CreativeInputReference[] }>) => Promise<void>
  draftRecoveryDisabled?: boolean; drafts?: CreativeQueuedInputDrafts
}>

/** Main FIFO owns order. A disappeared queued row with a local edit remains a
 * draft; absence never establishes whether its mutation applied. */
export function CreativeInputQueue({ sessionId, inputs, ...actions }: QueueActions & Readonly<{ sessionId: string; inputs: readonly CreativeQueuedInput[] }>) {
  const drafts = actions.drafts ?? creativeQueuedInputDrafts()
  useSyncExternalStore(drafts.subscribe, drafts.snapshot, drafts.snapshot)
  const queued = inputs.filter(input => input.sessionId === sessionId && input.state === 'queued')
  const retained = drafts.list(sessionId).filter(draft => !queued.some(input => input.operationId === draft.operationId))
  if (!queued.length && !retained.length) return null
  const rows = [...queued.map(input => ({ input, inactive: false })), ...retained.map(draft => ({ inactive: true, input: { id: draft.operationId, operationId: draft.operationId, sessionId, revision: draft.baseRevision, text: draft.baseText, context: draft.context, ...(draft.origin ? { origin: draft.origin } : {}), state: 'queued' as const, createdAt: '' } }))]
  return <section className="creative-input-queue" aria-label={actions.language === 'zh' ? '排队输入与保留草稿' : 'Queued inputs and saved edits'} data-testid="creative-input-queue" data-session-id={sessionId}>
    <header><strong>{actions.language === 'zh' ? '排队输入' : 'Queued inputs'}</strong><span>{queued.length}</span></header>
    <ol>{rows.map(({ input, inactive }) => <li key={`${sessionId}:${input.operationId}`}><CreativeQueueCard {...actions} input={input} inactive={inactive} drafts={drafts} /></li>)}</ol>
  </section>
}

export function CreativeQueueCard({ input, language, request, onChanged, onPreviewReference, onUseDraft, draftRecoveryDisabled, drafts: suppliedDrafts, inactive = false }: QueueActions & Readonly<{ input: CreativeQueuedInput; inactive?: boolean }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const drafts = suppliedDrafts ?? creativeQueuedInputDrafts()
  useSyncExternalStore(drafts.subscribe, drafts.snapshot, drafts.snapshot)
  const draft = drafts.get(input.sessionId, input.operationId), origin = input.origin ?? draft?.origin, internal = !!origin, editing = !!draft && !internal, pending = draft?.pending
  const originLabel = origin === 'goal_repair' ? c('自动补缺', 'Automatic follow-up') : origin === 'answer_only' ? c('回答续接', 'Answer follow-up') : c('决定后续', 'Decision follow-up')
  const [busy, setBusy] = useState(false), [error, setError] = useState<Readonly<{ cause: unknown }>>(), [currentQueue, setCurrentQueue] = useState<CreativeQueuedInput | null>()
  const composing = useRef(false), mounted = useRef(true), mutating = useRef(false), editorId = useId()
  const current = currentQueue === undefined ? input : currentQueue, available = !inactive && current !== null
  const changed = !!draft && !!current && draft.baseRevision !== current.revision
  useEffect(() => { setCurrentQueue(undefined) }, [input.revision, input.text, input.origin])
  useEffect(() => { if (input.origin && draft && draft.origin !== input.origin) drafts.begin(input) }, [draft, drafts, input])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => workspaceLeaveBarrier.register({ id: `creative-queue-edit:${input.sessionId}:${input.operationId}:${editorId}`, prepare: async () => {
    if (composing.current) throw creativeBridgeError({ code: 'input_composition_active', messageZh: '请先完成排队输入的输入法编辑。', messageEn: 'Finish composing the queued input before leaving.', retryable: false, scope: 'input' })
    try { drafts.flush() } catch { throw creativeBridgeError({ code: 'input_draft_storage_failed', messageZh: '排队编辑草稿尚未保存，请保留内容后重试。', messageEn: 'The queue edit could not be saved. Preserve its contents and retry.', retryable: false, scope: 'input' }) }
  } }), [drafts, editorId, input.operationId, input.sessionId])
  const refresh = async () => {
    const response = await request({ type: 'inputQueue', sessionId: input.sessionId, includeWithdrawn: true })
    if (!Array.isArray(response.result)) throw new Error('creative_queue_read_invalid')
    const observed = (response.result as readonly CreativeQueuedInput[]).find(item => item.sessionId === input.sessionId && item.operationId === input.operationId && item.state === 'queued')
    if (mounted.current) setCurrentQueue(observed ?? null)
    await onChanged?.()
  }
  const perform = async (action: () => Promise<void>) => {
    if (mutating.current || composing.current) return
    mutating.current = true; setBusy(true); setError(undefined)
    try { await action() } catch (cause) { if (mounted.current) setError({ cause }) }
    finally { mutating.current = false; if (mounted.current) setBusy(false) }
  }
  const acknowledge = (original: CreativeQueueChange, result: unknown) => {
    const receipt = result as { operationId?: string; state?: string } | undefined
    if (receipt?.operationId !== original.inputOperationId || receipt.state !== (original.remove ? 'withdrawn' : 'queued')) throw new Error('creative_queue_receipt_mismatch')
    drafts.acknowledge(original)
  }
  const update = (remove: boolean) => perform(async () => {
    if (internal && !remove) return
    const original = drafts.prepare(current ?? input, remove)
    const response = await request(original)
    acknowledge(original, response.result)
    await refresh()
  })
  const read = () => perform(async () => {
    const original = drafts.get(input.sessionId, input.operationId)?.pending
    if (original) {
      const response = await request({ type: 'readQueuedInputChange', original })
      const result = response.result as { state?: string; receipt?: unknown }
      if (result?.state === 'applied') acknowledge(original, result.receipt)
      else if (result?.state === 'not_recorded') drafts.notRecorded(input.sessionId, input.operationId)
      else throw new Error('creative_queue_receipt_read_invalid')
    }
    await refresh()
  })
  const recover = () => perform(async () => { if (!internal && draft && onUseDraft && !draftRecoveryDisabled) await onUseDraft({ text: draft.text, context: draft.context }) })
  const context = internal ? input.context : draft?.context ?? input.context
  return <article className="creative-queue-card" data-input-operation={input.operationId} data-session-id={input.sessionId} data-input-origin={origin} data-draft-state={pending ? 'unconfirmed' : editing ? 'editing' : 'queued'}>
    {!available || !editing ? <div className="creative-queue-row">{!available && !internal ? <strong>{c('编辑草稿已保留', 'Edit draft preserved')}</strong> : null}{internal ? <span className="creative-queue-origin">{originLabel}</span> : null}{!editing && available ? <div className="creative-queue-actions">{!internal ? <button type="button" disabled={busy} onClick={() => drafts.begin(current ?? input)}>{c('编辑', 'Edit')}</button> : null}{!internal || !pending ? <button type="button" disabled={busy} onClick={() => { void update(true) }}>{c('撤回', 'Withdraw')}</button> : null}</div> : null}</div> : null}
    {editing ? <textarea aria-label={c('编辑排队输入', 'Edit queued input')} value={draft.text} readOnly={busy || !!pending} onChange={event => drafts.edit(input.sessionId, input.operationId, event.target.value)} onCompositionStart={() => { composing.current = true }} onCompositionEnd={event => { composing.current = false; drafts.edit(input.sessionId, input.operationId, event.currentTarget.value) }} /> : <p className="creative-queue-preview">{origin === 'goal_repair' ? c('继续核验并补齐尚未完成的目标。', 'Verify and complete the remaining goal requirements.') : origin === 'answer_only' ? c('继续原来的文字回答，保留已有作品。', 'Continue the original text response and preserve existing work.') : origin === 'decision_followup' ? c('根据已保存的决定继续。', 'Continue with the saved decision.') : current?.text ?? input.text}</p>}
    <CreativeInputReferences references={context} language={language} {...(onPreviewReference ? { onPreview: onPreviewReference } : {})} />
    {changed && editing && current ? <div className="creative-queue-conflict" role="status"><span>{c('排队内容已变化，当前编辑未覆盖新版本。', 'The queued input changed. Your edit has not overwritten the newer version.')}</span><p>{current.text}</p>{!pending || draft.notRecorded ? <button type="button" disabled={busy} onClick={() => { drafts.rebase(current); setError(undefined) }}>{c('保留修改，使用此版本继续编辑', 'Keep edit against this version')}</button> : null}</div> : null}
    {!available && editing ? <p role="status">{c('该输入已离开队列，可能已经开始。此处保留编辑草稿，不修改正在执行的输入。', 'This input left the queue and may have started. Its edit draft is preserved without changing the running input.')}</p> : null}
    {pending ? <div className="creative-queue-recovery"><span role="status">{draft.notRecorded ? internal && !pending.remove ? c('此输入不可编辑。可丢弃尚未记录的旧编辑后继续操作。', 'This input cannot be edited. Discard the unrecorded edit to continue.') : c('尚未记录原操作；可以明确重试原操作。', 'The original change is not recorded. You may explicitly retry it.') : c('原操作回执尚未确认。', 'The original change receipt is unconfirmed.')}</span><button type="button" disabled={busy} onClick={() => { void read() }}>{c('读取原操作结果', 'Read original change result')}</button>{draft.notRecorded && (!internal || pending.remove) ? <button type="button" disabled={busy || changed || !available} onClick={() => { void update(!!pending.remove) }}>{pending.remove ? c('重试原撤回', 'Retry original withdrawal') : c('重试原保存', 'Retry original save')}</button> : null}{internal && !pending.remove && draft.notRecorded ? <button type="button" disabled={busy} onClick={() => drafts.discard(input.sessionId, input.operationId)}>{c('丢弃无效编辑', 'Discard invalid edit')}</button> : null}</div> : editing && available ? <div className="creative-queue-actions"><button type="button" disabled={busy || changed || !draft.text.trim()} onClick={() => { void update(false) }}>{c('保存排队输入', 'Save queued input')}</button><button type="button" disabled={busy || changed} onClick={() => { void update(true) }}>{c('撤回', 'Withdraw')}</button><button type="button" disabled={busy} onClick={() => drafts.discard(input.sessionId, input.operationId)}>{c('取消编辑', 'Cancel edit')}</button></div> : null}
    {editing && (!available || pending) ? <div className="creative-queue-actions"><button type="button" disabled={busy} onClick={() => { void perform(async () => navigator.clipboard.writeText(draft.text)) }}>{c('复制编辑草稿', 'Copy edit draft')}</button>{onUseDraft ? <button type="button" disabled={busy || draftRecoveryDisabled} onClick={() => { void recover() }}>{c('作为新草稿', 'Use as new draft')}</button> : null}{!pending || draft.notRecorded ? <button type="button" disabled={busy} onClick={() => drafts.discard(input.sessionId, input.operationId)}>{c('丢弃编辑草稿', 'Discard edit draft')}</button> : null}</div> : null}
    {error ? <p role="alert">{creativeErrorMessage(error.cause, language)}</p> : null}
  </article>
}

export function CreativeWithdrawnInputCard({ input, language, disabled, onRestore }: Readonly<{ input: CreativeQueuedInput; language: 'zh' | 'en'; disabled: boolean; onRestore: (input: CreativeQueuedInput) => Promise<void> }>) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [busy, setBusy] = useState(false), [error, setError] = useState<Readonly<{ cause: unknown }>>()
  const restore = async () => { if (busy || disabled || input.origin) return; setBusy(true); setError(undefined); try { await onRestore(input) } catch (cause) { setError({ cause }) } finally { setBusy(false) } }
  return <article className="creative-withdrawn-input" data-testid="creative-withdrawn-input" data-operation-id={input.operationId}>
    <strong>{input.withdrawalReason === 'session_stop' ? c('已取消', 'Cancelled') : c('已撤回', 'Withdrawn')}</strong><p>{input.origin === 'goal_repair' ? c('自动补缺已取消，已有作品保留。', 'Automatic follow-up cancelled. Existing work is preserved.') : input.origin === 'answer_only' ? c('文字回复已取消，已有回答与作品保留。', 'Text response cancelled. Existing answers and work are preserved.') : input.origin === 'decision_followup' ? c('后续执行已取消，已保存的决定保留。', 'Follow-up cancelled. The saved decision is preserved.') : input.text}</p>
    {!input.origin ? <button type="button" data-testid="creative-withdrawn-recover" data-operation-id={input.operationId} disabled={disabled || busy} title={disabled ? c('先保留或清空当前草稿', 'Preserve or clear the current draft first') : undefined} onClick={() => { void restore() }}>{c('作为新草稿', 'Use as new draft')}</button> : null}
    {error ? <p role="alert">{creativeErrorMessage(error.cause, language)}</p> : null}
  </article>
}
