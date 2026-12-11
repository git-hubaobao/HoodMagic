import { useEffect, useRef, useState } from 'react'
import type { CreativeRecord, CreativeTarget } from '../../../../shared/creative/contracts'
import type { CreativeToolReceipt } from '../../../../shared/creative/tools'
import type { NativeContinuationState } from '../../../../shared/nativeTools/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeArtifactLocator } from './CreativeArtifactLocator'
import { creativeErrorMessage } from './creativeErrorMessage'
import { creativeObjectIdentity, type CreativeObjectOpener } from './creativeObjectNavigation'

type Continuation = CreativeRecord<{
  sessionId: string; turnId: string; workItemId?: string; sourceOperationId: string
  objective: string; state: NativeContinuationState; sourceTargets?: readonly CreativeTarget[]
  runtimeInputOperationId?: string; dispatchClaimId?: string; observedInputPhase?: string
  receipt?: CreativeToolReceipt; error?: string
}>
const states: Record<NativeContinuationState, readonly [string, string]> = {
  waiting_native: ['等待原生任务', 'Waiting for native task'], waiting_original: ['等待原件', 'Waiting for original'],
  ready: ['准备继续', 'Ready to continue'], dispatching: ['正在继续', 'Continuing'], completed: ['后续执行已完成', 'Follow-up completed'],
  waiting_user: ['需要你处理', 'Needs your attention'], paused: ['后续执行已暂停', 'Follow-up paused'],
  cancelled: ['后续执行已取消', 'Follow-up cancelled'], reconciliation_required: ['执行结果待核对', 'Outcome requires reconciliation'],
}
const reasons: Record<string, readonly [string, string]> = {
  execution_stopped: ['已通过当前会话控制停止。', 'Stopped through the current conversation controls.'],
  original_unavailable: ['原生任务已有结果，原件暂不可用。', 'The native result exists; its original is not available yet.'],
  source_failed_or_cancelled: ['源任务已失败或取消，需先检查原任务。', 'The source failed or was cancelled. Inspect its original task.'],
  source_outcome_unknown: ['源任务结果尚未确认，请核对原始操作。', 'The source outcome is unconfirmed. Inspect the original operation.'],
  continuation_delivery_not_verified: ['后续执行尚未通过成果核验。', 'The follow-up delivery has not been verified.'],
  continuation_input_stopped: ['后续输入已停止。', 'The follow-up input was stopped.'],
  continuation_input_rejected: ['后续输入尚未提交，请检查当前决定与权限。', 'The follow-up input was not submitted. Check current decisions and permissions.'],
  continuation_input_unknown: ['后续输入结果尚未确认，请核对原始操作。', 'The follow-up input outcome is unconfirmed. Inspect the original operation.'],
  continuation_permission_or_target_changed: ['权限或目标已变化，请检查当前对象。', 'Permissions or the target changed. Inspect the current object.'],
  continuation_dispatch_receipt_missing: ['后续执行缺少原回执，需核对原操作。', 'The original follow-up receipt is missing. Reconcile the original operation.'],
  continuation_dispatch_rejected: ['后续执行尚未提交，请检查当前会话。', 'The follow-up was not submitted. Check the current conversation.'],
  continuation_dispatch_unknown: ['后续执行结果尚未确认，请核对原始操作。', 'The follow-up outcome is unconfirmed. Inspect the original operation.'],
}

/** State and exact-input reconciliation stay in the owning conversation.
 * Existing composer controls retain pause/stop/resume authority. */
export function CreativeNativeContinuations({ api, projectId, sessionId, refreshVersion, language, onOpen }: Readonly<{
  api: VideoToolApi; projectId: string; sessionId: string; refreshVersion: number; language: 'zh' | 'en'; onOpen: CreativeObjectOpener
}>) {
  const [items, setItems] = useState<readonly Continuation[]>([]), [error, setError] = useState<unknown>()
  const [readVersion, setReadVersion] = useState(0)
  const epoch = useRef(0), latest = useRef(0), scope = useRef('')
  useEffect(() => {
    const captured = ++epoch.current, currentScope = JSON.stringify([projectId, sessionId])
    if (scope.current !== currentScope) { scope.current = currentScope; setItems([]) }
    setError(undefined)
    let live = true
    const read = async () => {
      const request = ++latest.current
      try {
        const response = await api.creative({ type: 'nativeContinuations', projectId, sessionId })
        if (!live || captured !== epoch.current || request !== latest.current) return
        const rows = Array.isArray(response.result) ? response.result as Continuation[] : []
        setItems(rows.filter(row => row.projectId === projectId && row.value?.sessionId === sessionId && Object.hasOwn(states, row.value.state)))
        setError(undefined)
      } catch (cause) { if (live && captured === epoch.current && request === latest.current) setError(cause) }
    }
    void read()
    const timer = setInterval(() => { void read() }, 4000)
    return () => { live = false; epoch.current++; clearInterval(timer) }
  }, [api, projectId, sessionId, refreshVersion, readVersion])
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  if (!items.length && !error) return null
  return <section className="creative-native-continuations" aria-label={c('后续执行', 'Follow-up execution')} data-session-id={sessionId}>
    {items.map(item => <ContinuationCard key={item.id} {...{ item, api, projectId, language, onOpen }} onReconciled={() => setReadVersion(value => value + 1)} />)}
    {error ? <p role="alert">{creativeErrorMessage(error, language)}</p> : null}
  </section>
}
function ContinuationCard({ item, api, projectId, language, onOpen, onReconciled }: Readonly<{ item: Continuation; api: VideoToolApi; projectId: string; language: 'zh' | 'en'; onOpen: CreativeObjectOpener; onReconciled: () => void }>) {
  const [expanded, setExpanded] = useState(false), index = language === 'zh' ? 0 : 1, c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [checking, setChecking] = useState(false), [checkError, setCheckError] = useState<unknown>()
  const canReconcile = !!item.value.runtimeInputOperationId && !!item.value.dispatchClaimId && !['completed', 'cancelled'].includes(item.value.state)
  const reconcile = async () => {
    if (checking || !canReconcile) return
    setChecking(true); setCheckError(undefined)
    try {
      await api.creative({ type: 'reconcileNativeContinuation', projectId, sessionId: item.value.sessionId, continuationId: item.id, expectedRevision: item.revision, runtimeInputOperationId: item.value.runtimeInputOperationId!, dispatchClaimId: item.value.dispatchClaimId! })
    } catch (cause) { setCheckError(cause) }
    finally { setChecking(false); onReconciled() }
  }
  const refs = [...item.value.sourceTargets ?? [], ...item.value.receipt?.targets ?? [], ...item.value.receipt?.artifacts ?? []].filter((target, position, all) => all.findIndex(ref => creativeObjectIdentity(ref) === creativeObjectIdentity(target)) === position)
  const reason = item.value.error ? reasons[item.value.error]?.[index] ?? c('后续执行需要检查，请核对原始操作。', 'The follow-up needs checking. Inspect the original operation.') : undefined
  return <details className="creative-work-item creative-activity" data-continuation-id={item.id} data-continuation-state={item.value.state} data-source-operation-id={item.value.sourceOperationId} onToggle={event => { if (event.target === event.currentTarget) setExpanded(event.currentTarget.open) }}>
    <summary>{states[item.value.state][index]} · {item.value.objective}</summary>
    {expanded ? <>
      {refs.map(target => <CreativeArtifactLocator key={creativeObjectIdentity(target)} api={api} projectId={projectId} target={target} language={language} onOpen={onOpen} />)}
      {canReconcile ? <button type="button" disabled={checking} onClick={() => { void reconcile() }}>{checking ? c('正在核对…', 'Checking…') : c('核对原输入', 'Inspect original input')}</button> : null}
      {checkError ? <p role="alert">{creativeErrorMessage(checkError, language)}</p> : null}
      {reason || item.value.receipt?.diagnostics?.length ? <details className="creative-activity"><summary>{c('诊断详情', 'Diagnostic details')}</summary>{reason ? <p>{reason}</p> : null}{item.value.receipt?.diagnostics?.map((diagnostic, position) => <p key={`${diagnostic.code}:${position}`}>{language === 'zh' ? diagnostic.messageZh : diagnostic.messageEn}</p>)}<small>{c('原始操作', 'Original operation')}: {item.value.sourceOperationId}</small></details> : null}
    </> : null}
  </details>
}
