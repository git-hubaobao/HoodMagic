import type { DatabaseSync } from 'node:sqlite'
import type { SqliteRow, WorkflowMigrationCounts } from './LegacyMigrationBackup'
import { sqlJson } from './LegacyMigrationSqliteImport'
import type { PreparedLegacyWorkflowRunBackup } from './LegacyWorkflowRunBackup'
import { type LegacyWorkflowRunEntryGroup, legacyWorkflowRunJournalSource } from './LegacyWorkflowRunMigrationRecords'

export const insertLegacyWorkflowRunMigration = (
  database: DatabaseSync,
  backup: PreparedLegacyWorkflowRunBackup,
  now: string,
): SqliteRow => {
  database
    .prepare(
      `INSERT INTO migration_runs(
        migration_id, source_root_fingerprint, backup_root, manifest_sha256,
        target_schema_version, state, started_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'prepared', ?, ?)
      ON CONFLICT(migration_id) DO NOTHING`,
    )
    .run(
      backup.migrationId,
      backup.manifest.sourceRootFingerprint,
      backup.backupRoot,
      backup.manifestSha256,
      backup.manifest.targetSchemaVersion,
      now,
      now,
    )
  const row = database.prepare('SELECT * FROM migration_runs WHERE migration_id = ?').get(backup.migrationId) as
    | SqliteRow
    | undefined
  if (
    !row ||
    row.source_root_fingerprint !== backup.manifest.sourceRootFingerprint ||
    row.backup_root !== backup.backupRoot ||
    row.manifest_sha256 !== backup.manifestSha256 ||
    Number(row.target_schema_version) !== backup.manifest.targetSchemaVersion
  ) {
    throw new Error('Legacy workflow-runs migration journal identity conflicts with its backup.')
  }
  return row
}

export const legacyWorkflowRunJournalCounts = (row: SqliteRow): WorkflowMigrationCounts =>
  Object.freeze({
    runs: Number(row.run_count),
    artifacts: Number(row.artifact_count),
    selections: Number(row.selection_count),
    events: Number(row.event_count),
    claims: Number(row.claim_count),
    bindings: Number(row.binding_count),
    links: Number(row.link_count),
    leases: Number(row.lease_count),
  })

export const prepareLegacyWorkflowRunJournal = (
  database: DatabaseSync,
  backup: PreparedLegacyWorkflowRunBackup,
  group: LegacyWorkflowRunEntryGroup,
  now: string,
): SqliteRow => {
  const source = legacyWorkflowRunJournalSource(group)
  database
    .prepare(
      `INSERT INTO migration_workflow_journal(
        migration_id, workflow_id, source_relative_path, source_sha256,
        source_bytes, source_version, state, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, 'pending', ?)
      ON CONFLICT(migration_id, workflow_id) DO NOTHING`,
    )
    .run(backup.migrationId, group.workflowId, source.relativePath, source.sha256, source.bytes, now)
  const row = database
    .prepare('SELECT * FROM migration_workflow_journal WHERE migration_id = ? AND workflow_id = ?')
    .get(backup.migrationId, group.workflowId) as SqliteRow | undefined
  if (
    !row ||
    row.source_relative_path !== source.relativePath ||
    row.source_sha256 !== source.sha256 ||
    Number(row.source_bytes) !== source.bytes
  ) {
    throw new Error(`Legacy workflow-runs journal conflicts with source: ${group.workflowId}.`)
  }
  return row
}

export const updateLegacyWorkflowRunJournal = (
  database: DatabaseSync,
  migrationId: string,
  workflowId: string,
  state: 'importing' | 'verified' | 'quarantined' | 'failed',
  counts: WorkflowMigrationCounts,
  invariantReport: unknown,
  now: string,
  diagnosticCode?: string,
  quarantineCount = state === 'quarantined' ? 1 : 0,
): void => {
  database
    .prepare(
      `UPDATE migration_workflow_journal SET
        state = ?, run_count = ?, artifact_count = ?, selection_count = ?, event_count = ?,
        claim_count = ?, binding_count = ?, link_count = ?, lease_count = ?,
        quarantine_count = ?, invariant_report_json = ?, error_code = ?,
        started_at = COALESCE(started_at, ?), completed_at = ?, updated_at = ?
      WHERE migration_id = ? AND workflow_id = ?`,
    )
    .run(
      state,
      counts.runs,
      counts.artifacts,
      counts.selections,
      counts.events,
      counts.claims,
      counts.bindings,
      counts.links,
      counts.leases,
      quarantineCount,
      sqlJson(invariantReport),
      diagnosticCode ?? null,
      now,
      state === 'importing' ? null : now,
      now,
      migrationId,
      workflowId,
    )
}
