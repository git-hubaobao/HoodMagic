import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { DurableLibraryBatches, type LibraryBatchProcessor } from './DurableLibraryBatches'
import { LibrarySelectionAdmission } from './LibrarySelectionAdmission'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const target = { scope: { kind: 'local' as const }, folderId: null }
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer
async function fixture(failure?: 'selection_ack' | 'batch_accept') {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-selection-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  let fail = true
  const port: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'beginOperation' && 'kind' in request.input && request.input.kind === 'library_import' && failure === 'batch_accept' && fail) { fail = false; throw new Error('Injected batch acceptance failure') }
    const value = await db.workbench(request)
    if (request.type === 'beginOperation' && 'kind' in request.input && request.input.kind === 'library_selection' && failure === 'selection_ack' && fail) { fail = false; throw new Error('Injected selection acknowledgement failure') }
    return value
  } }
  const process = vi.fn<LibraryBatchProcessor>(async (source) => {
    const original = await readFile(source.filePath!, 'utf8')
    return { reused: false, entry: { id: source.id, source: { kind: 'managed_file', fileId: source.id }, title: original, contentKind: 'text', availability: 'available', revision: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }
  })
  const batches = new DurableLibraryBatches(port, process); cleanup.push(() => batches.dispose())
  const admission = new LibrarySelectionAdmission(root, port, batches)
  const settled = async (id: string) => { await vi.waitFor(async () => expect((await batches.get(id)).state).not.toBe('running'), { interval: 5, timeout: 3000 }); return batches.get(id) }
  return { root, db, port, process, batches, admission, settled }
}

describe('native and clipboard library selection admission', () => {
  it('admits concurrent repeated clipboard selections only once and removes only its own completed copies', async () => {
    const f = await fixture()
    const original = join(f.root, 'original.txt'); await writeFile(original, 'Native original')
    const files = [{ kind: 'bytes' as const, name: 'pasted.txt', bytes: bytes('粘贴原件') }, { kind: 'path' as const, path: original }]
    const [a, b] = await Promise.all([f.admission.accept('batch-A', target, files), f.admission.accept('batch-A', target, files)])
    expect(a.items.map((item) => item.id)).toEqual(b.items.map((item) => item.id))
    const done = await f.settled('batch-A'); expect(done.state).toBe('completed'); expect(f.process).toHaveBeenCalledTimes(2)
    await f.admission.cleanupCompleted(done); await f.admission.cleanupCompleted(done)
    expect(await readdir(f.admission.directory)).toEqual([])
    expect(await readFile(original, 'utf8')).toBe('Native original')
    expect((await f.admission.accept('batch-A', target, files)).state).toBe('completed')
    expect(await readdir(f.admission.directory)).toEqual([])
  })
  it.each(['selection_ack', 'batch_accept'] as const)('recovers %s as visible interrupted rows without importing automatically', async (phase) => {
    const f = await fixture(phase)
    await expect(f.admission.accept('batch-A', target, [{ kind: 'bytes', name: 'pasted.txt', bytes: bytes('Recover this original') }])).rejects.toThrow('Injected')
    expect(f.process).not.toHaveBeenCalled()
    const fresh = new LibrarySelectionAdmission(f.root, f.db, f.batches)
    await fresh.recover()
    const recovered = await f.batches.get('batch-A')
    expect(recovered.state).toBe('interrupted'); expect(recovered.items).toHaveLength(1); expect(f.process).not.toHaveBeenCalled()
    await f.batches.retry('batch-A')
    const done = await f.settled('batch-A')
    expect(done.items[0]!.state).toBe(phase === 'batch_accept' ? 'succeeded' : 'failed')
    if (done.state === 'completed') await fresh.cleanupCompleted(done)
  })
  it('refuses an operation ID reuse with different clipboard bytes', async () => {
    const f = await fixture()
    await f.admission.accept('batch-A', target, [{ kind: 'bytes', name: 'same.txt', bytes: bytes('First') }]); await f.settled('batch-A')
    await expect(f.admission.accept('batch-A', target, [{ kind: 'bytes', name: 'same.txt', bytes: bytes('Second') }])).rejects.toMatchObject({ code: 'operation_conflict' })
    expect(f.process).toHaveBeenCalledOnce()
  })
  it('preserves a changed clipboard staging file rather than deleting unverified contents', async () => {
    const f = await fixture()
    await f.admission.accept('batch-A', target, [{ kind: 'bytes', name: 'pasted.txt', bytes: bytes('First') }]); const done = await f.settled('batch-A')
    const [name] = await readdir(f.admission.directory); await writeFile(join(f.admission.directory, name!), 'Changed outside the import')
    await expect(f.admission.cleanupCompleted(done)).rejects.toMatchObject({ code: 'source_changed' })
    expect(await readFile(join(f.admission.directory, name!), 'utf8')).toContain('Changed outside')
  })
  it('rejects arbitrary relative paths and oversized selections before creating an operation', async () => {
    const f = await fixture()
    await expect(f.admission.accept('batch-A', target, [{ kind: 'path', path: '../secrets.txt' }])).rejects.toMatchObject({ code: 'invalid_file_source' })
    await expect(f.admission.accept('batch-B', target, Array.from({ length: 501 }, () => ({ kind: 'path' as const, path: join(f.root, 'file.txt') })))).rejects.toMatchObject({ code: 'batch_size_limit' })
    expect(await f.db.workbench({ type: 'listOperations', input: { kinds: ['library_selection'] } })).toEqual([])
  })
})
