import { createHash } from 'node:crypto'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'

export type CreativeDecisionChoice = Readonly<{ id: string; label: string }>
export type CreativeDecisionValue = Readonly<{
  kind: 'decision'; question: string; choices: readonly CreativeDecisionChoice[]
  answerType?: 'choice' | 'text' | undefined; maxLength?: number | undefined; contractVersion?: 1 | undefined
  status: 'pending' | 'answered'; sessionId: string; workItemId?: string
  requestedByOperationId: string; answer?: string; answeredBy?: 'human'; answeredAt?: string
  contextRevision?: number; workspaceId?: string; affectedWorkIds?: readonly string[]; reviewRequired?: boolean
  previousAnswers?: readonly Readonly<{ answer: string; revision: number; changedAt: string }>[]
}>
export type CreativeDecision = CreativeRecord<CreativeDecisionValue>
export type CreativeDecisionResult = Readonly<{
  decisionId: string; projectId: string; revision: number; state: 'waiting_user' | 'answered'
  question: string; choices: readonly CreativeDecisionChoice[]; status: 'pending' | 'answered'
  answerType?: 'choice' | 'text' | undefined; maxLength?: number | undefined; contractVersion?: 1 | undefined
  sessionId: string; workItemId?: string; answer?: string
  contextRevision?: number; workspaceId?: string; affectedWorkIds?: readonly string[]; reviewRequired?: boolean
}>
export type CreativeDecisionRequest = Readonly<{ question: string; choices: readonly CreativeDecisionChoice[]; answerType?: 'choice' | 'text'; maxLength?: number }>
export type CreativeDecisionHumanAnswer = Readonly<{ operationId: string; projectId: string; decisionId: string; expectedRevision: number; answer: string }>
export type CreativeDecisionReviewResolution = Readonly<{ operationId: string; projectId: string; decisionId: string; expectedRevision: number; reason: string }>

function rejected(code: string, message: string): never { throw new KnownToolRejectionError(code, message) }
function identity(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 500 || value.includes('\0')) return rejected('creative_decision_identity_invalid', 'A valid decision identity is required.')
  return value
}
function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) return rejected('creative_decision_arguments_invalid', 'Decision arguments cannot supply authority, answers or unsupported fields.')
  return value as Record<string, unknown>
}
function questionAndChoices(raw: CreativeDecisionRequest): CreativeDecisionRequest {
  const input = exactObject(raw, ['question', 'choices', 'answerType', 'maxLength'])
  if (input.answerType === 'text') {
    if (typeof input.question !== 'string' || !input.question.trim() || input.question.length > 8000 || !Array.isArray(input.choices) || input.choices.length || input.maxLength !== undefined && (!Number.isSafeInteger(input.maxLength) || Number(input.maxLength) < 1 || Number(input.maxLength) > 8000)) return rejected('creative_decision_question_invalid', 'A text question requires no choices and a maximum length between 1 and 8000.')
    return { question: input.question.trim(), choices: [], answerType: 'text', maxLength: Number(input.maxLength ?? 2000) }
  }
  if (input.answerType !== undefined && input.answerType !== 'choice' || input.maxLength !== undefined) return rejected('creative_decision_question_invalid', 'Choose a supported answer type.')
  if (typeof input.question !== 'string' || !input.question.trim() || input.question.length > 8000 || !Array.isArray(input.choices) || input.choices.length < 2 || input.choices.length > 12) return rejected('creative_decision_question_invalid', 'Provide a question and between 2 and 12 explicit choices.')
  const choices = input.choices.map(value => {
    const choice = exactObject(value, ['id', 'label'])
    if (typeof choice.id !== 'string' || !/^[\w-]{1,80}$/u.test(choice.id) || typeof choice.label !== 'string' || !choice.label.trim() || choice.label.length > 240) return rejected('creative_decision_choice_invalid', 'Each decision choice needs a distinct ID and a readable label.')
    return { id: choice.id, label: choice.label.trim() }
  })
  if (new Set(choices.map(choice => choice.id)).size !== choices.length) return rejected('creative_decision_choice_invalid', 'Decision choice identities must be unique.')
  return { question: input.question.trim(), choices }
}
function result(record: CreativeDecision): CreativeDecisionResult {
  return { decisionId: record.id, projectId: record.projectId!, revision: record.revision, state: record.value.status === 'pending' ? 'waiting_user' : 'answered', question: record.value.question, choices: record.value.choices, answerType: record.value.answerType, maxLength: record.value.maxLength, contractVersion: record.value.contractVersion, status: record.value.status, sessionId: record.value.sessionId, ...(record.value.workItemId ? { workItemId: record.value.workItemId } : {}), ...(record.value.answer !== undefined ? { answer: record.value.answer } : {}), ...(record.value.contextRevision !== undefined ? { contextRevision: record.value.contextRevision, workspaceId: record.value.workspaceId, affectedWorkIds: record.value.affectedWorkIds, reviewRequired: record.value.reviewRequired } : {}) }
}

/** A nonblocking durable question. Request/read belong to the Agent tool surface;
 * answerHuman belongs only to trusted application IPC after its sender check.
 * No Agent/MCP tool may bind answerHuman or supply its own project/session scope. */
export class CreativeDecisionService {
  constructor(private readonly projects: CreativeProjectService) {}
  private async validateScope(scope: CreativeToolScope, active: boolean): Promise<void> {
    identity(scope.projectId); identity(scope.sessionId); identity(scope.operationId)
    await this.projects.requireProject(scope.projectId, active)
    const session = await this.projects.get('session', scope.sessionId)
    if (!session || session.projectId !== scope.projectId) return rejected('creative_decision_scope_invalid', 'The decision session is outside the trusted project.')
    if (scope.workItemId) {
      const work = await this.projects.get('work', identity(scope.workItemId))
      if (!work || work.projectId !== scope.projectId || work.value.sessionId !== scope.sessionId) return rejected('creative_decision_scope_invalid', 'The decision work item is outside the trusted session.')
    }
  }
  private async document(projectId: string, decisionId: string): Promise<CreativeDecision> {
    const record = await this.projects.get<CreativeDecisionValue>('document', identity(decisionId))
    if (!record || record.projectId !== projectId || record.value.kind !== 'decision') return rejected('creative_decision_missing', 'The decision is outside this project or unavailable.')
    return record
  }
  async request(scope: CreativeToolScope, args: CreativeDecisionRequest): Promise<CreativeDecisionResult> {
    await this.validateScope(scope, true)
    const request = questionAndChoices(args), input = { action: 'decision.request', scope, request }
    const prior = await this.projects.replay(scope.operationId, input); if (prior) return prior.result as CreativeDecisionResult
    const decisionId = `decision-${createHash('sha256').update(JSON.stringify([scope.projectId, scope.sessionId, scope.workItemId ?? '', scope.operationId])).digest('hex')}`
    const value: CreativeDecisionValue = { kind: 'decision', ...request, contractVersion: 1, status: 'pending', sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), requestedByOperationId: scope.operationId }
    const receipt: CreativeDecisionResult = { decisionId, projectId: scope.projectId, revision: 1, state: 'waiting_user', question: value.question, choices: value.choices, answerType: value.answerType, maxLength: value.maxLength, contractVersion: 1, status: 'pending', sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}) }
    return await this.projects.commit(scope.operationId, input, [{ kind: 'document', id: decisionId, projectId: scope.projectId, expectedRevision: 0, value: { ...value } }], receipt, { projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), type: 'decision_requested', data: { decisionId, revision: 1 } }) as CreativeDecisionResult
  }
  async read(scope: CreativeToolScope, decisionId: string): Promise<CreativeDecisionResult> {
    await this.validateScope(scope, false)
    const record = await this.document(scope.projectId, decisionId)
    const downstreamReview = !!scope.workItemId && record.value.affectedWorkIds?.includes(scope.workItemId)
    if (!downstreamReview && (record.value.sessionId !== scope.sessionId || scope.workItemId && record.value.workItemId !== scope.workItemId)) return rejected('creative_decision_scope_invalid', 'This decision belongs to a different session or work item.')
    return result(record)
  }
  /** Bind exclusively to the human application request path, never an Agent tool. */
  async answerHuman(raw: CreativeDecisionHumanAnswer): Promise<CreativeDecisionResult> {
    const input = exactObject(raw, ['operationId', 'projectId', 'decisionId', 'expectedRevision', 'answer'])
    const operationId = identity(input.operationId), projectId = identity(input.projectId), decisionId = identity(input.decisionId)
    if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || typeof input.answer !== 'string') return rejected('creative_decision_answer_invalid', 'Choose one offered answer and its current decision revision.')
    await this.projects.requireProject(projectId)
    const record = await this.document(projectId, decisionId), fingerprint = { action: 'decision.answer_human', ...raw }
    if ((record.value as Record<string,unknown>).purpose === 'native_goal_confirmation_v1') return rejected('creative_goal_dedicated_route_required', 'Use the Main complete-goal decision route so its original goal and decision change atomically.')
    const prior = await this.projects.replay(operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult
    if (record.value.status !== 'pending') return rejected('creative_decision_already_answered', 'This decision has already been answered. Read its saved answer.')
    if (record.value.answerType === 'text' ? !String(input.answer).trim() || String(input.answer).length > (record.value.maxLength ?? 2000) : !record.value.choices.some(choice => choice.id === input.answer)) return rejected('creative_decision_answer_invalid', 'The answer must be one of the offered choice identities.')
    const value: CreativeDecisionValue = { ...record.value, status: 'answered', answer: input.answer, answeredBy: 'human', answeredAt: new Date().toISOString() }
    const receipt = result({ ...record, revision: Number(input.expectedRevision) + 1, value })
    return await this.projects.commit(operationId, fingerprint, [{ kind: 'document', id: record.id, projectId, expectedRevision: Number(input.expectedRevision), value: { ...value } }], receipt, { projectId, sessionId: record.value.sessionId, ...(record.value.workItemId ? { workItemId: record.value.workItemId } : {}), type: 'decision_answered_by_human', data: { decisionId: record.id, revision: receipt.revision, answer: input.answer } }) as CreativeDecisionResult
  }
  /** A human revision changes context, never replays a model/media submission. */
  async reviseHuman(raw: CreativeDecisionHumanAnswer): Promise<CreativeDecisionResult> {
    const input = exactObject(raw, ['operationId', 'projectId', 'decisionId', 'expectedRevision', 'answer'])
    const operationId = identity(input.operationId), projectId = identity(input.projectId), decisionId = identity(input.decisionId)
    if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || typeof input.answer !== 'string') return rejected('creative_decision_answer_invalid', 'Choose one offered answer and its current decision revision.')
    const fingerprint = { action: 'decision.revise_human', ...raw }, prior = await this.projects.replay(operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult
    const project = await this.projects.requireProject(projectId), record = await this.document(projectId, decisionId)
    if ((record.value as Record<string,unknown>).purpose === 'native_goal_confirmation_v1') return rejected('creative_goal_dedicated_route_required', 'Use the Main complete-goal revision route.')
    if (record.value.status !== 'answered') return rejected('creative_decision_not_answered', 'Answer the decision before revising it.')
    if ((record.value.answerType === 'text' ? !String(input.answer).trim() || String(input.answer).length > (record.value.maxLength ?? 2000) : !record.value.choices.some(choice => choice.id === input.answer)) || record.value.answer === input.answer) return rejected('creative_decision_answer_invalid', 'Choose a different offered answer.')
    const workspace = (await this.projects.list('workspace', projectId))[0]; if (!workspace) return rejected('creative_decision_workspace_missing', 'The project Harness workspace is unavailable.')
    const contextRevision = Number(workspace.value.contextRevision ?? 1) + 1, works = await this.projects.list('work', projectId)
    const affected = new Set(works.filter(work => record.value.workItemId ? work.id === record.value.workItemId : work.value.sessionId === record.value.sessionId).map(work => work.id))
    for (let count = -1; count !== affected.size;) { count = affected.size; for (const work of works) if (Array.isArray(work.value.dependsOn) && work.value.dependsOn.some(id => typeof id === 'string' && affected.has(id))) affected.add(work.id) }
    const affectedWorkIds = [...affected], changedAt = new Date().toISOString()
    const value: CreativeDecisionValue = { ...record.value, answer: input.answer, answeredBy: 'human', answeredAt: changedAt, workspaceId: workspace.id, contextRevision, affectedWorkIds, reviewRequired: true, previousAnswers: [...(record.value.previousAnswers ?? []), { answer: record.value.answer!, revision: record.revision, changedAt }] }
    const receipt = result({ ...record, revision: Number(input.expectedRevision) + 1, value })
    const mutations = works.filter(work => affected.has(work.id)).map(work => {
      const decisionReviewIds = [...new Set([...(Array.isArray(work.value.decisionReviewIds) ? work.value.decisionReviewIds as string[] : []), record.id])]
      const preserveState = ['succeeded', 'failed', 'cancelled', 'reconciliation_required'].includes(String(work.value.state)) || ['tool_effect_outcome_unknown', 'cancel_requested_remote_effect_unknown'].includes(String(work.value.error))
      return { kind: 'work' as const, id: work.id, projectId, expectedRevision: work.revision, value: { ...work.value, contextRevision, reviewRequired: true, reviewDecisionId: record.id, decisionReviewIds, ...(!preserveState ? { state: 'waiting_user', error: 'human_decision_changed_review_required' } : {}) } }
    })
    return await this.projects.commit(operationId, fingerprint, [
      { kind: 'document', id: record.id, projectId, expectedRevision: Number(input.expectedRevision), value: { ...value } },
      { kind: 'workspace', id: workspace.id, projectId, expectedRevision: workspace.revision, value: { ...workspace.value, contextRevision } },
      { kind: 'project', id: project.id, expectedRevision: project.revision, value: { ...project.value, contextRevision } },
      ...mutations,
    ], receipt, { projectId, sessionId: record.value.sessionId, ...(record.value.workItemId ? { workItemId: record.value.workItemId } : {}), type: 'decision_revised_by_human', data: { decisionId, revision: receipt.revision, contextRevision, affectedWorkIds, reviewRequired: true } }) as CreativeDecisionResult
  }
  /** Resolving the review only removes its gate; resuming is a separate action. */
  async resolveReviewHuman(raw: CreativeDecisionReviewResolution): Promise<CreativeDecisionResult> {
    const input = exactObject(raw, ['operationId', 'projectId', 'decisionId', 'expectedRevision', 'reason']), operationId = identity(input.operationId), projectId = identity(input.projectId), decisionId = identity(input.decisionId)
    if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500) return rejected('creative_decision_review_invalid', 'A current revision and human review reason are required.')
    const fingerprint = { action: 'decision.resolve_review_human', ...raw }, prior = await this.projects.replay(operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult
    await this.projects.requireProject(projectId)
    const record = await this.document(projectId, decisionId)
    if ((record.value as Record<string,unknown>).purpose === 'native_goal_confirmation_v1') return rejected('creative_goal_dedicated_route_required', 'A new complete-checklist confirmation is required.')
    if (record.value.reviewRequired !== true) return rejected('creative_decision_review_missing', 'This decision does not require review.')
    const value = { ...record.value, reviewRequired: false, reviewResolvedBy: 'human', reviewResolvedAt: new Date().toISOString(), reviewReason: input.reason.trim() }, receipt = result({ ...record, revision: Number(input.expectedRevision) + 1, value })
    const works = await this.projects.list('work', projectId), mutations = works.filter(work => record.value.affectedWorkIds?.includes(work.id)).map(work => {
      const decisionReviewIds = (Array.isArray(work.value.decisionReviewIds) ? work.value.decisionReviewIds as string[] : []).filter(id => id !== decisionId)
      return { kind: 'work' as const, id: work.id, projectId, expectedRevision: work.revision, value: { ...work.value, decisionReviewIds, reviewRequired: decisionReviewIds.length > 0, reviewDecisionId: decisionReviewIds.at(-1) } }
    })
    return await this.projects.commit(operationId, fingerprint, [{ kind: 'document', id: record.id, projectId, expectedRevision: Number(input.expectedRevision), value }, ...mutations], receipt, { projectId, sessionId: record.value.sessionId, type: 'decision_review_resolved_by_human', data: { decisionId, revision: receipt.revision, contextRevision: record.value.contextRevision, affectedWorkIds: record.value.affectedWorkIds } }) as CreativeDecisionResult
  }
}
