import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import {
  canonicalJson,
  immutableJsonSnapshot,
  isTerminalGenerationEvent,
  type JsonObject,
  type NewGenerationRunEvent,
  type PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

type SqliteRow = Record<string, string | number | bigint | null>

export type GenerationEventIdentity = Readonly<{
  eventId: string
  identitySha256: string
  workflowId: string
  nodeId: string
  runId: string
  type: PersistedGenerationRunEvent['type']
  revision: number
  occurredAt: string
  correlationId: string
  workflowSequence: number
  runSequence: number
  persistedAt: string
}>

const eventIdentityPayload = (event: NewGenerationRunEvent): JsonObject =>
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
  })

export const generationEventIdentitySha256 = (event: NewGenerationRunEvent): string =>
  createHash('sha256')
    .update(canonicalJson(eventIdentityPayload(event)))
    .digest('hex')

const identityFromRow = (row: SqliteRow): GenerationEventIdentity =>
  Object.freeze({
    eventId: String(row.event_id),
    identitySha256: String(row.identity_sha256),
    workflowId: String(row.workflow_id),
    nodeId: String(row.node_id),
    runId: String(row.run_id),
    type: String(row.type) as PersistedGenerationRunEvent['type'],
    revision: Number(row.revision),
    occurredAt: String(row.occurred_at),
    correlationId: String(row.correlation_id),
    workflowSequence: Number(row.workflow_sequence),
    runSequence: Number(row.run_sequence),
    persistedAt: String(row.persisted_at),
  })

export const readGenerationEventIdentity = (
  database: DatabaseSync,
  eventId: string,
): GenerationEventIdentity | undefined => {
  const row = database.prepare('SELECT * FROM run_event_identities WHERE event_id = ?').get(eventId) as
    | SqliteRow
    | undefined
  return row ? identityFromRow(row) : undefined
}

const identityMatchesEvent = (
  identity: GenerationEventIdentity,
  event: NewGenerationRunEvent,
  sha256: string,
): boolean =>
  identity.identitySha256 === sha256 &&
  identity.eventId === event.eventId &&
  identity.workflowId === event.workflowId &&
  identity.nodeId === event.nodeId &&
  identity.runId === event.runId &&
  identity.type === event.type &&
  identity.revision === event.revision &&
  identity.occurredAt === event.occurredAt &&
  identity.correlationId === event.correlationId

export const generationEventIdentityMatches = (
  identity: GenerationEventIdentity,
  event: NewGenerationRunEvent,
  sha256 = generationEventIdentitySha256(event),
): boolean => identityMatchesEvent(identity, event, sha256)

export const reconstructCompactedGenerationEvent = (
  identity: GenerationEventIdentity,
  candidate: NewGenerationRunEvent,
): PersistedGenerationRunEvent =>
  Object.freeze({
    ...structuredClone(candidate),
    workflowSequence: identity.workflowSequence,
    runSequence: identity.runSequence,
    persistedAt: identity.persistedAt,
  })

export const insertGenerationEventIdentity = (
  database: DatabaseSync,
  event: PersistedGenerationRunEvent,
  sha256 = generationEventIdentitySha256(event),
): void => {
  database
    .prepare(`
      INSERT INTO run_event_identities(
        event_id, identity_sha256, workflow_id, node_id, run_id, type, revision,
        occurred_at, correlation_id, workflow_sequence, run_sequence, persisted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      event.eventId,
      sha256,
      event.workflowId,
      event.nodeId,
      event.runId,
      event.type,
      event.revision,
      event.occurredAt,
      event.correlationId,
      event.workflowSequence,
      event.runSequence,
      event.persistedAt,
    )
}

export const insertGenerationTerminalEventGuard = (
  database: DatabaseSync,
  event: PersistedGenerationRunEvent,
  sha256 = generationEventIdentitySha256(event),
): void => {
  if (!isTerminalGenerationEvent(event)) return
  database
    .prepare(`
      INSERT INTO run_terminal_event_guards(run_id, event_id, identity_sha256, type, persisted_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    .run(event.runId, event.eventId, sha256, event.type, event.persistedAt)
}

export const hasGenerationTerminalEventGuard = (database: DatabaseSync, runId: string): boolean =>
  database.prepare('SELECT 1 FROM run_terminal_event_guards WHERE run_id = ?').get(runId) !== undefined

const persistedEventFromRow = (row: SqliteRow): PersistedGenerationRunEvent =>
  Object.freeze({
    eventId: String(row.event_id),
    workflowId: String(row.workflow_id),
    nodeId: String(row.node_id),
    runId: String(row.run_id),
    workflowSequence: Number(row.workflow_sequence),
    runSequence: Number(row.run_sequence),
    type: String(row.type) as PersistedGenerationRunEvent['type'],
    revision: Number(row.revision),
    occurredAt: String(row.occurred_at),
    correlationId: String(row.correlation_id),
    payload: JSON.parse(String(row.payload_json)) as JsonObject,
    persistedAt: String(row.persisted_at),
  })

const verifyIdentity = (database: DatabaseSync, event: PersistedGenerationRunEvent): void => {
  const identity = readGenerationEventIdentity(database, event.eventId)
  if (!identity || !generationEventIdentityMatches(identity, event)) {
    throw new Error(`Generation event identity is missing or inconsistent: ${event.eventId}.`)
  }
}

const terminalGuardFor = (database: DatabaseSync, runId: string): SqliteRow | undefined =>
  database
    .prepare('SELECT event_id, identity_sha256, type, persisted_at FROM run_terminal_event_guards WHERE run_id = ?')
    .get(runId) as SqliteRow | undefined

const guardMatchesEvent = (guard: SqliteRow, event: PersistedGenerationRunEvent): boolean =>
  guard.event_id === event.eventId &&
  guard.identity_sha256 === generationEventIdentitySha256(event) &&
  guard.type === event.type &&
  guard.persisted_at === event.persistedAt

const verifyTerminalGuard = (database: DatabaseSync, event: PersistedGenerationRunEvent): void => {
  if (!isTerminalGenerationEvent(event)) return
  const guard = terminalGuardFor(database, event.runId)
  if (!guard) {
    throw new Error(`Generation terminal event guard is missing or inconsistent: ${event.eventId}.`)
  }
  if (guardMatchesEvent(guard, event)) return

  const guardedIdentity = readGenerationEventIdentity(database, String(guard.event_id))
  if (
    !guardedIdentity ||
    guardedIdentity.runId !== event.runId ||
    guardedIdentity.identitySha256 !== guard.identity_sha256 ||
    guardedIdentity.type !== guard.type ||
    guardedIdentity.persistedAt !== guard.persisted_at
  ) {
    throw new Error(`Generation terminal event guard is missing or inconsistent: ${event.eventId}.`)
  }
}

export const verifyGenerationEventRetentionRecords = (database: DatabaseSync, rows: readonly SqliteRow[]): void => {
  for (const row of rows) {
    const event = persistedEventFromRow(row)
    verifyIdentity(database, event)
    verifyTerminalGuard(database, event)
  }
}

/**
 * Legacy history can contain more than one terminal transition per run. Keep
 * every historical event/identity, while the latest terminal transition is the
 * one durable guard that protects all new V4 terminal writes.
 */
export const backfillGenerationTerminalEventGuards = (database: DatabaseSync): void => {
  const terminalRows = database
    .prepare(
      `SELECT * FROM run_events
       WHERE type IN ('run.cancelled', 'run.failed', 'run.interrupted', 'run.succeeded')
       ORDER BY run_id, workflow_sequence DESC, run_sequence DESC, persisted_at DESC, event_id DESC`,
    )
    .all() as SqliteRow[]
  const guardedRuns = new Set<string>()
  for (const row of terminalRows) {
    const event = persistedEventFromRow(row)
    if (guardedRuns.has(event.runId) || hasGenerationTerminalEventGuard(database, event.runId)) continue
    insertGenerationTerminalEventGuard(database, event)
    guardedRuns.add(event.runId)
  }
}

export const backfillGenerationEventRetentionRecords = (database: DatabaseSync): void => {
  const rows = database.prepare('SELECT * FROM run_events ORDER BY workflow_id, workflow_sequence').all() as SqliteRow[]
  for (const row of rows) {
    const event = persistedEventFromRow(row)
    insertGenerationEventIdentity(database, event)
  }
  backfillGenerationTerminalEventGuards(database)
}
