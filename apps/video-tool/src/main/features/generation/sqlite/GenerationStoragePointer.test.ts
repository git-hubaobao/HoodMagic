import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { generationStoragePaths } from './GenerationStoragePaths'
import { parseGenerationStorePointer, writeGenerationRollbackPointer } from './GenerationStoragePointer'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('generation storage pointer', () => {
  it('rejects escaped database and backup paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-pointer-'))
    directories.push(root)
    const paths = generationStoragePaths(root)
    expect(() =>
      parseGenerationStorePointer(
        {
          format: 'hoodmagic-generation-store-pointer-v1',
          store: 'sqlite',
          migrationId: `generation-v2-${'a'.repeat(24)}-schema-1`,
          databasePath: join(root, 'outside.sqlite'),
          targetSchemaVersion: 1,
          backupRoot: join(paths.backupParent, 'backup'),
          manifestSha256: 'b'.repeat(64),
          reportSha256: 'c'.repeat(64),
          activatedAt: '2026-07-30T00:00:00.000Z',
        },
        paths,
      ),
    ).toThrow('escapes')
  })

  it('atomically records a read-only rollback projection without changing the SQLite path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hoodmagic-generation-pointer-'))
    directories.push(root)
    const paths = generationStoragePaths(root)
    await Promise.all([mkdir(paths.storageRoot, { recursive: true }), mkdir(paths.backupParent, { recursive: true })])
    const backupRoot = join(paths.backupParent, `generation-v2-${'a'.repeat(24)}-schema-1`)
    const cutover = {
      format: 'hoodmagic-generation-store-pointer-v1',
      store: 'sqlite',
      migrationId: `generation-v2-${'a'.repeat(24)}-schema-1`,
      databasePath: paths.databasePath,
      targetSchemaVersion: 1,
      backupRoot,
      manifestSha256: 'b'.repeat(64),
      reportSha256: 'c'.repeat(64),
      activatedAt: '2026-07-30T00:00:00.000Z',
    } as const

    const rollback = await writeGenerationRollbackPointer(paths, cutover, '2026-07-30T01:00:00.000Z')
    expect(rollback).toMatchObject({
      store: 'legacy_with_sqlite_projection',
      legacySourceRoot: join(backupRoot, 'generation-v2'),
      sqliteProjection: { databasePath: paths.databasePath, readOnly: true },
    })
    expect(JSON.parse(await readFile(paths.pointerPath, 'utf8'))).toEqual(rollback)
  })
})
