import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultVideoToolData, toPersistedVideoToolData } from '@hoodmagic/storage'
import { afterEach, describe, expect, it } from 'vitest'
import { StartupBackupRestore } from './StartupBackupRestore'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-startup-recovery-'))
  roots.push(root)
  const original = '{ damaged original - preserve exact bytes }'
  await writeFile(join(root, 'data.json'), original)
  const backup = join(root, 'chosen-backup.json')
  const data = createDefaultVideoToolData()
  data.settings.interfaceLanguage = 'en'
  await writeFile(backup, JSON.stringify(toPersistedVideoToolData(data)))
  return { root, original, backup, service: new StartupBackupRestore(root) }
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex')

describe('explicit startup backup restoration', () => {
  it('verifies the backup and preserves exact damaged originals before replacement', async () => {
    const f = await fixture()
    const inspected = await f.service.inspect(f.backup)
    const id = await f.service.restore(f.backup, inspected)
    expect(await readFile(join(f.root, 'data.json'), 'utf8')).toBe(await readFile(f.backup, 'utf8'))
    expect(await readFile(join(f.service.directory, id, 'before-data.bin'), 'utf8')).toBe(f.original)
    await new StartupBackupRestore(f.root).recoverInterrupted()
    expect(JSON.parse(await readFile(join(f.root, 'data.json'), 'utf8')).settings.interfaceLanguage).toBe('en')
  })
  it('rejects invalid and changed backups without overwriting original data', async () => {
    const f = await fixture()
    const inspected = await f.service.inspect(f.backup)
    await writeFile(f.backup, JSON.stringify({ version: 999, settings: { apiKey: 'fixture-only' } }))
    await expect(f.service.restore(f.backup, inspected)).rejects.toThrow()
    expect(await readFile(join(f.root, 'data.json'), 'utf8')).toBe(f.original)
  })
  it('rolls back byte-for-byte when publication fails after the replacement', async () => {
    const f = await fixture()
    const service = new StartupBackupRestore(f.root, async () => { throw new Error('injected failure after publish') })
    await expect(service.restore(f.backup, await service.inspect(f.backup))).rejects.toThrow('injected failure')
    expect(await readFile(join(f.root, 'data.json'), 'utf8')).toBe(f.original)
    const [id] = await readdir(service.directory)
    expect(JSON.parse(await readFile(join(service.directory, id!, 'journal.json'), 'utf8')).state).toBe('rolled_back')
  })
  it('recovers an interrupted publishing journal before stores open and refuses unrelated changes', async () => {
    const f = await fixture()
    const id = await f.service.restore(f.backup, await f.service.inspect(f.backup))
    const journalPath = join(f.service.directory, id, 'journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8'))
    await writeFile(journalPath, JSON.stringify({ ...journal, state: 'publishing' }))
    await new StartupBackupRestore(f.root).recoverInterrupted()
    expect(await readFile(join(f.root, 'data.json'), 'utf8')).toBe(f.original)
    await writeFile(join(f.root, 'data.json'), 'another writer has changed the file')
    await writeFile(journalPath, JSON.stringify({ ...journal, state: 'publishing' }))
    await expect(new StartupBackupRestore(f.root).recoverInterrupted()).rejects.toThrow('outside this recovery operation')
    expect(await readFile(join(f.root, 'data.json'), 'utf8')).toBe('another writer has changed the file')
  })
  it('does not trust journal file slots or damaged pre-restoration backups', async () => {
    const f = await fixture()
    const id = await f.service.restore(f.backup, await f.service.inspect(f.backup))
    const journalPath = join(f.service.directory, id, 'journal.json')
    const journal = JSON.parse(await readFile(journalPath, 'utf8'))
    await writeFile(journalPath, JSON.stringify({ ...journal, state: 'publishing', before: [{ slot: '../outside', existed: true, sha256: hash(f.original) }] }))
    await expect(f.service.recoverInterrupted()).rejects.toThrow('invalid file ownership')
  })
})
