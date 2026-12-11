import { describe, expect, it } from 'vitest'

import {
  type AssetProcessingPollingPolicy,
  createAssetProcessingPollState,
  planAssetProcessingPoll,
  recordAssetProcessingPoll,
} from './assetProcessingPolling'

const policy: AssetProcessingPollingPolicy = {
  initialDelayMs: 100,
  maxDelayMs: 250,
  multiplier: 2,
  jitterRatio: 0,
  maxElapsedMs: 1_000,
}

describe('asset processing polling policy', () => {
  it('backs off processing polls and caps their delay', () => {
    let state = createAssetProcessingPollState(0)
    expect(planAssetProcessingPoll(state, 0, { policy })).toEqual({
      kind: 'poll',
      delayMs: 0,
      manual: false,
    })

    state = recordAssetProcessingPoll(state, 'processing', 0, { policy, random: () => 0.5 })
    expect(state).toMatchObject({ attempts: 1, nextPollAt: 100 })
    expect(planAssetProcessingPoll(state, 50, { policy })).toMatchObject({
      kind: 'poll',
      delayMs: 50,
    })

    state = recordAssetProcessingPoll(state, 'processing', 100, { policy, random: () => 0.5 })
    expect(state).toMatchObject({ attempts: 2, nextPollAt: 300 })
    state = recordAssetProcessingPoll(state, 'processing', 300, { policy, random: () => 0.5 })
    expect(state).toMatchObject({ attempts: 3, nextPollAt: 550 })
    state = recordAssetProcessingPoll(state, 'processing', 550, { policy, random: () => 0.5 })
    expect(state).toMatchObject({ attempts: 4, nextPollAt: 800 })
  })

  it('allows manual refresh without resetting attempts or the maximum duration', () => {
    const state = recordAssetProcessingPoll(createAssetProcessingPollState(0), 'processing', 0, {
      policy,
      random: () => 0.5,
    })

    expect(planAssetProcessingPoll(state, 10, { policy, manualRefresh: true })).toEqual({
      kind: 'poll',
      delayMs: 0,
      manual: true,
    })
    expect(state.attempts).toBe(1)
    expect(planAssetProcessingPoll(state, 1_000, { policy, manualRefresh: true })).toEqual({
      kind: 'timed_out',
      elapsedMs: 1_000,
    })
  })

  it('never schedules a wait beyond the maximum polling duration', () => {
    const state = {
      ...createAssetProcessingPollState(0),
      attempts: 4,
      nextPollAt: 1_200,
    }

    expect(planAssetProcessingPoll(state, 900, { policy })).toEqual({
      kind: 'poll',
      delayMs: 100,
      manual: false,
    })
  })

  it.each(['active', 'failed'] as const)('stops polling on terminal %s status', (status) => {
    const terminal = recordAssetProcessingPoll(createAssetProcessingPollState(0), status, 20, {
      policy,
    })

    expect(planAssetProcessingPoll(terminal, 20, { policy })).toEqual({
      kind: 'terminal',
      status,
    })
    expect(recordAssetProcessingPoll(terminal, 'processing', 30, { policy })).toBe(terminal)
  })

  it('applies bounded jitter', () => {
    const initial = createAssetProcessingPollState(0)
    const low = recordAssetProcessingPoll(initial, 'processing', 0, {
      policy: { ...policy, jitterRatio: 0.2 },
      random: () => 0,
    })
    const high = recordAssetProcessingPoll(initial, 'processing', 0, {
      policy: { ...policy, jitterRatio: 0.2 },
      random: () => 1,
    })

    expect(low.nextPollAt).toBe(80)
    expect(high.nextPollAt).toBe(120)
  })
})
