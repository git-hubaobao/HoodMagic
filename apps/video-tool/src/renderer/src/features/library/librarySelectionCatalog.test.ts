import { describe, expect, it, vi } from 'vitest'
import type { LibraryPage, LibraryScope } from '../../../../shared/workbench/libraryContracts'
import { librarySelectionCatalogWarning, loadLibrarySelectionCatalog, type LibrarySelectionItem } from './librarySelectionCatalog'

const local: LibraryScope = { kind: 'local' }
const cloud: LibraryScope = { kind: 'cloud', connectionId: 'registered-cloud' }
const item = (id: string, scope: LibraryScope = local): LibrarySelectionItem => ({
  entry: { id: `entry-${id}`, title: id, revision: 3, contentKind: 'image', source: { kind: 'managed_file', fileId: `${id}.png` }, availability: scope.kind === 'cloud' ? 'remote' : 'available', createdAt: '2026-10-19T00:00:00Z', updatedAt: '2026-10-19T00:00:00Z' },
  placement: { id, entryId: `entry-${id}`, scope, folderId: null, revision: 1 },
})
const page = (scope: LibraryScope, items: LibrarySelectionItem[], nextCursor?: string): LibraryPage => ({ scope, items, ...(nextCursor ? { nextCursor } : {}), total: items.length, revision: 1, folders: [], searchScope: 'known-library' })
const status = async () => ({ connections: [{ id: 'registered-cloud', name: 'Archived fixture', bucket: 'fixture', archived: true, enabled: false }], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' as const })

describe('registered library selection catalog', () => {
  it('matches the local portrait collection without enumerating cloud connections', async () => {
    const connections = vi.fn(status)
    const list = vi.fn(async () => page(local, [item('portrait')]))
    const result = await loadLibrarySelectionCatalog({ getWorkbenchLibraryStatus: connections, listWorkbenchLibrary: list }, { search: 'portrait', collection: 'portrait', category: 'image' })
    expect(connections).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledOnce()
    expect(list).toHaveBeenCalledWith({ scope: local, search: 'portrait', collection: 'portrait', category: 'image', recursive: true, limit: 100 })
    expect(result.items.map(row => row.placement.id)).toEqual(['portrait'])
    expect(result.unavailableScopes).toEqual([])
  })
  it('exhausts each registered scope, including archived connections, and keeps placement identities distinct', async () => {
    const list = vi.fn(async (query: Parameters<Parameters<typeof loadLibrarySelectionCatalog>[0]['listWorkbenchLibrary']>[0]) => query.scope.kind === 'local' ? query.cursor ? page(local, [item('local-2')]) : page(local, [item('local-1')], 'next-local') : query.cursor ? page(cloud, [item('cloud-2', cloud)]) : page(cloud, [item('cloud-1', cloud)], 'next-cloud'))
    const result = await loadLibrarySelectionCatalog({ getWorkbenchLibraryStatus: status, listWorkbenchLibrary: list }, { search: 'original' })
    expect(result.items.map(value => value.placement.id)).toEqual(['local-1', 'local-2', 'cloud-1', 'cloud-2'])
    expect(result.unavailableScopes).toEqual([])
    expect(list).toHaveBeenCalledTimes(4)
    for (const [query] of list.mock.calls) expect(query).toMatchObject({ search: 'original', recursive: true, limit: 100 })
    expect(librarySelectionCatalogWarning(result, 'zh')).toBeUndefined()
  })
  it('keeps local and successfully loaded cloud pages when a later cloud page fails, and reports incomplete results', async () => {
    const result = await loadLibrarySelectionCatalog({ getWorkbenchLibraryStatus: status, listWorkbenchLibrary: async query => {
      if (query.scope.kind === 'local') return page(local, [item('usable-local')])
      if (query.cursor) throw Error('fixture connection unavailable')
      return page(cloud, [item('usable-cloud', cloud)], 'failed-next')
    } })
    expect(result.items.map(value => value.placement.id)).toEqual(['usable-local', 'usable-cloud'])
    expect(result.unavailableScopes).toEqual([cloud])
    expect(librarySelectionCatalogWarning(result, 'zh')).toContain('云端素材目录未完整加载')
  })
  it('continues local selection with a visible incomplete cloud warning when connection discovery fails', async () => {
    const list = vi.fn(async () => page(local, [item('usable-local')]))
    const result = await loadLibrarySelectionCatalog({ getWorkbenchLibraryStatus: async () => { throw Error('status unavailable') }, listWorkbenchLibrary: list })
    expect(result.items).toHaveLength(1)
    expect(list).toHaveBeenCalledOnce()
    expect(result.unavailableScopes).toEqual(['connections'])
    expect(librarySelectionCatalogWarning(result, 'en')).toContain('cloud asset catalog is incomplete')
  })
  it('bounds repeated cursors, drops deleted placements, and does not report a complete empty directory', async () => {
    const gone = { ...item('deleted'), placement: { ...item('deleted').placement, deletedAt: '2026-10-19T00:00:00Z' } }
    const list = vi.fn(async (query: Parameters<Parameters<typeof loadLibrarySelectionCatalog>[0]['listWorkbenchLibrary']>[0]) => query.scope.kind === 'cloud' ? page(cloud, []) : page(local, [item('kept'), gone], 'loop'))
    const result = await loadLibrarySelectionCatalog({ getWorkbenchLibraryStatus: status, listWorkbenchLibrary: list })
    expect(result.items.map(value => value.placement.id)).toEqual(['kept'])
    expect(result.unavailableScopes).toEqual([local])
    expect(list).toHaveBeenCalledTimes(3)
    expect(librarySelectionCatalogWarning(result, 'zh')).toContain('本地素材目录未完整加载')
  })
})
