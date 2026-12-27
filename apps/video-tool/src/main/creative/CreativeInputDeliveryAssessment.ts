import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeDeliveryVerifierPort } from './tools/CreativeDeliveryVerifier'
import type { RuntimeToolReceipt } from './runtime/contracts'
import { effectiveCreativeDeliveries } from './CreativeEffectiveDeliveries'

export type CreativeInputDeliveryAssessment = Readonly<{
  verified: boolean
  delivery: 'not_required' | 'pending' | 'ready' | 'blocked'
  reason?: 'receipt_unavailable' | 'verifier_unavailable' | 'outcome_unknown' | 'cancelled' | 'invalid_receipt' | 'no_substantive_content'
}>

/** Reconstruct only Main's committed receipt. The model's final text and
 * artifact titles never determine whether native work has been delivered. */
export function runtimeDeliveryReceipt(receipt: CreativeToolReceipt): RuntimeToolReceipt {
  const result = receipt.result as { documentId?: unknown; revision?: unknown } | undefined
  const targetRefs = receipt.tool === 'project_document' && typeof result?.documentId === 'string' && Number.isSafeInteger(result.revision)
    ? [{ kind: 'document', id: result.documentId, revision: result.revision }]
    : receipt.artifacts
  return { ...receipt, state: receipt.phase, targetRefs }
}

/** This assessment concerns performed native work. No recorded native work
 * means not_required; it never proves an unexpressed natural-language goal.
 * Accepted work stays pending until its own exact result is collected. */
export async function assessCreativeInputDelivery(input: {
  projects: { get(kind: 'operation' | 'work', id: string): Promise<CreativeRecord | undefined> }
  verifier?: CreativeDeliveryVerifierPort
  projectId: string; sessionId: string; workItemId?: string; turn: CreativeRecord
}): Promise<CreativeInputDeliveryAssessment> {
  const ids = Array.isArray(input.turn.value.toolOperationIds) ? input.turn.value.toolOperationIds : []
  if (!ids.length) return { verified: true, delivery: 'not_required' }
  if (!input.verifier) return { verified: false, delivery: 'blocked', reason: 'verifier_unavailable' }
  const receipts: RuntimeToolReceipt[] = []
  let delegatedDelivery = false
  for (const id of ids) {
    if (typeof id !== 'string') return { verified: false, delivery: 'blocked', reason: 'receipt_unavailable' }
    const record = await input.projects.get('operation', id), receipt = record?.value.receipt as CreativeToolReceipt | undefined
    if (record?.projectId !== input.projectId || record.value.phase !== 'completed' || !receipt || receipt.operationId !== id || receipt.projectId !== input.projectId || receipt.sessionId !== input.sessionId || receipt.workItemId !== input.workItemId)
      return { verified: false, delivery: 'blocked', reason: 'receipt_unavailable' }
    if (receipt.tool === 'harness_delegate') {
      const workId = (receipt.result as { workItemId?: unknown } | undefined)?.workItemId
      const work = typeof workId === 'string' && workId === id ? await input.projects.get('work', workId) : undefined
      if (!work || work.projectId !== input.projectId || work.value.sessionId !== input.sessionId || work.value.reviewRequired === true)
        return { verified: false, delivery: 'blocked', reason: 'receipt_unavailable' }
      if (['queued', 'ready', 'running', 'waiting_dependency', 'waiting_generation', 'waiting_user', 'paused'].includes(String(work.value.state)))
        return { verified: false, delivery: 'pending' }
      if (work.value.state !== 'succeeded' || !Array.isArray(work.value.deliveries) || !work.value.deliveries.length)
        return { verified: false, delivery: 'blocked', reason: 'invalid_receipt' }
      const offset = (work.value.continuation as { deliveryOffset?: unknown } | undefined)?.deliveryOffset ?? 0
      if (!Number.isSafeInteger(offset) || Number(offset) < 0 || Number(offset) > work.value.deliveries.length)
        return { verified: false, delivery: 'blocked', reason: 'invalid_receipt' }
      const deliveries = effectiveCreativeDeliveries((work.value.deliveries as RuntimeToolReceipt[]).slice(Number(offset)))
      if (deliveries.some(item => ['accepted', 'waiting'].includes(item.state))) return { verified: false, delivery: 'pending' }
      const assessment = await input.verifier.aggregate({ projectId: input.projectId, sessionId: input.sessionId, id: work.id }, deliveries)
      if (!assessment.verified || assessment.delivery !== 'ready') return { verified: false, delivery: 'blocked', reason: assessment.reason ?? 'invalid_receipt' }
      delegatedDelivery = true
      continue
    }
    receipts.push(runtimeDeliveryReceipt(receipt))
  }
  const current = effectiveCreativeDeliveries(receipts)
  // A readback of the exact already-admitted source can settle waiting, but
  // cannot turn an ambiguous write into success or authorize a re-submission.
  const observed = (state: 'cancelled' | 'outcome_unknown') => current.some(receipt => {
    const result = receipt.result as { sourceOperationId?: unknown } | undefined
    return receipt.tool === 'delivery_collect' && receipt.state === state && receipts.some(source => source.operationId === result?.sourceOperationId)
  })
  if (observed('outcome_unknown')) return { verified: false, delivery: 'blocked', reason: 'outcome_unknown' }
  if (observed('cancelled')) return { verified: false, delivery: 'blocked', reason: 'cancelled' }
  if (current.some(receipt => ['accepted', 'waiting'].includes(receipt.state))) return { verified: false, delivery: 'pending' }
  if (!current.length && delegatedDelivery) return { verified: true, delivery: 'ready' }
  const assessment=await input.verifier.aggregate({ projectId: input.projectId, sessionId: input.sessionId, ...(input.workItemId ? { id: input.workItemId } : {}) }, current)
  // An empty board is setup. Its verified worker can own the actual content.
  if(delegatedDelivery&&assessment.reason==='no_substantive_content'&&current.every(r=>r.tool==='project_create_task'))return {verified:true,delivery:'ready'}
  return assessment
}
