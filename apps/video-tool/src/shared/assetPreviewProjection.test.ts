import { expect, it } from 'vitest'
import { assetPreviewProjection, safeAssetPreviewUrl } from './assetPreviewProjection'

it.each([
  'asset://id',
  'file:///private/file.png',
  'http://cdn.example/a',
  'https://a:b@cdn.example/a',
  'https://cdn.example/a?X-Amz-Signature=secret',
  'https://cdn.example/a?token=secret',
  'blob:unsafe',
  'data:image/png;base64,private',
])('rejects identity/path/authenticated preview %s', (url) => expect(safeAssetPreviewUrl(url)).toBeUndefined())
it('only falls back to controlled assetUrl, never arbitrary public asset identity', () => {
  expect(assetPreviewProjection({ assetUrl: 'https://cdn.example/a' } as never).previewUrl).toBeUndefined()
  expect(assetPreviewProjection({ assetUrl: 'hoodmagic-image://artifact/a' } as never).previewUrl).toBe(
    'hoodmagic-image://artifact/a',
  )
})

it('normalizes old managed originals and suppresses stale previews of missing originals', () => {
  const id = `${'a'.repeat(64)}.mp4`
  expect(assetPreviewProjection({ assetUrl: `hoodmagic-workbench://content/${id}` } as never).previewUrl)
    .toBe(`hoodmagic-media://workbench/${id}`)
  expect(assetPreviewProjection({
    assetUrl: 'hoodmagic-media://artifact/old', thumbnailUrl: 'hoodmagic-image://artifact/old-cover',
    originalAvailability: 'missing',
  } as never)).toMatchObject({ previewUrl: undefined, thumbnailUrl: undefined })
})
