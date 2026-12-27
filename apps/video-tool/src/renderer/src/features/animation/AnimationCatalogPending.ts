import type { AnimationCatalogItem, AnimationCreate, AnimationDeletionImpact } from '../../../../shared/animation/contracts'

export type AnimationCatalogDialog = Readonly<{ kind: 'create' | 'rename' | 'duplicate' | 'projects' | 'trash' | 'purge' | 'restore'; operationId: string; item?: AnimationCatalogItem; impact?: AnimationDeletionImpact }>
export type AnimationCatalogPending = Readonly<{ dialog: AnimationCatalogDialog; name: string; template: AnimationCreate['template']; width: number; height: number; seconds: number; projectIds: readonly string[] }>
const key = 'hoodmagic.animation.catalog.pending.v1'

/** This is only a recoverable UI request. Main still validates its IDs, CAS,
 * permissions and receipts. Loading it never submits an operation. */
export function loadAnimationCatalogPending(): AnimationCatalogPending | undefined {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return undefined
    const value = JSON.parse(raw) as AnimationCatalogPending
    if (!value || !['create', 'rename', 'duplicate', 'projects', 'trash', 'purge', 'restore'].includes(value.dialog?.kind) || typeof value.dialog.operationId !== 'string' || !value.dialog.operationId || typeof value.name !== 'string' || !['blank', 'title', 'product', 'information', 'remotion-title'].includes(value.template) || ![value.width, value.height, value.seconds].every(Number.isFinite) || !Array.isArray(value.projectIds) || value.projectIds.some(id => typeof id !== 'string') || value.dialog.kind !== 'create' && (!value.dialog.item || typeof value.dialog.item.id !== 'string' || !Number.isSafeInteger(value.dialog.item.revision))) return undefined
    return value
  } catch { return undefined }
}
export function saveAnimationCatalogPending(value: AnimationCatalogPending): void { localStorage.setItem(key, JSON.stringify(value)) }
export function clearAnimationCatalogPending(): void { localStorage.removeItem(key) }
