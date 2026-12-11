import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibraryPage, LibraryPreview, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { LibraryPreviewController, LibraryQueryController } from './LibraryQueryController'
import { canMoveFolder, flattenedFolders, folderPath } from './libraryPresentation'

const deferred = <T>() => { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const page = (id: string): LibraryPage => ({ items: [{ entry: { id, title: id, source: { kind: 'managed_file', fileId: id }, contentKind: 'text', availability: 'available', revision: 1, createdAt: '2026-09-30T00:00:00Z', updatedAt: '2026-09-30T00:00:00Z' }, placement: { id: `p-${id}`, entryId: id, scope: { kind: 'local' }, folderId: null, revision: 1 } }], folders: [], revision: 1, scope: { kind: 'local' }, total: 1, searchScope: 'known-library' })
const previewValue = (id: string): LibraryPreview => ({ entry: page(id).items[0]!.entry, kind: 'text', text: id })
const closes: (() => void)[] = []
afterEach(() => { closes.splice(0).forEach((close) => close()); vi.useRealTimers() })
function fixture() {
  let changed!: () => void
  const unsubscribe = vi.fn()
  const api = {
    listWorkbenchLibrary: vi.fn(async () => page('initial')),
    getWorkbenchLibraryStatus: vi.fn(async () => ({ connections: [], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' as const })),
    listWorkbenchImports: vi.fn(async () => []),
    onWorkbenchLibraryChanged: (listener: () => void) => { changed = listener; return unsubscribe },
  } as unknown as WorkbenchLibraryApi
  const controller = new LibraryQueryController(api)
  closes.push(controller.connect())
  return { api, controller, changed: () => changed(), unsubscribe }
}

describe('library query and operation ownership', () => {
  it('keeps a readable catalog visible when only the background import status fails', async () => {
    const f = fixture(); await f.controller.settled()
    vi.mocked(f.api.listWorkbenchImports).mockRejectedValueOnce(new Error('Import status failed'))
    await f.controller.refresh()
    expect(f.controller.snapshot().page?.items[0]?.entry.id).toBe('initial')
    expect(f.controller.snapshot().error).toBeUndefined()
    expect(f.controller.snapshot().backgroundError).toBeInstanceOf(Error)
  })
  it('does not report a command failure into another scope', async () => {
    const f = fixture(); await f.controller.settled()
    const pending = deferred<string>(), work = f.controller.run('old-operation', () => pending.promise)
    f.controller.setQuery({ scope: { kind: 'cloud', connectionId: 'B' } })
    await Promise.resolve()
    pending.reject(new Error('Old command failed'))
    await expect(work).rejects.toThrow()
    expect(f.controller.snapshot().actionError).toBeUndefined()
  })
  it.each(['resolve', 'reject'] as const)('does not publish a stale %s after another scope query', async (completion) => {
    const f = fixture(); await f.controller.settled()
    const first = deferred<LibraryPage>(), second = deferred<LibraryPage>()
    vi.mocked(f.api.listWorkbenchLibrary).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    f.controller.setQuery({ scope: { kind: 'local' }, search: 'A' })
    f.controller.setQuery({ scope: { kind: 'cloud', connectionId: 'B' }, search: 'B' })
    second.resolve({ ...page('B'), scope: { kind: 'cloud', connectionId: 'B' } }); await f.controller.settled()
    if (completion === 'resolve') first.resolve(page('A')); else first.reject(new Error('Late failure from A'))
    await Promise.resolve(); await Promise.resolve()
    expect(f.controller.snapshot().page!.items[0]!.entry.id).toBe('B'); expect(f.controller.snapshot().error).toBeUndefined(); expect(f.controller.snapshot().loading).toBe(false)
  })
  it('preserves command success when the list refresh fails and never submits it a second time', async () => {
    const f = fixture(); await f.controller.settled()
    vi.mocked(f.api.listWorkbenchLibrary).mockRejectedValueOnce(new Error('Read failed after commit'))
    const command = vi.fn(async () => ({ id: 'accepted' }))
    await expect(f.controller.run('command-A', command)).resolves.toEqual({ id: 'accepted' }); await f.controller.settled()
    expect(command).toHaveBeenCalledOnce(); expect(f.controller.snapshot().backgroundError).toBeInstanceOf(Error); expect(f.controller.snapshot().backgroundErrorSource).toBe('refresh'); expect(f.controller.snapshot().actionError).toBeUndefined()
  })
  it('deduplicates a repeated pending command while independently accounting for another operation', async () => {
    const f = fixture(); await f.controller.settled()
    const first = deferred<string>(), second = deferred<string>()
    const call = vi.fn(() => first.promise)
    const a = f.controller.run('A', call), again = f.controller.run('A', call), b = f.controller.run('B', () => second.promise)
    expect(a).toBe(again); expect(f.controller.snapshot().pending).toBe(2)
    first.resolve('done A'); await a; expect(f.controller.snapshot().pending).toBe(1)
    second.resolve('done B'); await b; expect(f.controller.snapshot().pending).toBe(0); expect(call).toHaveBeenCalledOnce()
  })
  it('unsubscribes and ignores completed requests after disposal; reconnection works under StrictMode', async () => {
    const f = fixture(); await f.controller.settled()
    const pending = deferred<LibraryPage>(); vi.mocked(f.api.listWorkbenchLibrary).mockReturnValueOnce(pending.promise)
    const result = f.controller.refresh(); f.controller.dispose(); const before = f.controller.snapshot()
    pending.resolve(page('late')); await result
    expect(f.controller.snapshot()).toBe(before); expect(f.unsubscribe).toHaveBeenCalledOnce()
    closes.push(f.controller.connect()); await f.controller.settled(); expect(f.controller.snapshot().loading).toBe(false)
  })
  it('coalesces change events rather than issuing a query for every per-item phase', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.controller.settled()
    vi.mocked(f.api.listWorkbenchLibrary).mockClear()
    for (let i = 0; i < 80; i += 1) f.changed()
    await vi.advanceTimersByTimeAsync(160); await f.controller.settled()
    expect(f.api.listWorkbenchLibrary).toHaveBeenCalledOnce()
  })
  it('waits for append before a deferred change refresh and keeps all 66 visible rows', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.controller.settled()
    const rows = Array.from({ length: 66 }, (_, index) => page(String(index)).items[0]!)
    const firstPage = { ...page('0'), items: rows.slice(0, 60), total: 66, nextCursor: 'first-60' }
    const lastPage = { ...page('60'), items: rows.slice(60), total: 66 }
    vi.mocked(f.api.listWorkbenchLibrary).mockResolvedValueOnce(firstPage)
    await f.controller.refresh()
    const append = deferred<LibraryPage>()
    vi.mocked(f.api.listWorkbenchLibrary).mockClear().mockReturnValueOnce(append.promise).mockResolvedValueOnce({ ...firstPage, nextCursor: 'fresh-60' }).mockResolvedValueOnce(lastPage)
    f.changed()
    const loading = f.controller.refresh(true)
    await vi.advanceTimersByTimeAsync(160)
    expect(f.api.listWorkbenchLibrary).toHaveBeenCalledTimes(1)
    append.resolve(lastPage); await loading; await f.controller.settled()
    expect(f.controller.snapshot().page?.items.map(row => row.entry.id)).toEqual(rows.map(row => row.entry.id))
    expect(f.controller.snapshot().page?.nextCursor).toBeUndefined()
    expect(f.api.listWorkbenchLibrary).toHaveBeenNthCalledWith(3, expect.objectContaining({ cursor: 'fresh-60', limit: 60 }))
  })
  it('rebuilds the loaded filtered window after a removed category and stops at its prior page bound', async () => {
    const f = fixture(); await f.controller.settled()
    const rows = Array.from({ length: 66 }, (_, index) => page(String(index)).items[0]!)
    vi.mocked(f.api.listWorkbenchLibrary).mockResolvedValueOnce({ ...page('0'), items: rows.slice(0, 60), total: 66, nextCursor: 'old-60' })
    f.controller.setQuery({ scope: { kind: 'local' }, collection: 'portrait', limit: 60 }); await f.controller.settled()
    vi.mocked(f.api.listWorkbenchLibrary).mockResolvedValueOnce({ ...page('60'), items: rows.slice(60), total: 66 })
    await f.controller.refresh(true)
    const remaining = rows.filter(row => row.entry.id !== '10')
    vi.mocked(f.api.listWorkbenchLibrary).mockClear().mockResolvedValueOnce({ ...page('0'), items: remaining.slice(0, 60), total: 65, nextCursor: 'new-60' }).mockResolvedValueOnce({ ...page('61'), items: remaining.slice(60), total: 65 })
    await f.controller.refresh(false, 'background')
    expect(f.controller.snapshot().page?.items.map(row => row.entry.id)).toEqual(remaining.map(row => row.entry.id))
    expect(f.controller.snapshot().page?.total).toBe(65)
    expect(f.api.listWorkbenchLibrary).toHaveBeenCalledTimes(2)
    expect(f.api.listWorkbenchLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ collection: 'portrait', cursor: 'new-60', limit: 60 }))
  })
  it('does not resume a queued background refresh into a newer filter', async () => {
    vi.useFakeTimers(); const f = fixture(); await f.controller.settled()
    const prior = deferred<LibraryPage>()
    vi.mocked(f.api.listWorkbenchLibrary).mockClear().mockReturnValueOnce(prior.promise).mockResolvedValueOnce(page('new-filter'))
    const work = f.controller.refresh()
    f.changed(); await vi.advanceTimersByTimeAsync(160)
    f.controller.setQuery({ scope: { kind: 'local' }, search: 'new-filter' }); await f.controller.settled()
    prior.resolve(page('old')); await work; await Promise.resolve()
    expect(f.api.listWorkbenchLibrary).toHaveBeenCalledTimes(2)
    expect(f.controller.snapshot().page?.items[0]?.entry.id).toBe('new-filter')
  })
})

describe('controlled original preview ownership', () => {
  it('does not reopen after close when a slow preview completes', async () => {
    const work = deferred<LibraryPreview>(), api = { previewWorkbenchLibrary: vi.fn(() => work.promise) }, controller = new LibraryPreviewController(api)
    const opening = controller.open('A', 'p-A'); controller.close(); work.resolve(previewValue('A')); await opening
    expect(controller.snapshot()).toEqual({ loading: false })
  })
  it('keeps the latest target and its error state when an older preview fails', async () => {
    const a = deferred<LibraryPreview>(), b = deferred<LibraryPreview>()
    const api = { previewWorkbenchLibrary: vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise) }, controller = new LibraryPreviewController(api)
    const first = controller.open('A', 'p-A'), second = controller.open('B', 'p-B')
    b.resolve(previewValue('B')); await second; a.reject(new Error('Old A failure')); await first
    expect(controller.snapshot()).toMatchObject({ target: { entryId: 'B', placementId: 'p-B' }, preview: { text: 'B' }, loading: false }); expect(controller.snapshot().error).toBeUndefined()
  })
})

describe('folder presentation', () => {
  it('uses logical hierarchy and rejects moving a folder into a descendant', () => {
    const base = { scope: { kind: 'local' as const }, revision: 1, position: 0 }
    const folders = [{ ...base, id: 'A', name: 'A', parentId: null }, { ...base, id: 'B', name: 'B', parentId: 'A' }, { ...base, id: 'C', name: 'C', parentId: 'B' }]
    expect(folderPath(folders, 'C').map((folder) => folder.id)).toEqual(['A', 'B', 'C'])
    expect(flattenedFolders(folders).map((item) => item.depth)).toEqual([0, 1, 2]); expect(flattenedFolders(folders, new Set()).length).toBe(1)
    expect(canMoveFolder(folders, 'A', 'C')).toBe(false); expect(canMoveFolder(folders, 'C', null)).toBe(true)
    expect(folderPath([{ ...folders[0]!, parentId: 'A' }], 'A')).toHaveLength(1)
  })
})
