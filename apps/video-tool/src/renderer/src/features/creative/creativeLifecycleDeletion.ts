import type { CreativeRequest, CreativeResponse } from '../../../../shared/creative/contracts'
import { readCreativeBridgeError } from '../../../../shared/creative/errorBridge'
import type { CreativeProjectDeletionImpact, CreativeProjectDeletionReceipt } from '../../../../shared/creative/projectDeletion'
import type { CreativeSessionDeletionImpact, CreativeSessionDeletionReceipt } from '../../../../shared/creative/sessionDeletion'
import { creativeErrorMessage } from './creativeErrorMessage'

export type LifecycleDeleteTarget = Readonly<{ projectId: string; projectTitle: string; sessionId?: string; title: string; revision?: number }>
type DeleteCommand = Extract<CreativeRequest, { type: 'deleteProject' | 'deleteSession' }>
export type PendingLifecycleDelete = Readonly<{ target: LifecycleDeleteTarget; command: DeleteCommand }>
export const lifecycleDeleteId = ({ projectId, sessionId }: LifecycleDeleteTarget) => JSON.stringify([projectId,sessionId])
const reviewKey = 'hoodmagic:creative-deletion-review-targets'
const pendingKey = ({ projectId, sessionId }: LifecycleDeleteTarget) => sessionId
  ? `hoodmagic:creative-session-deletion:${JSON.stringify([projectId,sessionId])}` : `hoodmagic:creative-project-deletion:${projectId}`

export function loadLifecycleDeletes(): PendingLifecycleDelete[] {
  try {
    const targets = JSON.parse(localStorage.getItem(reviewKey) ?? '[]') as LifecycleDeleteTarget[]
    if (!Array.isArray(targets)) return []
    return targets.flatMap<PendingLifecycleDelete>(target => {
      if (!target || typeof target.projectId !== 'string' || typeof target.projectTitle !== 'string' || typeof target.title !== 'string' || target.sessionId !== undefined && typeof target.sessionId !== 'string') return []
      try {
        // Use the existing storage keys so a receipt outstanding from the old dialog is still reachable.
        const command = JSON.parse(localStorage.getItem(pendingKey(target)) ?? 'null') as DeleteCommand | null
        if (!command || command.projectId !== target.projectId || typeof command.operationId !== 'string') return []
        if (target.sessionId) {
          if (command.confirmation !== 'PERMANENTLY_DELETE_SESSION' || command.sessionId !== target.sessionId) return []
          return [{ target, command: { type: 'deleteSession', operationId: command.operationId, projectId: command.projectId, sessionId: command.sessionId, expectedSessionRevision: command.expectedSessionRevision, impactFingerprint: command.impactFingerprint, confirmation: command.confirmation } }]
        }
        if (command.confirmation !== 'PERMANENTLY_DELETE_PROJECT') return []
        return [{ target, command: { type: 'deleteProject', operationId: command.operationId, projectId: command.projectId, expectedProjectRevision: command.expectedProjectRevision, impactFingerprint: command.impactFingerprint, confirmation: command.confirmation } }]
      } catch { return [] }
    })
  } catch { return [] }
}

export function saveLifecycleDelete(target: LifecycleDeleteTarget, pending: readonly PendingLifecycleDelete[]) {
  try {
    const entry = pending.find(item => lifecycleDeleteId(item.target) === lifecycleDeleteId(target))
    if (entry) localStorage.setItem(pendingKey(target), JSON.stringify(entry.command))
    else localStorage.removeItem(pendingKey(target))
    localStorage.setItem(reviewKey, JSON.stringify(pending.map(item => item.target)))
  } catch { /* The mounted list still retains the original command. Main owns the receipt. */ }
}

export async function prepareLifecycleDelete(target: LifecycleDeleteTarget, request: (input: CreativeRequest) => Promise<CreativeResponse>, language: 'zh' | 'en'): Promise<DeleteCommand> {
  const { projectId, sessionId, revision } = target
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const unavailable = c('未能核对删除目标，请刷新列表后重试。','Could not verify the deletion target. Refresh the list and try again.')
  const changed = c('此条目已变化，请刷新列表后再删除。','This item has changed. Refresh the list before deleting it.')
  const operationId = crypto.randomUUID()
  if (sessionId) {
    const { result } = await request({ type: 'sessionDeletionImpact', projectId, sessionId })
    const impact = result as CreativeSessionDeletionImpact | undefined
    if (impact?.projectId !== projectId || impact.sessionId !== sessionId || !impact.impactFingerprint) throw unavailable
    if (impact.sessionRevision !== revision) throw changed
    if (!impact.canDelete) throw c('暂不能删除此会话：请先处理执行、队列或关联阻塞。','This chat cannot be deleted yet. Settle the execution, queue or reference blockers first.')
    return { type: 'deleteSession', operationId, projectId, sessionId, expectedSessionRevision: impact.sessionRevision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_SESSION' }
  }
  const { result } = await request({ type: 'projectDeletionImpact', projectId })
  const impact = result as CreativeProjectDeletionImpact | undefined
  if (impact?.projectId !== projectId || !impact.impactFingerprint) throw unavailable
  if (impact.projectRevision !== revision) throw changed
  if (!impact.canDelete) throw c('暂不能删除此项目：请先处理关联引用或尚未结束、待核对的执行。','This project cannot be deleted yet. Resolve linked references and active or unreviewed execution first.')
  return { type: 'deleteProject', operationId, projectId, expectedProjectRevision: impact.projectRevision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_PROJECT' }
}

export function hasLifecycleDeleteReceipt(command: DeleteCommand, result: unknown): boolean {
  const receipt = result as CreativeProjectDeletionReceipt | CreativeSessionDeletionReceipt | undefined
  return receipt?.deleted === true && receipt.projectId === command.projectId && receipt.operationId === command.operationId &&
    (command.type === 'deleteProject' ? !('sessionId' in receipt) : 'sessionId' in receipt && receipt.sessionId === command.sessionId)
}

export const isLifecycleDeleteRefused = (cause: unknown) => /^(?:session_deletion_(?:invalid_target|confirmation_required|owner_mismatch|revision_conflict|impact_conflict|blocked|busy)|project_deletion_(?:revision_conflict|impact_conflict|blocked|active_native_task|confirmation_required))$/u.test(readCreativeBridgeError(cause)?.code ?? '')

export function lifecycleDeleteError(cause: unknown, language: 'zh' | 'en', unknownOutcome = false) {
  if (readCreativeBridgeError(cause) || !unknownOutcome && typeof cause === 'string') return creativeErrorMessage(cause, language)
  return unknownOutcome
    ? language === 'zh' ? '尚未收到删除回执，请用「核对删除」查询原操作。' : 'No deletion receipt was received. Use “Check deletion” to reconcile the original operation.'
    : language === 'zh' ? '未能完成删除预检，请重试。' : 'Could not check whether this item can be deleted. Please retry.'
}
