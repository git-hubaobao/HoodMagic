import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { type AssetQuery, type AssetQuerySnapshot, buildAssetQueryKey } from './AssetQueryCache'
import { FileAssetQuerySnapshotStore } from './FileAssetQuerySnapshotStore'

type Value = { items: string[] }

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const query = (group: AssetQuery['group'], account = 'account-a', provider = 'hoodmagic'): AssetQuery => ({
  provider,
  account,
  group,
  page: { kind: 'page', number: 1, size: 30 },
  filter: null,
  sort: [],
})

const snapshot = (assetQuery: AssetQuery, fetchedAt: string): AssetQuerySnapshot<Value> => ({
  version: 1,
  queryKey: buildAssetQueryKey(assetQuery),
  query: assetQuery,
  value: { items: [`group-${String(assetQuery.group)}`] },
  fetchedAt,
  contractVersion: 'docs-2026-07-28',
})

const createStore = async (
  options: { maxSnapshots?: number; maxFileBytes?: number } = {},
): Promise<{ store: FileAssetQuerySnapshotStore<Value>; path: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-asset-query-cache-'))
  directories.push(directory)
  const path = join(directory, 'asset-query-snapshots.json')
  return {
    store: new FileAssetQuerySnapshotStore({ path, ...options }),
    path,
  }
}

describe('FileAssetQuerySnapshotStore', () => {
  it('atomically persists bounded snapshots with fetchedAt and contractVersion', async () => {
    const { store, path } = await createStore({ maxSnapshots: 2 })
    const first = snapshot(query(1), '2026-07-28T00:00:00.000Z')
    const second = snapshot(query(2), '2026-07-28T00:00:01.000Z')
    const third = snapshot(query(3), '2026-07-28T00:00:02.000Z')

    await store.write(first)
    await store.write(second)
    await store.write(third)

    await expect(store.read(first.queryKey)).resolves.toBeUndefined()
    await expect(store.read(third.queryKey)).resolves.toMatchObject({
      fetchedAt: third.fetchedAt,
      contractVersion: third.contractVersion,
      value: third.value,
    })
    const persisted = JSON.parse(await readFile(path, 'utf8')) as {
      version: number
      snapshots: Array<{ queryKey: string }>
    }
    expect(persisted).toEqual({
      version: 1,
      snapshots: [
        expect.objectContaining({ queryKey: third.queryKey }),
        expect.objectContaining({ queryKey: second.queryKey }),
      ],
    })
  })

  it('invalidates only snapshots matching provider, account, and explicit groups', async () => {
    const { store } = await createStore({ maxSnapshots: 10 })
    const retained = [
      snapshot(query(2), '2026-07-28T00:00:00.000Z'),
      snapshot(query(null), '2026-07-28T00:00:01.000Z'),
      snapshot(query(1, 'account-b'), '2026-07-28T00:00:02.000Z'),
      snapshot(query(1, 'account-a', 'other'), '2026-07-28T00:00:03.000Z'),
    ]
    const removed = snapshot(query(1), '2026-07-28T00:00:04.000Z')
    for (const item of [...retained, removed]) await store.write(item)

    await store.invalidate({ provider: 'hoodmagic', account: 'account-a', groups: [1] })

    await expect(store.read(removed.queryKey)).resolves.toBeUndefined()
    for (const item of retained) {
      await expect(store.read(item.queryKey)).resolves.toBeDefined()
    }
  })

  it('fails closed for corrupt and oversized files', async () => {
    const corrupt = await createStore()
    await writeFile(corrupt.path, '{"version":1,"snapshots":', 'utf8')
    await expect(corrupt.store.read('missing')).rejects.toThrow()

    const oversized = await createStore({ maxFileBytes: 64 })
    await writeFile(oversized.path, 'x'.repeat(65), 'utf8')
    await expect(oversized.store.read('missing')).rejects.toThrow('exceeds 64 bytes')
    await expect(oversized.store.write(snapshot(query(1), '2026-07-28T00:00:00.000Z'))).rejects.toThrow(
      'exceeds 64 bytes',
    )
  })

  it('serializes concurrent writes without losing snapshots', async () => {
    const { store } = await createStore({ maxSnapshots: 10 })
    const snapshots = Array.from({ length: 8 }, (_, index) =>
      snapshot(query(index + 1), `2026-07-28T00:00:0${index}.000Z`),
    )

    await Promise.all(snapshots.map((item) => store.write(item)))

    for (const item of snapshots) {
      await expect(store.read(item.queryKey)).resolves.toBeDefined()
    }
  })
})
