import { generationOwnerIdentity } from '@hoodmagic/generation-core'
import { parseCanonicalUsageMetric } from '../../shared/usage/canonicalUsage'
import type { CanonicalUsageMetric } from '../../shared/usage/canonicalUsageTypes'

export type CanonicalUsageReceiptTarget = Readonly<{ kind: 'run' | 'legacy_image_task' | 'legacy_video_task'; id: string }>
export type CanonicalUsageReceipt = Readonly<{ target: CanonicalUsageReceiptTarget; metrics: readonly CanonicalUsageMetric[]; observedAt: string }>
type Writer = (receipt: CanonicalUsageReceipt) => Promise<void>
let writer: Writer | undefined

/** Process-local Main service. It is deliberately absent from every renderer/preload API. */
export function installCanonicalUsageReceiptWriter(next: Writer): () => void {
  if (writer && writer !== next) throw new Error('usage_receipt_writer_already_installed')
  writer = next
  return () => { if (writer === next) writer = undefined }
}

export async function recordCanonicalUsageReceipt(target: CanonicalUsageReceiptTarget, metrics: readonly CanonicalUsageMetric[], observedAt = new Date().toISOString()): Promise<void> {
  if (!writer || !metrics.length) return
  if (!['run', 'legacy_image_task', 'legacy_video_task'].includes(target.kind) || metrics.length > 21) throw new Error('usage_receipt_invalid')
  const safeTarget = Object.freeze({ kind: target.kind, id: generationOwnerIdentity(target.id, 'usage target') })
  const safeMetrics = Object.freeze(metrics.map(parseCanonicalUsageMetric))
  if (!Number.isFinite(Date.parse(observedAt))) throw new Error('usage_receipt_invalid_time')
  await writer(Object.freeze({ target: safeTarget, metrics: safeMetrics, observedAt: new Date(observedAt).toISOString() }))
}
