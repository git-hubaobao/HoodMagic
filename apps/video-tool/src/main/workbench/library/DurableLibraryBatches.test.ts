import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry, LibraryImportBatch } from '../../../shared/workbench/libraryContracts'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { DurableLibraryBatches, type LibraryBatchProcessor } from './DurableLibraryBatches'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const target = { scope: { kind: 'local' as const }, folderId: null }
const entry = (name: string): LibraryEntry => ({ id: name, title: name, source: { kind: 'managed_file', fileId: name }, contentKind: 'text', availability: 'available', revision: 1, createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z' })
const sources = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `source-${index}.txt`, filePath: join(tmpdir(), `source-${index}.txt`) }))
async function fixture(processor: LibraryBatchProcessor) {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-batches-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  const changed = vi.fn()
  const batch = new DurableLibraryBatches(db, processor, changed); cleanup.push(() => batch.dispose())
  const settled = async (id = 'batch-A'): Promise<LibraryImportBatch> => { let value!: LibraryImportBatch; await vi.waitFor(async () => { value = await batch.get(id); expect(value.state).not.toBe('running') }, { timeout: 5000, interval: 5 }); return value }
  return { db, batch, changed, settled }
}

describe('persistent library batch acceptance and recovery', () => {
  it('persists the exact accepted placement and entry revision across duplicate delivery and restart', async () => {
    const process = vi.fn<LibraryBatchProcessor>(async (source) => ({
      entry: { ...entry(source.name), revision: 8 }, reused: true,
      placementId: 'accepted-placement', entryRevision: 3,
    }))
    const f = await fixture(process)
    await f.batch.start('batch-A', target, sources(1))
    const done = await f.settled()
    expect(done.items[0]).toMatchObject({ entryId: 'source-0.txt', placementId: 'accepted-placement', entryRevision: 3 })
    expect(await f.batch.start('batch-A', target, sources(1))).toEqual(done)
    await f.batch.dispose()
    const reopened = new DurableLibraryBatches(f.db, process)
    cleanup.push(() => reopened.dispose())
    expect(await reopened.get('batch-A')).toEqual(done)
    expect(await reopened.retry('batch-A')).toEqual(done)
    expect(process).toHaveBeenCalledOnce()
  })
  it.each([1, 20, 21, 50])('records and imports every one of %i selected files without truncating the selection', async (count) => {
    const process = vi.fn<LibraryBatchProcessor>(async (source) => ({ entry: entry(source.name), reused: false }))
    const f = await fixture(process)
    const accepted = await f.batch.start('batch-A', target, sources(count))
    expect(accepted.items).toHaveLength(count)
    const done = await f.settled()
    expect(done.state).toBe('completed'); expect(done.items.filter((item) => item.state === 'succeeded')).toHaveLength(count)
    expect(process).toHaveBeenCalledTimes(count)
    expect(await f.batch.start('batch-A', target, sources(count))).toEqual(done)
    expect(process).toHaveBeenCalledTimes(count)
    expect(f.changed).toHaveBeenCalled()
  })
  it('rejects an empty or oversized direct batch without accepting an invisible operation', async () => {
    const f = await fixture(async (source) => ({ entry: entry(source.name), reused: false }))
    await expect(f.batch.start('batch-empty', target, [])).rejects.toMatchObject({ code: 'batch_size_limit' })
    await expect(f.batch.start('batch-large', target, sources(501))).rejects.toMatchObject({ code: 'batch_size_limit' })
    expect(await f.batch.list()).toEqual([])
  })
  it('continues after one failure and retries only failed items, preserving accepted entry IDs', async () => {
    const seen = new Map<string, number>()
    const f = await fixture(async (source) => {
      const count = (seen.get(source.name) ?? 0) + 1; seen.set(source.name, count)
      if (source.name === 'source-1.txt' && count === 1) throw new Error('Injected I/O failure')
      return { entry: entry(source.name), reused: count > 1 }
    })
    await f.batch.start('batch-A', target, sources(3))
    const partial = await f.settled()
    expect(partial.items.map((item) => item.state)).toEqual(['succeeded', 'failed', 'succeeded'])
    await f.batch.retry('batch-A')
    const done = await f.settled()
    expect(done.state).toBe('completed')
    expect([...seen.values()]).toEqual([1, 2, 1])
    expect(done.items[0]!.entryId).toBe(partial.items[0]!.entryId)
    expect(done.items[2]!.entryId).toBe(partial.items[2]!.entryId)
  })
  it('does not automatically retry an invalid source that requires a new selection', async () => {
    const process = vi.fn<LibraryBatchProcessor>(async () => { throw new WorkbenchInputError('invalid_file_source', 'Choose a regular file.') })
    const f = await fixture(process)
    await f.batch.start('batch-A', target, sources(1)); await f.settled()
    const value = await f.batch.retry('batch-A')
    expect(value.items[0]!.retryable).toBe(false); expect(process).toHaveBeenCalledOnce()
  })
  it('makes the import limit explicit and permits a later chunk without repeating successful items', async () => {
    const process = vi.fn<LibraryBatchProcessor>(async (source) => ({ entry: entry(source.name), reused: false }))
    const f = await fixture(process)
    await f.batch.start('batch-A', target, sources(105))
    const first = await f.settled()
    expect(first.items).toHaveLength(105)
    expect(first.items.slice(100).every((item) => item.reason === 'batch_limit' && item.state === 'not_started')).toBe(true)
    await f.batch.retry('batch-A'); expect((await f.settled()).state).toBe('completed')
    expect(process).toHaveBeenCalledTimes(105)
  })
  it('keeps an accepted result when cancellation arrives during its final acknowledgement', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const process = vi.fn<LibraryBatchProcessor>(async (source) => { await gate; return { entry: entry(source.name), reused: false } })
    const f = await fixture(process)
    await f.batch.start('batch-A', target, sources(3))
    await vi.waitFor(() => expect(process).toHaveBeenCalledOnce())
    await f.batch.cancel('batch-A'); release()
    const done = await f.settled()
    expect(done.items[0]).toMatchObject({ state: 'succeeded', entryId: 'source-0.txt' })
    expect(done.items.slice(1).every((item) => item.state === 'not_started')).toBe(true)
    expect(done.state).toBe('cancelled')
  })
  it('does not implicitly execute an accepted revision-one operation after a restart or a repeated IPC', async () => {
    const process = vi.fn<LibraryBatchProcessor>(async (source) => ({ entry: entry(source.name), reused: false }))
    const f = await fixture(process)
    const now = new Date().toISOString()
    const { workbenchFingerprint } = await import('../SqliteWorkbenchRecords')
    const selected = sources(1)
    await f.db.workbench({ type: 'beginOperation', input: { id: 'batch-A', kind: 'library_import', fingerprint: workbenchFingerprint({ target, sources: selected, mode: 'import' }), state: 'running', privateData: { version: 1, target, sources: [{ ...selected[0], id: 'source-ID' }], mode: 'import' }, publicResult: { id: 'batch-A', scope: target.scope, folderId: null, state: 'running', cancelRequested: false, createdAt: now, updatedAt: now, items: [{ id: 'source-ID', name: 'source-0.txt', state: 'queued' }] } } })
    await f.batch.start('batch-A', target, selected)
    expect(process).not.toHaveBeenCalled()
    await f.batch.recoverInterrupted()
    expect((await f.batch.get('batch-A')).items[0]).toMatchObject({ state: 'not_started', reason: 'interrupted' })
    expect(process).not.toHaveBeenCalled()
    await f.batch.retry('batch-A'); expect((await f.settled()).state).toBe('completed')
    expect(process).toHaveBeenCalledOnce()
  })
  it('rejects reuse of an operation ID with a different target instead of retargeting pending work', async () => {
    const f = await fixture(async (source) => ({ entry: entry(source.name), reused: false }))
    await f.batch.start('batch-A', target, sources(1)); await f.settled()
    await expect(f.batch.start('batch-A', { scope: { kind: 'cloud', connectionId: 'different' }, folderId: null }, sources(1))).rejects.toMatchObject({ code: 'operation_conflict' })
  })
})
