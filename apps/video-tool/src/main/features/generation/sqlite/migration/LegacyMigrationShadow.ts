import { lstat, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { parseGenerationState } from '../../JsonGenerationState'
import {
  assertDatabaseMigrationIdentity,
  assertInside,
  assertPreparedBackupIdentity,
  type ControlledArtifactPathResolver,
  type LegacyMigrationReport,
  type PreparedLegacyBackup,
  type ShadowReadComparison,
  type SqliteRow,
  scanLegacySource,
  sha256,
  workflowIdFromRelativePath,
} from './LegacyMigrationBackup'
import { verifyControlledArtifacts } from './LegacyMigrationQuarantine'
import { journalRow } from './LegacyMigrationRunner'
import { stateInvariantSha256, tableColumns } from './LegacyMigrationSqliteImport'

const parseJsonColumn = (value: unknown): unknown =>
  typeof value === 'string' ? (JSON.parse(value) as unknown) : undefined

const sqliteWorkflowProjection = (database: DatabaseSync, workflowId: string): unknown => {
  const runColumns = tableColumns(database, 'generation_runs')
  const artifactColumns = tableColumns(database, 'artifacts')
  const excludesWorkflowRunSnapshots = runColumns.has('legacy_workflow_projection')
  const rows = database
    .prepare(
      `SELECT * FROM generation_runs WHERE workflow_id = ?
       ${excludesWorkflowRunSnapshots ? 'AND legacy_workflow_projection = 0' : ''}
       ORDER BY id`,
    )
    .all(workflowId) as SqliteRow[]
  const runs = rows.map((row) => {
    const artifactIds = (
      database
        .prepare('SELECT artifact_id FROM run_artifact_refs WHERE run_id = ? ORDER BY ordinal')
        .all(String(row.id)) as SqliteRow[]
    ).map((artifact) => String(artifact.artifact_id))
    const binding = database.prepare('SELECT * FROM provider_bindings WHERE run_id = ?').get(String(row.id)) as
      | SqliteRow
      | undefined
    return {
      id: row.id,
      commandId: row.command_id,
      commandFingerprint: row.command_fingerprint,
      workflowId: row.workflow_id,
      nodeId: row.node_id,
      mediaKind: row.media_kind,
      status: row.status,
      revision: Number(row.revision),
      submissionSequence: Number(row.submission_sequence),
      inputSnapshot: parseJsonColumn(row.input_snapshot_json),
      configurationSnapshot: parseJsonColumn(row.configuration_snapshot_json),
      ...(runColumns.has('graph_snapshot_json') && row.graph_snapshot_json !== null
        ? { graphSnapshot: parseJsonColumn(row.graph_snapshot_json) }
        : {}),
      ...(runColumns.has('retry_mode') && row.retry_mode !== null ? { retryMode: row.retry_mode } : {}),
      ...(runColumns.has('retry_source_run_id') && row.retry_source_run_id !== null
        ? { retrySourceRunId: row.retry_source_run_id }
        : {}),
      submittedBy: row.submitted_by,
      expectedNodeRevision: Number(row.expected_node_revision),
      artifactIds,
      ...(binding
        ? {
            providerBinding: {
              provider: binding.provider,
              accountScope: binding.account_scope,
              providerTaskId: binding.provider_task_id,
              boundAt: binding.bound_at,
            },
          }
        : {}),
      ...(row.error_json === null ? {} : { error: parseJsonColumn(row.error_json) }),
      ...(row.cancellation_reason === null ? {} : { cancellationReason: row.cancellation_reason }),
      ...(row.interruption_reason === null ? {} : { interruptionReason: row.interruption_reason }),
      ...(row.legacy_source_json === null ? {} : { legacySource: parseJsonColumn(row.legacy_source_json) }),
      ...(runColumns.has('output_summary_json') && row.output_summary_json !== null
        ? { outputSummary: parseJsonColumn(row.output_summary_json) }
        : {}),
      ...(runColumns.has('progress_json') && row.progress_json !== null
        ? { progress: parseJsonColumn(row.progress_json) }
        : {}),
      ...(runColumns.has('purpose') ? { purpose: row.purpose ?? 'generation' } : {}),
      acceptedAt: row.accepted_at,
      updatedAt: row.updated_at,
      ...(row.completed_at === null ? {} : { completedAt: row.completed_at }),
    }
  })
  const artifactRows = database
    .prepare(
      `SELECT artifacts.* FROM artifacts
       INNER JOIN generation_runs ON generation_runs.id = artifacts.run_id
       WHERE artifacts.workflow_id = ?
       ${excludesWorkflowRunSnapshots ? 'AND generation_runs.legacy_workflow_projection = 0' : ''}
       ORDER BY artifacts.id`,
    )
    .all(workflowId) as SqliteRow[]
  const artifacts = artifactRows.map((row) => {
    const linkRows = database
      .prepare('SELECT * FROM artifact_remote_links WHERE artifact_id = ? ORDER BY ordinal')
      .all(String(row.id)) as SqliteRow[]
    const locator =
      row.locator_kind === 'inline_text'
        ? { kind: row.locator_kind, text: row.locator_value }
        : row.locator_kind === 'provider_asset'
          ? { kind: row.locator_kind, assetId: row.locator_value }
          : {
              kind: row.locator_kind,
              url: row.locator_value,
              ...(row.locator_kind === 'remote_reference' && row.locator_expires_at !== null
                ? { expiresAt: row.locator_expires_at }
                : {}),
            }
    return {
      id: row.id,
      runId: row.run_id,
      workflowId: row.workflow_id,
      nodeId: row.node_id,
      mediaKind: row.media_kind,
      ...(artifactColumns.has('origin') ? { origin: row.origin ?? 'provider_generation' } : {}),
      role: row.role,
      outputIndex: Number(row.output_index),
      isPrimary: Number(row.is_primary) === 1,
      availability: row.availability,
      locator,
      contentIdentity: row.content_identity,
      metadata: parseJsonColumn(row.metadata_json),
      createdAt: row.created_at,
      remoteAssetLinks: linkRows.map((link) => ({
        targetKey: link.target_key,
        targetKind: link.target_kind,
        contentHash: link.content_hash,
        status: link.status,
        createState: link.create_state,
        revision: Number(link.revision),
        storage: {
          vendor: link.storage_vendor,
          accountScope: link.storage_account_scope,
          bucket: link.storage_bucket,
          objectKey: link.storage_object_key,
        },
        ...(link.remote_provider === null
          ? {}
          : {
              remoteAsset: {
                provider: link.remote_provider,
                accountScope: link.remote_account_scope,
                groupId: Number(link.remote_group_id),
                assetId: link.remote_asset_id,
              },
            }),
        ...(link.public_url === null ? {} : { publicUrl: link.public_url }),
        ...(link.lease_owner === null ? {} : { lease: { owner: link.lease_owner, expiresAt: link.lease_expires_at } }),
        ...(link.cleanup_policy === null
          ? {}
          : {
              cleanup: {
                policy: link.cleanup_policy,
                status: link.cleanup_status,
                ...(link.cleanup_error_code === null ? {} : { errorCode: link.cleanup_error_code }),
              },
            }),
        ...(link.error_code === null ? {} : { errorCode: link.error_code }),
        ...(link.retryable === null ? {} : { retryable: Number(link.retryable) === 1 }),
        updatedAt: link.updated_at,
      })),
      ...(Number(row.legacy_projection) === 1 ? { legacyProjection: true } : {}),
    }
  })
  const selections = (
    database
      .prepare('SELECT * FROM selections WHERE workflow_id = ? ORDER BY selection_id')
      .all(workflowId) as SqliteRow[]
  ).map((row) => ({
    id: row.selection_id,
    workflowId: row.workflow_id,
    nodeId: row.node_id,
    policy: row.policy,
    availability: row.availability,
    revision: Number(row.revision),
    hasNewerVersion: Number(row.has_newer_version) === 1,
    ...(row.run_id === null ? {} : { runId: row.run_id }),
    ...(row.artifact_id === null ? {} : { artifactId: row.artifact_id }),
    ...(row.submission_sequence === null ? {} : { submissionSequence: Number(row.submission_sequence) }),
    ...(row.accepted_at === null ? {} : { acceptedAt: row.accepted_at }),
    updatedAt: row.updated_at,
  }))
  const events = (
    database
      .prepare('SELECT * FROM run_events WHERE workflow_id = ? ORDER BY workflow_sequence')
      .all(workflowId) as SqliteRow[]
  ).map((row) => ({
    eventId: row.event_id,
    workflowId: row.workflow_id,
    nodeId: row.node_id,
    runId: row.run_id,
    workflowSequence: Number(row.workflow_sequence),
    runSequence: Number(row.run_sequence),
    type: row.type,
    revision: Number(row.revision),
    occurredAt: row.occurred_at,
    correlationId: row.correlation_id,
    payload: parseJsonColumn(row.payload_json),
    persistedAt: row.persisted_at,
  }))
  const claims = (
    database
      .prepare(
        `SELECT command_claims.* FROM command_claims
         INNER JOIN generation_runs ON generation_runs.id = command_claims.run_id
         WHERE command_claims.workflow_id = ?
         ${excludesWorkflowRunSnapshots ? 'AND generation_runs.legacy_workflow_projection = 0' : ''}
         ORDER BY command_claims.command_id`,
      )
      .all(workflowId) as SqliteRow[]
  ).map((row) => ({
    commandId: row.command_id,
    fingerprint: row.fingerprint,
    runId: row.run_id,
    claimedAt: row.claimed_at,
  }))
  const leases = (
    database
      .prepare('SELECT * FROM execution_leases WHERE workflow_id = ? ORDER BY run_id')
      .all(workflowId) as SqliteRow[]
  ).map((row) => ({
    runId: row.run_id,
    workflowId: row.workflow_id,
    ownerId: row.owner_id,
    acquiredAt: row.acquired_at,
    renewedAt: row.renewed_at,
    expiresAt: row.expires_at,
    fencingToken: Number(row.fencing_token),
    ...(row.released_at === null ? {} : { releasedAt: row.released_at }),
  }))
  const providerTaskRoutingSnapshots = (
    database
      .prepare(
        'SELECT run_id, snapshot_json FROM provider_task_routing_snapshots WHERE workflow_id = ? ORDER BY run_id',
      )
      .all(workflowId) as SqliteRow[]
  ).map((row) => ({
    runId: row.run_id,
    snapshot: parseJsonColumn(row.snapshot_json),
  }))
  return { version: 3, runs, artifacts, selections, events, claims, leases, providerTaskRoutingSnapshots }
}

export const verifiedMigrationRun = async (
  database: DatabaseSync,
  backup: PreparedLegacyBackup,
  allowedStates: readonly string[],
): Promise<Readonly<{ row: SqliteRow; report: LegacyMigrationReport }>> => {
  const row = database.prepare('SELECT * FROM migration_runs WHERE migration_id = ?').get(backup.migrationId) as
    | SqliteRow
    | undefined
  if (
    !row ||
    !allowedStates.includes(String(row.state)) ||
    row.source_root_fingerprint !== backup.manifest.sourceRootFingerprint ||
    row.backup_root !== backup.backupRoot ||
    row.manifest_sha256 !== backup.manifestSha256 ||
    Number(row.target_schema_version) !== backup.manifest.targetSchemaVersion ||
    typeof row.report_path !== 'string' ||
    typeof row.report_sha256 !== 'string'
  ) {
    throw new Error('Generation migration journal is not eligible for shadow read or cutover.')
  }
  const reportInfo = await lstat(row.report_path)
  if (!reportInfo.isFile() || reportInfo.isSymbolicLink()) {
    throw new Error('Generation migration report must be a regular file.')
  }
  const reportContents = await readFile(row.report_path, 'utf8')
  if (sha256(reportContents) !== row.report_sha256) {
    throw new Error('Generation migration report hash does not match its journal.')
  }
  const report = JSON.parse(reportContents) as LegacyMigrationReport
  if (
    report.format !== 'hoodmagic-generation-migration-report-v1' ||
    report.migrationId !== backup.migrationId ||
    report.targetSchemaVersion !== backup.manifest.targetSchemaVersion ||
    report.sourceRootFingerprint !== backup.manifest.sourceRootFingerprint ||
    report.manifestSha256 !== backup.manifestSha256 ||
    report.failedWorkflows !== 0 ||
    report.quarantinedWorkflows !== 0
  ) {
    throw new Error('Generation migration report contains failed, quarantined, or inconsistent workflows.')
  }
  const journals = database
    .prepare(
      `SELECT workflow_id, source_relative_path, source_sha256, source_bytes, state
       FROM migration_workflow_journal WHERE migration_id = ? ORDER BY workflow_id`,
    )
    .all(backup.migrationId) as SqliteRow[]
  if (journals.length !== backup.manifest.entries.length || journals.some((journal) => journal.state !== 'verified')) {
    throw new Error('Generation migration workflow journals are not all verified.')
  }
  const expectedByWorkflow = new Map(
    backup.manifest.entries.map((entry) => [workflowIdFromRelativePath(entry.relativePath), entry]),
  )
  for (const journal of journals) {
    const entry = expectedByWorkflow.get(String(journal.workflow_id))
    if (
      !entry ||
      journal.source_relative_path !== entry.relativePath ||
      journal.source_sha256 !== entry.sha256 ||
      Number(journal.source_bytes) !== entry.bytes
    ) {
      throw new Error('Generation migration workflow journal identity is inconsistent.')
    }
  }
  return { row, report }
}

export const compareLegacyBackupWithSqlite = async (input: {
  database: DatabaseSync
  backup: PreparedLegacyBackup
  legacySourceRoot: string
  resolveControlledArtifactPath?: ControlledArtifactPathResolver
}): Promise<readonly ShadowReadComparison[]> => {
  await assertPreparedBackupIdentity(input.backup)
  assertDatabaseMigrationIdentity(input.database, input.backup.manifest.targetSchemaVersion)
  const migration = await verifiedMigrationRun(input.database, input.backup, ['verifying', 'shadowing', 'rolled_back'])
  const legacySourceRoot = resolve(input.legacySourceRoot)
  const liveEntries = await scanLegacySource(legacySourceRoot)
  const liveByPath = new Map(liveEntries.map((entry) => [entry.relativePath, entry]))
  const comparisons: ShadowReadComparison[] = []
  for (const entry of input.backup.manifest.entries) {
    const workflowId = workflowIdFromRelativePath(entry.relativePath)
    const livePath = resolve(legacySourceRoot, entry.relativePath)
    assertInside(legacySourceRoot, livePath, 'Live legacy source')
    const liveSource = liveByPath.get(entry.relativePath)
    if (!liveSource) {
      comparisons.push({
        workflowId,
        matches: false,
        diagnosticCode: 'legacy_removed_after_backup',
      })
      continue
    }
    if (liveSource.sha256 !== entry.sha256 || liveSource.bytes !== entry.bytes) {
      comparisons.push({
        workflowId,
        matches: false,
        liveSourceSha256: liveSource.sha256,
        diagnosticCode: 'legacy_changed_after_backup',
      })
      continue
    }
    const journal = journalRow(input.database, input.backup.migrationId, workflowId)
    if (journal?.state === 'quarantined') {
      comparisons.push({
        workflowId,
        matches: false,
        liveSourceSha256: liveSource.sha256,
        diagnosticCode: String(journal.error_code),
      })
      continue
    }
    const legacy = parseGenerationState(JSON.parse(await readFile(livePath, 'utf8')) as unknown)
    const sqlite = parseGenerationState(sqliteWorkflowProjection(input.database, workflowId))
    const artifactFailures = await verifyControlledArtifacts(legacy, input.resolveControlledArtifactPath)
    if (artifactFailures.length > 0) {
      comparisons.push({
        workflowId,
        matches: false,
        liveSourceSha256: liveSource.sha256,
        diagnosticCode: artifactFailures[0]?.diagnosticCode ?? 'controlled_artifact_invalid',
      })
      continue
    }
    const legacyInvariantSha256 = stateInvariantSha256(legacy)
    const sqliteInvariantSha256 = stateInvariantSha256(sqlite)
    comparisons.push({
      workflowId,
      matches: legacyInvariantSha256 === sqliteInvariantSha256,
      liveSourceSha256: liveSource.sha256,
      legacyInvariantSha256,
      sqliteInvariantSha256,
      ...(legacyInvariantSha256 === sqliteInvariantSha256 ? {} : { diagnosticCode: 'shadow_read_mismatch' }),
    })
  }
  const backupPaths = new Set(input.backup.manifest.entries.map((entry) => entry.relativePath))
  for (const entry of liveEntries) {
    if (backupPaths.has(entry.relativePath)) continue
    comparisons.push({
      workflowId: workflowIdFromRelativePath(entry.relativePath),
      matches: false,
      liveSourceSha256: entry.sha256,
      diagnosticCode: 'legacy_added_after_backup',
    })
  }
  const now = new Date().toISOString()
  if (comparisons.every((comparison) => comparison.matches)) {
    const currentState = String(migration.row.state)
    if (currentState === 'verifying' || currentState === 'rolled_back') {
      const result = input.database
        .prepare("UPDATE migration_runs SET state = 'shadowing', updated_at = ? WHERE migration_id = ? AND state = ?")
        .run(now, input.backup.migrationId, currentState)
      if (Number(result.changes) !== 1) {
        throw new Error('Generation migration shadow transition lost its state CAS.')
      }
    }
  }
  return Object.freeze(comparisons)
}
