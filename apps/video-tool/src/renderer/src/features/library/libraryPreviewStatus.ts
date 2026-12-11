import type { LibraryPreview } from '../../../../shared/workbench/libraryContracts'
import type { LibraryCopy } from './libraryCopy'

/** Browser decode/network errors say nothing about whether the Main-owned original exists. */
export function libraryPreviewFailure(preview: LibraryPreview, mediaFailed: boolean, t: LibraryCopy): string | undefined {
  if (preview.previewError === 'size-limit') return t.previewSizeLimit
  if (preview.previewError === 'content-mismatch') return t.previewContentMismatch
  if (preview.warning === 'missing-content') return t.missingWarning
  if (preview.warning === 'unreadable-content') return t.originalUnreadable
  if (preview.warning === 'remote-unavailable' || mediaFailed && preview.warning === 'remote-content') return t.remoteUnavailable
  if (mediaFailed || preview.warning === 'preview-unavailable') return preview.entry.availability === 'available' ? t.previewAvailable : t.previewUnverified
  return undefined
}
