import { lstat, realpath, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { CreativeRequest, CreativeResponse } from '../../shared/creative/contracts'
import type { CreativeSessionDeletionBlocker, CreativeSessionDeletionImpact, CreativeSessionDeletionReceipt, CreativeSessionDeletionRequest } from '../../shared/creative/sessionDeletion'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import type { CreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeConflictError, creativeFingerprint } from './CreativeStore'
import { sessionDeletionFingerprint, validateSessionDeletionRequest, type SessionDeletionCleanup } from './SqliteCreativeSessionDeletion'

/** Session-scoped managed caches only. Never inspect or delete referenced assets, native files or arbitrary stored paths. */
export async function removeCreativeSessionRuntimeFiles(directory: string, { projectId, sessionId, runtimeKeys }: SessionDeletionCleanup): Promise<void> {
  const safeComponent = (part: string) => /^[a-z0-9_-]+$/iu.test(part) && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/iu.test(part)
  if (!safeComponent(projectId) || !safeComponent(sessionId)) throw new Error('Unsafe session runtime path component.')
  const root = await realpath(directory).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined })
  if (!root) return
  const remove = async (...parts: string[]) => {
    const target = resolve(root, ...parts)
    const entry = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined })
    if (!entry) return
    const actual = await realpath(target)
    if (!entry.isDirectory() || entry.isSymbolicLink() || actual !== target) throw new Error('Session runtime path is not a managed directory.')
    await rm(target, { recursive: true, force: true, maxRetries: 2 })
  }
  await remove('runtime', projectId, sessionId)
  const prefix = `${projectId}:${sessionId}:`
  for (const key of runtimeKeys) {
    if (key.startsWith(prefix) && /^[a-f0-9]{64}$/u.test(key.slice(prefix.length))) await remove('runtime-work', creativeFingerprint(key))
  }
}

export class CreativeSessionDeletionService {
  constructor(private readonly d: Readonly<{
    store: WorkbenchStorePort
    admission: CreativeProjectAdmissionBarrier
    directory: string
    hasActiveTask?: (workspaceItemId: string) => Promise<boolean>
    inspectNativeAdmissions?: (projectId: string, sessionId: string) => Promise<readonly CreativeSessionDeletionBlocker[]>
    hasSessionActivity?: (projectId: string, sessionId: string) => boolean
    releaseSessionRuntime?: (projectId: string, sessionId: string, turnIds: readonly string[]) => Promise<void>
  }>) {}

  async impact(projectId: string, sessionId: string): Promise<CreativeSessionDeletionImpact> {
    const impact = await this.d.store.workbench({ type: 'creativeSessionDeletionImpact', input: { projectId, sessionId } })
    const blockers = await this.liveBlockers(impact)
    return blockers.length ? { ...impact, canDelete: false, blockers: [...impact.blockers, ...blockers] } : impact
  }

  async delete(request: CreativeSessionDeletionRequest): Promise<CreativeSessionDeletionReceipt> {
    validateSessionDeletionRequest(request)
    return this.d.admission.runDeletion(request.projectId, async () => {
      const prior = await this.d.store.workbench({ type: 'creativeReceipt', input: { operationId: request.operationId, fingerprint: sessionDeletionFingerprint(request) } })
      if (prior) {
        const receipt = prior.result as CreativeSessionDeletionReceipt
        await this.completePending(receipt.projectId, receipt.sessionId)
        return receipt
      }
      const impact = await this.d.store.workbench({ type: 'creativeSessionDeletionImpact', input: { projectId: request.projectId, sessionId: request.sessionId } })
      if ((await this.liveBlockers(impact)).length) throw new CreativeConflictError('session_deletion_busy', 'This conversation or an attached native task still has active execution.')
      const receipt = await this.d.store.workbench({ type: 'creativeDeleteSession', input: { request } }).catch(error => {
        const code = (error as { code?: string } | undefined)?.code
        if (code?.startsWith('session_deletion_') || code === 'operation_identity_conflict') throw error
        throw new CreativeConflictError('session_deletion_outcome_unknown', 'The operation was not acknowledged. Retry the original request to check its outcome.')
      })
      await this.completePending(receipt.projectId, receipt.sessionId)
      return receipt
    })
  }

  async resumePendingCleanup(): Promise<void> {
    const pending = await this.d.store.workbench({ type: 'creativePendingSessionCleanup', input: {} })
    for (const { projectId, sessionId } of pending) {
      // The tombstone is already durable; the original request remains the retry identity.
      await this.d.admission.runDeletion(projectId, () => this.completePending(projectId, sessionId)).catch(() => undefined)
    }
  }

  private async completePending(projectId: string, sessionId: string): Promise<void> {
    try {
      const pending = (await this.d.store.workbench({ type: 'creativePendingSessionCleanup', input: {} })).find(item => item.projectId === projectId && item.sessionId === sessionId)
      if (!pending) return
      await this.d.releaseSessionRuntime?.(projectId, sessionId, pending.turnIds)
      await removeCreativeSessionRuntimeFiles(this.d.directory, pending)
      await this.d.store.workbench({ type: 'creativeFinishSessionCleanup', input: { projectId, sessionId } })
    } catch {
      throw new CreativeConflictError('session_deletion_cleanup_pending', 'Conversation removal is recorded, but local runtime cleanup is pending. Retry the original operation.')
    }
  }

  private async liveBlockers(impact: CreativeSessionDeletionImpact): Promise<readonly CreativeSessionDeletionBlocker[]> {
    const nativeTasks = impact.retainedObjects.filter(item => ['chat', 'canvas'].includes(item.kind))
    for (const task of nativeTasks) if (await this.d.hasActiveTask?.(task.id)) return [{ code: 'session_live_execution', message: 'An attached native task is active or needs reconciliation.' }]
    if (this.d.hasSessionActivity?.(impact.projectId, impact.sessionId)) return [{ code: 'session_live_execution', message: 'Conversation execution has not yet settled.' }]
    return await this.d.inspectNativeAdmissions?.(impact.projectId, impact.sessionId) ?? []
  }
}

/** Called behind the existing authenticated Creative IPC entry point, not the Agent dispatcher. */
export function handleCreativeSessionDeletion(service: CreativeSessionDeletionService, request: CreativeRequest): Promise<CreativeResponse> | undefined {
  if (request?.type === 'sessionDeletionImpact') return service.impact(request.projectId, request.sessionId).then(result => ({ result }))
  if (request?.type === 'deleteSession') {
    const { operationId, projectId, sessionId, expectedSessionRevision, impactFingerprint, confirmation } = request
    return service.delete({ operationId, projectId, sessionId, expectedSessionRevision, impactFingerprint, confirmation }).then(result => ({ result }))
  }
  return undefined
}
