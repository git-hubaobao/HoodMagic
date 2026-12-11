import { X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { CreativeApi, CreativeRecord } from '../../../../shared/creative/contracts'
import type { CreativeEffectGateReleaseRead, CreativeEffectGateView } from '../../../../shared/creative/effects'
import { ModalSurface } from '../../components/ModalSurface'
import { CreativeReconciliationAttempts } from './CreativeReconciliationAttempts'
import { creativeToolLabel } from './creativeActivityLabel'
import { creativeErrorMessage } from './creativeErrorMessage'
import './creative-review.css'

type ReleaseInput = Extract<Parameters<CreativeApi['creative']>[0], { type: 'resolveEffectGate' }>
type PendingRelease = Readonly<{ input: ReleaseInput; gate: CreativeEffectGateView; phase: 'submitting' | 'unknown' }>
export type CreativeReviewStatus = Readonly<{
  projectId: string
  sessionId?: string
  phase: 'idle' | 'pending' | 'submitting' | 'unknown' | 'recorded'
  activeCount: number
}>

function inScope(gate: CreativeRecord, projectId: string, sessionId?: string, workItemIds: readonly string[] = []) {
  return (
    gate.projectId === projectId &&
    (!sessionId ||
      gate.value.level === 'project' ||
      (gate.value.level === 'session' && gate.value.targetId === sessionId) ||
      (gate.value.level === 'work' &&
        (gate.value.sessionId === sessionId || workItemIds.includes(String(gate.value.targetId)))))
  )
}
export function creativeVisibleEffectGates(
  gates: readonly CreativeRecord[],
  projectId: string,
  sessionId?: string,
  workItemIds: readonly string[] = [],
) {
  return gates.filter((gate) => inScope(gate, projectId, sessionId, workItemIds) && gate.value.active !== false)
}

/** An empty list or a different human release cannot acknowledge this attempt. */
export function creativeEffectReleaseMatches(
  result: CreativeEffectGateReleaseRead | undefined,
  input: ReleaseInput,
): boolean {
  return (
    result?.state === 'applied' &&
    result.receipt?.gateId === input.gateId &&
    result.receipt.revision === input.expectedRevision + 1 &&
    result.receipt.resumedByHuman === true
  )
}

/** Human-only reconciliation. Releasing a gate never replays the uncertain operation. */
export function CreativeReconciliation({
  api,
  projectId,
  sessionId,
  workItemIds = [],
  language,
  onResolved,
  onReviewStateChange,
  gateIds,
}: Readonly<{
  api: CreativeApi
  projectId: string
  sessionId?: string
  workItemIds?: readonly string[]
  language: 'zh' | 'en'
  onResolved: () => Promise<void>
  onReviewStateChange?: (state: CreativeReviewStatus) => void
  gateIds?: readonly string[] | undefined
}>) {
  const zh = language === 'zh'
  const [gates, setGates] = useState<readonly CreativeEffectGateView[]>([])
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [detailId, setDetailId] = useState<string>(),
    [recorded, setRecorded] = useState<Record<string, CreativeEffectGateView>>({})
  const detailTitleId = useId(),
    detailOpener = useRef<HTMLElement | null>(null),
    detailClose = useRef<HTMLButtonElement>(null)
  const acknowledged = useRef(new Map<string, number>()),
    statusCallback = useRef(onReviewStateChange)
  statusCallback.current = onReviewStateChange
  const [journal] = useState(() => new CreativeReconciliationAttempts(localStorage))
  const [restored] = useState(() =>
    journal.list().filter((entry) => inScope(entry.gate, projectId, sessionId, workItemIds) && (!gateIds || gateIds.includes(entry.gate.id))),
  )
  const [pending, setPending] = useState<Record<string, PendingRelease>>(() =>
    Object.fromEntries(
      restored
        .filter((entry) => entry.state === 'unknown')
        .map((entry) => [entry.gate.id, { input: entry.input, gate: entry.gate, phase: 'unknown' }]),
    ),
  )
  const attempts = useRef(new Map(restored.map((entry) => [entry.gate.id, entry.input]))),
    readEpoch = useRef(0),
    mounted = useRef(true),
    mutating = useRef(false)
  const refresh = useCallback(async () => {
    const epoch = ++readEpoch.current
    const response = await api.creative({
      type: 'effectGates',
      projectId,
      ...(sessionId ? { sessionId } : {}),
      includeResolved: true,
    })
    const result = Array.isArray(response.result) ? (response.result as CreativeEffectGateView[]) : []
    if (mounted.current && epoch === readEpoch.current) setGates(result)
    return result
  }, [api, projectId, sessionId])
  useEffect(() => {
    mounted.current = true
    let live = true
    const run = () => {
      void refresh().catch((e) => {
        if (live) setError(creativeErrorMessage(e, language))
      })
    }
    run()
    const timer = setInterval(run, 1500)
    return () => {
      live = false
      mounted.current = false
      readEpoch.current++
      clearInterval(timer)
    }
  }, [refresh, language])
  const visible = (
    creativeVisibleEffectGates(gates, projectId, sessionId, workItemIds) as CreativeEffectGateView[]
  ).filter((gate) => (!gateIds || gateIds.includes(gate.id)) && gate.revision > (acknowledged.current.get(gate.id) ?? -1))
  for (const entry of Object.values(pending))
    if ((!gateIds || gateIds.includes(entry.gate.id)) && inScope(entry.gate, projectId, sessionId, workItemIds) && !visible.some((gate) => gate.id === entry.gate.id))
      visible.push(entry.gate)
  for (const gate of Object.values(recorded))
    if ((!gateIds || gateIds.includes(gate.id)) && inScope(gate, projectId, sessionId, workItemIds) && !visible.some((item) => item.id === gate.id))
      visible.push(gate)
  const activeCount = visible.length
  const phase = Object.values(pending).some(
    (entry) => inScope(entry.gate, projectId, sessionId, workItemIds) && entry.phase === 'unknown',
  )
    ? 'unknown'
    : busy
      ? 'submitting'
      : Object.keys(recorded).length
        ? 'recorded'
        : activeCount
          ? 'pending'
          : 'idle'
  useEffect(() => {
    statusCallback.current?.({ projectId, ...(sessionId ? { sessionId } : {}), phase, activeCount })
  }, [projectId, sessionId, phase, activeCount])
  const clearPending = (id: string) =>
    setPending((values) => {
      const next = { ...values }
      delete next[id]
      return next
    })
  const afterResolved = async (gate: CreativeEffectGateView) => {
    try {
      await refresh()
      await onResolved()
      if (mounted.current) {
        setRecorded((values) => {
          const next = { ...values }
          delete next[gate.id]
          return next
        })
        setDetailId(undefined)
      }
    } catch (e) {
      if (mounted.current) setError(creativeErrorMessage(e, language))
    }
  }
  const acceptRelease = async (gate: CreativeEffectGateView, input: ReleaseInput) => {
    acknowledged.current.set(gate.id, input.expectedRevision)
    clearPending(gate.id)
    setRecorded((values) => ({ ...values, [gate.id]: gate }))
    await afterResolved(gate)
  }
  const release = async (gate: CreativeEffectGateView) => {
    if (mutating.current || pending[gate.id]) return
    const prior = attempts.current.get(gate.id),
      input: ReleaseInput =
        prior?.expectedRevision === gate.revision
          ? prior
          : {
              type: 'resolveEffectGate',
              operationId: crypto.randomUUID(),
              projectId,
              gateId: gate.id,
              expectedRevision: gate.revision,
              reason: reasons[gate.id]?.trim() ?? '',
            }
    try {
      journal.save({ input, gate, state: 'unknown' })
    } catch (e) {
      setError(creativeErrorMessage(e, language))
      return
    }
    attempts.current.set(gate.id, input)
    mutating.current = true
    setBusy(true)
    setError('')
    setPending((values) => ({ ...values, [gate.id]: { input, gate, phase: 'submitting' } }))
    try {
      const response = await api.creative(input),
        receipt = response.result as { gateId?: string; revision?: number; resumedByHuman?: boolean }
      if (
        receipt?.gateId !== gate.id ||
        receipt.revision !== input.expectedRevision + 1 ||
        receipt.resumedByHuman !== true
      )
        throw new Error('creative_effect_gate_receipt_mismatch')
      journal.remove(gate.id)
    } catch (e) {
      if (mounted.current) {
        setPending((values) => ({ ...values, [gate.id]: { input, gate, phase: 'unknown' } }))
        setError(creativeErrorMessage(e, language))
      }
      return
    } finally {
      mutating.current = false
      if (mounted.current) setBusy(false)
    }
    if (mounted.current) await acceptRelease(gate, input)
  }
  const readRelease = async (entry: PendingRelease) => {
    if (mutating.current) return
    mutating.current = true
    setBusy(true)
    setError('')
    try {
      const response = await api.creative({ ...entry.input, type: 'readEffectGateRelease' }),
        result = response.result as CreativeEffectGateReleaseRead
      const gate = result?.gate
      if (!mounted.current) return
      if (gate && (gate.id !== entry.input.gateId || !inScope(gate, projectId, sessionId, workItemIds)))
        throw new Error('creative_effect_gate_receipt_mismatch')
      if (creativeEffectReleaseMatches(result, entry.input)) {
        journal.remove(entry.gate.id)
        await acceptRelease(entry.gate, entry.input)
      } else if (
        result?.state === 'not_recorded' &&
        gate?.revision === entry.input.expectedRevision &&
        gate.value.active === true
      ) {
        journal.save({ input: entry.input, gate: entry.gate, state: 'retryable' })
        clearPending(entry.gate.id)
        setError(
          zh ? '尚未记录这次核对，可以再次确认。' : 'This reconciliation is not recorded. You can confirm again.',
        )
      } else if (
        result?.state === 'not_recorded' &&
        gate &&
        gate.revision > entry.input.expectedRevision &&
        gate.value.active
      ) {
        journal.remove(entry.gate.id)
        attempts.current.delete(entry.gate.id)
        clearPending(entry.gate.id)
        setGates((values) => [...values.filter((item) => item.id !== gate.id), gate])
        setError(
          zh
            ? '出现了新的待核对操作，请检查后再次确认。'
            : 'New actions need reconciliation. Check them before confirming again.',
        )
      } else
        setError(
          zh
            ? '尚未读到这次核对的回执，请再次读取结果。'
            : 'The receipt for this reconciliation is still unavailable. Read the result again.',
        )
    } catch (e) {
      if (mounted.current) setError(creativeErrorMessage(e, language))
    } finally {
      mutating.current = false
      if (mounted.current) setBusy(false)
    }
  }
  const automaticRead = useRef(readRelease)
  automaticRead.current = readRelease
  const automaticEntries = useRef<readonly PendingRelease[]>([])
  automaticEntries.current = Object.values(pending).filter(value => value.phase === 'unknown' && (!gateIds || gateIds.includes(value.gate.id)) && inScope(value.gate, projectId, sessionId, workItemIds))
  useEffect(() => {
    // Only read a previously submitted human decision by its complete original
    // identity. A generic gate snapshot can never acknowledge or release it.
    let next = 0
    const timer = setInterval(() => {
      const entries = automaticEntries.current
      const entry = entries.length ? entries[next++ % entries.length] : undefined
      if (entry) void automaticRead.current(entry)
    }, 1500)
    return () => clearInterval(timer)
  }, [projectId, sessionId])
  const detailGate = visible.find((gate) => gate.id === detailId)
  const action = (gate: CreativeEffectGateView) => {
    const entry = pending[gate.id]
    if (recorded[gate.id]?.revision === gate.revision)
      return (
        <button
          className="secondary-button"
          type="button"
          disabled={busy}
          onClick={() => {
            setError('')
            void afterResolved(gate)
          }}
        >
          {zh ? '刷新会话状态' : 'Refresh chat state'}
        </button>
      )
    if (entry?.phase === 'unknown')
      return (
        <button
          className="primary-button compact-primary"
          type="button"
          data-testid="creative-reconciliation-readback"
          disabled={busy}
          onClick={() => {
            void readRelease(entry)
          }}
        >
          {busy ? (zh ? '正在读取…' : 'Reading…') : zh ? '读取核对结果' : 'Read reconciliation result'}
        </button>
      )
    return (
      <button
        className="primary-button compact-primary"
        type="button"
        data-testid="creative-reconciliation-confirm"
        disabled={busy || !!entry}
        onClick={() => {
          void release(gate)
        }}
      >
        {entry?.phase === 'submitting'
          ? zh
            ? '正在提交核对…'
            : 'Submitting check…'
          : zh
            ? '确认核对并解除阻塞'
            : 'Confirm check and unblock'}
      </button>
    )
  }
  if (!visible.length && !error) return null
  return (
    <section
      className="creative-reconciliation creative-review-list"
      aria-label={zh ? '需要核对的执行' : 'Executions to reconcile'}
      data-review-phase={phase}
    >
      {visible.map((gate) => {
        const entry = pending[gate.id],
          waiting = entry?.phase === 'unknown',
          saved = recorded[gate.id]?.revision === gate.revision
        const scope =
          gate.value.level === 'project'
            ? zh
              ? '整个项目'
              : 'This project'
            : gate.value.level === 'work'
              ? zh
                ? '相关工作'
                : 'Related work'
              : zh
                ? '本会话'
                : 'This chat'
        const status = saved
          ? zh
            ? '核对已记录'
            : 'Check recorded'
          : waiting
            ? zh
              ? '核对回执未知'
              : 'Check receipt unknown'
            : entry
              ? zh
                ? '正在提交核对'
                : 'Submitting check'
              : zh
                ? '执行结果待核对'
                : 'Check execution outcome'
        const tools = [...new Set(gate.value.unknownEffects.map((effect) => creativeToolLabel(effect.tool, language)))]
          .slice(0, 2)
          .join(zh ? '、' : ', ')
        return (
          <article
            className="creative-reconciliation-item creative-review-card"
            key={gate.id}
            data-gate-id={gate.id}
            data-gate-revision={gate.revision}
            data-review-phase={saved ? 'recorded' : (entry?.phase ?? 'pending')}
            aria-busy={entry?.phase === 'submitting'}
          >
            <div className="creative-review-heading">
              <strong>
                {scope} · {status}
              </strong>
              <span className="creative-review-count">
                {zh
                  ? `${gate.value.unknownEffects.length} 项操作`
                  : `${gate.value.unknownEffects.length} ${gate.value.unknownEffects.length === 1 ? 'action' : 'actions'}`}
              </span>
            </div>
            <p className="creative-review-summary">
              {saved
                ? zh
                  ? '原执行结果保持未知；请等待会话状态更新。'
                  : 'The original outcome remains unknown. Waiting for the chat state to update.'
                : waiting
                  ? zh
                    ? '确认是否已记录前，不会再次提交核对。'
                    : 'Read the original receipt before making another confirmation.'
                  : `${tools ? `${tools} · ` : ''}${zh ? '检查实际作品后确认；原请求不会重发。' : 'Check the actual work, then confirm. The original request will not be resent.'}`}
            </p>
            <div className="creative-review-actions">
              <button
                type="button"
                className="ghost-button"
                data-testid="creative-reconciliation-details"
                aria-haspopup="dialog"
                onClick={(event) => {
                  detailOpener.current = event.currentTarget
                  setDetailId(gate.id)
                }}
              >
                {zh ? '查看详情与备注' : 'Details and optional note'}
              </button>
              {action(gate)}
            </div>
          </article>
        )
      })}
      {error ? (
        <p role="alert" className="creative-review-error">
          {error}
        </p>
      ) : null}
      {detailGate ? (
        <ModalSurface
          open
          portal
          labelledBy={detailTitleId}
          openerRef={detailOpener}
          initialFocusRef={detailClose}
          onClose={() => setDetailId(undefined)}
          backdropClassName="creative-review-backdrop"
          surfaceClassName="creative-review-dialog"
        >
          <header className="creative-review-dialog-header">
            <h2 id={detailTitleId}>{zh ? '核对原执行' : 'Check original execution'}</h2>
            <button
              type="button"
              className="icon-button"
              ref={detailClose}
              aria-label={zh ? '关闭核对详情' : 'Close check details'}
              onClick={() => setDetailId(undefined)}
            >
              <X size={18} />
            </button>
          </header>
          <div className="creative-review-dialog-body" data-testid="creative-reconciliation-detail-body">
            <p>
              {zh
                ? '请先查看实际作品，再确认解除本范围的后续操作限制。核对不表示原执行成功，也不会继续旧请求或发送草稿。'
                : 'Inspect the actual work before unblocking subsequent actions in this scope. Recording a check does not mark the original execution successful, continue the old request, or send your draft.'}
            </p>
            <ol className="creative-review-original-actions">
              {detailGate.value.unknownEffects.map((effect, index) => (
                <li key={`${effect.operationId}:${index}`}>
                  <strong>{creativeToolLabel(effect.tool, language)}</strong>
                  <span>
                    {effect.reason === 'runtime_interrupted'
                      ? zh
                        ? '执行中断，结果未确认'
                        : 'Execution interrupted; outcome unconfirmed'
                      : effect.reason === 'cancel_outcome_unknown'
                        ? zh
                          ? '取消结果未确认'
                          : 'Cancellation outcome unconfirmed'
                        : zh
                          ? '未收到确定结果'
                          : 'No confirmed outcome'}
                  </span>
                  <small>
                    {zh ? '原操作' : 'Original action'}: <code>{effect.operationId}</code>
                  </small>
                </li>
              ))}
            </ol>
            <label className="creative-review-note">
              {zh ? '核对结论（可选）' : 'Reconciliation finding (optional)'}
              <input
                aria-label={zh ? '核对结论（可选）' : 'Reconciliation finding (optional)'}
                disabled={
                  busy ||
                  !!pending[detailGate.id] ||
                  !!recorded[detailGate.id] ||
                  attempts.current.get(detailGate.id)?.expectedRevision === detailGate.revision
                }
                value={
                  attempts.current.get(detailGate.id)?.expectedRevision === detailGate.revision
                    ? (attempts.current.get(detailGate.id)?.reason ?? '')
                    : (reasons[detailGate.id] ?? '')
                }
                onChange={(event) => setReasons((values) => ({ ...values, [detailGate.id]: event.target.value }))}
                maxLength={500}
              />
            </label>
            {error ? (
              <p role="alert" className="creative-review-error">
                {error}
              </p>
            ) : null}
          </div>
          <footer className="creative-review-dialog-footer">{action(detailGate)}</footer>
        </ModalSurface>
      ) : null}
    </section>
  )
}
