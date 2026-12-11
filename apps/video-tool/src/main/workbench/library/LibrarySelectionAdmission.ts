import { createHash } from 'node:crypto'
import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import type { LibraryImportBatch, LibraryImportTarget } from '../../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryName, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { DurableLibraryBatches, LibraryBatchSource } from './DurableLibraryBatches'

export const MAX_LIBRARY_CLIPBOARD_BYTES = 64 * 1024 * 1024
/** Only the isolated preload constructs disk paths from actual OS-backed File objects. */
export type GrantedLibraryFile = Readonly<{ kind: 'path'; path: string; name?: string } | { kind: 'bytes'; bytes: ArrayBuffer; name: string }>
type Source = Omit<LibraryBatchSource, 'id'> & { owned?: true; byteLength?: number }
type Selection = Readonly<{ version: 1; batchId: string; target: LibraryImportTarget; sources: readonly Source[]; connectionFingerprint?: string }>
const sha = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')
const selectionId = (batchId: string): string => `library-selection:${sha(batchId)}`
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

/** The write-ahead selection owns clipboard files even before a batch can be accepted. */
export class LibrarySelectionAdmission {
  readonly directory: string
  private readonly gates = new Map<string, Promise<unknown>>()
  constructor(dataDirectory: string, private readonly store: WorkbenchStorePort, private readonly batches: DurableLibraryBatches) { this.directory = join(resolve(dataDirectory), 'workbench', 'incoming') }

  accept(batchId: string, target: LibraryImportTarget, files: readonly GrantedLibraryFile[], connectionFingerprint?: string): Promise<LibraryImportBatch> {
    return this.exclusive(batchId, async () => {
      libraryIdentity(batchId)
      if (!Array.isArray(files) || files.length < 1 || files.length > 500) throw new WorkbenchInputError('batch_size_limit', 'Choose between 1 and 500 files.')
      let totalBytes = 0
      const sources: Source[] = files.map((value, index) => {
        if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_file_source', 'Select or drop an actual file.')
        if (value.kind === 'path') {
          if (typeof value.path !== 'string' || value.path.length > 32768 || /[\u0000-\u001f]/u.test(value.path) || !isAbsolute(value.path)) throw new WorkbenchInputError('invalid_file_source', 'Select or drop an actual local file.')
          return { name: libraryName(basename(value.path).slice(0, 240)), filePath: value.path }
        }
        if (value.kind !== 'bytes' || !(value.bytes instanceof ArrayBuffer) || typeof value.name !== 'string') throw new WorkbenchInputError('invalid_file_source', 'The pasted file is invalid.')
        totalBytes += value.bytes.byteLength
        if (totalBytes > MAX_LIBRARY_CLIPBOARD_BYTES) throw new WorkbenchInputError('clipboard_size_limit', 'Pasted files exceed 64 MiB. Import them using the file picker instead.')
        const name = libraryName(basename(value.name).slice(0, 240))
        const extension = /^\.[a-z0-9]{1,12}$/iu.test(extname(name)) ? extname(name).toLowerCase() : '.bin'
        return { name, filePath: join(this.directory, `${sha(batchId)}-${index}${extension}`), expectedContentHash: sha(new Uint8Array(value.bytes)), byteLength: value.bytes.byteLength, owned: true }
      })
      const intent: Selection = { version: 1, batchId, target, sources, ...(connectionFingerprint ? { connectionFingerprint } : {}) }
      let operation = await this.store.workbench({ type: 'beginOperation', input: { id: selectionId(batchId), kind: 'library_selection', fingerprint: workbenchFingerprint(intent), state: 'preparing', privateData: intent, publicResult: { count: files.length } } })
      const accepted = await this.store.workbench({ type: 'getOperation', input: { id: batchId } })
      if (accepted) {
        const batch = await this.batches.get(batchId)
        if (operation.state === 'preparing') await this.update(operation, 'accepted')
        return batch
      }
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const info = await lstat(this.directory)
      if (!info.isDirectory() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_content_directory', 'The import directory is not a regular directory.')
      for (let index = 0; index < sources.length; index += 1) {
        const source = sources[index]!, file = files[index]!
        if (!source.owned || file.kind !== 'bytes') continue
        const filePath = this.ownedPath(batchId, index, source)
        try {
          const previous = await lstat(filePath)
          if (!previous.isFile() || previous.isSymbolicLink() || previous.size !== source.byteLength || sha(await readFile(filePath)) !== source.expectedContentHash) throw new WorkbenchInputError('source_changed', 'A pending clipboard file changed. Its contents have been preserved.')
          continue
        } catch (error) { if (!missing(error)) throw error }
        const handle = await open(filePath, 'wx', 0o600)
        try { try { await handle.writeFile(new Uint8Array(file.bytes)); await handle.sync() } finally { await handle.close() } }
        catch (error) { await unlink(filePath).catch((cleanup) => { if (!missing(cleanup)) throw cleanup }); throw error }
      }
      const batch = await this.batches.start(batchId, target, sources, 'import', connectionFingerprint)
      operation = await this.update(operation, 'accepted')
      return batch
    })
  }

  async recover(): Promise<void> {
    // Recovery admits interrupted rows, but never performs a provider upload. Missing
    // clipboard bytes remain explicit failed/reselectable sources, not silently lost rows.
    for (;;) {
      const operations = await this.store.workbench({ type: 'listOperations', input: { kinds: ['library_selection'], state: 'preparing', limit: 500 } })
      if (!operations.length) break
      for (const operation of operations) {
        const intent = this.parse(operation.privateData)
        await this.batches.start(intent.batchId, intent.target, intent.sources, 'import', intent.connectionFingerprint, true)
        await this.update(operation, 'accepted')
      }
    }
    const pending = await this.store.workbench({ type: 'listOperations', input: { kinds: ['library_selection'], state: 'accepted', limit: 500 } })
    for (const operation of pending) {
      const intent = this.parse(operation.privateData)
      const batch = await this.batches.get(intent.batchId)
      if (batch.state === 'completed') await this.cleanupCompleted(batch)
    }
  }

  cleanupCompleted(batch: LibraryImportBatch): Promise<void> {
    if (batch.state !== 'completed') return Promise.resolve()
    return this.exclusive(batch.id, async () => {
      const operation = await this.store.workbench({ type: 'getOperation', input: { id: selectionId(batch.id) } })
      if (!operation || operation.state === 'cleaned') return
      const intent = this.parse(operation.privateData)
      for (let index = 0; index < intent.sources.length; index += 1) {
        const source = intent.sources[index]!
        if (!source.owned) continue
        const filePath = this.ownedPath(batch.id, index, source)
        try {
          const info = await lstat(filePath)
          if (!info.isFile() || info.isSymbolicLink() || info.size !== source.byteLength || sha(await readFile(filePath)) !== source.expectedContentHash) throw new WorkbenchInputError('source_changed', 'An owned clipboard file changed and was not removed automatically.')
          await unlink(filePath)
        } catch (error) { if (!missing(error)) throw error }
      }
      await this.update(operation, 'cleaned')
    })
  }
  private ownedPath(batchId: string, index: number, source: Source): string {
    const extension = extname(source.name).toLowerCase()
    const expected = join(this.directory, `${sha(batchId)}-${index}${/^\.[a-z0-9]{1,12}$/iu.test(extension) ? extension : '.bin'}`)
    if (source.filePath !== expected || !/^[a-f0-9]{64}$/u.test(source.expectedContentHash ?? '') || !Number.isSafeInteger(source.byteLength) || source.byteLength! < 0 || source.byteLength! > MAX_LIBRARY_CLIPBOARD_BYTES) throw new WorkbenchInputError('selection_record_invalid', 'The import selection ownership record is invalid.')
    return expected
  }
  private parse(value: unknown): Selection {
    if (!libraryRecord(value) || value.version !== 1 || typeof value.batchId !== 'string' || !libraryRecord(value.target) || !Array.isArray(value.sources) || value.sources.length > 500) throw new WorkbenchInputError('selection_record_invalid', 'The import selection record is damaged.')
    return value as unknown as Selection
  }
  private update(operation: WorkbenchOperation, state: string): Promise<WorkbenchOperation> { return this.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData: operation.privateData, publicResult: operation.publicResult } }) }
  private exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
    const task = (this.gates.get(id) ?? Promise.resolve()).catch(() => {}).then(action)
    this.gates.set(id, task)
    void task.finally(() => { if (this.gates.get(id) === task) this.gates.delete(id) }).catch(() => {})
    return task
  }
}
