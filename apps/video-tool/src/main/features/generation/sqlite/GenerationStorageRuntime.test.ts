import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GenerationUnitOfWork } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerationRuntimeReadModel } from '../GenerationRuntimeReadModel'
import type { GenerationStore } from '../GenerationStore'
import { GenerationStoreReadOnlyError } from '../ReadOnlyGenerationStore'
import { generationStoragePaths } from './GenerationStoragePaths'
import { writeGenerationRollbackPointer } from './GenerationStoragePointer'
import { type GenerationStorageMaintenancePort, initializeGenerationStorage } from './GenerationStorageRuntime'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const sqliteStore = () => {
  const unitOfWork = {
    getRun: vi.fn(async () => undefined),
    insertRun: vi.fn(async () => undefined),
    transitionRun: vi.fn(),
    listNodeRuns: vi.fn(async () => ({ items: [] })),
    findByProviderBinding: vi.fn(async () => undefined),
    getProviderTaskRoutingSnapshot: vi.fn(async () => undefined),
    putProviderTaskRoutingSnapshot: vi.fn(async () => undefined),
    getArtifact: vi.fn(async () => undefined),
    getArtifacts: vi.fn(async () => []),
    putArtifacts: vi.fn(async () => undefined),
    replaceArtifactMetadata: vi.fn(async () => ({}) as never),
    upsertRemoteAssetLink: vi.fn(),
    appendEvents: vi.fn(async () => []),
    readEvents: vi.fn(async () => []),
    getEventWatermark: vi.fn(async () => 0),
    claimCommand: vi.fn(),
    getCommandClaim: vi.fn(async () => undefined),
    getExecutionLease: vi.fn(async () => undefined),
    acquireExecutionLease: vi.fn(),
    renewExecutionLease: vi.fn(),
    releaseExecutionLease: vi.fn(),
    getSelection: vi.fn(async () => undefined),
    insertSelection: vi.fn(async () => undefined),
    updateSelection: vi.fn(),
  } satisfies GenerationUnitOfWork
  const store = {
    transact: async <T>(_workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>) =>
      operation(unitOfWork),
    findWorkflowId: async () => undefined,
    listActiveRunReferences: async () => [],
    getArtifact: async () => undefined,
    adoptReadOnlyProjection: async () => [],
    findRemoteAssetLink: async () => undefined,
    listRecoverableRemoteAssetLinks: async () => [],
    upsertRemoteAssetLink: vi.fn(),
    readAtomicProjection: async () => ({ runs: [], artifacts: [], selections: [], watermark: 0 }),
    readAtomicEventSlice: async () => ({ events: [], watermark: 0 }),
    readMaintenanceSnapshot: vi.fn(async () => ({})),
    createBackup: vi.fn(async () => ({})),
    verifyDatabaseFile: vi.fn(async () => ({})),
    verifyActiveDatabase: vi.fn(async () => ({})),
    importBackup: vi.fn(async () => ({})),
    markArtifactOrphans: vi.fn(async () => ({})),
    sweepArtifactOrphans: vi.fn(async () => ({})),
    listControlledArtifacts: vi.fn(async () => []),
    assertIntegrity: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  } as unknown as GenerationStore &
    GenerationRuntimeReadModel & {
      assertIntegrity(): Promise<void>
      close(): Promise<void>
    } & Partial<GenerationStorageMaintenancePort>
  return { store, unitOfWork }
}

const cutoverPointer = (root: string) => {
  const paths = generationStoragePaths(root)
  return {
    format: 'hoodmagic-generation-store-pointer-v1',
    store: 'sqlite',
    migrationId: `generation-v2-${'a'.repeat(24)}-schema-1`,
    databasePath: paths.databasePath,
    targetSchemaVersion: 1,
    backupRoot: join(paths.backupParent, `generation-v2-${'a'.repeat(24)}-schema-1`),
    manifestSha256: 'b'.repeat(64),
    reportSha256: 'c'.repeat(64),
    activatedAt: '2026-07-30T00:00:00.000Z',
  } as const
}

describe('initializeGenerationStorage', () => {
  it('selects SQLite before runtime construction and verifies integrity', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-runtime-'))
    directories.push(root)
    const fixture = sqliteStore()
    const runtime = await initializeGenerationStorage(root, {
      sqliteEnabled: true,
      bootstrapSqlite: async () => cutoverPointer(root),
      createSqliteStore: async () => fixture.store,
    })

    expect(runtime).toMatchObject({ mode: 'sqlite', writable: true })
    expect(runtime.store).toBe(fixture.store)
    expect(runtime.readModel).toBe(fixture.store)
    expect(runtime.maintenance).toBe(fixture.store)
    expect(fixture.store.assertIntegrity).toHaveBeenCalledOnce()
    await runtime.dispose()
    expect(fixture.store.close).toHaveBeenCalledOnce()
  })

  it('turns an existing cutover into a read-only rollback without mutating SQLite', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-runtime-'))
    directories.push(root)
    const paths = generationStoragePaths(root)
    await Promise.all([
      mkdir(paths.storageRoot, { recursive: true }),
      mkdir(paths.backupParent, { recursive: true }),
      mkdir(join(cutoverPointer(root).backupRoot, 'generation-v2'), { recursive: true }),
    ])
    await writeGenerationRollbackPointer(paths, cutoverPointer(root), '2026-07-30T01:00:00.000Z')
    const fixture = sqliteStore()
    const runtime = await initializeGenerationStorage(root, {
      sqliteEnabled: false,
      createSqliteStore: async () => fixture.store,
    })

    expect(runtime).toMatchObject({ mode: 'rollback_read_only', writable: false })
    await expect(
      runtime.store.transact('workflow-1', (unitOfWork) => unitOfWork.insertRun({} as never)),
    ).rejects.toBeInstanceOf(GenerationStoreReadOnlyError)
    expect(fixture.unitOfWork.insertRun).not.toHaveBeenCalled()
    await runtime.dispose()
  })
})
