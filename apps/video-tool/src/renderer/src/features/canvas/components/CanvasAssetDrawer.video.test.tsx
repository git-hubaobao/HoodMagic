import type { AssetItem } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CanvasAssetDrawer } from './CanvasAssetDrawer'
import { assetDurationLabel } from '../../../components/assets/assetDisplay'

const video: AssetItem = {
  id: 'clip', name: 'Clip', assetType: 'Video', status: 'Active', libraryKind: 'local',
  assetUrl: 'hoodmagic-media://artifact/clip', url: 'hoodmagic-media://artifact/clip',
  thumbnailUrl: `hoodmagic-image://workbench/${'a'.repeat(64)}.png`, originalAvailability: 'available',
  videoInputMediaFacts: { durationSeconds: 65.987654, mimeType: 'video/mp4', sizeBytes: 10 },
}
it('renders covers and concise durations, with only missing originals disabled', () => {
  const markup = renderToStaticMarkup(<CanvasAssetDrawer
    labels={{ assets: 'Assets', activeAssets: 'Library', closeAssets: 'Close', searchAssetsLabel: 'Search',
      searchAssets: 'Search', refreshAssets: 'Refresh', assetFilterAll: 'All', dragAsset: 'Add or drag' }}
    language="en" drawerRef={null} search="" filter="All"
    counts={{ All: 3, Image: 0, Video: 3, Audio: 0, Text: 0 }}
    items={[{ kind: 'asset', asset: video },
      { kind: 'asset', asset: { ...video, id: 'cover-failed', previewState: 'failed' } },
      { kind: 'asset', asset: { ...video, id: 'missing', originalAvailability: 'missing' } }]}
    emptyLabel="Empty" refreshing={false} mutationsDisabled={false} nodeCapacityAvailable={true}
    resizeHandle={{} as never} onClose={() => {}} onSearchChange={() => {}}
    onRefresh={() => {}} onFilterChange={() => {}} onAddAsset={() => {}} onAddText={() => {}}
  />)
  expect(markup).toContain(`src="${video.thumbnailUrl}"`)
  expect(markup).toContain('1:05')
  expect(markup).toContain('<small>Video·Local·mp4</small>')
  expect(markup).not.toContain('65.987654')
  expect(markup).not.toMatch(/<(video|audio)/u)
  expect(markup).toContain('data-preview-state="preview_failed"')
  expect(markup).toContain('data-preview-state="missing"')
  expect((markup.match(/disabled=""/g) ?? []).length).toBe(1)
})
it.each([[0, '0:00'], [9.9, '0:09'], [3661.5, '1:01:01'], [-1, undefined], [NaN, undefined]])(
  'formats only valid measured durations %s', (durationSeconds, label) => {
    expect(assetDurationLabel({ ...video, videoInputMediaFacts: { mimeType: 'video/mp4', sizeBytes: 10, durationSeconds } })).toBe(label)
  },
)
