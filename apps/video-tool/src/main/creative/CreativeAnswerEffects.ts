import type { CreativeEffectGate, CreativeEffectGateService } from './CreativeEffectGate'
import { CreativeExternalNativeScheduler } from './CreativeExternalNativeScheduler'
import type { CreativeProjectService } from './CreativeProjectService'
import type { HarnessSchedulerSnapshot } from './runtime/HarnessScheduler'

/** Read existing original identities only. Like the generation scheduler's
 * reopen path, never start a supplier, recover a run, or release an effect. */
export async function readCreativeAnswerEffects(projects: CreativeProjectService, gates: CreativeEffectGateService, projectId: string, sessionId: string, activeGates?: readonly CreativeEffectGate[]) {
  const id = CreativeExternalNativeScheduler.storeId(projectId)
  const [scheduler, currentGates] = await Promise.all([projects.get('operation', id), activeGates ? Promise.resolve(activeGates) : gates.list(projectId)])
  const snapshot = scheduler?.value.snapshot as HarnessSchedulerSnapshot | undefined
  const ids = new Set<string>()
  if (scheduler?.projectId === projectId && snapshot?.projectId === projectId) {
    const reservations = [...new Set([...snapshot.budgets.media.reservations, ...snapshot.budgets.render.reservations])]
    for (const operationId of reservations) {
      const original = await projects.get('operation', operationId)
      if (original) {
        const scope = original.value.scope as { operationId?: unknown; projectId?: unknown; sessionId?: unknown } | undefined
        if (original.projectId === projectId && scope?.operationId === operationId && scope.projectId === projectId && scope.sessionId === sessionId) ids.add(operationId)
        continue
      }
      // Internal runtimes persist a tool→turn association before generation
      // reserves capacity. This covers the short gap ahead of journal admit.
      const turn = await projects.get('operation', 'tool-turn:' + operationId)
      if (turn?.projectId === projectId && turn.value.kind === 'tool_turn' && turn.value.operationId === operationId && turn.value.sessionId === sessionId) ids.add(operationId)
    }
  }
  for (const gate of currentGates) {
    if (gate.projectId !== projectId || !gate.value.active) continue
    const work = gate.value.level === 'work' ? await projects.get('work', gate.value.targetId) : undefined
    if (gate.value.level === 'project' || gate.value.level === 'session' && gate.value.targetId === sessionId || work?.projectId === projectId && work.value.sessionId === sessionId) {
      for (const effect of gate.value.unknownEffects) ids.add(effect.operationId)
    }
  }
  return { originalOperationIds: [...ids], schedulerCheck: { kind: 'operation' as const, id, projectId, expectedRevision: scheduler?.revision ?? 0 } }
}
