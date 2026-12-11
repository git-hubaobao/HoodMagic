import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readFile, readdir, rename, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { assertCompleteVideoToolDataV4Input, sanitizeVideoToolData } from '@hoodmagic/storage'
import { generationStoragePaths } from '../features/generation/sqlite/GenerationStoragePaths'
import { verifyGenerationDatabaseFile } from '../features/generation/sqlite/SqliteGenerationMaintenanceDatabase'
import { GENERATION_DATABASE_SCHEMA_VERSION } from '../features/generation/sqlite/SqliteGenerationSchema'
import { atomicWriteJson } from '../persistence/atomicJson'

type Slot = 'data' | 'database' | 'wal' | 'shm'
type Before = { slot: Slot; existed: boolean; sha256?: string }
type Journal = {
  version: 1; id: string; kind: 'data' | 'database'; state: 'prepared' | 'publishing' | 'completed' | 'rolled_back'
  candidateSha256: string; before: Before[]; createdAt: string
}
export type StartupBackupInspection = Readonly<{ kind: 'data' | 'database'; bytes: number; sha256: string; schemaVersion: number }>
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u
const SHA = /^[a-f0-9]{64}$/u
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const slots = (kind: Journal['kind']): Slot[] => kind === 'data' ? ['data'] : ['database', 'wal', 'shm']
const sha256 = async (file: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
const regularFile = async (file: string, maximumBytes: number) => {
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size > maximumBytes) throw new Error('The backup is not a supported regular file.')
  return info
}

/** Only explicit native-picker paths enter here. Journals contain fixed slots, never arbitrary paths. */
export class StartupBackupRestore {
  readonly directory: string
  private running = false
  constructor(private readonly dataDirectory: string, private readonly afterPublish?: (slot: Slot) => Promise<void>) {
    this.directory = join(resolve(dataDirectory), 'startup-recovery-transactions')
  }

  async inspect(source: string): Promise<StartupBackupInspection> {
    const info = await regularFile(source, 8 * 1024 ** 3)
    const handle = await import('node:fs/promises').then((fs) => fs.open(source, 'r'))
    let header: Buffer
    try { header = Buffer.alloc(16); await handle.read(header, 0, 16, 0) } finally { await handle.close() }
    if (header.toString('utf8') === 'SQLite format 3\u0000') {
      const verified = await verifyGenerationDatabaseFile(source)
      if (verified.schemaVersion < 1 || verified.schemaVersion > GENERATION_DATABASE_SCHEMA_VERSION) throw new Error('The database backup version is unsupported.')
      return { kind: 'database', bytes: info.size, sha256: verified.sha256, schemaVersion: verified.schemaVersion }
    }
    if (info.size > 128 * 1024 ** 2) throw new Error('The workspace backup is too large.')
    const raw: unknown = JSON.parse(await readFile(source, 'utf8'))
    assertCompleteVideoToolDataV4Input(raw)
    sanitizeVideoToolData(raw)
    return { kind: 'data', bytes: info.size, sha256: await sha256(source), schemaVersion: 4 }
  }

  async restore(source: string, expected: StartupBackupInspection): Promise<string> {
    if (this.running) throw new Error('A backup restoration is already running.')
    this.running = true
    try {
      const current = await this.inspect(source)
      if (current.kind !== expected.kind || current.sha256 !== expected.sha256) throw new Error('The selected backup changed; inspect it again.')
      const id = randomUUID()
      const directory = join(this.directory, id)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await this.assertDirectory(this.directory)
      await this.assertDirectory(directory)
      const candidate = join(directory, 'candidate.bin')
      await copyFile(source, candidate, constants.COPYFILE_EXCL)
      const checked = await this.inspect(candidate)
      if (checked.sha256 !== current.sha256 || checked.kind !== current.kind) throw new Error('The copied backup did not match the inspected source.')
      const before: Before[] = []
      for (const slot of slots(current.kind)) {
        const target = this.target(slot)
        try {
          await regularFile(target, 8 * 1024 ** 3)
          const hash = await sha256(target)
          await copyFile(target, join(directory, `before-${slot}.bin`), constants.COPYFILE_EXCL)
          if (await sha256(join(directory, `before-${slot}.bin`)) !== hash || await sha256(target) !== hash) throw new Error('Existing data changed while creating its recovery backup.')
          before.push({ slot, existed: true, sha256: hash })
        } catch (error) { if (!missing(error)) throw error; before.push({ slot, existed: false }) }
      }
      let journal: Journal = { version: 1, id, kind: current.kind, state: 'prepared', candidateSha256: current.sha256, before, createdAt: new Date().toISOString() }
      const journalPath = join(directory, 'journal.json')
      await atomicWriteJson(journalPath, journal)
      journal = { ...journal, state: 'publishing' }
      await atomicWriteJson(journalPath, journal)
      try {
        // Do not replay an old WAL into the restored snapshot. Originals remain backed up.
        for (const entry of before.filter((item) => item.slot === 'wal' || item.slot === 'shm')) {
          if (entry.existed) {
            if (await sha256(this.target(entry.slot)) !== entry.sha256) throw new Error('A database sidecar changed during restoration.')
            await unlink(this.target(entry.slot))
            await this.afterPublish?.(entry.slot)
          }
        }
        const targetSlot: Slot = current.kind === 'data' ? 'data' : 'database'
        await this.publish(candidate, this.target(targetSlot), id)
        await this.afterPublish?.(targetSlot)
        if (await sha256(this.target(targetSlot)) !== current.sha256) throw new Error('Restored backup verification failed.')
        await atomicWriteJson(journalPath, { ...journal, state: 'completed' })
        return id
      } catch (error) {
        await this.rollback(journal)
        throw error
      }
    } finally { this.running = false }
  }

  /** Must execute before opening any application store or SQLite database. */
  async recoverInterrupted(): Promise<void> {
    let entries: string[]
    try { await this.assertDirectory(this.directory); entries = await readdir(this.directory) } catch (error) { if (missing(error)) return; throw error }
    for (const id of entries) {
      if (!UUID.test(id)) continue
      const directory = join(this.directory, id)
      await this.assertDirectory(directory)
      let raw: unknown
      try { await regularFile(join(directory, 'journal.json'), 64 * 1024); raw = JSON.parse(await readFile(join(directory, 'journal.json'), 'utf8')) } catch (error) { if (missing(error)) continue; throw error }
      const journal = this.parseJournal(raw, id)
      if (journal.state === 'publishing') await this.rollback(journal)
    }
  }

  private parseJournal(raw: unknown, id: string): Journal {
    const value = raw as Partial<Journal> | null
    if (!value || value.version !== 1 || value.id !== id || !UUID.test(id) || !['data', 'database'].includes(value.kind ?? '') || !['prepared', 'publishing', 'completed', 'rolled_back'].includes(value.state ?? '') || !SHA.test(value.candidateSha256 ?? '') || !Array.isArray(value.before)) throw new Error('The startup recovery journal is damaged.')
    const expected = slots(value.kind!)
    if (value.before.length !== expected.length || value.before.some((item, index) => !item || item.slot !== expected[index] || typeof item.existed !== 'boolean' || (item.existed && !SHA.test(item.sha256 ?? '')))) throw new Error('The startup recovery journal has invalid file ownership.')
    return value as Journal
  }
  private async rollback(journal: Journal): Promise<void> {
    const directory = join(this.directory, journal.id)
    // Validate every source and destination before restoring any file.
    for (const entry of journal.before) {
      if (entry.existed) {
        await regularFile(join(directory, `before-${entry.slot}.bin`), 8 * 1024 ** 3)
        if (await sha256(join(directory, `before-${entry.slot}.bin`)) !== entry.sha256) throw new Error('The pre-restoration backup is damaged; originals have not been discarded.')
      }
      try {
        await regularFile(this.target(entry.slot), 8 * 1024 ** 3)
        const hash = await sha256(this.target(entry.slot))
        if (hash !== entry.sha256 && !(entry.slot === journal.kind && hash === journal.candidateSha256)) throw new Error('Data changed outside this recovery operation; automatic rollback was stopped.')
      } catch (error) { if (!missing(error)) throw error }
    }
    for (const entry of journal.before) {
      if (entry.existed) await this.publish(join(directory, `before-${entry.slot}.bin`), this.target(entry.slot), journal.id)
      else await unlink(this.target(entry.slot)).catch((error) => { if (!missing(error)) throw error })
    }
    await atomicWriteJson(join(directory, 'journal.json'), { ...journal, state: 'rolled_back' })
  }
  private target(slot: Slot): string {
    const database = generationStoragePaths(this.dataDirectory).databasePath
    return slot === 'data' ? join(this.dataDirectory, 'data.json') : slot === 'database' ? database : `${database}-${slot}`
  }
  private async assertDirectory(path: string): Promise<void> {
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Recovery directories must be ordinary application-owned directories.')
  }
  private async publish(source: string, target: string, id: string): Promise<void> {
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    await this.assertDirectory(dirname(target))
    const temporary = join(dirname(target), `.${basename(target)}.recovery-${id}-${randomUUID()}.tmp`)
    await copyFile(source, temporary, constants.COPYFILE_EXCL)
    try { await rename(temporary, target) } finally { await unlink(temporary).catch((error) => { if (!missing(error)) throw error }) }
  }
}
