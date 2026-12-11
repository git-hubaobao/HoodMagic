import { getAssetLibraryKind } from '@hoodmagic/video-core'
import { Cloud, FileText, ImagePlus, Plus, Trash2, UserRound } from 'lucide-react'
import type { JSX } from 'react'

import { formatNumber } from '../i18n'
import { AssetGroupCacheStatus, AssetLibraryGlobalRefreshButton } from './AssetLibraryControls'
import { assetLibraries, isAssetGroupDeleteSupported } from './assetLibraryOperations'
import type { AssetLibraryController } from './useAssetLibraryController'

export function AssetLibrarySidebar({
  controller,
  onSelectMediaLibrary,
  onSelectTextLibrary,
  showTextLibrary,
  providerOnly = false,
  onGroupSelected,
}: Readonly<{
  controller: AssetLibraryController
  onSelectMediaLibrary: () => void
  onSelectTextLibrary: () => void
  showTextLibrary: boolean
  providerOnly?: boolean
  onGroupSelected?: () => void
}>): JSX.Element {
  const { groupCache, language, onRefresh, t, libraryCopy, state, actions } = controller
  const { libraryKind, groupsForLibrary, selectedGroupId, busy, loadingAssets, newGroupName, assetPageNumber } = state
  const assets = state.visibleAssets
  return (
    <>
      {!providerOnly ? <nav aria-label={language === 'zh' ? '素材库类型' : 'Asset library type'} className="asset-library-kind-tabs">
        {assetLibraries.map((kind) => {
          const Icon = kind === 'local' ? ImagePlus : kind === 'public_url' ? Cloud : UserRound
          return (
            <button
              aria-pressed={libraryKind === kind}
              key={kind}
              onClick={() => {
                onSelectMediaLibrary()
                actions.selectLibrary(kind)
              }}
              type="button"
            >
              <Icon aria-hidden="true" size={16} />
              <span>{libraryCopy[kind].label}</span>
            </button>
          )
        })}
        <button aria-pressed={showTextLibrary} onClick={onSelectTextLibrary} type="button">
          <FileText aria-hidden="true" size={16} />
          <span>{language === 'zh' ? '文本' : 'Text'}</span>
        </button>
      </nav> : null}
      {showTextLibrary ? (
        <aside className="group-sidebar compact-group-sidebar" data-asset-library-category="text">
          <div className="panel-heading">
            <h2>{language === 'zh' ? '文本素材' : 'Text assets'}</h2>
          </div>
          <div className="group-list compact-group-list">
            <button aria-pressed className="group-button" type="button">
              <span>{language === 'zh' ? '全部文本' : 'All text'}</span>
            </button>
          </div>
        </aside>
      ) : (
        <aside className="group-sidebar compact-group-sidebar" >
          <div className="panel-heading">
            <h2>{t.groupHeading}</h2>
            <AssetLibraryGlobalRefreshButton
              disabled={busy || loadingAssets}
              refresh={onRefresh}
              reload={(groupId) =>
                actions.loadAssetsForGroup(groupId, libraryKind, {
                  pageNumber: assetPageNumber,
                  forceRefresh: true,
                })
              }
              run={actions.run}
              selectedGroupId={selectedGroupId}
              title={t.refreshLibrary}
            />
          </div>
          {groupCache ? (
            <AssetGroupCacheStatus cache={groupCache} language={language} />
          ) : null}
          <div className="new-group-row compact-new-group">
            <input
              onChange={(event) => state.setNewGroupName(event.target.value)}
              placeholder={t.newGroupPlaceholder}
              value={newGroupName}
            />
            <button
              className="icon-button"
              disabled={busy}
              onClick={() => void actions.run(actions.createGroup)}
              title={t.createGroup}
              type="button"
            >
              <Plus size={15} />
            </button>
          </div>
          <div className="group-list compact-group-list">
            <button
              aria-pressed={selectedGroupId === undefined}
              className="group-button"
              onClick={() => { actions.selectGroup(undefined); onGroupSelected?.() }}
              type="button"
            >
              <span>{t.allAssets}</span>
              <strong>
                {formatNumber(assets.filter((asset) => getAssetLibraryKind(asset) === libraryKind).length, language)}
              </strong>
            </button>
            {groupsForLibrary.map((group) => {
              const groupCount = assets.filter(
                (asset) => getAssetLibraryKind(asset) === libraryKind && asset.groupId === group.id,
              ).length
              return (
                <div className="group-row compact-group-row" key={group.id}>
                  <button
                    aria-pressed={selectedGroupId === group.id}
                    className="group-button"
                    onClick={() => { actions.selectGroup(group.id); onGroupSelected?.() }}
                    type="button"
                  >
                    <span>{group.id === -2 ? t.historyGroup : group.name}</span>
                    <strong>{formatNumber(groupCount, language)}</strong>
                  </button>
                  {isAssetGroupDeleteSupported(libraryKind) ? (
                    <button
                      className="icon-button danger-icon"
                      disabled={busy}
                      onClick={() => void actions.run(() => actions.deleteGroup(group))}
                      title={t.deleteGroup}
                      type="button"
                    >
                      <Trash2 size={13} />
                    </button>
                  ) : null}
                </div>
              )
            })}
          </div>
        </aside>
      )}
    </>
  )
}
