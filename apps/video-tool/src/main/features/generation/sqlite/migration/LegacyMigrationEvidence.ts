import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  assertPreparedBackupIdentity,
  hashFile,
  type LegacyBackupManifest,
  type LegacyMigrationReport,
  type LegacyMigrationResult,
  type PreparedLegacyBackup,
} from './LegacyMigrationBackup'

export const loadPreparedLegacyBackup = async (backupRoot: string): Promise<PreparedLegacyBackup> => {
  const absoluteBackupRoot = resolve(backupRoot)
  const manifestPath = join(absoluteBackupRoot, 'manifest.json')
  const contents = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(contents) as LegacyBackupManifest
  const manifestHash = await hashFile(manifestPath)
  const backup: PreparedLegacyBackup = {
    migrationId: manifest.migrationId,
    backupRoot: absoluteBackupRoot,
    manifestPath,
    manifestSha256: manifestHash.sha256,
    manifest,
  }
  await assertPreparedBackupIdentity(backup)
  return Object.freeze(backup)
}

export const loadLegacyMigrationResult = async (
  reportPath: string,
  expectedSha256: string,
): Promise<LegacyMigrationResult> => {
  const absoluteReportPath = resolve(reportPath)
  const actual = await hashFile(absoluteReportPath)
  if (actual.sha256 !== expectedSha256) throw new Error('Generation migration report hash changed.')
  const report = JSON.parse(await readFile(absoluteReportPath, 'utf8')) as LegacyMigrationReport
  if (report.format !== 'hoodmagic-generation-migration-report-v1') {
    throw new Error('Generation migration report schema is invalid.')
  }
  return Object.freeze({
    report,
    reportPath: absoluteReportPath,
    reportSha256: actual.sha256,
  })
}
