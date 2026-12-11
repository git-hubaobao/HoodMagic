import { GenerationDomainError, generationInvariant } from './errors'
import { canonicalJson, immutableJsonSnapshot, type JsonObject } from './json'
import type { Clock } from './ports/Clock'
import type { IdGenerator } from './ports/IdGenerator'

export const GENERATION_RUN_EVENT_TYPES = Object.freeze([
  'artifact.created',
  'artifact.materialization_failed',
  'artifact.materialization_started',
  'artifact.materialized',
  'asset.promotion_completed',
  'asset.promotion_failed',
  'asset.promotion_started',
  'command.claimed',
  'node.stale_changed',
  'provider.bound',
  'run.accepted',
  'run.cancel_requested',
  'run.canceled',
  'run.cancelled',
  'run.failed',
  'run.interrupted',
  'run.preparing',
  'run.progressed',
  'run.retry_scheduled',
  'run.submitted',
  'run.submitting',
  'run.status_changed',
  'run.succeeded',
  'selection.changed',
  'selection.updated',
] as const)

export type GenerationRunEventType = (typeof GENERATION_RUN_EVENT_TYPES)[number]

export type NewGenerationRunEvent = Readonly<{
  eventId: string
  workflowId: string
  nodeId: string
  runId: string
  type: GenerationRunEventType
  revision: number
  occurredAt: string
  correlationId: string
  payload: JsonObject
}>

export type PersistedGenerationRunEvent = NewGenerationRunEvent &
  Readonly<{
    workflowSequence: number
    runSequence: number
    persistedAt: string
  }>

export const createGenerationRunEvent = (
  input: Readonly<{
    workflowId: string
    nodeId: string
    runId: string
    type: GenerationRunEventType
    revision: number
    payload: JsonObject
    correlationId?: string
  }>,
  dependencies: Readonly<{ clock: Clock; ids: IdGenerator }>,
): NewGenerationRunEvent => {
  const event = Object.freeze({
    eventId: dependencies.ids.nextId('event'),
    workflowId: input.workflowId,
    nodeId: input.nodeId,
    runId: input.runId,
    type: input.type,
    revision: input.revision,
    occurredAt: dependencies.clock.now(),
    correlationId: input.correlationId ?? input.runId,
    payload: immutableJsonSnapshot(input.payload),
  })
  generationInvariant(event.eventId.trim().length > 0, 'event_conflict', 'Event id is required.')
  generationInvariant(event.occurredAt.trim().length > 0, 'event_conflict', 'Event timestamp is required.')
  generationInvariant(event.correlationId.trim().length > 0, 'event_conflict', 'Event correlation id is required.')
  return event
}

const terminalEventTypes = new Set<GenerationRunEventType>([
  'run.canceled',
  'run.cancelled',
  'run.failed',
  'run.interrupted',
  'run.succeeded',
])

export const isTerminalGenerationEvent = (event: Pick<NewGenerationRunEvent, 'type'>): boolean =>
  terminalEventTypes.has(event.type)

const eventIdentity = (event: NewGenerationRunEvent): string =>
  canonicalJson(
    immutableJsonSnapshot({
      eventId: event.eventId,
      workflowId: event.workflowId,
      nodeId: event.nodeId,
      runId: event.runId,
      type: event.type,
      revision: event.revision,
      occurredAt: event.occurredAt,
      correlationId: event.correlationId,
      payload: event.payload,
    }),
  )

export type EventAppendDecision = Readonly<{ kind: 'append' }> | Readonly<{ kind: 'duplicate' }>

export const decideGenerationEventAppend = (
  existing: readonly PersistedGenerationRunEvent[],
  candidate: NewGenerationRunEvent,
): EventAppendDecision => {
  generationInvariant(candidate.eventId.trim().length > 0, 'event_conflict', 'Event id is required.')
  generationInvariant(candidate.runId.trim().length > 0, 'event_conflict', 'Event runId is required.')
  immutableJsonSnapshot(candidate.payload)

  const duplicate = existing.find((event) => event.eventId === candidate.eventId)
  if (duplicate) {
    if (eventIdentity(duplicate) === eventIdentity(candidate)) return { kind: 'duplicate' }
    throw new GenerationDomainError('event_conflict', `Event id ${candidate.eventId} has conflicting content.`)
  }

  if (
    isTerminalGenerationEvent(candidate) &&
    existing.some((event) => event.runId === candidate.runId && isTerminalGenerationEvent(event))
  ) {
    throw new GenerationDomainError('terminal_event_conflict', `Run ${candidate.runId} already has a terminal event.`)
  }
  return { kind: 'append' }
}
