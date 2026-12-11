import { randomUUID } from 'node:crypto'
import { markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'
import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'
import type { DatabaseSync } from 'node:sqlite'
import type { LibraryMutation, LibraryMutationReceipt } from '../../shared/workbench/libraryContracts'
import { libraryScopeKey, librarySearchText, parseLibraryMutation, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { SqliteWorkbenchLibrary } from './SqliteWorkbenchLibrary'
import { bumpLibraryRevision, canonicalWorkbenchJson, workbenchFingerprint, workbenchJson, type WorkbenchRow } from './SqliteWorkbenchRecords'

/** Every mutation is all-or-nothing, CAS checked, and replayable by operation identity. */
export function mutateSqliteLibrary(database: DatabaseSync, now: () => string, value: LibraryMutation): LibraryMutationReceipt {
  const mutation = nativeDomainPreflight('library', () => parseLibraryMutation(value), '$')
  const fingerprint = workbenchFingerprint(mutation)
  const previous = database.prepare('SELECT fingerprint,result_json FROM workbench_mutation_receipts WHERE operation_id=?').get(mutation.operationId)
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('operation_conflict', 'This operation identity was used with different input.'), 'library', '$.operationId')
    return workbenchJson<LibraryMutationReceipt>(previous.result_json)
  }
  const library = new SqliteWorkbenchLibrary(database, now)
  const changedPlacementIds: string[] = []
  const siblings = (scopeKey: string, parentId: string | null) => database.prepare('SELECT id,position FROM workbench_library_folders WHERE scope_key=? AND parent_id IS ? ORDER BY position,name_key,id').all(scopeKey, parentId) as WorkbenchRow[]
  const normalizeOrder = (scopeKey: string, parentId: string | null, movingId?: string, requestedPosition?: number) => {
    const ordered = siblings(scopeKey, parentId).filter((row) => row.id !== movingId)
    if (movingId) ordered.splice(Math.min(requestedPosition ?? ordered.length, ordered.length), 0, { id: movingId, position: -1 })
    const update = database.prepare('UPDATE workbench_library_folders SET position=?,revision=revision+1 WHERE id=? AND position<>?')
    ordered.forEach((row, index) => update.run(index, String(row.id), index))
  }
  const targetDepth = (parentId: string | null): number => {
    let depth = 0, current = parentId
    const seen = new Set<string>()
    while (current !== null) {
      if (seen.has(current) || ++depth >= 100) throw new WorkbenchInputError('folder_tree_limit', 'The folder destination exceeds the supported hierarchy depth.')
      seen.add(current)
      const parent = library.folder(current)
      current = parent.parent_id === null ? null : String(parent.parent_id)
    }
    return depth
  }
  let createdFolderId: string | undefined
  const checkRevision = (actual: unknown, expected: number, path = '$.expectedRevision') => { if (Number(actual) !== expected) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('library_revision_conflict', 'This item changed. Refresh it before applying your edit.'), 'library', path) }
  if (mutation.type === 'set_entry_category') {
    const existing = library.get(mutation.entryId)
    if (!existing) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('entry_missing', 'This library entry no longer exists.'), 'library', '$.entryId')
    checkRevision(existing.entry.revision, mutation.expectedRevision)
    if (mutation.included) database.prepare('INSERT INTO workbench_library_categories(entry_id,category) VALUES(?,?) ON CONFLICT DO NOTHING').run(mutation.entryId, mutation.category)
    else database.prepare('DELETE FROM workbench_library_categories WHERE entry_id=? AND category=?').run(mutation.entryId, mutation.category)
    database.prepare('UPDATE workbench_library_entries SET revision=revision+1,updated_at=? WHERE id=?').run(now(), mutation.entryId)
  } else if (mutation.type === 'rename_entry') {
    const existing = library.get(mutation.entryId)
    if (!existing) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('entry_missing', 'This library entry no longer exists.'), 'library', '$.entryId')
    checkRevision(existing.entry.revision, mutation.expectedRevision)
    database.prepare('UPDATE workbench_library_entries SET title=?,search_text=?,title_custom=1,revision=revision+1,updated_at=? WHERE id=?').run(mutation.title, librarySearchText(mutation.title), now(), mutation.entryId)
  } else if (mutation.type === 'create_folder') {
    const scopeKey = libraryScopeKey(mutation.scope)
    nativeDomainPreflight('library', () => library.assertFolderScope(mutation.parentId, scopeKey), '$.parentId')
    nativeDomainPreflight('library', () => targetDepth(mutation.parentId), '$.parentId')
    normalizeOrder(scopeKey, mutation.parentId)
    const position = siblings(scopeKey, mutation.parentId).length
    createdFolderId = randomUUID()
    database.prepare('INSERT INTO workbench_library_folders(id,scope_key,parent_id,name,name_key,position) VALUES(?,?,?,?,?,?)').run(createdFolderId, scopeKey, mutation.parentId, mutation.name, librarySearchText(mutation.name), position)
  } else if (mutation.type === 'rename_folder' || mutation.type === 'move_folder' || mutation.type === 'delete_folder') {
    const folder = nativeDomainPreflight('library', () => library.folder(mutation.folderId), '$.folderId')
    checkRevision(folder.revision, mutation.expectedRevision)
    if (mutation.type === 'rename_folder') database.prepare('UPDATE workbench_library_folders SET name=?,name_key=?,revision=revision+1 WHERE id=?').run(mutation.name, librarySearchText(mutation.name), mutation.folderId)
    else if (mutation.type === 'move_folder') {
      nativeDomainPreflight('library', () => library.assertFolderScope(mutation.parentId, String(folder.scope_key)), '$.parentId')
      const descendants = nativeDomainPreflight('library', () => library.descendants(mutation.folderId), '$.folderId')
      if (mutation.parentId !== null && descendants.some((item) => item.id === mutation.parentId)) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('folder_cycle', 'A folder cannot be moved into itself or a descendant.'), 'library', '$.parentId')
      if (nativeDomainPreflight('library', () => targetDepth(mutation.parentId), '$.parentId') + Math.max(...descendants.map((item) => item.depth)) >= 100) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('folder_tree_limit', 'The moved subtree exceeds the supported hierarchy depth.'), 'library', '$.parentId')
      const previousParent = folder.parent_id === null ? null : String(folder.parent_id)
      database.prepare('UPDATE workbench_library_folders SET parent_id=?,revision=revision+1 WHERE id=?').run(mutation.parentId, mutation.folderId)
      if (previousParent !== mutation.parentId) normalizeOrder(String(folder.scope_key), previousParent)
      normalizeOrder(String(folder.scope_key), mutation.parentId, mutation.folderId, mutation.position)
    } else {
      const impact = nativeDomainPreflight('library', () => library.impact(mutation.folderId), '$.folderId')
      if (impact.placementCount !== mutation.confirmedPlacementCount || impact.fingerprint !== mutation.expectedImpactFingerprint) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('folder_impact_changed', 'The folder contents changed. Review the updated deletion summary.'), 'library', impact.placementCount !== mutation.confirmedPlacementCount ? '$.confirmedPlacementCount' : '$.expectedImpactFingerprint')
      if (mutation.mode === 'empty_only' && (impact.placementCount > 0 || impact.childFolderCount > 0)) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('folder_not_empty', 'Choose whether to move the contents to the root or to the recycle bin.'), 'library', '$.mode')
      const descendants = nativeDomainPreflight('library', () => library.descendants(mutation.folderId), '$.folderId')
      for (const child of descendants) {
        const placements = database.prepare('SELECT id FROM workbench_library_placements WHERE folder_id=?').all(child.id)
        changedPlacementIds.push(...placements.map((item) => String(item.id)))
        if (mutation.mode === 'trash_contents') database.prepare('UPDATE workbench_library_placements SET folder_id=NULL,deleted_at=COALESCE(deleted_at,?),revision=revision+1 WHERE folder_id=?').run(now(), child.id)
        else database.prepare('UPDATE workbench_library_placements SET folder_id=NULL,revision=revision+1 WHERE folder_id=?').run(child.id)
        database.prepare('DELETE FROM workbench_library_folders WHERE id=?').run(child.id)
      }
      normalizeOrder(String(folder.scope_key), folder.parent_id === null ? null : String(folder.parent_id))
    }
  } else {
    const placements = mutation.placementIds.map((id, index) => {
      const row = database.prepare('SELECT * FROM workbench_library_placements WHERE id=?').get(id) as WorkbenchRow | undefined
      if (!row) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('placement_missing', 'A selected library placement no longer exists.'), 'library', `$.placementIds[${index}]`)
      checkRevision(row.revision, mutation.expectedRevisions[index]!, `$.expectedRevisions[${index}]`)
      return row
    })
    if (new Set(placements.map((row) => row.scope_key)).size !== 1) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('mixed_library_scopes', 'Apply this operation to one library connection at a time.'), 'library', '$.placementIds')
    if (mutation.type === 'move_placements') {
      nativeDomainPreflight('library', () => library.assertFolderScope(mutation.folderId, String(placements[0]!.scope_key)), '$.folderId')
      if (placements.some((row) => row.deleted_at !== null)) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('placement_trashed', 'Restore the entries before moving them.'), 'library', '$.placementIds')
      for (const row of placements) database.prepare('UPDATE workbench_library_placements SET folder_id=?,revision=revision+1 WHERE id=?').run(mutation.folderId, row.id!)
    } else {
      const deletedAt = mutation.type === 'trash_placements' ? now() : null
      for (const row of placements) database.prepare('UPDATE workbench_library_placements SET deleted_at=?,revision=revision+1 WHERE id=?').run(deletedAt, row.id!)
    }
    changedPlacementIds.push(...mutation.placementIds)
  }
  const receipt: LibraryMutationReceipt = { operationId: mutation.operationId, revision: bumpLibraryRevision(database), changedPlacementIds, ...(createdFolderId ? { folderId: createdFolderId } : {}) }
  database.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(mutation.operationId, fingerprint, canonicalWorkbenchJson(receipt), now())
  return receipt
}
