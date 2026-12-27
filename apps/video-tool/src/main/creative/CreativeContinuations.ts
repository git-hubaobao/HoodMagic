import { randomUUID } from 'node:crypto'
import type { CreativeRecord, CreativeReadCheck } from '../../shared/creative/contracts'
import type { GoalScope } from '../../shared/creative/goals'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { NativeContinuationState } from '../../shared/nativeTools/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'

export type ContinuationReconcileIdentity = Readonly<{
  projectId: string; sessionId: string; continuationId: string; expectedRevision: number
  runtimeInputOperationId: string; dispatchClaimId: string
}>
/** Produced only by Main after inspecting its original serialized admission.
 * An absent operation by itself is not evidence that runtime admission failed. */
export type ContinuationAdmissionEvidence = Readonly<
  | { kind: 'unknown'; reason?: string }
  | { kind: 'main_durable_admission_absent'; continuationId: string; runtimeInputOperationId: string; dispatchClaimId: string; proofId: string; checkedAt: string }
>
type NotAdmittedProof = Extract<ContinuationAdmissionEvidence, { kind: 'main_durable_admission_absent' }>
type Value = Record<string, unknown> & {
  sessionId: string; turnId: string; workItemId?: string; sourceOperationId: string; stepId: string
  objective: string; scope: CreativeToolScope; state: NativeContinuationState; frozenInput: Record<string, unknown>
  runtimeInputOperationId: string; observations: number; dispatchClaimId?: string; terminalFingerprint?: string; receipt?: CreativeToolReceipt; error?: string
  observedInputPhase?: string; stopRequested?: boolean; dispatchBoundaryVersion?: 1 | undefined; notAdmittedProof?: NotAdmittedProof | undefined
  goalScope?: GoalScope
}
type RecordType = CreativeRecord<Value>
const terminal = new Set(['completed', 'cancelled', 'waiting_user', 'paused'])
/** This outbox stores intent, claims and original-admission observations only.
 * Generation and adoption remain in their original native operation journals. */
export class CreativeContinuations {
  private running = new Set<string>()
  private closing = false
  constructor(private readonly d: {
    projects: CreativeProjectService
    observe(scope: CreativeToolScope, sourceOperationId: string): Promise<CreativeToolReceipt>
    admit(record: RecordType): Promise<void | boolean>
    /** Extra Main permission gate after the durable claim. dispatch must repeat
     * its authoritative checks inside the same serialized admission as commit. */
    authorizeDispatch(record: RecordType): Promise<void>
    dispatch(record: RecordType): Promise<void>
    proveNotAdmitted?(record: RecordType): Promise<ContinuationAdmissionEvidence>
    verifyCompleted?(record: RecordType): Promise<boolean>
    onCompleted?(record: RecordType): Promise<void>
    changed?: ((sessionId: string) => void) | undefined
  }) {}
  async register(scope: CreativeToolScope, turnId: string, input: { sourceOperationId: string; stepId: string; objective: string },goalAdmission?:Readonly<{scope:GoalScope;readChecks:readonly CreativeReadCheck[]}>): Promise<RecordType> {
    if (!turnId || !input.sourceOperationId || !/^[\w-]{1,100}$/u.test(input.stepId) || !input.objective?.trim() || input.objective.length > 8000) throw new KnownToolRejectionError('continuation_input_invalid', 'Use the exact accepted source operation, a stable step ID and a bounded follow-up objective.')
    const source = await this.d.projects.get('operation', input.sourceOperationId), savedScope = source?.value.scope as CreativeToolScope | undefined
    const parent = await this.d.projects.get('operation', turnId)
    if (!source || source.projectId !== scope.projectId || source.value.phase !== 'completed' || savedScope?.sessionId !== scope.sessionId || savedScope.workItemId !== scope.workItemId || !parent || parent.projectId !== scope.projectId || parent.value.sessionId !== scope.sessionId || !parent.value.frozenInput) throw new KnownToolRejectionError('continuation_source_invalid', 'The source must have a durable native receipt in this exact input scope; inspect unknown operations instead.')
    const receipt = source.value.receipt as CreativeToolReceipt
    if (source.value.tool === 'harness_delegate' || receipt?.tool === 'harness_delegate') throw new KnownToolRejectionError('continuation_source_invalid', 'Observe this delegated worker with harness_work. Its scheduling receipt is not a native media result.')
    if (!['accepted', 'waiting', 'completed'].includes(receipt?.phase)) throw new KnownToolRejectionError('continuation_source_unknown', 'A cancelled or unknown source cannot authorize an automatic follow-up.')
    const id = `continuation-${creativeFingerprint([scope.projectId, scope.sessionId, input.sourceOperationId, input.stepId])}`
    const prior = await this.d.projects.get<Value>('continuation', id)
    if (prior) {
      if (prior.value.objective !== input.objective || prior.value.turnId !== turnId || creativeFingerprint(prior.value.goalScope??null)!==creativeFingerprint(goalAdmission?.scope??null)) throw new KnownToolRejectionError('continuation_identity_conflict', 'This logical step already has a different fixed objective or goal scope.')
      return prior
    }
    const value: Value = { ...input, sessionId: scope.sessionId, turnId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), ...(goalAdmission?{goalScope:goalAdmission.scope}:{}),scope, state: 'waiting_native', frozenInput: parent.value.frozenInput as Record<string, unknown>, runtimeInputOperationId: `continue-${id}`, observations: 0 }
    await this.d.projects.commit(`${id}:register`, { id, value }, [{ kind: 'continuation', id, projectId: scope.projectId, expectedRevision: 0, value }], { id }, { projectId: scope.projectId, sessionId: scope.sessionId, operationId: scope.operationId, type: 'continuation_registered', data: { id, sourceOperationId: input.sourceOperationId, state: value.state } },goalAdmission?.readChecks)
    this.d.changed?.(scope.sessionId)
    return (await this.d.projects.get<Value>('continuation', id))!
  }
  async list(projectId: string, sessionId: string): Promise<readonly RecordType[]> {
    if ((await this.d.projects.session(sessionId)).projectId !== projectId) throw new KnownToolRejectionError('continuation_scope_invalid', 'This conversation is outside the project.')
    return (await this.d.projects.list('continuation', projectId)).filter(record => record.value.sessionId === sessionId) as RecordType[]
  }
  private async update(record: RecordType, patch: Partial<Value>): Promise<RecordType> {
    if (Object.entries(patch).every(([key, value]) => creativeFingerprint({ value: record.value[key] }) === creativeFingerprint({ value }))) return record
    await this.d.projects.commit(`${record.id}:r${record.revision}:${creativeFingerprint(patch).slice(0,16)}`, { id: record.id, revision: record.revision, patch }, [{ kind: 'continuation', id: record.id, projectId: record.projectId, expectedRevision: record.revision, value: { ...record.value, ...patch } }], null, { projectId: record.projectId!, sessionId: record.value.sessionId, type: 'continuation_changed', data: { id: record.id, state: patch.state ?? record.value.state } })
    this.d.changed?.(record.value.sessionId)
    return (await this.d.projects.get<Value>('continuation', record.id))!
  }
  private async originalInput(record: RecordType): Promise<CreativeRecord | undefined> {
    const input = await this.d.projects.get('operation', record.value.runtimeInputOperationId)
    if (input && (input.projectId !== record.projectId || input.value.sessionId !== record.value.sessionId || input.value.workItemId !== record.value.workItemId || input.value.continuationId !== record.id || input.value.dispatchClaimId !== undefined && input.value.dispatchClaimId !== record.value.dispatchClaimId || record.value.dispatchBoundaryVersion === 1 && (input.value.dispatchBoundaryVersion !== 1 || input.value.dispatchClaimId !== record.value.dispatchClaimId))) throw new KnownToolRejectionError('continuation_input_identity_conflict', 'The original input does not belong to this exact continuation claim.')
    return input
  }
  private async observeInput(record: RecordType, input: CreativeRecord): Promise<RecordType> {
    const phase = String(input.value.phase)
    let patch: Partial<Value> = { observedInputPhase: phase }
    if (phase === 'completed') patch = { ...patch, ...(this.d.verifyCompleted && await this.d.verifyCompleted(record) ? { state: 'completed' as const, error: '' } : { state: 'waiting_user' as const, error: 'continuation_delivery_not_verified' }) }
    else if (phase === 'cancelled') patch = { ...patch, state: 'cancelled', error: 'continuation_input_stopped' }
    else if (phase === 'failed_before_submit' || phase === 'rejected') patch = { ...patch, state: 'waiting_user', error: 'continuation_input_rejected' }
    else if (['queued', 'running', 'stopping'].includes(phase)) patch = { ...patch, state: 'dispatching', error: '' }
    else patch = { ...patch, state: 'reconciliation_required', error: 'continuation_input_unknown' }
    const latest = await this.d.projects.get<Value>('continuation', record.id)
    if (!latest || latest.value.runtimeInputOperationId !== record.value.runtimeInputOperationId || latest.value.dispatchClaimId !== record.value.dispatchClaimId) throw new KnownToolRejectionError('continuation_identity_conflict', 'The continuation identity changed during observation.')
    // Observing a late original is safe. It cannot undo a human stop or start work.
    const settled = await this.update(latest, latest.value.stopRequested || latest.value.state === 'paused' ? { observedInputPhase: phase } : patch)
    if (settled.value.state === 'completed' && latest.value.state !== 'completed') await this.d.onCompleted?.(settled)
    return settled
  }
  private matchesProof(record: RecordType, proof: NotAdmittedProof | undefined): proof is NotAdmittedProof {
    return record.value.dispatchBoundaryVersion === 1 && !!proof && proof.kind === 'main_durable_admission_absent' && proof.continuationId === record.id && proof.runtimeInputOperationId === record.value.runtimeInputOperationId && proof.dispatchClaimId === record.value.dispatchClaimId && !!proof.proofId?.trim() && Number.isFinite(Date.parse(proof.checkedAt))
  }
  /** Explicit human reconciliation. The client supplies identity and revision;
   * only Main may supply evidence that the original admission never occurred. */
  async reconcile(identity: ContinuationReconcileIdentity): Promise<RecordType> {
    const fields = ['projectId', 'sessionId', 'continuationId', 'expectedRevision', 'runtimeInputOperationId', 'dispatchClaimId']
    const invalid = () => new KnownToolRejectionError('continuation_reconcile_input_invalid', 'Supply only the exact original continuation identity and current revision; Main determines admission evidence.')
    if (!identity || typeof identity !== 'object' || Array.isArray(identity) || ![Object.prototype, null].includes(Object.getPrototypeOf(identity))) throw invalid()
    const raw = identity as unknown as Record<string, unknown>, keys = Reflect.ownKeys(identity)
    if (keys.length !== fields.length || keys.some(key => typeof key !== 'string' || !fields.includes(key)) || !fields.every(key => Object.hasOwn(raw, key))) throw invalid()
    if (!Number.isSafeInteger(raw.expectedRevision) || Number(raw.expectedRevision) < 1 || fields.filter(key => key !== 'expectedRevision').some(key => typeof raw[key] !== 'string' || !(raw[key] as string).length || (raw[key] as string).length > 512 || /[\u0000-\u0020\u007f]/u.test(raw[key] as string))) throw invalid()
    await this.d.projects.requireProject(identity.projectId, false)
    const session = await this.d.projects.get('session', identity.sessionId)
    let record = await this.d.projects.get<Value>('continuation', identity.continuationId)
    if (!session || session.projectId !== identity.projectId || !record || record.projectId !== identity.projectId || record.value.sessionId !== identity.sessionId) throw new KnownToolRejectionError('continuation_scope_invalid', 'This continuation is outside the selected conversation.')
    if (record.revision !== identity.expectedRevision) throw new KnownToolRejectionError('continuation_revision_conflict', 'Read the current continuation before reconciling it.')
    if (record.value.runtimeInputOperationId !== identity.runtimeInputOperationId || !record.value.dispatchClaimId || record.value.dispatchClaimId !== identity.dispatchClaimId) throw new KnownToolRejectionError('continuation_identity_conflict', 'Inspect the exact original input and dispatch claim.')
    if (this.running.has(record.id)) throw new KnownToolRejectionError('continuation_reconciliation_busy', 'The original continuation is already being inspected.')
    this.running.add(record.id)
    try {
      const original = await this.originalInput(record)
      if (original) return this.observeInput(record, original)
      if (record.value.stopRequested || record.value.state === 'paused' || ['completed', 'cancelled'].includes(record.value.state)) return record
      const proof = await this.d.proveNotAdmitted?.(record) ?? { kind: 'unknown' as const }
      const latest = await this.d.projects.get<Value>('continuation', record.id)
      if (!latest || latest.revision !== record.revision) throw new KnownToolRejectionError('continuation_revision_conflict', 'The continuation changed during original-admission inspection.')
      record = latest
      const admitted = await this.originalInput(record)
      if (admitted) return this.observeInput(record, admitted)
      if (proof.kind === 'unknown') return this.update(record, { state: 'reconciliation_required', error: proof.reason || 'continuation_dispatch_not_proven' })
      if (!this.matchesProof(record, proof)) throw new KnownToolRejectionError('continuation_evidence_invalid', 'Main evidence must identify this exact original input and dispatch claim.')
      await this.d.authorizeDispatch(record)
      return this.update(record, { state: 'ready', error: '', observedInputPhase: 'not_admitted', notAdmittedProof: proof })
    } finally { this.running.delete(identity.continuationId) }
  }
  async stop(projectId: string, sessionId?: string, workItemId?: string, goalRootTurnId?: string): Promise<void> {
    for (const record of await this.d.projects.list('continuation', projectId) as readonly RecordType[]) if ((!sessionId || record.value.sessionId === sessionId) && (!workItemId || record.value.workItemId === workItemId) && (!goalRootTurnId || record.value.goalScope?.rootTurnId === goalRootTurnId) && !['completed', 'cancelled'].includes(record.value.state)) await this.update(record, { state: record.value.state === 'reconciliation_required' ? 'reconciliation_required' : 'paused', stopRequested: true, error: record.value.state === 'reconciliation_required' ? 'execution_stopped_unknown' : 'execution_stopped' })
  }
  async resume(projectId: string, sessionId?: string, workItemId?: string): Promise<void> {
    for (const record of await this.d.projects.list('continuation', projectId) as readonly RecordType[]) {
      if ((sessionId && record.value.sessionId !== sessionId) || (workItemId && record.value.workItemId !== workItemId) || !['paused', 'waiting_user', 'reconciliation_required'].includes(record.value.state)) continue
      if (await this.d.admit(record) === false) continue
      // Resume can release a stop, but cannot clear ambiguous admission or make
      // an absent input a proof of non-execution. A claim is never replaced.
      if (record.value.state === 'reconciliation_required') { if (record.value.stopRequested) await this.update(record, { stopRequested: false }); continue }
      const original = await this.originalInput(record)
      if (original) { await this.update(record, { state: 'dispatching', stopRequested: false, error: '' }); continue }
      if (record.value.dispatchClaimId && !this.matchesProof(record, record.value.notAdmittedProof)) { await this.update(record, { state: 'reconciliation_required', stopRequested: false, error: 'continuation_dispatch_not_proven' }); continue }
      await this.update(record, { state: 'waiting_native', observations: 0, stopRequested: false, error: '' })
    }
  }
  /** On restart, an uncertain claim only observes its original input. A missing
   * input stays unknown until explicit, Main-proven reconciliation. */
  async tick(): Promise<void> {
    if (this.closing) return
    for (const record of await this.d.projects.list('continuation') as readonly RecordType[]) {
      if (terminal.has(record.value.state) || this.running.has(record.id)) continue
      this.running.add(record.id)
      try { await this.advance(record) } catch { /* The exact original identity remains available for explicit inspection. */ }
      finally { this.running.delete(record.id) }
    }
  }
  private async advance(initial: RecordType): Promise<void> {
    let record = initial
    const existingInput = await this.originalInput(record)
    if (existingInput) { await this.observeInput(record, existingInput); return }
    if (record.value.stopRequested || record.value.state === 'reconciliation_required') return
    if (record.value.state === 'dispatching') { await this.update(record, { state: 'reconciliation_required', error: 'continuation_dispatch_receipt_missing' }); return }
    if (record.value.dispatchClaimId && !this.matchesProof(record, record.value.notAdmittedProof)) { await this.update(record, { state: 'reconciliation_required', error: 'continuation_dispatch_not_proven' }); return }
    // Earlier versions registered accepted delegations as media waits. Retire
    // only an unclaimed wait; never change its worker or a dispatched input.
    if (record.value.state === 'waiting_native' && !record.value.dispatchClaimId && !record.value.workItemId) {
      const source = await this.d.projects.get('operation',record.value.sourceOperationId)
      const receipt = source?.value.receipt as CreativeToolReceipt | undefined
      if (source && source.projectId === record.projectId && source.value.tool === 'harness_delegate' &&
          receipt?.sessionId === record.value.sessionId && receipt.operationId === source.id &&
          (receipt.result as {workItemId?:unknown}|undefined)?.workItemId === source.id) {
        await this.update(record, {state:'cancelled', error:'delegation_observed_by_scheduler'})
        return
      }
    }
    try { if (await this.d.admit(record) === false) return } catch { await this.update(record, { state: 'waiting_user', error: 'continuation_permission_or_target_changed' }); return }
    const receipt = await this.d.observe(record.value.scope, record.value.sourceOperationId)
    const proofs = (receipt.result as { proofs?: readonly { state: string; terminalFailure?: boolean }[] })?.proofs ?? []
    if (receipt.phase === 'outcome_unknown') { await this.update(record, { state: 'reconciliation_required', receipt, error: 'source_outcome_unknown' }); return }
    if (receipt.phase === 'cancelled' || receipt.execution === 'failed' || receipt.delivery === 'partial' || receipt.delivery === 'blocked' || proofs.some(proof => proof.terminalFailure)) { await this.update(record, { state: 'waiting_user', receipt, error: 'source_failed_or_cancelled' }); return }
    if (proofs.some(proof => proof.state === 'unavailable')) {
      const observations = record.value.observations + 1
      await this.update(record, { observations, receipt, state: observations >= 20 ? 'waiting_user' : 'waiting_original', error: 'original_unavailable' }); return
    }
    if (receipt.phase !== 'completed') return
    if (!receipt.artifacts.length || !proofs.length || proofs.some(proof => proof.state !== 'completed')) { await this.update(record, { state: 'waiting_user', receipt, error: 'source_delivery_not_verified' }); return }
    record = await this.update(record, { state: 'ready', receipt, terminalFingerprint: creativeFingerprint(receipt) })
    try { if (await this.d.admit(record) === false) return } catch { await this.update(record, { state: 'waiting_user', error: 'continuation_permission_or_target_changed' }); return }
    const dispatchClaimId = record.value.dispatchClaimId ?? randomUUID()
    // Consuming a Main proof before dispatch prevents it authorizing a retry if
    // this very attempt later becomes unknown. Only a fresh inspection can do so.
    record = await this.update(record, { state: 'dispatching', dispatchClaimId, dispatchBoundaryVersion: record.value.dispatchClaimId ? record.value.dispatchBoundaryVersion : 1, notAdmittedProof: undefined })
    if (record.value.dispatchClaimId !== dispatchClaimId) return
    let dispatchStarted = false
    try {
      await this.d.authorizeDispatch(record)
      const latest = await this.d.projects.get<Value>('continuation', record.id)
      if (!latest || latest.value.state !== 'dispatching' || latest.value.stopRequested || latest.value.dispatchClaimId !== dispatchClaimId) return
      record = latest
      dispatchStarted = true
      await this.d.dispatch(record)
    } catch (error) {
      const latest = await this.d.projects.get<Value>('continuation', record.id)
      if (!latest || latest.value.state === 'paused' || latest.value.stopRequested) return
      const original = await this.originalInput(latest)
      const rejected = !dispatchStarted || error instanceof KnownToolRejectionError && !original
      await this.update(latest, { state: rejected ? 'waiting_user' : 'reconciliation_required', error: rejected ? 'continuation_dispatch_rejected' : 'continuation_dispatch_unknown' })
    }
  }
  close(): void { this.closing = true }
}
