import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

import type { GenerationRun } from '@hoodmagic/generation-core'

import type {
  ExecuteGenerationEventCompactionInput,
  GenerationEventCompactionEvidence,
  GenerationEventCompactionPlan,
  GenerationEventCompactionWorkflowEvidence,
  GenerationEventCompactionWorkflowPlan,
  GenerationRetentionPolicy,
  GenerationRunRetentionEntry,
  GenerationRunRetentionPlan,
  GenerationRunRetentionProtectionReason,
  PlanGenerationEventCompactionInput,
  PlanGenerationRunRetentionInput,
  UpdateGenerationRetentionPolicyInput,
} from './SqliteGenerationRetentionContracts'
import { verifyGenerationEventRetentionRecords } from './SqliteGenerationRetentionIdentity'

type SqliteRow = Record<string, string | number | bigint | null>

const DAY_MS = 24 * 60 * 60 * 1_000
const MAX_RETENTION_DAYS = 36_500
const MAX_EVENTS_PER_PASS = 10_000
const defaultPolicy: GenerationRetentionPolicy = Object.freeze({
  eventReplayDays: null,
  terminalRunDays: null,
  maxEventsPerPass: 1_000,
})
const terminalStatuses = "'cancelled', 'failed', 'interrupted', 'succeeded'"
const keyEventTypes = new Set([
  'command.claimed',
  'provider.bound',
  'run.accepted',
  'run.submitted',
  'run.canceled',
  'run.cancelled',
  'run.failed',
  'run.interrupted',
  'run.succeeded',
])

const canonicalTimestamp = (value: string, label: string): string => {
  const normalized = value.trim()
  const parsed = Date.parse(normalized)
  if (!normalized || !Number.isFinite(parsed) || new Date(parsed).toISOString() !== normalized) {
    throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`)
  }
  return normalized
}

const optionalWorkflowId = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined
  if (!value.trim() || value.trim() !== value) throw new Error('Generation retention workflow id is required.')
  return value
}

const numberValue = (value: string | number | bigint | null | undefined, label: string): number => {
  const normalized = typeof value === 'bigint' ? Number(value) : value
  if (typeof normalized !== 'number' || !Number.isSafeInteger(normalized)) {
    throw new Error(`${label} did not return a safe integer.`)
  }
  return normalized
}

const nullableDays = (value: number | null, label: string): number | null => {
  if (value === null) return null
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_RETENTION_DAYS) {
    throw new RangeError(`${label} must be null or a safe integer between 1 and ${MAX_RETENTION_DAYS}.`)
  }
  return value
}

const maxEvents = (value: number): number => {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_EVENTS_PER_PASS) {
    throw new RangeError(`Generation retention max events per pass must be between 1 and ${MAX_EVENTS_PER_PASS}.`)
  }
  return value
}

const decodePolicy = (row: SqliteRow | undefined): GenerationRetentionPolicy => {
  if (!row) return defaultPolicy
  return Object.freeze({
    eventReplayDays:
      row.event_replay_days === null
        ? null
        : nullableDays(numberValue(row.event_replay_days, 'Event replay days'), 'Event replay days'),
    terminalRunDays:
      row.terminal_run_days === null
        ? null
        : nullableDays(numberValue(row.terminal_run_days, 'Terminal run days'), 'Terminal run days'),
    maxEventsPerPass: maxEvents(numberValue(row.max_events_per_pass, 'Generation retention max events per pass')),
  })
}

const readPolicy = (database: DatabaseSync): GenerationRetentionPolicy =>
  decodePolicy(
    database.prepare('SELECT * FROM generation_retention_policy WHERE singleton_id = 1').get() as SqliteRow | undefined,
  )

const cutoffFor = (timestamp: string, days: number | null): string | null =>
  days === null ? null : new Date(Date.parse(timestamp) - days * DAY_MS).toISOString()

const isKeyEvent = (type: string): boolean =>
  keyEventTypes.has(type) || type.startsWith('artifact.') || type.startsWith('selection.')

const workflowRows = (database: DatabaseSync, workflowId: string | undefined): SqliteRow[] => {
  const statement = database.prepare(`
    SELECT w.id AS workflow_id, w.runtime_sequence,
           COALESCE(r.replay_floor, 0) AS replay_floor
    FROM workflows w
    LEFT JOIN workflow_event_retention r ON r.workflow_id = w.id
    ${workflowId ? 'WHERE w.id = ?' : ''}
    ORDER BY w.id
  `)
  return (workflowId ? statement.all(workflowId) : statement.all()) as SqliteRow[]
}

const prefixRows = (
  database: DatabaseSync,
  workflowId: string,
  replayFloor: number,
  cutoff: string | null,
  limit: number,
): SqliteRow[] => {
  if (cutoff === null || limit === 0) return []
  const rows = database
    .prepare(`
      SELECT * FROM run_events
      WHERE workflow_id = ? AND workflow_sequence > ?
      ORDER BY workflow_sequence
      LIMIT ?
    `)
    .all(workflowId, replayFloor, limit) as SqliteRow[]
  const prefix: SqliteRow[] = []
  let expected = replayFloor + 1
  for (const row of rows) {
    if (numberValue(row.workflow_sequence, 'Generation event workflow sequence') !== expected) break
    if (canonicalTimestamp(String(row.persisted_at), 'Generation event persisted timestamp') > cutoff) break
    prefix.push(row)
    expected += 1
  }
  return prefix
}

const freezePlanWorkflow = (
  row: SqliteRow,
  cutoff: string | null,
  rows: readonly SqliteRow[],
): GenerationEventCompactionWorkflowPlan => {
  const replayFloor = numberValue(row.replay_floor, 'Generation event replay floor')
  const eventIds = Object.freeze(rows.map((event) => String(event.event_id)))
  const archiveEventCount = rows.filter((event) => isKeyEvent(String(event.type))).length
  return Object.freeze({
    workflowId: String(row.workflow_id),
    replayFloor,
    watermark: numberValue(row.runtime_sequence, 'Generation runtime sequence'),
    cutoff,
    compactThroughSequence:
      rows.length === 0 ? null : numberValue(rows.at(-1)?.workflow_sequence, 'Generation event workflow sequence'),
    selectedEventCount: rows.length,
    archiveEventCount,
    discardedEventCount: rows.length - archiveEventCount,
    eventIds,
  })
}

const buildEventCompactionPlan = (
  database: DatabaseSync,
  plannedAt: string,
  workflowId: string | undefined,
): GenerationEventCompactionPlan => {
  const policy = readPolicy(database)
  const cutoff = cutoffFor(plannedAt, policy.eventReplayDays)
  let remaining = policy.maxEventsPerPass
  const workflows = workflowRows(database, workflowId).map((row) => {
    const selected = prefixRows(
      database,
      String(row.workflow_id),
      numberValue(row.replay_floor, 'Generation event replay floor'),
      cutoff,
      remaining,
    )
    remaining -= selected.length
    return freezePlanWorkflow(row, cutoff, selected)
  })
  const selectedEventCount = workflows.reduce((total, workflow) => total + workflow.selectedEventCount, 0)
  const archiveEventCount = workflows.reduce((total, workflow) => total + workflow.archiveEventCount, 0)
  return Object.freeze({
    format: 'hoodmagic-generation-event-compaction-plan-v1',
    plannedAt,
    policy,
    selectedEventCount,
    archiveEventCount,
    discardedEventCount: selectedEventCount - archiveEventCount,
    workflows: Object.freeze(workflows),
  })
}

const ensureWorkflowRetention = (database: DatabaseSync, workflowId: string): void => {
  database
    .prepare(
      'INSERT INTO workflow_event_retention(workflow_id, replay_floor, compacted_at) VALUES (?, 0, NULL) ON CONFLICT DO NOTHING',
    )
    .run(workflowId)
}

const selectedRowsForExecution = (
  database: DatabaseSync,
  workflow: GenerationEventCompactionWorkflowPlan,
): SqliteRow[] => {
  if (workflow.compactThroughSequence === null) return []
  const rows = database
    .prepare(`
      SELECT * FROM run_events
      WHERE workflow_id = ? AND workflow_sequence > ? AND workflow_sequence <= ?
      ORDER BY workflow_sequence
    `)
    .all(workflow.workflowId, workflow.replayFloor, workflow.compactThroughSequence) as SqliteRow[]
  if (
    rows.length !== workflow.selectedEventCount ||
    rows.some((row, index) => row.event_id !== workflow.eventIds[index])
  ) {
    throw new Error(`Generation event compaction candidate changed: ${workflow.workflowId}.`)
  }
  return rows
}

const archiveKeyEvents = (database: DatabaseSync, rows: readonly SqliteRow[]): readonly string[] => {
  const archive = database.prepare(`
    INSERT INTO run_event_archive(
      event_id, workflow_id, node_id, run_id, workflow_sequence, run_sequence,
      type, revision, occurred_at, correlation_id, payload_json, persisted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const ids: string[] = []
  for (const row of rows) {
    if (!isKeyEvent(String(row.type))) continue
    archive.run(
      String(row.event_id),
      String(row.workflow_id),
      String(row.node_id),
      String(row.run_id),
      numberValue(row.workflow_sequence, 'Generation event workflow sequence'),
      numberValue(row.run_sequence, 'Generation event run sequence'),
      String(row.type),
      numberValue(row.revision, 'Generation event revision'),
      String(row.occurred_at),
      String(row.correlation_id),
      String(row.payload_json),
      String(row.persisted_at),
    )
    ids.push(String(row.event_id))
  }
  return Object.freeze(ids)
}

const exists = (database: DatabaseSync, sql: string, ...parameters: readonly SQLInputValue[]): boolean =>
  database.prepare(sql).get(...parameters) !== undefined

const runProtectionReasons = (
  database: DatabaseSync,
  row: SqliteRow,
  plannedAt: string,
): readonly GenerationRunRetentionProtectionReason[] => {
  const runId = String(row.id)
  const reasons: GenerationRunRetentionProtectionReason[] = []
  if (row.purpose === 'result_transfer') reasons.push('result_transfer')
  if (row.status === 'succeeded') reasons.push('succeeded')
  if (exists(database, 'SELECT 1 FROM artifacts WHERE run_id = ? LIMIT 1', runId)) reasons.push('artifacts')
  if (exists(database, 'SELECT 1 FROM selections WHERE run_id = ? LIMIT 1', runId)) reasons.push('selection')
  if (exists(database, 'SELECT 1 FROM command_claims WHERE run_id = ? LIMIT 1', runId)) reasons.push('command_claim')
  if (exists(database, 'SELECT 1 FROM provider_bindings WHERE run_id = ? LIMIT 1', runId))
    reasons.push('provider_binding')
  if (
    exists(
      database,
      "SELECT 1 FROM materialization_journal WHERE run_id = ? AND state IN ('pending', 'files_committed', 'failed') LIMIT 1",
      runId,
    )
  ) {
    reasons.push('incomplete_materialization')
  }
  if (
    exists(
      database,
      'SELECT 1 FROM execution_leases WHERE run_id = ? AND released_at IS NULL AND expires_at > ? LIMIT 1',
      runId,
      plannedAt,
    )
  ) {
    reasons.push('active_lease')
  }
  return Object.freeze(reasons)
}

export const readGenerationRetentionPolicy = (database: DatabaseSync): GenerationRetentionPolicy => readPolicy(database)

export const updateGenerationRetentionPolicy = (
  database: DatabaseSync,
  input: UpdateGenerationRetentionPolicyInput,
): GenerationRetentionPolicy => {
  const policy = Object.freeze({
    eventReplayDays: nullableDays(input.eventReplayDays, 'Generation retention event replay days'),
    terminalRunDays: nullableDays(input.terminalRunDays, 'Generation retention terminal run days'),
    maxEventsPerPass: maxEvents(input.maxEventsPerPass),
  })
  const result = database
    .prepare(`
      UPDATE generation_retention_policy
      SET event_replay_days = ?, terminal_run_days = ?, max_events_per_pass = ?
      WHERE singleton_id = 1
    `)
    .run(policy.eventReplayDays, policy.terminalRunDays, policy.maxEventsPerPass)
  if (Number(result.changes) !== 1) throw new Error('Generation retention policy row is missing.')
  return policy
}

export const planGenerationEventCompaction = (
  database: DatabaseSync,
  input: PlanGenerationEventCompactionInput,
): GenerationEventCompactionPlan =>
  buildEventCompactionPlan(
    database,
    canonicalTimestamp(input.plannedAt, 'Generation event compaction planned timestamp'),
    optionalWorkflowId(input.workflowId),
  )

export const executeGenerationEventCompaction = (
  database: DatabaseSync,
  input: ExecuteGenerationEventCompactionInput,
): GenerationEventCompactionEvidence => {
  const executedAt = canonicalTimestamp(input.executedAt, 'Generation event compaction execution timestamp')
  const plan = buildEventCompactionPlan(database, executedAt, optionalWorkflowId(input.workflowId))
  const workflows: GenerationEventCompactionWorkflowEvidence[] = []
  for (const workflow of plan.workflows) {
    ensureWorkflowRetention(database, workflow.workflowId)
    const rows = selectedRowsForExecution(database, workflow)
    verifyGenerationEventRetentionRecords(database, rows)
    const archivedEventIds = archiveKeyEvents(database, rows)
    if (rows.length > 0) {
      const deleted = database
        .prepare('DELETE FROM run_events WHERE workflow_id = ? AND workflow_sequence > ? AND workflow_sequence <= ?')
        .run(workflow.workflowId, workflow.replayFloor, workflow.compactThroughSequence)
      if (Number(deleted.changes) !== rows.length)
        throw new Error(`Generation event compaction delete changed unexpectedly: ${workflow.workflowId}.`)
      const update = database
        .prepare(`
          UPDATE workflow_event_retention
          SET replay_floor = ?, compacted_at = ?
          WHERE workflow_id = ? AND replay_floor = ?
        `)
        .run(workflow.compactThroughSequence, executedAt, workflow.workflowId, workflow.replayFloor)
      if (Number(update.changes) !== 1)
        throw new Error(`Generation event replay floor changed unexpectedly: ${workflow.workflowId}.`)
    }
    workflows.push(
      Object.freeze({
        workflowId: workflow.workflowId,
        previousReplayFloor: workflow.replayFloor,
        replayFloor: workflow.compactThroughSequence ?? workflow.replayFloor,
        watermark: workflow.watermark,
        deletedEventCount: rows.length,
        archiveEventCount: archivedEventIds.length,
        discardedEventCount: rows.length - archivedEventIds.length,
        archivedEventIds,
      }),
    )
  }
  const deletedEventCount = workflows.reduce((total, workflow) => total + workflow.deletedEventCount, 0)
  const archiveEventCount = workflows.reduce((total, workflow) => total + workflow.archiveEventCount, 0)
  return Object.freeze({
    format: 'hoodmagic-generation-event-compaction-evidence-v1',
    executedAt,
    policy: plan.policy,
    selectedEventCount: plan.selectedEventCount,
    deletedEventCount,
    archiveEventCount,
    discardedEventCount: deletedEventCount - archiveEventCount,
    workflows: Object.freeze(workflows),
  })
}

export const planGenerationRunRetention = (
  database: DatabaseSync,
  input: PlanGenerationRunRetentionInput,
): GenerationRunRetentionPlan => {
  const plannedAt = canonicalTimestamp(input.plannedAt, 'Generation run retention planned timestamp')
  const workflowId = optionalWorkflowId(input.workflowId)
  const policy = readPolicy(database)
  const cutoff = cutoffFor(plannedAt, policy.terminalRunDays)
  const rows =
    cutoff === null
      ? []
      : (database
          .prepare(`
            SELECT id, workflow_id, status, completed_at, purpose
            FROM generation_runs
            WHERE legacy_workflow_projection = 0
              AND status IN (${terminalStatuses}) AND completed_at <= ?
              ${workflowId ? 'AND workflow_id = ?' : ''}
            ORDER BY completed_at, workflow_id, id
          `)
          .all(...(workflowId ? [cutoff, workflowId] : [cutoff])) as SqliteRow[])
  const runs = rows.map(
    (row): GenerationRunRetentionEntry =>
      Object.freeze({
        workflowId: String(row.workflow_id),
        runId: String(row.id),
        status: String(row.status) as GenerationRun['status'],
        completedAt: canonicalTimestamp(String(row.completed_at), 'Generation run completion timestamp'),
        action: 'report_only',
        protectionReasons: runProtectionReasons(database, row, plannedAt),
      }),
  )
  return Object.freeze({
    format: 'hoodmagic-generation-run-retention-plan-v1',
    plannedAt,
    cutoff,
    policy,
    candidateCount: runs.length,
    protectedRunCount: runs.filter((run) => run.protectionReasons.length > 0).length,
    wouldDeleteCount: 0,
    runs: Object.freeze(runs),
  })
}
