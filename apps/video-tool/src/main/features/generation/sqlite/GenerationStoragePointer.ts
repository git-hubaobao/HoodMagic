import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWriteJson } from '../../../persistence/atomicJson'
import { assertPathInside, type GenerationStoragePaths } from './GenerationStoragePaths'
import type {
  GenerationStoreCutoverPointer,
  GenerationStorePointer,
  GenerationStoreRollbackPointer,
} from './migration/LegacyGenerationMigration'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u
const MIGRATION_ID_PATTERN = /^generation-v2-[a-f0-9]{24}-schema-[1-9][0-9]*$/u

const recordValue = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Generation store pointer must be an object.')
  }
  return value as Record<string, unknown>
}

const requiredText = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  return value
}

const requiredSchemaVersion = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new Error('Generation store pointer schema version is invalid.')
  }
  return Number(value)
}

const commonPointer = (
  candidate: Record<string, unknown>,
  paths: GenerationStoragePaths,
): Omit<GenerationStoreCutoverPointer, 'activatedAt' | 'store'> => {
  if (candidate.format !== 'hoodmagic-generation-store-pointer-v1') {
    throw new Error('Generation store pointer format is unsupported.')
  }
  const migrationId = requiredText(candidate.migrationId, 'Generation migration ID')
  if (!MIGRATION_ID_PATTERN.test(migrationId)) throw new Error('Generation migration ID is invalid.')
  const manifestSha256 = requiredText(candidate.manifestSha256, 'Generation backup manifest hash')
  const reportSha256 = requiredText(candidate.reportSha256, 'Generation migration report hash')
  if (!SHA256_PATTERN.test(manifestSha256) || !SHA256_PATTERN.test(reportSha256)) {
    throw new Error('Generation store pointer hash is invalid.')
  }
  return {
    format: 'hoodmagic-generation-store-pointer-v1',
    migrationId,
    databasePath: assertPathInside(
      paths.storageRoot,
      requiredText(candidate.databasePath, 'Generation database path'),
      'Generation database path',
    ),
    targetSchemaVersion: requiredSchemaVersion(candidate.targetSchemaVersion),
    backupRoot: assertPathInside(
      paths.backupParent,
      requiredText(candidate.backupRoot, 'Generation backup path'),
      'Generation backup path',
    ),
    manifestSha256,
    reportSha256,
  }
}

export const parseGenerationStorePointer = (value: unknown, paths: GenerationStoragePaths): GenerationStorePointer => {
  const candidate = recordValue(value)
  if (candidate.store === 'sqlite') {
    const common = commonPointer(candidate, paths)
    return Object.freeze({
      ...common,
      store: 'sqlite',
      activatedAt: requiredText(candidate.activatedAt, 'Generation cutover timestamp'),
    })
  }
  if (candidate.store !== 'legacy_with_sqlite_projection') {
    throw new Error('Generation store pointer mode is unsupported.')
  }
  const projection = recordValue(candidate.sqliteProjection)
  const databasePath = assertPathInside(
    paths.storageRoot,
    requiredText(projection.databasePath, 'Generation projection database path'),
    'Generation projection database path',
  )
  const backupRoot = assertPathInside(
    paths.backupParent,
    requiredText(candidate.backupRoot, 'Generation backup path'),
    'Generation backup path',
  )
  const manifestSha256 = requiredText(candidate.manifestSha256, 'Generation backup manifest hash')
  const reportSha256 = requiredText(candidate.reportSha256, 'Generation migration report hash')
  if (!SHA256_PATTERN.test(manifestSha256) || !SHA256_PATTERN.test(reportSha256)) {
    throw new Error('Generation store pointer hash is invalid.')
  }
  const migrationId = requiredText(candidate.migrationId, 'Generation migration ID')
  if (!MIGRATION_ID_PATTERN.test(migrationId)) throw new Error('Generation migration ID is invalid.')
  if (projection.readOnly !== true) throw new Error('Generation rollback projection must be read-only.')
  return Object.freeze({
    format: 'hoodmagic-generation-store-pointer-v1',
    store: 'legacy_with_sqlite_projection',
    migrationId,
    legacySourceRoot: assertPathInside(
      backupRoot,
      requiredText(candidate.legacySourceRoot, 'Generation rollback legacy source'),
      'Generation rollback legacy source',
    ),
    backupRoot,
    manifestSha256,
    reportSha256,
    sqliteProjection: Object.freeze({
      databasePath,
      targetSchemaVersion: requiredSchemaVersion(projection.targetSchemaVersion),
      readOnly: true,
    }),
    rolledBackAt: requiredText(candidate.rolledBackAt, 'Generation rollback timestamp'),
  })
}

export const readGenerationStorePointer = async (
  paths: GenerationStoragePaths,
): Promise<GenerationStorePointer | undefined> => {
  if (!existsSync(paths.pointerPath)) return undefined
  return parseGenerationStorePointer(JSON.parse(await readFile(paths.pointerPath, 'utf8')) as unknown, paths)
}

export const writeGenerationRollbackPointer = async (
  paths: GenerationStoragePaths,
  pointer: GenerationStoreCutoverPointer,
  now = new Date().toISOString(),
): Promise<GenerationStoreRollbackPointer> => {
  const rollback: GenerationStoreRollbackPointer = Object.freeze({
    format: 'hoodmagic-generation-store-pointer-v1',
    store: 'legacy_with_sqlite_projection',
    migrationId: pointer.migrationId,
    legacySourceRoot: assertPathInside(
      pointer.backupRoot,
      join(pointer.backupRoot, 'generation-v2'),
      'Generation rollback legacy source',
    ),
    backupRoot: pointer.backupRoot,
    manifestSha256: pointer.manifestSha256,
    reportSha256: pointer.reportSha256,
    sqliteProjection: Object.freeze({
      databasePath: pointer.databasePath,
      targetSchemaVersion: pointer.targetSchemaVersion,
      readOnly: true,
    }),
    rolledBackAt: now,
  })
  await atomicWriteJson(paths.pointerPath, rollback)
  return rollback
}

export const cutoverPointerFromRollback = (
  pointer: GenerationStoreRollbackPointer,
  now = new Date().toISOString(),
): GenerationStoreCutoverPointer =>
  Object.freeze({
    format: 'hoodmagic-generation-store-pointer-v1',
    store: 'sqlite',
    migrationId: pointer.migrationId,
    databasePath: pointer.sqliteProjection.databasePath,
    targetSchemaVersion: pointer.sqliteProjection.targetSchemaVersion,
    backupRoot: pointer.backupRoot,
    manifestSha256: pointer.manifestSha256,
    reportSha256: pointer.reportSha256,
    activatedAt: now,
  })
