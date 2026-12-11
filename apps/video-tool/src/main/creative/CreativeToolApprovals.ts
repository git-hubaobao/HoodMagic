import { createHash } from 'node:crypto'
import type { CreativeRecord, CreativeToolApproval, CreativeToolApprovalResolution } from '../../shared/creative/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'

type ApprovalValue = {
  kind: 'tool_approval'
  scope: CreativeToolScope
  fingerprint: string
  actionFingerprint?: string
  toolName: string
  turnId?: string
  summary: { zh: string; en: string }
  status: CreativeToolApproval['status']
  resolvedAt?: string
}
type ApprovalRecord = CreativeRecord<ApprovalValue>
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 500 && !value.includes('\0')
const approvalId = (scope: CreativeToolScope) => `tool-approval-${createHash('sha256').update(JSON.stringify([scope.projectId, scope.sessionId, scope.operationId])).digest('hex')}`
const refusal = (code: string, message: string) => new KnownToolRejectionError(code, message)

/** A durable, one-invocation human review. Approval is never a permission grant
 * or an operation receipt. Only a live, unsubmitted invocation can consume it.
 * No project deletion/admission lease may be held while awaiting this service. */
export class CreativeToolApprovals {
  private readonly waiting = new Map<string, { fingerprint: string; promise: Promise<void> }>()
  private readonly wakes = new Map<string, (record: ApprovalRecord) => void>()
  private readonly approvedHere = new Set<string>()
  private readonly retired = new Set<string>()
  private readonly epochs = new Map<string, number>()
  private closed = false
  constructor(private readonly projects: CreativeProjectService, private readonly changed?: (sessionId: string) => void) {}

  async has(scope: CreativeToolScope): Promise<boolean> { return !!await this.projects.get('operation', approvalId(scope)) }
  /** A model may choose a different action after refusal, but a new call ID
   * cannot turn the same rejected action in the same root input into authority.
   * Only Main supplies turnId; no raw arguments are retained in this index. */
  private async actionFingerprint(input: Readonly<{ scope: CreativeToolScope; toolName: string; args: unknown; turnId?: string }>): Promise<string | undefined> {
    if (!input.turnId) return undefined
    const turn = await this.projects.get('operation', input.turnId)
    const frozen = turn?.value.frozenInput as { nativeGoalTurnId?: unknown } | undefined
    const rootTurnId = turn?.projectId === input.scope.projectId && turn.value.sessionId === input.scope.sessionId && typeof frozen?.nativeGoalTurnId === 'string'
      ? frozen.nativeGoalTurnId : input.turnId
    return creativeFingerprint({ projectId: input.scope.projectId, sessionId: input.scope.sessionId, rootTurnId, toolName: input.toolName, args: input.args })
  }
  async assertNotRejected(input: Readonly<{ scope: CreativeToolScope; toolName: string; args: unknown; turnId?: string }>): Promise<void> {
    const fingerprint = await this.actionFingerprint(input)
    if (!fingerprint) return
    const rejected = (await this.projects.list('operation', input.scope.projectId)).some(record => record.value.kind === 'tool_approval' && record.value.status === 'rejected' && record.value.actionFingerprint === fingerprint)
    if (rejected) throw refusal('tool_approval_rejected', 'The user rejected this exact action in the original input. Choose a different authorized action or explain the unfinished result; a new call ID cannot resubmit it.')
  }
  /** Main-only, live one-invocation proof. A saved approval alone never grants
   * a restarted, changed, stopped or retired destructive invocation authority. */
  async assertApproved(scope: CreativeToolScope, toolName: string, args: unknown): Promise<void> {
    const id = approvalId(scope), current = await this.projects.get<ApprovalValue>('operation', id)
    if (this.closed || this.retired.has(id) || !this.approvedHere.has(id) || !current || current.projectId !== scope.projectId || current.value.kind !== 'tool_approval' || current.value.status !== 'approved' || current.value.toolName !== toolName || current.value.fingerprint !== creativeFingerprint({ scope, toolName, args })) throw refusal('tool_approval_required', 'This exact live action requires its owning human approval. A saved or changed approval cannot be reused.')
    await this.validate(scope.projectId, scope.sessionId, true)
  }
  private stamp(scope: CreativeToolScope): string { return ['*', `p:${scope.projectId}`, `s:${scope.sessionId}`, `w:${scope.workItemId ?? ''}`, `o:${scope.operationId}`].map(key => this.epochs.get(key) ?? 0).join(':') }

  private project(record: ApprovalRecord): CreativeToolApproval {
    const value = record.value
    return { id: record.id, revision: record.revision, projectId: record.projectId!, sessionId: value.scope.sessionId,
      ...(value.scope.workItemId ? { workItemId: value.scope.workItemId } : {}), ...(value.turnId ? { turnId: value.turnId } : {}),
      toolName: value.toolName, summary: value.summary, status: value.status, createdAt: record.createdAt, updatedAt: record.updatedAt,
      ...(value.resolvedAt ? { resolvedAt: value.resolvedAt } : {}) }
  }
  private async validate(projectId: string, sessionId: string, active = false): Promise<void> {
    if (!identity(projectId) || !identity(sessionId)) throw refusal('tool_approval_scope_invalid', 'A valid owning conversation is required for tool review.')
    await this.projects.requireProject(projectId, active)
    if ((await this.projects.get('session', sessionId))?.projectId !== projectId) throw refusal('tool_approval_scope_invalid', 'The tool review belongs to another project or conversation.')
  }
  private async wakeCurrent(id: string): Promise<void> {
    const current = await this.projects.get<ApprovalValue>('operation', id)
    if (current && current.value.status !== 'pending') this.wakes.get(id)?.(current)
  }
  async list(projectId: string, sessionId: string, includeResolved = false): Promise<readonly CreativeToolApproval[]> {
    await this.validate(projectId, sessionId)
    if (typeof includeResolved !== 'boolean') throw refusal('tool_approval_invalid', 'Invalid review history selection.')
    return (await this.projects.list('operation', projectId)).filter(record => record.value.kind === 'tool_approval' &&
      (record.value.scope as CreativeToolScope | undefined)?.sessionId === sessionId && (includeResolved || record.value.status === 'pending'))
      .map(record => this.project(record as ApprovalRecord)).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }
  wait(input: Readonly<{ scope: CreativeToolScope; toolName: string; args: unknown; turnId?: string; summary: { zh: string; en: string } }>, signal: AbortSignal): Promise<void> {
    const id = approvalId(input.scope), fingerprint = creativeFingerprint({ scope: input.scope, toolName: input.toolName, args: input.args }), existing = this.waiting.get(id)
    if (this.retired.has(id)) return this.projects.get<ApprovalValue>('operation', id).then(current => {
      // A duplicate may arrive while its first caller is saving the refusal.
      // Preserve the human's exact known verdict without reviving approval.
      if (current?.value.fingerprint === fingerprint && current.value.status === 'rejected') throw refusal('tool_approval_rejected', 'The user rejected this tool action. It was not executed.')
      throw refusal('tool_approval_interrupted', 'This invocation has already left review. Submit a new explicit instruction.')
    })
    if (existing) return existing.fingerprint === fingerprint ? existing.promise : Promise.reject(refusal('tool_approval_identity_changed', 'This invocation identity has different arguments. No work was executed.'))
    const promise = this.waitOnce(id, input, signal)
    this.waiting.set(id, { fingerprint, promise })
    return promise
  }
  private async waitOnce(id: string, input: Readonly<{ scope: CreativeToolScope; toolName: string; args: unknown; turnId?: string; summary: { zh: string; en: string } }>, signal: AbortSignal): Promise<void> {
    const { scope } = input
    await this.assertNotRejected(input)
    const actionFingerprint = await this.actionFingerprint(input)
    const admittedStamp = this.stamp(scope)
    await this.validate(scope.projectId, scope.sessionId, true)
    if (!identity(scope.operationId) || !/^[a-z][a-z0-9_]{0,79}$/.test(input.toolName)) throw refusal('tool_approval_invalid', 'Invalid fixed tool invocation for review.')
    if (scope.workItemId) { const work = await this.projects.get('work', scope.workItemId); if (work?.projectId !== scope.projectId || work.value.sessionId !== scope.sessionId) throw refusal('tool_approval_scope_invalid', 'The work item is outside this conversation.') }
    if (signal.aborted || this.closed) throw refusal('tool_approval_interrupted', 'Tool review was interrupted before execution. Submit a new explicit instruction to continue.')
    const fingerprint = creativeFingerprint({ scope, toolName: input.toolName, args: input.args })
    let current = await this.projects.get<ApprovalValue>('operation', id)
    if (current) {
      if (current.projectId !== scope.projectId || current.value.kind !== 'tool_approval' || current.value.fingerprint !== fingerprint) throw refusal('tool_approval_identity_changed', 'This invocation identity has different arguments. No work was executed.')
      if (current.value.status === 'approved' && this.approvedHere.has(id)) return
      throw refusal(current.value.status === 'rejected' ? 'tool_approval_rejected' : 'tool_approval_interrupted', 'This review is no longer a live pending invocation. It will not be replayed automatically.')
    }
    let wake!: (record: ApprovalRecord) => void
    const resolved = new Promise<ApprovalRecord>(resolve => { wake = resolve })
    this.wakes.set(id, wake)
    const abort = () => { void this.interrupt({ projectId: scope.projectId, sessionId: scope.sessionId, operationId: scope.operationId }).catch(() => undefined) }
    try {
      const value: ApprovalValue = { kind: 'tool_approval', scope, fingerprint, ...(actionFingerprint ? { actionFingerprint } : {}), toolName: input.toolName, summary: input.summary, status: 'pending', ...(input.turnId ? { turnId: input.turnId } : {}) }
      await this.projects.commit(`${id}:request`, { scope, fingerprint }, [{ kind: 'operation', id, projectId: scope.projectId, expectedRevision: 0, value }], null,
        { projectId: scope.projectId, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), operationId: scope.operationId, type: 'tool_approval_requested', data: { approvalId: id, toolName: input.toolName, ...(input.turnId ? { turnId: input.turnId } : {}) } })
      signal.addEventListener('abort', abort, { once: true })
      this.changed?.(scope.sessionId)
      if (signal.aborted || this.closed || this.stamp(scope) !== admittedStamp || (await this.projects.get('session', scope.sessionId))?.value.paused) await this.interrupt({ projectId: scope.projectId, sessionId: scope.sessionId, operationId: scope.operationId })
      current = await resolved
      if (current.value.status !== 'approved' || signal.aborted || this.closed || this.retired.has(id) || this.stamp(scope) !== admittedStamp) throw refusal(current.value.status === 'rejected' ? 'tool_approval_rejected' : 'tool_approval_interrupted', current.value.status === 'rejected' ? 'The user rejected this tool action. It was not executed.' : 'Tool review was interrupted before execution. It will not be resent automatically.')
      this.approvedHere.add(id)
    } finally { signal.removeEventListener('abort', abort); this.wakes.delete(id) }
  }
  /** Retires the live capability after its single dispatch attempt, without changing review history. */
  retire(scope: CreativeToolScope): void { const id = approvalId(scope); this.retired.add(id); this.approvedHere.delete(id) }

  async resolve(input: CreativeToolApprovalResolution): Promise<CreativeToolApproval> {
    const allowed = new Set(['operationId', 'projectId', 'sessionId', 'approvalId', 'expectedRevision', 'decision'])
    if (Object.keys(input).some(key => !allowed.has(key)) || !identity(input.operationId) || !identity(input.approvalId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || !['approve', 'reject'].includes(input.decision)) throw refusal('tool_approval_invalid', 'Invalid structured review response.')
    await this.validate(input.projectId, input.sessionId, true)
    const replay = await this.projects.replay(input.operationId, input)
    if (replay) { await this.wakeCurrent(input.approvalId); return replay.result as CreativeToolApproval }
    const current = await this.projects.get<ApprovalValue>('operation', input.approvalId)
    if (!current || current.projectId !== input.projectId || current.value.kind !== 'tool_approval' || current.value.scope.sessionId !== input.sessionId) throw refusal('tool_approval_scope_invalid', 'The tool review belongs to another project or conversation.')
    if (current.value.status !== 'pending' || !this.wakes.has(current.id)) {
      const committed = await this.projects.replay(input.operationId, input)
      if (committed) { await this.wakeCurrent(input.approvalId); return committed.result as CreativeToolApproval }
      throw refusal('tool_approval_interrupted', 'This tool invocation is no longer waiting. A stopped or restarted action cannot be approved for automatic execution.')
    }
    const resolvedAt = new Date().toISOString(), value: ApprovalValue = { ...current.value, status: input.decision === 'approve' ? 'approved' : 'rejected', resolvedAt }
    const result = this.project({ ...current, revision: current.revision + 1, updatedAt: resolvedAt, value })
    let committed: unknown
    try {
      committed = await this.projects.commit(input.operationId, input, [{ kind: 'operation', id: current.id, projectId: input.projectId, expectedRevision: input.expectedRevision, value }], result,
        { projectId: input.projectId, sessionId: input.sessionId, ...(value.scope.workItemId ? { workItemId: value.scope.workItemId } : {}), operationId: input.operationId, type: 'tool_approval_resolved', data: { approvalId: current.id, status: value.status, toolName: value.toolName } })
    } catch (error) {
      // A lost local acknowledgement is reconciled from this exact immutable
      // receipt, never by repeating the action or inventing another operation.
      const receipt = await this.projects.replay(input.operationId, input)
      if (!receipt) throw error
      committed = receipt.result
    }
    await this.wakeCurrent(current.id)
    this.changed?.(input.sessionId)
    return committed as CreativeToolApproval
  }
  /** Read the immutable verdict receipt; this neither approves nor dispatches. */
  async readResolution(input: CreativeToolApprovalResolution): Promise<{ state: 'applied'; receipt: CreativeToolApproval } | { state: 'not_recorded' }> {
    if (!input || Object.keys(input).some(key => !['operationId','projectId','sessionId','approvalId','expectedRevision','decision'].includes(key)) || !identity(input.operationId) || !identity(input.approvalId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || !['approve','reject'].includes(input.decision)) throw refusal('tool_approval_invalid', 'Read the exact original structured review request.')
    await this.validate(input.projectId, input.sessionId)
    const replay = await this.projects.replay(input.operationId, input)
    if (!replay) return { state: 'not_recorded' }
    const receipt = replay.result as CreativeToolApproval
    if (receipt?.id !== input.approvalId || receipt.projectId !== input.projectId || receipt.sessionId !== input.sessionId || receipt.revision !== input.expectedRevision + 1 || receipt.status !== (input.decision === 'approve' ? 'approved' : 'rejected')) throw refusal('tool_approval_receipt_invalid', 'The original review receipt did not match this exact request.')
    return { state: 'applied', receipt }
  }
  /** Stop/close/startup invalidate unsubmitted requests. No unknown gate or
   * original operation receipt is altered by this transition. */
  async interrupt(filter: Readonly<{ projectId?: string; sessionId?: string; workItemId?: string; operationId?: string }> = {}): Promise<void> {
    const key = filter.operationId ? `o:${filter.operationId}` : filter.workItemId ? `w:${filter.workItemId}` : filter.sessionId ? `s:${filter.sessionId}` : filter.projectId ? `p:${filter.projectId}` : '*'
    this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1)
    for (const record of await this.projects.list('operation', filter.projectId)) {
      if (record.value.kind !== 'tool_approval') continue
      const current = record as ApprovalRecord, scope = current.value.scope
      if (filter.sessionId && scope.sessionId !== filter.sessionId || filter.workItemId && scope.workItemId !== filter.workItemId || filter.operationId && scope.operationId !== filter.operationId) continue
      this.retire(scope)
      if (current.value.status !== 'pending') { this.wakes.get(current.id)?.(current); continue }
      const resolvedAt = new Date().toISOString(), value: ApprovalValue = { ...current.value, status: 'interrupted', resolvedAt }
      try {
        await this.projects.commit(`${current.id}:interrupt:${current.revision}`, { id: current.id, revision: current.revision }, [{ kind: 'operation', id: current.id, projectId: current.projectId, expectedRevision: current.revision, value }], null,
          { projectId: current.projectId!, sessionId: scope.sessionId, ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), operationId: scope.operationId, type: 'tool_approval_interrupted', data: { approvalId: current.id, toolName: value.toolName } })
        this.wakes.get(current.id)?.({ ...current, revision: current.revision + 1, updatedAt: resolvedAt, value })
        this.changed?.(scope.sessionId)
      } catch (error) {
        const latest = await this.projects.get<ApprovalValue>('operation', current.id)
        if (!latest || latest.value.status === 'pending') throw error
        this.wakes.get(current.id)?.(latest)
      }
    }
  }
  async close(): Promise<void> { this.closed = true; await this.interrupt() }
}
