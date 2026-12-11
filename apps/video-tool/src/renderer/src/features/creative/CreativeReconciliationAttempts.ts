import type { CreativeRequest } from '../../../../shared/creative/contracts'
import type { CreativeEffectGateView } from '../../../../shared/creative/effects'

export type CreativeReleaseInput = Extract<CreativeRequest, { type: 'resolveEffectGate' }>
export type CreativeReleaseAttempt = Readonly<{ input: CreativeReleaseInput; gate: CreativeEffectGateView; state: 'unknown' | 'retryable' }>
const key = 'creative-effect-release-attempts-v1'

/** Local recovery identities only. Main's exact receipt remains the authority.
 * Re-read before each change so independent chat components retain one another. */
export class CreativeReconciliationAttempts {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'>) {}
  list(): readonly CreativeReleaseAttempt[] {
    try {
      const stored: unknown = JSON.parse(this.storage.getItem(key) ?? '[]')
      if (!Array.isArray(stored)) return []
      return stored.filter((item): item is CreativeReleaseAttempt => {
        const input = item?.input, gate = item?.gate
        return (item?.state === 'unknown' || item?.state === 'retryable') && input?.type === 'resolveEffectGate'
          && typeof input.operationId === 'string' && !!input.operationId && typeof input.projectId === 'string'
          && typeof input.gateId === 'string' && Number.isSafeInteger(input.expectedRevision) && input.expectedRevision > 0
          && typeof input.reason === 'string' && input.reason.length <= 500 && gate?.id === input.gateId
          && gate.projectId === input.projectId && gate.revision === input.expectedRevision && gate.value?.kind === 'effect_reconciliation_gate'
          && ['project', 'session', 'work'].includes(gate.value.level) && typeof gate.value.targetId === 'string' && Array.isArray(gate.value.unknownEffects)
          && gate.value.unknownEffects.every((effect: Record<string, unknown>) => effect && typeof effect.operationId === 'string' && typeof effect.tool === 'string')
      })
    } catch { return [] }
  }
  save(attempt: CreativeReleaseAttempt): void {
    const { input, gate, state } = attempt
    // Persist only the public gate fields. Runtime arguments and native payloads
    // cannot be smuggled into this recovery cache through an extended object.
    const value = gate.value
    const safe: CreativeReleaseAttempt = { input: { type: 'resolveEffectGate', operationId: input.operationId, projectId: input.projectId, gateId: input.gateId, expectedRevision: input.expectedRevision, reason: input.reason }, state,
      gate: { kind: 'operation', id: gate.id, projectId: input.projectId, revision: gate.revision, createdAt: gate.createdAt, updatedAt: gate.updatedAt, value: { kind: 'effect_reconciliation_gate', level: value.level, targetId: value.targetId, ...(value.sessionId ? { sessionId: value.sessionId } : {}), active: true, unknownEffects: value.unknownEffects.map(effect => ({ operationId: effect.operationId, tool: effect.tool, reason: effect.reason, recordedAt: effect.recordedAt })) } } }
    this.storage.setItem(key, JSON.stringify([...this.list().filter(item => item.gate.id !== gate.id), safe]))
  }
  remove(gateId: string): void { this.storage.setItem(key, JSON.stringify(this.list().filter(item => item.gate.id !== gateId))) }
}
