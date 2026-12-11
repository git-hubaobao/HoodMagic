import { describe, expect, it } from 'vitest'
import type { LibraryPreview } from '../../../../shared/workbench/libraryContracts'
import { libraryCopy } from './libraryCopy'
import { libraryPreviewFailure } from './libraryPreviewStatus'

const preview: LibraryPreview = {
  entry: {
    id: 'cloud-entry',
    source: { kind: 'legacy_asset', assetId: 'cloud-image' },
    title: 'Cloud original',
    contentKind: 'image',
    revision: 1,
    createdAt: '',
    updatedAt: '',
    availability: 'remote',
  },
  kind: 'image',
  warning: 'remote-unavailable',
}
describe('cloud preview failure messages', () => {
  it('explains cache bounds and identity mismatch without labelling the remote original missing', () => {
    for (const language of ['zh', 'en'] as const) {
      const t = libraryCopy[language]
      expect(libraryPreviewFailure({ ...preview, previewError: 'size-limit' }, false, t)).toBe(t.previewSizeLimit)
      expect(libraryPreviewFailure({ ...preview, previewError: 'content-mismatch' }, false, t)).toBe(
        t.previewContentMismatch,
      )
      expect(libraryPreviewFailure(preview, false, t)).toBe(t.remoteUnavailable)
    }
  })
})
