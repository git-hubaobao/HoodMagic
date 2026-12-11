import { existsSync } from 'node:fs'
import { chmod, lstat, readFile, rename, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { atomicWriteJson } from '../../../../persistence/atomicJson'
import {
  assertDatabaseMigrationIdentity,
  assertInside,
  assertPreparedBackupIdentity,
  assertSafeMigrationId,
  type ControlledArtifactPathResolver,
  ensurePrivateDirectory,
  type GenerationStoreCutoverPointer,
  type GenerationStorePointer,
  type GenerationStoreRollbackPointer,
  hashFile,
  type LegacyMigrationResult,
  MIGRATION_ID_PATTERN,
  type PreparedLegacyBackup,
  type ShadowReadComparison,
  type SqliteRow,
  stableJson,
  transaction,
  workflowIdFromRelativePath,
} from './LegacyMigrationBackup'
import { compareLegacyBackupWithSqlite, verifiedMigrationRun } from './LegacyMigrationShadow'

const pendingPointerPathFor = (pointerPath: string, migrationId: string): string => {
  assertSafeMigrationId(migrationId)
  const path = join(dirname(pointerPath), `.${basename(pointerPath)}.${migrationId}.pending`)
  assertInside(dirname(pointerPath), path, 'Generation store pending pointer')
  return path
}

const readPointerFile = async (path: string): Promise<GenerationStorePointer | undefined> => {
  if (!existsSync(path)) return undefined
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error('Generation store pointer must be a regular file.')
  }
  const value = JSON.parse(await readFile(path, 'utf8')) as GenerationStorePointer
  if (
    value.format !== 'hoodmagic-generation-store-pointer-v1' ||
    !MIGRATION_ID_PATTERN.test(value.migrationId) ||
    (value.store !== 'sqlite' && value.store !== 'legacy_with_sqlite_projection')
  ) {
    throw new Error('Generation store pointer schema is invalid.')
  }
  return value
}

const pointerMatchesMigrationRow = (pointer: GenerationStorePointer, row: SqliteRow): boolean => {
  if (
    pointer.migrationId !== row.migration_id ||
    pointer.backupRoot !== row.backup_root ||
    pointer.manifestSha256 !== row.manifest_sha256 ||
    pointer.reportSha256 !== row.report_sha256
  ) {
    return false
  }
  return pointer.store === 'sqlite'
    ? row.state === 'ready' && pointer.targetSchemaVersion === Number(row.target_schema_version)
    : row.state === 'rolled_back' &&
        pointer.sqliteProjection.targetSchemaVersion === Number(row.target_schema_version) &&
        pointer.sqliteProjection.readOnly
}

const publishPendingPointer = async (pendingPath: string, pointerPath: string): Promise<void> => {
  await rename(pendingPath, pointerPath)
  await chmod(pointerPath, 0o600)
}

export const recoverGenerationStorePointer = async (input: {
  database: DatabaseSync
  pointerPath: string
  migrationId: string
}): Promise<GenerationStorePointer | undefined> => {
  assertSafeMigrationId(input.migrationId)
  const pointerPath = resolve(input.pointerPath)
  const pendingPath = pendingPointerPathFor(pointerPath, input.migrationId)
  const row = input.database.prepare('SELECT * FROM migration_runs WHERE migration_id = ?').get(input.migrationId) as
    | SqliteRow
    | undefined
  if (!row) throw new Error('Generation store pointer recovery journal is missing.')
  const active = await readPointerFile(pointerPath)
  if (active && pointerMatchesMigrationRow(active, row)) {
    await unlink(pendingPath).catch(() => undefined)
    return active
  }
  if (row.state !== 'ready' && row.state !== 'rolled_back') return undefined
  const pending = await readPointerFile(pendingPath)
  if (!pending || !pointerMatchesMigrationRow(pending, row)) {
    throw new Error('Generation store pointer publication is incomplete and cannot be recovered.')
  }
  await publishPendingPointer(pendingPath, pointerPath)
  return pending
}

export const activateSqliteGenerationCutover = async (input: {
  database: DatabaseSync
  databasePath: string
  pointerPath: string
  legacySourceRoot: string
  backup: PreparedLegacyBackup
  migration: LegacyMigrationResult
  comparisons: readonly ShadowReadComparison[]
  resolveControlledArtifactPath?: ControlledArtifactPathResolver
  withLegacyWriteBarrier?: (
    operation: () => Promise<GenerationStoreCutoverPointer>,
  ) => Promise<GenerationStoreCutoverPointer>
  now?: () => string
}): Promise<GenerationStoreCutoverPointer> => {
  await assertPreparedBackupIdentity(input.backup)
  assertDatabaseMigrationIdentity(input.database, input.backup.manifest.targetSchemaVersion)
  if (input.migration.report.migrationId !== input.backup.migrationId) {
    throw new Error('Migration report does not belong to the prepared backup.')
  }
  if (input.migration.report.failedWorkflows !== 0 || input.migration.report.quarantinedWorkflows !== 0) {
    throw new Error('SQLite generation cutover is blocked by failed or quarantined migration records.')
  }
  const actualReport = await hashFile(input.migration.reportPath)
  if (actualReport.sha256 !== input.migration.reportSha256) {
    throw new Error('SQLite generation cutover report hash changed after verification.')
  }
  const expectedWorkflowIds = input.backup.manifest.entries.map((entry) =>
    workflowIdFromRelativePath(entry.relativePath),
  )
  const comparisonWorkflowIds = input.comparisons.map((comparison) => comparison.workflowId)
  if (new Set(comparisonWorkflowIds).size !== comparisonWorkflowIds.length) {
    throw new Error('SQLite generation cutover comparisons contain a duplicate workflow.')
  }
  const mismatch = input.comparisons.find((comparison) => !comparison.matches)
  if (mismatch) {
    throw new Error(`SQLite generation cutover blocked by ${mismatch.workflowId}: ${mismatch.diagnosticCode}.`)
  }
  if (stableJson([...comparisonWorkflowIds].sort()) !== stableJson([...expectedWorkflowIds].sort())) {
    throw new Error('SQLite generation cutover comparisons do not cover the exact legacy workflow set.')
  }
  const databasePath = resolve(input.databasePath)
  const databaseInfo = await stat(databasePath)
  if (!databaseInfo.isFile()) throw new Error('SQLite generation database path is not a file.')
  const pointerPath = resolve(input.pointerPath)
  const existing = await recoverGenerationStorePointer({
    database: input.database,
    pointerPath,
    migrationId: input.backup.migrationId,
  })
  if (existing?.store === 'sqlite') return existing
  if (!input.withLegacyWriteBarrier) {
    throw new Error('SQLite generation cutover requires a legacy write barrier.')
  }
  return input.withLegacyWriteBarrier(async () => {
    const currentComparisons = await compareLegacyBackupWithSqlite({
      database: input.database,
      backup: input.backup,
      legacySourceRoot: input.legacySourceRoot,
      ...(input.resolveControlledArtifactPath
        ? { resolveControlledArtifactPath: input.resolveControlledArtifactPath }
        : {}),
    })
    const currentMismatch = currentComparisons.find((comparison) => !comparison.matches)
    if (currentMismatch) {
      throw new Error(
        `SQLite generation cutover blocked by ${currentMismatch.workflowId}: ${currentMismatch.diagnosticCode}.`,
      )
    }
    const verified = await verifiedMigrationRun(input.database, input.backup, ['shadowing'])
    if (verified.row.report_sha256 !== input.migration.reportSha256) {
      throw new Error('SQLite generation cutover journal report does not match the requested migration.')
    }
    const integrity = input.database.prepare('PRAGMA integrity_check').get() as SqliteRow | undefined
    if (
      !integrity ||
      Object.values(integrity)[0] !== 'ok' ||
      input.database.prepare('PRAGMA foreign_key_check').get()
    ) {
      throw new Error('SQLite generation cutover database integrity verification failed.')
    }
    const pointer: GenerationStoreCutoverPointer = {
      format: 'hoodmagic-generation-store-pointer-v1',
      store: 'sqlite',
      migrationId: input.backup.migrationId,
      databasePath,
      targetSchemaVersion: input.backup.manifest.targetSchemaVersion,
      backupRoot: input.backup.backupRoot,
      manifestSha256: input.backup.manifestSha256,
      reportSha256: input.migration.reportSha256,
      activatedAt: (input.now ?? (() => new Date().toISOString()))(),
    }
    await ensurePrivateDirectory(dirname(pointerPath))
    const pendingPointerPath = pendingPointerPathFor(pointerPath, input.backup.migrationId)
    await atomicWriteJson(pendingPointerPath, pointer)
    await chmod(pendingPointerPath, 0o600)
    transaction(input.database, () => {
      const result = input.database
        .prepare(
          `UPDATE migration_runs SET state = 'ready', cutover_pointer = ?, updated_at = ?, completed_at = ?
           WHERE migration_id = ? AND state = 'shadowing'`,
        )
        .run(pointerPath, pointer.activatedAt, pointer.activatedAt, input.backup.migrationId)
      if (Number(result.changes) !== 1) {
        throw new Error('SQLite generation cutover lost its journal state CAS.')
      }
    })
    await publishPendingPointer(pendingPointerPath, pointerPath)
    return pointer
  })
}

export const reactivateSqliteGenerationCutover = async (input: {
  database: DatabaseSync
  pointerPath: string
  migrationId: string
  withLegacyWriteBarrier?: (
    operation: () => Promise<GenerationStoreCutoverPointer>,
  ) => Promise<GenerationStoreCutoverPointer>
  now?: () => string
}): Promise<GenerationStoreCutoverPointer> => {
  const recovered = await recoverGenerationStorePointer({
    database: input.database,
    pointerPath: input.pointerPath,
    migrationId: input.migrationId,
  })
  if (recovered?.store === 'sqlite') return recovered
  if (!recovered || !input.withLegacyWriteBarrier) {
    throw new Error('SQLite generation reactivation requires a verified rollback pointer and legacy write barrier.')
  }
  return input.withLegacyWriteBarrier(async () => {
    const activatedAt = (input.now ?? (() => new Date().toISOString()))()
    const pointer: GenerationStoreCutoverPointer = {
      format: 'hoodmagic-generation-store-pointer-v1',
      store: 'sqlite',
      migrationId: recovered.migrationId,
      databasePath: recovered.sqliteProjection.databasePath,
      targetSchemaVersion: recovered.sqliteProjection.targetSchemaVersion,
      backupRoot: recovered.backupRoot,
      manifestSha256: recovered.manifestSha256,
      reportSha256: recovered.reportSha256,
      activatedAt,
    }
    const pointerPath = resolve(input.pointerPath)
    const pendingPath = pendingPointerPathFor(pointerPath, recovered.migrationId)
    await atomicWriteJson(pendingPath, pointer)
    await chmod(pendingPath, 0o600)
    transaction(input.database, () => {
      const result = input.database
        .prepare(
          `UPDATE migration_runs SET state = 'ready', cutover_pointer = ?, updated_at = ?
           WHERE migration_id = ? AND state = 'rolled_back'`,
        )
        .run(pointerPath, activatedAt, recovered.migrationId)
      if (Number(result.changes) !== 1) {
        throw new Error('SQLite generation reactivation lost its journal state CAS.')
      }
    })
    await publishPendingPointer(pendingPath, pointerPath)
    return pointer
  })
}

export const rollbackSqliteGenerationCutover = async (input: {
  database: DatabaseSync
  databasePath: string
  pointerPath: string
  backup: PreparedLegacyBackup
  migration: LegacyMigrationResult
  withSqliteWriteBarrier?: (
    operation: () => Promise<GenerationStoreRollbackPointer>,
  ) => Promise<GenerationStoreRollbackPointer>
  now?: () => string
}): Promise<GenerationStoreRollbackPointer> => {
  await assertPreparedBackupIdentity(input.backup)
  assertDatabaseMigrationIdentity(input.database, input.backup.manifest.targetSchemaVersion)
  const verified = await verifiedMigrationRun(input.database, input.backup, ['ready', 'rolled_back'])
  if (
    input.migration.report.migrationId !== input.backup.migrationId ||
    input.migration.report.failedWorkflows !== 0 ||
    input.migration.report.quarantinedWorkflows !== 0 ||
    stableJson(input.migration.report) !== stableJson(verified.report)
  ) {
    throw new Error('SQLite generation rollback report does not match the verified migration.')
  }
  const actualReport = await hashFile(input.migration.reportPath)
  if (
    actualReport.sha256 !== input.migration.reportSha256 ||
    input.migration.reportSha256 !== verified.row.report_sha256
  ) {
    throw new Error('SQLite generation rollback report hash does not match the migration journal.')
  }
  const databasePath = resolve(input.databasePath)
  const databaseInfo = await stat(databasePath)
  if (!databaseInfo.isFile()) throw new Error('SQLite generation rollback database path is not a file.')
  const pointerPath = resolve(input.pointerPath)
  const recovered = await recoverGenerationStorePointer({
    database: input.database,
    pointerPath,
    migrationId: input.backup.migrationId,
  })
  if (recovered?.store === 'legacy_with_sqlite_projection') return recovered
  if (
    recovered?.store !== 'sqlite' ||
    resolve(recovered.databasePath) !== databasePath ||
    recovered.targetSchemaVersion !== input.backup.manifest.targetSchemaVersion
  ) {
    throw new Error('SQLite generation rollback requires an active SQLite pointer.')
  }
  if (!input.withSqliteWriteBarrier) {
    throw new Error('SQLite generation rollback requires a SQLite write barrier.')
  }
  return input.withSqliteWriteBarrier(async () => {
    const rolledBackAt = (input.now ?? (() => new Date().toISOString()))()
    const pointer: GenerationStoreRollbackPointer = {
      format: 'hoodmagic-generation-store-pointer-v1',
      store: 'legacy_with_sqlite_projection',
      migrationId: input.backup.migrationId,
      legacySourceRoot: join(input.backup.backupRoot, 'generation-v2'),
      backupRoot: input.backup.backupRoot,
      manifestSha256: input.backup.manifestSha256,
      reportSha256: input.migration.reportSha256,
      sqliteProjection: {
        databasePath,
        targetSchemaVersion: input.backup.manifest.targetSchemaVersion,
        readOnly: true,
      },
      rolledBackAt,
    }
    const pendingPath = pendingPointerPathFor(pointerPath, input.backup.migrationId)
    await atomicWriteJson(pendingPath, pointer)
    await chmod(pendingPath, 0o600)
    transaction(input.database, () => {
      const result = input.database
        .prepare(
          `UPDATE migration_runs SET state = 'rolled_back', cutover_pointer = ?, updated_at = ?
           WHERE migration_id = ? AND state = 'ready'`,
        )
        .run(pointerPath, rolledBackAt, input.backup.migrationId)
      if (Number(result.changes) !== 1) {
        throw new Error('SQLite generation rollback lost its journal state CAS.')
      }
    })
    await publishPendingPointer(pendingPath, pointerPath)
    return pointer
  })
}
