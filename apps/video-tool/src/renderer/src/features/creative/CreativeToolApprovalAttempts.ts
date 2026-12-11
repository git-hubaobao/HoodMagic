import type { CreativeToolApproval } from '../../../../shared/creative/contracts'
import type { CreativeToolApprovalResolution } from '../../../../shared/creative/approvals'

export type CreativeApprovalAttempt = Readonly<{ original: CreativeToolApprovalResolution; item: CreativeToolApproval }>
const key = 'creative-tool-approval-attempts-v1'

/** A recovery identity, never an approval authority. Only Main's exact original
 * operation read can acknowledge this entry after a lost response or remount. */
export class CreativeToolApprovalAttempts {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = typeof localStorage === 'undefined' ? undefined : localStorage) {}
  list(): readonly CreativeApprovalAttempt[] {
    try {
      const values: unknown = JSON.parse(this.storage?.getItem(key) ?? '[]')
      if (!Array.isArray(values)) return []
      return values.filter((value): value is CreativeApprovalAttempt => {
        const input = value?.original, item = value?.item
        return typeof input?.operationId === 'string' && !!input.operationId && input.operationId.length <= 256
          && typeof input.projectId === 'string' && typeof input.sessionId === 'string' && typeof input.approvalId === 'string'
          && Number.isSafeInteger(input.expectedRevision) && input.expectedRevision > 0
          && ['approve', 'reject'].includes(input.decision) && item?.id === input.approvalId
          && item.projectId === input.projectId && item.sessionId === input.sessionId && item.revision === input.expectedRevision
          && item.status === 'pending' && typeof item.toolName === 'string'
          && typeof item.summary?.zh === 'string' && typeof item.summary?.en === 'string'
          && typeof item.createdAt === 'string' && typeof item.updatedAt === 'string'
      })
    } catch { return [] }
  }
  save({ original, item }: CreativeApprovalAttempt): void {
    if (!this.storage) throw new Error('creative_approval_recovery_storage_unavailable')
    const safe: CreativeApprovalAttempt = {
      original: { operationId: original.operationId, projectId: original.projectId, sessionId: original.sessionId, approvalId: original.approvalId, expectedRevision: original.expectedRevision, decision: original.decision },
      item: { id: item.id, projectId: item.projectId, sessionId: item.sessionId, revision: item.revision, ...(item.turnId ? { turnId: item.turnId } : {}), ...(item.workItemId ? { workItemId: item.workItemId } : {}), status: 'pending', toolName: item.toolName, summary: { zh: item.summary.zh, en: item.summary.en }, createdAt: item.createdAt, updatedAt: item.updatedAt },
    }
    this.storage.setItem(key, JSON.stringify([...this.list().filter(value => value.original.projectId !== original.projectId || value.original.sessionId !== original.sessionId || value.original.approvalId !== original.approvalId), safe]))
  }
  remove(original: CreativeToolApprovalResolution): void {
    if (!this.storage) return
    this.storage.setItem(key, JSON.stringify(this.list().filter(value => value.original.operationId !== original.operationId || value.original.projectId !== original.projectId || value.original.sessionId !== original.sessionId)))
  }
}
