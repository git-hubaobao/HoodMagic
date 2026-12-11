import { describe, expect, it } from 'vitest'

import type { AssetItem } from '@hoodmagic/video-core'

import {
  createReferencePickerController,
  getReferencePickerView,
  handleReferencePickerKey,
  setReferencePickerQuery,
  setReferencePickerActiveIndex,
} from './canvasReferencePickerController'

const asset = (id: string, assetType: AssetItem['assetType'], status: AssetItem['status'], name = id): AssetItem => ({
  id,
  name,
  assetType,
  status,
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}`,
})

const assets = [
  asset('image-alpha', 'Image', 'Active', 'Alpha city'),
  asset('image-beta', 'Image', 'Active', 'Beta forest'),
  asset('image-processing', 'Image', 'Processing', 'Pending image'),
  asset('video-active', 'Video', 'Active', 'Other media'),
]

describe('canvas reference picker controller', () => {
  it('filters exact Active media, reports processing count, and exposes the current 9/3/3 limit', () => {
    const image = getReferencePickerView(createReferencePickerController('Image', 8), assets)
    const video = getReferencePickerView(createReferencePickerController('Video', 2), assets)

    expect(image.options.map((item) => item.id)).toEqual(['image-alpha', 'image-beta'])
    expect(image.processingCount).toBe(1)
    expect(image).toMatchObject({ currentCount: 8, limit: 9, atLimit: false, empty: false })
    expect(video.options.map((item) => item.id)).toEqual(['video-active'])
    expect(video).toMatchObject({ currentCount: 2, limit: 3 })
  })

  it('searches by name, stable id, and asset URL and exposes an empty state', () => {
    const initial = createReferencePickerController('Image', 0)
    expect(
      getReferencePickerView(setReferencePickerQuery(initial, 'beta'), assets).options.map((item) => item.id),
    ).toEqual(['image-beta'])
    expect(getReferencePickerView(setReferencePickerQuery(initial, 'asset://image-alpha'), assets).options[0]?.id).toBe(
      'image-alpha',
    )
    expect(
      getReferencePickerView(setReferencePickerQuery(initial, 'cdn.example.com/image-beta'), assets).options[0]?.id,
    ).toBe('image-beta')
    expect(getReferencePickerView(setReferencePickerQuery(initial, 'missing'), assets).empty).toBe(true)
  })

  it('wraps ArrowDown and ArrowUp and selects the active option with Enter', () => {
    const initial = createReferencePickerController('Image', 0)
    const down = handleReferencePickerKey(initial, 'ArrowDown', assets)
    const wrappedDown = handleReferencePickerKey(down.controller, 'ArrowDown', assets)
    const up = handleReferencePickerKey(initial, 'ArrowUp', assets)
    const selected = handleReferencePickerKey(down.controller, 'Enter', assets)

    expect(down.controller.activeIndex).toBe(1)
    expect(wrappedDown.controller.activeIndex).toBe(0)
    expect(up.controller.activeIndex).toBe(1)
    expect(selected.selectedAsset?.id).toBe('image-beta')
  })

  it('returns an Escape close intent and blocks Enter at the current limit', () => {
    const open = createReferencePickerController('Audio', 0)
    const limited = createReferencePickerController('Audio', 3)

    expect(handleReferencePickerKey(open, 'Escape', []).closeRequested).toBe(true)
    expect(
      handleReferencePickerKey(limited, 'Enter', [asset('audio-active', 'Audio', 'Active')]).selectedAsset,
    ).toBeUndefined()
  })

  it('shows a refreshed asset when it changes from Processing to Active', () => {
    const controller = createReferencePickerController('Image', 0)
    const processing = [asset('refresh-image', 'Image', 'Processing')]
    const active = [asset('refresh-image', 'Image', 'Active')]

    expect(getReferencePickerView(controller, processing)).toMatchObject({
      processingCount: 1,
      empty: true,
    })
    expect(getReferencePickerView(controller, active).options.map((item) => item.id)).toEqual(['refresh-image'])
  })
  it('keeps active stable identity after reorder and supports Home/End independently of selection', () => {
    const controller = setReferencePickerActiveIndex(createReferencePickerController('Image', 0), 1, 'image-beta')
    const reordered = [assets[1]!, assets[0]!]
    expect(handleReferencePickerKey(controller, 'Enter', reordered).selectedAsset?.id).toBe('image-beta')
    expect(handleReferencePickerKey(controller, 'Home', reordered).controller.activeAssetId).toBe('image-beta')
    expect(handleReferencePickerKey(controller, 'End', reordered).controller.activeAssetId).toBe('image-alpha')
  })
  it('shows local files for recognition but does not accept them for cloud-only video input', () => {
    const local = { ...assets[0]!, libraryKind: 'local' as const }
    const image = createReferencePickerController('Image', 0)
    expect(handleReferencePickerKey(image, 'Enter', [local]).selectedAsset?.id).toBe(local.id)
    expect(handleReferencePickerKey({ ...image, allowLocal: false }, 'Enter', [local]).selectedAsset).toBeUndefined()
  })
})
