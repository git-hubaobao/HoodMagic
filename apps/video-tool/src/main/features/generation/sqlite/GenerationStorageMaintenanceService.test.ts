import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS,
  type GenerationStorageMaintenanceRoot,
} from '../../../../shared/ipc/generationStorageMaintenance'
import { GenerationStorageMaintenanceService } from './GenerationStorageMaintenanceService'
import { generationStoragePaths } from './GenerationStoragePaths'
import type { GenerationStorageRuntime } from './GenerationStorageRuntime'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const backupEvidence = (destinationPath: string, createdAt = '2026-08-03T01:02:03.000Z') => ({
  destinationPath,
  bytes: 24,
  sha256: 'a'.repeat(64),
  applicationId: 0x484d474d,
  schemaVersion: 3,
  createdAt,
})

const runtimeFixture = () => {
  const maintenance = {
    readMaintenanceSnapshot: vi.fn(async () => ({
      applicationId: 0x484d474d,
      schemaVersion: 3,
      pageSize: 4096,
      pageCount: 2,
      freePageCount: 0,
      databaseBytes: 8192,
      counts: { workflows: 1, runs: 2, artifacts: 3, events: 4, pendingMaterializations: 0 },
    })),
    createBackup: vi.fn(async (destinationPath: string, createdAt: string) => {
      await writeFile(destinationPath, 'sqlite-backup')
      return backupEvidence(destinationPath, createdAt)
    }),
    verifyActiveDatabase: vi.fn(async (verifiedAt: string) => ({
      databasePath: 'private-active-database-path',
      bytes: 24,
      sha256: 'a'.repeat(64),
      applicationId: 0x484d474d,
      schemaVersion: 3,
      verifiedAt,
    })),
    verifyDatabaseFile: vi.fn(async (databasePath: string, verifiedAt: string, expectedSha256: string) => ({
      databasePath,
      bytes: 24,
      sha256: expectedSha256,
      applicationId: 0x484d474d,
      schemaVersion: 3,
      verifiedAt,
    })),
    importBackup: vi.fn(
      async (_sourcePath: string, destinationPath: string, sha256: string, _schema: number, importedAt: string) => ({
        sourcePath: 'private-source-path',
        destinationPath,
        bytes: 24,
        sha256,
        applicationId: 0x484d474d,
        schemaVersion: 3,
        importedAt,
      }),
    ),
    listControlledArtifacts: vi.fn(async () => []),
    markArtifactOrphans: vi.fn(async (input) => ({
      format: 'hoodmagic-generation-orphan-plan-v1' as const,
      planId: 'orphan-1234567890abcdef12345678',
      managedRoot: input.managedRoot,
      markedAt: input.markedAt,
      deleteAfter: '2026-08-04T01:02:03.000Z',
      gracePeriodMs: 86_400_000,
      databaseArtifactCount: 0,
      unresolvedArtifactIds: [],
      candidates: [],
      planSha256: 'b'.repeat(64),
    })),
    sweepArtifactOrphans: vi.fn(async (input) => ({
      format: 'hoodmagic-generation-orphan-sweep-v1' as const,
      planId: 'orphan-1234567890abcdef12345678',
      sweptAt: input.sweptAt,
      deleted: [],
      missing: [],
      changed: [],
      referenced: [],
      bytesFreed: 0,
    })),
  }
  const runtime: GenerationStorageRuntime = {
    mode: 'sqlite',
    writable: true,
    store: {} as GenerationStorageRuntime['store'],
    readModel: {} as GenerationStorageRuntime['readModel'],
    maintenance: maintenance as NonNullable<GenerationStorageRuntime['maintenance']>,
    dispose: async () => undefined,
  }
  return { maintenance, runtime }
}

describe('GenerationStorageMaintenanceService', () => {
  it('fails closed outside active writable SQLite storage', async () => {
    const runtime: GenerationStorageRuntime = {
      mode: 'rollback_read_only',
      writable: false,
      store: {} as GenerationStorageRuntime['store'],
      readModel: {} as GenerationStorageRuntime['readModel'],
      dispose: async () => undefined,
    }
    const service = new GenerationStorageMaintenanceService('C:/not-used', () => runtime)

    await expect(service.getSnapshot()).resolves.toMatchObject({ available: false, backups: [], orphanPlans: [] })
    await expect(
      service.createBackup({ confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup }),
    ).rejects.toThrow('operation failed')
    await expect(service.listOrphanPlans()).rejects.toThrow('operation failed')
  })

  it('uses managed paths internally while returning redacted backup, integrity, import and orphan summaries', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-maintenance-service-'))
    directories.push(directory)
    const { maintenance, runtime } = runtimeFixture()
    const service = new GenerationStorageMaintenanceService(
      directory,
      () => runtime,
      () => '2026-08-03T01:02:03.000Z',
    )

    const backup = await service.createBackup({
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.createBackup,
    })
    await expect(service.getSnapshot()).resolves.toMatchObject({ backups: [{ backupId: backup.backupId }] })
    const integrity = await service.verifyActiveDatabase()
    const imported = await service.importBackup({
      backupId: backup.backupId,
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.importBackup,
    })
    const plan = await service.markOrphans({
      root: 'generated_results',
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
    })
    await expect(service.listOrphanPlans()).resolves.toEqual([plan])
    const sweep = await service.sweepOrphans({
      planId: plan.planId,
      confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.sweepOrphans,
    })
    const paths = generationStoragePaths(directory)

    expect(maintenance.createBackup.mock.calls[0]?.[0]).toMatch(/generation-storage[\\/]maintenance[\\/]backups/u)
    expect(maintenance.verifyDatabaseFile.mock.calls[0]?.[0]).toMatch(/generation-storage[\\/]maintenance[\\/]backups/u)
    expect(maintenance.importBackup.mock.calls[0]?.[1]).toMatch(/generation-storage[\\/]maintenance[\\/]imports/u)
    expect(maintenance.markArtifactOrphans.mock.calls[0]?.[0]).toMatchObject({
      managedRoot: join(directory, 'generated-results'),
    })
    expect(maintenance.sweepArtifactOrphans.mock.calls[0]?.[0].planPath).toMatch(
      /generation-storage[\\/]maintenance[\\/]orphan-plans/u,
    )
    for (const result of [backup, integrity, imported, plan, sweep]) {
      expect(JSON.stringify(result)).not.toContain(directory)
      expect(JSON.stringify(result)).not.toContain('private-')
    }
    await expect(
      readFile(join(paths.storageRoot, 'maintenance', 'evidence', `backup-${backup.backupId}.json`), 'utf8'),
    ).resolves.toContain('backupPath')
  })

  it('rejects an invalid root without passing it to the storage worker', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-maintenance-service-'))
    directories.push(directory)
    const { maintenance, runtime } = runtimeFixture()
    const service = new GenerationStorageMaintenanceService(directory, () => runtime)

    await expect(
      service.markOrphans({
        root: 'C:/untrusted' as GenerationStorageMaintenanceRoot,
        confirmation: GENERATION_STORAGE_MAINTENANCE_CONFIRMATIONS.markOrphans,
      }),
    ).rejects.toThrow('operation failed')
    expect(maintenance.markArtifactOrphans).not.toHaveBeenCalled()
  })
})
