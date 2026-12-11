import { chmod, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { parseGenerationState, validateGenerationState } from '../../JsonGenerationState'
import {
  addCounts,
  assertDatabaseMigrationIdentity,
  assertInside,
  assertPreparedBackupIdentity,
  atomicWriteUtf8,
  type ControlledArtifactPathResolver,
  type DecodedLegacyWorkflow,
  emptyCounts,
  ensurePrivateDirectory,
  hashFile,
  type LegacyBackupEntry,
  type LegacyMigrationReport,
  type LegacyMigrationResult,
  type PreparedLegacyBackup,
  type SqliteRow,
  sha256,
  transaction,
  type WorkflowMigrationCounts,
  type WorkflowMigrationResult,
  workflowIdFromRelativePath,
} from './LegacyMigrationBackup'
import {
  candidateAsQuarantine,
  decodeLegacyWorkflow,
  legacyRecordCandidates,
  migrationErrorCode,
  objectRecord,
  quarantineRecord,
  recordQuarantine,
  recordText,
  removeLegacyRecordClosure,
  verifyControlledArtifacts,
} from './LegacyMigrationQuarantine'
import {
  insertWorkflowState,
  sqlJson,
  stateInvariantSha256,
  verifyImportedWorkflow,
  workflowCounts,
} from './LegacyMigrationSqliteImport'

export const journalRow = (database: DatabaseSync, migrationId: string, workflowId: string): SqliteRow | undefined =>
  database
    .prepare('SELECT * FROM migration_workflow_journal WHERE migration_id = ? AND workflow_id = ?')
    .get(migrationId, workflowId) as SqliteRow | undefined

const insertMigrationRun = (database: DatabaseSync, backup: PreparedLegacyBackup, now: string): SqliteRow => {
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
    throw new Error('Migration journal identity conflicts with the prepared backup.')
  }
  return row
}

const prepareWorkflowJournal = (
  database: DatabaseSync,
  backup: PreparedLegacyBackup,
  workflowId: string,
  entry: LegacyBackupEntry,
  sourceVersion: number,
  now: string,
): SqliteRow => {
  database
    .prepare(
      `INSERT INTO migration_workflow_journal(
        migration_id, workflow_id, source_relative_path, source_sha256,
        source_bytes, source_version, state, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      ON CONFLICT(migration_id, workflow_id) DO NOTHING`,
    )
    .run(backup.migrationId, workflowId, entry.relativePath, entry.sha256, entry.bytes, sourceVersion, now)
  const row = journalRow(database, backup.migrationId, workflowId)
  if (
    !row ||
    row.source_relative_path !== entry.relativePath ||
    row.source_sha256 !== entry.sha256 ||
    Number(row.source_bytes) !== entry.bytes
  ) {
    throw new Error(`Migration workflow journal conflicts with source: ${workflowId}.`)
  }
  return row
}

const updateWorkflowJournal = (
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

const readDecodedWorkflow = (raw: string): DecodedLegacyWorkflow => {
  try {
    return decodeLegacyWorkflow(raw, 'invalid_legacy_record')
  } catch (error) {
    return {
      sourceVersion: 0,
      quarantinedRecords: [
        {
          entityKind: 'workflow_state',
          recordId: 'workflow_state:decode_failure',
          ordinal: 0,
          sourceRecordSha256: sha256(raw),
          diagnosticCode: migrationErrorCode(error),
        },
      ],
    }
  }
}

const removeInvalidArtifacts = async (
  raw: string,
  decoded: DecodedLegacyWorkflow,
  resolver: ControlledArtifactPathResolver | undefined,
): Promise<DecodedLegacyWorkflow> => {
  if (!decoded.state) return decoded
  const artifactFailures = await verifyControlledArtifacts(decoded.state, resolver)
  if (artifactFailures.length === 0) return decoded
  const parsed = objectRecord(JSON.parse(raw) as unknown)
  const artifacts = parsed
    ? legacyRecordCandidates(parsed).filter((candidate) => candidate.entityKind === 'artifact')
    : []
  const failedIds = new Map(artifactFailures.map((failure) => [failure.artifactId, failure.diagnosticCode]))
  const selectedKeys = new Set(
    artifacts
      .filter((candidate) => {
        const id = recordText(candidate.value, ['id'])
        return id ? failedIds.has(id) : false
      })
      .map((candidate) => candidate.key),
  )
  if (!parsed || selectedKeys.size === 0) return decoded
  const reduced = removeLegacyRecordClosure(parsed, selectedKeys)
  try {
    return {
      state: parseGenerationState(reduced.document),
      sourceVersion: decoded.sourceVersion,
      quarantinedRecords: [
        ...decoded.quarantinedRecords,
        ...reduced.removed.map((candidate) => {
          const artifactId = candidate.entityKind === 'artifact' ? recordText(candidate.value, ['id']) : undefined
          return candidateAsQuarantine(
            candidate,
            artifactId && failedIds.has(artifactId)
              ? (failedIds.get(artifactId) ?? 'controlled_artifact_invalid')
              : 'dependent_on_quarantined_record',
          )
        }),
      ],
    }
  } catch {
    return {
      sourceVersion: decoded.sourceVersion,
      quarantinedRecords: [
        ...decoded.quarantinedRecords,
        {
          entityKind: 'workflow_state',
          recordId: 'workflow_state:artifact_verification_failed',
          ordinal: 0,
          sourceRecordSha256: sha256(raw),
          diagnosticCode: artifactFailures[0]?.diagnosticCode ?? 'controlled_artifact_invalid',
        },
      ],
    }
  }
}

export const migrateLegacyGenerationBackup = async (input: {
  database: DatabaseSync
  backup: PreparedLegacyBackup
  migrationRoot: string
  resolveControlledArtifactPath?: ControlledArtifactPathResolver
  now?: () => string
}): Promise<LegacyMigrationResult> => {
  await assertPreparedBackupIdentity(input.backup)
  assertDatabaseMigrationIdentity(input.database, input.backup.manifest.targetSchemaVersion)
  const migrationRoot = resolve(input.migrationRoot)
  const quarantineRoot = join(migrationRoot, 'quarantine', input.backup.migrationId)
  const reportsRoot = join(migrationRoot, 'reports')
  assertInside(migrationRoot, quarantineRoot, 'Migration quarantine directory')
  assertInside(migrationRoot, reportsRoot, 'Migration reports directory')
  await ensurePrivateDirectory(migrationRoot)
  await ensurePrivateDirectory(join(migrationRoot, 'quarantine'))
  await ensurePrivateDirectory(quarantineRoot)
  await ensurePrivateDirectory(reportsRoot)
  const clock = input.now ?? (() => new Date().toISOString())
  const startedAt = clock()
  const migrationJournal = insertMigrationRun(input.database, input.backup, startedAt)
  if (migrationJournal.state === 'ready' || migrationJournal.state === 'rolled_back') {
    if (typeof migrationJournal.report_path !== 'string' || typeof migrationJournal.report_sha256 !== 'string') {
      throw new Error('Completed migration journal is missing its immutable report.')
    }
    const reportContents = await readFile(migrationJournal.report_path, 'utf8')
    if (sha256(reportContents) !== migrationJournal.report_sha256) {
      throw new Error('Completed migration report hash no longer matches its journal.')
    }
    const report = JSON.parse(reportContents) as LegacyMigrationReport
    if (
      report.format !== 'hoodmagic-generation-migration-report-v1' ||
      report.migrationId !== input.backup.migrationId ||
      report.manifestSha256 !== input.backup.manifestSha256
    ) {
      throw new Error('Completed migration report identity conflicts with its journal.')
    }
    return {
      report,
      reportPath: migrationJournal.report_path,
      reportSha256: migrationJournal.report_sha256,
    }
  }
  input.database
    .prepare("UPDATE migration_runs SET state = 'importing', updated_at = ? WHERE migration_id = ?")
    .run(startedAt, input.backup.migrationId)

  const workflows: WorkflowMigrationResult[] = []
  for (const entry of input.backup.manifest.entries) {
    const workflowId = workflowIdFromRelativePath(entry.relativePath)
    const sourcePath = resolve(input.backup.backupRoot, 'generation-v2', entry.relativePath)
    assertInside(join(input.backup.backupRoot, 'generation-v2'), sourcePath, 'Legacy backup source')
    const verifiedSource = await hashFile(sourcePath)
    if (verifiedSource.sha256 !== entry.sha256 || verifiedSource.bytes !== entry.bytes) {
      throw new Error(`Legacy backup changed after preparation: ${entry.relativePath}`)
    }
    const raw = await readFile(sourcePath, 'utf8')
    const decoded = await removeInvalidArtifacts(raw, readDecodedWorkflow(raw), input.resolveControlledArtifactPath)
    const { state } = decoded
    const quarantinedRecords = [...decoded.quarantinedRecords]
    const now = clock()
    const existing = prepareWorkflowJournal(input.database, input.backup, workflowId, entry, decoded.sourceVersion, now)
    const quarantineFiles = await Promise.all(
      quarantinedRecords.map(async (record) => ({
        record,
        ...(await quarantineRecord({
          workflowId,
          sourceRelativePath: entry.relativePath,
          sourceSha256: entry.sha256,
          quarantineRoot,
          record,
          now,
        })),
      })),
    )
    if (!state) {
      transaction(input.database, () => {
        for (const quarantine of quarantineFiles) {
          recordQuarantine(input.database, {
            migrationId: input.backup.migrationId,
            workflowId,
            sourceRelativePath: entry.relativePath,
            sourceSha256: entry.sha256,
            record: quarantine.record,
            relativePath: quarantine.relativePath,
            sha256: quarantine.sha256,
            now,
          })
        }
        updateWorkflowJournal(
          input.database,
          input.backup.migrationId,
          workflowId,
          'quarantined',
          emptyCounts(),
          { diagnosticCodes: quarantinedRecords.map((record) => record.diagnosticCode) },
          now,
          quarantinedRecords[0]?.diagnosticCode ?? 'invalid_legacy_workflow',
          quarantinedRecords.length,
        )
      })
      const paths = quarantineFiles.map((quarantine) => quarantine.relativePath)
      workflows.push({
        workflowId,
        sourceRelativePath: entry.relativePath,
        state: 'quarantined',
        counts: emptyCounts(),
        diagnosticCode: quarantinedRecords[0]?.diagnosticCode ?? 'invalid_legacy_workflow',
        ...(paths[0] ? { quarantineRelativePath: paths[0] } : {}),
        quarantineRelativePaths: paths,
      })
      continue
    }

    validateGenerationState(state)
    const counts = workflowCounts(state)
    const invariantSha256 = stateInvariantSha256(state)
    try {
      if (existing.state === 'verified' || existing.state === 'quarantined') {
        verifyImportedWorkflow(input.database, workflowId, counts)
        if (JSON.parse(String(existing.invariant_report_json)).sourceSha256 !== invariantSha256) {
          throw new Error(`Verified migration journal invariant changed: ${workflowId}.`)
        }
      } else {
        const existingWorkflow = input.database.prepare('SELECT id FROM workflows WHERE id = ?').get(workflowId)
        if (existingWorkflow) {
          throw new Error(
            `Target database already contains non-verified workflow ${workflowId}; refusing destructive retry.`,
          )
        }
        transaction(input.database, () => {
          updateWorkflowJournal(
            input.database,
            input.backup.migrationId,
            workflowId,
            'importing',
            emptyCounts(),
            {},
            clock(),
          )
          insertWorkflowState(input.database, workflowId, state)
          verifyImportedWorkflow(input.database, workflowId, counts)
          updateWorkflowJournal(
            input.database,
            input.backup.migrationId,
            workflowId,
            quarantinedRecords.length > 0 ? 'quarantined' : 'verified',
            counts,
            {
              sourceSha256: invariantSha256,
              diagnosticCodes: quarantinedRecords.map((record) => record.diagnosticCode),
            },
            clock(),
            quarantinedRecords[0]?.diagnosticCode,
            quarantinedRecords.length,
          )
          for (const quarantine of quarantineFiles) {
            recordQuarantine(input.database, {
              migrationId: input.backup.migrationId,
              workflowId,
              sourceRelativePath: entry.relativePath,
              sourceSha256: entry.sha256,
              record: quarantine.record,
              relativePath: quarantine.relativePath,
              sha256: quarantine.sha256,
              now,
            })
          }
        })
      }
    } catch (error) {
      const diagnosticCode = migrationErrorCode(error)
      const failedAt = clock()
      updateWorkflowJournal(
        input.database,
        input.backup.migrationId,
        workflowId,
        'failed',
        emptyCounts(),
        { diagnosticCode },
        failedAt,
        diagnosticCode,
      )
      workflows.push({
        workflowId,
        sourceRelativePath: entry.relativePath,
        state: 'failed',
        counts: emptyCounts(),
        diagnosticCode,
      })
      continue
    }
    workflows.push({
      workflowId,
      sourceRelativePath: entry.relativePath,
      state: quarantinedRecords.length > 0 ? 'quarantined' : 'verified',
      counts,
      invariantSha256,
      ...(quarantinedRecords[0] ? { diagnosticCode: quarantinedRecords[0].diagnosticCode } : {}),
      ...(quarantineFiles[0] ? { quarantineRelativePath: quarantineFiles[0].relativePath } : {}),
      ...(quarantineFiles.length > 0
        ? {
            quarantineRelativePaths: quarantineFiles.map((quarantine) => quarantine.relativePath),
          }
        : {}),
    })
  }

  const completedAt = clock()
  const report: LegacyMigrationReport = {
    format: 'hoodmagic-generation-migration-report-v1',
    migrationId: input.backup.migrationId,
    targetSchemaVersion: input.backup.manifest.targetSchemaVersion,
    sourceRootFingerprint: input.backup.manifest.sourceRootFingerprint,
    manifestSha256: input.backup.manifestSha256,
    startedAt,
    completedAt,
    workflows: Object.freeze(workflows),
    totals: workflows.reduce((total, workflow) => addCounts(total, workflow.counts), emptyCounts()),
    quarantinedWorkflows: workflows.filter((workflow) => workflow.state === 'quarantined').length,
    failedWorkflows: workflows.filter((workflow) => workflow.state === 'failed').length,
  }
  const reportPath = join(reportsRoot, `${input.backup.migrationId}.json`)
  assertInside(reportsRoot, reportPath, 'Migration report')
  await atomicWriteUtf8(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  await chmod(reportPath, 0o600)
  const reportSha256 = (await hashFile(reportPath)).sha256
  const finalState = report.failedWorkflows > 0 ? 'failed' : 'verifying'
  input.database
    .prepare(
      `UPDATE migration_runs SET state = ?, report_path = ?, report_sha256 = ?,
       updated_at = ?, completed_at = ? WHERE migration_id = ?`,
    )
    .run(finalState, reportPath, reportSha256, completedAt, completedAt, input.backup.migrationId)
  return { report, reportPath, reportSha256 }
}
