import type { CreativeInputReference, CreativeMutation, CreativeQueuedInput, CreativeRequest, CreativeSession } from '../../shared/creative/contracts'
import { CreativeAssistantFailure } from './CreativeAssistantErrors'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { authoritativeCasProof } from '../persistence/AuthoritativeCasRefusal'

/** Durable queue controls. Call mutations under the owning session admission
 * lock; SQLite CAS remains authoritative against draft/message writers. */
export class CreativeQueuedInputs {
  constructor(private readonly projects: CreativeProjectService) {}
  private async session(sessionId: string) {
    const session = await this.projects.get<CreativeSession['value']>('session', sessionId)
    if (!session?.projectId || session.value.role !== 'primary') throw new Error('Conversation unavailable.')
    await this.projects.requireProject(session.projectId, false)
    return session
  }
  async list(sessionId: string, includeWithdrawn = false, includeClaimed = false): Promise<readonly CreativeQueuedInput[]> {
    const session = await this.session(sessionId)
    return (await this.projects.list('operation', session.projectId))
      .filter(op => op.value.sessionId === sessionId && !op.value.workItemId && op.value.inputId && (op.value.phase === 'queued' && (includeClaimed || !op.value.inputClaim) || includeWithdrawn && op.value.phase === 'cancelled' && op.value.withdrawnBeforeStart === true))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || Number(a.value.queueOrder ?? 0) - Number(b.value.queueOrder ?? 0) || a.id.localeCompare(b.id))
      .map(op => ({ id: op.id, operationId: op.id, revision: op.revision, sessionId, text: op.value.repairOf ? '自动补齐原目标中未完成的条件 / Complete missing conditions of the original goal' : op.value.answerSourceTurnId ? op.value.answerContinuation ? '续写原回答 / Continue the original answer' : '重新回答原输入（仅文字） / Re-answer the original input (text only)' : op.value.decisionFollowup ? '根据已保存的决定继续 / Continue with the saved decision' : String(op.value.text), ...(op.value.repairOf ? {origin:'goal_repair' as const}:op.value.answerSourceTurnId ? {origin:'answer_only' as const}:op.value.decisionFollowup ? {origin:'decision_followup' as const}:{}), state: op.value.phase === 'queued' ? 'queued' as const : 'withdrawn' as const, context: (op.value.context as CreativeInputReference[] | undefined) ?? [], createdAt: op.createdAt,
        ...(['user', 'session_stop'].includes(String(op.value.withdrawalReason)) ? { withdrawalReason: op.value.withdrawalReason as 'user' | 'session_stop' } : {}),
        ...(typeof op.value.withdrawnAt === 'string' ? { withdrawnAt: op.value.withdrawnAt } : {}), ...(typeof op.value.lastDraftRecoveredAt === 'string' ? { recoveredAt: op.value.lastDraftRecoveredAt } : {}) }))
  }
  /** Persist stop intent before withdrawing batches. A crash leaves a paused
   * session with a durable marker, which initialization/resume finishes locally.
   * This handles arbitrarily long queues within the existing 500-mutation CAS. */
  async controlSession(sessionId: string, request: Extract<CreativeRequest, { type: 'control' }>): Promise<void> {
    let session = await this.session(sessionId)
    if (typeof session.value.queueStopPending === 'string') await this.finishStop(sessionId, session.value.queueStopPending)
    const receiptId = `${request.operationId}:session:${sessionId}`
    if (!await this.projects.replay(receiptId, request)) {
      for (let attempt = 0; ; attempt++) {
        session = await this.session(sessionId)
        try {
          await this.projects.commit(receiptId, request, [{ kind: 'session', id: session.id, projectId: session.projectId, expectedRevision: session.revision, value: { ...session.value, paused: request.action !== 'resume', ...(request.action === 'stop' ? { queueStopPending: request.operationId } : {}) } }], { sessionId })
          break
        } catch (error) { if (attempt >= 7 || authoritativeCasProof(error)?.source !== 'creative') throw error }
      }
    }
    session = await this.session(sessionId)
    if (request.action === 'stop' && session.value.queueStopPending === request.operationId) await this.finishStop(sessionId, request.operationId)
  }
  async finishStop(sessionId: string, stopOperationId: string): Promise<void> {
    for (let attempt = 0; ; ) {
      const session = await this.session(sessionId)
      if (session.value.queueStopPending !== stopOperationId) return
      const queued = (await this.projects.list('operation', session.projectId)).filter(op => op.value.sessionId === sessionId && op.value.inputId && op.value.phase === 'queued').slice(0, 499)
      const cancelled = new Set(queued.map(op => op.id)), withdrawnAt = new Date().toISOString()
      const { queueStopPending: _pending, ...sessionValue } = session.value
      const mutations: CreativeMutation[] = queued.map(op => ({ kind: 'operation', id: op.id, projectId: op.projectId, expectedRevision: op.revision, value: { ...op.value, phase: 'cancelled', withdrawnBeforeStart: true, withdrawalReason: 'session_stop', withdrawnAt, withdrawnByOperationId: stopOperationId } }))
      mutations.push({ kind: 'session', id: session.id, projectId: session.projectId, expectedRevision: session.revision, value: { ...(queued.length ? session.value : sessionValue), paused: true, messages: session.value.messages.map(message => cancelled.has(message.turnId ?? '') ? { ...message, status: 'cancelled' } : message) } })
      const batch = creativeFingerprint(queued.map(op => ({ id: op.id, revision: op.revision })))
      try {
        await this.projects.commit(`${stopOperationId}:withdraw:${sessionId}:${batch}`, { sessionId, stopOperationId, batch }, mutations, { withdrawnInputIds: [...cancelled] }, { projectId: session.projectId!, sessionId, operationId: stopOperationId, type: queued.length ? 'inputs_withdrawn' : 'input_stop_settled', data: { inputOperationIds: [...cancelled] } })
        if (!queued.length) return
        attempt = 0
      } catch (error) { if (attempt++ >= 7 || authoritativeCasProof(error)?.source !== 'creative') throw error }
    }
  }
  async restoreDraft(request: Extract<CreativeRequest, { type: 'restoreQueuedDraft' }>): Promise<unknown> {
    const prior = await this.projects.replay(request.operationId, request)
    if (prior) return prior.result
    const session = await this.session(request.sessionId), input = await this.projects.get('operation', request.inputOperationId)
    await this.projects.requireProject(session.projectId!)
    if (!input || input.projectId !== session.projectId || input.value.sessionId !== session.id || input.value.phase !== 'cancelled' || input.value.withdrawnBeforeStart !== true || !input.value.inputId || input.revision !== request.expectedInputRevision || session.revision !== request.expectedSessionRevision) throw new CreativeAssistantFailure({ code: 'input_recovery_changed', messageZh: '此输入或草稿已变化，请刷新后重新取回。', messageEn: 'The input or draft changed. Refresh before recovering it.', retryable: false, scope: 'input' })
    if(input.value.answerSourceTurnId)throw new CreativeAssistantFailure({code:'input_reanswer_fixed',messageZh:'这是原回答的文字分支或续写，不会作为新的执行要求填回草稿。',messageEn:'This is a text-only answer branch or continuation and cannot be recovered as a new executable request.',retryable:false,scope:'input'})
    if(input.value.decisionFollowup)throw new CreativeAssistantFailure({code:'input_decision_continuation_fixed',messageZh:'这是已保存决定的续行，不会覆盖草稿。',messageEn:'This continuation belongs to a saved decision and does not replace your draft.',retryable:false,scope:'input'})
    if(input.value.repairOf)throw new CreativeAssistantFailure({code:'input_repair_fixed',messageZh:'自动补缺步骤固定原目标，请在会话中发送新的要求。',messageEn:'This automatic step retains its original goal. Send a new request in the conversation.',retryable:false,scope:'input'})
    const draft = String(input.value.text), context = (input.value.context as readonly CreativeInputReference[] | undefined) ?? []
    const hasDraft = !!session.value.draft || !!session.value.draftContext?.length
    if (hasDraft && (session.value.draft !== draft || creativeFingerprint(session.value.draftContext ?? []) !== creativeFingerprint(context))) throw new CreativeAssistantFailure({ code: 'input_draft_conflict', messageZh: '当前草稿包含其他内容，请先保留或清空草稿后取回。', messageEn: 'The current draft contains other content. Preserve or clear it before recovering this input.', retryable: false, scope: 'input' })
    const result = { sessionId: session.id, inputOperationId: input.id, revision: session.revision + 1, draft, context, restored: true }
    return this.projects.commit(request.operationId, request, [
      { kind: 'session', id: session.id, projectId: session.projectId, expectedRevision: request.expectedSessionRevision, value: { ...session.value, draft, draftContext: context } },
      { kind: 'operation', id: input.id, projectId: input.projectId, expectedRevision: request.expectedInputRevision, value: { ...input.value, lastDraftRecoveredAt: new Date().toISOString(), lastDraftRecoveryOperationId: request.operationId } },
    ], result, { projectId: session.projectId!, sessionId: session.id, operationId: request.operationId, type: 'withdrawn_input_recovered_to_draft', data: { inputOperationId: input.id } })
  }
}
