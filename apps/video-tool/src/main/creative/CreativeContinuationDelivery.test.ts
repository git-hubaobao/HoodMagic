import { describe, expect, it } from 'vitest'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import { verifiedContinuationDelivery } from './CreativeContinuationDelivery'

const ref = { kind: 'chat_message', id: 'message', parentId: 'chat' } as const
const receipt: CreativeToolReceipt = { operationId: 'operation', tool: 'delivery_collect', projectId: 'project', sessionId: 'session', phase: 'completed', effect: 'none', execution: 'succeeded', delivery: 'ready', targets: [], artifacts: [ref], readVersions: [], warnings: [], nextActions: [], result: { proofs: [{ ref, state: 'completed' }] } }
describe('continuation delivery proof', () => {
  it('requires readable proofs for every claimed artifact', () => {
    expect(verifiedContinuationDelivery(receipt)).toBe(true)
    expect(verifiedContinuationDelivery({ ...receipt, artifacts: [ref, { ...ref, id: 'unverified' }] })).toBe(false)
    expect(verifiedContinuationDelivery({ ...receipt, artifacts: [] })).toBe(false)
  })
  it('does not promote known failure, partial success, unknown or mixed proofs', () => {
    expect(verifiedContinuationDelivery({ ...receipt, execution: 'failed' })).toBe(false)
    expect(verifiedContinuationDelivery({ ...receipt, delivery: 'partial' })).toBe(false)
    expect(verifiedContinuationDelivery({ ...receipt, phase: 'outcome_unknown' })).toBe(false)
    expect(verifiedContinuationDelivery({ ...receipt, result: { proofs: [{ ref, state: 'completed' }, { ref: { ...ref, id: 'pending' }, state: 'accepted' }] } })).toBe(false)
  })
})
