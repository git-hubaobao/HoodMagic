import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import type { GenerationArtifact } from '@hoodmagic/generation-core'

import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM } from '../SqliteGenerationSchema'

export const SHA256_PATTERN = /^[a-f0-9]{64}$/u
export const MIGRATION_ID_PATTERN = /^generation-v2-[a-f0-9]{24}-schema-[1-9][0-9]*$/u

export type LegacyBackupEntry = Readonly<{ relativePath: string; sha256: string; bytes: number }>
export type LegacyBackupManifest = Readonly<{
  format: 'hoodmagic-generation-legacy-backup-v1'
  migrationId: string
  targetSchemaVersion: number
  sourceRootFingerprint: string
  createdAt: string
  entries: readonly LegacyBackupEntry[]
}>
export type PreparedLegacyBackup = Readonly<{
  migrationId: string
  backupRoot: string
  manifestPath: string
  manifestSha256: string
  manifest: LegacyBackupManifest
}>
export type WorkflowMigrationCounts = Readonly<{
  runs: number
  artifacts: number
  selections: number
  events: number
  claims: number
  bindings: number
  links: number
  leases: number
}>
export type WorkflowMigrationResult = Readonly<{
  workflowId: string
  sourceRelativePath: string
  state: 'verified' | 'quarantined' | 'failed'
  counts: WorkflowMigrationCounts
  invariantSha256?: string
  diagnosticCode?: string
  quarantineRelativePath?: string
  quarantineRelativePaths?: readonly string[]
}>
export type LegacyMigrationReport = Readonly<{
  format: 'hoodmagic-generation-migration-report-v1'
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
export type LegacyMigrationResult = Readonly<{
  report: LegacyMigrationReport
  reportPath: string
  reportSha256: string
}>
export type ShadowReadComparison = Readonly<{
  workflowId: string
  matches: boolean
  liveSourceSha256?: string
  legacyInvariantSha256?: string
  sqliteInvariantSha256?: string
  diagnosticCode?: string
}>
export type GenerationStoreCutoverPointer = Readonly<{
  format: 'hoodmagic-generation-store-pointer-v1'
  store: 'sqlite'
  migrationId: string
  databasePath: string
  targetSchemaVersion: number
  backupRoot: string
  manifestSha256: string
  reportSha256: string
  activatedAt: string
}>
export type GenerationStoreRollbackPointer = Readonly<{
  format: 'hoodmagic-generation-store-pointer-v1'
  store: 'legacy_with_sqlite_projection'
  migrationId: string
  legacySourceRoot: string
  backupRoot: string
  manifestSha256: string
  reportSha256: string
  sqliteProjection: Readonly<{ databasePath: string; targetSchemaVersion: number; readOnly: true }>
  rolledBackAt: string
}>
export type GenerationStorePointer = GenerationStoreCutoverPointer | GenerationStoreRollbackPointer
export type ControlledArtifactPathResolver = (
  artifact: GenerationArtifact,
) => string | undefined | Promise<string | undefined>
export type SqliteRow = Record<string, string | number | bigint | null>
export type LegacyEntityKind = 'run' | 'artifact' | 'selection' | 'event' | 'claim' | 'lease' | 'workflow_state'
export type QuarantinedLegacyRecord = Readonly<{
  entityKind: LegacyEntityKind
  recordId: string
  ordinal: number
  sourceRecordSha256: string
  diagnosticCode: string
}>
export type DecodedLegacyWorkflow = Readonly<{
  state?: import('../../JsonGenerationState').MutableGenerationState
  sourceVersion: number
  quarantinedRecords: readonly QuarantinedLegacyRecord[]
}>

export const emptyCounts = (): WorkflowMigrationCounts => ({
  runs: 0,
  artifacts: 0,
  selections: 0,
  events: 0,
  claims: 0,
  bindings: 0,
  links: 0,
  leases: 0,
})
export const addCounts = (left: WorkflowMigrationCounts, right: WorkflowMigrationCounts): WorkflowMigrationCounts => ({
  runs: left.runs + right.runs,
  artifacts: left.artifacts + right.artifacts,
  selections: left.selections + right.selections,
  events: left.events + right.events,
  claims: left.claims + right.claims,
  bindings: left.bindings + right.bindings,
  links: left.links + right.links,
  leases: left.leases + right.leases,
})

const stableJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableJsonValue)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, stableJsonValue(child)]),
  )
}
export const stableJson = (value: unknown): string => JSON.stringify(stableJsonValue(value))
export const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')
export const hashFile = async (path: string): Promise<{ sha256: string; bytes: number }> => {
  const hash = createHash('sha256')
  let bytes = 0
  await pipeline(
    createReadStream(path),
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        bytes += chunk.byteLength
        hash.update(chunk)
        callback()
      },
    }),
  )
  return { sha256: hash.digest('hex'), bytes }
}

export const assertInside = (root: string, candidate: string, label: string): void => {
  const child = relative(root, candidate)
  if (
    !child ||
    child.startsWith(`..${sep}`) ||
    child === '..' ||
    child.includes(`..${sep}`) ||
    child.includes(`${sep}..`)
  ) {
    throw new Error(`${label} must be a child of its migration root.`)
  }
}
const isPathInside = (parent: string, child: string): boolean => {
  const value = relative(parent, child)
  return value !== '' && value !== '..' && !value.startsWith(`..${sep}`)
}
export const workflowIdFromRelativePath = (relativePath: string): string => {
  if (!relativePath.endsWith('.json') || basename(relativePath) !== relativePath) {
    throw new Error(`Legacy workflow path is invalid: ${relativePath}`)
  }
  try {
    const workflowId = decodeURIComponent(relativePath.slice(0, -5))
    if (!workflowId.trim() || encodeURIComponent(workflowId) !== relativePath.slice(0, -5)) throw new Error()
    return workflowId
  } catch {
    throw new Error(`Legacy workflow filename is not canonical: ${relativePath}`)
  }
}
export const scanLegacySource = async (sourceRoot: string): Promise<readonly LegacyBackupEntry[]> => {
  const sourceInfo = await lstat(sourceRoot)
  if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) {
    throw new Error('Legacy generation source must be a real directory.')
  }
  const names = (await readdir(sourceRoot)).filter((name) => name.endsWith('.json')).sort()
  const entries: LegacyBackupEntry[] = []
  for (const relativePath of names) {
    workflowIdFromRelativePath(relativePath)
    const sourcePath = resolve(sourceRoot, relativePath)
    assertInside(sourceRoot, sourcePath, 'Legacy source file')
    const info = await lstat(sourcePath)
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Legacy source is not a regular file: ${relativePath}`)
    entries.push({ relativePath, ...(await hashFile(sourcePath)) })
  }
  return Object.freeze(entries)
}
const sourceFingerprint = (entries: readonly LegacyBackupEntry[]): string =>
  sha256(entries.map((entry) => `${entry.relativePath}\0${entry.sha256}\0${entry.bytes}`).join('\n'))
const expectedMigrationId = (fingerprint: string, targetSchemaVersion: number): string =>
  `generation-v2-${fingerprint.slice(0, 24)}-schema-${targetSchemaVersion}`
export const assertSafeMigrationId = (migrationId: string): void => {
  if (!MIGRATION_ID_PATTERN.test(migrationId)) throw new Error('Legacy migration identity is invalid.')
}
export const ensurePrivateDirectory = async (path: string): Promise<void> => {
  await mkdir(path, { recursive: true, mode: 0o700 })
  await chmod(path, 0o700)
}
const safeFilesystemErrorCode = (error: unknown): string => {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'UNKNOWN'
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && /^[A-Z0-9_]+$/u.test(code) ? code : 'UNKNOWN'
}
const assertPrivateReadOnlyFile = async (path: string, label: string): Promise<void> => {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`${label} must be a regular file.`)
  if (process.platform !== 'win32') {
    const mode = info.mode & 0o777
    if ((mode & 0o222) !== 0 || (mode & 0o077) !== 0) {
      throw new Error(`${label} permissions are not private and read-only.`)
    }
  }
}
export const atomicWriteUtf8 = async (targetPath: string, contents: string): Promise<void> => {
  await ensurePrivateDirectory(dirname(targetPath))
  const temporaryPath = join(dirname(targetPath), `.${basename(targetPath)}.${process.pid}.${Date.now()}.tmp`)
  const handle = await open(temporaryPath, 'wx', 0o600)
  try {
    await handle.writeFile(contents, 'utf8')
    await handle.sync()
    await handle.close()
    await rename(temporaryPath, targetPath)
  } catch (error) {
    await handle.close().catch(() => undefined)
    await unlink(temporaryPath).catch(() => undefined)
    throw error
  }
}

const readAndVerifyManifest = async (
  backupRoot: string,
  expectedEntries: readonly LegacyBackupEntry[],
  expectedFingerprint: string,
  targetSchemaVersion: number,
  expectedId: string,
): Promise<PreparedLegacyBackup> => {
  assertSafeMigrationId(expectedId)
  if (basename(backupRoot) !== expectedId) throw new Error('Legacy backup directory identity is invalid.')
  const manifestPath = join(backupRoot, 'manifest.json')
  await assertPrivateReadOnlyFile(manifestPath, 'Legacy backup manifest')
  const contents = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(contents) as LegacyBackupManifest
  if (
    manifest.format !== 'hoodmagic-generation-legacy-backup-v1' ||
    manifest.migrationId !== expectedId ||
    manifest.targetSchemaVersion !== targetSchemaVersion ||
    manifest.sourceRootFingerprint !== expectedFingerprint ||
    stableJson(manifest.entries) !== stableJson(expectedEntries)
  ) {
    throw new Error('Existing legacy backup manifest conflicts with the current source.')
  }
  for (const entry of manifest.entries) {
    const backupPath = resolve(backupRoot, 'generation-v2', entry.relativePath)
    assertInside(join(backupRoot, 'generation-v2'), backupPath, 'Legacy backup file')
    await assertPrivateReadOnlyFile(backupPath, 'Legacy backup file')
    const actual = await hashFile(backupPath)
    if (actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes) {
      throw new Error(`Legacy backup hash mismatch: ${entry.relativePath}`)
    }
  }
  return { migrationId: manifest.migrationId, backupRoot, manifestPath, manifestSha256: sha256(contents), manifest }
}

export const prepareLegacyGenerationBackup = async (input: {
  sourceRoot: string
  backupParent: string
  targetSchemaVersion: number
  now?: () => string
}): Promise<PreparedLegacyBackup> => {
  const sourceRoot = resolve(input.sourceRoot)
  const backupParent = resolve(input.backupParent)
  if (!Number.isSafeInteger(input.targetSchemaVersion) || input.targetSchemaVersion < 1) {
    throw new Error('Target generation schema version must be a positive safe integer.')
  }
  if (sourceRoot === backupParent || isPathInside(sourceRoot, backupParent) || isPathInside(backupParent, sourceRoot)) {
    throw new Error('Legacy source and backup roots must not overlap.')
  }
  const entries = await scanLegacySource(sourceRoot)
  const fingerprint = sourceFingerprint(entries)
  const migrationId = expectedMigrationId(fingerprint, input.targetSchemaVersion)
  assertSafeMigrationId(migrationId)
  const backupRoot = join(backupParent, migrationId)
  if (existsSync(backupRoot)) {
    return readAndVerifyManifest(backupRoot, entries, fingerprint, input.targetSchemaVersion, migrationId)
  }
  await ensurePrivateDirectory(backupParent)
  let stagingRoot: string | undefined
  let failedStage: 'prepare' | 'copy' | 'manifest' | 'permissions' | 'publish' = 'prepare'
  try {
    // The content-addressed final directory is intentionally descriptive. Keep
    // the unpublished staging name short so deep isolated Windows profiles fit.
    const temporaryRoot = await mkdtemp(join(backupParent, '.g-'))
    stagingRoot = temporaryRoot
    assertInside(backupParent, stagingRoot, 'Legacy backup staging directory')
    const stagingDataRoot = join(stagingRoot, 'generation-v2')
    await ensurePrivateDirectory(stagingRoot)
    await ensurePrivateDirectory(stagingDataRoot)
    failedStage = 'copy'
    for (const entry of entries) {
      const backupPath = join(stagingDataRoot, entry.relativePath)
      await copyFile(join(sourceRoot, entry.relativePath), backupPath)
      const copied = await hashFile(backupPath)
      if (copied.sha256 !== entry.sha256 || copied.bytes !== entry.bytes) {
        throw new Error(`Legacy backup verification failed: ${entry.relativePath}`)
      }
      await chmod(backupPath, 0o400)
    }
    failedStage = 'manifest'
    const manifest: LegacyBackupManifest = {
      format: 'hoodmagic-generation-legacy-backup-v1',
      migrationId,
      targetSchemaVersion: input.targetSchemaVersion,
      sourceRootFingerprint: fingerprint,
      createdAt: (input.now ?? (() => new Date().toISOString()))(),
      entries,
    }
    const manifestContents = `${JSON.stringify(manifest, null, 2)}\n`
    await writeFile(join(stagingRoot, 'manifest.json'), manifestContents, { encoding: 'utf8', flag: 'wx', mode: 0o400 })
    failedStage = 'permissions'
    await chmod(stagingDataRoot, 0o500)
    await chmod(stagingRoot, 0o500)
    failedStage = 'publish'
    try {
      await rename(stagingRoot, backupRoot)
    } catch (error) {
      if (!existsSync(backupRoot)) throw error
      const existing = await readAndVerifyManifest(
        backupRoot,
        entries,
        fingerprint,
        input.targetSchemaVersion,
        migrationId,
      )
      await rm(stagingRoot, { force: true, recursive: true })
      return existing
    }
    return {
      migrationId,
      backupRoot,
      manifestPath: join(backupRoot, 'manifest.json'),
      manifestSha256: sha256(manifestContents),
      manifest,
    }
  } catch (error) {
    if (stagingRoot) await rm(stagingRoot, { force: true, recursive: true }).catch(() => undefined)
    throw new Error(`Legacy generation backup ${failedStage} failed (${safeFilesystemErrorCode(error)}).`, {
      cause: error,
    })
  }
}

export const transaction = <T>(database: DatabaseSync, operation: () => T): T => {
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
const pragmaNumber = (database: DatabaseSync, name: 'application_id' | 'user_version'): number => {
  const row = database.prepare(`PRAGMA ${name}`).get() as SqliteRow | undefined
  return Number(row ? Object.values(row)[0] : Number.NaN)
}
export const assertDatabaseMigrationIdentity = (database: DatabaseSync, targetSchemaVersion: number): void => {
  const applicationId = pragmaNumber(database, 'application_id')
  if (applicationId !== GENERATION_DATABASE_APPLICATION_ID) {
    throw new Error(`Generation migration database application id is invalid: ${applicationId}.`)
  }
  const schemaVersion = pragmaNumber(database, 'user_version')
  if (schemaVersion !== targetSchemaVersion) {
    throw new Error(
      `Generation migration target schema ${targetSchemaVersion} does not match database schema ${schemaVersion}.`,
    )
  }
  if (schemaVersion === 1) {
    const migration = database.prepare('SELECT checksum_sha256 FROM schema_migrations WHERE version = 1').get() as
      | SqliteRow
      | undefined
    if (migration?.checksum_sha256 !== GENERATION_DATABASE_SCHEMA_V1_CHECKSUM) {
      throw new Error('Generation migration database schema checksum is invalid.')
    }
  }
}
export const assertPreparedBackupIdentity = async (backup: PreparedLegacyBackup): Promise<void> => {
  assertSafeMigrationId(backup.migrationId)
  const expectedId = expectedMigrationId(backup.manifest.sourceRootFingerprint, backup.manifest.targetSchemaVersion)
  if (
    backup.migrationId !== expectedId ||
    backup.manifest.migrationId !== expectedId ||
    basename(backup.backupRoot) !== expectedId
  ) {
    throw new Error('Prepared legacy backup identity is inconsistent.')
  }
  if (resolve(backup.manifestPath) !== resolve(join(backup.backupRoot, 'manifest.json'))) {
    throw new Error('Prepared legacy backup manifest path is invalid.')
  }
  await assertLegacyBackupReadOnly(backup)
}
export const assertLegacyBackupReadOnly = async (backup: PreparedLegacyBackup): Promise<void> => {
  assertSafeMigrationId(backup.migrationId)
  if (basename(backup.backupRoot) !== backup.migrationId) throw new Error('Legacy backup root identity is invalid.')
  await assertPrivateReadOnlyFile(backup.manifestPath, 'Legacy backup manifest')
  const manifestContents = await readFile(backup.manifestPath, 'utf8')
  if (sha256(manifestContents) !== backup.manifestSha256) throw new Error('Legacy backup manifest hash changed.')
  for (const entry of backup.manifest.entries) {
    const path = resolve(backup.backupRoot, 'generation-v2', entry.relativePath)
    assertInside(join(backup.backupRoot, 'generation-v2'), path, 'Legacy backup file')
    await assertPrivateReadOnlyFile(path, 'Legacy backup file')
    const actual = await hashFile(path)
    if (!SHA256_PATTERN.test(actual.sha256) || actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes) {
      throw new Error(`Legacy backup is no longer immutable: ${entry.relativePath}`)
    }
  }
}
