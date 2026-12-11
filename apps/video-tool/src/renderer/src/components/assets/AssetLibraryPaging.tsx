import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetLibraryKind, AssetListResult } from '@hoodmagic/video-core'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { JSX } from 'react'

import { formatDateTime, formatNumber } from '../../i18n'

export const VIRTUAL_HUMAN_ASSET_PAGE_SIZE = 24

export type AssetListQuery = Readonly<{
  libraryKind: AssetLibraryKind
  groupId?: number
  pageNumber?: number
  pageSize?: number
  forceRefresh?: true
}>

export const buildAssetListQuery = ({
  libraryKind,
  groupId,
  pageNumber = 1,
  pageSize = VIRTUAL_HUMAN_ASSET_PAGE_SIZE,
  forceRefresh = false,
}: Readonly<{
  libraryKind: AssetLibraryKind
  groupId?: number | undefined
  pageNumber?: number | undefined
  pageSize?: number | undefined
  forceRefresh?: boolean | undefined
}>): AssetListQuery => ({
  libraryKind,
  ...(libraryKind === 'virtual_human' ? { pageNumber, pageSize } : {}),
  ...(groupId !== undefined ? { groupId } : {}),
  ...(forceRefresh ? { forceRefresh: true } : {}),
})

export const getAssetPageCount = (totalCount: number, pageSize: number): number =>
  Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)))

type AssetLibraryPagingProps = Readonly<{
  libraryKind: AssetLibraryKind
  pageNumber: number
  pageSize: number
  totalCount: number
  cache?: AssetListResult['cache']
  loading: boolean
  language: InterfaceLanguage
  onPrevious: () => void
  onNext: () => void
}>

const cacheSourceLabel = (cache: NonNullable<AssetListResult['cache']>, language: InterfaceLanguage): string => {
  if (cache.offlineSnapshot) {
    return language === 'zh' ? '离线快照' : 'Offline snapshot'
  }

  const labels =
    language === 'zh'
      ? {
          network: '网络数据',
          memory: '内存缓存',
          persistent: '本地缓存',
          offline_snapshot: '离线快照',
        }
      : {
          network: 'Network data',
          memory: 'Memory cache',
          persistent: 'Persistent cache',
          offline_snapshot: 'Offline snapshot',
        }
  return labels[cache.source]
}

export function AssetLibraryPaging({
  libraryKind,
  pageNumber,
  pageSize,
  totalCount,
  cache,
  loading,
  language,
  onPrevious,
  onNext,
}: AssetLibraryPagingProps): JSX.Element | null {
  if (libraryKind !== 'virtual_human' && cache === undefined) {
    return null
  }

  const pageCount = getAssetPageCount(totalCount, pageSize)
  const boundedPageNumber = Math.min(Math.max(1, pageNumber), pageCount)
  const previousLabel = language === 'zh' ? '上一页' : 'Previous page'
  const nextLabel = language === 'zh' ? '下一页' : 'Next page'

  return (
    <div className="asset-library-result-footer">
      {libraryKind === 'virtual_human' ? (
        <>
          <p className="asset-current-page-note">
            {language === 'zh' ? '搜索和筛选仅作用于当前页。' : 'Search and filters apply to the current page only.'}
          </p>
          <nav aria-label={language === 'zh' ? '素材分页' : 'Asset pages'} className="asset-pagination">
            <button
              aria-label={previousLabel}
              className="icon-button"
              disabled={loading || boundedPageNumber <= 1}
              onClick={onPrevious}
              title={previousLabel}
              type="button"
            >
              <ChevronLeft aria-hidden="true" size={15} />
            </button>
            <span>
              {language === 'zh'
                ? `第 ${formatNumber(boundedPageNumber, language)} / ${formatNumber(pageCount, language)} 页，共 ${formatNumber(totalCount, language)} 项`
                : `Page ${formatNumber(boundedPageNumber, language)} of ${formatNumber(pageCount, language)} · ${formatNumber(totalCount, language)} total`}
            </span>
            <button
              aria-label={nextLabel}
              className="icon-button"
              disabled={loading || boundedPageNumber >= pageCount}
              onClick={onNext}
              title={nextLabel}
              type="button"
            >
              <ChevronRight aria-hidden="true" size={15} />
            </button>
          </nav>
        </>
      ) : null}
      {cache ? (
        <output aria-live="polite" className="asset-cache-status">
          <span>{cacheSourceLabel(cache, language)}</span>
          <span>
            {language === 'zh' ? '获取于 ' : 'Fetched '}
            {formatDateTime(cache.fetchedAt, language)}
          </span>
        </output>
      ) : null}
    </div>
  )
}
