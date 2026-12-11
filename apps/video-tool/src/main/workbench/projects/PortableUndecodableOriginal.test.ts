import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.reverse()) await cleanup(); cleanups.length = 0 })
it('archives undecodable image bytes with the original hash while ordinary uploads still reject them', async () => {
  const parent = resolve(process.cwd(), '../../tmp/archive-undecodable')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'isolated-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const database = new SqliteGenerationRepository(join(root, 'data.sqlite'))
  cleanups.push(() => database.close())
  const store = new ManagedContentStore(root, database)
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1])
  const source = join(root, 'undecodable.png')
  await writeFile(source, bytes)
  await expect(store.importFile(source)).rejects.toThrow()
  const archived = await store.importFile(source, { preserveUndecodable: true })
  expect(archived.content.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
  expect(archived.content.mimeType).toBe('image/png')
  expect(archived.facts.width).toBeUndefined()
  expect(await readFile((await store.resolve(archived.content.id)).filePath)).toEqual(bytes)
})
