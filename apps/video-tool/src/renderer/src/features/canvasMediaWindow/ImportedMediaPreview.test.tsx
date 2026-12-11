import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ImportedOriginalView } from '../projects/ImportedResultControls'

const fixture = vi.hoisted(() => ({
  mediaKind: 'image' as 'image' | 'video',
  mediaUrl: `hoodmagic-image://workbench/${'a'.repeat(64)}.png`,
}))
vi.mock('../projects/ImportedCanvasResultsContext', () => ({
  useImportedCanvasResults: () => undefined,
  useImportedResultPreview: () => ({
    loading: false,
    preview: {
      mediaKind: fixture.mediaKind,
      mediaUrl: fixture.mediaUrl,
      name: 'Pinned imported original',
      availability: 'available',
    },
  }),
}))

const render = () =>
  renderToStaticMarkup(
    <ImportedOriginalView
      nodeId="imported-source-node"
      reference={{ snapshotId: 'snapshot-V1', outputId: 'output-V1' }}
    />,
  )
describe('imported Canvas original native preview entry', () => {
  it('accepts safe image/media presentation aliases without permitting network or file URLs', () => {
    for (const [mediaKind, mediaUrl] of [
      ['image', `hoodmagic-image://workbench/${'a'.repeat(64)}.png`],
      ['video', `hoodmagic-media://workbench/${'b'.repeat(64)}.mp4`],
    ] as const) {
      fixture.mediaKind = mediaKind
      fixture.mediaUrl = mediaUrl
      const markup = render()
      expect(markup).toContain(`data-media-viewer-trigger="${mediaKind}"`)
      expect(markup).toContain(`src="${mediaUrl}"`)
      expect(markup).not.toContain('controls=""')
      expect(markup).not.toContain('aria-modal')
    }
    for (const mediaUrl of [
      'https://example.invalid/private.mp4',
      'file:///C:/private.mp4',
      'hoodmagic-media://workbench/invalid.mp4',
    ]) {
      fixture.mediaUrl = mediaUrl
      expect(render()).not.toContain('data-media-viewer-trigger')
      expect(render()).not.toContain(`src="${mediaUrl}"`)
    }
  })
  it('normalizes a retained legacy original locator to the existing controlled preview protocol', () => {
    fixture.mediaKind = 'image'
    fixture.mediaUrl = `hoodmagic-workbench://content/${'c'.repeat(64)}.png`
    const markup = render()
    expect(markup).toContain(`src="hoodmagic-image://workbench/${'c'.repeat(64)}.png"`)
    expect(markup).not.toContain('src="hoodmagic-workbench:')
  })
})
