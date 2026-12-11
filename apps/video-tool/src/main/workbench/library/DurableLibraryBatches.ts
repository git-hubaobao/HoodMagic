import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { LibraryEntry, LibraryImportBatch, LibraryImportItem, LibraryImportTarget } from '../../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryRecord, libraryScopeKey, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'

export type LibraryBatchSource = Readonly<{ id: string; name: string; filePath?: string; entryId?: string; expectedContentHash?: string }>
export type LibraryBatchPrivateData = Readonly<{ version: 1; target: LibraryImportTarget; sources: readonly LibraryBatchSource[]; mode: 'import' | 'upload'; connectionFingerprint?: string }>
export type LibraryBatchProcessor = (source: LibraryBatchSource, target: LibraryImportTarget, context: { operationId: string; connectionFingerprint?: string; signal: AbortSignal; onPhase(state: 'preparing' | 'uploading' | 'registering'): Promise<void> }) => Promise<{ entry: LibraryEntry; reused: boolean; placementId?: string; entryRevision?: number }>
type Running = { operation: WorkbenchOperation; abort: AbortController; queue: Promise<unknown>; cancellationRequested: boolean; work?: Promise<void> }
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'not_started'])
const batchFromOperation = (operation: WorkbenchOperation): LibraryImportBatch => {
  const value = operation.publicResult
  if (!libraryRecord(value) || value.id !== operation.id || !Array.isArray(value.items) || value.items.length > 500) throw new WorkbenchInputError('batch_record_invalid', 'The import batch record is damaged.')
  return value as unknown as LibraryImportBatch
}
const privateFromOperation = (operation: WorkbenchOperation): LibraryBatchPrivateData => {
  const value = operation.privateData
  if (!libraryRecord(value) || value.version !== 1 || !Array.isArray(value.sources) || value.sources.length > 500 || !libraryRecord(value.target) || !['import', 'upload'].includes(String(value.mode))) throw new WorkbenchInputError('batch_record_invalid', 'The private import record is damaged.')
  return value as unknown as LibraryBatchPrivateData
}

/** Batches persist every accepted item; a lost IPC response never restarts completed work. */
export class DurableLibraryBatches {
  private readonly running = new Map<string, Running>()
  private disposed = false
  constructor(private readonly store: WorkbenchStorePort, private readonly processor: LibraryBatchProcessor, private readonly changed: (batch?: LibraryImportBatch) => void = () => {}) {}

  async start(operationId: string, target: LibraryImportTarget, sources: readonly Omit<LibraryBatchSource, 'id'>[], mode: 'import' | 'upload' = 'import', connectionFingerprint?: string, paused = false): Promise<LibraryImportBatch> {
    libraryIdentity(operationId); libraryScopeKey(target.scope)
    if (this.disposed) throw new WorkbenchInputError('runtime_closing', 'The library is closing.')
    if (!sources.length || sources.length > 500) throw new WorkbenchInputError('batch_size_limit', 'Choose between 1 and 500 files. Larger batches can be imported in separate selections.')
    if (connectionFingerprint !== undefined && !/^[a-f0-9]{64}$/u.test(connectionFingerprint)) throw new WorkbenchInputError('invalid_connection_binding', 'A verified storage connection binding is required.')
    const fingerprint = workbenchFingerprint({ target, sources, mode, ...(connectionFingerprint ? { connectionFingerprint } : {}) })
    const previous = await this.store.workbench({ type: 'getOperation', input: { id: operationId } })
    const now = new Date().toISOString()
    const assigned = sources.map((source) => ({ ...source, id: randomUUID(), name: basename(source.name).slice(0, 240) || 'File' }))
    const batch: LibraryImportBatch = {
      ...(target.category ? { category: target.category } : {}),
      id: operationId, scope: target.scope, folderId: target.folderId, state: paused ? 'interrupted' : 'running', cancelRequested: false, createdAt: now, updatedAt: now,
      items: assigned.map((source, index) => ({ id: source.id, name: source.name, state: !paused && index < 100 ? 'queued' : 'not_started', ...(paused ? { reason: 'interrupted' as const, retryable: true } : index >= 100 ? { reason: 'batch_limit' as const, retryable: true } : {}) })),
    }
    const operation = await this.store.workbench({ type: 'beginOperation', input: { id: operationId, kind: mode === 'import' ? 'library_import' : 'library_upload', fingerprint, state: batch.state, privateData: { version: 1, target, sources: assigned, mode, ...(connectionFingerprint ? { connectionFingerprint } : {}) } satisfies LibraryBatchPrivateData, publicResult: batch } })
    // An existing operation is observed, not implicitly restarted. Explicit retry owns resumption.
    if (!paused && !previous && !this.running.has(operation.id) && batchFromOperation(operation).items.some((item) => item.state === 'queued')) this.run(operation)
    return batchFromOperation(operation)
  }

  activeTargets(): readonly LibraryImportTarget[] { return [...this.running.values()].map((active) => privateFromOperation(active.operation).target) }

  async get(id: string): Promise<LibraryImportBatch> {
    const operation = await this.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(id) } })
    if (!operation || !['library_import', 'library_upload'].includes(operation.kind)) throw new WorkbenchInputError('batch_missing', 'The import batch no longer exists.')
    return batchFromOperation(operation)
  }
  async list(): Promise<readonly LibraryImportBatch[]> {
    return (await this.store.workbench({ type: 'listOperations', input: { kinds: ['library_import', 'library_upload'], limit: 100 } })).map(batchFromOperation)
  }
  async cancel(id: string): Promise<LibraryImportBatch> {
    const active = this.running.get(id)
    if (active) {
      active.cancellationRequested = true
      active.abort.abort(new WorkbenchInputError('import_cancelled', 'The import was cancelled.'))
      await this.persist(active, (batch) => ({ ...batch, cancelRequested: true }))
      return batchFromOperation(active.operation)
    }
    const operation = await this.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(id) } })
    if (!operation || !['library_import', 'library_upload'].includes(operation.kind)) throw new WorkbenchInputError('batch_missing', 'The import batch no longer exists.')
    const current = batchFromOperation(operation)
    if (current.state === 'completed') return current
    const next = { ...current, state: 'cancelled' as const, cancelRequested: true, updatedAt: new Date().toISOString(), items: current.items.map((item) => item.state === 'succeeded' || item.state === 'failed' ? item : { ...item, state: 'cancelled' as const, retryable: true }) }
    const saved = await this.store.workbench({ type: 'updateOperation', input: { id, expectedRevision: operation.revision, state: 'cancelled', privateData: operation.privateData, publicResult: next } })
    this.changed(); return batchFromOperation(saved)
  }
  async retry(id: string): Promise<LibraryImportBatch> {
    if (this.running.has(id)) return this.get(id)
    if (this.disposed) throw new WorkbenchInputError('runtime_closing', 'The library is closing.')
    const operation = await this.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(id) } })
    if (!operation || !['library_import', 'library_upload'].includes(operation.kind)) throw new WorkbenchInputError('batch_missing', 'The import batch no longer exists.')
    privateFromOperation(operation)
    const current = batchFromOperation(operation)
    let count = 0
    const items = current.items.map((item): LibraryImportItem => {
      if (item.state === 'succeeded' || item.retryable === false || count >= 100) return item
      count += 1
      return { id: item.id, name: item.name, state: 'queued' }
    })
    if (!count) return current
    const next: LibraryImportBatch = { ...current, items, state: 'running', cancelRequested: false, updatedAt: new Date().toISOString() }
    const saved = await this.store.workbench({ type: 'updateOperation', input: { id, expectedRevision: operation.revision, state: 'running', privateData: operation.privateData, publicResult: next } })
    this.run(saved); return batchFromOperation(saved)
  }
  async recoverInterrupted(): Promise<void> {
    if (this.running.size) throw new WorkbenchInputError('recovery_requires_idle_runtime', 'Batch recovery must finish before accepting new work.')
    let recovered = false
    for (;;) {
      const operations = await this.store.workbench({ type: 'listOperations', input: { kinds: ['library_import', 'library_upload'], state: 'running', limit: 500 } })
      if (!operations.length) break
      for (const operation of operations) {
        const current = batchFromOperation(operation)
        const next: LibraryImportBatch = { ...current, state: 'interrupted', updatedAt: new Date().toISOString(), items: current.items.map((item) => TERMINAL.has(item.state) ? item : { id: item.id, name: item.name, state: 'not_started', reason: 'interrupted', retryable: true }) }
        await this.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: 'interrupted', privateData: operation.privateData, publicResult: next } })
        recovered = true
      }
    }
    if (recovered) this.changed()
  }
  async dispose(): Promise<void> {
    this.disposed = true
    for (const active of this.running.values()) { active.cancellationRequested = true; active.abort.abort() }
    await Promise.allSettled([...this.running.values()].map((active) => active.work ?? Promise.resolve()))
  }

  private run(operation: WorkbenchOperation): void {
    if (this.running.has(operation.id) || this.disposed) return
    const active: Running = { operation, abort: new AbortController(), queue: Promise.resolve(), cancellationRequested: false }
    this.running.set(operation.id, active)
    active.work = this.process(active).catch(() => {
      // The last acknowledged per-item record remains durable. A restart marks the
      // operation interrupted; never convert a storage failure into successful work.
      console.error('[workbench import] operation stopped before its next durable acknowledgement')
    }).finally(() => { this.running.delete(operation.id); this.changed() })
    this.changed()
  }
  private async process(active: Running): Promise<void> {
    const privateData = privateFromOperation(active.operation)
    const items = batchFromOperation(active.operation).items.filter((item) => item.state === 'queued')
    for (const item of items) {
      if (active.cancellationRequested || this.disposed) break
      const source = privateData.sources.find((entry) => entry.id === item.id)
      if (!source) throw new WorkbenchInputError('batch_source_missing', 'An import source identity is missing.')
      try {
        await this.setItem(active, item.id, { state: 'preparing' })
        const result = await this.processor(source, privateData.target, { operationId: active.operation.id, ...(privateData.connectionFingerprint ? { connectionFingerprint: privateData.connectionFingerprint } : {}), signal: active.abort.signal, onPhase: (state) => this.setItem(active, item.id, { state }) })
        // Acceptance is committed even if cancellation arrived while the remote server was finishing.
        await this.setItem(active, item.id, {
          state: 'succeeded', entryId: result.entry.id, entryRevision: result.entryRevision ?? result.entry.revision,
          ...(result.placementId ? { placementId: result.placementId } : {}), reusedExisting: result.reused, progress: 1,
        })
      } catch (error) {
        const cancelled = active.abort.signal.aborted
        const code = error instanceof WorkbenchInputError ? error.code : (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'source_unavailable' : 'import_failed'
        await this.setItem(active, item.id, { state: cancelled ? 'cancelled' : 'failed', errorCode: cancelled ? 'import_cancelled' : code, retryable: !(error instanceof WorkbenchInputError && ['invalid_file_source', 'invalid_content', 'unsupported_text_encoding', 'connection_target_changed'].includes(error.code)) })
      }
    }
    await this.persist(active, (batch) => {
      const items = batch.items.map((item): LibraryImportItem => ['queued', 'preparing', 'uploading', 'registering'].includes(item.state) ? { id: item.id, name: item.name, state: 'not_started', reason: this.disposed ? 'interrupted' : 'paused', retryable: true } : item)
      const state = this.disposed ? 'interrupted' : active.cancellationRequested ? 'cancelled' : items.every((item) => item.state === 'succeeded') ? 'completed' : 'partial'
      return { ...batch, items, state, cancelRequested: active.cancellationRequested }
    })
  }
  private async setItem(active: Running, id: string, patch: Partial<LibraryImportItem>): Promise<void> {
    await this.persist(active, (batch) => ({ ...batch, items: batch.items.map((item) => item.id === id ? { ...item, ...patch } : item) }))
  }
  private persist(active: Running, update: (current: LibraryImportBatch) => LibraryImportBatch): Promise<void> {
    const task = active.queue.catch(() => {}).then(async () => {
      const next = { ...update(batchFromOperation(active.operation)), updatedAt: new Date().toISOString() }
      active.operation = await this.store.workbench({ type: 'updateOperation', input: { id: active.operation.id, expectedRevision: active.operation.revision, state: next.state, privateData: active.operation.privateData, publicResult: next } })
      this.changed(batchFromOperation(active.operation))
    })
    active.queue = task
    return task
  }
}
