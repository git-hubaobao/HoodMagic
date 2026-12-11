import type { CreativeProjectDeletionBlocker, CreativeProjectDeletionImpact, CreativeProjectDeletionReceipt, CreativeProjectDeletionRequest } from '../../shared/creative/projectDeletion'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeConflictError, creativeFingerprint } from './CreativeStore'

/** Main must hold its project admission barrier around delete and native preflight. */
export class CreativeProjectDeletionService {
  constructor(private readonly d: Readonly<{ store: WorkbenchStorePort; hasActiveTask?: (workspaceItemId: string) => Promise<boolean>; inspectNativeAdmissions?: (projectId:string)=>Promise<readonly CreativeProjectDeletionBlocker[]> }>) {}

  async impact(projectId: string): Promise<CreativeProjectDeletionImpact> {
    const impact = await this.d.store.workbench({ type: 'creativeProjectDeletionImpact', input: { projectId } })
    const native = await this.nativeBlockers(impact)
    return native.length ? { ...impact, canDelete: false, blockers: [...impact.blockers, ...native] } : impact
  }

  async delete(request: CreativeProjectDeletionRequest): Promise<CreativeProjectDeletionReceipt> {
    // Recovery is checked before requiring the now-deleted project. The original
    // operation identity and complete request remain the only legal retry.
    const fingerprint = creativeFingerprint({ type: 'deleteProject', ...request })
    const prior = await this.d.store.workbench({ type: 'creativeReceipt', input: { operationId: request.operationId, fingerprint } })
    if (prior) return prior.result as CreativeProjectDeletionReceipt
    const impact = await this.d.store.workbench({ type: 'creativeProjectDeletionImpact', input: { projectId: request.projectId } })
    if ((await this.nativeBlockers(impact)).length) throw new CreativeConflictError('project_deletion_active_native_task', 'A native task is active or has an unreviewed execution. Reconcile it before deletion.')
    return this.d.store.workbench({ type: 'creativeDeleteProject', input: { request } })
  }

  private async nativeBlockers(impact: CreativeProjectDeletionImpact) {
    const blockers:CreativeProjectDeletionBlocker[]=[...await this.d.inspectNativeAdmissions?.(impact.projectId)??[]]
    if (this.d.hasActiveTask) for (const task of impact.detachedTasks) {
      if (await this.d.hasActiveTask(task.workspaceItemId)) blockers.push({ code: 'active_native_task', kind: task.kind, id: task.workspaceItemId, detail: 'A native task is active or requires execution reconciliation.' })
    }
    return blockers
  }
}
