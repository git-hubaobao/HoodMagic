export type AssetQueryJson =
  | null
  | boolean
  | number
  | string
  | readonly AssetQueryJson[]
  | { readonly [key: string]: AssetQueryJson }

export type AssetQueryGroup = number | string | null

export type AssetQueryPage =
  | {
      kind: 'page'
      number: number
      size: number
    }
  | {
      kind: 'cursor'
      cursor: string | null
      size: number
    }

export type AssetQuerySort = {
  field: string
  direction: 'asc' | 'desc'
}

export type AssetQuery = {
  provider: string
  account: string
  group: AssetQueryGroup
  page: AssetQueryPage
  filter: AssetQueryJson
  sort: readonly AssetQuerySort[]
}

export type AssetQueryInvalidation = {
  provider: string
  account: string
  /**
   * Omit groups to invalidate every query for this provider/account.
   * Include null explicitly to invalidate an aggregate/all-groups query.
   */
  groups?: readonly AssetQueryGroup[]
}

export type AssetQuerySnapshot<T> = {
  version: 1
  queryKey: string
  query: AssetQuery
  value: T
  fetchedAt: string
  contractVersion: string
}

export interface AssetQuerySnapshotStore<T> {
  read(queryKey: string): Promise<unknown>
  write(snapshot: AssetQuerySnapshot<T>): Promise<void>
  invalidate(scope: AssetQueryInvalidation): Promise<void>
}

export type AssetQueryPersistenceIssue = {
  operation: 'read' | 'write'
  message: string
}

export type AssetQueryResult<T> = {
  value: T
  source: 'memory' | 'persistent' | 'network' | 'offline_snapshot'
  offlineSnapshot: boolean
  fetchedAt: string
  contractVersion: string
  queryKey: string
  networkErrorMessage?: string
  persistenceIssue?: AssetQueryPersistenceIssue
}

export type AssetQueryCacheOptions<T> = {
  ttlMs: number
  maxEntries: number
  contractVersion: string
  persistence: AssetQuerySnapshotStore<T>
  validateValue: (value: unknown) => value is T
  now?: () => number
}

const requireNonEmpty = (value: string, field: string): string => {
  const trimmed = value.trim()
  if (!trimmed) {
    throw new TypeError(`${field} must be a non-empty string.`)
  }
  return trimmed
}

const requirePositiveInteger = (value: number, field: string): number => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${field} must be a positive safe integer.`)
  }
  return value
}

const normalizeGroup = (value: AssetQueryGroup): AssetQueryGroup => {
  if (value === null) return null
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError('Asset query group must be a safe integer, string, or null.')
    }
    return value
  }
  return requireNonEmpty(value, 'Asset query group')
}

const normalizeJson = (value: AssetQueryJson, path: string, ancestors = new Set<object>()): AssetQueryJson => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${path} must not contain a non-finite number.`)
    }
    return value
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) {
      throw new TypeError(`${path} must not contain a circular reference.`)
    }
    ancestors.add(value)
    const normalized = value.map((entry, index) => normalizeJson(entry, `${path}[${index}]`, ancestors))
    ancestors.delete(value)
    return normalized
  }
  if (typeof value !== 'object' || value === null) {
    throw new TypeError(`${path} must contain only JSON-compatible values.`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${path} must contain only plain objects.`)
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${path} must not contain a circular reference.`)
  }
  ancestors.add(value)
  const record = value as { readonly [key: string]: AssetQueryJson }
  const normalized = Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, normalizeJson(record[key] as AssetQueryJson, `${path}.${key}`, ancestors)]),
  )
  ancestors.delete(value)
  return normalized
}

export const normalizeAssetQuery = (query: AssetQuery): AssetQuery => {
  const page =
    query.page.kind === 'page'
      ? {
          kind: 'page' as const,
          number: requirePositiveInteger(query.page.number, 'Asset query page number'),
          size: requirePositiveInteger(query.page.size, 'Asset query page size'),
        }
      : {
          kind: 'cursor' as const,
          cursor: query.page.cursor === null ? null : requireNonEmpty(query.page.cursor, 'Asset query page cursor'),
          size: requirePositiveInteger(query.page.size, 'Asset query page size'),
        }

  return {
    provider: requireNonEmpty(query.provider, 'Asset query provider'),
    account: requireNonEmpty(query.account, 'Asset query account'),
    group: normalizeGroup(query.group),
    page,
    filter: normalizeJson(query.filter, 'Asset query filter'),
    sort: query.sort.map((sort, index) => {
      if (sort.direction !== 'asc' && sort.direction !== 'desc') {
        throw new TypeError(`Asset query sort[${index}].direction must be asc or desc.`)
      }
      return {
        field: requireNonEmpty(sort.field, `Asset query sort[${index}].field`),
        direction: sort.direction,
      }
    }),
  }
}

export const buildAssetQueryKey = (query: AssetQuery): string =>
  `asset-query:v1:${JSON.stringify(normalizeAssetQuery(query))}`

export const normalizeAssetQueryInvalidation = (scope: AssetQueryInvalidation): AssetQueryInvalidation => {
  const normalized = {
    provider: requireNonEmpty(scope.provider, 'Asset query invalidation provider'),
    account: requireNonEmpty(scope.account, 'Asset query invalidation account'),
  }
  if (scope.groups === undefined) return normalized
  if (scope.groups.length === 0) {
    throw new TypeError('Asset query invalidation groups must not be empty.')
  }

  const groups = scope.groups.map(normalizeGroup)
  const uniqueGroups = groups.filter(
    (group, index) =>
      groups.findIndex((candidate) => typeof candidate === typeof group && candidate === group) === index,
  )
  return { ...normalized, groups: uniqueGroups }
}

export const assetQueryMatchesInvalidation = (query: AssetQuery, scope: AssetQueryInvalidation): boolean => {
  const normalizedQuery = normalizeAssetQuery(query)
  const normalizedScope = normalizeAssetQueryInvalidation(scope)
  if (normalizedQuery.provider !== normalizedScope.provider || normalizedQuery.account !== normalizedScope.account) {
    return false
  }
  return (
    normalizedScope.groups === undefined ||
    normalizedScope.groups.some(
      (group) => typeof group === typeof normalizedQuery.group && group === normalizedQuery.group,
    )
  )
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const cloneSnapshot = <T>(snapshot: AssetQuerySnapshot<T>): AssetQuerySnapshot<T> => structuredClone(snapshot)

const snapshotTime = (snapshot: Pick<AssetQuerySnapshot<unknown>, 'fetchedAt'>): number =>
  Date.parse(snapshot.fetchedAt)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isSnapshotMetadata = (
  value: unknown,
): value is Omit<AssetQuerySnapshot<unknown>, 'value'> & {
  value: unknown
} => {
  if (!isRecord(value) || value.version !== 1 || typeof value.queryKey !== 'string') return false
  if (
    typeof value.fetchedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.fetchedAt)) ||
    typeof value.contractVersion !== 'string' ||
    !isRecord(value.query)
  ) {
    return false
  }
  try {
    return buildAssetQueryKey(value.query as AssetQuery) === value.queryKey
  } catch {
    return false
  }
}

export class AssetQueryUnavailableError extends Error {
  readonly queryKey: string

  constructor(queryKey: string, cause: unknown) {
    super('Asset query failed and no compatible cached snapshot is available.', { cause })
    this.name = 'AssetQueryUnavailableError'
    this.queryKey = queryKey
  }
}

export class AssetQueryCache<T> {
  private readonly ttlMs: number
  private readonly maxEntries: number
  private readonly contractVersion: string
  private readonly persistence: AssetQuerySnapshotStore<T>
  private readonly validateValue: (value: unknown) => value is T
  private readonly now: () => number
  private readonly memory = new Map<string, AssetQuerySnapshot<T>>()

  constructor(options: AssetQueryCacheOptions<T>) {
    if (!Number.isSafeInteger(options.ttlMs) || options.ttlMs <= 0) {
      throw new TypeError('Asset query cache TTL must be a positive safe integer.')
    }
    if (!Number.isSafeInteger(options.maxEntries) || options.maxEntries <= 0) {
      throw new TypeError('Asset query cache maximum entries must be a positive safe integer.')
    }
    this.ttlMs = options.ttlMs
    this.maxEntries = options.maxEntries
    this.contractVersion = requireNonEmpty(options.contractVersion, 'Asset query contract version')
    this.persistence = options.persistence
    this.validateValue = options.validateValue
    this.now = options.now ?? Date.now
  }

  get size(): number {
    return this.memory.size
  }

  async query(
    query: AssetQuery,
    fetchRemote: () => Promise<T>,
    options: { forceRefresh?: boolean } = {},
  ): Promise<AssetQueryResult<T>> {
    const normalizedQuery = normalizeAssetQuery(query)
    const queryKey = buildAssetQueryKey(normalizedQuery)
    const memorySnapshot = this.getMemory(queryKey)
    if (!options.forceRefresh && memorySnapshot && this.isFresh(memorySnapshot)) {
      return this.toResult(memorySnapshot, 'memory', false)
    }

    let persistenceIssue: AssetQueryPersistenceIssue | undefined
    let persistentSnapshot: AssetQuerySnapshot<T> | undefined
    try {
      persistentSnapshot = this.decodeSnapshot(await this.persistence.read(queryKey), queryKey)
      if (!options.forceRefresh && persistentSnapshot && this.isFresh(persistentSnapshot)) {
        this.setMemory(persistentSnapshot)
        return this.toResult(persistentSnapshot, 'persistent', false)
      }
    } catch (error) {
      persistenceIssue = { operation: 'read', message: errorMessage(error) }
    }

    try {
      const value = await fetchRemote()
      if (!this.validateValue(value)) {
        throw new TypeError('Asset query provider returned an invalid result.')
      }
      const snapshot: AssetQuerySnapshot<T> = {
        version: 1,
        queryKey,
        query: normalizedQuery,
        value: structuredClone(value),
        fetchedAt: new Date(this.now()).toISOString(),
        contractVersion: this.contractVersion,
      }
      this.setMemory(snapshot)
      try {
        await this.persistence.write(cloneSnapshot(snapshot))
      } catch (error) {
        persistenceIssue = { operation: 'write', message: errorMessage(error) }
      }
      return {
        ...this.toResult(snapshot, 'network', false),
        ...(persistenceIssue ? { persistenceIssue } : {}),
      }
    } catch (networkError) {
      const fallback = this.latestSnapshot(memorySnapshot, persistentSnapshot)
      if (fallback) {
        this.setMemory(fallback)
        return {
          ...this.toResult(fallback, 'offline_snapshot', true),
          networkErrorMessage: errorMessage(networkError),
          ...(persistenceIssue ? { persistenceIssue } : {}),
        }
      }
      const cause = persistenceIssue
        ? new AggregateError(
            [networkError, new Error(persistenceIssue.message)],
            'The network query and persistent cache read both failed.',
          )
        : networkError
      throw new AssetQueryUnavailableError(queryKey, cause)
    }
  }

  async invalidate(scope: AssetQueryInvalidation): Promise<number> {
    const normalizedScope = normalizeAssetQueryInvalidation(scope)
    let invalidated = 0
    for (const [key, snapshot] of this.memory) {
      if (assetQueryMatchesInvalidation(snapshot.query, normalizedScope)) {
        this.memory.delete(key)
        invalidated += 1
      }
    }
    await this.persistence.invalidate(normalizedScope)
    return invalidated
  }

  private decodeSnapshot(value: unknown, expectedQueryKey: string): AssetQuerySnapshot<T> | undefined {
    if (value === undefined || value === null) return undefined
    if (
      !isSnapshotMetadata(value) ||
      value.queryKey !== expectedQueryKey ||
      value.contractVersion !== this.contractVersion ||
      !this.validateValue(value.value)
    ) {
      throw new TypeError('Persistent asset query snapshot is invalid or incompatible.')
    }
    return cloneSnapshot(value as AssetQuerySnapshot<T>)
  }

  private getMemory(key: string): AssetQuerySnapshot<T> | undefined {
    const snapshot = this.memory.get(key)
    if (!snapshot) return undefined
    this.memory.delete(key)
    this.memory.set(key, snapshot)
    return cloneSnapshot(snapshot)
  }

  private setMemory(snapshot: AssetQuerySnapshot<T>): void {
    this.memory.delete(snapshot.queryKey)
    this.memory.set(snapshot.queryKey, cloneSnapshot(snapshot))
    while (this.memory.size > this.maxEntries) {
      const oldest = this.memory.keys().next().value
      if (typeof oldest !== 'string') break
      this.memory.delete(oldest)
    }
  }

  private isFresh(snapshot: AssetQuerySnapshot<T>): boolean {
    const age = Math.max(0, this.now() - snapshotTime(snapshot))
    return Number.isFinite(age) && age < this.ttlMs
  }

  private latestSnapshot(
    first: AssetQuerySnapshot<T> | undefined,
    second: AssetQuerySnapshot<T> | undefined,
  ): AssetQuerySnapshot<T> | undefined {
    if (!first) return second
    if (!second) return first
    return snapshotTime(first) >= snapshotTime(second) ? first : second
  }

  private toResult(
    snapshot: AssetQuerySnapshot<T>,
    source: AssetQueryResult<T>['source'],
    offlineSnapshot: boolean,
  ): AssetQueryResult<T> {
    return {
      value: structuredClone(snapshot.value),
      source,
      offlineSnapshot,
      fetchedAt: snapshot.fetchedAt,
      contractVersion: snapshot.contractVersion,
      queryKey: snapshot.queryKey,
    }
  }
}
