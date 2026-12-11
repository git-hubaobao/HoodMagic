import type { WorkbenchStorePort } from '../../../workbench/WorkbenchStoreContracts'
import type { CanonicalUsageStorePort } from '../../../usage/CanonicalUsageStoreContracts'
import type { GenerationRuntimeReadModel } from '../GenerationRuntimeReadModel'
import type { GenerationStore } from '../GenerationStore'
import { JsonGenerationRuntimeReadModel } from '../JsonGenerationRuntimeReadModel'
import { JsonGenerationStore } from '../JsonGenerationStore'
import { ReadOnlyGenerationStore } from '../ReadOnlyGenerationStore'
import { RollbackGenerationRuntimeReadModel } from '../RollbackGenerationRuntimeReadModel'
import { generationStoragePaths } from './GenerationStoragePaths'
import { readGenerationStorePointer } from './GenerationStoragePointer'
import type { SqliteGenerationWorkerStore } from './SqliteGenerationWorkerStore'

export type GenerationStorageRuntime = Readonly<{
  mode: 'legacy' | 'rollback_read_only' | 'sqlite'
  writable: boolean
  store: GenerationStore
  readModel: GenerationRuntimeReadModel
  /** Present only for an active writable SQLite runtime and retained in Main. */
  maintenance?: GenerationStorageMaintenancePort
  workbenchStore?: WorkbenchStorePort
  canonicalUsageStore?: CanonicalUsageStorePort
  dispose(): Promise<void>
}>

export type GenerationStorageMaintenancePort = Pick<
  SqliteGenerationWorkerStore,
  | 'readMaintenanceSnapshot'
  | 'createBackup'
  | 'verifyDatabaseFile'
  | 'verifyActiveDatabase'
  | 'importBackup'
  | 'markArtifactOrphans'
  | 'sweepArtifactOrphans'
  | 'listControlledArtifacts'
>

const MAINTENANCE_METHODS = Object.freeze([
  'readMaintenanceSnapshot',
  'createBackup',
  'verifyDatabaseFile',
  'verifyActiveDatabase',
  'importBackup',
  'markArtifactOrphans',
  'sweepArtifactOrphans',
  'listControlledArtifacts',
] as const satisfies readonly (keyof GenerationStorageMaintenancePort)[])

export type InitializeGenerationStorageOptions = Readonly<{
  sqliteEnabled?: boolean
  bootstrapSqlite?: (
    dataDirectory: string,
  ) => Promise<import('./migration/LegacyGenerationMigration').GenerationStoreCutoverPointer>
  rollbackSqlite?: (
    dataDirectory: string,
  ) => Promise<import('./migration/LegacyGenerationMigration').GenerationStoreRollbackPointer>
  createSqliteStore?: (databasePath: string) => Promise<SqliteGenerationRuntimeStore>
}>

type SqliteGenerationRuntimeStore = GenerationStore &
  GenerationRuntimeReadModel &
  Readonly<{
    assertIntegrity(): Promise<void>
    close(): Promise<void>
  }>

const maintenancePortFor = (store: SqliteGenerationRuntimeStore): GenerationStorageMaintenancePort | undefined => {
  if (
    !MAINTENANCE_METHODS.every(
      (method) => typeof (store as Partial<SqliteGenerationWorkerStore>)[method] === 'function',
    )
  ) {
    return undefined
  }
  return store as SqliteGenerationRuntimeStore & GenerationStorageMaintenancePort
}

const bootstrapSqlite = (dataDirectory: string) =>
  import('./GenerationStorageBootstrap').then(({ bootstrapSqliteGenerationStorage }) =>
    bootstrapSqliteGenerationStorage(dataDirectory),
  )

const rollbackSqlite = (dataDirectory: string) =>
  import('./GenerationStorageBootstrap').then(({ rollbackSqliteGenerationStorage }) =>
    rollbackSqliteGenerationStorage(dataDirectory),
  )

const createSqliteStore = async (databasePath: string): Promise<SqliteGenerationRuntimeStore> => {
  const { SqliteGenerationWorkerStore } = await import('./SqliteGenerationWorkerStore')
  return new SqliteGenerationWorkerStore(databasePath)
}

export const initializeGenerationStorage = async (
  dataDirectory: string,
  options: InitializeGenerationStorageOptions = {},
): Promise<GenerationStorageRuntime> => {
  const paths = generationStoragePaths(dataDirectory)
  const sqliteEnabled = options.sqliteEnabled ?? process.env.HOODMAGIC_SQLITE_RUN_STORE !== '0'
  if (sqliteEnabled) {
    const pointer = await (options.bootstrapSqlite ?? bootstrapSqlite)(dataDirectory)
    const store = await (options.createSqliteStore ?? createSqliteStore)(pointer.databasePath)
    try {
      await store.assertIntegrity()
      const maintenance = maintenancePortFor(store)
      return Object.freeze({
        mode: 'sqlite',
        writable: true,
        store,
        readModel: store,
        ...(maintenance ? { maintenance } : {}),
        ...('workbench' in store && typeof store.workbench === 'function' ? { workbenchStore: store as SqliteGenerationRuntimeStore & WorkbenchStorePort } : {}),
        ...('canonicalUsage' in store && typeof store.canonicalUsage === 'function' ? { canonicalUsageStore: store as SqliteGenerationRuntimeStore & CanonicalUsageStorePort } : {}),
        dispose: () => store.close(),
      })
    } catch (error) {
      await store.close()
      throw error
    }
  }

  const existing = await readGenerationStorePointer(paths)
  if (!existing) {
    const store = new JsonGenerationStore(dataDirectory)
    return Object.freeze({
      mode: 'legacy',
      writable: true,
      store,
      readModel: new JsonGenerationRuntimeReadModel(dataDirectory),
      dispose: () => Promise.resolve(),
    })
  }

  const rollback =
    existing.store === 'legacy_with_sqlite_projection'
      ? existing
      : await (options.rollbackSqlite ?? rollbackSqlite)(dataDirectory)
  const sqliteProjection = await (options.createSqliteStore ?? createSqliteStore)(
    rollback.sqliteProjection.databasePath,
  )
  try {
    await sqliteProjection.assertIntegrity()
    return Object.freeze({
      mode: 'rollback_read_only',
      writable: false,
      store: new ReadOnlyGenerationStore(sqliteProjection),
      readModel: new RollbackGenerationRuntimeReadModel(
        new JsonGenerationRuntimeReadModel(rollback.backupRoot),
        sqliteProjection,
      ),
      dispose: () => sqliteProjection.close(),
    })
  } catch (error) {
    await sqliteProjection.close()
    throw error
  }
}
