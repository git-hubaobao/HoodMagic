import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'
import { createControlledGenerationArtifactPathResolver } from './ControlledGenerationArtifactPathResolver'
import type {
  GenerationStorageBootstrapWorkerData,
  GenerationStorageBootstrapWorkerResponse,
} from './GenerationStorageBootstrapProtocol'
import { generationStoragePaths } from './GenerationStoragePaths'
import { readGenerationStorePointer } from './GenerationStoragePointer'
import {
  activateSqliteGenerationCutover,
  compareLegacyBackupWithSqlite,
  loadLegacyMigrationResult,
  loadPreparedLegacyBackup,
  migrateLegacyGenerationBackup,
  prepareLegacyGenerationBackup,
  reactivateSqliteGenerationCutover,
  rollbackSqliteGenerationCutover,
} from './migration/LegacyGenerationMigration'
import {
  assertLegacyWorkflowRunMigrationAccepted,
  migrateLegacyWorkflowRuns,
} from './migration/LegacyWorkflowRunMigration'
import { GENERATION_DATABASE_SCHEMA_VERSION, openGenerationDatabase } from './SqliteGenerationSchema'

if (!parentPort) throw new Error('The generation storage bootstrap worker requires a parent message port.')
const workerParentPort = parentPort

const bootstrap = async (dataDirectory: string, operation: GenerationStorageBootstrapWorkerData['operation']) => {
  const paths = generationStoragePaths(dataDirectory)
  const resolveControlledArtifactPath = createControlledGenerationArtifactPathResolver(paths.dataDirectory)
  await Promise.all([
    mkdir(paths.legacySourceRoot, { recursive: true }),
    mkdir(paths.legacyWorkflowRunsSourceRoot, { recursive: true }),
    mkdir(paths.storageRoot, { recursive: true }),
    mkdir(paths.backupParent, { recursive: true }),
    mkdir(paths.migrationRoot, { recursive: true }),
  ])
  const existing = await readGenerationStorePointer(paths)
  if (existing) {
    const databasePath = existing.store === 'sqlite' ? existing.databasePath : existing.sqliteProjection.databasePath
    const database = new DatabaseSync(databasePath)
    try {
      openGenerationDatabase(database)
      const databaseInfo = await stat(databasePath)
      if (!databaseInfo.isFile()) throw new Error('Generation database pointer does not target a file.')
      if (operation === 'activate') {
        assertLegacyWorkflowRunMigrationAccepted(
          await migrateLegacyWorkflowRuns({
            database,
            sourceRoot: paths.legacyWorkflowRunsSourceRoot,
            backupParent: paths.backupParent,
            migrationRoot: join(paths.migrationRoot, 'workflow-runs'),
            targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
          }),
        )
        if (existing.store === 'sqlite') return existing
        return await reactivateSqliteGenerationCutover({
          database,
          pointerPath: paths.pointerPath,
          migrationId: existing.migrationId,
          withLegacyWriteBarrier: async (activate) => activate(),
        })
      }
      if (existing.store === 'legacy_with_sqlite_projection') return existing
      const row = database
        .prepare('SELECT report_path, report_sha256 FROM migration_runs WHERE migration_id = ?')
        .get(existing.migrationId) as Readonly<{ report_path: string; report_sha256: string }> | undefined
      if (!row) throw new Error('Generation migration journal is missing rollback evidence.')
      const backup = await loadPreparedLegacyBackup(existing.backupRoot)
      const migration = await loadLegacyMigrationResult(row.report_path, row.report_sha256)
      return await rollbackSqliteGenerationCutover({
        database,
        databasePath,
        pointerPath: paths.pointerPath,
        backup,
        migration,
        withSqliteWriteBarrier: async (rollback) => rollback(),
      })
    } finally {
      database.close()
    }
  }

  if (operation === 'rollback') {
    throw new Error('Generation storage cannot enter rollback mode before SQLite cutover.')
  }

  const database = new DatabaseSync(paths.databasePath)
  try {
    openGenerationDatabase(database)
    const backup = await prepareLegacyGenerationBackup({
      sourceRoot: paths.legacySourceRoot,
      backupParent: paths.backupParent,
      targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
    })
    const migration = await migrateLegacyGenerationBackup({
      database,
      backup,
      migrationRoot: paths.migrationRoot,
      resolveControlledArtifactPath,
    })
    assertLegacyWorkflowRunMigrationAccepted(
      await migrateLegacyWorkflowRuns({
        database,
        sourceRoot: paths.legacyWorkflowRunsSourceRoot,
        backupParent: paths.backupParent,
        migrationRoot: join(paths.migrationRoot, 'workflow-runs'),
        targetSchemaVersion: GENERATION_DATABASE_SCHEMA_VERSION,
      }),
    )
    const comparisons = await compareLegacyBackupWithSqlite({
      database,
      backup,
      legacySourceRoot: paths.legacySourceRoot,
      resolveControlledArtifactPath,
    })
    return await activateSqliteGenerationCutover({
      database,
      databasePath: paths.databasePath,
      pointerPath: paths.pointerPath,
      legacySourceRoot: paths.legacySourceRoot,
      backup,
      migration,
      comparisons,
      resolveControlledArtifactPath,
      withLegacyWriteBarrier: async (operation) => operation(),
    })
  } finally {
    database.close()
  }
}

const data = workerData as GenerationStorageBootstrapWorkerData
void bootstrap(data.dataDirectory, data.operation).then(
  (pointer) =>
    workerParentPort.postMessage({
      kind: 'ready',
      pointer,
    } satisfies GenerationStorageBootstrapWorkerResponse),
  (error: unknown) => {
    const failure = error instanceof Error ? error : new Error(String(error))
    workerParentPort.postMessage({
      kind: 'failed',
      error: {
        name: failure.name,
        message: failure.message,
        ...(failure.stack ? { stack: failure.stack } : {}),
      },
    } satisfies GenerationStorageBootstrapWorkerResponse)
  },
)
