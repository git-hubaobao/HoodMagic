import { readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))
import { registerAssetLibraryIpc } from './registerAssetLibraryIpc'

const sharedSource = readFileSync(new URL('../../shared/video.ts', import.meta.url), 'utf8')
const preloadSource = readFileSync(new URL('../../preload/index.ts', import.meta.url), 'utf8')

describe('asset-group listing IPC contract', () => {
  it('reports persistent provenance for local and historical groups without pretending to refresh a retired service', async () => {
    electron.ipcMain.handle.mockClear()
    const local = { id: -1000, name: 'Local', libraryKind: 'local' }
    const publicGroup = { id: -1001, name: 'Public URL', libraryKind: 'public_url' }
    const historical = { id: 7, name: 'Historical', libraryKind: 'virtual_human' }
    const fetchedAt = '2026-10-28T00:00:00.000Z'
    const readData = vi.fn(async () => ({ assetCache: { groups: [local, publicGroup, historical], items: [], updatedAt: fetchedAt } }))
    registerAssetLibraryIpc({ readData } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
    const handler = electron.ipcMain.handle.mock.calls.find(([channel]) => channel === 'video-tool:list-asset-groups')![1]
    expect(sharedSource).toContain('Promise<AssetGroupListResult>')
    expect(preloadSource).toContain("VideoToolApi['listAssetGroups']")
    for (const [kind, groups] of [['all', [local, publicGroup, historical]], ['local', [local]], ['public_url', [publicGroup]], ['virtual_human', [historical]]] as const) {
      await expect(handler({}, kind, true)).resolves.toMatchObject({
        groups, cache: { source: 'persistent', offlineSnapshot: false, fetchedAt },
      })
    }
    readData.mockRejectedValueOnce(new Error('Persistent store is unavailable.'))
    await expect(handler({}, 'all', true)).rejects.toThrow('Persistent store is unavailable.')
    expect(readData).toHaveBeenCalledTimes(5)
  })
})
