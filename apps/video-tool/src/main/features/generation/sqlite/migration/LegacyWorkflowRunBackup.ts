import { existsSync } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

import {
  assertInside,
  atomicWriteUtf8,
  ensurePrivateDirectory,
  hashFile,
  sha256,
  stableJson,
} from './LegacyMigrationBackup'

const MIGRATION_ID_PATTERN = /^workflow-runs-[a-f0-9]{24}-schema-[1-9][0-9]*$/u

export type LegacyWorkflowRunBackupEntry = Readonly<{
  relativePath: string
  workflowId: string
  runId: string
  sha256: string
  bytes: number
}>

type WorkflowRunBackupManifest = Readonly<{
  format: 'hoodmagic-workflow-run-legacy-backup-v1'
  migrationId: string
  targetSchemaVersion: number
  sourceRootFingerprint: string
  createdAt: string
  entries: readonly LegacyWorkflowRunBackupEntry[]
}>

export type PreparedLegacyWorkflowRunBackup = Readonly<{
  migrationId: string
  backupRoot: string
  manifestPath: string
  manifestSha256: string
  manifest: WorkflowRunBackupManifest
}>

const requiredCanonicalSegment = (value: string, label: string): string => {
  try {
    const decoded = decodeURIComponent(value)
    if (!decoded.trim() || encodeURIComponent(decoded) !== value) throw new Error('not canonical')
    return decoded
  } catch {
    throw new Error(`Legacy workflow-runs ${label} is not a canonical encoded identifier.`)
  }
}

const entryIdentity = (relativePath: string): Readonly<{ workflowId: string; runId: string }> => {
  const parts = relativePath.split('/')
  if (parts.length !== 2) throw new Error(`Legacy workflow-runs path is invalid: ${relativePath}`)
  const [workflowSegment, fileName] = parts
  if (!workflowSegment || !fileName || !fileName.endsWith('.json')) {
    throw new Error(`Legacy workflow-runs path is invalid: ${relativePath}`)
  }
  return Object.freeze({
    workflowId: requiredCanonicalSegment(workflowSegment, 'workflow id'),
    runId: requiredCanonicalSegment(fileName.slice(0, -'.json'.length), 'run id'),
  })
}

const scanWorkflowRunSource = async (sourceRoot: string): Promise<readonly LegacyWorkflowRunBackupEntry[]> => {
  const root = resolve(sourceRoot)
  await mkdir(root, { recursive: true })
  const rootInfo = await lstat(root)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error('Legacy workflow-runs source must be a real directory.')
  }
  const entries: LegacyWorkflowRunBackupEntry[] = []
  for (const workflowDirectory of await readdir(root, { withFileTypes: true })) {
    if (workflowDirectory.isSymbolicLink()) {
      throw new Error(`Legacy workflow-runs source contains a symbolic link: ${workflowDirectory.name}`)
    }
    if (!workflowDirectory.isDirectory()) continue
    const workflowId = requiredCanonicalSegment(workflowDirectory.name, 'workflow id')
    const directoryPath = resolve(root, workflowDirectory.name)
    assertInside(root, directoryPath, 'Legacy workflow-runs directory')
    for (const file of await readdir(directoryPath, { withFileTypes: true })) {
      if (file.isSymbolicLink() || file.isDirectory()) {
        throw new Error(`Legacy workflow-runs record is not a regular file: ${workflowDirectory.name}/${file.name}`)
      }
      if (!file.isFile() || !file.name.endsWith('.json')) continue
      const runId = requiredCanonicalSegment(file.name.slice(0, -'.json'.length), 'run id')
      const sourcePath = resolve(directoryPath, file.name)
      assertInside(directoryPath, sourcePath, 'Legacy workflow-runs record')
      const sourceInfo = await lstat(sourcePath)
      if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink()) {
        throw new Error(`Legacy workflow-runs record is not a regular file: ${workflowDirectory.name}/${file.name}`)
      }
      const relativePath = `${workflowDirectory.name}/${file.name}`
      const identity = entryIdentity(relativePath)
      if (identity.workflowId !== workflowId || identity.runId !== runId) {
        throw new Error(`Legacy workflow-runs record identity is invalid: ${relativePath}`)
      }
      entries.push(Object.freeze({ relativePath, workflowId, runId, ...(await hashFile(sourcePath)) }))
    }
  }
  return Object.freeze(entries.sort((left, right) => left.relativePath.localeCompare(right.relativePath)))
}

export const legacyWorkflowRunSourceFingerprint = (entries: readonly LegacyWorkflowRunBackupEntry[]): string =>
  sha256(entries.map((entry) => `${entry.relativePath}\0${entry.sha256}\0${entry.bytes}`).join('\n'))

const migrationIdFor = (fingerprint: string, targetSchemaVersion: number): string =>
  `workflow-runs-${fingerprint.slice(0, 24)}-schema-${targetSchemaVersion}`

const isNested = (parent: string, child: string): boolean => {
  const value = relative(parent, child)
  return value !== '' && value !== '..' && !value.startsWith(`..${sep}`)
}

const verifyBackupEntry = async (backupRoot: string, entry: LegacyWorkflowRunBackupEntry): Promise<void> => {
  const path = resolve(backupRoot, 'workflow-runs', ...entry.relativePath.split('/'))
  assertInside(join(backupRoot, 'workflow-runs'), path, 'Legacy workflow-runs backup record')
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error(`Legacy workflow-runs backup record is not a regular file: ${entry.relativePath}`)
  }
  const actual = await hashFile(path)
  if (actual.sha256 !== entry.sha256 || actual.bytes !== entry.bytes) {
    throw new Error(`Legacy workflow-runs backup hash mismatch: ${entry.relativePath}`)
  }
}

const readAndVerifyBackup = async (input: {
  backupRoot: string
  migrationId: string
  fingerprint: string
  targetSchemaVersion: number
  entries: readonly LegacyWorkflowRunBackupEntry[]
}): Promise<PreparedLegacyWorkflowRunBackup> => {
  const backupRoot = resolve(input.backupRoot)
  if (basename(backupRoot) !== input.migrationId) throw new Error('Legacy workflow-runs backup directory is invalid.')
  const backupInfo = await lstat(backupRoot)
  if (!backupInfo.isDirectory() || backupInfo.isSymbolicLink()) {
    throw new Error('Legacy workflow-runs backup directory must be a real directory.')
  }
  const manifestPath = join(backupRoot, 'manifest.json')
  const info = await lstat(manifestPath)
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Legacy workflow-runs backup manifest is invalid.')
  const contents = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(contents) as WorkflowRunBackupManifest
  if (
    manifest.format !== 'hoodmagic-workflow-run-legacy-backup-v1' ||
    manifest.migrationId !== input.migrationId ||
    manifest.targetSchemaVersion !== input.targetSchemaVersion ||
    manifest.sourceRootFingerprint !== input.fingerprint ||
    stableJson(manifest.entries) !== stableJson(input.entries)
  ) {
    throw new Error('Legacy workflow-runs backup manifest conflicts with its source.')
  }
  for (const entry of manifest.entries) await verifyBackupEntry(backupRoot, entry)
  return Object.freeze({
    migrationId: manifest.migrationId,
    backupRoot,
    manifestPath,
    manifestSha256: sha256(contents),
    manifest,
  })
}

export const prepareLegacyWorkflowRunBackup = async (input: {
  sourceRoot: string
  backupParent: string
  targetSchemaVersion: number
  now?: () => string
}): Promise<PreparedLegacyWorkflowRunBackup | undefined> => {
  if (!Number.isSafeInteger(input.targetSchemaVersion) || input.targetSchemaVersion < 1) {
    throw new Error('Legacy workflow-runs target schema version must be a positive safe integer.')
  }
  const sourceRoot = resolve(input.sourceRoot)
  const backupParent = resolve(input.backupParent)
  if (sourceRoot === backupParent || isNested(sourceRoot, backupParent) || isNested(backupParent, sourceRoot)) {
    throw new Error('Legacy workflow-runs source and backup roots must not overlap.')
  }
  const entries = await scanWorkflowRunSource(sourceRoot)
  if (entries.length === 0) return undefined
  const fingerprint = legacyWorkflowRunSourceFingerprint(entries)
  const migrationId = migrationIdFor(fingerprint, input.targetSchemaVersion)
  if (!MIGRATION_ID_PATTERN.test(migrationId)) throw new Error('Legacy workflow-runs migration identity is invalid.')
  const backupRoot = join(backupParent, migrationId)
  if (existsSync(backupRoot)) {
    return readAndVerifyBackup({
      backupRoot,
      migrationId,
      fingerprint,
      targetSchemaVersion: input.targetSchemaVersion,
      entries,
    })
  }
  await ensurePrivateDirectory(backupParent)
  const stagingRoot = join(backupParent, `.${migrationId}.${process.pid}.${Date.now()}.tmp`)
  assertInside(backupParent, stagingRoot, 'Legacy workflow-runs backup staging directory')
  const stagingDataRoot = join(stagingRoot, 'workflow-runs')
  await ensurePrivateDirectory(stagingRoot)
  await ensurePrivateDirectory(stagingDataRoot)
  try {
    for (const entry of entries) {
      const sourcePath = resolve(sourceRoot, ...entry.relativePath.split('/'))
      const backupPath = resolve(stagingDataRoot, ...entry.relativePath.split('/'))
      assertInside(sourceRoot, sourcePath, 'Legacy workflow-runs source record')
      assertInside(stagingDataRoot, backupPath, 'Legacy workflow-runs backup record')
      await ensurePrivateDirectory(dirname(backupPath))
      await copyFile(sourcePath, backupPath)
      const copied = await hashFile(backupPath)
      if (copied.sha256 !== entry.sha256 || copied.bytes !== entry.bytes) {
        throw new Error(`Legacy workflow-runs backup verification failed: ${entry.relativePath}`)
      }
      await chmod(backupPath, 0o400)
    }
    const manifest: WorkflowRunBackupManifest = Object.freeze({
      format: 'hoodmagic-workflow-run-legacy-backup-v1',
      migrationId,
      targetSchemaVersion: input.targetSchemaVersion,
      sourceRootFingerprint: fingerprint,
      createdAt: (input.now ?? (() => new Date().toISOString()))(),
      entries,
    })
    const manifestPath = join(stagingRoot, 'manifest.json')
    const manifestContents = `${JSON.stringify(manifest, null, 2)}\n`
    await atomicWriteUtf8(manifestPath, manifestContents)
    await chmod(manifestPath, 0o400)
    await chmod(stagingDataRoot, 0o500)
    await chmod(stagingRoot, 0o500)
    await rename(stagingRoot, backupRoot)
    return Object.freeze({
      migrationId,
      backupRoot,
      manifestPath: join(backupRoot, 'manifest.json'),
      manifestSha256: sha256(manifestContents),
      manifest,
    })
  } catch (error) {
    await rm(stagingRoot, { recursive: true, force: true }).catch(() => undefined)
    throw new Error(`Legacy workflow-runs backup failed at ${stagingRoot}.`, { cause: error })
  }
}

export const legacyWorkflowRunBackupPath = (
  backup: PreparedLegacyWorkflowRunBackup,
  entry: LegacyWorkflowRunBackupEntry,
): string => {
  const path = resolve(backup.backupRoot, 'workflow-runs', ...entry.relativePath.split('/'))
  assertInside(join(backup.backupRoot, 'workflow-runs'), path, 'Legacy workflow-runs backup record')
  return path
}
