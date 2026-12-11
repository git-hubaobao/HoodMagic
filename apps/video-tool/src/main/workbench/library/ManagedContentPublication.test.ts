import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentStore } from './ManagedContentStore'
import { ManagedContentPublication } from './ManagedContentPublication'

const roots: string[] = []
const databases: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(databases.splice(0).map((db) => db.close())); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture(failAt?: 'putManagedContent' | 'retainContentRoot') {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-publication-')); roots.push(root)
  const database = new SqliteGenerationRepository(join(root, 'generation.sqlite')); databases.push(database)
  let remainingFailures = failAt ? 1 : 0
  const port: WorkbenchStorePort = { workbench: (request) => {
    if (request.type === failAt && remainingFailures-- > 0) return Promise.reject(new Error('Injected storage failure'))
    return database.workbench(request)
  } }
  const store = new ManagedContentStore(root, port)
  const source = join(root, 'original.txt')
  await writeFile(source, 'An original that must survive. 原件不应丢失。')
  return { root, source, database, store }
}

describe('managed content publication recovery', () => {
  it.each(['putManagedContent', 'retainContentRoot'] as const)('recovers a blob after %s fails without repeating or losing its owner', async (phase) => {
    const f = await fixture(phase)
    await expect(f.store.importFile(f.source, { ownerOperationId: 'operation-A' })).rejects.toThrow('Injected storage failure')
    expect(await readdir(join(f.root, 'workbench', 'staging'))).toEqual([])
    expect(await readdir(join(f.root, 'workbench', 'publications'))).toHaveLength(1)
    const journal = new ManagedContentPublication(join(f.root, 'workbench'), f.database)
    expect(await journal.recover()).toEqual({ recovered: 1, abandoned: 0, failed: [] })
    expect(await journal.recover()).toEqual({ recovered: 0, abandoned: 0, failed: [] })
    const retained = await f.database.workbench({ type: 'listManagedRoots', input: {} })
    expect(retained).toHaveLength(1)
    const content = await new ManagedContentStore(f.root, f.database).resolve(retained[0]!.id)
    expect(await readFile(content.filePath, 'utf8')).toBe(await readFile(f.source, 'utf8'))
    expect((await f.store.importFile(f.source, { ownerOperationId: 'operation-B' })).reused).toBe(true)
    expect(await readdir(join(f.root, 'workbench', 'blobs'))).toHaveLength(1)
  })
  it('keeps a damaged journal for diagnosis without following its path or deleting a source', async () => {
    const f = await fixture()
    await f.store.importFile(f.source)
    const bad = '00000000-0000-0000-0000-000000000000.json'
    await writeFile(join(f.root, 'workbench', 'publications', bad), JSON.stringify({ version: 1, stagedName: '../../original.txt', content: {} }))
    expect(await new ManagedContentPublication(join(f.root, 'workbench'), f.database).recover()).toEqual({ recovered: 0, abandoned: 0, failed: [bad] })
    expect(await readFile(f.source, 'utf8')).toContain('原件不应丢失')
    expect(await readdir(join(f.root, 'workbench', 'blobs'))).toHaveLength(1)
  })
  it('does not replace an existing corrupt blob when retrying the same source', async () => {
    const f = await fixture()
    const { content } = await f.store.importFile(f.source)
    const { filePath } = await f.store.resolve(content.id)
    await writeFile(filePath, 'Corrupt data is evidence, not a file to overwrite automatically.')
    await expect(f.store.importFile(f.source)).rejects.toThrow('identity')
    expect(await readFile(filePath, 'utf8')).toContain('Corrupt data')
    expect(await readFile(f.source, 'utf8')).toContain('原件不应丢失')
  })
})
