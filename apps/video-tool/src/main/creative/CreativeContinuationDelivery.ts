import type { CreativeToolReceipt } from '../../shared/creative/tools'

/** Completion is a statement about all authoritative originals in a write,
 * never just a successful subset or an ended model response. */
export function verifiedContinuationDelivery(receipt: CreativeToolReceipt): boolean {
  if (receipt.phase !== 'completed' || receipt.execution !== 'succeeded' || receipt.delivery !== 'ready' || !receipt.artifacts.length) return false
  const result = receipt.result as { proofs?: readonly { state: string; terminalFailure?: boolean; ref?: { kind: string; id: string; parentId?: string } }[] } | undefined
  const proofs = result?.proofs
  if (!proofs?.length || proofs.some(proof => proof.state !== 'completed' || proof.terminalFailure)) return false
  return receipt.artifacts.every(ref => proofs.some(proof => proof.ref?.kind === ref.kind && proof.ref.id === ref.id && proof.ref.parentId === ref.parentId))
}
