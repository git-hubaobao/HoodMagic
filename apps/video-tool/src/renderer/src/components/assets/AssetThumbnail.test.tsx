import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AssetThumbnail } from './AssetThumbnail'
import { assetDisplayName, assetSelectionDisabledReason, assetThumbnailProps } from './assetDisplay'

it('exposes requested size/fit and accurately distinguishes display states without a player', () => {
  const loading = renderToStaticMarkup(
    <AssetThumbnail
      mediaType="Image"
      name="Still"
      language="en"
      previewUrl="hoodmagic-image://artifact/still"
      size={88}
      fit="contain"
    />,
  )
  expect(loading).toContain('--asset-thumbnail-size:88px')
  expect(loading).toContain('--asset-thumbnail-fit:contain')
  expect(loading).toContain('Loading preview')
  for (const [state, label] of [
    ['preview_failed', 'Preview temporarily unavailable'],
    ['missing', 'Original missing'],
    ['processing', 'Asset processing'],
  ] as const) {
    const markup = renderToStaticMarkup(
      <AssetThumbnail
        mediaType="Image"
        name="Still"
        language="en"
        state={state}
        previewUrl="hoodmagic-image://artifact/still"
      />,
    )
    expect(markup).toContain(`aria-label="${label}"`)
    expect(markup).not.toContain('<img')
  }
  const audio = renderToStaticMarkup(
    <AssetThumbnail mediaType="Audio" name="Sound" previewUrl="hoodmagic-media://artifact/sound" />,
  )
  expect(audio).not.toMatch(/<(img|audio|video)/u)
})

it('uses video covers only and simplifies generated names without changing stored names', () => {
  const name = `generation-${'a'.repeat(32)}-Readable scene.png`
  expect(assetDisplayName(name)).toBe('Readable scene.png')
  expect(name).toContain('a'.repeat(32))
  expect(
    assetThumbnailProps({
      name,
      assetType: 'Video',
      url: 'hoodmagic-media://artifact/clip',
      assetUrl: 'asset://clip',
      id: 'clip',
      status: 'Active',
    }).previewUrl,
  ).toBeUndefined()
})

it('keeps a usable video selectable when Main cannot extract its cover', () => {
  const asset = {
    id: 'corrupt-cover', name: 'Clip', assetType: 'Video', status: 'Active',
    assetUrl: 'hoodmagic-media://artifact/clip', originalAvailability: 'available', previewState: 'failed',
  } as const
  expect(assetThumbnailProps(asset).state).toBe('preview_failed')
  expect(assetSelectionDisabledReason(asset, 'en')).toBeUndefined()
  expect(assetThumbnailProps({ ...asset, originalAvailability: 'missing' }).state).toBe('missing')
})
