import { describe, expect, it } from 'vitest'

import {
  assertGenerationExecutionLease,
  decideGenerationExecutionLeaseAcquire,
  decideGenerationExecutionLeaseRelease,
  decideGenerationExecutionLeaseRenew,
  generationExecutionLeaseIsActiveAt,
} from './executionLease'

const reference = { workflowId: 'workflow-1', runId: 'run-1' } as const

describe('generation execution leases', () => {
  it('acquires one owner, rejects a competitor before expiry, and fences an expiry takeover', () => {
    const first = decideGenerationExecutionLeaseAcquire(undefined, {
      ...reference,
      ownerId: 'host-a',
      acquiredAt: '2026-07-28T00:00:00.000Z',
      expiresAt: '2026-07-28T00:00:10.000Z',
    })
    expect(first).toMatchObject({ kind: 'acquired', lease: { ownerId: 'host-a', fencingToken: 1 } })
    const held = decideGenerationExecutionLeaseAcquire(first.lease, {
      ...reference,
      ownerId: 'host-b',
      acquiredAt: '2026-07-28T00:00:09.999Z',
      expiresAt: '2026-07-28T00:00:19.999Z',
    })
    expect(held).toEqual({ kind: 'held', lease: first.lease })

    const takeover = decideGenerationExecutionLeaseAcquire(first.lease, {
      ...reference,
      ownerId: 'host-b',
      acquiredAt: '2026-07-28T00:00:10.000Z',
      expiresAt: '2026-07-28T00:00:20.000Z',
    })
    expect(takeover).toMatchObject({
      kind: 'acquired',
      lease: { ownerId: 'host-b', fencingToken: 2 },
    })
  })

  it('renews and releases only with an exact owner and fencing token CAS', () => {
    const acquired = decideGenerationExecutionLeaseAcquire(undefined, {
      ...reference,
      ownerId: 'host-a',
      acquiredAt: '2026-07-28T00:00:00.000Z',
      expiresAt: '2026-07-28T00:00:10.000Z',
    }).lease
    const renewed = decideGenerationExecutionLeaseRenew(acquired, {
      ...reference,
      ownerId: 'host-a',
      fencingToken: 1,
      renewedAt: '2026-07-28T00:00:05.000Z',
      expiresAt: '2026-07-28T00:00:15.000Z',
    })
    expect(renewed).toMatchObject({
      renewedAt: '2026-07-28T00:00:05.000Z',
      expiresAt: '2026-07-28T00:00:15.000Z',
    })
    expect(
      decideGenerationExecutionLeaseRenew(renewed, {
        ...reference,
        ownerId: 'host-b',
        fencingToken: 1,
        renewedAt: '2026-07-28T00:00:06.000Z',
        expiresAt: '2026-07-28T00:00:16.000Z',
      }),
    ).toBeUndefined()
    expect(
      decideGenerationExecutionLeaseRenew(renewed, {
        ...reference,
        ownerId: 'host-a',
        fencingToken: 1,
        renewedAt: '2026-07-28T00:00:04.000Z',
        expiresAt: '2026-07-28T00:00:14.000Z',
      }),
    ).toBeUndefined()

    const released = decideGenerationExecutionLeaseRelease(renewed, {
      ...reference,
      ownerId: 'host-a',
      fencingToken: 1,
      releasedAt: '2026-07-28T00:00:06.000Z',
    })
    expect(released).toMatchObject({ releasedAt: '2026-07-28T00:00:06.000Z' })
    if (!released) throw new Error('Expected the lease release to succeed.')
    expect(generationExecutionLeaseIsActiveAt(released, '2026-07-28T00:00:06.000Z')).toBe(false)
    expect(
      decideGenerationExecutionLeaseRenew(released, {
        ...reference,
        ownerId: 'host-a',
        fencingToken: 1,
        renewedAt: '2026-07-28T00:00:07.000Z',
        expiresAt: '2026-07-28T00:00:17.000Z',
      }),
    ).toBeUndefined()
  })

  it('prevents a stale owner from renewing or releasing a newer owner lease', () => {
    const first = decideGenerationExecutionLeaseAcquire(undefined, {
      ...reference,
      ownerId: 'host-a',
      acquiredAt: '2026-07-28T00:00:00.000Z',
      expiresAt: '2026-07-28T00:00:10.000Z',
    }).lease
    const second = decideGenerationExecutionLeaseAcquire(first, {
      ...reference,
      ownerId: 'host-b',
      acquiredAt: '2026-07-28T00:00:10.000Z',
      expiresAt: '2026-07-28T00:00:20.000Z',
    }).lease

    expect(
      decideGenerationExecutionLeaseRenew(second, {
        ...reference,
        ownerId: 'host-a',
        fencingToken: 1,
        renewedAt: '2026-07-28T00:00:11.000Z',
        expiresAt: '2026-07-28T00:00:21.000Z',
      }),
    ).toBeUndefined()
    expect(
      decideGenerationExecutionLeaseRelease(second, {
        ...reference,
        ownerId: 'host-a',
        fencingToken: 1,
        releasedAt: '2026-07-28T00:00:11.000Z',
      }),
    ).toBeUndefined()
  })

  it('strictly validates identity, timestamps, intervals, and fencing tokens', () => {
    expect(() =>
      assertGenerationExecutionLease({
        ...reference,
        ownerId: 'host-a',
        acquiredAt: 'not-a-time',
        renewedAt: '2026-07-28T00:00:00.000Z',
        expiresAt: '2026-07-28T00:00:10.000Z',
        fencingToken: 1,
      }),
    ).toThrow(/canonical ISO timestamp/u)
    expect(() =>
      decideGenerationExecutionLeaseAcquire(undefined, {
        ...reference,
        ownerId: 'host-a',
        acquiredAt: '2026-07-28T00:00:10.000Z',
        expiresAt: '2026-07-28T00:00:10.000Z',
      }),
    ).toThrow(/must follow/u)
    expect(() =>
      assertGenerationExecutionLease({
        ...reference,
        ownerId: 'host-a',
        acquiredAt: '2026-07-28T00:00:00.000Z',
        renewedAt: '2026-07-28T00:00:00.000Z',
        expiresAt: '2026-07-28T00:00:10.000Z',
        fencingToken: 0,
      }),
    ).toThrow(/positive safe integer/u)
  })
})
