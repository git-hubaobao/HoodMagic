import type { LibraryEntry, LibraryPlacement } from './libraryContracts'

export type LibraryThumbnailLocator = Readonly<{
  entryId: string
  placementId: string
  connectionId: string
  entryRevision: number
  placementRevision: number
}>

/** Display-only capture. Main rechecks every identity and revision before any I/O. */
export function libraryThumbnailUrl(entry: LibraryEntry, placement: LibraryPlacement): string | undefined {
  if (placement.scope.kind !== 'cloud' || placement.deletedAt || !['image', 'video'].includes(entry.contentKind))
    return undefined
  return `hoodmagic-image://library-thumbnail/${[entry.id, placement.id, placement.scope.connectionId, String(entry.revision), String(placement.revision)].map(encodeURIComponent).join('/')}`
}

export function parseLibraryThumbnailLocator(value: string): LibraryThumbnailLocator | undefined {
  try {
    const url = new URL(value)
    if (
      url.protocol !== 'hoodmagic-image:' ||
      url.hostname !== 'library-thumbnail' ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return undefined
    const parts = url.pathname.slice(1).split('/')
    if (parts.length !== 5) return undefined
    const values = parts.map(decodeURIComponent)
    if (
      values.some(
        (part, index) =>
          !part ||
          part.length > 240 ||
          Array.from(part).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
          encodeURIComponent(part) !== parts[index],
      )
    )
      return undefined
    const [entryId, placementId, connectionId] = values
    if (!entryId || !placementId || !connectionId) return undefined
    const entryRevision = Number(values[3]),
      placementRevision = Number(values[4])
    if (
      ![entryRevision, placementRevision].every((value) => Number.isSafeInteger(value) && value >= 0) ||
      String(entryRevision) !== values[3] ||
      String(placementRevision) !== values[4]
    )
      return undefined
    return { entryId, placementId, connectionId, entryRevision, placementRevision }
  } catch {
    return undefined
  }
}
