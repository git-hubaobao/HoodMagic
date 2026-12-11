import type { AssetItem, AssetType } from '@hoodmagic/video-core'
import { AlertCircle, Copy, FileAudio, FileVideo, ImagePlus, Pencil, Trash2 } from 'lucide-react'
import type { JSX } from 'react'

import { assetStatusLabel, assetTypeLabel } from '../i18n'
import { assetMetadataLine } from '../../../shared/assetMetadata'
import type { AssetLibraryController } from './useAssetLibraryController'

const AssetTypeIcon = ({ type }: Readonly<{ type: AssetType }>): JSX.Element => {
  if (type === 'Video') return <FileVideo size={30} />
  if (type === 'Audio') return <FileAudio size={30} />
  return <ImagePlus size={30} />
}

const AssetPreview = ({ asset }: Readonly<{ asset: AssetItem }>): JSX.Element => {
  if (asset.assetType === 'Image' && asset.url) {
    return <img alt={asset.name} className="asset-thumb" decoding="async" loading="lazy" src={asset.url} />
  }
  if (asset.assetType === 'Video' && asset.url) {
    return (
      // biome-ignore lint/a11y/useMediaCaption: Uploaded API reference assets do not provide caption tracks.
      <video className="asset-thumb" controls preload="none" src={asset.url} />
    )
  }
  if (asset.assetType === 'Audio' && asset.url) {
    return (
      <div className="asset-thumb asset-thumb-audio">
        <FileAudio size={26} />
        {/* biome-ignore lint/a11y/useMediaCaption: Uploaded API reference assets do not provide caption tracks. */}
        <audio controls preload="none" src={asset.url} />
      </div>
    )
  }
  return (
    <div className="asset-thumb asset-thumb-file">
      <AssetTypeIcon type={asset.assetType} />
    </div>
  )
}

export function AssetLibraryGrid({ controller }: Readonly<{ controller: AssetLibraryController }>): JSX.Element {
  const { activeChatWorkspaceItemId, language, onCopy, t, libraryCopy, state, actions } = controller
  const { filteredAssets, loadingAssets, assetSearch, libraryKind, busy, assetLoadIssue, typeFilter, statusFilter } = state
  const failed = libraryKind === 'virtual_human' && assetLoadIssue !== undefined && state.libraryAssets.length === 0
  const filtered = assetSearch.trim() || typeFilter !== 'All' || statusFilter !== 'All'
  return (
    <div className="asset-library-content-scroll">
      <div
        className={
          filteredAssets.length === 0
            ? 'asset-grid compact-asset-grid asset-grid-empty'
            : 'asset-grid compact-asset-grid'
        }
      >
        {filteredAssets.length === 0 ? (
          <output className="asset-empty-state">
            {failed ? <AlertCircle size={34} /> : <ImagePlus size={34} />}
            <strong>
              {loadingAssets
                ? t.loadingAssets
                : failed
                  ? language === 'zh' ? '加载失败' : 'Load failed'
                : filteredAssets.length === 0 && filtered
                  ? t.searchEmpty
                  : t.noAssets}
            </strong>
            {failed ? <><p>{assetLoadIssue.message}</p><button className="secondary-button" type="button" disabled={loadingAssets} onClick={() => void actions.loadAssetsForGroup()}>{libraryCopy.checkAgain}</button></> : null}
          </output>
        ) : (
          filteredAssets.map((asset) => (
            <article className="asset-card compact-asset-card generated-image-card" key={asset.id}>
              <div className="asset-preview-frame">
                <AssetPreview asset={asset} />
                <button
                  aria-label={t.delete}
                  className="icon-button danger-icon asset-preview-delete"
                  disabled={busy}
                  onClick={(event) => {
                    event.stopPropagation()
                    void actions.run(() => actions.deleteAsset(asset))
                  }}
                  title={t.delete}
                  type="button"
                >
                  <Trash2 size={14} />
                </button>
                <div className="asset-card-badges">
                  <span className={`asset-type asset-${asset.assetType.toLowerCase()}`}>
                    {assetTypeLabel(asset.assetType, language)}
                  </span>
                  <span className={`asset-state asset-state-${asset.status.toLowerCase()}`}>
                    {assetStatusLabel(asset.status, language)}
                  </span>
                </div>
              </div>
              <div className="asset-card-meta">
                <strong title={asset.name}>{asset.name}</strong>
                <small data-asset-metadata>{assetMetadataLine(asset, language)}</small>
              </div>
              <div className="row-actions asset-card-actions">
                {libraryKind === 'local' ? (
                  <button
                    className="secondary-button local-reference-button"
                    disabled={!activeChatWorkspaceItemId}
                    onClick={() => void actions.addLocalAssetAsReference(asset)}
                    title={activeChatWorkspaceItemId ? libraryCopy.useAsReference : libraryCopy.chatRequired}
                    type="button"
                  >
                    <ImagePlus size={14} />
                    <span>{libraryCopy.useAsReference}</span>
                  </button>
                ) : (
                  <button
                    className="icon-button"
                    onClick={() =>
                      void onCopy(asset.assetUrl, libraryKind === 'public_url' ? t.publicUrlCopied : t.assetUrlCopied)
                    }
                    title={t.copyAssetUrl}
                    type="button"
                  >
                    <Copy size={14} />
                  </button>
                )}
                <button
                  className="icon-button"
                  onClick={(event) => {
                    state.renameDialogOpenerRef.current = event.currentTarget
                    state.setRenamingAsset(asset)
                  }}
                  title={t.rename}
                  type="button"
                >
                  <Pencil size={14} />
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  )
}
