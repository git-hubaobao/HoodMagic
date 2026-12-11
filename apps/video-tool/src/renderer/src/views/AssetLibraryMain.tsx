import type { AssetStatus, AssetType } from '@hoodmagic/video-core'
import { ExternalLink, RefreshCw, Search, UploadCloud } from 'lucide-react'
import type { JSX } from 'react'

import { AssetLibraryPaging, VIRTUAL_HUMAN_ASSET_PAGE_SIZE } from '../components/assets/AssetLibraryPaging'
import { SelectMenu } from '../components/SelectMenu'
import { assetStatusLabel, assetTypeLabel, getCopy } from '../i18n'
import { AssetLibraryGrid } from './AssetLibraryGrid'
import { assetStatuses, assetTypes } from './assetLibraryOperations'
import { TextAssetLibraryPanel } from './TextAssetLibraryPanel'
import type { AssetLibraryController } from './useAssetLibraryController'

export function AssetLibraryMain({
  controller,
  showTextLibrary,
}: Readonly<{ controller: AssetLibraryController; showTextLibrary: boolean }>): JSX.Element {
  const { language, t, libraryCopy, state, actions } = controller
  const {
    libraryKind,
    busy,
    loadingAssets,
    assetSearch,
    typeFilter,
    statusFilter,
    selectedGroupId,
    assetPageNumber,
    assetListMetadata,
  } = state
  if (showTextLibrary) {
    return (
      <TextAssetLibraryPanel
        api={controller.api}
        language={language}
        onError={controller.onError}
        onToast={controller.onToast}
      />
    )
  }
  return (
    <section className="asset-main compact-asset-main">
      <div className="asset-page-header" data-notification-topbar>
        <div>
          <div className="asset-title-row"><h2>{libraryCopy[libraryKind].title}</h2></div>
          {libraryCopy[libraryKind].description ? <span>{libraryCopy[libraryKind].description}</span> : null}
        </div>
        <div className="asset-upload-actions">
          <button
            className="primary-button"
            disabled={busy}
            onClick={(event) => {
              state.uploadDialogTriggerRef.current = event.currentTarget
              actions.openUploadDialog('local')
            }}
            type="button"
          ><span className="action-label">
            <UploadCloud size={15} />
            <span>{language === 'zh' ? '上传' : 'Upload'}</span>
          </span></button>
        </div>
      </div>
      <div className="asset-toolbar compact-asset-toolbar" data-notification-topbar>
        <div className="asset-search-box">
          <Search size={15} />
          <input
            aria-label={t.searchFull}
            onChange={(event) => state.setAssetSearch(event.target.value)}
            placeholder={
              libraryKind === 'local'
                ? language === 'zh'
                  ? '搜索本地图片名称'
                  : 'Search local image names'
                : t.searchFull
            }
            value={assetSearch}
          />
        </div>
        <SelectMenu
          className="asset-filter-select"
          onChange={(value) => state.setTypeFilter(value as AssetType | 'All')}
          options={[
            { value: 'All', label: getCopy(language).common.allTypes },
            ...assetTypes.map((type) => ({ value: type, label: assetTypeLabel(type, language) })),
          ]}
          value={typeFilter}
        />
        <SelectMenu
          className="asset-filter-select"
          onChange={(value) => state.setStatusFilter(value as AssetStatus | 'All')}
          options={[
            { value: 'All', label: getCopy(language).common.allStatuses },
            ...assetStatuses.map((status) => ({ value: status, label: assetStatusLabel(status, language) })),
          ]}
          value={statusFilter}
        />
        <button
          className="secondary-button"
          disabled={busy || loadingAssets}
          onClick={() =>
            void actions.loadAssetsForGroup(selectedGroupId, libraryKind, {
              pageNumber: assetPageNumber,
              forceRefresh: true,
            })
          }
          type="button"
        >
          <RefreshCw size={15} />
          <span>{t.refreshShort}</span>
        </button>
      </div>
      <AssetLibraryGrid controller={controller} />
      <AssetLibraryPaging
        cache={assetListMetadata?.cache}
        language={language}
        libraryKind={libraryKind}
        loading={loadingAssets}
        onNext={() => {
          const nextPage = assetPageNumber + 1
          state.setAssetPageNumber(nextPage)
          void actions.loadAssetsForGroup(selectedGroupId, libraryKind, { pageNumber: nextPage })
        }}
        onPrevious={() => {
          const previousPage = Math.max(1, assetPageNumber - 1)
          state.setAssetPageNumber(previousPage)
          void actions.loadAssetsForGroup(selectedGroupId, libraryKind, { pageNumber: previousPage })
        }}
        pageNumber={assetListMetadata?.pageNumber ?? assetPageNumber}
        pageSize={assetListMetadata?.pageSize ?? VIRTUAL_HUMAN_ASSET_PAGE_SIZE}
        totalCount={assetListMetadata?.totalCount ?? 0}
      />
    </section>
  )
}
