import type { AssetItem } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import {
  createReferencePickerController,
  handleReferencePickerKey,
} from '../../workflow/canvasReferencePickerController'
import { CanvasReferencePicker } from './CanvasReferencePicker'

const asset: AssetItem = {
  id: 'private-internal-id',
  name: 'Local still.png',
  assetType: 'Image',
  status: 'Active',
  libraryKind: 'local',
  assetUrl: 'asset://private-internal-id',
  url: 'hoodmagic-image://artifact/local-still',
}
const render = (assets: AssetItem[], extra = {}) =>
  renderToStaticMarkup(
    <CanvasReferencePicker
      assets={assets}
      currentCount={0}
      language="en"
      mediaType="Image"
      position={{ x: 12, y: 12 }}
      onSelect={() => {}}
      onClose={() => {}}
      onRefresh={() => {}}
      {...extra}
    />,
  )

it('shows legitimate local previews without printing internal identity or marking the active row selected', () => {
  const markup = render([asset])
  expect(markup).toContain('src="hoodmagic-image://artifact/local-still"')
  expect(markup).not.toContain('<small>private-internal-id</small>')
  expect(markup).not.toContain('aria-selected="true"')
})

it('reports query failure rather than an empty library', () => {
  const markup = render([], { queryError: 'Read failed' })
  expect(markup).toContain('Read failed')
  expect(markup).not.toContain('No active Image assets.')
})

it('never selects a missing original on Enter even when preview exists', () => {
  const missing = { ...asset, libraryKind: 'public_url', originalAvailability: 'missing' } as AssetItem
  expect(
    handleReferencePickerKey(createReferencePickerController('Image', 0), 'Enter', [missing]).selectedAsset,
  ).toBeUndefined()
})
