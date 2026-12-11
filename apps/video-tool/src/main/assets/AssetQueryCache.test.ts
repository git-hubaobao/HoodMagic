import { describe, expect, it, vi } from 'vitest'

import {
  type AssetQuery,
  AssetQueryCache,
  type AssetQueryInvalidation,
  type AssetQuerySnapshot,
  type AssetQuerySnapshotStore,
  AssetQueryUnavailableError,
  buildAssetQueryKey,
} from './AssetQueryCache'

type PageValue = {
  items: string[]
}

class TestSnapshotStore implements AssetQuerySnapshotStore<PageValue> {
  readonly snapshots = new Map<string, AssetQuerySnapshot<PageValue>>()
  readonly invalidations: AssetQueryInvalidation[] = []
  readError?: Error
  writeError?: Error

  async read(queryKey: string): Promise<unknown> {
    if (this.readError) throw this.readError
    return this.snapshots.get(queryKey)
  }

  async write(snapshot: AssetQuerySnapshot<PageValue>): Promise<void> {
    if (this.writeError) throw this.writeError
    this.snapshots.set(snapshot.queryKey, structuredClone(snapshot))
  }

  async invalidate(scope: AssetQueryInvalidation): Promise<void> {
    this.invalidations.push(structuredClone(scope))
    for (const [key, snapshot] of this.snapshots) {
      const sameOwner = snapshot.query.provider === scope.provider && snapshot.query.account === scope.account
      const sameGroup =
        scope.groups === undefined ||
        scope.groups.some((group) => typeof group === typeof snapshot.query.group && group === snapshot.query.group)
      if (sameOwner && sameGroup) this.snapshots.delete(key)
    }
  }
}

const query = (overrides: Partial<AssetQuery> = {}): AssetQuery => ({
  provider: 'hoodmagic',
  account: 'account-a',
  group: 7,
  page: { kind: 'page', number: 1, size: 30 },
  filter: { search: 'portrait', status: ['active'] },
  sort: [{ field: 'updatedAt', direction: 'desc' }],
  ...overrides,
})

const validatePage = (value: unknown): value is PageValue =>
  typeof value === 'object' &&
  value !== null &&
  'items' in value &&
  Array.isArray(value.items) &&
  value.items.every((item) => typeof item === 'string')

const createCache = (
  store: TestSnapshotStore,
  now: () => number,
  overrides: Partial<{ ttlMs: number; maxEntries: number; contractVersion: string }> = {},
): AssetQueryCache<PageValue> =>
  new AssetQueryCache({
    ttlMs: overrides.ttlMs ?? 1_000,
    maxEntries: overrides.maxEntries ?? 2,
    contractVersion: overrides.contractVersion ?? 'docs-2026-07-28',
    persistence: store,
    validateValue: validatePage,
    now,
  })

describe('asset query key', () => {
  it('is deterministic and includes provider, account, group, page, filter, and sort', () => {
    const baseline = query()
    const sameFilterDifferentOrder = query({
      filter: { status: ['active'], search: 'portrait' },
    })
    expect(buildAssetQueryKey(sameFilterDifferentOrder)).toBe(buildAssetQueryKey(baseline))

    const variants: AssetQuery[] = [
      query({ provider: 'other' }),
      query({ account: 'account-b' }),
      query({ group: 8 }),
      query({ group: '7' }),
      query({ page: { kind: 'page', number: 2, size: 30 } }),
      query({ page: { kind: 'cursor', cursor: 'next', size: 30 } }),
      query({ filter: { search: 'landscape', status: ['active'] } }),
      query({ sort: [{ field: 'name', direction: 'asc' }] }),
    ]
    expect(new Set([buildAssetQueryKey(baseline), ...variants.map(buildAssetQueryKey)])).toHaveLength(
      variants.length + 1,
    )
  })

  it('rejects ambiguous and non-JSON query input', () => {
    expect(() => buildAssetQueryKey(query({ page: { kind: 'page', number: 0, size: 30 } }))).toThrow(
      'positive safe integer',
    )
    expect(() => buildAssetQueryKey(query({ filter: { score: Number.NaN } }))).toThrow('non-finite')
    expect(() =>
      buildAssetQueryKey(
        query({
          sort: [{ field: 'name', direction: 'sideways' as 'asc' }],
        }),
      ),
    ).toThrow('must be asc or desc')
    expect(() => buildAssetQueryKey(query({ filter: new Date() as unknown as AssetQuery['filter'] }))).toThrow(
      'plain objects',
    )
    const circular: { self?: unknown } = {}
    circular.self = circular
    expect(() => buildAssetQueryKey(query({ filter: circular as AssetQuery['filter'] }))).toThrow('circular reference')
  })
})

describe('AssetQueryCache', () => {
  it('uses fresh memory entries, expires them at TTL, and records fetchedAt/contractVersion', async () => {
    let now = 0
    const store = new TestSnapshotStore()
    const cache = createCache(store, () => now)
    const fetchRemote = vi.fn(async (): Promise<PageValue> => ({ items: [`network-${now}`] }))

    const first = await cache.query(query(), fetchRemote)
    expect(first).toMatchObject({
      source: 'network',
      offlineSnapshot: false,
      fetchedAt: '1970-01-01T00:00:00.000Z',
      contractVersion: 'docs-2026-07-28',
    })
    expect(store.snapshots.get(first.queryKey)).toMatchObject({
      fetchedAt: first.fetchedAt,
      contractVersion: first.contractVersion,
    })

    now = 999
    expect(await cache.query(query(), fetchRemote)).toMatchObject({
      source: 'memory',
      value: { items: ['network-0'] },
    })
    now = 1_000
    expect(await cache.query(query(), fetchRemote)).toMatchObject({
      source: 'network',
      value: { items: ['network-1000'] },
    })
    expect(fetchRemote).toHaveBeenCalledTimes(2)
  })

  it('restores a fresh persistent snapshot after restart without a network request', async () => {
    const store = new TestSnapshotStore()
    const cachedQuery = query()
    const queryKey = buildAssetQueryKey(cachedQuery)
    store.snapshots.set(queryKey, {
      version: 1,
      queryKey,
      query: cachedQuery,
      value: { items: ['disk'] },
      fetchedAt: '1970-01-01T00:00:09.500Z',
      contractVersion: 'docs-2026-07-28',
    })
    const fetchRemote = vi.fn(async (): Promise<PageValue> => ({ items: ['network'] }))

    const result = await createCache(store, () => 10_000).query(cachedQuery, fetchRemote)

    expect(result).toMatchObject({
      source: 'persistent',
      offlineSnapshot: false,
      value: { items: ['disk'] },
    })
    expect(fetchRemote).not.toHaveBeenCalled()
  })

  it('maintains a bounded LRU and promotes a read entry before eviction', async () => {
    let now = 0
    const store = new TestSnapshotStore()
    const cache = createCache(store, () => now, { ttlMs: 10_000, maxEntries: 2 })
    const fetchRemote = vi.fn(async (): Promise<PageValue> => ({ items: [`value-${now}`] }))
    const first = query({ group: 1 })
    const second = query({ group: 2 })
    const third = query({ group: 3 })

    await cache.query(first, fetchRemote)
    now = 1
    await cache.query(second, fetchRemote)
    now = 2
    await cache.query(first, fetchRemote)
    now = 3
    await cache.query(third, fetchRemote)
    expect(cache.size).toBe(2)

    store.snapshots.clear()
    now = 4
    await cache.query(second, fetchRemote)
    expect(fetchRemote).toHaveBeenCalledTimes(4)
  })

  it('falls back to the newest compatible stale snapshot and marks it offline', async () => {
    let now = 0
    const store = new TestSnapshotStore()
    const cache = createCache(store, () => now)
    await cache.query(query(), async () => ({ items: ['online'] }))

    now = 2_000
    const result = await cache.query(query(), async () => {
      throw new Error('network unreachable')
    })

    expect(result).toMatchObject({
      source: 'offline_snapshot',
      offlineSnapshot: true,
      networkErrorMessage: 'network unreachable',
      value: { items: ['online'] },
    })
  })

  it('does not use an incompatible contract snapshot and preserves both failure causes', async () => {
    const store = new TestSnapshotStore()
    const cachedQuery = query()
    const queryKey = buildAssetQueryKey(cachedQuery)
    store.snapshots.set(queryKey, {
      version: 1,
      queryKey,
      query: cachedQuery,
      value: { items: ['old-contract'] },
      fetchedAt: '1970-01-01T00:00:00.000Z',
      contractVersion: 'docs-2026-07-27',
    })

    const outcome = createCache(store, () => 2_000).query(cachedQuery, async () => {
      throw new Error('offline')
    })

    await expect(outcome).rejects.toBeInstanceOf(AssetQueryUnavailableError)
    await expect(outcome).rejects.toMatchObject({
      cause: expect.objectContaining({ name: 'AggregateError' }),
    })
  })

  it('surfaces persistence write failure without discarding a valid network result', async () => {
    const store = new TestSnapshotStore()
    store.writeError = new Error('disk full')
    const result = await createCache(store, () => 0).query(query(), async () => ({
      items: ['network'],
    }))

    expect(result).toMatchObject({
      source: 'network',
      persistenceIssue: { operation: 'write', message: 'disk full' },
    })
  })

  it('invalidates only matching provider/account/group keys in memory and persistence', async () => {
    const store = new TestSnapshotStore()
    const cache = createCache(store, () => 0, { maxEntries: 10 })
    const queries = [
      query({ group: 1 }),
      query({ group: 1, page: { kind: 'page', number: 2, size: 30 } }),
      query({ group: 2 }),
      query({ group: null }),
      query({ account: 'account-b', group: 1 }),
      query({ provider: 'other', group: 1 }),
    ]
    for (const item of queries) {
      await cache.query(item, async () => ({ items: [buildAssetQueryKey(item)] }))
    }

    expect(await cache.invalidate({ provider: 'hoodmagic', account: 'account-a', groups: [1] })).toBe(2)
    expect(cache.size).toBe(4)
    expect(store.invalidations).toEqual([{ provider: 'hoodmagic', account: 'account-a', groups: [1] }])
    expect(store.snapshots.size).toBe(4)
  })

  it('force refresh bypasses fresh cache but still uses it as an offline fallback', async () => {
    const store = new TestSnapshotStore()
    const cache = createCache(store, () => 0)
    await cache.query(query(), async () => ({ items: ['cached'] }))

    const result = await cache.query(
      query(),
      async () => {
        throw new Error('refresh failed')
      },
      { forceRefresh: true },
    )

    expect(result).toMatchObject({
      source: 'offline_snapshot',
      offlineSnapshot: true,
      value: { items: ['cached'] },
      networkErrorMessage: 'refresh failed',
    })
  })
})
