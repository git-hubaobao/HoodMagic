import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryImportBatch, LibraryPage } from '../../../../shared/workbench/libraryContracts'
import type { ChatAudioReferenceSelection } from '../../../../shared/workbench/chatAudio'

type Row = LibraryPage['items'][number]

/** Re-read the exact Main original before changing an editor's existing reference. */
export async function validateAudioReferenceSelections(
  api: Pick<VideoToolApi, 'previewWorkbenchLibrary'>,
  selections: readonly ChatAudioReferenceSelection[],
  acceptedMedia: readonly string[],
  isCurrent: () => boolean,
): Promise<boolean> {
  for (const selected of selections) {
    if (!isCurrent()) return false
    const value = await api.previewWorkbenchLibrary(selected.entryId, selected.placementId)
    if (!isCurrent()) return false
    if (value.entry.id !== selected.entryId || value.entry.revision !== selected.expectedRevision)
      throw Error('chat_audio_reference_changed')
    if (!acceptedMedia.includes(value.kind) || value.entry.contentKind !== value.kind || value.entry.availability !== 'available' ||
      value.warning === 'remote-content' || value.warning === 'remote-unavailable' || value.warning === 'missing-content' || value.warning === 'unreadable-content')
      throw Error('chat_audio_reference_invalid')
  }
  return true
}

/** Resolve only originals named by this import; unrelated recent library items cannot be adopted. */
export async function importedAudioReferenceSelections(
  api: Pick<VideoToolApi, 'listWorkbenchLibrary'>,
  batch: LibraryImportBatch,
  acceptedMedia: readonly string[],
  isCurrent: () => boolean,
): Promise<readonly ChatAudioReferenceSelection[]> {
  // A provider or local importer may finish an item after cancellation. The
  // durable original stays in the library, but cancellation must not replace
  // the editor's previous selection with that late result.
  if (batch.state !== 'completed' || batch.cancelRequested || batch.items.some((item) => item.state !== 'succeeded'))
    throw Error('chat_audio_reference_invalid')
  const receipts = new Map(batch.items.filter((item) => item.state === 'succeeded' && item.entryId).map((item) => [item.entryId!, item]))
  const ids = new Set(receipts.keys())
  if (!ids.size) throw Error('chat_audio_reference_invalid')
  const found = new Map<string, Row>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await api.listWorkbenchLibrary({ scope: batch.scope, folderId: batch.folderId, limit: 60, ...(cursor ? { cursor } : {}) })
    if (!isCurrent()) return []
    for (const row of page.items) {
      if (!ids.has(row.entry.id) || row.placement.entryId !== row.entry.id || row.placement.scope.kind !== 'local' || row.placement.deletedAt || row.placement.folderId !== batch.folderId) continue
      const receipt = receipts.get(row.entry.id)!
      if (receipt.placementId && receipt.placementId !== row.placement.id) continue
      if (receipt.entryRevision !== undefined && receipt.entryRevision !== row.entry.revision) throw Error('chat_audio_reference_changed')
      if (row.entry.availability !== 'available' || !acceptedMedia.includes(row.entry.contentKind)) throw Error('chat_audio_reference_invalid')
      const previous = found.get(row.entry.id)
      if (previous && previous.placement.id !== row.placement.id) throw Error('chat_audio_reference_changed')
      found.set(row.entry.id, row)
    }
    if (found.size === ids.size) break
    cursor = page.nextCursor
    if (cursor && cursors.has(cursor)) throw Error('chat_audio_reference_changed')
    if (cursor) cursors.add(cursor)
  } while (cursor)
  if (found.size !== ids.size) throw Error('chat_audio_reference_changed')
  return [...ids].map((id) => {
    const { entry, placement } = found.get(id)!
    return { entryId: entry.id, placementId: placement.id, expectedRevision: entry.revision }
  })
}
