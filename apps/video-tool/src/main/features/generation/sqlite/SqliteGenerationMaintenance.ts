import type { DatabaseSync } from 'node:sqlite'

import { assertArtifactInvariant, type GenerationArtifact } from '@hoodmagic/generation-core'

export {
  executeGenerationEventCompaction,
  planGenerationEventCompaction,
  planGenerationRunRetention,
  readGenerationRetentionPolicy,
  updateGenerationRetentionPolicy,
} from './SqliteGenerationRetention'

import type {
  GenerationMaterializationJournalEntry,
  GenerationStorageMaintenanceSnapshot,
  StartGenerationMaterializationInput,
  TransitionGenerationMaterializationInput,
} from './SqliteGenerationMaintenanceContracts'

type SqliteRow = Record<string, string | number | bigint | null>

const requiredText = (value: string, label: string): string => {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${label} is required.`)
  return normalized
}
const requiredTimestamp = (value: string, label: string): string => {
  const normalized = requiredText(value, label)
  const parsed = Date.parse(normalized)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== normalized) {
    throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`)
  }
  return normalized
}
const optionalText = (value: string | undefined, label: string): string | undefined =>
  value === undefined ? undefined : requiredText(value, label)
const integerValue = (value: string | number | bigint | null | undefined, label: string): number => {
  const result = typeof value === 'bigint' ? Number(value) : value
  if (typeof result !== 'number' || !Number.isSafeInteger(result)) {
    throw new Error(`${label} did not return a safe integer.`)
  }
  return result
}
const pragmaInteger = (database: DatabaseSync, name: string): number => {
  const row = database.prepare(`PRAGMA ${name}`).get() as SqliteRow | undefined
  return integerValue(row ? Object.values(row)[0] : undefined, `SQLite PRAGMA ${name}`)
}
const count = (database: DatabaseSync, sql: string): number => {
  const row = database.prepare(sql).get() as SqliteRow | undefined
  return integerValue(row?.count, 'SQLite count query')
}
const decodeArtifacts = (value: string): readonly GenerationArtifact[] => {
  const decoded = JSON.parse(value) as unknown
  if (!Array.isArray(decoded)) throw new Error('Generation materialization artifacts must be an array.')
  return Object.freeze(
    decoded.map((candidate) => {
      const artifact = candidate as GenerationArtifact
      assertArtifactInvariant(artifact)
      return Object.freeze({ ...artifact })
    }),
  )
}
const artifactsJson = (artifacts: readonly GenerationArtifact[]): string => {
  for (const artifact of artifacts) assertArtifactInvariant(artifact)
  return JSON.stringify(artifacts)
}
const decodeMaterializationEntry = (row: SqliteRow): GenerationMaterializationJournalEntry => {
  const state = String(row.state)
  if (state !== 'completed' && state !== 'failed' && state !== 'files_committed' && state !== 'pending') {
    throw new Error(`Unsupported generation materialization state: ${state}.`)
  }
  return Object.freeze({
    operationId: String(row.operation_id),
    workflowId: String(row.workflow_id),
    runId: String(row.run_id),
    nodeId: String(row.node_id),
    operation: String(row.operation),
    state,
    artifacts: decodeArtifacts(String(row.artifacts_json)),
    attempts: integerValue(row.attempts, 'Generation materialization attempts'),
    ...(row.last_error_code === null ? {} : { lastErrorCode: String(row.last_error_code) }),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  })
}
const readMaterialization = (
  database: DatabaseSync,
  operationId: string,
): GenerationMaterializationJournalEntry | undefined => {
  const row = database.prepare('SELECT * FROM materialization_journal WHERE operation_id = ?').get(operationId) as
    | SqliteRow
    | undefined
  return row ? decodeMaterializationEntry(row) : undefined
}

export const startGenerationMaterialization = (
  database: DatabaseSync,
  input: StartGenerationMaterializationInput,
): GenerationMaterializationJournalEntry => {
  const normalized = {
    operationId: requiredText(input.operationId, 'Generation materialization operation id'),
    workflowId: requiredText(input.workflowId, 'Generation materialization workflow id'),
    runId: requiredText(input.runId, 'Generation materialization run id'),
    nodeId: requiredText(input.nodeId, 'Generation materialization node id'),
    operation: requiredText(input.operation, 'Generation materialization operation'),
    occurredAt: requiredTimestamp(input.occurredAt, 'Generation materialization timestamp'),
  }
  const existing = readMaterialization(database, normalized.operationId)
  if (existing) {
    const matches =
      existing.workflowId === normalized.workflowId &&
      existing.runId === normalized.runId &&
      existing.nodeId === normalized.nodeId &&
      existing.operation === normalized.operation
    if (!matches) throw new Error('Generation materialization operation id already belongs to another operation.')
    return existing
  }
  database
    .prepare(`
      INSERT INTO materialization_journal(
        operation_id, workflow_id, run_id, node_id, operation, state, artifacts_json,
        attempts, last_error_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', '[]', 1, NULL, ?, ?)
    `)
    .run(
      normalized.operationId,
      normalized.workflowId,
      normalized.runId,
      normalized.nodeId,
      normalized.operation,
      normalized.occurredAt,
      normalized.occurredAt,
    )
  const created = readMaterialization(database, normalized.operationId)
  if (!created) throw new Error('Generation materialization journal insert was not persisted.')
  return created
}

const allowedTransition = (
  from: GenerationMaterializationJournalEntry['state'],
  to: GenerationMaterializationJournalEntry['state'],
): boolean =>
  (from === 'pending' && (to === 'files_committed' || to === 'failed')) ||
  (from === 'files_committed' && (to === 'completed' || to === 'failed')) ||
  (from === 'failed' && (to === 'pending' || to === 'files_committed'))

export const transitionGenerationMaterialization = (
  database: DatabaseSync,
  input: TransitionGenerationMaterializationInput,
): GenerationMaterializationJournalEntry => {
  const operationId = requiredText(input.operationId, 'Generation materialization operation id')
  const occurredAt = requiredTimestamp(input.occurredAt, 'Generation materialization timestamp')
  const lastErrorCode = optionalText(input.lastErrorCode, 'Generation materialization error code')
  if (input.state === 'failed' && lastErrorCode === undefined) {
    throw new Error('Failed generation materialization requires an error code.')
  }
  if (input.state !== 'failed' && lastErrorCode !== undefined) {
    throw new Error('Generation materialization error code is only valid for failed state.')
  }
  const existing = readMaterialization(database, operationId)
  if (!existing) throw new Error('Generation materialization operation does not exist.')
  if (Date.parse(occurredAt) < Date.parse(existing.updatedAt)) {
    throw new Error('Generation materialization timestamp cannot precede the current journal timestamp.')
  }
  const nextArtifacts = input.state === 'pending' ? Object.freeze([]) : (input.artifacts ?? existing.artifacts)
  if ((input.state === 'files_committed' || input.state === 'completed') && nextArtifacts.length === 0) {
    throw new Error(`Generation materialization ${input.state} state requires artifacts.`)
  }
  for (const artifact of nextArtifacts) {
    if (
      artifact.runId !== existing.runId ||
      artifact.workflowId !== existing.workflowId ||
      artifact.nodeId !== existing.nodeId
    ) {
      throw new Error('Generation materialization artifact does not belong to the journal operation.')
    }
  }
  if (existing.state === input.state) {
    if (
      artifactsJson(existing.artifacts) !== artifactsJson(nextArtifacts) ||
      existing.lastErrorCode !== lastErrorCode
    ) {
      throw new Error('Generation materialization idempotent transition payload does not match.')
    }
    return existing
  }
  if (existing.state !== input.expectedState || !allowedTransition(existing.state, input.state)) {
    throw new Error('Generation materialization state compare-and-swap failed.')
  }
  const result = database
    .prepare(`
      UPDATE materialization_journal
      SET state = ?, artifacts_json = ?,
          attempts = attempts + CASE WHEN ? = 'pending' THEN 1 ELSE 0 END,
          last_error_code = ?, updated_at = ?
      WHERE operation_id = ? AND state = ?
    `)
    .run(
      input.state,
      artifactsJson(nextArtifacts),
      input.state,
      lastErrorCode ?? null,
      occurredAt,
      operationId,
      input.expectedState,
    )
  if (Number(result.changes) !== 1) throw new Error('Generation materialization state compare-and-swap failed.')
  const updated = readMaterialization(database, operationId)
  if (!updated) throw new Error('Generation materialization journal update was not persisted.')
  return updated
}

export const listIncompleteGenerationMaterializations = (
  database: DatabaseSync,
  limit = 100,
): readonly GenerationMaterializationJournalEntry[] => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000) {
    throw new RangeError('Generation materialization query limit must be between 1 and 1000.')
  }
  const rows = database
    .prepare(`
      SELECT * FROM materialization_journal
      WHERE state IN ('pending', 'files_committed', 'failed')
      ORDER BY updated_at, operation_id
      LIMIT ?
    `)
    .all(limit) as SqliteRow[]
  return Object.freeze(rows.map(decodeMaterializationEntry))
}

export const readGenerationStorageMaintenanceSnapshot = (
  database: DatabaseSync,
): GenerationStorageMaintenanceSnapshot => {
  const pageSize = pragmaInteger(database, 'page_size')
  const pageCount = pragmaInteger(database, 'page_count')
  const freePageCount = pragmaInteger(database, 'freelist_count')
  return Object.freeze({
    applicationId: pragmaInteger(database, 'application_id'),
    schemaVersion: pragmaInteger(database, 'user_version'),
    pageSize,
    pageCount,
    freePageCount,
    databaseBytes: pageSize * pageCount,
    counts: Object.freeze({
      workflows: count(database, 'SELECT COUNT(*) AS count FROM workflows'),
      runs: count(database, 'SELECT COUNT(*) AS count FROM generation_runs'),
      artifacts: count(database, 'SELECT COUNT(*) AS count FROM artifacts'),
      events: count(database, 'SELECT COUNT(*) AS count FROM run_events'),
      pendingMaterializations: count(
        database,
        "SELECT COUNT(*) AS count FROM materialization_journal WHERE state IN ('pending', 'files_committed', 'failed')",
      ),
    }),
  })
}

export type {
  ExecuteGenerationEventCompactionInput,
  GenerationArtifactPathResolution,
  GenerationDatabaseBackupEvidence,
  GenerationDatabaseImportEvidence,
  GenerationDatabaseIntegrityEvidence,
  GenerationEventCompactionEvidence,
  GenerationEventCompactionPlan,
  GenerationMaterializationJournalEntry,
  GenerationMaterializationRetentionInput,
  GenerationMaterializationState,
  GenerationOrphanSweepEvidence,
  GenerationOrphanSweepPlan,
  GenerationRetentionPolicy,
  GenerationRunRetentionPlan,
  GenerationStorageMaintenanceSnapshot,
  MarkGenerationOrphansInput,
  PlanGenerationEventCompactionInput,
  PlanGenerationRunRetentionInput,
  StartGenerationMaterializationInput,
  SweepGenerationOrphansInput,
  TransitionGenerationMaterializationInput,
  UpdateGenerationRetentionPolicyInput,
} from './SqliteGenerationMaintenanceContracts'
export {
  createVerifiedGenerationDatabaseBackup,
  importVerifiedGenerationDatabaseBackup,
  verifyGenerationDatabaseFile,
} from './SqliteGenerationMaintenanceDatabase'
export {
  markGenerationArtifactOrphans,
  purgeCompletedGenerationMaterializations,
  sweepGenerationArtifactOrphans,
} from './SqliteGenerationMaintenanceOrphans'
