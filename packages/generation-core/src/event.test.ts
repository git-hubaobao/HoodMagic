import { describe, expect, it } from 'vitest'
import {
  createGenerationRunEvent,
  decideGenerationEventAppend,
  type NewGenerationRunEvent,
  type PersistedGenerationRunEvent,
} from './event'

const event = (overrides: Partial<NewGenerationRunEvent> = {}): NewGenerationRunEvent => ({
  eventId: 'event-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  runId: 'run-1',
  type: 'run.succeeded',
  revision: 4,
  occurredAt: '2026-07-28T00:00:04.000Z',
  correlationId: 'command-1',
  payload: { artifactIds: ['artifact-1'] },
  ...overrides,
})

const persisted = (overrides: Partial<PersistedGenerationRunEvent> = {}): PersistedGenerationRunEvent => ({
  ...event(),
  workflowSequence: 7,
  runSequence: 4,
  persistedAt: '2026-07-28T00:00:05.000Z',
  ...overrides,
})

describe('generation event invariants', () => {
  it('creates event identity and time only through injected ports', () => {
    expect(
      createGenerationRunEvent(
        {
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          runId: 'run-1',
          type: 'run.accepted',
          revision: 0,
          payload: {},
        },
        {
          clock: { now: () => '2030-01-01T00:00:00.000Z' },
          ids: { nextId: (scope) => `${scope}-from-port` },
        },
      ),
    ).toMatchObject({
      eventId: 'event-from-port',
      occurredAt: '2030-01-01T00:00:00.000Z',
      correlationId: 'run-1',
    })
  })

  it('preserves an explicit correlation id', () => {
    expect(
      createGenerationRunEvent(
        {
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          runId: 'run-1',
          type: 'run.accepted',
          revision: 0,
          payload: {},
          correlationId: 'command-1',
        },
        {
          clock: { now: () => '2030-01-01T00:00:00.000Z' },
          ids: { nextId: (scope) => `${scope}-from-port` },
        },
      ),
    ).toMatchObject({ correlationId: 'command-1' })
  })

  it('deduplicates the same event identity and payload', () => {
    expect(decideGenerationEventAppend([persisted()], event())).toEqual({ kind: 'duplicate' })
  })

  it('rejects duplicate event ids with different content', () => {
    expect(() =>
      decideGenerationEventAppend([persisted()], event({ payload: { artifactIds: ['other'] } })),
    ).toThrowError(/conflicting content/u)
  })

  it('treats a correlation-id change as conflicting event content', () => {
    expect(() => decideGenerationEventAppend([persisted()], event({ correlationId: 'another-command' }))).toThrowError(
      /conflicting content/u,
    )
  })

  it('permits at most one terminal event for a run', () => {
    expect(() =>
      decideGenerationEventAppend(
        [persisted()],
        event({ eventId: 'event-2', type: 'run.failed', revision: 5, payload: { code: 'late_failure' } }),
      ),
    ).toThrowError(/terminal event/u)
  })

  it('allows explicit artifact materialization metadata after terminal', () => {
    expect(
      decideGenerationEventAppend(
        [persisted()],
        event({ eventId: 'event-2', type: 'artifact.materialized', revision: 5 }),
      ),
    ).toEqual({ kind: 'append' })
  })
})
