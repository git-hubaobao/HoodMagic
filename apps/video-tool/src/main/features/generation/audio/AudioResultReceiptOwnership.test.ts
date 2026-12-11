import { describe, expect, it } from 'vitest'
import { audioReceiptOwner } from './AudioGenerationExecutor'

describe('audio result receipt ownership', () => {
  it('uses the accepted run identity for an initial provider call', () => {
    expect(audioReceiptOwner({ id: 'initial', submittedBy: 'user' })).toBe('initial')
  })
  it('does not read or release a source receipt when an explicit retry submits a new provider call', () => {
    expect(audioReceiptOwner({ id: 'new-provider-call', submittedBy: 'retry', retrySourceRunId: 'old-completed-call' })).toBe('new-provider-call')
  })
  it('uses the original result only for a query/materialization recovery without a new provider call', () => {
    expect(audioReceiptOwner({ id: 'offline-materialization', submittedBy: 'recovery', retrySourceRunId: 'original-provider-call' })).toBe('original-provider-call')
  })
  it('keeps an in-place startup recovery on the original run identity', () => {
    expect(audioReceiptOwner({ id: 'original-provider-call', submittedBy: 'recovery' })).toBe('original-provider-call')
  })
})
