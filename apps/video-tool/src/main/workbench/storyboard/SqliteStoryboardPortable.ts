import type {
  PortableStoryboardDocument,
  PortableStoryboardSnapshot,
} from '../../../shared/workbench/portableStoryboard'
import type { StoryboardCellVersion, StoryboardCellValue } from '../../../shared/workbench/storyboardContracts'
import {
  storyboardArray,
  storyboardBoolean,
  storyboardIdentity,
  storyboardRecord,
} from '../../../shared/workbench/storyboardValidation'
import type { StoryboardCanvasJournal } from './StoryboardCanvasOwnership'
import type { StoryboardStoreCalls } from './StoryboardStoreContracts'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { parsePortableStoryboard, sanitizePortableStoryboard } from './StoryboardPortable'
import { sbFail, sbJson, sbParse, storyboardFingerprint, type Row } from './SqliteStoryboardRecords'
const selected = (v: StoryboardCellValue) =>
  v.kind === 'media' || v.kind === 'motion'
    ? v.slots.flatMap((s) => (s.selectedVersionId ? [s.selectedVersionId] : []))
    : []
/** Invoked inside the existing worker transaction. No filesystem work or supplier state is restored. */
export class SqliteStoryboardPortable extends SqliteStoryboardDocuments {
  captureState(bookId:string):StoryboardStoreCalls['getStoryboardBookCaptureState']['result'] {
    const row=this.raw('storyboard_books',storyboardIdentity(bookId))
    return {revision:Number(row.revision),retainedOnly:Boolean(this.db.prepare('SELECT operation_id FROM workbench_mutation_receipts WHERE operation_id=?').get('storyboard-purged:'+bookId))}
  }
  capture(input: StoryboardStoreCalls['captureStoryboardPortable']['input']): PortableStoryboardDocument {
    storyboardRecord(input, ['bookIds', 'includeHistory', 'snapshotIds'])
    const bookIds = [...new Set(storyboardArray(input.bookIds, storyboardIdentity, 1000))],
      history = storyboardBoolean(input.includeHistory),
      requested = new Set(storyboardArray(input.snapshotIds ?? [], storyboardIdentity, 20000))
    for (const snapshotId of requested) {
      const r = this.db.prepare('SELECT book_id FROM storyboard_shot_snapshots WHERE id=?').get(snapshotId)
      if (!r) return sbFail('storyboard_snapshot_missing', 'A retained shot snapshot is unavailable.')
      if (!bookIds.includes(String(r.book_id))) bookIds.push(String(r.book_id))
    }
    const contentIds = new Set<string>()
    const books = bookIds.map((bookId) => {
      const retainedOnly=this.captureState(bookId).retainedOnly
      if(retainedOnly&&![...requested].some(snapshotId=>this.db.prepare('SELECT id FROM storyboard_shot_snapshots WHERE id=? AND book_id=?').get(snapshotId,bookId)))return sbFail('storyboard_purged','A removed book is exportable only as the owner of an explicitly retained generation snapshot.')
      const document = retainedOnly?this.retainedDocument(bookId):this.get(bookId, true),
        all = (
          this.db
            .prepare(
              'SELECT version_json FROM storyboard_cell_versions WHERE cell_id IN (SELECT id FROM storyboard_cells WHERE book_id=?) ORDER BY created_at,id',
            )
            .all(bookId) as Row[]
        ).map((r) => sbParse<StoryboardCellVersion>(r.version_json))
      const snapshots = (
        this.db
          .prepare('SELECT snapshot_json FROM storyboard_shot_snapshots WHERE book_id=? ORDER BY created_at,id')
          .all(bookId) as Row[]
      ).map((r) => sbParse<PortableStoryboardSnapshot>(r.snapshot_json))
      const needed = new Set(
        document.cells.flatMap((c) => [
          ...(c.currentValueVersionId ? [c.currentValueVersionId] : []),
          ...selected(c.value),
        ]),
      )
      const mediaSlots = new Map(
        document.cells.flatMap((c) =>
          c.value.kind === 'media' || c.value.kind === 'motion' ? c.value.slots.map((s) => [s.slotId, s] as const) : [],
        ),
      )
      for (const draft of [...document.cells.map((c) => c.draft), ...document.columns.map((c) => c.generationDefaults)])
      {
        for (const reference of draft.references ?? []) {
          const source = reference.source
          if (source.kind === 'managed' || source.kind === 'library') contentIds.add(source.contentId)
          else if (source.kind === 'document') { contentIds.add(source.contentId); contentIds.add(source.textContentId) }
          else if (source.kind === 'storyboard_media') {
            const versionId = mediaSlots.get(source.slotId)?.selectedVersionId
            if (versionId) needed.add(versionId)
          }
        }
        for (const slotId of draft.mediaSelections) {
          const versionId = mediaSlots.get(slotId)?.selectedVersionId
          if (versionId) needed.add(versionId)
        }
      }
      const visit = (v: unknown): void => {
        if (Array.isArray(v)) {
          v.forEach(visit)
          return
        }
        if (v && typeof v === 'object')
          for (const [k, x] of Object.entries(v)) {
            if ((k === 'versionId' || k === 'sourceVersionId') && typeof x === 'string') needed.add(x)
            else visit(x)
          }
      }
      snapshots.forEach((s) => visit(s.snapshot))
      if (history) all.forEach((v) => needed.add(v.versionId))
      let changed = true
      while (changed) {
        changed = false
        for (const v of all)
          if (needed.has(v.versionId) && v.value)
            for (const nested of selected(v.value))
              if (!needed.has(nested)) {
                needed.add(nested)
                changed = true
              }
      }
      const versions = all.filter((v) => needed.has(v.versionId))
      for (const v of versions)
        if (v.mediaSource) {
          contentIds.add(v.mediaSource.contentId)
        }
      const frozenIds = new Set(versions.flatMap((v) => (v.frozenInputId ? [v.frozenInputId] : [])))
      for (const r of this.db
        .prepare('SELECT * FROM storyboard_generation_requests WHERE book_id=?')
        .all(bookId) as Row[]) {
        const commandId = String(r.command_id)
        if (!history && !frozenIds.has(commandId)) continue
        if (snapshots.some((s) => s.snapshotId === commandId)) continue
        const roots = (
          this.db
            .prepare(
              "SELECT content_id FROM workbench_content_roots WHERE owner_kind='storyboard_snapshot' AND owner_id=?",
            )
            .all(commandId) as Row[]
        ).map((x) => String(x.content_id))
        const frozen = sbParse<Record<string, unknown> & StoryboardCanvasJournal>(r.frozen_input_json)
        const request = sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['request']>(r.request_json)
        const guard = sbParse<StoryboardStoreCalls['prepareStoryboardGeneration']['input']['dependencyGuard']>(r.dependency_guard_json)
        const binding = frozen.canvasBinding
        // Keep immutable provenance, not the local workspace or execution journal.
        const snapshot = binding && r.run_id ? {
          ...frozen, cellId: String(r.cell_id), sourceRunId: String(r.run_id),
          canvasOwner: { workflowId: binding.workflowId, nodeId: binding.nodeId, workflowRevision: binding.workflowRevision },
        } : frozen
        snapshots.push({
          snapshotId: commandId,
          bookId,
          rowId: String(r.row_id),
          acceptedRevisions: {
            structure: guard.structureRevision ?? document.book.structureRevision,
            defaults: guard.defaultsRevision ?? document.book.defaultsRevision,
            [String(r.cell_id)]: request.expectedValueRevision,
          },
          compilerVersion: 'storyboard-cell/1',
          semanticHash: storyboardFingerprint(frozen),
          snapshot: snapshot as PortableStoryboardSnapshot['snapshot'],
          contentIds: roots,
        })
      }
      // Cell recipes are appended after the initial adopted-value closure.
      // A historical retry keeps its original version provenance even in current-only exports.
      snapshots.forEach((s) => visit(s.snapshot))
      let expanded = true
      while (expanded) {
        expanded = false
        for (const version of all) if (needed.has(version.versionId) && !versions.some(v => v.versionId === version.versionId)) {
          versions.push(version); expanded = true
          if (version.value) for (const nested of selected(version.value)) needed.add(nested)
          if (version.mediaSource) {
            contentIds.add(version.mediaSource.contentId)
          }
        }
      }
      // A retained recipe may identify its Director source without a versionId.
      // Keep the matching immutable version so source ownership and remapping stay typed.
      const directorExports = new Set<string>()
      const visitDirector = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(visitDirector)
          return
        }
        if (value && typeof value === 'object')
          for (const [key, item] of Object.entries(value)) {
            if (
              key === 'director' &&
              item &&
              typeof item === 'object' &&
              'exportId' in item &&
              typeof item.exportId === 'string'
            )
              directorExports.add(item.exportId)
            else visitDirector(item)
          }
      }
      snapshots.forEach((s) => visitDirector(s.snapshot))
      for (const exportId of directorExports) {
        const matches = all.filter((v) => v.mediaSource?.director?.exportId === exportId)
        if (!matches.length)
          return sbFail('storyboard_source_missing', 'A retained Director source has no immutable version owner.')
        for (const version of matches)
          if (!versions.some((v) => v.versionId === version.versionId)) {
            versions.push(version)
            contentIds.add(version.mediaSource!.contentId)
          }
      }
      for (const s of snapshots) for (const cid of s.contentIds) contentIds.add(cid)
      return { document, versions, snapshots,...(retainedOnly?{retainedOnly:true as const}:{}) }
    })
    const contents = [...contentIds].map((contentId) => {
      // Immutable versions retain the availability observed when imported. A later
      // import can restore the same original; export its current managed identity.
      // Filesystem verification remains with the Main package/project collector.
      const c = this.db.prepare('SELECT * FROM workbench_managed_content WHERE id=?').get(contentId)
      return c
        ? {
            kind: 'managed' as const,
            contentId,
            sha256: String(c.content_hash),
            mimeType: String(c.mime_type),
            sizeBytes: Number(c.size_bytes),
          }
        : { kind: 'missing' as const, dependencyId: contentId, label: 'Missing storyboard original' }
    })
    return sanitizePortableStoryboard({ version: 1, scope: history ? 'history' : 'current', books, contents })
  }
  receiptFor(operationId: string): { bookIds: readonly string[] } | undefined {
    const r = this.db
      .prepare('SELECT result_json FROM workbench_mutation_receipts WHERE operation_id=?')
      .get(storyboardIdentity(operationId))
    if (!r) return undefined
    const value = sbParse<{ bookIds?: readonly string[] }>(r.result_json)
    if (!Array.isArray(value.bookIds))
      return sbFail('storyboard_command_conflict', 'This identity belongs to another operation.')
    return { bookIds: value.bookIds }
  }
  importPackage(input: StoryboardStoreCalls['importStoryboardPortable']['input']): { bookIds: readonly string[] } {
    storyboardRecord(input, ['operationId', 'document'])
    const operationId = storyboardIdentity(input.operationId),
      document = parsePortableStoryboard(input.document)
    return this.receipt(operationId, { kind: 'storyboard_portable_import', document }, () => {
      const expected = new Map(document.contents.map((c) => [c.kind === 'managed' ? c.contentId : c.dependencyId, c]))
      for (const content of document.contents)
        if (content.kind === 'managed') {
          const c = this.db.prepare('SELECT * FROM workbench_managed_content WHERE id=?').get(content.contentId)
          if (
            !c ||
            c.content_hash !== content.sha256 ||
            Number(c.size_bytes) !== content.sizeBytes ||
            c.mime_type !== content.mimeType
          )
            return sbFail('storyboard_original_missing', 'An imported original is not yet verified.')
        }
      for (const item of document.books) {
        const d = item.document,
          b = d.book
        if (this.db.prepare('SELECT id FROM storyboard_books WHERE id=?').get(b.bookId))
          return sbFail('storyboard_import_identity_conflict', 'Import always creates a new document identity.')
        this.db
          .prepare(
            'INSERT INTO storyboard_books(id,title,revision,structure_revision,defaults_revision,defaults_json,global_context,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
          )
          .run(
            b.bookId,
            b.title,
            b.revision,
            b.structureRevision,
            b.defaultsRevision,
            sbJson(b.defaults),
            b.globalContext,
            b.createdAt,
            b.updatedAt,
            b.deletedAt ?? null,
          )
        for (const [order, c] of d.columns.entries())
          this.db
            .prepare(
              'INSERT INTO storyboard_columns(id,book_id,kind,binding_json,title,revision,options_json,generation_defaults_json,order_key,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
            )
            .run(
              c.columnId,
              c.bookId,
              c.kind==='text'&&c.binding.kind==='prompt'&&c.binding.role==='camera'?'motion':c.kind,
              sbJson(c.binding),
              c.title,
              c.revision,
              sbJson(c.options),
              sbJson(c.generationDefaults),
              order,
              c.deletedAt ?? null,
            )
        for (const r of d.rows)
          this.db
            .prepare(
              'INSERT INTO storyboard_rows(id,book_id,order_key,shot_number,title,revision,deleted_at) VALUES(?,?,?,?,?,?,?)',
            )
            .run(r.rowId, r.bookId, r.orderKey, r.shotNumber, r.title, r.revision, r.deletedAt ?? null)
        for (const c of d.cells)
          this.db
            .prepare(
              'INSERT INTO storyboard_cells(id,book_id,row_id,column_id,value_json,current_value_version_id,value_revision,draft_json,draft_revision,revision) VALUES(?,?,?,?,?,?,?,?,?,?)',
            )
            .run(
              c.cellId,
              c.bookId,
              c.rowId,
              c.columnId,
              sbJson(d.columns.some(k=>k.columnId===c.columnId&&k.binding.kind==='prompt'&&k.binding.role==='camera')&&(c.value.kind==='text'||c.value.kind==='media')?{kind:'motion',text:c.value.kind==='text'?c.value.text:'',slots:c.value.kind==='media'?c.value.slots:[]}:c.value),
              null,
              c.valueRevision,
              sbJson(c.draft),
              c.draftRevision,
              c.revision,
            )
        // All validated versions are inserted before roots. Missing originals remain non-executable placeholders.
        for (const v of item.versions) {
          if (v.mediaSource && !expected.has(v.mediaSource.contentId))
            return sbFail('storyboard_original_missing', 'A media original is not declared.')
          const missing = v.mediaSource && expected.get(v.mediaSource.contentId)?.kind === 'missing'
          if (v.mediaSource && !missing) {
            const content = this.db
              .prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?')
              .get(v.mediaSource.contentId)
            if (content?.content_kind !== v.mediaSource.mediaKind)
              return sbFail(
                'storyboard_media_kind_mismatch',
                'An imported media version does not match its verified original kind.',
              )
          }
          const version = {
            ...v,
            foreignHistory: true,
            ...(v.mediaSource
              ? {
                  mediaSource: {
                    ...v.mediaSource,
                    availability: missing ? ('missing' as const) : v.mediaSource.availability,
                  },
                }
              : {}),
          }
          this.db
            .prepare(
              'INSERT INTO storyboard_cell_versions(id,cell_id,origin,version_json,source_run_id,source_artifact_id,created_at) VALUES(?,?,?,?,?,?,?)',
            )
            .run(v.versionId, v.cellId, v.origin, sbJson(version), null, null, v.createdAt)
          if (v.mediaSource && !missing)
            this.db
              .prepare(
                "INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)",
              )
              .run(v.cellId, v.versionId + ':' + v.mediaSource.contentId, v.mediaSource.contentId)
        }
        for (const c of [...d.cells.map(c=>({ownerId:c.cellId,draft:c.draft})),...d.columns.map(c=>({ownerId:c.columnId,draft:c.generationDefaults}))]) {
          for (const reference of c.draft.references ?? []) if (reference.source.kind === 'managed' || reference.source.kind === 'library' || reference.source.kind === 'document') {
            const declared = expected.get(reference.source.contentId)
            if (!declared) return sbFail('storyboard_original_missing', 'A draft reference original is not declared.')
            if (declared.kind === 'managed') {
              const content = this.db.prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?').get(reference.source.contentId)
              if (reference.source.kind === 'document' ? !['file','text'].includes(String(content?.content_kind)) : content?.content_kind !== reference.source.mediaKind) return sbFail('storyboard_media_kind_mismatch', 'An imported draft original has a different content kind.')
              this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)").run(c.ownerId, 'draft:' + reference.referenceId, reference.source.contentId)
            }
            if(reference.source.kind==='document') {
              const text=expected.get(reference.source.textContentId)
              if(!text)return sbFail('storyboard_original_missing','The extracted document text is not declared.')
              if(text.kind==='managed') {
                const content=this.db.prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?').get(reference.source.textContentId)
                if(content?.content_kind!=='text')return sbFail('storyboard_media_kind_mismatch','The extracted document content must be text.')
                this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)").run(c.ownerId,'draft:'+reference.referenceId+':text',reference.source.textContentId)
              }
            }
          }
        }
        for (const c of d.cells) if (c.currentValueVersionId)
            this.db
              .prepare('UPDATE storyboard_cells SET current_value_version_id=? WHERE id=?')
              .run(c.currentValueVersionId, c.cellId)
        for (const s of item.snapshots) {
          this.db
            .prepare(
              'INSERT INTO storyboard_shot_snapshots(id,book_id,row_id,semantic_hash,compiler_version,snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)',
            )
            .run(s.snapshotId, s.bookId, s.rowId, s.semanticHash, s.compilerVersion, sbJson(s), this.now())
          for (const cid of s.contentIds) {
            const content = expected.get(cid)
            if (!content) return sbFail('storyboard_original_missing', 'A snapshot original is not declared.')
            if (content.kind === 'managed')
              this.db
                .prepare(
                  "INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard_snapshot',?,?,?)",
                )
                .run(s.snapshotId, cid, cid)
          }
        }
        if(item.retainedOnly)this.db.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run('storyboard-purged:'+b.bookId,storyboardFingerprint({kind:'storyboard_catalog_tombstone',bookId:b.bookId}),sbJson({bookId:b.bookId}),this.now())
        else this.checkpoint(b.bookId, 'Imported storyboard')
      }
      return { bookIds: document.books.map((b) => b.document.book.bookId) }
    })
  }
}
