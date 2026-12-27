import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  CanvasWorkerRequest,
  CanvasWorkerResult,
  CanvasWorkerSummary,
} from '../../../../shared/creative/canvasWorker'
import type { CreativeApi, CreativeAssistantError, CreativeReadiness } from '../../../../shared/creative/contracts'
import { readCreativeReadinessResult } from '../creative/CreativeReadinessReader'
import { readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import {
  canRollback,
  canStop,
  matchingBatch,
  type Props,
  readSelection,
  readWorkers,
  request,
  selectedNodes,
  selectionKey,
  validateWorker,
} from './canvasAgentScope'

type Action = Exclude<CanvasWorkerRequest['action'], 'list'>
type Operation = Action | 'select' | 'refresh' | 'poll'
type Projection =
  | { type: 'loading' }
  | { type: 'other'; selectionRevision: number }
  | { type: 'ready'; result: CanvasWorkerResult }
  | { type: 'failed'; detail: CreativeAssistantError | undefined; unconfirmed?: 'rollback' | 'stop' }

// Keep only the unresolved ID (not the draft or grants)
// across dock remounts in this renderer. A similar objective in history is not a receipt.
const unresolved = new WeakMap<CreativeApi, Map<string, string>>()
function operations(api: CreativeApi) {
  let ids = unresolved.get(api)
  if (!ids) {
    ids = new Map()
    unresolved.set(api, ids)
  }
  return ids
}
function uncertain(error: CreativeAssistantError | undefined) {
  return (
    !error ||
    error.action === 'review_operation' ||
    error.code === 'assistant_operation_failed' ||
    /unknown|reconciliation|identity_conflict/u.test(error.code)
  )
}

export function useCanvasAgent(p: Props) {
  const { api, task, projectId, sessionId } = p
  const boardId = task.value.workspaceItemId
  const board = useMemo(
    () => ({ projectId, sessionId, boardId, taskId: task.id, taskRevision: task.revision }),
    [projectId, sessionId, boardId, task.id, task.revision],
  )
  const validTask =
    task.projectId === projectId &&
    task.kind === 'task' &&
    task.value.taskKind === 'canvas' &&
    task.value.phase === 'committed'
  const owner = JSON.stringify([projectId, sessionId, boardId])
  const latest = useRef(p)
  const active = useRef<{ action: Operation } | null>(null)
  const [view, setView] = useState<Projection>({ type: 'loading' })
  const [pending, setPending] = useState<Operation>()
  const [pendingWorkId, setPendingWorkId] = useState<string>()
  const [includeShotText,setIncludeShotText]=useState(false)
  const referenceKey=selectionKey(p.references)
  useLayoutEffect(()=>{setIncludeShotText(false)},[referenceKey,api,owner])
  // Switching to the assistant unmounts this panel. Keep its text local to the open board.
  const [draft, setDraft] = useState(() => p.draftCache?.get(owner) ?? '')
  useLayoutEffect(() => {
    if (draft) p.draftCache?.set(owner, draft)
    else p.draftCache?.delete(owner)
  }, [p.draftCache, owner, draft])
  // Local board tools and history do not depend on the model or its runtime.
  const [readiness, setReadiness] = useState<CreativeReadiness | null>()
  const statusEpoch = useRef(0)
  const checkModel = useCallback(async () => {
    const epoch = ++statusEpoch.current
    setReadiness(undefined)
    try {
      const status = readCreativeReadinessResult(await api.creative({ type: 'readiness', projectId, sessionId }))
      if (epoch === statusEpoch.current) setReadiness(status ?? null)
    } catch {
      if (epoch === statusEpoch.current) setReadiness(null)
    }
  }, [api, projectId, sessionId])
  useLayoutEffect(() => {
    if (!validTask) return
    void checkModel()
    window.addEventListener('hoodmagic:creative-readiness-changed', checkModel)
    return () => {
      statusEpoch.current++
      window.removeEventListener('hoodmagic:creative-readiness-changed', checkModel)
    }
  }, [checkModel, validTask])
  useLayoutEffect(() => {
    if (latest.current.api !== p.api) setDraft('')
    latest.current = p
  })

  // Background reads never overlap. An explicit selection or write supersedes a
  // slow poll, and owns the entire round trip, including the follow-up list.
  const refresh = useCallback(
    async (action: 'refresh' | 'poll' | 'select', selectRevision?: number) => {
      if (active.current && (action === 'poll' || active.current.action !== 'poll')) return
      const ticket = { action }
      active.current = ticket
      if (action !== 'poll') setPending(action)
      try {
        if (!validTask) throw new Error('Invalid task')
        const { selected, selectionRevision } = await readSelection(api, board, selectRevision)
        if (active.current !== ticket) return
        if (!selected) {
          setView({ type: 'other', selectionRevision })
          return
        }
        setView((previous) =>
          previous.type === 'ready' && previous.result.selectionRevision === selectionRevision
            ? previous
            : { type: 'loading' },
        )
        const { projectId, sessionId, boardId } = board
        const scope = { projectId, sessionId, boardId, selectionRevision }
        const lookupOperationId = unresolved.get(api)?.get(owner)
        const result = lookupOperationId
          ? validateWorker(await request(api,{type:'canvasWorker',action:'list',...scope,lookupOperationId}),scope)
          : await readWorkers(api,scope)
        if (lookupOperationId && result.confirmedOperationId===lookupOperationId && result.workItemId &&
            result.workers.some(w=>!w.historical && w.workItemId===result.workItemId) && operations(api).get(owner)===lookupOperationId) {
          operations(api).delete(owner)
          if(active.current===ticket) setDraft('')
        }
        for (const work of result.workers) {
          if (work.historical || active.current!==ticket) continue
          for (const control of ['stop','rollback'] as const) {
            const key=control==='stop'?stopKey(work):rollbackKey(work)
            const operationId=unresolved.get(api)?.get(key)
            if (!operationId || (control==='stop'?canStop(work):!work.batch?.rolledBack)) continue
            const receipt=validateWorker(await request(api,{type:'canvasWorker',action:'list',...scope,
              lookupWork:{action:control,operationId,workItemId:work.workItemId}}),scope)
            if(receipt.confirmedOperationId===operationId && receipt.workItemId===work.workItemId && operations(api).get(key)===operationId)
              operations(api).delete(key)
          }
        }
        if (active.current === ticket) setView({ type: 'ready', result })
      } catch (cause) {
        if (active.current === ticket) setView({ type: 'failed', detail: readCreativeBridgeError(cause) })
      } finally {
        if (active.current === ticket) {
          active.current = null
          setPending(undefined)
        }
      }
    },
    [api, board, validTask],
  )

  useLayoutEffect(() => {
    setView({ type: 'loading' })
    setPendingWorkId(undefined)
    void refresh('refresh')
    return () => {
      active.current = null
    }
  }, [refresh])

  // Never silently restore a revoked grant or clear an error with the next tick.
  const polling = view.type !== 'failed'
  useLayoutEffect(() => {
    if (!polling) return
    const timer = setInterval(() => {
      void refresh('poll')
    }, 2500)
    return () => clearInterval(timer)
  }, [refresh, polling])

  const result = view.type === 'ready' ? view.result : undefined
  const nodes = result && selectedNodes(p, result.workflowRevision)
  const blockedId = unresolved.get(api)?.get(owner)
  const rollbackKey = (work: CanvasWorkerSummary) =>
    JSON.stringify([owner, 'rollback', work.workItemId, work.batch?.operationId])
  const stopKey = (work: CanvasWorkerSummary) => JSON.stringify([owner, 'stop', work.workItemId])
  const unknownStop = (work: CanvasWorkerSummary) => unresolved.get(api)?.get(stopKey(work))
  const unknownRollback = (work: CanvasWorkerSummary) => unresolved.get(api)?.get(rollbackKey(work))
  const modelReady = !!readiness && readiness.runtime.state === 'ready' &&
    ['ready','untested','retest_required'].includes(readiness.model.state) &&
    !readiness.blockers.some(item => item.scope === 'runtime' || item.scope === 'model')
  const canSend = modelReady && !!result && !pending && !blockedId && !result.takenOver && !!nodes && !!draft.trim()

  async function submit(action: Action, work?: CanvasWorkerSummary) {
    if (!result || pending || (active.current && active.current.action !== 'poll')) return
    if (action === 'delegate' && (!canSend || operations(api).has(owner))) return
    if (action === 'rollback' && (!work || !canRollback(result, work) || unknownRollback(work))) return
    if (action === 'stop' && (!work || result.takenOver || !canStop(work) || unknownStop(work))) return
    const operationKey = work ? (action === 'stop' ? stopKey(work) : rollbackKey(work)) : owner
    setPendingWorkId(work?.workItemId)
    const ticket = { action }
    active.current = ticket
    setPending(action)
    const scope = { projectId, sessionId, boardId, selectionRevision: result.selectionRevision }
    const captured = selectionKey(p.references)
    const operationId = crypto.randomUUID()
    const ids = operations(api)
    const base = { type: 'canvasWorker' as const, ...scope, operationId }
    try {
      let input: CanvasWorkerRequest
      if (action === 'delegate' || action === 'rollback' || action === 'stop') {
        // Stopping one job must not flush graph edits, submit the draft or take over the board.
        if (action !== 'stop') await p.beforeSubmit()
        if (active.current !== ticket) return
        // The save barrier can invalidate a selection, a graph revision or a published batch.
        const fresh = await readWorkers(api, scope)
        if (active.current !== ticket) return
        if (fresh.takenOver) {
          setView({ type: 'ready', result: fresh })
          return
        }
        if (action === 'stop') {
          const target = fresh.workers.find((item) => item.workItemId === work?.workItemId)
          if (!target || !canStop(target)) {
            setView({ type: 'ready', result: fresh })
            return
          }
          input = { ...base, action, workItemId: target.workItemId }
        } else if (action === 'rollback') {
          if (!work?.batch || !canRollback(fresh, work)) throw new Error('Batch changed')
          input = {
            ...base,
            action,
            workItemId: work.workItemId,
            sourceOperationId: work.batch.operationId,
            expectedWorkflowRevision: work.batch.workflowRevision,
          }
        } else {
          if (
            !nodes ||
            fresh.workflowRevision !== result.workflowRevision ||
            selectionKey(latest.current.references) !== captured ||
            !selectedNodes(latest.current, fresh.workflowRevision)
          ) {
            throw new Error('Selection changed')
          }
          input = {
            ...base,
            action,
            objective: draft.trim(),
            reviewChanges:true,
            ...(includeShotText?{includeShotText:true as const}:{}),
            selectedNodeIds: nodes,
            expectedWorkflowRevision: result.workflowRevision,
          }
        }
        if (ids.has(operationKey)) return
        ids.set(operationKey, operationId)
      } else {
        input = { ...base, action }
      }
      const next = validateWorker(await request(api, input), scope)
      if (input.action === 'stop') {
        // Main can return a list without a top-level ID, including a natural finish
        // racing this request. Display its actual state, never assume cancellation.
        const target = next.workers.find((item) => item.workItemId === input.workItemId)
        if (
          (next.workItemId !== undefined && next.workItemId !== input.workItemId) ||
          !target ||
          target.historical ||
          canStop(target)
        )
          throw new Error('Unconfirmed stop')
      }
      if (input.action === 'delegate' && (typeof next.workItemId !== 'string' || !next.workItemId.trim()))
        throw new Error('Missing receipt')
      if (
        input.action === 'rollback' &&
        (!work ||
          next.workItemId !== input.workItemId ||
          !matchingBatch(next, work)?.rolledBack ||
          next.workflowRevision <= input.expectedWorkflowRevision)
      )
        throw new Error('Unconfirmed rollback')
      if (ids.get(operationKey) === operationId) ids.delete(operationKey)
      if (active.current !== ticket) return
      setView({ type: 'ready', result: next })
      if (action === 'delegate') {
        setDraft('')
        if (selectionKey(latest.current.references) === captured) latest.current.clearReferences()
      }
    } catch (cause) {
      const detail = readCreativeBridgeError(cause)
      if (ids.get(operationKey) === operationId && !uncertain(detail)) ids.delete(operationKey)
      if (active.current === ticket) {
        setView({
          type: 'failed',
          detail,
          ...((action === 'rollback' || action === 'stop') && ids.get(operationKey) === operationId
            ? { unconfirmed: action }
            : {}),
        })
      }
    } finally {
      if (active.current === ticket) {
        active.current = null
        setPending(undefined)
        setPendingWorkId(undefined)
      }
    }
  }

  return {
    view,
    result,
    nodes,
    draft,
    setDraft,
    includeShotText,setIncludeShotText,
    pending,
    blockedId,
    canSend,
    readiness,
    checkModel,
    modelReady,
    submit,
    refresh,
    pendingWorkId,
    unknownRollback,
    unknownStop,
  }
}
