import { DatabaseSync } from 'node:sqlite'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { readGenerationStorePointer } from '../../features/generation/sqlite/GenerationStoragePointer'
import { unsupported } from './ProjectFileLibrary'

// The library port lists one scope at a time. Even an empty folder on a
// disconnected account must block a local-only checkpoint. Read the active
// SQLite index including WAL, never open a writable repository or enumerate keys.
export async function privateLibraryRevision(directory: string) {
  const db = await privateIndex(directory)
  try {
    const row = db.prepare(`SELECT revision,
      EXISTS(SELECT 1 FROM workbench_library_folders WHERE scope_key <> 'local') AS foreign_folder,
      EXISTS(SELECT 1 FROM workbench_library_placements WHERE scope_key <> 'local' OR deleted_at IS NOT NULL) AS excluded
      FROM workbench_library_state WHERE singleton=1`).get()
    if (!row || row.foreign_folder || row.excluded) throw unsupported()
    return Number(row.revision)
  } finally { db.close() }
}

async function privateIndex(directory: string) {
  const paths = generationStoragePaths(directory), pointer = await readGenerationStorePointer(paths)
  if (pointer && pointer.store !== 'sqlite') throw unsupported()
  return new DatabaseSync(pointer?.databasePath ?? paths.databasePath, { readOnly: true })
}

// Only the single-project profile is an ownership boundary. The UI catalog is
// paginated and hides tombstones; links and Canvas traversal miss unplaced books.
// Candidate versions and immutable snapshots can be appended without a book edit.
export async function privateStoryboardInventory(directory: string) {
  const db = await privateIndex(directory)
  try {
    const rows = db.prepare(`SELECT b.id, b.revision, b.deleted_at,
      (SELECT count(*) FROM storyboard_cell_versions v JOIN storyboard_cells c ON c.id=v.cell_id WHERE c.book_id=b.id) AS versions,
      (SELECT count(*) FROM storyboard_shot_snapshots s WHERE s.book_id=b.id) AS shots,
      (SELECT count(*) FROM storyboard_generation_requests g WHERE g.book_id=b.id) AS recipes,
      EXISTS(SELECT 1 FROM storyboard_generation_requests g WHERE g.book_id=b.id AND g.state NOT IN ('succeeded','failed','cancelled')) AS pending,
      EXISTS(SELECT 1 FROM storyboard_output_links l WHERE l.book_id=b.id) AS linked_outputs
      FROM storyboard_books b ORDER BY b.id LIMIT 1001`).all()
    if (rows.length > 1000 || rows.some(r => r.deleted_at !== null || r.pending || r.linked_outputs)) throw unsupported()
    return rows.map(r => ({ bookId: String(r.id), revision: Number(r.revision), versions: Number(r.versions), snapshots: Number(r.shots) + Number(r.recipes) }))
  } finally { db.close() }
}
