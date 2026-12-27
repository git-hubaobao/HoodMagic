import { randomUUID } from 'node:crypto'
import { markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'
import { nativeDomainPreflight } from '../persistence/NativeDomainPreflight'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { LibraryUsage, LibraryChange, LibraryFolderImpact, LibraryListQuery, LibraryPage, LibrarySourceRef } from '../../shared/workbench/libraryContracts'
import { libraryContentKind, libraryIdentity, libraryName, libraryScopeKey, librarySearchText, librarySourceKey, parseLibraryListQuery, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { WorkbenchCloudObject, WorkbenchSourceProjection, WorkbenchStoredEntry } from './WorkbenchStoreContracts'
import { bumpLibraryRevision, canonicalWorkbenchJson, managedContentFromRow, entryFromRow, folderFromRow, getLibraryRevision, normalizedLibrarySource, placementFromRow, safeLibraryMetadata, safeWorkbenchCloudObject, workbenchFingerprint, workbenchJson, type WorkbenchRow } from './SqliteWorkbenchRecords'

export class SqliteWorkbenchLibrary {
  constructor(readonly database: DatabaseSync, readonly now: () => string) {}

  folder(id: string): WorkbenchRow {
    const row = this.database.prepare('SELECT * FROM workbench_library_folders WHERE id=?').get(libraryIdentity(id)) as WorkbenchRow | undefined
    if (!row) throw new WorkbenchInputError('folder_missing', 'This library folder no longer exists.')
    return row
  }
  assertFolderScope(id: string | null, scopeKey: string): void {
    if (id !== null && this.folder(id).scope_key !== scopeKey) throw new WorkbenchInputError('folder_scope_mismatch', 'A folder must belong to the same library connection.')
  }
  descendants(id: string): { id: string; depth: number }[] {
    this.folder(id)
    const rows = this.database.prepare('WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM workbench_library_folders WHERE id=? UNION ALL SELECT f.id,t.depth+1 FROM workbench_library_folders f JOIN tree t ON f.parent_id=t.id WHERE t.depth<100) SELECT * FROM tree ORDER BY depth DESC,id').all(id) as WorkbenchRow[]
    if (rows.some((row) => Number(row.depth) >= 100) || rows.length > 10000) throw new WorkbenchInputError('folder_tree_limit', 'The library folder tree exceeds its supported depth or size.')
    return rows.map((row) => ({ id: String(row.id), depth: Number(row.depth) }))
  }
  impact(folderId: string): LibraryFolderImpact {
    const folder = this.folder(folderId)
    const ids = this.descendants(folderId).map((row) => row.id)
    const placeholders = ids.map(() => '?').join(',')
    const placements = this.database.prepare(`SELECT id,entry_id,folder_id,revision,deleted_at FROM workbench_library_placements WHERE folder_id IN (${placeholders}) ORDER BY id`).all(...ids)
    const descendants = this.database.prepare(`SELECT id,parent_id,position,revision FROM workbench_library_folders WHERE id IN (${placeholders}) ORDER BY id`).all(...ids)
    const fingerprint = workbenchFingerprint({ scope: folder.scope_key, descendants, placements })
    return { folderId, revision: Number(folder.revision), childFolderCount: ids.length - 1, placementCount: placements.length, activePlacementCount: placements.filter((row) => row.deleted_at === null).length, fingerprint }
  }
  usage(input:{entryId:string;placementId:string}):LibraryUsage {
    const stored=this.get(libraryIdentity(input.entryId))
    const placement=stored?.placements.find(row=>row.id===libraryIdentity(input.placementId))
    if (!stored || !placement || placement.deletedAt) throw new WorkbenchInputError('entry_missing','Refresh the library.')
    const {entry}=stored, source=entry.source
    const selection={entryId:entry.id,placementId:placement.id,expectedEntryRevision:entry.revision,expectedPlacementRevision:placement.revision}
    const locations:Array<{kind:string;ownerId:string;referenceId:string}>=[]
    const db=this.database
    const roots=db.prepare("SELECT DISTINCT content_id FROM workbench_content_roots WHERE owner_kind='library' AND owner_id=? AND reference_id IN ('source','original:local','retained-original')").all(entry.id)
    for(const root of roots){
      for(const row of db.prepare("SELECT owner_kind,owner_id,reference_id FROM workbench_content_roots WHERE content_id=? AND owner_kind NOT IN ('library','operation') ORDER BY 1,2,3").all(root.content_id!)){
        locations.push({kind:String(row.owner_kind),ownerId:String(row.owner_id),referenceId:String(row.reference_id)})
      }
    }
    // Only search document fields in this open database, never the user's entire disk.
    for(const [table,owner,field] of [['animation_documents','id','content_json'],['director_scenes','id','content_json'],['storyboard_cells','book_id','value_json']] as const){
      if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) continue
      const sql='SELECT d.'+owner+' AS owner,d.id,j.fullkey FROM '+table+' d, json_tree(d.'+field+') j WHERE j.key IN (\'entryId\',\'libraryEntryId\') AND j.atom=? ORDER BY 1,2,3'
      for(const row of db.prepare(sql).all(entry.id)) locations.push({kind:table,ownerId:String(row.owner),referenceId:String(row.id)+' '+String(row.fullkey)})
    }
    const writable=source.kind==='managed_file' && placement.scope.kind==='local' && stored.placements.length===1 &&
      !db.prepare('SELECT 1 FROM workbench_legacy_source_mappings WHERE entry_id=? AND source_key<>?').get(entry.id,librarySourceKey(source))
    return {selection,writable,locations,fingerprint:workbenchFingerprint([selection,locations,source])}
  }
  changeOriginal(request:LibraryChange, contentId:string) {
    const {selection,writable,fingerprint}=this.usage(request)
    const stored=this.get(selection.entryId)!
    const old=stored.entry.source
    if (!writable || old.kind!=='managed_file' || fingerprint!==request.fingerprint ||
      request.expectedEntryRevision!==selection.expectedEntryRevision || request.expectedPlacementRevision!==selection.expectedPlacementRevision)
      throw new WorkbenchInputError('library_revision_conflict','Refresh the source before changing it.')
    const row=this.database.prepare('SELECT * FROM workbench_managed_content WHERE id=?').get(libraryIdentity(contentId))
    if(!row) throw new WorkbenchInputError('content_missing','Missing original.')
    const content=managedContentFromRow(row)
    if(content.contentKind!==stored.entry.contentKind || (request.action==='relink' && old.fileId!==content.id) ||
      !['replace','relink'].includes(request.action)) throw new WorkbenchInputError('content_identity_conflict','Choose an original of the same kind and identity.')
    const source={kind:'managed_file' as const,fileId:content.id},key=librarySourceKey(source)
    if(this.database.prepare('SELECT 1 FROM workbench_legacy_source_mappings WHERE source_key=? AND entry_id<>?').get(key,selection.entryId))
      throw new WorkbenchInputError('source_alias_conflict','That original already has a library entry.')
    const metadata=canonicalWorkbenchJson(safeLibraryMetadata({availability:'available',sizeBytes:content.sizeBytes,mimeType:content.mimeType,previewUrl:'hoodmagic-workbench://content/'+encodeURIComponent(content.id)}))
    this.database.prepare('UPDATE workbench_library_entries SET source_key=?,source_json=?,metadata_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
      .run(key,canonicalWorkbenchJson(source),metadata,this.now(),selection.entryId,selection.expectedEntryRevision)
    this.database.prepare('UPDATE workbench_legacy_source_mappings SET source_key=? WHERE entry_id=? AND source_key=?').run(key,selection.entryId,librarySourceKey(old))
    this.database.prepare("UPDATE workbench_content_roots SET content_id=? WHERE owner_kind='library' AND owner_id=? AND reference_id IN ('source','original:local')").run(content.id,selection.entryId)
    bumpLibraryRevision(this.database)
  }
  get(id: string): WorkbenchStoredEntry | undefined {
    const row = this.database.prepare('SELECT * FROM workbench_library_entries WHERE id=?').get(libraryIdentity(id)) as WorkbenchRow | undefined
    if (!row) return undefined
    const placements = (this.database.prepare('SELECT * FROM workbench_library_placements WHERE entry_id=? ORDER BY scope_key,id').all(id) as WorkbenchRow[]).map((placement) => ({
      ...placementFromRow(placement), ...(placement.cloud_object_json ? { cloudObject: workbenchJson<WorkbenchCloudObject>(placement.cloud_object_json) } : {}),
    }))
    return { entry: this.entry(row), placements }
  }
  private entry(row: WorkbenchRow) {
    const categories = this.database.prepare('SELECT category FROM workbench_library_categories WHERE entry_id=? ORDER BY category').all(String(row.id)).map(item => String(item.category) as 'portrait')
    const entry = { ...entryFromRow(row), categories }
    const retained = this.database.prepare("SELECT c.* FROM workbench_content_roots r JOIN workbench_managed_content c ON c.id=r.content_id WHERE r.owner_kind='library' AND r.owner_id=? AND r.reference_id='retained-original'").get(entry.id) as WorkbenchRow | undefined
    if (!retained) return entry
    const content = managedContentFromRow(retained)
    if (content.contentKind !== entry.contentKind) throw new WorkbenchInputError('content_identity_conflict', 'The retained original has a different media kind.')
    return { ...entry, previewUrl: `hoodmagic-workbench://content/${encodeURIComponent(content.id)}`, mimeType: content.mimeType, sizeBytes: content.sizeBytes, availability: 'available' as const }
  }
  find(source: LibrarySourceRef): WorkbenchStoredEntry | undefined {
    const row = this.database.prepare('SELECT entry_id FROM workbench_legacy_source_mappings WHERE source_key=?').get(librarySourceKey(source))
    return row ? this.get(String(row.entry_id)) : undefined
  }
  sync(sources: readonly WorkbenchSourceProjection[]): readonly WorkbenchStoredEntry[] {
    if (!Array.isArray(sources) || sources.length > 500) throw new WorkbenchInputError('source_batch_limit', 'Sync at most 500 library sources in one transaction.')
    let changed = false
    const result: WorkbenchStoredEntry[] = []
    for (const projection of sources) {
      const source = normalizedLibrarySource(projection.source)
      const key = librarySourceKey(source)
      const title = libraryName(projection.title)
      const metadata = canonicalWorkbenchJson(safeLibraryMetadata(projection.metadata))
      const kind = libraryContentKind(projection.contentKind)
      if (!Number.isFinite(Date.parse(projection.createdAt)) || !Array.isArray(projection.placements) || projection.placements.length > 100) throw new WorkbenchInputError('invalid_source_projection', 'Invalid library source projection.')
      const aliasKeys = [...new Set([key, ...(projection.aliases ?? []).map(librarySourceKey)])]
      if (aliasKeys.length > 20) throw new WorkbenchInputError('source_alias_limit', 'Too many source identities for one library entry.')
      const rows = this.database.prepare(`SELECT DISTINCT e.* FROM workbench_library_entries e JOIN workbench_legacy_source_mappings m ON m.entry_id=e.id WHERE m.source_key IN (${aliasKeys.map(() => '?').join(',')})`).all(...aliasKeys) as WorkbenchRow[]
      if (rows.length > 1) throw new WorkbenchInputError('source_alias_conflict', 'Source aliases already belong to different library entries.')
      const row = rows[0]
      const id = row ? String(row.id) : randomUUID()
      if (!row) {
        this.database.prepare('INSERT INTO workbench_library_entries(id,source_key,source_json,content_kind,title,search_text,title_custom,metadata_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,1,?,?)').run(id, key, canonicalWorkbenchJson(source), kind, title, librarySearchText(title), metadata, projection.createdAt, this.now())
        changed = true
      } else {
        if (row.content_kind !== kind) throw new WorkbenchInputError('source_kind_changed', 'An existing content source cannot change its media kind.')
        const projectedTitle = Number(row.title_custom) ? String(row.title) : title
        if (row.metadata_json !== metadata || row.title !== projectedTitle) {
          this.database.prepare('UPDATE workbench_library_entries SET title=?,search_text=?,metadata_json=?,revision=revision+1,updated_at=? WHERE id=?').run(projectedTitle, librarySearchText(projectedTitle), metadata, this.now(), id)
          changed = true
        }
      }
      for (const aliasKey of aliasKeys) this.database.prepare('INSERT INTO workbench_legacy_source_mappings(source_key,entry_id) VALUES(?,?) ON CONFLICT(source_key) DO NOTHING').run(aliasKey, id)
      if (projection.legacyPortrait && !this.database.prepare('SELECT 1 FROM workbench_portrait_migrations WHERE entry_id=?').get(id)) {
        this.database.prepare("INSERT INTO workbench_library_categories(entry_id,category) VALUES(?,'portrait') ON CONFLICT DO NOTHING").run(id)
        this.database.prepare('INSERT INTO workbench_portrait_migrations(entry_id,version,migrated_at) VALUES(?,1,?)').run(id, this.now())
        changed = true
      }
      for (const placement of projection.placements) {
        const scopeKey = libraryScopeKey(placement.scope)
        const cloudObject = safeWorkbenchCloudObject(placement.cloudObject)
        if (cloudObject && (placement.scope.kind !== 'cloud' || cloudObject.connectionId !== placement.scope.connectionId)) throw new WorkbenchInputError('cloud_scope_mismatch', 'Cloud object ownership must match the selected connection.')
        let folderId = placement.folderId ?? null
        if (projection.legacyGroup && folderId === null) {
          const legacyKey = `${scopeKey}:${libraryIdentity(projection.legacyGroup.id)}`
          const previousFolder = this.database.prepare('SELECT id FROM workbench_library_folders WHERE legacy_source_key=?').get(legacyKey)
          if (previousFolder) folderId = String(previousFolder.id)
          else {
            const baseName = libraryName(projection.legacyGroup.name)
            let name = baseName
            for (let suffix = 2; this.database.prepare('SELECT 1 FROM workbench_library_folders WHERE scope_key=? AND parent_id IS NULL AND name_key=?').get(scopeKey, librarySearchText(name)); suffix += 1) name = `${baseName.slice(0, 215)} (${suffix})`
            folderId = randomUUID()
            this.database.prepare('INSERT INTO workbench_library_folders(id,scope_key,parent_id,name,name_key,legacy_source_key) VALUES(?,?,NULL,?,?,?)').run(folderId, scopeKey, name, librarySearchText(name), legacyKey)
            changed = true
          }
        }
        this.assertFolderScope(folderId, scopeKey)
        const previous = this.database.prepare('SELECT id,cloud_object_json FROM workbench_library_placements WHERE entry_id=? AND scope_key=?').get(id, scopeKey)
        if (!previous) {
          this.database.prepare('INSERT INTO workbench_library_placements(id,entry_id,scope_key,folder_id,cloud_object_json) VALUES(?,?,?,?,?)').run(randomUUID(), id, scopeKey, folderId, cloudObject ? canonicalWorkbenchJson(cloudObject) : null)
          changed = true
        } else if (cloudObject && previous.cloud_object_json !== canonicalWorkbenchJson(cloudObject)) {
          this.database.prepare('UPDATE workbench_library_placements SET cloud_object_json=?,revision=revision+1 WHERE id=?').run(canonicalWorkbenchJson(cloudObject), previous.id!)
          changed = true
        }
        // Re-sync never moves a user's placement or resurrects a trashed item.
      }
      if (source.kind === 'managed_file' || source.kind === 'creative_text') {
        this.database.prepare("INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('library',?,'source',?) ON CONFLICT(owner_kind,owner_id,reference_id) DO NOTHING").run(id, source.fileId)
      }
      if (source.kind === 'managed_file' && projection.creativeOutput) {
        const mark = this.database.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('library',?,'creative-output',?)").run(id,source.fileId)
        if (mark.changes) changed = true
      }
      result.push(this.get(id)!)
    }
    if (changed) bumpLibraryRevision(this.database)
    return result
  }
  list(input: LibraryListQuery): LibraryPage {
    const query = nativeDomainPreflight('library', () => parseLibraryListQuery(input), '$')
    const scopeKey = libraryScopeKey(query.scope)
    if (query.folderId) nativeDomainPreflight('library', () => this.assertFolderScope(query.folderId!, scopeKey), '$.folderId')
    const revision = getLibraryRevision(this.database)
    const { cursor: _cursor, ...cursorQuery } = query
    const fingerprint = workbenchFingerprint(cursorQuery)
    let offset = 0
    if (query.cursor) {
      let cursor: { revision?: unknown; fingerprint?: unknown; offset?: unknown }
      try { cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as typeof cursor } catch { throw markAuthoritativePreflightRefusal(new WorkbenchInputError('invalid_cursor', 'Invalid library page cursor.'), 'library', '$.cursor') }
      if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('invalid_cursor', 'Invalid library page cursor.'), 'library', '$.cursor')
      if (cursor.revision !== revision || cursor.fingerprint !== fingerprint) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('library_page_changed', 'The library changed. Refresh before loading more items.'), 'library', '$.cursor')
      if (!Number.isSafeInteger(cursor.offset) || Number(cursor.offset) < 0) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('invalid_cursor', 'Invalid library page offset.'), 'library', '$.cursor')
      offset = Number(cursor.offset)
    }
    const filters = ['p.scope_key=?', query.trash ? 'p.deleted_at IS NOT NULL' : 'p.deleted_at IS NULL']
    const parameters: SQLInputValue[] = [scopeKey]
    if (query.collection === 'outputs') filters.push(`e.id IN (
      SELECT entry_id FROM workbench_legacy_source_mappings
      WHERE json_extract(source_key,'$[0]') IN ('creative_text','generation_artifact','legacy_image_artifact','legacy_video_task','director_export','imported_result')
      UNION SELECT owner_id FROM workbench_content_roots WHERE owner_kind='library' AND reference_id='creative-output'
    )`)
    if (query.collection === 'portrait') filters.push("EXISTS (SELECT 1 FROM workbench_library_categories c WHERE c.entry_id=e.id AND c.category='portrait')")
    if (query.category && query.category !== 'all') {
      if (query.category === 'other') filters.push("e.content_kind IN ('audio','file')")
      else { filters.push('e.content_kind=?'); parameters.push(query.category) }
    }
    if (Object.hasOwn(query, 'folderId')) {
      if (query.folderId === null) filters.push('p.folder_id IS NULL')
      else if (query.recursive) {
        const ids = nativeDomainPreflight('library', () => this.descendants(query.folderId!), '$.folderId').map((row) => row.id)
        filters.push(`p.folder_id IN (${ids.map(() => '?').join(',')})`); parameters.push(...ids)
      } else { filters.push('p.folder_id=?'); parameters.push(query.folderId!) }
    }
    if (query.search?.trim()) {
      filters.push("e.search_text LIKE ? ESCAPE '\\'")
      parameters.push(`%${librarySearchText(query.search.trim()).replace(/[\\%_]/gu, '\\$&')}%`)
    }
    const where = filters.join(' AND ')
    const total = Number(this.database.prepare(`SELECT COUNT(*) AS total FROM workbench_library_placements p JOIN workbench_library_entries e ON e.id=p.entry_id WHERE ${where}`).get(...parameters)?.total)
    const rows = this.database.prepare(`SELECT e.*,p.id AS placement_id,p.scope_key,p.folder_id,p.deleted_at,p.revision AS placement_revision FROM workbench_library_placements p JOIN workbench_library_entries e ON e.id=p.entry_id WHERE ${where} ORDER BY e.updated_at DESC,e.id,p.id LIMIT ? OFFSET ?`).all(...parameters, query.limit!, offset) as WorkbenchRow[]
    const folderRows = this.database.prepare('SELECT * FROM workbench_library_folders WHERE scope_key=? ORDER BY position,name_key,id LIMIT 10001').all(scopeKey) as WorkbenchRow[]
    if (folderRows.length > 10000) throw markAuthoritativePreflightRefusal(new WorkbenchInputError('folder_tree_limit', 'The library folder tree exceeds its supported size.'), 'library', '$.folderId')
    const items = rows.map((row) => ({ entry: this.entry(row), placement: placementFromRow({ ...row, id: row.placement_id!, entry_id: row.id!, revision: row.placement_revision! }) }))
    const nextOffset = offset + items.length
    return { items, folders: folderRows.map(folderFromRow), total, revision, scope: query.scope, searchScope: 'known-library', ...(nextOffset < total ? { nextCursor: Buffer.from(JSON.stringify({ revision, fingerprint, offset: nextOffset })).toString('base64url') } : {}) }
  }
}
