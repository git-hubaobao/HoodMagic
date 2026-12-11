import type { AssetGroup, AssetItem, AssetListResult, RejectedAssetItem } from '@hoodmagic/video-core'
import { updateAssetCache, type VideoToolData } from '@hoodmagic/storage'

import type { VideoToolDataStore } from './videoToolDataStore'

type VideoToolDataMutationStore = Pick<VideoToolDataStore, 'transact'>

export type RemoteAssetCacheRefresh = () => Promise<{
  groups: AssetGroup[]
  items: AssetItem[]
}>

export type CompleteRemoteAssetCacheSource = {
  listGroups: () => Promise<AssetGroup[]>
  listAssets: (request: { groupId?: number; pageNumber: number; pageSize: number }) => Promise<AssetListResult>
}

export type CompleteRemoteAssetListOptions = {
  groupId?: number
  pageSize?: number
  maxPages?: number
}

export type CompleteRemoteAssetCacheOptions = Omit<CompleteRemoteAssetListOptions, 'groupId'>

const DEFAULT_ASSET_PAGE_SIZE = 100
const DEFAULT_MAX_ASSET_PAGES = 1_000

const requirePositiveInteger = (value: number, name: string): number => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer.`)
  }

  return value
}

export const listCompleteRemoteAssets = async (
  listAssets: CompleteRemoteAssetCacheSource['listAssets'],
  options: CompleteRemoteAssetListOptions = {},
): Promise<AssetListResult> => {
  const pageSize = requirePositiveInteger(options.pageSize ?? DEFAULT_ASSET_PAGE_SIZE, 'Asset page size')
  const maxPages = requirePositiveInteger(options.maxPages ?? DEFAULT_MAX_ASSET_PAGES, 'Asset maximum page count')
  const items: AssetItem[] = []
  const rejectedItems: RejectedAssetItem[] = []
  const seenAssetIds = new Set<string>()
  let declaredTotalCount = 0

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const page = await listAssets({
      ...(options.groupId !== undefined ? { groupId: options.groupId } : {}),
      pageNumber,
      pageSize,
    })
    if (!Number.isSafeInteger(page.totalCount) || page.totalCount < 0) {
      throw new Error(`Asset page ${pageNumber} returned an invalid totalCount.`)
    }
    if (
      page.pageNumber !== pageNumber ||
      page.pageSize !== pageSize ||
      page.items.length + page.rejectedItems.length > page.pageSize
    ) {
      throw new Error(`Asset page ${pageNumber} returned inconsistent pagination metadata.`)
    }

    declaredTotalCount = Math.max(declaredTotalCount, page.totalCount)
    const pageOffset = (pageNumber - 1) * pageSize
    rejectedItems.push(
      ...page.rejectedItems.map((item) => ({
        ...item,
        index: pageOffset + item.index,
      })),
    )
    let addedCount = 0
    for (const item of page.items) {
      if (seenAssetIds.has(item.id)) {
        continue
      }

      seenAssetIds.add(item.id)
      items.push(item)
      addedCount += 1
    }

    if (items.length + rejectedItems.length >= declaredTotalCount) {
      return {
        items,
        rejectedItems,
        totalCount: declaredTotalCount,
        pageNumber: 1,
        pageSize: items.length + rejectedItems.length,
      }
    }

    if (page.items.length + page.rejectedItems.length === 0) {
      throw new Error(
        `Asset pagination received an empty page ${pageNumber} before reaching declared total ${declaredTotalCount} (collected ${items.length}).`,
      )
    }

    if (addedCount === 0 && page.rejectedItems.length === 0) {
      throw new Error(
        `Asset pagination made no progress on page ${pageNumber} before reaching declared total ${declaredTotalCount} (collected ${items.length}).`,
      )
    }
  }

  throw new Error(
    `Asset pagination reached the maximum of ${maxPages} pages before reaching declared total ${declaredTotalCount} (collected ${items.length}).`,
  )
}

export const refreshAssetCacheFromRemote = async (
  dataStore: VideoToolDataMutationStore,
  refresh: RemoteAssetCacheRefresh,
): Promise<VideoToolData> => {
  const { groups, items } = await refresh()
  return dataStore.transact((current) => updateAssetCache(current, groups, items))
}

export const refreshCompleteAssetCacheFromRemote = async (
  dataStore: VideoToolDataMutationStore,
  source: CompleteRemoteAssetCacheSource,
  options: CompleteRemoteAssetCacheOptions = {},
): Promise<AssetListResult> => {
  const groups = await source.listGroups()
  const result = await listCompleteRemoteAssets(source.listAssets, options)
  await dataStore.transact((current) => updateAssetCache(current, groups, result.items))
  return result
}
