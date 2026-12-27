import { randomUUID } from 'node:crypto'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasPlanReceipt, CanvasPlanRequest, CanvasPlanResult, CanvasPlanScope, CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { creativeFingerprint } from '../creative/CreativeStore'
import { resolveCanvasIntentScope } from './CanvasIntentScope'
import { CanvasPlanAdmission, identity, type CanvasPlanDependencies } from './CanvasPlanAdmission'
import { canCancelPlan, cancellableRun, cancellationClaim, commandFor, hasPendingApproval, withdraw } from './CanvasPlanCancellation'
import { conflict, planGraph, planScope, validatePlan } from './CanvasPlanGraph'
import { active, matchesRun, otherPendingNodes, reconcilePlan, summarize, type CanvasPlanAttempt, type CanvasPlanJournal } from './CanvasPlanReceipts'

type Row = { revision: number; value: CanvasPlanJournal }
const journalId = (operationId: string) => `canvas-plan-${creativeFingerprint(operationId)}`
const belongs = (p: CanvasPlanReceipt, s: CanvasPlanScope, workflowId: string) => p.projectId === s.projectId &&
  p.sessionId === s.sessionId && p.boardId === s.boardId && p.workflowId === workflowId
function update(journal: CanvasPlanJournal, step: CanvasPlanStep) {
  const p = journal.receipt
  journal.receipt = summarize({ ...p, steps: p.steps.map(s => s.nodeId === step.nodeId ? step : s) })
}
function invalidate(plan: CanvasPlanReceipt): CanvasPlanReceipt {
  const { fingerprint: _discard, ...rest } = plan
  return { ...rest, state: 'stale', canResume: false, diagnostics: ['画板或授权已变化，请重新预检。 / Board or approval changed. Prepare again.'] }
}

/** One approval admits one preflighted frontier. Neither list, restart nor a
 * successful dependency is permission to run a newly available downstream step. */
export class CanvasPlanService {
  private readonly admission: CanvasPlanAdmission
  private readonly pending = new Map<string, Promise<unknown>>()
  // A cancellation queued behind a confirming wave must block its next handoff.
  // Only the serialized, scope-validated operation may mutate the ledger or stop a run.
  private readonly withdrawals = new Set<Extract<CanvasPlanRequest, { action: 'cancel' }>>()
  private withdrawing(plan: CanvasPlanReceipt) {
    return [...this.withdrawals].some(r => r.operationId === plan.operationId && r.selectionRevision === plan.selectionRevision &&
      r.projectId === plan.projectId && r.sessionId === plan.sessionId && r.boardId === plan.boardId)
  }
  constructor(private readonly d: CanvasPlanDependencies) { this.admission = new CanvasPlanAdmission(d) }
  private get queries() { return this.d.workflows.getGenerationRuntimeHost().queries }
  private resolve(scope: CanvasPlanScope) {
    return resolveCanvasIntentScope(this.d.projects, this.d.workflows.getWorkflowRepository(), scope)
  }
  async execute(request: CanvasPlanRequest): Promise<CanvasPlanResult> {
    validatePlan(request)
    const input = structuredClone(request), key = input.boardId
    if (input.action === 'cancel') this.withdrawals.add(input)
    const next = (this.pending.get(key) ?? Promise.resolve()).catch(() => {}).then(() => this.run(input))
    this.pending.set(key, next)
    try { return await next } finally {
      if (input.action === 'cancel') this.withdrawals.delete(input)
      if (this.pending.get(key) === next) this.pending.delete(key)
    }
  }
  private async save(row: Row, claiming?: CanvasPlanStep) {
    const { projects } = this.d, { receipt } = row.value, { projectId, operationId } = receipt
    // A different plan cannot bypass an uncertain handoff by choosing a fresh
    // operationId. Guard the scan and the new claim in the same SQLite CAS.
    const checks = claiming ? await projects.readChecks(projectId, ['operation', 'lease']) : undefined
    if (claiming) {
      if (otherPendingNodes(receipt, await projects.list('operation', projectId)).has(claiming.nodeId)) throw conflict()
      await this.admission.current(receipt)
    }
    await projects.commit(`plan-save-${randomUUID()}`, row.value, [{ kind: 'operation', projectId, id: journalId(operationId),
      expectedRevision: row.revision, value: { ...row.value, sessionId: receipt.sessionId } }], null, undefined, checks)
    row.revision++
  }
  private async refresh(row: Row) {
    if (!row.value.attempts.length) return
    const before = creativeFingerprint(row.value)
    await reconcilePlan(row.value, this.queries, this.d.core.getVideoToolDataDir())
    if (before !== creativeFingerprint(row.value)) await this.save(row)
  }
  private async run(input: CanvasPlanRequest): Promise<CanvasPlanResult> {
    const graph = await this.resolve(input)
    if (input.action !== 'list') {
      const prior = await this.d.projects.get<CanvasPlanJournal>('operation', journalId(input.operationId))
      if (prior && (prior.projectId !== input.projectId || prior.value.kind !== 'canvas_plan' ||
          !belongs(prior.value.receipt, input, graph.id) || prior.value.receipt.operationId !== input.operationId)) throw conflict()
      if (input.action === 'prepare') {
        if (prior && prior.value.requestHash !== creativeFingerprint(input)) throw conflict()
        if (!prior) await this.prepare(input, graph)
      } else {
        if (!prior) throw conflict()
        const row: Row = { revision: prior.revision, value: prior.value }
        await this.refresh(row)
        const journal = row.value, plan = journal.receipt
        if (plan.historical || plan.selectionRevision !== input.selectionRevision) throw conflict()
        if (input.action === 'cancel') {
          await this.cancel(row)
          return this.list(input)
        }
        if (plan.workflowRevision !== graph.revision) throw conflict()
        if (input.action === 'resume') {
          if (!plan.cancelRequested && plan.canResume) {
            journal.receipt = await this.admission.wave(journal)
            await this.save(row)
          }
        } else if (!journal.approvals.some(a => a.fingerprint === input.fingerprint)) {
          if (plan.cancelRequested || plan.fingerprint !== input.fingerprint) throw conflict()
          await this.confirm(row, input.fingerprint)
        }
      }
    }
    return this.list(input)
  }
  private async cancel(row: Row) {
    const journal = row.value, host = this.d.workflows.getGenerationRuntimeHost()
    if (!journal.receipt.cancelRequested) {
      const plan = journal.receipt
      if (!hasPendingApproval(plan) && !plan.steps.some(active)) return
      journal.receipt = withdraw(plan)
      await this.save(row)
    }
    const plan = journal.receipt
    for (const step of plan.steps) {
      const claim = cancellationClaim(journal, step)
      if (!claim || !await cancellableRun(host, plan, step, claim)) continue
      // Persist before the native side effect. Crashes, competing Main instances
      // and lost replies cannot give this attempt a second cancellation right.
      claim.cancelClaimed = true
      await this.save(row)
      if ((await this.resolve(plan)).id !== plan.workflowId) throw conflict()
      const run = await cancellableRun(host, plan, step, claim)
      if (!run) continue
      try {
        await host.cancel({ type: 'cancel_generation', reason: 'user', runId: run.id, commandId: `cancel-${claim.commandId}` })
      } catch { /* Only the original command ledger proves the outcome. Continue independent branches. */ }
    }
  }
  private async prepare(input: Extract<CanvasPlanRequest, { action: 'prepare' }>, graph: WorkflowDocument) {
    if (input.expectedWorkflowRevision !== graph.revision) throw conflict()
    const steps = await planGraph(graph, input.targetNodeIds, this.queries)
    const journal: CanvasPlanJournal = { kind: 'canvas_plan', requestHash: creativeFingerprint(input), attempts: [], approvals: [],
      receipt: { ...planScope(input), operationId: input.operationId, workflowId: graph.id, workflowRevision: graph.revision,
        targetNodeIds: input.targetNodeIds, steps, state: 'rejected', budget: { maxCalls: 0, uploadNodeIds: [] }, canResume: false, diagnostics: [] } }
    journal.receipt = await this.admission.wave(journal)
    await this.save({ revision: 0, value: journal })
  }
  private async confirm(row: Row, fingerprint: string) {
    const journal = row.value
    const fresh = await this.admission.wave(journal)
    if (fresh.fingerprint !== fingerprint) {
      // An old confirmation must not silently approve a smaller, larger or changed wave.
      const { fingerprint: _discard, ...rest } = fresh
      journal.receipt = summarize({ ...rest, steps: rest.steps.map(s => s.state === 'ready' ? { ...s, state: 'rejected' } : s), diagnostics: ['预检已变化，请重新核对。 / Preflight changed; review again.'] })
      await this.save(row)
      return
    }
    const ready = fresh.steps.filter(s => s.state === 'ready')
    if (!ready.length || ready.length !== fresh.budget.maxCalls) throw conflict()
    const { fingerprint: _used, ...consumed } = fresh
    journal.approvals.push({ fingerprint, budget: fresh.budget, nodeIds: ready.map(s => s.nodeId) })
    journal.receipt = summarize(consumed)
    for (const step of ready) {
      if (this.withdrawing(journal.receipt)) break
      await this.dispatch(row, step, fingerprint)
    }
  }
  private async dispatch(row: Row, step: CanvasPlanStep, fingerprint: string) {
    const journal = row.value, plan = journal.receipt
    if (!step.inputFingerprint) throw conflict()
    const attempt = step.attempt + 1
    const claim: CanvasPlanAttempt = { nodeId: step.nodeId, attempt, fingerprint, inputFingerprint: step.inputFingerprint,
      commandId: commandFor(plan.operationId, step.nodeId, attempt) }
    journal.attempts.push(claim)
    const pending: CanvasPlanStep = { ...step, attempt, state: 'unknown' }
    update(journal, pending)
    // Commit unknown BEFORE entering native admission. Failure to persist a
    // reply can only lead to a read by this exact command, never another start.
    await this.save(row, step)
    let authorized = false, denied = false
    try {
      if (this.withdrawing(plan)) { denied = true; throw conflict() }
      const run = await this.d.canvas.application.start({ ...identity(plan, step), commandId: claim.commandId }, async transfer => {
        try {
          await this.admission.authorize(plan, step, transfer)
          // Another Main instance can revoke the wave while native preflight awaits.
          const live = await this.d.projects.get<CanvasPlanJournal>('operation', journalId(plan.operationId))
          if (this.withdrawing(plan) || live?.revision !== row.revision || live.value.receipt.cancelRequested) throw conflict()
        } catch (error) { denied = true; throw error }
        authorized = true
      })
      if (!authorized || !matchesRun(run, plan, step, claim)) return
      claim.runId = run.id
      update(journal, { ...pending, state: 'accepted', runId: run.id })
    } catch {
      if (authorized || !denied) return
      claim.refused = true
      if (this.withdrawing(plan)) {
        update(journal, { ...pending, state: 'ready' })
        journal.receipt = withdraw(journal.receipt)
        await this.save(row)
        return
      }
      update(journal, { ...pending, state: 'rejected', diagnostics: ['提交前校验失败。 / Admission denied before dispatch.'] })
    }
    await this.save(row)
  }
  private async list(scope: CanvasPlanScope): Promise<CanvasPlanResult> {
    const graph = await this.resolve(scope), plans: CanvasPlanReceipt[] = []
    const rows = await this.d.projects.list('operation', scope.projectId)
    for (const record of rows.filter(r => r.value.kind === 'canvas_plan').sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      const value = record.value as CanvasPlanJournal
      if (record.projectId !== scope.projectId || !belongs(value.receipt, scope, graph.id)) continue
      await this.refresh({ revision: record.revision, value })
      const plan = value.receipt
      const sameSelection = plan.selectionRevision === scope.selectionRevision
      const projected = plan.workflowRevision !== graph.revision || !sameSelection ? invalidate(plan) : plan
      const canCancel = sameSelection && !plan.historical && await canCancelPlan(this.d.workflows.getGenerationRuntimeHost(), value)
      plans.push(canCancel ? { ...projected, canCancel: true } : projected)
    }
    const current = await this.resolve(scope)
    if (current.id !== graph.id || current.revision !== graph.revision) throw conflict()
    return { ...planScope(scope), workflowId: graph.id, workflowRevision: graph.revision, plans }
  }
}
