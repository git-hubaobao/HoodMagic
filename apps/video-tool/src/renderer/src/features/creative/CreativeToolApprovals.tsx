import { useCallback, useEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeToolApproval } from '../../../../shared/creative/contracts'
import type { CreativeReviewStatus } from './CreativeReconciliation'
import { creativeToolLabel } from './creativeActivityLabel'
import { creativeErrorMessage } from './creativeErrorMessage'
import { CreativeToolApprovalAttempts } from './CreativeToolApprovalAttempts'
import './creative-review.css'

type ReviewPhase = CreativeReviewStatus['phase']

// The transcript can move an approval from the turn footer to a tool row
// while its original decision is in flight. Both cards share this guard.
const activeApprovalOperations = new Set<string>()

export function readCreativeToolApprovalReceipt(
  raw: unknown,
  input: Readonly<{
    projectId: string
    sessionId: string
    approvalId: string
    expectedRevision: number
    decision: 'approve' | 'reject'
  }>,
): CreativeToolApproval {
  const envelope = raw && typeof raw === 'object' ? (raw as { result?: unknown }) : undefined
  const value = (envelope?.result ?? raw) as Partial<CreativeToolApproval> | undefined
  if (
    !value ||
    value.id !== input.approvalId ||
    value.projectId !== input.projectId ||
    value.sessionId !== input.sessionId ||
    value.revision !== input.expectedRevision + 1 ||
    value.status !== (input.decision === 'approve' ? 'approved' : 'rejected')
  )
    throw new Error('creative_tool_approval_receipt_mismatch')
  return value as CreativeToolApproval
}

/** Decisions are scoped to the persisted invocation. A lost acknowledgement
 * automatically reads that original receipt and retains a manual read action;
 * it never submits another automatic approval request. */
export function CreativeToolApprovals({
  api,
  projectId,
  sessionId,
  language,
  onResolved,
  onReviewStateChange,
  approvalIds,
  showResolved = false,
}: Readonly<{
  api: CreativeApi
  projectId: string
  sessionId: string
  language: 'zh' | 'en'
  onResolved: () => Promise<void>
  onReviewStateChange?: (state: CreativeReviewStatus) => void
  approvalIds?: readonly string[] | undefined
  showResolved?: boolean
}>) {
  const [items, setItems] = useState<readonly CreativeToolApproval[]>([]),
    [error, setError] = useState<unknown>()
  const [journal] = useState(() => new CreativeToolApprovalAttempts())
  const [held, setHeld] = useState<Record<string, Readonly<{ item: CreativeToolApproval; phase: ReviewPhase }>>>(() => Object.fromEntries(journal.list().filter(value => value.item.projectId === projectId && value.item.sessionId === sessionId && (!approvalIds || approvalIds.includes(value.item.id))).map(value => [value.item.id, { item: value.item, phase: 'unknown' }])))
  const epoch = useRef(0),
    after = useRef(onResolved),
    statusCallback = useRef(onReviewStateChange)
  after.current = onResolved
  statusCallback.current = onReviewStateChange
  const refresh = useCallback(async () => {
    const captured = epoch.current
    const response = await api.creative({ type: 'toolApprovals', projectId, sessionId, includeResolved: true })
    if (captured !== epoch.current) return []
    const values = Array.isArray(response.result) ? (response.result as CreativeToolApproval[]) : []
    const scoped = values.filter((item) => item.projectId === projectId && item.sessionId === sessionId)
    setItems(scoped)
    setError(undefined)
    return scoped
  }, [api, projectId, sessionId])
  useEffect(() => {
    epoch.current++
    setItems([])
    setHeld(Object.fromEntries(journal.list().filter(value => value.item.projectId === projectId && value.item.sessionId === sessionId && (!approvalIds || approvalIds.includes(value.item.id))).map(value => [value.item.id, { item: value.item, phase: 'unknown' }])))
    setError(undefined)
    let live = true
    const read = () => {
      if (live)
        void refresh().catch((cause) => {
          if (live) setError(cause)
        })
    }
    read()
    const timer = setInterval(read, 1200)
    return () => {
      live = false
      epoch.current++
      clearInterval(timer)
    }
  }, [refresh])
  const scopedHeld = Object.values(held).filter(
    (value) => value.item.projectId === projectId && value.item.sessionId === sessionId && (!approvalIds || approvalIds.includes(value.item.id)),
  )
  const visible = items.filter(
    (item) =>
      item.projectId === projectId &&
      item.sessionId === sessionId &&
      (!approvalIds || approvalIds.includes(item.id)) &&
      (showResolved || item.status === 'pending' || item.status === 'interrupted'),
  )
  for (const value of scopedHeld)
    if (
      (value.phase === 'unknown' || value.phase === 'submitting' || value.phase === 'recorded') &&
      !visible.some((item) => item.id === value.item.id)
    )
      visible.push(value.item)
  const activeCount = visible.filter((item) => item.status === 'pending' && held[item.id]?.phase !== 'recorded').length
  const phase = scopedHeld.some((value) => value.phase === 'unknown')
    ? 'unknown'
    : scopedHeld.some((value) => value.phase === 'submitting')
      ? 'submitting'
      : activeCount
        ? 'pending'
        : scopedHeld.some((value) => value.phase === 'recorded' && visible.some((item) => item.id === value.item.id))
          ? 'recorded'
          : 'idle'
  useEffect(() => {
    statusCallback.current?.({ projectId, sessionId, phase, activeCount })
  }, [projectId, sessionId, phase, activeCount])
  if (!visible.length && !error) return null
  return (
    <section
      className="creative-tool-approvals creative-review-list"
      aria-label={language === 'zh' ? '待审核操作' : 'Actions to review'}
      data-session-id={sessionId}
      data-review-phase={phase}
    >
      {visible.map((item) => (
        <CreativeToolApprovalCard
          key={`${sessionId}:${item.id}`}
          item={item}
          api={api}
          language={language}
          refresh={refresh}
          onResolved={() => after.current()}
          onPhaseChange={(next) =>
            setHeld((values) => {
              const prior = values[item.id]
              if (next !== 'idle')
                return prior?.phase === next ? values : { ...values, [item.id]: { item, phase: next } }
              if (!prior) return values
              const updated = { ...values }
              delete updated[item.id]
              return updated
            })
          }
        />
      ))}
      {error ? <p role="alert">{creativeErrorMessage(error, language)}</p> : null}
    </section>
  )
}

export function CreativeToolApprovalCard({
  item,
  api,
  language,
  refresh,
  onResolved,
  onPhaseChange,
}: Readonly<{
  item: CreativeToolApproval
  api: CreativeApi
  language: 'zh' | 'en'
  refresh: () => Promise<readonly CreativeToolApproval[]>
  onResolved: () => Promise<void>
  onPhaseChange?: (phase: ReviewPhase) => void
}>) {
  const [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(() => new CreativeToolApprovalAttempts().list().some(value => value.item.id === item.id && value.item.projectId === item.projectId && value.item.sessionId === item.sessionId)),
    [accepted, setAccepted] = useState<CreativeToolApproval>(),
    [error, setError] = useState<unknown>(),
    [settled, setSettled] = useState(false)
  const [journal] = useState(() => new CreativeToolApprovalAttempts())
  const restored = useRef(journal.list().find(value => value.item.id === item.id && value.item.projectId === item.projectId && value.item.sessionId === item.sessionId))
  const attempt = useRef<Extract<Parameters<CreativeApi['creative']>[0], { type: 'resolveToolApproval' }> | undefined>(restored.current ? { type: 'resolveToolApproval', ...restored.current.original } : undefined)
  const approvalKey = JSON.stringify([item.projectId, item.sessionId, item.id])
  const attemptedItem = useRef<CreativeToolApproval | undefined>(restored.current?.item),
    live = useRef(true),
    phaseCallback = useRef(onPhaseChange)
  phaseCallback.current = onPhaseChange
  const c = (zh: string, en: string) => (language === 'zh' ? zh : en)
  const current =
    uncertain && attemptedItem.current
      ? attemptedItem.current
      : accepted && accepted.revision >= item.revision
        ? accepted
        : item
  const phase = settled ? 'idle' : uncertain ? 'unknown' : busy ? 'submitting' : current.status === 'pending' ? 'pending' : accepted ? 'recorded' : 'idle'
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  useEffect(() => {
    phaseCallback.current?.(phase)
  }, [phase])
  const refreshRecorded = async () => {
    try {
      await refresh()
      await onResolved()
      if (live.current) setSettled(true)
    } catch (cause) {
      if (live.current) setError(cause)
    }
  }
  const resolve = async (decision: 'approve' | 'reject') => {
    if (activeApprovalOperations.has(approvalKey) || uncertain || current.status !== 'pending') return
    const unresolved = journal.list().find(value =>
      value.item.id === item.id && value.item.projectId === item.projectId && value.item.sessionId === item.sessionId,
    )
    if (unresolved) {
      attempt.current = { type: 'resolveToolApproval', ...unresolved.original }
      attemptedItem.current = unresolved.item
      setUncertain(true)
      return
    }
    const prior = attempt.current
    const input =
      prior &&
      prior.approvalId === current.id &&
      prior.expectedRevision === current.revision &&
      prior.decision === decision
        ? prior
        : {
            type: 'resolveToolApproval' as const,
            operationId: crypto.randomUUID(),
            projectId: current.projectId,
            sessionId: current.sessionId,
            approvalId: current.id,
            expectedRevision: current.revision,
            decision,
          }
    try { journal.save({ original: input, item: current }) } catch (cause) { setError(cause); return }
    attempt.current = input
    attemptedItem.current = current
    activeApprovalOperations.add(approvalKey)
    setBusy(true)
    setError(undefined)
    try {
      const receipt = readCreativeToolApprovalReceipt(await api.creative(input), input)
      if (live.current) {
        journal.remove(input)
        setAccepted(receipt)
        setUncertain(false)
      }
    } catch (cause) {
      if (live.current) {
        setUncertain(true)
        setError(cause)
      }
      return
    } finally {
      activeApprovalOperations.delete(approvalKey)
      if (live.current) setBusy(false)
    }
    await refreshRecorded()
  }
  const reread = async () => {
    if (activeApprovalOperations.has(approvalKey)) return
    activeApprovalOperations.add(approvalKey)
    setBusy(true)
    setError(undefined)
    try {
      const original = attempt.current
      if (!original) throw new Error('creative_tool_approval_original_unavailable')
      const { type: _type, ...identity } = original
      const response = await api.creative({ type: 'readToolApprovalResolution', original: identity })
      const value = response.result as { state?: string; receipt?: CreativeToolApproval }
      if (value?.state === 'not_recorded') {
        const latest = (await refresh()).find(candidate => candidate.id === original.approvalId && candidate.projectId === original.projectId && candidate.sessionId === original.sessionId)
        if (latest?.status === 'pending' && latest.revision === original.expectedRevision) {
          if (live.current) {
            journal.remove(original)
            setAccepted(latest)
            setUncertain(false)
            setError(c('尚未记录这次审核。确认后可再次提交，原调用身份保持不变。', 'This review is not recorded. You can confirm it again with the original invocation identity.'))
          }
          return
        }
        throw new Error('creative_tool_approval_original_no_longer_pending')
      }
      if (value?.state !== 'applied') throw new Error('creative_tool_approval_receipt_unavailable')
      const found = readCreativeToolApprovalReceipt(value.receipt, original)
      if (live.current) {
        journal.remove(original)
        setAccepted(found)
        setUncertain(false)
      }
    } catch (cause) {
      if (live.current) setError(cause)
      return
    } finally {
      activeApprovalOperations.delete(approvalKey)
      if (live.current) setBusy(false)
    }
    await refreshRecorded().catch((cause) => {
      if (live.current) setError(cause)
    })
  }
  const readLatest = useRef(reread)
  readLatest.current = reread
  useEffect(() => {
    if (!uncertain) return
    const timer = setInterval(() => { void readLatest.current() }, 1500)
    return () => clearInterval(timer)
  }, [uncertain])
  return (
    <article
      className="creative-tool-approval creative-review-card"
      data-approval-id={current.id}
      data-session-id={current.sessionId}
      data-turn-id={current.turnId}
      data-approval-status={current.status}
      data-review-phase={phase}
      aria-busy={busy}
    >
      <div className="creative-review-heading">
        <strong>{creativeToolLabel(current.toolName, language)}</strong>
        <output className="creative-review-status">
          {uncertain
            ? c('审核回执未知', 'Review receipt unknown')
            : busy
              ? c('正在提交审核', 'Submitting review')
              : current.status === 'pending'
                ? c('等待审核', 'Awaiting review')
                : current.status === 'interrupted'
                  ? c('审核已中断', 'Review interrupted')
                  : current.status === 'approved'
                    ? c('批准已记录', 'Approval recorded')
                    : c('拒绝已记录', 'Rejection recorded')}
        </output>
      </div>
      <p className="creative-review-summary">{language === 'zh' ? current.summary.zh : current.summary.en}</p>
      {current.status === 'pending' && !uncertain ? (
        <div className="creative-review-actions">
          <button
            className="ghost-button"
            type="button"
            disabled={busy}
            onClick={() => {
              void resolve('reject')
            }}
          >
            {c('拒绝此次操作', 'Reject action')}
          </button>
          <button
            className="primary-button compact-primary"
            type="button"
            title={c('仅批准这一次操作，权限范围不变。', 'Approve this action only, within the current permissions.')}
            disabled={busy}
            onClick={() => {
              void resolve('approve')
            }}
          >
            {busy ? c('正在提交…', 'Submitting…') : c('批准此次操作', 'Approve action')}
          </button>
        </div>
      ) : null}
      {current.status === 'interrupted' ? (
        <output className="creative-review-summary">
          {c(
            '这次操作不会继续。需要执行时，请发送新的明确指令。',
            'This action will not continue. Send a new explicit instruction if you still want it performed.',
          )}
        </output>
      ) : null}
      {uncertain ? (
        <>
          <p className="creative-review-summary">
            {c(
              '先读取本次审核状态；不会重复批准或拒绝。',
              'Read this review’s state first. Approval or rejection will not be submitted again.',
            )}
          </p>
          <div className="creative-review-actions">
            <button
              type="button"
              className="primary-button compact-primary"
              disabled={busy}
              onClick={() => {
                void reread()
              }}
            >
              {busy ? c('正在读取…', 'Reading…') : c('读取审核结果', 'Read review result')}
            </button>
          </div>
        </>
      ) : null}
      {!uncertain && (current.status === 'approved' || current.status === 'rejected') ? (
        <p className="creative-review-summary">
          {current.status === 'approved'
            ? c(
                '批准已保存；执行结果仍以实际工具回执为准。',
                'Approval is saved. The actual tool receipt determines execution outcome.',
              )
            : c('拒绝已保存；此操作不会继续执行。', 'Rejection is saved. This action will not continue.')}{' '}
          {error ? (
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                setError(undefined)
                void refreshRecorded()
              }}
            >
              {c('刷新会话状态', 'Refresh chat state')}
            </button>
          ) : null}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="creative-review-error">
          {creativeErrorMessage(error, language)}
        </p>
      ) : null}
    </article>
  )
}
