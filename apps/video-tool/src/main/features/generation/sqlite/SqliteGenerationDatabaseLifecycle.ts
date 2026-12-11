import type { DatabaseSync } from 'node:sqlite'

type SqliteScalarRow = Record<string, string | number | bigint | null>

export interface GenerationDatabaseMigrationDefinition {
  version: number
  name: string
  checksum: string
  sql: string
  apply?: (database: DatabaseSync) => void
  /** Generalized table rebuilds require FK enforcement to be disabled before BEGIN. */
  disableForeignKeys?: boolean
}

export interface GenerationDatabaseSchemaDefinition {
  applicationId: number
  migrations: readonly GenerationDatabaseMigrationDefinition[]
  version: number
}

const pragmaNumber = (database: DatabaseSync, name: string): number => {
  const row = database.prepare(`PRAGMA ${name}`).get() as SqliteScalarRow | undefined
  const value = row ? Object.values(row)[0] : undefined
  if (typeof value === 'bigint') return Number(value)
  if (typeof value !== 'number') throw new Error(`SQLite PRAGMA ${name} did not return a number.`)
  return value
}

const pragmaText = (database: DatabaseSync, name: string): string => {
  const row = database.prepare(`PRAGMA ${name}`).get() as SqliteScalarRow | undefined
  const value = row ? Object.values(row)[0] : undefined
  if (typeof value !== 'string') throw new Error(`SQLite PRAGMA ${name} did not return text.`)
  return value
}

export const configureGenerationDatabaseLifecycle = (database: DatabaseSync, busyTimeoutMs: number): void => {
  if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0 || busyTimeoutMs > 60_000) {
    throw new RangeError('SQLite busy timeout must be a safe integer between 0 and 60000 milliseconds.')
  }
  database.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA busy_timeout=${busyTimeoutMs};
    PRAGMA trusted_schema=OFF;
  `)
  if (pragmaNumber(database, 'foreign_keys') !== 1) {
    throw new Error('SQLite foreign key enforcement could not be enabled.')
  }
  if (pragmaText(database, 'journal_mode') !== 'wal') {
    throw new Error('SQLite WAL mode could not be enabled.')
  }
}

const migrationFor = (
  schema: GenerationDatabaseSchemaDefinition,
  version: number,
): GenerationDatabaseMigrationDefinition => {
  const migration = schema.migrations.find((candidate) => candidate.version === version)
  if (!migration) throw new Error(`Generation database migration ${version} is not defined.`)
  return migration
}

const verifyAppliedMigrations = (
  database: DatabaseSync,
  schema: GenerationDatabaseSchemaDefinition,
  throughVersion: number,
): void => {
  for (let version = 1; version <= throughVersion; version += 1) {
    const migration = migrationFor(schema, version)
    const row = database
      .prepare('SELECT name, checksum_sha256 FROM schema_migrations WHERE version = ?')
      .get(version) as SqliteScalarRow | undefined
    if (row?.name !== migration.name || row.checksum_sha256 !== migration.checksum) {
      throw new Error(`Generation database schema migration ${version} checksum does not match this application.`)
    }
  }
}

export const migrateGenerationDatabaseLifecycle = (
  database: DatabaseSync,
  schema: GenerationDatabaseSchemaDefinition,
  appliedAt: string,
): void => {
  if (!appliedAt.trim()) throw new Error('SQLite migration timestamp is required.')
  const applicationId = pragmaNumber(database, 'application_id')
  if (applicationId !== 0 && applicationId !== schema.applicationId) {
    throw new Error(`Refusing to open a database owned by application id ${applicationId}.`)
  }
  const currentVersion = pragmaNumber(database, 'user_version')
  if (currentVersion > schema.version) {
    throw new Error(`Generation database schema ${currentVersion} is newer than supported ${schema.version}.`)
  }
  if (currentVersion > 0) verifyAppliedMigrations(database, schema, currentVersion)
  if (currentVersion === schema.version) return

  const foreignKeys = pragmaNumber(database, 'foreign_keys')
  const rebuildsTables = schema.migrations.some((migration) => migration.version > currentVersion && migration.disableForeignKeys)
  let transactionStarted = false
  try {
    if (rebuildsTables) {
      database.exec('PRAGMA foreign_keys=OFF')
      if (pragmaNumber(database, 'foreign_keys') !== 0) {
        throw new Error('Generation table rebuild must start outside a transaction.')
      }
    }
    database.exec('BEGIN IMMEDIATE')
    transactionStarted = true
    for (let version = currentVersion + 1; version <= schema.version; version += 1) {
      const migration = migrationFor(schema, version)
      if (migration.sql) database.exec(migration.sql)
      migration.apply?.(database)
      database
        .prepare(`
          INSERT INTO schema_migrations(
            version, name, checksum_sha256, app_version, applied_at
          ) VALUES (?, ?, ?, ?, ?)
        `)
        .run(version, migration.name, migration.checksum, 'hoodmagic-desktop/1.0.0', appliedAt)
      if (version === 1) database.exec(`PRAGMA application_id=${schema.applicationId}`)
      database.exec(`PRAGMA user_version=${version}`)
    }
    if (database.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('Generation database migration contains a foreign key violation.')
    }
    database.exec('COMMIT')
    transactionStarted = false
  } catch (error) {
    if (transactionStarted) database.exec('ROLLBACK')
    throw error
  } finally {
    if (rebuildsTables) database.exec(`PRAGMA foreign_keys=${foreignKeys ? 'ON' : 'OFF'}`)
  }
}

export const assertGenerationDatabaseIntegrityLifecycle = (database: DatabaseSync): void => {
  const integrity = pragmaText(database, 'integrity_check')
  if (integrity !== 'ok') throw new Error(`Generation database integrity check failed: ${integrity}`)
  const foreignKeyViolation = database.prepare('PRAGMA foreign_key_check').get()
  if (foreignKeyViolation) throw new Error('Generation database contains a foreign key violation.')
}

export const openGenerationDatabaseLifecycle = (
  database: DatabaseSync,
  schema: GenerationDatabaseSchemaDefinition,
  appliedAt: string,
  busyTimeoutMs: number,
): void => {
  configureGenerationDatabaseLifecycle(database, busyTimeoutMs)
  migrateGenerationDatabaseLifecycle(database, schema, appliedAt)
  assertGenerationDatabaseIntegrityLifecycle(database)
}
