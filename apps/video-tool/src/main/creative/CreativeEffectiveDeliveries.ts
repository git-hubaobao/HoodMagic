import type { RuntimeToolReceipt } from './runtime/contracts'

/** Receipts are Main-produced and already scope-bound by the caller. A later
 * collection observes the same source; it never authorizes another submit.
 * Retain uncertain source receipts so a collection cannot release their gate. */
export function effectiveCreativeDeliveries(receipts: readonly RuntimeToolReceipt[]): readonly RuntimeToolReceipt[] {
  const latest = new Map<string, RuntimeToolReceipt>()
  for (const receipt of receipts) {
    const source = receipt.tool === 'delivery_collect' && receipt.result && typeof receipt.result === 'object'
      ? (receipt.result as { sourceOperationId?: unknown }).sourceOperationId : undefined
    if (typeof source === 'string') latest.set(source, receipt)
  }
  return receipts.filter(receipt => {
    const result = receipt.result as { sourceOperationId?: unknown } | undefined
    if (receipt.tool === 'delivery_collect' && typeof result?.sourceOperationId === 'string') {
      return receipt.state === 'outcome_unknown' || latest.get(result.sourceOperationId) === receipt
    }
    return !(['accepted', 'waiting'].includes(receipt.state) && latest.get(receipt.operationId)?.state === 'completed')
  })
}
