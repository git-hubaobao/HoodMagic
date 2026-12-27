import { createHash } from 'node:crypto'
import type { CreativeRecord, CreativeMutation, CreativeReadCheck } from '../../shared/creative/contracts'
import type { CreativeDecisionHumanAnswer, CreativeDecisionResult, CreativeDecisionValue } from './CreativeDecisionService'
import type { CreativeProjectService } from './CreativeProjectService'
import { KnownToolRejectionError } from './CreativeToolRejection'
import { creativeFingerprint } from './CreativeStore'
import { parseCreativeGoalProposal } from './CreativeGoalProposalContract'
import { evaluateCreativeGoal } from './CreativeGoalEvaluator'
import type { GoalContract, GoalEvaluation, GoalNativeReader, GoalReadContext, GoalRef, GoalScope, GoalSlotBinding, GoalTrustedScope, GoalPolicyAdmissionResult } from './CreativeGoalTypes'

export const GOAL_DECISION_PURPOSE = 'native_goal_confirmation_v1'
const CONFIRM = 'confirm_complete_checklist', REVISE = 'revise_complete_checklist'
type GoalDecisionValue = CreativeDecisionValue & Readonly<{
  purpose: typeof GOAL_DECISION_PURPOSE; rootTurnId: string; goalHash: string; goalGeneration: number
  userMessageId: string; userTextHash: string
}>
const reject = (code: string, message: string): never => { throw new KnownToolRejectionError(code, message) }
const identity = (raw: unknown): string => typeof raw === 'string' && /^[^\s\u0000-\u001f]{1,500}$/u.test(raw) ? raw : reject('creative_goal_identity_invalid', 'An exact native goal identity is required.')
const exact = (raw: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !keys.includes(key))) reject('creative_goal_arguments_invalid', 'Goal arguments cannot supply authority, approval, proof or unsupported fields.')
  return raw as Record<string, unknown>
}
const sourceHash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const contractHash = (c: Pick<GoalContract, 'version' | 'rootTurnId' | 'projectId' | 'sessionId' | 'generation' | 'userMessageId' | 'userTextHash' | 'proposal'>) => creativeFingerprint({ version: c.version, rootTurnId: c.rootTurnId, projectId: c.projectId, sessionId: c.sessionId, generation: c.generation, userMessageId: c.userMessageId, userTextHash: c.userTextHash, proposal: c.proposal })
export { contractHash as creativeGoalContractHash, sourceHash as creativeGoalSourceHash }
function decisionResult(record: CreativeRecord<GoalDecisionValue>): CreativeDecisionResult {
  const value = record.value
  return { decisionId: record.id, projectId: record.projectId!, revision: record.revision, state: value.status === 'pending' ? 'waiting_user' : 'answered', question: value.question, choices: value.choices, answerType: 'choice', contractVersion: 1, status: value.status, sessionId: value.sessionId, ...(value.answer ? { answer: value.answer } : {}) }
}
function readContext(c: GoalContract): GoalReadContext { return { projectId: c.projectId, sessionId: c.sessionId, rootTurnId: c.rootTurnId, hash: c.hash } }

/** Trusted Main goal authority. Stores protected fields in the ORIGINAL input
 * operation and uses existing decision documents / creativeCommit / CAS.
 * Models/MCP may propose/read, but MUST NOT call answerHuman, reviseHuman,
 * assign, bindCreated, evaluateRoot or evaluateWork directly. Main may expose
 * a bounded creation selector after fixing the original goal and worker scope. */
export class CreativeGoalContracts {
  constructor(private readonly projects: CreativeProjectService, private readonly reader: GoalNativeReader) {}

  private async root(projectId: string, rootTurnId: string) {
    identity(projectId); identity(rootTurnId)
    const project = await this.projects.requireProject(projectId)
    const root = await this.projects.get('operation', rootTurnId)
    if (!root || root.projectId !== projectId || typeof root.value.sessionId !== 'string' || typeof root.value.text !== 'string' || typeof root.value.inputId !== 'string' || !root.value.frozenInput || typeof root.value.frozenInput !== 'object' || root.value.continuationId || root.value.workItemId) return reject('creative_goal_root_invalid', 'Use the exact admitted primary user turn, never a worker objective or a continuation text.')
    const session = await this.projects.session(root.value.sessionId)
    if (session.projectId !== projectId || session.value.role !== 'primary' || session.value.lifecycle === 'archived') return reject('creative_goal_root_invalid', 'The original primary conversation is unavailable.')
    const message = session.value.messages.find(message => message.role === 'user' && message.turnId === root.id && message.text === root.value.text)
    if (!message) return reject('creative_goal_user_source_missing', 'The full saved original user message is required; a summary cannot replace it.')
    return { root, session, message, project }
  }
  private async record(projectId: string, decisionId: string): Promise<CreativeRecord<GoalDecisionValue>> {
    const d = await this.projects.get<GoalDecisionValue>('document', identity(decisionId))
    if (!d || d.projectId !== projectId || d.value.kind !== 'decision' || d.value.purpose !== GOAL_DECISION_PURPOSE) return reject('creative_goal_decision_invalid', 'Only the dedicated complete-goal decision can confirm a goal; generic answers never qualify.')
    return d
  }
  private goal(root: CreativeRecord, text: string, messageId: string): GoalContract | undefined {
    const c = root.value.nativeGoal as GoalContract | undefined
    if (!c) return undefined
    if (![1,2].includes(c.version) || c.rootTurnId !== root.id || c.projectId !== root.projectId || c.sessionId !== root.value.sessionId || c.userMessageId !== messageId || c.userTextHash !== sourceHash(text) || c.hash !== contractHash(c)) return reject('creative_goal_integrity_changed', 'The protected goal or its complete original user input changed. Read the current user request before continuing.')
    return c
  }
  private async confirmed(projectId: string, ref: GoalRef) {
    const source = await this.root(projectId, ref.rootTurnId), c = this.goal(source.root, source.message.text, source.message.id)
    if (!c || c.status !== 'confirmed' || c.hash !== ref.hash || c.generation !== ref.generation) return reject('creative_goal_scope_stale', 'A current Main-admitted goal and its exact version are required.')
    if (c.version === 2) {
      const a = c.admission, fixed = source.root.value.frozenInput as Record<string,unknown>
      const d = a ? await this.projects.get('operation', a.operationId) : undefined
      if (!a || a.kind !== 'policy_admitted' || a.policyVersion !== 'autonomy-2026-11-17.1' || a.inputId !== source.root.value.inputId || a.permissionHash !== creativeFingerprint(fixed.nativeContextPermission ?? {}) || !d || d.projectId !== projectId || d.value.kind !== 'goal_policy_admission' || d.value.phase !== 'completed' || d.value.rootTurnId !== c.rootTurnId || d.value.hash !== c.hash || d.value.generation !== c.generation || creativeFingerprint(d.value.admission) !== creativeFingerprint(a)) return reject('creative_goal_policy_invalid', 'The original Main policy admission and frozen input are unavailable or changed.')
      return { ...source, c, d }
    }
    if (!c.confirmation || c.admission) return reject('creative_goal_confirmation_invalid', 'The original human confirmation is required for this historical goal.')
    const d = await this.record(projectId, c.decisionId)
    if (d.value.rootTurnId !== c.rootTurnId || d.value.goalHash !== c.hash || d.value.goalGeneration !== c.generation || d.value.userTextHash !== c.userTextHash || d.value.userMessageId !== c.userMessageId || d.value.status !== 'answered' || d.value.answer !== CONFIRM || d.value.answeredBy !== 'human' || d.revision !== c.confirmation.decisionRevision || c.confirmation.decisionId !== d.id) return reject('creative_goal_confirmation_invalid', 'The exact complete-checklist human confirmation is unavailable or changed.')
    return { ...source, c, d }
  }
  /** The caller gets rootTurnId from Main's admitted runtime mapping; it is not
   * accepted in model arguments. A worker cannot replace the complete root goal. */
  async propose(scope: GoalTrustedScope, rootTurnId: string, raw: unknown): Promise<CreativeDecisionResult> {
    return await this.proposeWithPolicy(scope, rootTurnId, raw, false) as CreativeDecisionResult
  }
  /** Main calls this entry only for its currently admitted primary input.
   * The model schema contains no policy/authority fields. Legacy callers and
   * pending human decisions retain their original human-only semantics. */
  async proposeAutonomous(scope: GoalTrustedScope, rootTurnId: string, raw: unknown): Promise<CreativeDecisionResult | GoalPolicyAdmissionResult> {
    return this.proposeWithPolicy(scope, rootTurnId, raw, true)
  }
  private async proposeWithPolicy(scope: GoalTrustedScope, rootTurnId: string, raw: unknown, allowPolicy: boolean): Promise<CreativeDecisionResult | GoalPolicyAdmissionResult> {
    if (scope.workItemId) return reject('creative_goal_primary_required', 'A worker may request clarification, but cannot replace the root goal contract.')
    const requested = parseCreativeGoalProposal(raw)
    const fingerprint = { action: 'goal.propose', scope, rootTurnId, proposal: requested }
    const prior = await this.projects.replay(scope.operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult | GoalPolicyAdmissionResult
    const source = await this.root(scope.projectId, rootTurnId)
    if (source.session.id !== scope.sessionId) return reject('creative_goal_scope_invalid', 'The proposal belongs to a different admitted conversation.')
    const previous = this.goal(source.root, source.message.text, source.message.id)
    if (previous && previous.status !== 'needs_revision') return reject('creative_goal_already_proposed', 'Read the saved complete-goal decision. Only an explicit human revision permits a replacement checklist.')
    const fixed = source.root.value.frozenInput as Record<string, unknown>, policySettings = await this.projects.get('settings','creative-settings')
    // The dedicated editor only permits editing its frozen document. A new
    // layer is not a new document. Resolve the exact saved identity before
    // hashing and admitting the checklist, never from a later edit receipt.
    const target = fixed.toolTarget as import('./ProductionAgent').ProductionInput['toolTarget']
    let proposal = requested
    if (target?.kind === 'photocraft' && requested.intent === 'native') {
      const photos = requested.slots.filter(slot => slot.kind === 'photocraft')
      if (photos.length > 1 || photos.some(({ ref }) => ref && (ref.id !== target.id || ref.parentId !== undefined || ref.revision !== undefined && ref.revision !== target.revision))) {
        return reject('creative_goal_existing_identity_changed', 'Use a single existing slot for the exact current image and saved revision.')
      }
      if (photos.length === 1) {
        const ref = { kind: target.kind, id: target.id, revision: target.revision }
        proposal = { ...requested, slots: requested.slots.map(slot => slot === photos[0] ? { ...slot, source: 'existing' as const, ref } : slot) }
      }
    }
    const automatic = allowPolicy && !previous && (fixed.settings as {reviewPolicy?:string}|undefined)?.reviewPolicy === 'automatic' && (policySettings?.value.reviewPolicy ?? 'automatic') === 'automatic'
    const base = { version: (automatic ? 2 : 1) as 1 | 2, rootTurnId, projectId: scope.projectId, sessionId: scope.sessionId, generation: (previous?.generation ?? 0) + 1, userMessageId: source.message.id, userTextHash: sourceHash(source.message.text), proposal }
    const hash = contractHash(base), decisionId = `goal-decision-${creativeFingerprint({ rootTurnId, hash, operationId: scope.operationId })}`
    const bindings: Record<string, GoalSlotBinding> = {}, context: GoalReadContext = { projectId: scope.projectId, sessionId: scope.sessionId, rootTurnId, hash }
    for (const slot of proposal.slots) if (slot.source === 'existing') {
      const bound = await this.reader.resolveExisting(context, slot.ref!)
      if (bound.ref.kind !== slot.kind || bound.ref.id !== slot.ref!.id || bound.ref.parentId !== slot.ref!.parentId || slot.ref!.revision !== undefined && bound.ref.revision !== slot.ref!.revision) return reject('creative_goal_existing_identity_changed', 'The existing target identity/version changed. Main must reread it before proposing a checklist.')
      bindings[slot.id] = structuredClone(bound)
    }
    if (automatic) {
      const admission: NonNullable<GoalContract['admission']> = { kind:'policy_admitted', policyVersion:'autonomy-2026-11-17.1', operationId:`goal-policy:${scope.operationId}`, inputId:String(source.root.value.inputId), permissionHash:creativeFingerprint(fixed.nativeContextPermission ?? {}), admittedAt:new Date().toISOString() }
      const c: GoalContract = { ...base, hash, status:'confirmed', decisionId:'', bindings, admission }
      const receipt: GoalPolicyAdmissionResult = { state:'policy_admitted', projectId:scope.projectId, sessionId:scope.sessionId, goalRef:{rootTurnId,hash,generation:c.generation}, source:'Main_policy', policyVersion:admission.policyVersion, contractVersion:2 }
      return await this.projects.commit(scope.operationId, fingerprint, [
        {kind:'operation',id:source.root.id,projectId:scope.projectId,expectedRevision:source.root.revision,value:{...source.root.value,nativeGoal:c}},
        {kind:'operation',id:admission.operationId,projectId:scope.projectId,expectedRevision:0,value:{kind:'goal_policy_admission',phase:'completed',sessionId:scope.sessionId,rootTurnId,hash,generation:c.generation,admission}},
      ],receipt,{projectId:scope.projectId,sessionId:scope.sessionId,operationId:rootTurnId,type:'goal_policy_admitted',data:{goalHash:hash,generation:c.generation,policyVersion:admission.policyVersion}},[...this.sourceChecks(source),{kind:'settings',id:'creative-settings',expectedRevision:policySettings?.revision ?? 0}]) as GoalPolicyAdmissionResult
    }
    const c: GoalContract = { ...base, hash, status: 'pending_confirmation', decisionId, bindings }
    // Include the FULL original text and FULL immutable typed checklist. Main
    // refuses over-size questions rather than silently truncating either source.
    const question = `完整目标确认 / Complete goal confirmation\n原始用户请求 / Original user request (${source.message.id}; SHA-256 ${c.userTextHash}):\n${source.message.text}\n\n请核对以下清单是否完整表达本次请求，包含全部结构、生成、采用和观察要求。确认只认可这份清单，不新增目录、付费、上传或凭据权限。\nCheck that this is the COMPLETE delivery checklist for the original request. Confirmation grants no additional directory, paid-call, upload or credential permission.\n\n${JSON.stringify(proposal, null, 2)}\n\n清单版本 / Checklist: ${c.generation}; SHA-256 ${hash}`
    if (question.length > 8000) return reject('creative_goal_checklist_too_large', 'The full original request and checklist exceed the current decision display contract. A paged Main-owned confirmation is required; nothing was truncated or confirmed.')
    const d: GoalDecisionValue = { kind: 'decision', purpose: GOAL_DECISION_PURPOSE, question, choices: [{ id: CONFIRM, label: '确认这是本次完整清单 / Confirm this complete checklist' }, { id: REVISE, label: '清单有遗漏或需修改 / Checklist needs revision' }], answerType: 'choice', contractVersion: 1, status: 'pending', sessionId: scope.sessionId, requestedByOperationId: scope.operationId, rootTurnId, goalHash: hash, goalGeneration: c.generation, userMessageId: c.userMessageId, userTextHash: c.userTextHash }
    const receipt = decisionResult({ kind: 'document', id: decisionId, projectId: scope.projectId, revision: 1, createdAt: '', updatedAt: '', value: d })
    return await this.projects.commit(scope.operationId, fingerprint, [
      { kind: 'operation', id: source.root.id, projectId: scope.projectId, expectedRevision: source.root.revision, value: { ...source.root.value, nativeGoal: c } },
      { kind: 'document', id: decisionId, projectId: scope.projectId, expectedRevision: 0, value: { ...d } },
    ], receipt, { projectId: scope.projectId, sessionId: scope.sessionId, operationId: rootTurnId, type: 'goal_complete_checklist_requested', data: { decisionId, goalHash: hash, generation: c.generation } }, this.sourceChecks(source)) as CreativeDecisionResult
  }
  /** Route only after trusted App IPC sender verification, using the existing
   * answerDecision shape. No new Renderer/Agent answer channel is necessary. */
  async answerHuman(raw: CreativeDecisionHumanAnswer): Promise<CreativeDecisionResult> {
    const a = exact(raw, ['operationId', 'projectId', 'decisionId', 'expectedRevision', 'answer'])
    identity(a.operationId); identity(a.projectId); identity(a.decisionId)
    if (!Number.isSafeInteger(a.expectedRevision) || Number(a.expectedRevision) < 1 || ![CONFIRM, REVISE].includes(String(a.answer))) return reject('creative_goal_answer_invalid', 'Choose one exact offered complete-checklist answer at its current revision.')
    const fingerprint = { action: 'goal.answer_human', ...raw }, prior = await this.projects.replay(raw.operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult
    const d = await this.record(raw.projectId, raw.decisionId), source = await this.root(raw.projectId, d.value.rootTurnId), c = this.goal(source.root, source.message.text, source.message.id)
    if (!c || c.decisionId !== d.id || c.hash !== d.value.goalHash || c.generation !== d.value.goalGeneration || c.status !== 'pending_confirmation' || d.value.status !== 'pending' || d.value.sessionId !== source.session.id || d.value.userMessageId !== c.userMessageId || d.value.userTextHash !== c.userTextHash) return reject('creative_goal_proposal_stale', 'The exact source turn or pending complete checklist has changed.')
    const now = new Date().toISOString(), value: GoalDecisionValue = { ...d.value, status: 'answered', answer: raw.answer, answeredBy: 'human', answeredAt: now }, updated: GoalContract = { ...c, status: raw.answer === CONFIRM ? 'confirmed' : 'needs_revision', ...(raw.answer === CONFIRM ? { confirmation: { humanOperationId: raw.operationId, decisionId: d.id, decisionRevision: raw.expectedRevision + 1, confirmedAt: now } } : {}) }
    const receipt = decisionResult({ ...d, revision: raw.expectedRevision + 1, value })
    return await this.projects.commit(raw.operationId, fingerprint, [
      { kind: 'document', id: d.id, projectId: raw.projectId, expectedRevision: raw.expectedRevision, value: { ...value } },
      { kind: 'operation', id: source.root.id, projectId: raw.projectId, expectedRevision: source.root.revision, value: { ...source.root.value, nativeGoal: updated } },
    ], receipt, { projectId: raw.projectId, sessionId: source.session.id, operationId: source.root.id, type: 'goal_complete_checklist_answered', data: { decisionId: d.id, goalHash: c.hash, answer: raw.answer } }, this.sourceChecks(source)) as CreativeDecisionResult
  }
  /** Existing reviseDecision must route here for a goal-purpose decision.
   * Revocation pauses every assigned nonterminal work; old/unknown identities
   * and successful artifacts remain intact. A new proposal needs a fresh hash. */
  async reviseHuman(raw: CreativeDecisionHumanAnswer): Promise<CreativeDecisionResult> {
    exact(raw, ['operationId', 'projectId', 'decisionId', 'expectedRevision', 'answer'])
    if (raw.answer !== REVISE || !Number.isSafeInteger(raw.expectedRevision) || raw.expectedRevision < 1) return reject('creative_goal_revision_invalid', 'Use the explicit revise-checklist choice and current decision revision.')
    identity(raw.operationId); identity(raw.projectId); identity(raw.decisionId)
    const fingerprint = { action: 'goal.revise_human', ...raw }, prior = await this.projects.replay(raw.operationId, fingerprint); if (prior) return prior.result as CreativeDecisionResult
    const d = await this.record(raw.projectId, raw.decisionId), source = await this.confirmed(raw.projectId, { rootTurnId: d.value.rootTurnId, hash: d.value.goalHash, generation: d.value.goalGeneration })
    const now = new Date().toISOString(), value: GoalDecisionValue = { ...d.value, answer: REVISE, answeredBy: 'human', answeredAt: now, previousAnswers: [...(d.value.previousAnswers ?? []), { answer: CONFIRM, revision: d.revision, changedAt: now }] }
    const { confirmation: _confirmation, ...unconfirmed } = source.c
    const workChecks = await this.projects.readChecks(raw.projectId, ['work'])
    const works = (await this.projects.list('work', raw.projectId)).filter(work => (work.value.goalScope as GoalScope | undefined)?.rootTurnId === source.c.rootTurnId)
    const mutations: CreativeMutation[] = works.map(work => ({ kind: 'work', id: work.id, projectId: raw.projectId, expectedRevision: work.revision, value: { ...work.value, reviewRequired: true, reviewDecisionId: d.id, decisionReviewIds: [...new Set([...(Array.isArray(work.value.decisionReviewIds) ? work.value.decisionReviewIds as string[] : []), d.id])], ...(!['succeeded', 'failed', 'cancelled', 'reconciliation_required'].includes(String(work.value.state)) ? { state: 'waiting_user', error: 'human_goal_changed_review_required' } : {}) } }))
    const receipt = decisionResult({ ...d, revision: raw.expectedRevision + 1, value })
    return await this.projects.commit(raw.operationId, fingerprint, [
      { kind: 'document', id: d.id, projectId: raw.projectId, expectedRevision: raw.expectedRevision, value: { ...value } },
      { kind: 'operation', id: source.root.id, projectId: raw.projectId, expectedRevision: source.root.revision, value: { ...source.root.value, nativeGoal: { ...unconfirmed, status: 'needs_revision' } } }, ...mutations,
    ], receipt, { projectId: raw.projectId, sessionId: source.session.id, operationId: source.root.id, type: 'goal_complete_checklist_revoked', data: { decisionId: d.id, goalHash: source.c.hash, affectedWorkIds: works.map(work => work.id) } }, [...this.sourceChecks(source), ...workChecks]) as CreativeDecisionResult
  }
  /** Attach future identities only after the actual CREATE service returns and
   * its permanent assignment is durable. Never accept a model-provided native ID. */
  async bindCreated(scope: GoalTrustedScope, ref: GoalRef, slotId: string, sourceOperationId: string, ordinal: number): Promise<GoalSlotBinding> {
    identity(slotId); identity(sourceOperationId)
    if (!Number.isSafeInteger(ordinal) || ordinal < 0) return reject('creative_goal_binding_invalid', 'Select an exact authoritative creation ordinal.')
    const fingerprint = { action: 'goal.bind_created', scope, ref, slotId, sourceOperationId, ordinal }, prior = await this.projects.replay(scope.operationId, fingerprint); if (prior) return prior.result as GoalSlotBinding
    const source = await this.confirmed(scope.projectId, ref), { root, c, d } = source, slot = c.proposal.slots.find(slot => slot.id === slotId)
    if (!slot || slot.source !== 'created') return reject('creative_goal_binding_invalid', 'Only an unbound future slot can receive a native creation identity.')
    if (scope.sessionId !== c.sessionId) return reject('creative_goal_scope_invalid', 'The binding belongs to a different admitted conversation.')
    const work = scope.workItemId ? await this.projects.get('work', identity(scope.workItemId)) : undefined
    if (scope.workItemId) {
      const assigned = work?.value.goalScope as GoalScope | undefined
      if (!work || work.projectId !== c.projectId || work.value.sessionId !== c.sessionId || work.value.reviewRequired === true || !assigned || assigned.rootTurnId !== c.rootTurnId || assigned.hash !== c.hash || assigned.generation !== c.generation) return reject('creative_goal_assignment_expansion', 'Only the worker current persisted goal subset can bind a creation.')
      const allowedSlots = new Set(c.proposal.requirements.filter(requirement => assigned.requirementIds.includes(requirement.id)).flatMap(requirement => [...('targetSlot' in requirement ? [requirement.targetSlot] : []), ...('sourceSlot' in requirement ? [requirement.sourceSlot] : [])]))
      if (!allowedSlots.has(slotId)) return reject('creative_goal_assignment_expansion', 'The selected future slot is outside this worker assigned requirements.')
    }
    let created: Awaited<ReturnType<GoalNativeReader['created']>>
    try { created = await this.reader.created(readContext(c), sourceOperationId) }
    catch { return reject('creative_goal_creation_unproven', 'Main could not prove the original same-goal native CREATE and permanent assignments; no binding was changed.') }
    const native = created.refs[ordinal]
    const operation = await this.projects.get('operation', sourceOperationId), storedScope = operation?.value.scope as GoalTrustedScope | undefined
    if (created.sourceOperationId !== sourceOperationId || created.rootTurnId !== c.rootTurnId || !native || native.kind !== slot.kind || operation?.projectId !== scope.projectId || operation.value.phase !== 'completed' || storedScope?.projectId !== scope.projectId || storedScope.operationId !== sourceOperationId || storedScope.sessionId !== c.sessionId || scope.workItemId !== undefined && storedScope.workItemId !== scope.workItemId || !operation.value.receipt) return reject('creative_goal_creation_unproven', 'Main could not prove the exact same-root native creation and saved receipt. Modify/read artifacts do not bind a future slot.')
    try { await this.reader.resolveExisting(readContext(c), native) }
    catch { return reject('creative_goal_creation_unavailable', 'The exact created native object is unavailable, not saved or no longer permitted; no binding was changed.') }
    const workerChecks: CreativeReadCheck[] = work ? [{ kind: 'work', id: work.id, projectId: c.projectId, expectedRevision: work.revision }] : []
    const binding: GoalSlotBinding = { ref: native, sourceOperationId, creationOrdinal: ordinal }
    if (c.bindings[slotId]) {
      if (creativeFingerprint(c.bindings[slotId]) !== creativeFingerprint(binding)) return reject('creative_goal_slot_already_bound', 'The slot already has an immutable native identity; changing operation ID cannot replace it.')
      return await this.projects.commit(scope.operationId, fingerprint, [], binding, undefined, [...this.sourceChecks(source), ...workerChecks, { kind: 'operation', id: root.id, projectId: c.projectId, expectedRevision: root.revision }, { kind: d.kind, id: d.id, projectId: c.projectId, expectedRevision: d.revision }, { kind: 'operation', id: operation.id, projectId: c.projectId, expectedRevision: operation.revision }]) as GoalSlotBinding
    }
    return await this.projects.commit(scope.operationId, fingerprint, [{ kind: 'operation', id: root.id, projectId: c.projectId, expectedRevision: root.revision, value: { ...root.value, nativeGoal: { ...c, bindings: { ...c.bindings, [slotId]: binding } } } }], binding, undefined, [...this.sourceChecks(source), ...workerChecks, { kind: d.kind, id: d.id, projectId: c.projectId, expectedRevision: d.revision }, { kind: 'operation', id: operation.id, projectId: c.projectId, expectedRevision: operation.revision }]) as GoalSlotBinding
  }
  /** Called by Main's delegate admission, which has already admitted the work.
   * Root completion always reads all requirements, never this subset. */
  async assign(scope: GoalTrustedScope, ref: GoalRef, workItemId: string, requirementIds: readonly string[], expectedWorkRevision: number): Promise<GoalScope> {
    identity(workItemId)
    const fingerprint = { action: 'goal.assign', scope, ref, workItemId, requirementIds, expectedWorkRevision }, prior = await this.projects.replay(scope.operationId, fingerprint); if (prior) return prior.result as GoalScope
    const source = await this.confirmed(scope.projectId, ref), { c } = source, ids = new Set(c.proposal.requirements.map(r => r.id)), work = await this.projects.get('work', workItemId)
    if (!requirementIds.length || new Set(requirementIds).size !== requirementIds.length || requirementIds.some(id => !ids.has(id)) || !work || work.projectId !== c.projectId || work.value.sessionId !== scope.sessionId || !Number.isSafeInteger(expectedWorkRevision) || expectedWorkRevision < 1) return reject('creative_goal_assignment_invalid', 'Assign only a nonempty subset of this exact confirmed root checklist to the admitted work.')
    const assignment: GoalScope = { ...ref, requirementIds: [...requirementIds] }
    if (work.value.goalScope && creativeFingerprint(work.value.goalScope) !== creativeFingerprint(assignment)) return reject('creative_goal_assignment_immutable', 'This work already has its fixed goal scope; human revision requires new admission.')
    return await this.projects.commit(scope.operationId, fingerprint, [{ kind: 'work', id: work.id, projectId: c.projectId, expectedRevision: expectedWorkRevision, value: { ...work.value, goalScope: assignment } }], assignment, undefined, [...this.sourceChecks(source), { kind: 'operation', id: source.root.id, projectId: c.projectId, expectedRevision: source.root.revision }, { kind: source.d.kind, id: source.d.id, projectId: c.projectId, expectedRevision: source.d.revision }]) as GoalScope
  }
  async read(projectId: string, rootTurnId: string): Promise<GoalContract | undefined> {
    const source = await this.root(projectId, rootTurnId)
    return this.goal(source.root, source.message.text, source.message.id)
  }
  /** Safe Main guard for continuation admission; objective text never grants
   * permission. Root/worker/continuation must carry this exact ref and subset. */
  async requireScope(projectId: string, scope: GoalScope): Promise<GoalContract> {
    const { c } = await this.confirmed(projectId, scope), ids = new Set(c.proposal.requirements.map(r => r.id))
    if (!scope.requirementIds.length || new Set(scope.requirementIds).size !== scope.requirementIds.length || scope.requirementIds.some(id => !ids.has(id))) return reject('creative_goal_scope_invalid', 'The follow-up must retain the original confirmed goal and exact authorized requirement subset.')
    return c
  }
  /** Merge these checks into the SAME durable admit commit, alongside existing
   * permission/lease/link/task/unknown checks. This read alone grants no effect. */
  async admissionChecks(projectId: string, scope: GoalScope, workItemId?: string): Promise<readonly CreativeReadCheck[]> {
    await this.requireScope(projectId, scope)
    const source = await this.confirmed(projectId, scope)
    const checks: CreativeReadCheck[] = [...this.sourceChecks(source), { kind: 'operation', id: source.root.id, projectId, expectedRevision: source.root.revision }, { kind: source.d.kind, id: source.d.id, projectId, expectedRevision: source.d.revision }]
    if (workItemId) {
      const work = await this.projects.get('work', identity(workItemId)), assigned = work?.value.goalScope as GoalScope | undefined
      if (!work || work.projectId !== projectId || work.value.reviewRequired === true || !assigned || assigned.rootTurnId !== scope.rootTurnId || assigned.hash !== scope.hash || assigned.generation !== scope.generation || scope.requirementIds.some(id => !assigned.requirementIds.includes(id))) return reject('creative_goal_assignment_expansion', 'A worker or follow-up cannot expand its persisted assigned goal subset.')
      checks.push({ kind: 'work', id: work.id, projectId, expectedRevision: work.revision })
    }
    return checks
  }
  private sourceChecks(source: Awaited<ReturnType<CreativeGoalContracts['root']>>): CreativeReadCheck[] {
    return [{ kind: 'project', id: source.project.id, expectedRevision: source.project.revision }, { kind: 'session', id: source.session.id, projectId: source.project.id, expectedRevision: source.session.revision }]
  }
  async evaluateRoot(projectId: string, rootTurnId: string, replyEnded: boolean): Promise<GoalEvaluation> {
    const c = await this.read(projectId, rootTurnId)
    return this.evaluate(projectId, c, replyEnded)
  }
  async evaluateWork(projectId: string, workItemId: string, replyEnded: boolean): Promise<GoalEvaluation> {
    const work = await this.projects.get('work', identity(workItemId)), scope = work?.value.goalScope as GoalScope | undefined
    if (!scope || work?.projectId !== projectId || work.value.reviewRequired === true) return { goal: 'unresolved', status: 'Blocked', replyEnded, complete: false, conditions: [], code: 'worker_goal_scope_unavailable' }
    const c = await this.requireScope(projectId, scope)
    return this.evaluate(projectId, c, replyEnded, scope.requirementIds)
  }
  private async evaluate(projectId: string, c: GoalContract | undefined, replyEnded: boolean, requirementIds?: readonly string[]): Promise<GoalEvaluation> {
    if (c?.status === 'confirmed') await this.confirmed(projectId, { rootTurnId: c.rootTurnId, hash: c.hash, generation: c.generation })
    const result = await evaluateCreativeGoal({ ...(c ? { contract: c } : {}), reader: this.reader, replyEnded, ...(requirementIds ? { requirementIds } : {}) })
    if (c) {
      const after = await this.read(projectId, c.rootTurnId)
      if (!after || creativeFingerprint(after) !== creativeFingerprint(c)) return { ...result, status: 'Blocked', complete: false, code: 'goal_version_changed_during_evaluation', conditions: [...result.conditions, { id: '$goal', status: 'Blocked', code: 'goal_version_changed_during_evaluation', refs: [] }] }
    }
    return result
  }
}
