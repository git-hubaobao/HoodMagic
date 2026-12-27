import { createHash } from 'node:crypto'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeEffectGateView, CreativeEffectGateReleaseRead, CreativeHumanReconciliation, CreativeEffectGateLevel, CreativeUnknownEffect, CreativeUnknownEffectReason } from '../../shared/creative/effects'
import type { CreativeToolScope } from '../../shared/creative/tools'
import type { CreativeProjectService } from './CreativeProjectService'

export type { CreativeEffectGateLevel, CreativeUnknownEffect, CreativeUnknownEffectReason } from '../../shared/creative/effects'
export type CreativeEffectGate = CreativeRecord<{
  kind: 'effect_reconciliation_gate'; level: CreativeEffectGateLevel; targetId: string; active: boolean
  unknownEffects: readonly CreativeUnknownEffect[]
  lastRelease?: Readonly<{ operationId: string; releasedAt: string; reason: string; effectOperationIds: readonly string[] }>
}>
export class CreativeEffectReconciliationError extends Error {
  readonly code = 'creative_effect_reconciliation_required'
  constructor(readonly gates: readonly Pick<CreativeEffectGate, 'id' | 'revision' | 'value'>[]) {
    super('Automatic writes are blocked because an earlier effect has an unknown outcome. Read existing results and use an explicit human resume after reconciliation.')
    this.name = 'CreativeEffectReconciliationError'
  }
}
const validIdentity = (value: string) => { if (typeof value !== 'string' || !value || value.length > 500 || value.includes('\0')) throw new Error('Invalid effect gate identity.'); return value }
const gateId = (projectId: string, level: CreativeEffectGateLevel, targetId: string) => `effect-gate-${createHash('sha256').update(JSON.stringify([projectId, level, targetId])).digest('hex')}`
const validReasons: readonly CreativeUnknownEffectReason[] = ['outcome_unknown', 'response_lost', 'cancel_outcome_unknown', 'runtime_interrupted']

/** Main-only durable admission gate. Models may read while uncertain effects await human reconciliation. */
export class CreativeEffectGateService {
  constructor(private readonly projects: CreativeProjectService) {}
  async readChecks(scope: CreativeToolScope): Promise<readonly import('../../shared/creative/contracts').CreativeReadCheck[]> {
    const targets: readonly (readonly [CreativeEffectGateLevel, string])[] = [['project', scope.projectId], ['session', scope.sessionId], ...(scope.workItemId ? [['work', scope.workItemId] as const] : [])]
    return Promise.all(targets.map(async ([level, targetId]) => {
      const id = gateId(scope.projectId, level, targetId), record = await this.projects.get('operation', id)
      return {kind: 'operation' as const, id, projectId: scope.projectId, expectedRevision: record?.revision ?? 0}
    }))
  }
  private async validateScope(scope: CreativeToolScope): Promise<void> {
    validIdentity(scope.projectId); validIdentity(scope.sessionId); validIdentity(scope.operationId)
    await this.projects.requireProject(scope.projectId, false)
    const session = await this.projects.get('session', scope.sessionId)
    if (!session || session.projectId !== scope.projectId) throw new Error('Effect gate session is outside the project.')
    if (scope.workItemId) {
      const work = await this.projects.get('work', validIdentity(scope.workItemId))
      if (!work || work.projectId !== scope.projectId || work.value.sessionId !== scope.sessionId) throw new Error('Effect gate work item is outside the session.')
    }
  }
  async list(projectId: string, activeOnly = true): Promise<readonly CreativeEffectGate[]> {
    await this.projects.requireProject(projectId, false)
    return (await this.projects.list('operation', projectId)).filter(record => record.value.kind === 'effect_reconciliation_gate' && (!activeOnly || record.value.active === true)) as CreativeEffectGate[]
  }
  /** Read-only human projection. Session/work ownership is resolved by Main, never by UI selection or tool arguments. */
  async publicList(input: Readonly<{ projectId: string; sessionId?: string; includeResolved?: boolean }>): Promise<readonly CreativeEffectGateView[]> {
    if (input.includeResolved !== undefined && typeof input.includeResolved !== 'boolean') throw new Error('Invalid effect gate history scope.')
    if (input.sessionId !== undefined) {
      const session = await this.projects.get('session', validIdentity(input.sessionId))
      if (session?.projectId !== input.projectId) throw new Error('Effect gate session is outside the project.')
    }
    const work = await this.projects.list('work', input.projectId), result: CreativeEffectGateView[] = []
    for (const gate of await this.list(input.projectId, !input.includeResolved)) {
      const sessionId = gate.value.level === 'session' ? gate.value.targetId : gate.value.level === 'work' ? work.find(item => item.id === gate.value.targetId)?.value.sessionId : undefined
      if (input.sessionId && gate.value.level !== 'project' && sessionId !== input.sessionId) continue
      const lastRelease = gate.value.lastRelease
      result.push({ id: gate.id, kind: 'operation', projectId: input.projectId, revision: gate.revision, createdAt: gate.createdAt, updatedAt: gate.updatedAt, value: {
        kind: 'effect_reconciliation_gate', level: gate.value.level, targetId: gate.value.targetId, ...(typeof sessionId === 'string' ? { sessionId } : {}), active: gate.value.active === true,
        unknownEffects: gate.value.unknownEffects.map(effect => ({ operationId: effect.operationId, tool: effect.tool, reason: effect.reason, recordedAt: effect.recordedAt })),
        ...(lastRelease ? { lastRelease: { operationId: lastRelease.operationId, releasedAt: lastRelease.releasedAt, effectOperationIds: [...lastRelease.effectOperationIds] } } : {}),
      } })
    }
    return result
  }
  /** All explicit releases remain authoritative after the same gate is used again.
   * The append-only Main event ledger preserves releases predating this version;
   * reading it neither rewrites an unknown receipt nor reopens a gate. */
  private async releases(projectId: string, gates: readonly Pick<CreativeEffectGateView, 'id' | 'value'>[]): Promise<readonly (CreativeHumanReconciliation & { gateId: string })[]> {
    const ids = new Set(gates.map(gate => gate.id)), releases = new Map<string, CreativeHumanReconciliation & { gateId: string }>()
    let afterSequence = 0
    for (;;) {
      const events = await this.projects.store.workbench({ type: 'creativeEvents', input: { projectId, eventType: 'effect_reconciliation_released_by_human', afterSequence, limit: 1000 } })
      for (const event of events) {
        const data = event.data as { gateId?: unknown; effectOperationIds?: unknown } | null
        if (!event.operationId || !data || typeof data.gateId !== 'string' || !ids.has(data.gateId) || !Array.isArray(data.effectOperationIds) || data.effectOperationIds.some(id => typeof id !== 'string')) continue
        releases.set(event.operationId, { gateId: data.gateId, operationId: event.operationId, releasedAt: event.createdAt, effectOperationIds: data.effectOperationIds as string[] })
      }
      if (events.length < 1000) break
      afterSequence = events.at(-1)!.sequence
    }
    for (const gate of gates) if (gate.value.lastRelease && !releases.has(gate.value.lastRelease.operationId)) {
      const release = gate.value.lastRelease
      releases.set(release.operationId, { gateId: gate.id, operationId: release.operationId, releasedAt: release.releasedAt, effectOperationIds: [...release.effectOperationIds] })
    }
    return [...releases.values()].sort((a, b) => a.releasedAt.localeCompare(b.releasedAt) || a.operationId.localeCompare(b.operationId))
  }
  async releasedOperationIds(projectId: string): Promise<ReadonlySet<string>> {
    return new Set((await this.releases(projectId, await this.list(projectId, false))).flatMap(release => release.effectOperationIds))
  }
  /** Full safe facts for Main's persisted input envelope. Scope filtering
   * precedes ledger reconstruction; a worker cannot inherit another hold. */
  async contextFacts(scope: Pick<CreativeToolScope, 'projectId' | 'sessionId' | 'workItemId'>) {
    await this.validateScope({ ...scope, operationId: 'native-context-facts' })
    const gates = (await this.publicList({ projectId: scope.projectId, sessionId: scope.sessionId, includeResolved: true })).filter(gate => gate.value.level !== 'work' || gate.value.targetId === scope.workItemId)
    const releases = await this.releases(scope.projectId, gates)
    return { gates, humanReleasedOperationIds: [...new Set(releases.flatMap(release => release.effectOperationIds))] }
  }
  /** Fresh per input/tool read. Historical unknown results are preserved as evidence;
   * only current active gates require another human reconciliation. */
  async modelContext(scope: Pick<CreativeToolScope, 'projectId' | 'sessionId' | 'workItemId'>) {
    const gates = await this.publicList({ projectId: scope.projectId, sessionId: scope.sessionId, includeResolved: true })
    const active = gates.filter(gate => gate.value.active), applicable = active.filter(gate => gate.value.level !== 'work' || gate.value.targetId === scope.workItemId)
    const releases = await this.releases(scope.projectId, gates), releasedIds = [...new Set(releases.flatMap(release => release.effectOperationIds))]
    return { authority: 'Main' as const, projectId: scope.projectId, sessionId: scope.sessionId, automaticWritesBlocked: applicable.length > 0, activeGateCount: active.length,
      activeGates: active.slice(0, 10).map(gate => ({ gateId: gate.id, revision: gate.revision, level: gate.value.level, targetId: gate.value.targetId, effectOperationIds: gate.value.unknownEffects.slice(0, 25).map(effect => effect.operationId), effectCount: gate.value.unknownEffects.length })),
      humanReleasedOperationCount: releasedIds.length, humanReleasedOperationIds: releasedIds.slice(-25), historyAbbreviated: active.length > 10 || active.some(gate => gate.value.unknownEffects.length > 25) || releasedIds.length > 25,
      guidance: 'This current Main state supersedes historical requests to reconcile. Only active applicable gates block future permitted writes. Human release allows future work; it does not prove the original operation succeeded or failed and never authorizes replay. If automaticWritesBlocked is false, do not ask the user to release a historical gate again. Read current native objects before any new edit; a new unknown effect requires its own reconciliation.',
    }
  }
  /** Read the exact human command receipt, even after a newer unknown effect or
   * release changes the gate again. The original UI resolve request includes
   * its type in the fingerprint; reconstruct that request, not this read action. */
  async readHumanRelease(input: Readonly<{ operationId: string; projectId: string; gateId: string; expectedRevision: number; reason: string }>): Promise<CreativeEffectGateReleaseRead> {
    validIdentity(input.operationId); validIdentity(input.projectId); validIdentity(input.gateId)
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || typeof input.reason !== 'string' || input.reason.length > 500) throw new Error('Invalid human reconciliation receipt query.')
    await this.projects.requireProject(input.projectId, false)
    const gate = (await this.publicList({ projectId: input.projectId, includeResolved: true })).find(gate => gate.id === input.gateId)
    if (!gate) throw new Error('Effect gate is outside this project.')
    const request = { type: 'resolveEffectGate', operationId: input.operationId, projectId: input.projectId, gateId: input.gateId, expectedRevision: input.expectedRevision, reason: input.reason }
    const replay = await this.projects.replay(input.operationId, request)
    if (!replay) return { state: 'not_recorded', gate }
    const receipt = replay.result as { gateId?: unknown; revision?: unknown; resumedByHuman?: unknown } | null
    if (!receipt || receipt.gateId !== input.gateId || receipt.revision !== input.expectedRevision + 1 || receipt.resumedByHuman !== true) throw new Error('The recorded operation is not this human reconciliation receipt.')
    return { state: 'applied', gate, receipt: { gateId: input.gateId, revision: input.expectedRevision + 1, resumedByHuman: true } }
  }
  /** Call immediately before every automatic mutation, including MCP tools of unknown access. */
  async assertAllowed(scope: CreativeToolScope, access: 'read' | 'write'): Promise<void> {
    await this.validateScope(scope)
    if (access === 'read') return
    const applicable = (await this.list(scope.projectId)).filter(gate => gate.value.level === 'project' || gate.value.level === 'session' && gate.value.targetId === scope.sessionId || gate.value.level === 'work' && gate.value.targetId === scope.workItemId)
    if (applicable.length) throw new CreativeEffectReconciliationError(applicable)
  }
  /** Persist before returning an unknown tool result/error to the embedded agent. Default scope is the individual worker or primary session. */
  async recordUnknown(input: Readonly<{ scope: CreativeToolScope; tool: string; reason: CreativeUnknownEffectReason; level?: CreativeEffectGateLevel }>): Promise<unknown> {
    await this.validateScope(input.scope)
    if (!/^[a-z][a-z0-9_]{0,79}$/.test(input.tool) || !validReasons.includes(input.reason)) throw new Error('Invalid unknown-effect metadata.')
    const level = input.level ?? (input.scope.workItemId ? 'work' : 'session')
    const targetId = level === 'project' ? input.scope.projectId : level === 'session' ? input.scope.sessionId : input.scope.workItemId
    if (!targetId) throw new Error('A work gate needs a trusted work item.')
    const identity = gateId(input.scope.projectId, level, targetId), operationId = `effect-unknown:${input.scope.operationId}:${identity}`
    // The same admitted effect may be observed first as a lost response and
    // later as an interrupted runtime during restart. The reason is metadata;
    // neither that observation nor a delayed event creates a new effect.
    const fingerprintInput = { scope: input.scope, tool: input.tool, level, targetId }
    const replay = await this.projects.replay(operationId, fingerprintInput); if (replay) return replay.result
    for (let attempt = 0; attempt < 10; attempt++) {
      const prior = await this.projects.get<CreativeEffectGate['value']>('operation', identity)
      if (prior && prior.value.kind !== 'effect_reconciliation_gate') throw new Error('Effect gate identity collision.')
      const unknownEffects = [...(prior?.value.unknownEffects ?? [])]
      if (!unknownEffects.some(effect => effect.operationId === input.scope.operationId)) unknownEffects.push({ operationId: input.scope.operationId, tool: input.tool, reason: input.reason, recordedAt: new Date().toISOString() })
      try {
        return await this.projects.commit(operationId, fingerprintInput, [{ kind: 'operation', id: identity, projectId: input.scope.projectId, expectedRevision: prior?.revision ?? 0, value: { ...prior?.value, kind: 'effect_reconciliation_gate', level, targetId, active: true, unknownEffects } }], { gateId: identity, revision: (prior?.revision ?? 0) + 1, requiresHumanReconciliation: true }, { projectId: input.scope.projectId, sessionId: input.scope.sessionId, ...(input.scope.workItemId ? { workItemId: input.scope.workItemId } : {}), operationId: input.scope.operationId, type: 'effect_reconciliation_required', data: { gateId: identity, level, targetId, tool: input.tool, reason: input.reason } })
      } catch (error) {
        if (attempt === 9 || !(error instanceof Error) || !error.message.includes('changed')) throw error
      }
    }
    throw new Error('Effect gate persistence conflict.')
  }
  /** Only the human control path may call this. Never register it as an Agent/MCP tool. Unknown operation receipts remain immutable. */
  async releaseFromHuman(input: Readonly<{ operationId: string; projectId: string; gateId: string; expectedRevision: number; reason: string }>): Promise<unknown> {
    validIdentity(input.operationId); validIdentity(input.gateId)
    if (typeof input.reason !== 'string' || input.reason.length > 500) throw new Error('A valid human reconciliation reason is required.')
    const replay = await this.projects.replay(input.operationId, input); if (replay) return replay.result
    await this.projects.requireProject(input.projectId, false)
    const prior = await this.projects.get<CreativeEffectGate['value']>('operation', input.gateId)
    if (!prior || prior.projectId !== input.projectId || prior.value.kind !== 'effect_reconciliation_gate') throw new Error('Effect gate is outside this project.')
    const lastRelease = { operationId: input.operationId, releasedAt: new Date().toISOString(), reason: input.reason.trim() || 'The user explicitly confirmed reviewing the existing outcome and allowing future work; the original operation will not be resubmitted.', effectOperationIds: prior.value.unknownEffects.map(effect => effect.operationId) }
    return this.projects.commit(input.operationId, input, [{ kind: 'operation', id: prior.id, projectId: input.projectId, expectedRevision: input.expectedRevision, value: { ...prior.value, active: false, unknownEffects: [], lastRelease } }], { gateId: prior.id, revision: input.expectedRevision + 1, resumedByHuman: true }, { projectId: input.projectId, type: 'effect_reconciliation_released_by_human', data: { gateId: prior.id, level: prior.value.level, targetId: prior.value.targetId, effectOperationIds: lastRelease.effectOperationIds } })
  }
}
