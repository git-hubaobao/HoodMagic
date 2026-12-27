import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { AssetType } from '@hoodmagic/video-core'
import { assetMetadataLine, libraryMetadataLine, textMetadataLine } from '../../../../../shared/assetMetadata'
import { type JSX, type Ref, useEffect, useState } from 'react'
import { AssetSelectionContent, type AssetSelectionItem } from '../../../components/assets/AssetSelectionContent'
import { AssetPreviewDetails } from '../../../components/assets/AssetPreviewDetails'
import { LibrarySelectionPreview } from '../../library/LibrarySelectionPreview'
import type { WorkbenchLibraryApi } from '../../../../../shared/workbench/libraryContracts'
import {
  assetDisplayName,
  assetDurationLabel,
  assetSelectionDisabledReason,
  assetThumbnailProps,
} from '../../../components/assets/assetDisplay'
import '../../../components/workflow/canvas-assets.css'

import {
  CanvasPanelResizeHandle,
  type CanvasPanelResizeHandleProps,
} from '../../../components/workflow/CanvasPanelResizeHandle'
import { assetTypeLabel, formatNumber } from '../../../i18n'
import { CANVAS_ASSET_DRAG_MIME, CANVAS_TEXT_LIBRARY_DRAG_MIME } from '../../../workflow/canvasCommandModel'
import { CANVAS_LIBRARY_FILTERS, type CanvasLibraryFilter, type CanvasLibraryItem } from '../canvasTextLibrary'

type AssetDrawerLabels = Readonly<{
  assets: string
  activeAssets: string
  closeAssets: string
  searchAssetsLabel: string
  searchAssets: string
  refreshAssets: string
  assetFilterAll: string
  dragAsset: string
}>

export type CanvasAssetDrawerProps = Readonly<{
  libraryApi?: Pick<WorkbenchLibraryApi, 'previewWorkbenchLibrary'> | undefined
  labels: AssetDrawerLabels
  language: InterfaceLanguage
  drawerRef: Ref<HTMLElement>
  search: string
  filter: CanvasLibraryFilter
  counts: Readonly<Record<CanvasLibraryFilter, number>>
  items: readonly CanvasLibraryItem[]
  emptyLabel: string
  refreshing: boolean
  queryError?: string | undefined
  selectedAssetIds?: readonly string[] | undefined
  mutationsDisabled: boolean
  nodeCapacityAvailable: boolean
  bindingMediaType?: AssetType
  bindingMode?: 'source_asset' | 'video_prompt_material' | 'audio_prompt_material'
  resizeHandle: CanvasPanelResizeHandleProps
  onClose: () => void
  onSearchChange: (value: string) => void
  onRefresh: () => void
  onFilterChange: (filter: CanvasLibraryFilter) => void
  onAddAsset: (assetId: string) => void
  onAddText: (itemId: string) => void
  onAddLibrary?: ((item: import('../../library/librarySelectionCatalog').LibrarySelectionItem) => void) | undefined
}>

const filterLabel = (filter: CanvasLibraryFilter, labels: AssetDrawerLabels, language: InterfaceLanguage): string => {
  if (filter === 'All') return labels.assetFilterAll
  if (filter === 'Text') return language === 'zh' ? '文本' : 'Text'
  return assetTypeLabel(filter, language)
}

export const CanvasAssetDrawer = ({
  libraryApi,
  labels,
  language,
  drawerRef,
  search,
  filter,
  counts,
  items,
  emptyLabel,
  refreshing,
  queryError,
  selectedAssetIds = [],
  mutationsDisabled,
  nodeCapacityAvailable,
  bindingMediaType,
  bindingMode,
  resizeHandle,
  onClose,
  onSearchChange,
  onRefresh,
  onFilterChange,
  onAddAsset,
  onAddText,
  onAddLibrary,
}: CanvasAssetDrawerProps): JSX.Element => {
  const effectiveBindingMode = bindingMode ?? (bindingMediaType ? 'source_asset' : undefined)
  const [activeAssetId, setActiveAssetId] = useState<string>()
  const activeAsset = items.find((item) => item.kind === 'asset' ? item.asset.id === activeAssetId : item.kind === 'library' && item.item.placement.id === activeAssetId)
  useEffect(() => {
    if (!effectiveBindingMode) return undefined
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [effectiveBindingMode, onClose])

  const selectionItems: AssetSelectionItem[] = items.map(item => {
    const disabled = mutationsDisabled || (!effectiveBindingMode && !nodeCapacityAvailable)
    if (item.kind === 'library') {
      const { entry, placement } = item.item
      if (entry.contentKind === 'text') {
        const available = placement.scope.kind === 'local' && !placement.deletedAt && entry.availability === 'available'
        return {
          id: placement.id, name: entry.title, text: true, description: libraryMetadataLine(item.item, language),
          disabled: disabled || Boolean(effectiveBindingMode) || !available || !onAddLibrary,
          reason: available ? undefined : language === 'zh' ? '原文不可用' : 'Original text unavailable',
          onSelect: () => onAddLibrary?.(item.item),
          onActive: () => setActiveAssetId(placement.id),
        }
      }
      const mediaType = entry.contentKind === 'image' ? 'Image' : entry.contentKind === 'video' ? 'Video' : 'Audio'
      const available = entry.availability === 'available' || placement.scope.kind === 'cloud' && entry.availability === 'remote'
      const canDrag = item.cachedAsset !== undefined && !disabled && available && !assetSelectionDisabledReason(item.cachedAsset, language)
      return {
        id: placement.id, name: entry.title, description: libraryMetadataLine(item.item, language),
        disabled: disabled || !available || !onAddLibrary || (effectiveBindingMode === 'audio_prompt_material' && mediaType !== 'Audio'),
        reason: available ? undefined : language === 'zh' ? '原件不可用' : 'Original unavailable',
        thumbnail: { mediaType, name: entry.title, previewUrl: entry.thumbnailUrl ?? (mediaType === 'Image' ? entry.previewUrl : undefined), state: entry.previewState === 'failed' || entry.previewState === 'unreadable' ? 'preview_failed' : undefined },
        onSelect: () => onAddLibrary?.(item.item),
        onActive: () => setActiveAssetId(placement.id),
        draggable: canDrag,
        onDragStart: event => {
          if (!item.cachedAsset || !canDrag) { event.preventDefault(); return }
          event.dataTransfer.effectAllowed = 'copy'
          event.dataTransfer.setData(CANVAS_ASSET_DRAG_MIME, item.cachedAsset.id)
        },
      }
    }
    if (item.kind === 'text') {
      const textDisabled = disabled || Boolean(effectiveBindingMode)
      return {
        id: item.text.id, name: item.text.title,
        description: textMetadataLine(item.text, language), text: true,
        disabled: textDisabled, draggable: !textDisabled, title: `${item.text.title} - ${labels.dragAsset}`,
        onSelect: () => onAddText(item.text.id),
        onDragStart: event => {
          if (textDisabled) { event.preventDefault(); return }
          event.dataTransfer.effectAllowed = 'copy'
          event.dataTransfer.setData(CANVAS_TEXT_LIBRARY_DRAG_MIME, item.text.id)
        },
      }
    }
    const asset = item.asset, reason = assetSelectionDisabledReason(asset, language)
    const assetDisabled = disabled || Boolean(reason) || (effectiveBindingMode === 'audio_prompt_material' && asset.assetType !== 'Audio')
    return {
      id: asset.id, name: assetDisplayName(asset.name), thumbnail: assetThumbnailProps(asset),
      description: assetMetadataLine(asset, language),
      reason, selected: selectedAssetIds.includes(asset.id), disabled: assetDisabled, draggable: !assetDisabled,
      title: [asset.name, labels.dragAsset, assetDurationLabel(asset)].filter(Boolean).join(' · '), onSelect: () => onAddAsset(asset.id), onActive: () => setActiveAssetId(asset.id),
      onDragStart: event => {
        if (assetDisabled) { event.preventDefault(); return }
        event.dataTransfer.effectAllowed = 'copy'
        event.dataTransfer.setData(CANVAS_ASSET_DRAG_MIME, asset.id)
      },
    }
  })

  return (
    <aside
      aria-label={labels.assets}
      className={'canvas-asset-drawer canvas-assets-drawer'}
      data-asset-picker-mode={effectiveBindingMode === 'source_asset' ? 'binding' : effectiveBindingMode}
      ref={drawerRef}
    >
      <CanvasPanelResizeHandle {...resizeHandle} />
      <AssetSelectionContent title={labels.assets} subtitle={labels.activeAssets} closeLabel={labels.closeAssets}
        language={language} search={search} searchLabel={labels.searchAssetsLabel} searchPlaceholder={labels.searchAssets}
        refreshLabel={labels.refreshAssets} refreshing={refreshing} emptyLabel={emptyLabel}
        queryError={queryError}
        loadingLabel={language === 'zh' ? '素材加载中' : 'Loading assets'} onClose={onClose} onSearchChange={onSearchChange} onRefresh={onRefresh}
        filters={CANVAS_LIBRARY_FILTERS.map(candidate => ({ id: candidate, label: filterLabel(candidate, labels, language),
          count: formatNumber(counts[candidate], language), selected: (bindingMediaType ?? filter) === candidate,
          disabled: effectiveBindingMode === 'source_asset' ? candidate !== bindingMediaType : effectiveBindingMode === 'audio_prompt_material' ? candidate !== 'Audio' : effectiveBindingMode === 'video_prompt_material' && candidate === 'Text',
          onSelect: () => onFilterChange(candidate) }))}
        items={selectionItems}
        details={activeAsset?.kind === 'asset' ? <AssetPreviewDetails key={activeAsset.asset.id} asset={activeAsset.asset} language={language} /> : activeAsset?.kind === 'library' && libraryApi ? <LibrarySelectionPreview key={`${activeAsset.item.placement.id}:${activeAsset.item.placement.revision}:${activeAsset.item.entry.revision}`} api={libraryApi} item={activeAsset.item} language={language} /> : null} />
    </aside>
  )
}
