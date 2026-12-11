import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { AssetGroup, AssetItem } from '@hoodmagic/video-core'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { ProjectCleanupCoordinator } from './projectCleanup'
import {
  listCompleteRemoteAssets,
  refreshAssetCacheFromRemote,
  refreshCompleteAssetCacheFromRemote,
} from './videoToolDataMutations'
import { VideoToolDataStore } from './videoToolDataStore'
import { WorkflowRepository } from './workflows/workflowRepository'

const temporaryDirectories: string[] = []
const assetIpcSource = readFileSync(new URL('./assets/registerAssetLibraryIpc.ts', import.meta.url), 'utf8')
const sharedSource = readFileSync(new URL('../shared/video.ts', import.meta.url), 'utf8')
const preloadSource = readFileSync(new URL('../preload/index.ts', import.meta.url), 'utf8')
const assetLibraryActionsSource = readFileSync(
  new URL('../renderer/src/views/assetLibraryActions.ts', import.meta.url),
  'utf8',
)

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const createRemoteAsset = (id: number, assetType: AssetItem['assetType'] = 'Image'): AssetItem => ({
  id: `asset-${id}`,
  name: `Asset ${id}`,
  assetUrl: `asset://asset-${id}`,
  url: `https://cdn.example.com/asset-${id}.png`,
  assetType,
  status: 'Active',
  sourceType: 'remote',
})

const createDataStore = async (prefix: string) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), prefix))
  temporaryDirectories.push(dataDirectory)
  return new VideoToolDataStore(join(dataDirectory, 'data.json'))
}

const seedAssetCache = async (dataStore: VideoToolDataStore, groups: AssetGroup[], items: AssetItem[]) => {
  await dataStore.transact((data) => ({
    ...data,
    assetCache: { groups, items, updatedAt: '2026-07-14T00:00:00.000Z' },
  }))
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('video-tool targeted data mutations', () => {
  test('keeps historical grouped reads local without reconnecting the retired private inventory API', () => {
    expect(assetIpcSource).toContain('(await dependencies.readData()).assetCache.items')
    expect(assetIpcSource).toContain('request?.groupId === undefined ? true : asset.groupId === request.groupId')
    expect(assetIpcSource).not.toContain('getAssetContext')
    expect(assetIpcSource).not.toContain('assetLibraryRuntime')
    expect(assetIpcSource).not.toContain('listCompleteRemoteAssets(')
    expect(assetIpcSource).not.toContain('refreshCompleteAssetCacheFromRemote(')
  })

  test('keeps all-pages refresh internal while Asset Library requests bounded pages', () => {
    expect(sharedSource).toContain('export type VideoToolAssetListRequest = AssetListRequest & {')
    expect(sharedSource).toContain('allPages?: boolean')
    expect(sharedSource).toContain('forceRefresh?: boolean')
    expect(sharedSource).toContain('listAssets: (request?: VideoToolAssetListRequest) => Promise<AssetListResult>')
    expect(preloadSource).toContain('type VideoToolAssetListRequest')
    expect(preloadSource).toContain('listAssets: (request?: VideoToolAssetListRequest) =>')
    const groupLoader = assetLibraryActionsSource.slice(
      assetLibraryActionsSource.indexOf('const loadAssetsForGroup'),
      assetLibraryActionsSource.indexOf('const selectGroup'),
    )
    expect(groupLoader).not.toContain('allPages: true')
    expect(groupLoader).toContain('pageNumber: requestedPage')
    expect(groupLoader).toContain('pageSize: VIRTUAL_HUMAN_ASSET_PAGE_SIZE')
  })

  test('aggregates more than 200 grouped mixed-media assets without touching the global cache', async () => {
    const dataStore = await createDataStore('hoodmagic-complete-group-assets-')
    const cachedGroups: AssetGroup[] = [{ id: 1, name: 'Cached group', assetCount: 1 }]
    const cachedItems = [createRemoteAsset(900)]
    await seedAssetCache(dataStore, cachedGroups, cachedItems)
    const transact = vi.spyOn(dataStore, 'transact')
    const mixedAsset = (id: number) => createRemoteAsset(id, (['Image', 'Video', 'Audio'] as const)[(id - 1) % 3])
    const pages = new Map([
      [1, Array.from({ length: 100 }, (_, index) => mixedAsset(index + 1))],
      [2, Array.from({ length: 100 }, (_, index) => mixedAsset(index + 101))],
      [3, [mixedAsset(200), ...Array.from({ length: 99 }, (_, index) => mixedAsset(index + 201))]],
      [4, Array.from({ length: 100 }, (_, index) => mixedAsset(index + 300))],
      [5, Array.from({ length: 26 }, (_, index) => mixedAsset(index + 400))],
    ])
    const listAssets = vi.fn(async (request: { groupId?: number; pageNumber: number; pageSize: number }) => ({
      items: pages.get(request.pageNumber) ?? [],
      rejectedItems: [],
      totalCount: 425,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    const result = await listCompleteRemoteAssets(listAssets, { groupId: 7 })

    expect(listAssets.mock.calls.map(([request]) => request)).toEqual([
      { groupId: 7, pageNumber: 1, pageSize: 100 },
      { groupId: 7, pageNumber: 2, pageSize: 100 },
      { groupId: 7, pageNumber: 3, pageSize: 100 },
      { groupId: 7, pageNumber: 4, pageSize: 100 },
      { groupId: 7, pageNumber: 5, pageSize: 100 },
    ])
    expect(result.items.map(({ id }) => id)).toEqual(Array.from({ length: 425 }, (_, index) => `asset-${index + 1}`))
    expect(new Set(result.items.map(({ assetType }) => assetType))).toEqual(new Set(['Image', 'Video', 'Audio']))
    expect(transact).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: { groups: cachedGroups, items: cachedItems },
    })
  })

  test('rejects a no-progress grouped inventory without touching the global cache', async () => {
    const dataStore = await createDataStore('hoodmagic-repeated-group-assets-')
    const cachedGroups: AssetGroup[] = [{ id: 1, name: 'Cached group', assetCount: 1 }]
    const cachedItems = [createRemoteAsset(900)]
    await seedAssetCache(dataStore, cachedGroups, cachedItems)
    const transact = vi.spyOn(dataStore, 'transact')
    const repeatedPage = [createRemoteAsset(1), createRemoteAsset(2)]
    const listAssets = vi.fn(async (request: { groupId?: number; pageNumber: number; pageSize: number }) => ({
      items: repeatedPage,
      rejectedItems: [],
      totalCount: 5,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    await expect(listCompleteRemoteAssets(listAssets, { groupId: 7, pageSize: 2 })).rejects.toThrow(/no progress.*5/i)

    expect(listAssets.mock.calls.map(([request]) => request.pageNumber)).toEqual([1, 2])
    expect(transact).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: { groups: cachedGroups, items: cachedItems },
    })
  })

  test('aggregates every global asset page, deduplicates stable ids, and commits the complete cache once', async () => {
    const dataStore = await createDataStore('hoodmagic-complete-asset-refresh-')
    const groups: AssetGroup[] = [{ id: 7, name: 'Remote group', assetCount: 65 }]
    const pages = new Map([
      [1, Array.from({ length: 30 }, (_, index) => createRemoteAsset(index + 1))],
      [2, [createRemoteAsset(30), ...Array.from({ length: 29 }, (_, index) => createRemoteAsset(index + 31))]],
      [3, Array.from({ length: 6 }, (_, index) => createRemoteAsset(index + 60))],
    ])
    const listGroups = vi.fn(async () => groups)
    const transact = vi.spyOn(dataStore, 'transact')
    const listAssets = vi.fn(async (request: { pageNumber: number; pageSize: number }) => {
      expect(transact).not.toHaveBeenCalled()
      return {
        items: pages.get(request.pageNumber) ?? [],
        rejectedItems: [],
        totalCount: 65,
        pageNumber: request.pageNumber,
        pageSize: request.pageSize,
      }
    })

    const result = await refreshCompleteAssetCacheFromRemote(dataStore, { listGroups, listAssets }, { pageSize: 30 })

    const expectedIds = Array.from({ length: 65 }, (_, index) => `asset-${index + 1}`)
    expect(listGroups).toHaveBeenCalledTimes(1)
    expect(listAssets.mock.calls.map(([request]) => request)).toEqual([
      { pageNumber: 1, pageSize: 30 },
      { pageNumber: 2, pageSize: 30 },
      { pageNumber: 3, pageSize: 30 },
    ])
    expect(result.items.map(({ id }) => id)).toEqual(expectedIds)
    expect(result.totalCount).toBe(65)
    expect(transact).toHaveBeenCalledTimes(1)
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: {
        groups,
        items: expectedIds.map((id) => expect.objectContaining({ id })),
      },
    })
  })

  test('rejects an early empty asset page without replacing the existing cache', async () => {
    const dataStore = await createDataStore('hoodmagic-empty-asset-page-')
    const cachedGroups: AssetGroup[] = [{ id: 1, name: 'Cached group', assetCount: 1 }]
    const cachedItems = [createRemoteAsset(900)]
    await seedAssetCache(dataStore, cachedGroups, cachedItems)
    const transact = vi.spyOn(dataStore, 'transact')
    const listGroups = vi.fn(async () => [{ id: 7, name: 'Remote group', assetCount: 65 }])
    const listAssets = vi.fn(async (request: { pageNumber: number; pageSize: number }) => ({
      items: request.pageNumber === 1 ? Array.from({ length: 30 }, (_, index) => createRemoteAsset(index + 1)) : [],
      rejectedItems: [],
      totalCount: 65,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    await expect(
      refreshCompleteAssetCacheFromRemote(dataStore, { listGroups, listAssets }, { pageSize: 30 }),
    ).rejects.toThrow(/empty page.*65/i)

    expect(listGroups).toHaveBeenCalledTimes(1)
    expect(listAssets.mock.calls.map(([request]) => request.pageNumber)).toEqual([1, 2])
    expect(transact).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: { groups: cachedGroups, items: cachedItems },
    })
  })

  test('rejects a repeated no-progress asset page without replacing the existing cache', async () => {
    const dataStore = await createDataStore('hoodmagic-repeated-asset-page-')
    const cachedGroups: AssetGroup[] = [{ id: 1, name: 'Cached group', assetCount: 1 }]
    const cachedItems = [createRemoteAsset(900)]
    await seedAssetCache(dataStore, cachedGroups, cachedItems)
    const firstPage = Array.from({ length: 30 }, (_, index) => createRemoteAsset(index + 1))
    const transact = vi.spyOn(dataStore, 'transact')
    const listGroups = vi.fn(async () => [{ id: 7, name: 'Remote group', assetCount: 65 }])
    const listAssets = vi.fn(async (request: { pageNumber: number; pageSize: number }) => ({
      items: firstPage,
      rejectedItems: [],
      totalCount: 65,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    await expect(
      refreshCompleteAssetCacheFromRemote(dataStore, { listGroups, listAssets }, { pageSize: 30 }),
    ).rejects.toThrow(/no progress.*65/i)

    expect(listGroups).toHaveBeenCalledTimes(1)
    expect(listAssets.mock.calls.map(([request]) => request.pageNumber)).toEqual([1, 2])
    expect(transact).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: { groups: cachedGroups, items: cachedItems },
    })
  })

  test('enforces a finite maximum page guard without publishing a partial cache', async () => {
    const dataStore = await createDataStore('hoodmagic-max-asset-pages-')
    const cachedGroups: AssetGroup[] = [{ id: 1, name: 'Cached group', assetCount: 1 }]
    const cachedItems = [createRemoteAsset(900)]
    await seedAssetCache(dataStore, cachedGroups, cachedItems)
    const transact = vi.spyOn(dataStore, 'transact')
    const listAssets = vi.fn(async (request: { pageNumber: number; pageSize: number }) => ({
      items: [createRemoteAsset(request.pageNumber)],
      rejectedItems: [],
      totalCount: 100,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    await expect(
      refreshCompleteAssetCacheFromRemote(
        dataStore,
        { listGroups: async () => [], listAssets },
        { pageSize: 1, maxPages: 2 },
      ),
    ).rejects.toThrow(/maximum of 2 pages.*100/i)

    expect(listAssets.mock.calls.map(([request]) => request.pageNumber)).toEqual([1, 2])
    expect(transact).not.toHaveBeenCalled()
    await expect(dataStore.read()).resolves.toMatchObject({
      assetCache: { groups: cachedGroups, items: cachedItems },
    })
  })

  test('preserves quarantined item diagnostics with absolute indexes across pages', async () => {
    const listAssets = vi.fn(async (request: { groupId?: number; pageNumber: number; pageSize: number }) => ({
      items: [createRemoteAsset(request.pageNumber)],
      rejectedItems: [
        {
          index: 1,
          reason: `invalid page ${request.pageNumber} record`,
          safeSummary: { id: `invalid-${request.pageNumber}` },
        },
      ],
      totalCount: 4,
      pageNumber: request.pageNumber,
      pageSize: request.pageSize,
    }))

    const result = await listCompleteRemoteAssets(listAssets, { pageSize: 2 })

    expect(result.rejectedItems).toEqual([
      {
        index: 1,
        reason: 'invalid page 1 record',
        safeSummary: { id: 'invalid-1' },
      },
      {
        index: 3,
        reason: 'invalid page 2 record',
        safeSummary: { id: 'invalid-2' },
      },
    ])
  })

  test('does not let a deferred asset refresh overwrite a committed canvas cleanup intent', async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-targeted-data-mutation-'))
    temporaryDirectories.push(dataDirectory)
    const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
    await dataStore.transact((data) => ({
      ...data,
      workspaceItems: [
        {
          id: 'canvas-deferred-refresh',
          kind: 'canvas' as const,
          title: 'Delete during refresh',
          workflowOwnerId: 'project-deferred-refresh',
          createdAt: '2026-07-12T09:00:00.000Z',
          updatedAt: '2026-07-12T09:00:00.000Z',
          sortOrder: 0,
        },
      ],
      activeWorkspaceItem: { id: 'canvas-deferred-refresh', kind: 'canvas' as const },
    }))
    const repository = new WorkflowRepository({ dataDirectory })
    await repository.getPrimaryWorkflow('project-deferred-refresh')
    const cleanupFailure = new Error('keep the durable cleanup intent for recovery')
    vi.spyOn(repository, 'deletePrimaryWorkflow').mockRejectedValue(cleanupFailure)
    const coordinator = new ProjectCleanupCoordinator({
      dataStore,
      repository,
      now: () => '2026-07-12T10:30:00.000Z',
      onCleanupError: vi.fn(),
    })
    const remoteRefreshEntered = createDeferred<void>()
    const releaseRemoteRefresh = createDeferred<void>()
    const groups: AssetGroup[] = [{ id: 7, name: 'Remote group', assetCount: 1 }]
    const items: AssetItem[] = [
      {
        id: 'asset-after-delete',
        name: 'Remote asset',
        assetUrl: 'asset://after-delete',
        url: 'https://cdn.example.com/after-delete.png',
        assetType: 'Image',
        status: 'Active',
        sourceType: 'remote',
      },
    ]

    const refresh = refreshAssetCacheFromRemote(dataStore, async () => {
      remoteRefreshEntered.resolve()
      await releaseRemoteRefresh.promise
      return { groups, items }
    })
    await remoteRefreshEntered.promise
    await coordinator.deleteWorkspaceItem('canvas-deferred-refresh')
    await expect(dataStore.read()).resolves.toMatchObject({
      workspaceItems: [],
      pendingProjectCleanups: [
        {
          projectId: 'project-deferred-refresh',
          requestedAt: '2026-07-12T10:30:00.000Z',
        },
      ],
    })

    releaseRemoteRefresh.resolve()
    await refresh

    await expect(dataStore.read()).resolves.toMatchObject({
      workspaceItems: [],
      pendingProjectCleanups: [
        {
          projectId: 'project-deferred-refresh',
          requestedAt: '2026-07-12T10:30:00.000Z',
        },
      ],
      assetCache: { groups, items },
    })
  })
})
