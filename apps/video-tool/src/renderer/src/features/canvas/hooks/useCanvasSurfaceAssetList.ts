import { useMemo } from 'react'
import type { TextLibraryItemSummary } from '../../../../../shared/video'
import {
  type CanvasAssetBindingTarget,
  isAudioPromptMaterialLibraryTarget,
  isVideoPromptMaterialLibraryTarget,
} from '../../../workflow/canvasWorkflowLoader'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasLibraryFilter, CanvasLibraryItem } from '../canvasTextLibrary'
import type { LibrarySelectionItem } from '../../library/librarySelectionCatalog'

const filterCanvasLibraryAssets = (assets: CanvasSurfaceProps['assets'], filter: CanvasLibraryFilter, search = '') => {
  const query = search.trim().toLocaleLowerCase()
  return assets.filter(
    (asset) =>
      (filter === 'All' || filter === asset.assetType) &&
      (!query || asset.name.toLocaleLowerCase().includes(query) || asset.id.toLocaleLowerCase().includes(query)),
  )
}

type CanvasSurfaceAssetListOptions = Readonly<{
  assetBindingTarget: CanvasAssetBindingTarget | undefined
  assetFilter: CanvasLibraryFilter
  assetSearch: string
  assets: CanvasSurfaceProps['assets']
  textLibraryItems: readonly TextLibraryItemSummary[]
  libraryItems?: readonly LibrarySelectionItem[]
}>
const EMPTY_LIBRARY_ITEMS: readonly LibrarySelectionItem[] = []

export const useCanvasSurfaceAssetList = ({
  assetBindingTarget,
  assetFilter,
  assetSearch,
  assets,
  textLibraryItems,
  libraryItems = EMPTY_LIBRARY_ITEMS,
}: CanvasSurfaceAssetListOptions) => {
  const legacyAssets = useMemo(() => {
    const registeredAssets = new Set(libraryItems.flatMap(item => item.entry.source.kind === 'legacy_asset' ? [item.entry.source.assetId] : []))
    const registeredPlacements = new Set(libraryItems.map(item => item.placement.id))
    return assets.filter(asset => !registeredAssets.has(asset.id) && !(asset.librarySelection && registeredPlacements.has(asset.librarySelection.placementId)))
  }, [assets, libraryItems])
  const cachedById = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets])
  const cachedByPlacement = useMemo(() => new Map(assets.flatMap(asset => asset.librarySelection ? [[asset.librarySelection.placementId, asset] as const] : [])), [assets])
  const visibleAssets = useMemo(
    () =>
      (assetFilter === 'Text' ? [] : filterCanvasLibraryAssets(legacyAssets, assetFilter, assetSearch)).filter(
        (asset) =>
          !assetBindingTarget ||
          isVideoPromptMaterialLibraryTarget(assetBindingTarget) ||
          (isAudioPromptMaterialLibraryTarget(assetBindingTarget)
            ? asset.assetType === 'Audio'
            : asset.assetType === assetBindingTarget.mediaType),
      ),
    [assetBindingTarget, assetFilter, assetSearch, legacyAssets],
  )
  const registeredMedia = useMemo(() => libraryItems.filter(item => ['image', 'video', 'audio'].includes(item.entry.contentKind)), [libraryItems])
  // Text saved from a Canvas also has a catalog projection. Keep its existing drag identity.
  const registeredText = useMemo(() => {
    const legacyIds = new Set(textLibraryItems.map(item => item.id))
    return libraryItems.filter(({ entry, placement }) =>
      entry.contentKind === 'text' && placement.scope.kind === 'local' && !placement.deletedAt &&
      !(entry.source.kind === 'text_item' && legacyIds.has(entry.source.textItemId)))
  }, [libraryItems, textLibraryItems])
  const visibleRegisteredText = useMemo(() => {
    if (assetBindingTarget || (assetFilter !== 'All' && assetFilter !== 'Text')) return []
    const search = assetSearch.trim().toLocaleLowerCase()
    return registeredText.filter(({ entry }) => entry.title.toLocaleLowerCase().includes(search))
  }, [assetBindingTarget, assetFilter, assetSearch, registeredText])
  const visibleRegistered = useMemo(() => registeredMedia.filter(item => {
    const type = item.entry.contentKind === 'image' ? 'Image' : item.entry.contentKind === 'video' ? 'Video' : 'Audio'
    const search = assetSearch.trim().toLocaleLowerCase()
    return (assetFilter === 'All' || assetFilter === type) && (!search || item.entry.title.toLocaleLowerCase().includes(search)) &&
      (!assetBindingTarget || isVideoPromptMaterialLibraryTarget(assetBindingTarget) || (isAudioPromptMaterialLibraryTarget(assetBindingTarget) ? type === 'Audio' : type === assetBindingTarget.mediaType))
  }), [assetBindingTarget, assetFilter, assetSearch, registeredMedia])
  const visibleTextLibraryItems = useMemo(() => {
    if (assetBindingTarget || (assetFilter !== 'All' && assetFilter !== 'Text')) return []
    const search = assetSearch.trim().toLocaleLowerCase()
    return textLibraryItems.filter(
      (item) =>
        !search || item.title.toLocaleLowerCase().includes(search) || item.excerpt.toLocaleLowerCase().includes(search),
    )
  }, [assetBindingTarget, assetFilter, assetSearch, textLibraryItems])
  const visibleLibraryItems = useMemo<CanvasLibraryItem[]>(
    () => [
      ...visibleAssets.map((asset) => ({ kind: 'asset' as const, asset })),
      ...visibleRegistered.map(item => ({ kind: 'library' as const, item, cachedAsset: cachedByPlacement.get(item.placement.id) ?? (item.entry.source.kind === 'legacy_asset' ? cachedById.get(item.entry.source.assetId) : undefined) })),
      ...visibleTextLibraryItems.map((text) => ({ kind: 'text' as const, text })),
      ...visibleRegisteredText.map(item => ({ kind: 'library' as const, item })),
    ],
    [cachedById, cachedByPlacement, visibleAssets, visibleTextLibraryItems, visibleRegistered, visibleRegisteredText],
  )
  const libraryCounts = useMemo<Record<CanvasLibraryFilter, number>>(() => {
    const mediaCounts = Object.fromEntries(
      (['Image', 'Video', 'Audio'] as const).map((filter) => [
        filter,
        filterCanvasLibraryAssets(legacyAssets, filter).length + registeredMedia.filter(item => item.entry.contentKind.toLowerCase() === filter.toLowerCase()).length,
      ]),
    ) as Record<'Image' | 'Video' | 'Audio', number>
    const textCount = textLibraryItems.length + registeredText.length
    return {
      All: mediaCounts.Image + mediaCounts.Video + mediaCounts.Audio + textCount,
      ...mediaCounts,
      Text: textCount,
    }
  }, [legacyAssets, registeredMedia, registeredText, textLibraryItems])

  return { libraryCounts, visibleLibraryItems }
}
