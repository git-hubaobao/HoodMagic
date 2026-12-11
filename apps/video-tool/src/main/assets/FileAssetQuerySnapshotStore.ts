import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import {
  type AssetQuery,
  type AssetQueryInvalidation,
  type AssetQuerySnapshot,
  type AssetQuerySnapshotStore,
  assetQueryMatchesInvalidation,
  buildAssetQueryKey,
} from './AssetQueryCache'

type PersistedAssetQuerySnapshots = {
  version: 1
  snapshots: unknown[]
}

export type FileAssetQuerySnapshotStoreOptions = {
  path: string
  maxSnapshots?: number
  maxFileBytes?: number
}

const DEFAULT_MAX_SNAPSHOTS = 200
const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNotFound = (error: unknown): boolean => isRecord(error) && error.code === 'ENOENT'

const requirePositiveInteger = (value: number, field: string): number => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${field} must be a positive safe integer.`)
  }
  return value
}

const snapshotMetadata = (value: unknown): { queryKey: string; query: AssetQuery; fetchedAt: string } | undefined => {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.queryKey !== 'string' ||
    typeof value.fetchedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.fetchedAt)) ||
    !isRecord(value.query)
  ) {
    return undefined
  }
  try {
    const query = value.query as AssetQuery
    if (buildAssetQueryKey(query) !== value.queryKey) return undefined
    return { queryKey: value.queryKey, query, fetchedAt: value.fetchedAt }
  } catch {
    return undefined
  }
}

export class FileAssetQuerySnapshotStore<T> implements AssetQuerySnapshotStore<T> {
  readonly path: string
  private readonly maxSnapshots: number
  private readonly maxFileBytes: number

  constructor(options: FileAssetQuerySnapshotStoreOptions) {
    this.path = resolve(options.path)
    this.maxSnapshots = requirePositiveInteger(
      options.maxSnapshots ?? DEFAULT_MAX_SNAPSHOTS,
      'Asset snapshot maximum entries',
    )
    this.maxFileBytes = requirePositiveInteger(
      options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
      'Asset snapshot maximum file size',
    )
  }

  async read(queryKey: string): Promise<unknown> {
    return serializeJsonPathOperation(this.path, async () => {
      const state = await this.readState()
      return state.snapshots.find((snapshot) => isRecord(snapshot) && snapshot.queryKey === queryKey)
    })
  }

  async write(snapshot: AssetQuerySnapshot<T>): Promise<void> {
    await serializeJsonPathOperation(this.path, async () => {
      const state = await this.readState()
      const snapshots = [
        ...state.snapshots.filter((candidate) => {
          const metadata = snapshotMetadata(candidate)
          return metadata !== undefined && metadata.queryKey !== snapshot.queryKey
        }),
        snapshot,
      ]
        .sort((left, right) => {
          const leftTime = snapshotMetadata(left)?.fetchedAt
          const rightTime = snapshotMetadata(right)?.fetchedAt
          return Date.parse(rightTime ?? '') - Date.parse(leftTime ?? '')
        })
        .slice(0, this.maxSnapshots)
      await this.writeState({
        version: 1,
        snapshots,
      } satisfies PersistedAssetQuerySnapshots)
    })
  }

  async invalidate(scope: AssetQueryInvalidation): Promise<void> {
    await serializeJsonPathOperation(this.path, async () => {
      const state = await this.readState()
      const snapshots = state.snapshots.filter((snapshot) => {
        const metadata = snapshotMetadata(snapshot)
        return metadata === undefined || !assetQueryMatchesInvalidation(metadata.query, scope)
      })
      if (snapshots.length === state.snapshots.length) return
      await this.writeState({
        version: 1,
        snapshots,
      } satisfies PersistedAssetQuerySnapshots)
    })
  }

  private async readState(): Promise<PersistedAssetQuerySnapshots> {
    try {
      const file = await stat(this.path)
      if (!file.isFile()) {
        throw new Error('Asset query snapshot path is not a file.')
      }
      if (file.size > this.maxFileBytes) {
        throw new Error(`Asset query snapshot file exceeds ${this.maxFileBytes} bytes.`)
      }
      const parsed = JSON.parse(await readFile(this.path, 'utf8')) as unknown
      if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.snapshots)) {
        throw new Error('Asset query snapshot file has an invalid schema.')
      }
      return { version: 1, snapshots: parsed.snapshots }
    } catch (error) {
      if (isNotFound(error)) return { version: 1, snapshots: [] }
      throw error
    }
  }

  private async writeState(state: PersistedAssetQuerySnapshots): Promise<void> {
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > this.maxFileBytes) {
      throw new Error(`Asset query snapshot file exceeds ${this.maxFileBytes} bytes.`)
    }
    await mkdir(dirname(this.path), { recursive: true })
    await atomicWriteJson(this.path, state)
  }
}
