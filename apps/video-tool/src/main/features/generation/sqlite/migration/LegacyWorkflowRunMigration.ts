import { chmod, lstat, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  addCounts,
  assertDatabaseMigrationIdentity,
  assertInside,
  atomicWriteUtf8,
  emptyCounts,
  ensurePrivateDirectory,
  hashFile,
  type SqliteRow,
  sha256,
  transaction,
  type WorkflowMigrationCounts,
  type WorkflowMigrationResult,
} from './LegacyMigrationBackup'
import { migrationErrorCode, recordQuarantine } from './LegacyMigrationQuarantine'
import { insertWorkflowState } from './LegacyMigrationSqliteImport'
import { type PreparedLegacyWorkflowRunBackup, prepareLegacyWorkflowRunBackup } from './LegacyWorkflowRunBackup'
import {
  insertLegacyWorkflowRunMigration,
  legacyWorkflowRunJournalCounts,
  prepareLegacyWorkflowRunJournal,
  updateLegacyWorkflowRunJournal,
} from './LegacyWorkflowRunMigrationJournal'
import {
  groupLegacyWorkflowRunEntries,
  type LegacyWorkflowRunEntryGroup,
  legacyWorkflowRunJournalSource,
  materializeLegacyWorkflowRunQuarantines,
  prepareLegacyWorkflowRunImport,
  verifyImportedLegacyWorkflowRunSnapshot,
} from './LegacyWorkflowRunMigrationRecords'

export type LegacyWorkflowRunMigrationReport = Readonly<{
  format: 'hoodmagic-workflow-run-migration-report-v1'
  migrationId: string
  targetSchemaVersion: number
  sourceRootFingerprint: string
  manifestSha256: string
  startedAt: string
  completedAt: string
  workflows: readonly WorkflowMigrationResult[]
  totals: WorkflowMigrationCounts
  quarantinedWorkflows: number
  failedWorkflows: number
}>

export type LegacyWorkflowRunMigrationResult = Readonly<{
  report: LegacyWorkflowRunMigrationReport
  reportPath: string
  reportSha256: string
}>

const knownWorkflowResult = (group: LegacyWorkflowRunEntryGroup, row: SqliteRow): WorkflowMigrationResult =>
  Object.freeze({
    workflowId: group.workflowId,
    sourceRelativePath: legacyWorkflowRunJournalSource(group).relativePath,
    state: row.state === 'quarantined' ? 'quarantined' : 'verified',
    counts: legacyWorkflowRunJournalCounts(row),
    ...(typeof row.error_code === 'string' && row.error_code ? { diagnosticCode: row.error_code } : {}),
  })

const migrateWorkflowGroup = async (input: {
  database: DatabaseSync
  backup: PreparedLegacyWorkflowRunBackup
  group: LegacyWorkflowRunEntryGroup
  quarantineRoot: string
  now: () => string
}): Promise<WorkflowMigrationResult> => {
  const startedAt = input.now()
  const existing = prepareLegacyWorkflowRunJournal(input.database, input.backup, input.group, startedAt)
  if (existing.state === 'verified' || existing.state === 'quarantined') {
    return knownWorkflowResult(input.group, existing)
  }

  const prepared = await prepareLegacyWorkflowRunImport({
    database: input.database,
    backup: input.backup,
    group: input.group,
  })
  const quarantinedFiles = await materializeLegacyWorkflowRunQuarantines({
    workflowId: input.group.workflowId,
    quarantineRoot: input.quarantineRoot,
    quarantines: prepared.quarantines,
    now: input.now,
  })
  try {
    transaction(input.database, () => {
      updateLegacyWorkflowRunJournal(
        input.database,
        input.backup.migrationId,
        input.group.workflowId,
        'importing',
        emptyCounts(),
        {},
        input.now(),
      )
      if (prepared.state.runs.length > 0) {
        insertWorkflowState(input.database, input.group.workflowId, prepared.state, {
          allowExistingWorkflow: true,
          legacyWorkflowProjection: true,
        })
      }
      verifyImportedLegacyWorkflowRunSnapshot(input.database, input.group.workflowId, prepared.state)
      const state = prepared.quarantines.length > 0 ? 'quarantined' : 'verified'
      updateLegacyWorkflowRunJournal(
        input.database,
        input.backup.migrationId,
        input.group.workflowId,
        state,
        prepared.counts,
        {
          snapshotOnly: true,
          sourceInvariantSha256: prepared.invariantSha256,
          diagnosticCodes: prepared.quarantines.map(({ record }) => record.diagnosticCode),
        },
        input.now(),
        prepared.quarantines[0]?.record.diagnosticCode,
        prepared.quarantines.length,
      )
      for (const quarantine of quarantinedFiles) {
        recordQuarantine(input.database, {
          migrationId: input.backup.migrationId,
          workflowId: input.group.workflowId,
          sourceRelativePath: quarantine.entry.relativePath,
          sourceSha256: quarantine.entry.sha256,
          record: quarantine.record,
          relativePath: quarantine.relativePath,
          sha256: quarantine.sha256,
          now: input.now(),
        })
      }
    })
  } catch (error) {
    const diagnosticCode = migrationErrorCode(error)
    updateLegacyWorkflowRunJournal(
      input.database,
      input.backup.migrationId,
      input.group.workflowId,
      'failed',
      emptyCounts(),
      { diagnosticCode, snapshotOnly: true },
      input.now(),
      diagnosticCode,
    )
    return Object.freeze({
      workflowId: input.group.workflowId,
      sourceRelativePath: legacyWorkflowRunJournalSource(input.group).relativePath,
      state: 'failed',
      counts: emptyCounts(),
      diagnosticCode,
    })
  }
  return Object.freeze({
    workflowId: input.group.workflowId,
    sourceRelativePath: legacyWorkflowRunJournalSource(input.group).relativePath,
    state: prepared.quarantines.length > 0 ? 'quarantined' : 'verified',
    counts: prepared.counts,
    invariantSha256: prepared.invariantSha256,
    ...(prepared.quarantines[0] ? { diagnosticCode: prepared.quarantines[0].record.diagnosticCode } : {}),
    ...(quarantinedFiles[0] ? { quarantineRelativePath: quarantinedFiles[0].relativePath } : {}),
    ...(quarantinedFiles.length > 0
      ? { quarantineRelativePaths: quarantinedFiles.map((quarantine) => quarantine.relativePath) }
      : {}),
  })
}

const readCompletedMigration = async (
  row: SqliteRow,
  backup: PreparedLegacyWorkflowRunBackup,
  reportsRoot: string,
): Promise<LegacyWorkflowRunMigrationResult | undefined> => {
  if (row.state !== 'ready') return undefined
  if (typeof row.report_path !== 'string' || typeof row.report_sha256 !== 'string') {
    throw new Error('Completed legacy workflow-runs migration is missing its report evidence.')
  }
  const reportPath = resolve(row.report_path)
  assertInside(reportsRoot, reportPath, 'Completed legacy workflow-runs report')
  if (reportPath !== join(reportsRoot, `${backup.migrationId}.json`)) {
    throw new Error('Completed legacy workflow-runs migration report path conflicts with its identity.')
  }
  const reportInfo = await lstat(reportPath)
  if (!reportInfo.isFile() || reportInfo.isSymbolicLink()) {
    throw new Error('Completed legacy workflow-runs migration report must be a regular file.')
  }
  const contents = await readFile(reportPath, 'utf8')
  if (sha256(contents) !== row.report_sha256) {
    throw new Error('Completed legacy workflow-runs migration report hash no longer matches its journal.')
  }
  const report = JSON.parse(contents) as LegacyWorkflowRunMigrationReport
  if (
    report.format !== 'hoodmagic-workflow-run-migration-report-v1' ||
    report.migrationId !== backup.migrationId ||
    report.targetSchemaVersion !== backup.manifest.targetSchemaVersion ||
    report.sourceRootFingerprint !== backup.manifest.sourceRootFingerprint ||
    report.manifestSha256 !== backup.manifestSha256 ||
    report.quarantinedWorkflows !== 0 ||
    report.failedWorkflows !== 0
  ) {
    throw new Error('Completed legacy workflow-runs migration report identity conflicts with its journal.')
  }
  return Object.freeze({ report, reportPath, reportSha256: row.report_sha256 })
}

export const migrateLegacyWorkflowRunBackup = async (input: {
  database: DatabaseSync
  backup: PreparedLegacyWorkflowRunBackup
  migrationRoot: string
  now?: () => string
}): Promise<LegacyWorkflowRunMigrationResult> => {
  assertDatabaseMigrationIdentity(input.database, input.backup.manifest.targetSchemaVersion)
  const migrationRoot = resolve(input.migrationRoot)
  const quarantineRoot = join(migrationRoot, 'quarantine', input.backup.migrationId)
  const reportsRoot = join(migrationRoot, 'reports')
  assertInside(migrationRoot, quarantineRoot, 'Legacy workflow-runs quarantine directory')
  assertInside(migrationRoot, reportsRoot, 'Legacy workflow-runs reports directory')
  await ensurePrivateDirectory(migrationRoot)
  await ensurePrivateDirectory(join(migrationRoot, 'quarantine'))
  await ensurePrivateDirectory(quarantineRoot)
  await ensurePrivateDirectory(reportsRoot)
  const clock = input.now ?? (() => new Date().toISOString())
  const startedAt = clock()
  const migrationJournal = insertLegacyWorkflowRunMigration(input.database, input.backup, startedAt)
  const completed = await readCompletedMigration(migrationJournal, input.backup, reportsRoot)
  if (completed) return completed
  input.database
    .prepare("UPDATE migration_runs SET state = 'importing', updated_at = ? WHERE migration_id = ?")
    .run(startedAt, input.backup.migrationId)
  const workflows: WorkflowMigrationResult[] = []
  for (const group of groupLegacyWorkflowRunEntries(input.backup.manifest.entries)) {
    workflows.push(
      await migrateWorkflowGroup({
        database: input.database,
        backup: input.backup,
        group,
        quarantineRoot,
        now: clock,
      }),
    )
  }
  const completedAt = clock()
  const report: LegacyWorkflowRunMigrationReport = Object.freeze({
    format: 'hoodmagic-workflow-run-migration-report-v1',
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
  })
  const reportPath = join(reportsRoot, `${input.backup.migrationId}.json`)
  assertInside(reportsRoot, reportPath, 'Legacy workflow-runs report')
  await atomicWriteUtf8(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  await chmod(reportPath, 0o600)
  const reportSha256 = (await hashFile(reportPath)).sha256
  const finalState = report.failedWorkflows > 0 || report.quarantinedWorkflows > 0 ? 'failed' : 'ready'
  input.database
    .prepare(
      `UPDATE migration_runs SET state = ?, report_path = ?, report_sha256 = ?,
       updated_at = ?, completed_at = ? WHERE migration_id = ?`,
    )
    .run(finalState, reportPath, reportSha256, completedAt, completedAt, input.backup.migrationId)
  return Object.freeze({ report, reportPath, reportSha256 })
}

export const migrateLegacyWorkflowRuns = async (input: {
  database: DatabaseSync
  sourceRoot: string
  backupParent: string
  migrationRoot: string
  targetSchemaVersion: number
  now?: () => string
}): Promise<LegacyWorkflowRunMigrationResult | undefined> => {
  const backup = await prepareLegacyWorkflowRunBackup({
    sourceRoot: input.sourceRoot,
    backupParent: input.backupParent,
    targetSchemaVersion: input.targetSchemaVersion,
    ...(input.now ? { now: input.now } : {}),
  })
  if (!backup) return undefined
  return migrateLegacyWorkflowRunBackup({
    database: input.database,
    backup,
    migrationRoot: input.migrationRoot,
    ...(input.now ? { now: input.now } : {}),
  })
}

export const assertLegacyWorkflowRunMigrationAccepted = (
  migration: LegacyWorkflowRunMigrationResult | undefined,
): void => {
  if (!migration) return
  if (migration.report.failedWorkflows > 0 || migration.report.quarantinedWorkflows > 0) {
    throw new Error('SQLite activation is blocked by failed or quarantined legacy workflow-runs records.')
  }
}
