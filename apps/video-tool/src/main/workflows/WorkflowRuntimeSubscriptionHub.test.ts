import type { JsonObject, PersistedGenerationRunEvent } from '@hoodmagic/generation-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  WORKFLOW_RUNTIME_LIMITS,
  type WorkflowEventBatchDto,
  type WorkflowRuntimeEventEnvelope,
  type WorkflowRuntimeSnapshotDto,
} from '../../shared/ipc/workflowRuntime'
import {
  type WorkflowRuntimeDataSource,
  WorkflowRuntimeSubscriptionHub,
  WorkflowRuntimeSubscriptionOwnershipError,
} from './WorkflowRuntimeSubscriptionHub'

const timestamp = '2026-07-28T00:00:00.000Z'

const generationEvent = (
  workflowId: string,
  workflowSequence: number,
  payload: JsonObject = {},
): PersistedGenerationRunEvent => ({
  eventId: `${workflowId}-event-${workflowSequence}`,
  workflowId,
  nodeId: `${workflowId}-node`,
  runId: `${workflowId}-run`,
  type: 'run.progressed',
  revision: workflowSequence,
  occurredAt: timestamp,
  correlationId: `${workflowId}-correlation`,
  payload,
  workflowSequence,
  runSequence: workflowSequence,
  persistedAt: timestamp,
})

class MemoryRuntimeSource implements WorkflowRuntimeDataSource {
  readonly events = new Map<string, PersistedGenerationRunEvent[]>()
  readonly snapshots = new Map<string, WorkflowRuntimeSnapshotDto>()
  readonly listeners = new Set<(event: WorkflowRuntimeEventEnvelope) => void>()
  beforeReadReturn: ((workflowId: string) => void) | undefined

  async readAtomicSnapshot(workflowId: string): Promise<WorkflowRuntimeSnapshotDto> {
    const events = this.events.get(workflowId) ?? []
    return (
      this.snapshots.get(workflowId) ?? {
        workflowId,
        documentProjection: { id: workflowId },
        runs: [],
        artifacts: [],
        selections: [],
        lastSequence: events.at(-1)?.workflowSequence ?? 0,
      }
    )
  }

  async readEventSlice(
    workflowId: string,
    afterSequence: number,
    limit: number,
  ): Promise<Readonly<{ events: readonly PersistedGenerationRunEvent[]; watermark: number }>> {
    const events = this.events.get(workflowId) ?? []
    const result = {
      events: events.filter((event) => event.workflowSequence > afterSequence).slice(0, limit),
      watermark: events.at(-1)?.workflowSequence ?? 0,
    }
    this.beforeReadReturn?.(workflowId)
    this.beforeReadReturn = undefined
    return result
  }

  subscribePersistedEvents(listener: (event: WorkflowRuntimeEventEnvelope) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  append(workflowId: string, payload: JsonObject = {}): PersistedGenerationRunEvent {
    const events = this.events.get(workflowId) ?? []
    const event = generationEvent(workflowId, (events.at(-1)?.workflowSequence ?? 0) + 1, payload)
    events.push(event)
    this.events.set(workflowId, events)
    for (const listener of this.listeners) listener(event)
    return event
  }
}

const request = (
  workflowId: string,
  afterSequence: number = 0,
  batchLimit: number = WORKFLOW_RUNTIME_LIMITS.batchEvents,
  maxBatchBytes: number = WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
) => ({ workflowId, afterSequence, batchLimit, maxBatchBytes })

const flushImmediateTimers = async (turns = 5): Promise<void> => {
  for (let index = 0; index < turns; index += 1) {
    await vi.advanceTimersByTimeAsync(1)
    await Promise.resolve()
  }
}

describe('WorkflowRuntimeSubscriptionHub', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('returns validated atomic snapshots and bounded continuous event pages', async () => {
    const source = new MemoryRuntimeSource()
    for (let index = 0; index < 4; index += 1) source.append('workflow-a')
    const hub = new WorkflowRuntimeSubscriptionHub({ source })

    await expect(hub.getSnapshot({ workflowId: 'workflow-a' })).resolves.toMatchObject({
      workflowId: 'workflow-a',
      lastSequence: 4,
    })
    await expect(hub.readEvents({ workflowId: 'workflow-a', afterSequence: 1, limit: 2 })).resolves.toMatchObject({
      afterSequence: 1,
      lastSequence: 3,
      hasMore: true,
      resyncRequired: false,
      events: [{ workflowSequence: 2 }, { workflowSequence: 3 }],
    })

    hub.dispose()
  })

  it('requests resync for an unavailable or discontinuous cursor', async () => {
    const source = new MemoryRuntimeSource()
    source.events.set('workflow-gap', [generationEvent('workflow-gap', 2)])
    const hub = new WorkflowRuntimeSubscriptionHub({ source })

    await expect(hub.readEvents({ workflowId: 'workflow-gap', afterSequence: 0, limit: 10 })).resolves.toEqual({
      workflowId: 'workflow-gap',
      afterSequence: 0,
      lastSequence: 0,
      events: [],
      hasMore: false,
      resyncRequired: true,
    })
    await expect(hub.readEvents({ workflowId: 'workflow-gap', afterSequence: 3, limit: 10 })).resolves.toMatchObject({
      events: [],
      lastSequence: 3,
      resyncRequired: true,
    })

    hub.dispose()
  })

  it('replays before live delivery and closes the snapshot/replay race without duplicates', async () => {
    const source = new MemoryRuntimeSource()
    source.append('workflow-race')
    source.append('workflow-race')
    source.beforeReadReturn = (workflowId) => source.append(workflowId, { arrivedDuringRead: true })
    const batches: WorkflowEventBatchDto[] = []
    const hub = new WorkflowRuntimeSubscriptionHub({ source, pollIntervalMs: 5, createToken: () => 'race-token' })

    hub.subscribe(
      {
        id: 'sender-1',
        send: (batch) => {
          batches.push(batch)
        },
      },
      request('workflow-race', 0, 2),
    )
    await flushImmediateTimers(10)

    expect(batches.flatMap((batch) => batch.events.map((event) => event.workflowSequence))).toEqual([1, 2, 3])
    expect(batches.every((batch) => !batch.resyncRequired)).toBe(true)
    expect(batches.map((batch) => [batch.fromSequence, batch.toSequence])).toEqual([
      [0, 2],
      [2, 3],
    ])

    hub.dispose()
  })

  it('replaces a low-frequency fallback timer with an immediate drain when a durable event arrives', async () => {
    const source = new MemoryRuntimeSource()
    const batches: WorkflowEventBatchDto[] = []
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      pollIntervalMs: 5_000,
      createToken: () => 'live-wake-token',
    })
    hub.subscribe(
      {
        id: 'live-wake-sender',
        send: (batch) => {
          batches.push(batch)
        },
      },
      request('workflow-live-wake'),
    )
    await flushImmediateTimers()
    expect(batches).toEqual([])

    source.append('workflow-live-wake')
    await flushImmediateTimers()

    expect(batches).toHaveLength(1)
    expect(batches[0]).toMatchObject({ fromSequence: 0, toSequence: 1, resyncRequired: false })
    expect(vi.getTimerCount()).toBe(1)
    hub.dispose()
  })

  it('keeps 100 interleaved workflows strictly isolated', async () => {
    const source = new MemoryRuntimeSource()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      createToken: (() => {
        let value = 0
        return () => `token-${++value}`
      })(),
    })
    const deliveries = new Map<string, WorkflowEventBatchDto[]>()

    for (let index = 0; index < 100; index += 1) {
      const workflowId = `workflow-${index}`
      source.append(workflowId)
      deliveries.set(workflowId, [])
      hub.subscribe(
        {
          id: `sender-${index}`,
          send: (batch) => {
            deliveries.get(workflowId)?.push(batch)
          },
        },
        request(workflowId),
      )
    }
    await flushImmediateTimers(5)

    for (const [workflowId, batches] of deliveries) {
      expect(batches).toHaveLength(1)
      expect(batches[0]?.workflowId).toBe(workflowId)
      expect(batches[0]?.events).toHaveLength(1)
      expect(batches[0]?.events[0]?.workflowId).toBe(workflowId)
    }

    hub.dispose()
  })

  it('enforces negotiated event-count and encoded-byte batch limits', async () => {
    const source = new MemoryRuntimeSource()
    for (let index = 0; index < 9; index += 1) source.append('workflow-bounds', { text: 'x'.repeat(80) })
    const batches: WorkflowEventBatchDto[] = []
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      createToken: () => 'bounded-token',
    })

    hub.subscribe(
      {
        id: 'sender-bounds',
        send: (batch) => {
          batches.push(batch)
        },
      },
      request('workflow-bounds', 0, 3, WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum),
    )
    await flushImmediateTimers(20)

    expect(batches.flatMap((batch) => batch.events)).toHaveLength(9)
    expect(batches.every((batch) => batch.events.length <= 3)).toBe(true)
    expect(
      batches.every(
        (batch) =>
          new TextEncoder().encode(JSON.stringify(batch)).byteLength <= WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum,
      ),
    ).toBe(true)

    hub.dispose()
  })

  it('sends one empty resync batch when a slow sender falls behind the bounded backlog', async () => {
    const source = new MemoryRuntimeSource()
    source.append('workflow-slow')
    let releaseFirstSend: (() => void) | undefined
    const firstSend = new Promise<void>((resolve) => {
      releaseFirstSend = resolve
    })
    const batches: WorkflowEventBatchDto[] = []
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      maxBufferedEvents: 3,
      createToken: () => 'slow-token',
    })

    hub.subscribe(
      {
        id: 'slow-sender',
        send: (batch) => {
          batches.push(batch)
          return batches.length === 1 ? firstSend : undefined
        },
      },
      request('workflow-slow', 0, 3),
    )
    await flushImmediateTimers()
    for (let index = 0; index < 5; index += 1) source.append('workflow-slow')
    releaseFirstSend?.()
    await flushImmediateTimers(10)

    expect(batches).toHaveLength(2)
    expect(batches[0]).toMatchObject({ fromSequence: 0, toSequence: 1, resyncRequired: false })
    expect(batches[1]).toEqual({
      subscriptionToken: 'slow-token',
      workflowId: 'workflow-slow',
      fromSequence: 1,
      toSequence: 1,
      events: [],
      resyncRequired: true,
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(batches).toHaveLength(2)

    hub.dispose()
  })

  it('enforces subscription ownership and cancels queued delivery on unsubscribe', async () => {
    const source = new MemoryRuntimeSource()
    source.append('workflow-owner')
    const send = vi.fn()
    const hub = new WorkflowRuntimeSubscriptionHub({ source, createToken: () => 'owner-token' })
    const response = hub.subscribe({ id: 'owner', send }, request('workflow-owner'))

    expect(() => hub.unsubscribe('attacker', response.subscriptionToken)).toThrow(
      WorkflowRuntimeSubscriptionOwnershipError,
    )
    hub.unsubscribe('owner', response.subscriptionToken)
    await flushImmediateTimers()
    expect(send).not.toHaveBeenCalled()
    expect(hub.hasSubscriptionsForSender('owner')).toBe(false)

    hub.dispose()
  })

  it('reports sender failures and releases the failed subscription', async () => {
    const source = new MemoryRuntimeSource()
    source.append('workflow-failure')
    const sentinel = new Error('send failed')
    const onFailure = vi.fn()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source,
      onFailure,
      createToken: () => 'failure-token',
    })

    hub.subscribe(
      {
        id: 'broken-sender',
        send: () => {
          throw sentinel
        },
      },
      request('workflow-failure'),
    )
    await flushImmediateTimers()

    expect(onFailure).toHaveBeenCalledWith({
      code: 'send_failed',
      workflowId: 'workflow-failure',
      subscriptionToken: 'failure-token',
      cause: sentinel,
    })
    expect(hub.hasSubscriptionsForSender('broken-sender')).toBe(false)

    hub.dispose()
  })
})
