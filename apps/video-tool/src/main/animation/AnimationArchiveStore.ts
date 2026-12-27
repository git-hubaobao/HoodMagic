import type { DatabaseSync } from 'node:sqlite'
import type { AnimationRender } from '../../shared/animation/contracts'
import { managedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import { check, inspectAnimations, parseAnimations, type AnimationRows, type ProjectFileAnimations } from '../projects/files/ProjectFileAnimationsValidation'
import { PROJECT_CONTAINER_LIMITS } from '../workbench/projects/ProjectContainerPaths'
import { canonicalWorkbenchJson, workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import type { AnimationStoreCalls } from './AnimationStore'

// All revisions, including superseded assets, own independent roots. Render
// snapshots survive a purge, but the source document must never be resurrected.
function* roots(rows: AnimationRows) {
  for (const v of rows.versions) for (const a of v.content.assets)
    yield [`animation:${v.animationId}:${v.revision}`, a.id, a.contentId] as const
  for (const r of rows.renders) {
    for (const a of r.snapshot.assets) yield [`animation-render:${r.id}`, a.id, a.contentId] as const
    if (r.contentId) yield [`animation-output:${r.id}`, 'original', r.contentId] as const
  }
}

function checkOriginals(db: DatabaseSync, archive: ProjectFileAnimations) {
  const original = db.prepare('SELECT content_hash, mime_type, content_kind, size_bytes, relative_path FROM workbench_managed_content WHERE id=?')
  for (const { contentId, sha256, mimeType } of archive.originals) {
    const row = original.get(contentId)
    check(row && row.content_hash === sha256 && row.mime_type === mimeType && row.relative_path === `blobs/${contentId}` &&
      row.content_kind === mimeType.split('/')[0] && Number(row.size_bytes) > 0 && Number(row.size_bytes) <= PROJECT_CONTAINER_LIMITS.fileBytes)
  }
  // Native publications use 'source'; a migrated private library owns the
  // original via 'retained-original'. Neither title nor a preview is a binding.
  const entry = db.prepare(`SELECT e.content_kind, r.content_id FROM workbench_library_entries e
    JOIN workbench_library_placements p ON p.entry_id=e.id AND p.scope_key='local' AND p.deleted_at IS NULL
    JOIN workbench_content_roots r ON r.owner_kind='library' AND r.owner_id=e.id AND r.reference_id IN ('source','retained-original')
    WHERE e.id=?`)
  for (const r of archive.renders) if (r.entryId) {
    const owners = entry.all(r.entryId)
    check(owners.length && owners.every(o => o.content_id === r.contentId && o.content_kind === (r.format === 'png' ? 'image' : 'video')))
  }
}

function checkRoots(db: DatabaseSync, archive: ProjectFileAnimations) {
  const expected = new Map<string, string>()
  for (const [owner, ref, content] of roots(archive)) expected.set(`${owner}/${ref}`, content)
  for (const row of db.prepare(`SELECT owner_id,reference_id,content_id FROM workbench_content_roots WHERE owner_kind='project'
    AND (owner_id GLOB 'animation:*' OR owner_id GLOB 'animation-render:*' OR owner_id GLOB 'animation-output:*')`).iterate()) {
    const key = `${row.owner_id}/${row.reference_id}`
    check(expected.get(key) === row.content_id && expected.delete(key))
  }
  check(!expected.size)
}

/** One worker transaction. Do not use list/versions: those hide trash, purged
 * snapshots and revisions beyond the public history page. Bound before parsing. */
export function captureAnimationArchive(db: DatabaseSync, now: string): ProjectFileAnimations {
  check(!db.prepare('SELECT 1 FROM animation_editor_leases WHERE expires_at>? LIMIT 1').get(now))
  let budget = PROJECT_CONTAINER_LIMITS.jsonBytes
  for (const [table, column, limit] of [['animation_documents','content_json',1000], ['animation_versions','content_json',10000],
    ['animation_renders','record_json',10000], ['animation_render_archives','record_json',10000], ['animation_source_tombstones','animation_id',10000]] as const) {
    const stats = db.prepare(`SELECT count(*) AS n, total(length(CAST(${column} AS BLOB))) AS bytes FROM ${table}`).get()!
    // Preview locators are not serialized, so the raw store can be slightly larger.
    budget -= Number(stats.bytes)
    check(Number(stats.n) <= limit && budget >= -2 * 1024 ** 2)
  }
  const rows: AnimationRows = { documents: [], versions: [], tombstones: [], renders: [] }
  for (const d of db.prepare('SELECT * FROM animation_documents').iterate()) {
    rows.documents.push({ id: String(d.id), revision: Number(d.revision), content: JSON.parse(String(d.content_json)),
      createdAt: String(d.created_at), updatedAt: String(d.updated_at), ...(d.deleted_at !== null ? { deletedAt: String(d.deleted_at) } : {}) })
  }
  for (const v of db.prepare('SELECT * FROM animation_versions').iterate()) {
    rows.versions.push({ animationId: String(v.animation_id), revision: Number(v.revision), createdAt: String(v.created_at), content: JSON.parse(String(v.content_json)) })
  }
  for (const t of db.prepare('SELECT * FROM animation_source_tombstones').iterate()) {
    rows.tombstones.push({ animationId: String(t.animation_id), purgedAt: String(t.purged_at) })
  }
  const purged = new Set(rows.tombstones.map(t => t.animationId))
  for (const table of ['animation_renders','animation_render_archives']) {
    for (const row of db.prepare(`SELECT id,animation_id,updated_at,record_json FROM ${table}`).iterate()) {
      const { previewUrl, ...render } = JSON.parse(String(row.record_json)) as AnimationRender
      check(row.id === render.id && row.animation_id === render.animationId && row.updated_at === render.updatedAt &&
        purged.has(render.animationId) === (table === 'animation_render_archives'))
      if (previewUrl !== undefined) check(render.contentId && previewUrl === managedContentPreviewUrl(render.contentId))
      rows.renders.push(render)
    }
  }
  const archive = inspectAnimations(rows)
  checkOriginals(db, archive)
  checkRoots(db, archive)
  return archive
}

/** Private empty store only. No save/create/render calls: they would renumber
 * versions, synthesize receipts or admit a job against the current source. */
export function restoreAnimationArchive(db: DatabaseSync, now: string, input: AnimationStoreCalls['archiveRestore']['input']) {
  const archive = parseAnimations(input.animations)
  const current = captureAnimationArchive(db, now)
  if (current.documents.length || current.tombstones.length) {
    check(input.resume === true && workbenchFingerprint(current) === workbenchFingerprint(archive))
    return
  }
  check(!db.prepare('SELECT 1 FROM animation_receipts LIMIT 1').get())
  checkOriginals(db, archive)
  const insertDocument = db.prepare('INSERT INTO animation_documents(id,revision,content_json,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?)')
  const insertVersion = db.prepare('INSERT INTO animation_versions(animation_id,revision,content_json,created_at) VALUES(?,?,?,?)')
  const insertTombstone = db.prepare('INSERT INTO animation_source_tombstones(animation_id,purged_at) VALUES(?,?)')
  const renderInsert = (table: string) => db.prepare(`INSERT INTO ${table}(id,animation_id,request_fingerprint,record_json,updated_at) VALUES(?,?,?,?,?)`)
  const live = renderInsert('animation_renders'), retained = renderInsert('animation_render_archives')
  const root = db.prepare("INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('project',?,?,?)")
  const purged = new Set(archive.tombstones.map(t => t.animationId))
  for (const d of archive.documents) insertDocument.run(d.id, d.revision, canonicalWorkbenchJson(d.content), d.createdAt, d.updatedAt, d.deletedAt ?? null)
  for (const v of archive.versions) insertVersion.run(v.animationId, v.revision, canonicalWorkbenchJson(v.content), v.createdAt)
  for (const t of archive.tombstones) insertTombstone.run(t.animationId, t.purgedAt)
  for (const r of archive.renders) {
    const record = r.contentId ? { ...r, previewUrl: managedContentPreviewUrl(r.contentId) } : r
    const insert = purged.has(r.animationId) ? retained : live
    insert.run(r.id, r.animationId, `archive:${workbenchFingerprint(r)}`, canonicalWorkbenchJson(record), r.updatedAt)
  }
  for (const binding of roots(archive)) root.run(...binding)
}
