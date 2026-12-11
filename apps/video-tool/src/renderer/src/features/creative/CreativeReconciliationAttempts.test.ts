import { expect, it } from 'vitest'
import { CreativeReconciliationAttempts, type CreativeReleaseAttempt } from './CreativeReconciliationAttempts'

const attempt = (id: string): CreativeReleaseAttempt => ({ state: 'unknown', input: { type: 'resolveEffectGate', operationId: 'human-' + id, projectId: 'P', gateId: 'gate-' + id, expectedRevision: 3, reason: '' }, gate: { kind: 'operation', id: 'gate-' + id, projectId: 'P', revision: 3, createdAt: '', updatedAt: '', value: { kind: 'effect_reconciliation_gate', level: 'session', targetId: id, sessionId: id, active: true, unknownEffects: [{ operationId: 'original-' + id, tool: 'canvas_apply', reason: 'response_lost', recordedAt: '' }] } } })
it('retains exact attempts across chat remounts and restart without stale writers erasing another chat', () => {
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
  const a = new CreativeReconciliationAttempts(storage), b = new CreativeReconciliationAttempts(storage)
  a.save(attempt('A')); b.save(attempt('B'))
  expect(new CreativeReconciliationAttempts(storage).list()).toEqual([attempt('A'), attempt('B')])
  a.save({ ...attempt('A'), state: 'retryable' }); b.remove('gate-B')
  expect(new CreativeReconciliationAttempts(storage).list()).toEqual([{ ...attempt('A'), state: 'retryable' }])
  b.remove('gate-A'); expect(a.list()).toEqual([])
})
