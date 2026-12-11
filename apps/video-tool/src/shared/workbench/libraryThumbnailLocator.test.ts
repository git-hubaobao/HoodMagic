import { describe, expect, it } from 'vitest'
import type { LibraryEntry, LibraryPlacement } from './libraryContracts'
import { libraryThumbnailUrl, parseLibraryThumbnailLocator } from './libraryThumbnailLocator'

const entry: LibraryEntry = {
  id: 'entry-one',
  source: { kind: 'legacy_asset', assetId: 'asset-one' },
  title: 'Fixture',
  contentKind: 'image',
  availability: 'remote',
  revision: 4,
  createdAt: '',
  updatedAt: '',
}
const placement: LibraryPlacement = {
  id: 'placement-one',
  entryId: entry.id,
  scope: { kind: 'cloud', connectionId: 'connection-one' },
  revision: 3,
  folderId: null,
}
describe('captured lazy cloud-thumbnail locator', () => {
  it('captures entry, placement, connection and both revisions without URLs, credentials or paths', () => {
    const url = libraryThumbnailUrl(entry, placement)!
    expect(parseLibraryThumbnailLocator(url)).toEqual({
      entryId: entry.id,
      placementId: placement.id,
      connectionId: 'connection-one',
      entryRevision: 4,
      placementRevision: 3,
    })
    expect(libraryThumbnailUrl({ ...entry, contentKind: 'audio' }, placement)).toBeUndefined()
    expect(libraryThumbnailUrl(entry, { ...placement, scope: { kind: 'local' } })).toBeUndefined()
    expect(libraryThumbnailUrl(entry, { ...placement, deletedAt: 'today' })).toBeUndefined()
  })
  it('rejects malformed identities, URL credentials, extra query authority and noncanonical revisions', () => {
    const url = libraryThumbnailUrl(entry, placement)!
    for (const invalid of [
      url + '?url=https://other.invalid',
      url + '#fragment',
      url.replace('://', '://user:pass@'),
      url.replace('/4/3', '/04/3'),
      url.replace('/4/3', '/-1/3'),
      url.replace('/entry-one/', '/%00/'),
      url.replace('/entry-one/', '//'),
      url + '/extra',
      url.replace('hoodmagic-image:', 'https:'),
    ])
      expect(parseLibraryThumbnailLocator(invalid)).toBeUndefined()
  })
})
