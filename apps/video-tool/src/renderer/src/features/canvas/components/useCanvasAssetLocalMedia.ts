import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WorkflowDocument, WorkflowLocalMediaRecipeNode } from '@hoodmagic/video-core'
import type { CanvasLocalMediaIdentity, CanvasLocalMediaIpcApi, CanvasLocalMediaReceipt, CanvasLocalMediaRequest } from '../../../../../shared/ipc/canvasLocalMedia'
import { isLocalMediaAsset, localMediaBinding, type LocalMediaAction, type LocalMediaAsset } from './canvasAssetLocalMedia'

export type AssetLocalMediaApi = CanvasLocalMediaIpcApi & {
  getWorkflowForCanvasItem(itemId: string): Promise<WorkflowDocument>
}

type Phase = 'idle' | 'checking' | 'starting' | 'cancelling'
type Issue = 'save' | 'busy' | 'cancel' | 'denied' | 'workflow_av_name_invalid' | 'workflow_av_receipt_pending'
const isReceiptPending = (receipt: CanvasLocalMediaReceipt | undefined) => receipt?.errorCode === 'workflow_av_receipt_pending'
const operationPointers = new Map<string, string>()
const pointer = (key: string, id?: string) => {
  if (id) operationPointers.set(key, id)
  else operationPointers.delete(key)
  try {
    if (id) localStorage.setItem(key, id)
    else localStorage.removeItem(key)
  } catch { /* In-memory read-back remains available. */ }
}
const readPointer = (key: string) => {
  try { return operationPointers.get(key) ?? localStorage.getItem(key) ?? undefined }
  catch { return operationPointers.get(key) }
}

export function useCanvasAssetLocalMedia({ api, node, open, workflow, disabled, getItemId }: {
  api: AssetLocalMediaApi
  node: LocalMediaAsset | WorkflowLocalMediaRecipeNode
  open: boolean
  workflow: WorkflowDocument
  disabled: boolean
  getItemId(): string | undefined
}) {
  const { id: workflowId } = workflow
  const { id: nodeId } = node
  const recipe = node.type === 'local_media_recipe' ? JSON.stringify(node.data.recipe) : undefined
  const binding = node.type === 'local_media_recipe' ? node.id : localMediaBinding(node)
  const storageKey = `hoodmagic.canvas.asset.last-local-media:${JSON.stringify([workflowId, binding])}`
  const [operationId, setOperationId] = useState(() => readPointer(storageKey))
  const [receipt, setReceipt] = useState<CanvasLocalMediaReceipt>()
  const [phase, setPhase] = useState<Phase>('idle')
  const [issue, setIssue] = useState<Issue>()
  const [cancelRequested, setCancelRequested] = useState(false)
  const busy = useRef(false)
  const live = useRef({ workflow, disabled, open })
  live.current = { workflow, disabled, open }
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const matching = useCallback((result: CanvasLocalMediaReceipt | undefined, id: string) =>
    result?.operationId === id && result.workflowId === workflowId && result.nodeId === nodeId ? result : undefined,
  [workflowId, nodeId])

  const check = useCallback(async (id: string) => {
    if (busy.current) return
    busy.current = true
    setPhase('checking')
    try {
      const next = await api.getCanvasLocalMedia({ workflowId, operationId: id })
      if (mounted.current) setReceipt(matching(next, id))
    } catch {
      if (mounted.current) setReceipt(undefined)
    } finally {
      busy.current = false
      if (mounted.current) setPhase('idle')
    }
  }, [api, matching, workflowId])

  const restore = useCallback((id: string) => {
    if (busy.current || readPointer(storageKey)) return
    pointer(storageKey, id)
    setOperationId(id)
    setReceipt(undefined)
    setIssue(undefined)
    void check(id)
  }, [check, storageKey])

  const observedRevision = recipe === undefined ? undefined : workflow.revision
  useEffect(() => {
    if (!open) return
    const id = readPointer(storageKey)
    if (id) void check(id)
  }, [open, storageKey, check, observedRevision])

  const pendingReceipt = isReceiptPending(receipt)
  useEffect(() => {
    if (!open || !operationId || (receipt?.state !== 'running' && !pendingReceipt) || phase !== 'idle') return
    const timer = window.setTimeout(() => { void check(operationId) }, 800)
    return () => window.clearTimeout(timer)
  }, [check, open, operationId, receipt, pendingReceipt, phase])

  const running = receipt?.state === 'running' && !pendingReceipt
  const unknown = Boolean(operationId && (!receipt || receipt.state === 'unknown' || pendingReceipt))
  const start = async (action: LocalMediaAction | Extract<CanvasLocalMediaRequest['action'], { kind: 'run_recipe' }>) => {
    if (disabled || running || unknown || busy.current) return
    busy.current = true
    setIssue(undefined)
    setPhase('starting')
    let identity: CanvasLocalMediaIdentity | undefined
    try {
      const itemId = getItemId()
      if (!itemId) throw new Error('canvas_item_missing')
      const saved = await api.getWorkflowForCanvasItem(itemId)
      if (!mounted.current || !live.current.open || live.current.disabled) return
      const current = live.current.workflow
      const hasBinding = (graph: WorkflowDocument) => {
        const asset = graph.nodes.find(candidate => candidate.id === nodeId)
        if (graph.id !== workflowId) return false
        return asset?.type === 'local_media_recipe'
          ? recipe !== undefined && JSON.stringify(asset.data.recipe) === recipe
          : recipe === undefined && isLocalMediaAsset(asset) && localMediaBinding(asset) === binding
      }
      if (saved.revision !== current.revision || !hasBinding(saved) || !hasBinding(current)) {
        setIssue('save')
        return
      }
      identity = { workflowId, operationId: crypto.randomUUID() }
      pointer(storageKey, identity.operationId)
      setOperationId(identity.operationId)
      setReceipt(undefined)
      setCancelRequested(false)
      const accepted = await api.startCanvasLocalMedia({ ...identity, nodeId, expectedGraphRevision: saved.revision, action })
      if (mounted.current) setReceipt(matching(accepted, identity.operationId))
    } catch (failure) {
      const rejected = failure instanceof Error && /(?:^|Error: )(graph_revision_conflict|local_media_busy|local_media_sender_denied|local_media_source_invalid|workflow_av_name_invalid|workflow_av_receipt_pending)$/u.exec(failure.message)?.[1]
      if (identity && rejected) pointer(storageKey, operationId)
      if (!mounted.current) return
      if (!identity || rejected) {
        setOperationId(operationId)
        setReceipt(receipt)
        setIssue(rejected === 'workflow_av_name_invalid' || rejected === 'workflow_av_receipt_pending' ? rejected : rejected === 'local_media_busy' ? 'busy' : rejected === 'local_media_sender_denied' ||
          rejected === 'local_media_source_invalid' ? 'denied' : 'save')
      }
      // The request may have been accepted before the reply failed. Read the same ID once.
      if (identity && !rejected) {
        try {
          const recovered = await api.getCanvasLocalMedia(identity)
          if (mounted.current) setReceipt(matching(recovered, identity.operationId))
        } catch { /* Leave the operation unknown and available for explicit read-back. */ }
      }
    } finally {
      busy.current = false
      if (mounted.current) setPhase('idle')
    }
  }

  const cancel = async () => {
    if (!operationId || !running || cancelRequested || busy.current) return
    busy.current = true
    setPhase('cancelling')
    setCancelRequested(true)
    setIssue(undefined)
    try { await api.cancelCanvasLocalMedia({ workflowId, operationId }) }
    catch {
      if (mounted.current) { setIssue('cancel'); setCancelRequested(false) }
    } finally {
      busy.current = false
      if (mounted.current) setPhase('idle')
    }
  }

  return { operationId, receipt, phase, issue, running, unknown, cancelRequested, start, cancel, restore,
    check: operationId ? () => check(operationId) : undefined }
}
