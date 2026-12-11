import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { chmod, copyFile, link, lstat, mkdir, rm, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import type {
  GenerationDatabaseBackupEvidence,
  GenerationDatabaseImportEvidence,
  GenerationDatabaseIntegrityEvidence,
} from './SqliteGenerationMaintenanceContracts'
import { assertGenerationDatabaseIntegrity, GENERATION_DATABASE_APPLICATION_ID } from './SqliteGenerationSchema'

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
const integerValue = (value: string | number | bigint | null | undefined, label: string): number => {
  const result = typeof value === 'bigint' ? Number(value) : value
  if (typeof result !== 'number' || !Number.isSafeInteger(result))
    throw new Error(`${label} did not return a safe integer.`)
  return result
}
const pragmaInteger = (database: DatabaseSync, name: string): number => {
  const row = database.prepare(`PRAGMA ${name}`).get() as SqliteRow | undefined
  return integerValue(row ? Object.values(row)[0] : undefined, `SQLite PRAGMA ${name}`)
}

const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', rejectPromise)
    stream.on('end', resolvePromise)
  })
  return hash.digest('hex')
}

const inspectDatabaseFile = async (
  databasePath: string,
  verifiedAt: string,
  expectedSha256?: string,
): Promise<GenerationDatabaseIntegrityEvidence> => {
  const resolvedPath = resolve(requiredText(databasePath, 'Generation database path'))
  const info = await lstat(resolvedPath)
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error('Generation database must be a regular non-symbolic file.')
  const sha256 = await sha256File(resolvedPath)
  if (expectedSha256 !== undefined && sha256 !== expectedSha256) {
    throw new Error('Generation database SHA-256 does not match the expected backup evidence.')
  }
  const copy = new DatabaseSync(resolvedPath, { readOnly: true })
  let applicationId: number
  let schemaVersion: number
  try {
    assertGenerationDatabaseIntegrity(copy)
    applicationId = pragmaInteger(copy, 'application_id')
    schemaVersion = pragmaInteger(copy, 'user_version')
    if (applicationId !== GENERATION_DATABASE_APPLICATION_ID) {
      throw new Error('Generation database application identity is invalid.')
    }
  } finally {
    copy.close()
  }
  return Object.freeze({
    databasePath: resolvedPath,
    bytes: info.size,
    sha256,
    applicationId,
    schemaVersion,
    verifiedAt: requiredTimestamp(verifiedAt, 'Generation database verification timestamp'),
  })
}

export const verifyGenerationDatabaseFile = (
  databasePath: string,
  verifiedAt = new Date().toISOString(),
  expectedSha256?: string,
): Promise<GenerationDatabaseIntegrityEvidence> => inspectDatabaseFile(databasePath, verifiedAt, expectedSha256)

export const importVerifiedGenerationDatabaseBackup = async (
  sourcePath: string,
  destinationPath: string,
  expectedSha256: string,
  expectedSchemaVersion: number,
  importedAt = new Date().toISOString(),
): Promise<GenerationDatabaseImportEvidence> => {
  const normalizedImportedAt = requiredTimestamp(importedAt, 'Generation database import timestamp')
  const source = resolve(requiredText(sourcePath, 'Generation database import source'))
  const destination = resolve(requiredText(destinationPath, 'Generation database import destination'))
  if (source === destination) throw new Error('Generation database import destination must differ from the source.')
  if (!/^[a-f0-9]{64}$/u.test(expectedSha256)) throw new Error('Generation database import SHA-256 is invalid.')
  if (!Number.isSafeInteger(expectedSchemaVersion) || expectedSchemaVersion < 1) {
    throw new Error('Generation database import schema version is invalid.')
  }
  const sourceEvidence = await inspectDatabaseFile(source, normalizedImportedAt, expectedSha256)
  if (sourceEvidence.schemaVersion !== expectedSchemaVersion) {
    throw new Error('Generation database import schema version does not match the expected backup evidence.')
  }
  await mkdir(dirname(destination), { recursive: true })
  let destinationCreated = false
  try {
    await copyFile(source, destination, constants.COPYFILE_EXCL)
    destinationCreated = true
    await chmod(destination, 0o600)
    const imported = await inspectDatabaseFile(destination, normalizedImportedAt, expectedSha256)
    if (imported.bytes !== sourceEvidence.bytes || imported.schemaVersion !== sourceEvidence.schemaVersion) {
      throw new Error('Generation database import verification did not match the source evidence.')
    }
    return Object.freeze({
      sourcePath: source,
      destinationPath: destination,
      bytes: imported.bytes,
      sha256: imported.sha256,
      applicationId: imported.applicationId,
      schemaVersion: imported.schemaVersion,
      importedAt: normalizedImportedAt,
    })
  } catch (error) {
    if (destinationCreated) await rm(destination, { force: true })
    throw error
  }
}

export const createVerifiedGenerationDatabaseBackup = async (
  database: DatabaseSync,
  databasePath: string,
  destinationPath: string,
  createdAt = new Date().toISOString(),
): Promise<GenerationDatabaseBackupEvidence> => {
  const normalizedCreatedAt = requiredTimestamp(createdAt, 'Generation database backup timestamp')
  const source = resolve(databasePath)
  const destination = resolve(destinationPath)
  if (source === destination) throw new Error('Generation database backup destination must differ from the source.')
  await mkdir(dirname(destination), { recursive: true })
  const temporaryDestination = `${destination}.${randomUUID()}.tmp`
  database.exec('PRAGMA wal_checkpoint(PASSIVE)')
  try {
    await backup(database, temporaryDestination)
    await chmod(temporaryDestination, 0o600)
    const copy = new DatabaseSync(temporaryDestination, { readOnly: true })
    let applicationId: number
    let schemaVersion: number
    try {
      assertGenerationDatabaseIntegrity(copy)
      applicationId = pragmaInteger(copy, 'application_id')
      schemaVersion = pragmaInteger(copy, 'user_version')
      if (applicationId !== GENERATION_DATABASE_APPLICATION_ID) {
        throw new Error('Generation database backup application identity is invalid.')
      }
    } finally {
      copy.close()
    }
    const file = await stat(temporaryDestination)
    const sha256 = await sha256File(temporaryDestination)
    try {
      await link(temporaryDestination, destination)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error('Generation database backup destination already exists.', { cause: error })
      }
      throw error
    }
    return Object.freeze({
      destinationPath: destination,
      bytes: file.size,
      sha256,
      applicationId,
      schemaVersion,
      createdAt: normalizedCreatedAt,
    })
  } finally {
    await rm(temporaryDestination, { force: true })
  }
}
