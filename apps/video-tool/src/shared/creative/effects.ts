import type { CreativeRecord } from './contracts'

export type CreativeEffectGateLevel = 'project' | 'session' | 'work'
export type CreativeUnknownEffectReason = 'outcome_unknown' | 'response_lost' | 'cancel_outcome_unknown' | 'runtime_interrupted'
export type CreativeUnknownEffect = Readonly<{ operationId: string; tool: string; reason: CreativeUnknownEffectReason; recordedAt: string }>
export type CreativeHumanReconciliation = Readonly<{ operationId: string; releasedAt: string; effectOperationIds: readonly string[] }>
/** Public identities only. Main never exposes native arguments or runtime payloads through this view. */
export type CreativeEffectGateView = CreativeRecord<{
  kind: 'effect_reconciliation_gate'; level: CreativeEffectGateLevel; targetId: string; sessionId?: string; active: boolean
  unknownEffects: readonly CreativeUnknownEffect[]
  lastRelease?: CreativeHumanReconciliation
}>
export type CreativeEffectGateReleaseRead = Readonly<{
  state: 'applied' | 'not_recorded'
  gate?: CreativeEffectGateView
  receipt?: Readonly<{ gateId: string; revision: number; resumedByHuman: true }>
}>
