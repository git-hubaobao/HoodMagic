import { join } from 'node:path'
import type { VideoTask } from '@hoodmagic/video-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { VideoTaskLocalRecoveryFailedError } from '../../videoTaskLocalResults'
import type { CreativeObjectRef, CreativeToolScope } from '../../../shared/creative/tools'
import { libraryIdentity } from '../../../shared/workbench/libraryValidation'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { inspectCreativeLocalOriginal } from './createProductionCreativeDeliveryVerifier'

export type NativeChatVideoRecoveryRequest = Readonly<{
  workspaceItemId: string; taskId: string; expectedProviderTaskId: string; expectedUpdatedAt: string; scope: CreativeToolScope
}>
const reject = (input: NativeChatVideoRecoveryRequest, path: string, code: string, messageZh: string, messageEn: string, category: 'parameter' | 'conflict' | 'permission' = 'conflict'): never => {
  throw new KnownToolRejectionError(code, `${messageZh} ${messageEn}`, 'not_executed', [{ code, category, path, messageZh, messageEn, effect: 'none', operationId: input.scope.operationId, targetRef: { kind: 'video_task', id: input.taskId, parentId: input.workspaceItemId }, recovery: category === 'parameter' ? 'after_correction' : 'after_reread' }])
}

/** This adapter materializes one native Chat provider result. It owns neither
 * generation nor storage. The native coordinator keeps the original task, URL,
 * managed file and retry queue; the existing tool journal owns the receipt. */
export class NativeChatVideoRecovery {
  constructor(private readonly d: { core: MainCoreRuntime; projects: CreativeProjectService }) {}

  private async owned(input: NativeChatVideoRecoveryRequest, nativeData?: VideoToolData): Promise<VideoTask> {
    const { scope } = input
    try {
      if (!scope || (await this.d.projects.session(scope.sessionId)).projectId !== scope.projectId) throw new Error('The Main session belongs to another project.')
      await this.d.projects.requireProject(scope.projectId)
      await this.d.projects.assertTask(scope.projectId, libraryIdentity(input.workspaceItemId))
    } catch {
      return reject(input, '$.workspaceItemId', 'chat_video_recovery_scope_invalid', '当前项目、会话或 Chat 父任务授权已失效。', 'The Main project, session or parent Chat task is unavailable or outside the grant.', 'permission')
    }
    // listTasks may start legacy automatic materialization. This exact raw read
    // is deliberately free of recovery, hydration or cross-task side effects.
    const data = nativeData ?? await this.d.core.readVideoToolData(), matches = data.tasks.filter(task => task.id === libraryIdentity(input.taskId)), task = matches[0]
    if (!data.workspaceItems.some(item => item.id === input.workspaceItemId && item.kind === 'chat') || matches.length !== 1 || !task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== input.workspaceItemId || task.origin.conversationId !== input.workspaceItemId) return reject(input, '$.taskId', 'chat_video_recovery_owner_invalid', '该视频不属于指定的真实 Chat。', 'The exact video task does not belong to this native Chat.', 'permission')
    if (!task.providerTaskId || task.providerTaskId !== libraryIdentity(input.expectedProviderTaskId)) return reject(input, '$.expectedProviderTaskId', 'chat_video_recovery_provider_changed', '供应商任务身份不匹配，请核对原任务。', 'The provider task identity differs; inspect the original task.')
    return task
  }

  /** Authorization targets stay readable after recovery changes updatedAt so
   * an exact operation replay can return its original durable receipt. */
  async targets(input: NativeChatVideoRecoveryRequest): Promise<readonly CreativeObjectRef[]> {
    await this.owned(input)
    return [{ kind: 'task', id: input.workspaceItemId }]
  }

  private async ownedAfterExecution(input: NativeChatVideoRecoveryRequest): Promise<VideoTask> {
    try { return await this.owned(input) } catch {
      // Ownership/identity changed after native download began. A previous
      // mutation cannot be reported as a new parameter refusal with no effect.
      throw new Error('chat_video_recovery_original_identity_requires_reconciliation')
    }
  }

  private ready(input: NativeChatVideoRecoveryRequest, task: VideoTask): void {
    if (task.status !== 'succeeded' || /submission_unknown|cancel(?:lation)?_unknown/u.test(task.error?.code ?? '')) return reject(input, '$.taskId', 'chat_video_recovery_not_terminal', '仅可恢复已确认成功的视频原件；未知请求须按原身份核对。', 'Only a confirmed successful provider task can recover its local original; reconcile an unknown request by its original identity.')
    if (task.updatedAt !== input.expectedUpdatedAt) return reject(input, '$.expectedUpdatedAt', 'chat_video_recovery_version_changed', '原视频状态已变化，请回读当前版本。', 'The original video version changed; reread its current updatedAt.')
    if (!task.videoUrl && !task.localFilePath) return reject(input, '$.taskId', 'chat_video_recovery_source_missing', '原任务没有可恢复的已接收媒体来源。', 'The original task has no received recoverable media source.')
  }

  async recover(input: NativeChatVideoRecoveryRequest, authorize: () => Promise<void>) {
    const task = await this.owned(input)
    this.ready(input, task)
    // Nothing has executed yet: a newly acquired human lease, changed grant or
    // unknown-effect gate at this boundary is a known pre-execution rejection.
    try { await authorize() } catch (error) {
      if (error instanceof KnownToolRejectionError) throw error
      return reject(input, '$.workspaceItemId', 'chat_video_recovery_authority_changed', '当前权限、人工接管或未知副作用屏障已变化，尚未恢复。', 'Current permission, manual takeover or unknown-effect gate changed before recovery.', 'permission')
    }
    const current = await this.owned(input)
    this.ready(input, current)
    const coordinator = this.d.core.getVideoTaskCoordinator()
    let nativeStarted = false
    const originalIdentity = (value: VideoTask) => JSON.stringify([value.id, value.providerTaskId, value.updatedAt, value.status, value.origin, value.conversationId, value.hidden, value.videoUrl, value.localFilePath])
    const expectedIdentity = originalIdentity(current)
    try { await coordinator.downloadTask(current.id, {
      beforeStart: async data => {
        // Use the native boundary's exact live snapshot. A metadata transaction
        // already owns this JSON queue; never recursively read it here.
        const latest = await this.owned(input, data)
        this.ready(input, latest)
        if (originalIdentity(latest) !== expectedIdentity) return reject(input, '$.taskId', 'chat_video_recovery_original_changed', '原视频来源已变化，请核对原任务。', 'The original video source changed before recovery.')
        try { await authorize() } catch (error) {
          if (error instanceof KnownToolRejectionError) throw error
          return reject(input, '$.workspaceItemId', 'chat_video_recovery_authority_changed', '当前权限或人工接管已变化，尚未恢复。', 'Current authority or manual takeover changed before recovery.', 'permission')
        }
      },
      started: () => { nativeStarted = true },
      assertOriginal: data => {
        const matches = data.tasks.filter(task => task.id === current.id)
        if (matches.length !== 1 || !data.workspaceItems.some(item => item.id === input.workspaceItemId && item.kind === 'chat') || originalIdentity(matches[0]!) !== expectedIdentity) throw new Error('chat_video_recovery_original_changed_after_start')
      },
      rejectInFlight: () => reject(input, '$.taskId', 'chat_video_recovery_already_running', '原件已有保存正在执行，请读取原任务；本次恢复未执行。', 'The original local save is already running; inspect that original task. This recovery was not executed.'),
    }) } catch (error) {
      // A native guard refusal is a precise pre-execution rejection even when
      // the old task was already marked failed. Never infer a new save failure
      // from that stale marker, or downgrade a post-start lost receipt.
      if (!nativeStarted || !(error instanceof VideoTaskLocalRecoveryFailedError)) throw error
      const failed = await this.ownedAfterExecution(input)
      if (failed.updatedAt !== error.task.updatedAt || failed.providerTaskId !== error.task.providerTaskId) throw new Error('chat_video_recovery_failure_receipt_changed')
      if (failed.status === 'succeeded' && failed.localSaveStatus === 'failed') throw new KnownToolRejectionError('chat_video_local_recovery_failed', '原任务仍成功，但本地原件恢复已确认失败；保留同一任务与供应商身份。 The original provider task succeeded, but local materialization is confirmed failed; the same task/provider identity is retained.', 'failed', [{ code: 'chat_video_local_recovery_failed', category: 'execution', path: '$.taskId', messageZh: '本地原件恢复失败，请检查原任务回执。', messageEn: 'Local original recovery failed; inspect the original task receipt.', effect: 'committed', operationId: input.scope.operationId, recovery: 'inspect_original' }])
      throw error
    }
    const recovered = await this.ownedAfterExecution(input), artifact = await coordinator.resolveMediaArtifact(current.id)
    if (recovered.status !== 'succeeded' || recovered.localSaveStatus !== 'saved' || !artifact || /submission_unknown|cancel(?:lation)?_unknown/u.test(recovered.error?.code ?? '')) throw new Error('chat_video_recovery_original_outcome_requires_reconciliation')
    // A saved marker alone is not delivery. Re-read every controlled byte and
    // inspect the actual MP4 track before publishing a successful tool receipt.
    const verified = await (async () => { try {
      const original = await inspectCreativeLocalOriginal(current.id, artifact.filePath, { roots: [join(this.d.core.getVideoToolDataDir(), 'generated-results')] })
      const facts = await inspectVideoInputFile(artifact.filePath, 'Video')
      if (facts.mimeType !== 'video/mp4' || !facts.width || !facts.height || !facts.durationSeconds || facts.durationSeconds <= 0) throw new Error('chat_video_recovery_video_track_invalid')
      await inspectCreativeLocalOriginal(current.id, artifact.filePath, { roots: [join(this.d.core.getVideoToolDataDir(), 'generated-results')], sha256: original.sha256, sizeBytes: original.sizeBytes })
      return { original, media: { mimeType: 'video/mp4' as const, width: facts.width, height: facts.height, durationSeconds: facts.durationSeconds } }
    } catch (error) {
      if (error instanceof KnownToolRejectionError) throw error
      throw new KnownToolRejectionError('chat_video_recovery_original_invalid', '本地保存已执行，但原件字节或视频轨道核验失败。 Local recovery executed, but the original bytes or video track failed verification.', 'failed', [{ code: 'chat_video_recovery_original_invalid', category: 'execution', path: '$.taskId', messageZh: '原件不可用或已变化，不能当作交付。', messageEn: 'The original is unavailable or changed and cannot count as delivery.', effect: 'committed', operationId: input.scope.operationId, recovery: 'inspect_original' }])
    } })()
    const latest = await this.ownedAfterExecution(input)
    if (latest.status !== 'succeeded' || latest.localSaveStatus !== 'saved' || latest.updatedAt !== recovered.updatedAt || (await coordinator.resolveMediaArtifact(current.id))?.filePath !== artifact.filePath) throw new Error('chat_video_recovery_original_changed')
    return { workspaceItemId: input.workspaceItemId, taskId: latest.id, state: latest.status, task: latest, ...verified }
  }
}
