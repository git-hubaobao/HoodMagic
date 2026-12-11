import { describe, expect, it } from 'vitest'

import {
  parseGetWorkflowRuntimeSnapshotRequest,
  parseReadWorkflowEventsRequest,
  parseSubscribeWorkflowEventsRequest,
  parseSubscribeWorkflowEventsResponse,
  parseUnsubscribeWorkflowEventsRequest,
  parseUnsubscribeWorkflowEventsResponse,
  parseWorkflowEventBatch,
  parseWorkflowEventPage,
  parseWorkflowRuntimeEventEnvelope,
  parseWorkflowRuntimeSnapshot,
  WORKFLOW_RUNTIME_IPC_CHANNELS,
  WORKFLOW_RUNTIME_LIMITS,
  WorkflowRuntimeIpcValidationError,
} from '../shared/ipc/workflowRuntime'

const event = (workflowSequence: number, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  eventId: `event-${workflowSequence}`,
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  runId: 'run-1',
  type: 'run.status_changed',
  revision: workflowSequence,
  occurredAt: '2026-07-28T00:00:00.000Z',
  correlationId: 'correlation-1',
  payload: { status: 'running' },
  workflowSequence,
  runSequence: workflowSequence,
  persistedAt: '2026-07-28T00:00:00.001Z',
  ...overrides,
})

describe('workflow runtime IPC contract', () => {
  it('uses fixed non-dynamic channels for snapshot, replay and subscription delivery', () => {
    expect(WORKFLOW_RUNTIME_IPC_CHANNELS).toEqual({
      getSnapshot: 'video-tool:workflow-runtime:get-snapshot',
      readEvents: 'video-tool:workflow-runtime:read-events',
      subscribeEvents: 'video-tool:workflow-runtime:subscribe-events',
      unsubscribeEvents: 'video-tool:workflow-runtime:unsubscribe-events',
      eventBatch: 'video-tool:workflow-runtime:event-batch',
    })
    expect(new Set(Object.values(WORKFLOW_RUNTIME_IPC_CHANNELS)).size).toBe(5)
  })

  it('strictly validates snapshot, replay, subscribe and unsubscribe requests', () => {
    expect(parseGetWorkflowRuntimeSnapshotRequest({ workflowId: 'workflow-1' })).toEqual({
      workflowId: 'workflow-1',
    })
    expect(parseReadWorkflowEventsRequest({ workflowId: 'workflow-1', afterSequence: 7, limit: 25 })).toEqual({
      workflowId: 'workflow-1',
      afterSequence: 7,
      limit: 25,
    })
    expect(
      parseSubscribeWorkflowEventsRequest({
        workflowId: 'workflow-1',
        afterSequence: 7,
        batchLimit: 50,
        maxBatchBytes: 32 * 1024,
      }),
    ).toEqual({
      workflowId: 'workflow-1',
      afterSequence: 7,
      batchLimit: 50,
      maxBatchBytes: 32 * 1024,
    })
    expect(parseUnsubscribeWorkflowEventsRequest({ subscriptionToken: 'subscription-1' })).toEqual({
      subscriptionToken: 'subscription-1',
    })
  })

  it.each([
    [{ workflowId: '', afterSequence: 0, limit: 1 }, 'workflowId'],
    [{ workflowId: ' workflow-1', afterSequence: 0, limit: 1 }, 'workflowId'],
    [{ workflowId: 'workflow-1', afterSequence: -1, limit: 1 }, 'afterSequence'],
    [{ workflowId: 'workflow-1', afterSequence: 0, limit: 0 }, 'limit'],
    [{ workflowId: 'workflow-1', afterSequence: 0, limit: WORKFLOW_RUNTIME_LIMITS.pageEvents + 1 }, 'limit'],
    [{ workflowId: 'workflow-1', afterSequence: 0, limit: 1, extra: true }, 'unknown field'],
  ])('rejects an invalid replay request %#', (value, message) => {
    expect(() => parseReadWorkflowEventsRequest(value)).toThrow(message)
  })

  it.each([
    [
      {
        workflowId: 'workflow-1',
        afterSequence: 0,
        batchLimit: 0,
        maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum,
      },
      'batchLimit',
    ],
    [
      {
        workflowId: 'workflow-1',
        afterSequence: 0,
        batchLimit: 1,
        maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum - 1,
      },
      'maxBatchBytes',
    ],
    [
      {
        workflowId: 'workflow-1',
        afterSequence: 0,
        batchLimit: WORKFLOW_RUNTIME_LIMITS.batchEvents + 1,
        maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
      },
      'batchLimit',
    ],
    [
      {
        workflowId: 'workflow-1',
        afterSequence: 0,
        batchLimit: 1,
        maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum + 1,
      },
      'maxBatchBytes',
    ],
  ])('rejects an invalid subscription request %#', (value, message) => {
    expect(() => parseSubscribeWorkflowEventsRequest(value)).toThrow(message)
  })

  it('validates subscription acknowledgements and exact unsubscribe responses', () => {
    expect(
      parseSubscribeWorkflowEventsResponse({
        workflowId: 'workflow-1',
        subscriptionToken: 'subscription-1',
        afterSequence: 4,
        batchLimit: 25,
        maxBatchBytes: 16 * 1024,
      }),
    ).toEqual({
      workflowId: 'workflow-1',
      subscriptionToken: 'subscription-1',
      afterSequence: 4,
      batchLimit: 25,
      maxBatchBytes: 16 * 1024,
    })
    expect(parseUnsubscribeWorkflowEventsResponse({ subscriptionToken: 'subscription-1', unsubscribed: true })).toEqual(
      { subscriptionToken: 'subscription-1', unsubscribed: true },
    )
    expect(() =>
      parseUnsubscribeWorkflowEventsResponse({ subscriptionToken: 'subscription-1', unsubscribed: false }),
    ).toThrow('unsubscribed must be true')
  })
})

describe('workflow runtime event envelope validation', () => {
  it('accepts and freezes a safe persisted generation event', () => {
    const parsed = parseWorkflowRuntimeEventEnvelope(event(1), { workflowId: 'workflow-1' })

    expect(parsed).toMatchObject({
      workflowId: 'workflow-1',
      workflowSequence: 1,
      runSequence: 1,
      correlationId: 'correlation-1',
    })
    expect(Object.isFrozen(parsed)).toBe(true)
    expect(Object.isFrozen(parsed.payload)).toBe(true)
  })

  it.each([
    [event(1, { workflowId: 'workflow-2' }), 'another workflow'],
    [event(1, { type: 'provider.raw_dump' }), 'event.type'],
    [event(1, { workflowSequence: 0 }), 'workflowSequence'],
    [event(1, { runSequence: 0 }), 'runSequence'],
    [event(1, { occurredAt: 'tomorrow' }), 'occurredAt'],
    [event(1, { secret: 'not allowed' }), 'unknown field'],
    [event(1, { payload: { authorization: 'Bearer secret' } }), 'safe JSON'],
  ])('rejects an invalid event envelope %#', (value, message) => {
    expect(() => parseWorkflowRuntimeEventEnvelope(value, { workflowId: 'workflow-1' })).toThrow(message)
  })

  it('rejects an event that exceeds its byte budget', () => {
    expect(() =>
      parseWorkflowRuntimeEventEnvelope(
        event(1, { payload: { text: 'x'.repeat(WORKFLOW_RUNTIME_LIMITS.eventBytes) } }),
      ),
    ).toThrow('exceeds')
  })
})

describe('workflow event page validation', () => {
  it('accepts only a contiguous page and advances the cursor to its final event', () => {
    const parsed = parseWorkflowEventPage(
      {
        workflowId: 'workflow-1',
        afterSequence: 3,
        lastSequence: 5,
        events: [event(4, { runSequence: 1 }), event(5, { runSequence: 2 })],
        hasMore: true,
        resyncRequired: false,
      },
      { workflowId: 'workflow-1', afterSequence: 3 },
    )

    expect(parsed.events.map((item) => item.workflowSequence)).toEqual([4, 5])
    expect(parsed.lastSequence).toBe(5)
  })

  it.each([
    [[event(5, { runSequence: 1 })], 3, 5, 'gap or out-of-order'],
    [[event(4, { runSequence: 2 }), event(5, { runSequence: 4 })], 3, 5, 'run sequence gap'],
    [[event(4, { runSequence: 1 }), event(4, { eventId: 'duplicate-sequence', runSequence: 2 })], 3, 4, 'gap'],
    [[event(4, { workflowId: 'workflow-2', runSequence: 1 })], 3, 4, 'another workflow'],
  ])('rejects non-contiguous or cross-workflow page events %#', (events, afterSequence, lastSequence, message) => {
    expect(() =>
      parseWorkflowEventPage({
        workflowId: 'workflow-1',
        afterSequence,
        lastSequence,
        events,
        hasMore: false,
        resyncRequired: false,
      }),
    ).toThrow(message)
  })

  it('accepts an empty resync page without cursor advancement and rejects mixed resync data', () => {
    expect(
      parseWorkflowEventPage({
        workflowId: 'workflow-1',
        afterSequence: 9,
        lastSequence: 9,
        events: [],
        hasMore: false,
        resyncRequired: true,
      }),
    ).toMatchObject({ afterSequence: 9, lastSequence: 9, resyncRequired: true })

    expect(() =>
      parseWorkflowEventPage({
        workflowId: 'workflow-1',
        afterSequence: 9,
        lastSequence: 10,
        events: [event(10, { runSequence: 1 })],
        hasMore: false,
        resyncRequired: true,
      }),
    ).toThrow('must be empty')
  })

  it('rejects unknown page fields and an oversized page', () => {
    expect(() =>
      parseWorkflowEventPage({
        workflowId: 'workflow-1',
        afterSequence: 0,
        lastSequence: 0,
        events: [],
        hasMore: false,
        resyncRequired: false,
        raw: {},
      }),
    ).toThrow('unknown field')

    const events = Array.from({ length: 30 }, (_, index) =>
      event(index + 1, {
        runId: `run-${index}`,
        runSequence: 1,
        payload: { text: 'x'.repeat(20_000) },
      }),
    )
    expect(() =>
      parseWorkflowEventPage({
        workflowId: 'workflow-1',
        afterSequence: 0,
        lastSequence: events.length,
        events,
        hasMore: false,
        resyncRequired: false,
      }),
    ).toThrow('exceeds')
  })
})

describe('workflow event batch validation', () => {
  const batch = {
    subscriptionToken: 'subscription-1',
    workflowId: 'workflow-1',
    fromSequence: 5,
    toSequence: 7,
    events: [event(6, { runSequence: 1 }), event(7, { runSequence: 2 })],
    resyncRequired: false,
  }

  it('validates token, workflow, cursor, batch count and byte budget', () => {
    const parsed = parseWorkflowEventBatch(batch, {
      subscriptionToken: 'subscription-1',
      workflowId: 'workflow-1',
      afterSequence: 5,
      maximumEvents: 2,
      maximumBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
    })

    expect(parsed).toMatchObject({ fromSequence: 5, toSequence: 7 })
    expect(parsed.events).toHaveLength(2)
  })

  it.each([
    [{ ...batch, subscriptionToken: 'subscription-other' }, 'unknown subscription token'],
    [{ ...batch, workflowId: 'workflow-2' }, 'another workflow'],
    [{ ...batch, fromSequence: 4 }, 'subscription cursor'],
    [{ ...batch, toSequence: 8 }, 'toSequence'],
    [{ ...batch, events: [event(7, { runSequence: 1 })] }, 'gap or out-of-order'],
    [{ ...batch, extra: true }, 'unknown field'],
  ])('rejects an invalid subscription batch %#', (value, message) => {
    expect(() =>
      parseWorkflowEventBatch(value, {
        subscriptionToken: 'subscription-1',
        workflowId: 'workflow-1',
        afterSequence: 5,
      }),
    ).toThrow(message)
  })

  it('rejects a batch that exceeds the negotiated count or byte limits', () => {
    expect(() =>
      parseWorkflowEventBatch(batch, {
        maximumEvents: 1,
        maximumBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
      }),
    ).toThrow('more than 1')

    expect(() =>
      parseWorkflowEventBatch(
        {
          ...batch,
          toSequence: 6,
          events: [event(6, { runSequence: 1, payload: { text: 'x'.repeat(2_000) } })],
        },
        { maximumBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum },
      ),
    ).toThrow('exceeds')
  })

  it('uses an empty non-advancing batch only to require snapshot resync', () => {
    expect(
      parseWorkflowEventBatch({
        subscriptionToken: 'subscription-1',
        workflowId: 'workflow-1',
        fromSequence: 12,
        toSequence: 12,
        events: [],
        resyncRequired: true,
      }),
    ).toMatchObject({ fromSequence: 12, toSequence: 12, resyncRequired: true })

    expect(() =>
      parseWorkflowEventBatch({
        subscriptionToken: 'subscription-1',
        workflowId: 'workflow-1',
        fromSequence: 12,
        toSequence: 12,
        events: [],
        resyncRequired: false,
      }),
    ).toThrow('must contain at least one event')
  })
})

describe('workflow runtime snapshot validation', () => {
  it('accepts a bounded safe projection and rejects cross-workflow or secret-bearing snapshots', () => {
    const parsed = parseWorkflowRuntimeSnapshot(
      {
        workflowId: 'workflow-1',
        documentProjection: { id: 'workflow-1', revision: 4, nodes: [] },
        runs: [],
        artifacts: [],
        selections: [],
        lastSequence: 12,
      },
      { workflowId: 'workflow-1' },
    )
    expect(parsed).toMatchObject({ workflowId: 'workflow-1', lastSequence: 12 })
    expect(Object.isFrozen(parsed.documentProjection)).toBe(true)

    expect(() =>
      parseWorkflowRuntimeSnapshot(
        {
          workflowId: 'workflow-2',
          documentProjection: { id: 'workflow-2' },
          runs: [],
          artifacts: [],
          selections: [],
          lastSequence: 0,
        },
        { workflowId: 'workflow-1' },
      ),
    ).toThrow('another workflow')

    expect(() =>
      parseWorkflowRuntimeSnapshot({
        workflowId: 'workflow-1',
        documentProjection: { id: 'workflow-1', authorization: 'Bearer secret' },
        runs: [],
        artifacts: [],
        selections: [],
        lastSequence: 0,
      }),
    ).toThrow('safe JSON')
  })

  it('rejects unknown snapshot fields and oversized projections', () => {
    expect(() =>
      parseWorkflowRuntimeSnapshot({
        workflowId: 'workflow-1',
        documentProjection: { id: 'workflow-1' },
        runs: [],
        artifacts: [],
        selections: [],
        lastSequence: 0,
        extra: true,
      }),
    ).toThrow(WorkflowRuntimeIpcValidationError)

    expect(() =>
      parseWorkflowRuntimeSnapshot({
        workflowId: 'workflow-1',
        documentProjection: { id: 'workflow-1', text: 'x'.repeat(WORKFLOW_RUNTIME_LIMITS.snapshotBytes) },
        runs: [],
        artifacts: [],
        selections: [],
        lastSequence: 0,
      }),
    ).toThrow('exceeds')
  })

  it('rejects cross-workflow and dangling run, artifact, or selection projections', () => {
    const snapshot = {
      workflowId: 'workflow-1',
      documentProjection: { id: 'workflow-1' },
      runs: [{ id: 'run-1', workflowId: 'workflow-1', nodeId: 'node-1' }],
      artifacts: [],
      selections: [],
      lastSequence: 0,
    }
    expect(() =>
      parseWorkflowRuntimeSnapshot({
        ...snapshot,
        runs: [{ id: 'run-1', workflowId: 'workflow-2', nodeId: 'node-1' }],
      }),
    ).toThrow('another workflow')
    expect(() =>
      parseWorkflowRuntimeSnapshot({
        ...snapshot,
        artifacts: [
          {
            id: 'artifact-1',
            runId: 'run-missing',
            workflowId: 'workflow-1',
            nodeId: 'node-1',
          },
        ],
      }),
    ).toThrow('artifact owner identity')
    expect(() =>
      parseWorkflowRuntimeSnapshot({
        ...snapshot,
        selections: [
          {
            id: 'selection-1',
            workflowId: 'workflow-1',
            nodeId: 'node-1',
            runId: 'run-missing',
          },
        ],
      }),
    ).toThrow('selection run identity')
  })
})
