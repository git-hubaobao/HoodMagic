import { type AssetItem, type AssetType, getReferenceMediaLimit } from '@hoodmagic/video-core'
import { assetSelectionDisabledReason } from '../components/assets/assetDisplay'

/** null means a primary/slot replacement, not an addition to the reference quota. */
export type ReferencePickerCount = number | null

export type ReferencePickerController = Readonly<{
  mediaType: AssetType
  currentCount: ReferencePickerCount
  model: string | import('@hoodmagic/video-core').VideoModelInputRules
  query: string
  activeIndex: number
  activeAssetId?: string | undefined
  allowLocal: boolean
}>

export type ReferencePickerView = Readonly<{
  options: readonly AssetItem[]
  processingCount: number
  currentCount: ReferencePickerCount
  limit: number
  atLimit: boolean
  empty: boolean
}>

export type ReferencePickerKeyResult = Readonly<{
  controller: ReferencePickerController
  selectedAsset?: AssetItem
  closeRequested?: boolean
}>

export const createReferencePickerController = (
  mediaType: AssetType,
  currentCount: ReferencePickerCount,
  model: string | import('@hoodmagic/video-core').VideoModelInputRules = '',
  allowLocal = true,
): ReferencePickerController => ({
  mediaType,
  currentCount,
  query: '',
  model,
  activeIndex: 0,
  allowLocal,
})

const matchesQuery = (asset: AssetItem, query: string): boolean => {
  if (!query) return true
  return [asset.name, asset.id, asset.assetUrl, asset.url]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLocaleLowerCase().includes(query))
}

export const getReferencePickerView = (
  controller: ReferencePickerController,
  assets: readonly AssetItem[],
): ReferencePickerView => {
  const query = controller.query.trim().toLocaleLowerCase()
  const options = assets.filter(
    (asset) => asset.assetType === controller.mediaType && asset.status !== 'Processing' && matchesQuery(asset, query),
  )
  const limit = getReferenceMediaLimit(controller.mediaType, controller.model)
  return {
    options,
    processingCount: assets.filter((asset) => asset.assetType === controller.mediaType && asset.status === 'Processing')
      .length,
    currentCount: controller.currentCount,
    limit,
    atLimit: controller.currentCount !== null && controller.currentCount >= limit,
    empty: options.length === 0,
  }
}

export const setReferencePickerQuery = (
  controller: ReferencePickerController,
  query: string,
): ReferencePickerController => ({ ...controller, query, activeIndex: 0, activeAssetId: undefined })

export const setReferencePickerActiveIndex = (
  controller: ReferencePickerController,
  activeIndex: number,
  activeAssetId?: string,
): ReferencePickerController => ({
  ...controller,
  activeIndex: Math.max(0, Math.trunc(activeIndex)),
  activeAssetId,
})

const normalizedIndex = (index: number, length: number): number =>
  length > 0 ? ((index % length) + length) % length : 0

export const handleReferencePickerKey = (
  controller: ReferencePickerController,
  key: string,
  assets: readonly AssetItem[],
): ReferencePickerKeyResult => {
  if (key === 'Escape') {
    return { controller, closeRequested: true }
  }
  const view = getReferencePickerView(controller, assets)
  const pinnedIndex = view.options.findIndex((asset) => asset.id === controller.activeAssetId)
  const currentIndex =
    pinnedIndex >= 0 ? pinnedIndex : Math.min(controller.activeIndex, Math.max(0, view.options.length - 1))
  if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
    const offset = key === 'ArrowDown' ? 1 : -1
    const index =
      key === 'Home'
        ? 0
        : key === 'End'
          ? Math.max(0, view.options.length - 1)
          : normalizedIndex(currentIndex + offset, view.options.length)
    return {
      controller: {
        ...controller,
        activeIndex: index,
        activeAssetId: view.options[index]?.id,
      },
    }
  }
  if (key === 'Enter' && !view.atLimit && view.options.length > 0) {
    const selectedAsset = view.options[currentIndex]
    if (!selectedAsset || assetSelectionDisabledReason(selectedAsset, 'en', controller.allowLocal))
      return { controller }
    return {
      controller,
      selectedAsset,
    }
  }
  return { controller }
}
