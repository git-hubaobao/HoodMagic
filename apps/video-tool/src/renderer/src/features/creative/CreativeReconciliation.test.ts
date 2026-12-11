import { describe, expect, it } from 'vitest'
import type { CreativeEffectGateReleaseRead } from '../../../../shared/creative/effects'
import { creativeEffectReleaseMatches } from './CreativeReconciliation'

const input = { type: 'resolveEffectGate' as const, operationId: 'human-release-A', projectId: 'P', gateId: 'gate-A', expectedRevision: 3, reason: '' }
const applied: CreativeEffectGateReleaseRead = { state: 'applied', receipt: { gateId: 'gate-A', revision: 4, resumedByHuman: true } }

describe('human reconciliation receipt read-back', () => {
  it('accepts only an applied exact gate and CAS successor returned by Main receipt lookup', () => {
    expect(creativeEffectReleaseMatches(applied, input)).toBe(true)
    for (const changed of [undefined, { state: 'not_recorded' as const }, { ...applied, receipt: { gateId: 'gate-B', revision: 4, resumedByHuman: true as const } }, { ...applied, receipt: { gateId: 'gate-A', revision: 3, resumedByHuman: true as const } }, { ...applied, receipt: { gateId: 'gate-A', revision: 5, resumedByHuman: true as const } }]) {
      expect(creativeEffectReleaseMatches(changed, input)).toBe(false)
    }
  })
})
