import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import { allocateStoryboardIdentities, parsePortableStoryboard, remapPortableStoryboard } from './StoryboardPortable'
import type { PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { STORYBOARD_COLUMN_CATEGORIES, isStoryboardLegacyPostproduction, isStoryboardCompatibilityColumn, storyboardColumnCategory, storyboardColumnDefinition } from '../../../shared/workbench/storyboardColumnCategories'
import { parseStoryboardDraft } from '../../../shared/workbench/storyboardValidation'
import { SqliteStoryboardGeneration } from './SqliteStoryboardGeneration'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'
const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })
const now = () => '2026-10-18T00:00:00.000Z'
function fixture(version = 20) {
  const db = new DatabaseSync(':memory:'); databases.push(db); db.exec('PRAGMA foreign_keys=ON')
  const migrate = (version: number) => migrateGenerationDatabaseLifecycle(db, createGenerationDatabaseMigrationPlan({ applicationId: GENERATION_DATABASE_APPLICATION_ID, initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL, version }), now())
  migrate(version)
  const call = <K extends WorkbenchStoreMethod>(type: K, input: WorkbenchStoreCalls[K]['input']): WorkbenchStoreCalls[K]['result'] => {
    db.exec('BEGIN IMMEDIATE')
    try { const result = dispatchWorkbench(db, now, { type, input } as never); db.exec('COMMIT'); return result as WorkbenchStoreCalls[K]['result'] } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  const document = call('createStoryboardBook', { commandId: 'book', title: 'Contract fixture' })
  const cell = document.cells.find(c => document.columns.find(column => column.columnId === c.columnId)?.kind === 'text')!
  const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
  return { db, call, migrate, document, cell, target }
}
function original(f: ReturnType<typeof fixture>, id = 'a'.repeat(64) + '.png') {
  f.db.prepare("INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,'image',?,'image/png',12,'reference.png',?)").run(id, id.slice(0, 64), 'managed/' + id, now())
  return id
}
function documentOriginals(f: ReturnType<typeof fixture>) {
  const contentId='d'.repeat(64)+'.bin',textContentId='e'.repeat(64)+'.txt'
  for(const [id,kind,mime,name] of [[contentId,'file','application/octet-stream','创意.pdf'],[textContentId,'text','text/plain','提取文本.txt']])
    f.db.prepare('INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,?,?,?,12,?,?)').run(id!,id!.slice(0,64),kind!,'managed/'+id,mime!,name!,now())
  return {referenceId:'document-reference',order:0,source:{kind:'document' as const,contentId,textContentId,name:'创意.pdf'}}
}
describe('Storyboard UI category and independent draft contracts', () => {
  it('creates the seventeen business categories and derives identity without titles or display positions', () => {
    const f = fixture()
    expect(f.document.columns).toHaveLength(17)
    expect(f.document.columns.map(storyboardColumnCategory)).toEqual(STORYBOARD_COLUMN_CATEGORIES)
    expect(f.document.columns.some(c => c.kind === 'model' || c.kind === 'mode')).toBe(false)
    for (const category of STORYBOARD_COLUMN_CATEGORIES) expect(storyboardColumnCategory(storyboardColumnDefinition(category, '自定义名称'))).toBe(category)
    const audio = f.document.columns.find(c => c.kind === 'audio')!
    expect(audio.binding).toMatchObject({ kind: 'reference', role: 'reference_audio' })
    expect(isStoryboardLegacyPostproduction({ kind: 'audio', binding: { kind: 'postproduction' } })).toBe(true)
    expect(isStoryboardCompatibilityColumn({ kind: 'select', binding: { kind: 'record_only' } })).toBe(true)
    expect(isStoryboardCompatibilityColumn({ kind: 'video', binding: { kind: 'record_only' } })).toBe(true)
    expect(isStoryboardCompatibilityColumn(storyboardColumnDefinition('video_reference'))).toBe(false)
  })
  it('renames the fixed video reference without changing its binding, order or existing cells', () => {
    const f=fixture(),original=f.document.columns.find(c=>c.kind==='video')!
    const definition=storyboardColumnDefinition('video_reference','自定义视频')
    f.call('applyStoryboardCommand',{commandId:'rename-video',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:f.document.book.structureRevision},operation:{kind:'updateColumn',columnId:original.columnId,column:definition,preserveIncompatible:false}})
    const document=f.call('getStoryboardBook',{bookId:f.target.bookId}),video=document.columns.find(column=>column.title==='自定义视频')!
    expect(document.columns).toHaveLength(17)
    expect(video).toMatchObject({kind:'video',binding:{kind:'reference',role:'reference_video'}})
    expect(document.columns.filter(column=>column.columnId!==video.columnId)).toEqual(f.document.columns.filter(column=>column.columnId!==original.columnId))
    expect(document.cells.find(cell=>cell.columnId===video.columnId)?.value).toEqual({kind:'empty'})
    const reopened=dispatchWorkbench(f.db,now,{type:'getStoryboardBook',input:{bookId:f.target.bookId}})
    expect(reopened).toEqual(document)
  })
  it('strictly parses structured controls and stable references while retaining old drafts', () => {
    expect(parseStoryboardDraft(emptyStoryboardDraft())).toEqual(emptyStoryboardDraft())
    const draft = { ...emptyStoryboardDraft(), imageAdvancedOptions: { colorPalette: [{ hex: '#ff0000', ratio: 30 }, { hex: '#00ff00', ratio: 30 }, { hex: '#0000ff', ratio: 40 }], thinking: true }, audioContent: { lyrics: '保留歌词', instrumental: false, musicInputMode: 'lyrics' as const, modePrompts: { speech: '语音草稿', music: '音乐草稿' } }, audioParameterState: { schemaId: 'schema', values: { voiceId: 'voice', speed: 1 } } }
    expect(parseStoryboardDraft(draft)).toEqual(draft)
    expect(() => parseStoryboardDraft({ ...emptyStoryboardDraft(), references: [{ referenceId: 'ref', order: 0, source: { kind: 'managed', contentId: 'content', mediaKind: 'image', name: 'image', filePath: 'C:/private' } }] })).toThrow()
    expect(() => parseStoryboardDraft({ ...emptyStoryboardDraft(), imageAdvancedOptions: { invented: true } })).toThrow()
    expect(() => parseStoryboardDraft({ ...emptyStoryboardDraft(), audioParameterState: { schemaId: 'schema', values: { voiceId: null } } })).toThrow()
    expect(() => parseStoryboardDraft({ ...emptyStoryboardDraft(), audioModeDrafts: { speech: { prompt: '', providerId: '', model: '', speed: 'fast' } } })).toThrow()
  })
  it('attaches references with revision guards and idempotent receipts without modifying adopted content', () => {
    const f = fixture(), contentId = original(f)
    f.call('applyStoryboardCommand', { commandId: 'body', clientId: 'test', bookId: f.target.bookId, guard: { cells: [{ cellId: f.cell.cellId, expectedValueRevision: 0 }] }, operation: { kind: 'setCellValue', cellId: f.cell.cellId, value: { kind: 'text', text: '现有正文' } } })
    const reference = { referenceId: 'ref', order: 0, source: { kind: 'managed' as const, contentId, mediaKind: 'image' as const, name: 'reference.png' } }
    const request = { commandId: 'attach-reference', target: f.target, expectedDraftRevision: 0, requestFingerprint: 'fingerprint', reference }
    const receipt = f.call('attachStoryboardDraftReference', request)
    expect(f.call('attachStoryboardDraftReference', request)).toEqual(receipt)
    const saved = f.call('getStoryboardCell', { target: f.target })
    expect(saved.value).toEqual({ kind: 'text', text: '现有正文' }); expect(saved.valueRevision).toBe(1); expect(saved.draftRevision).toBe(1)
    expect(saved.draft.references).toEqual([reference])
    expect(() => f.call('attachStoryboardDraftReference', { ...request, commandId: 'late', reference: { ...reference, referenceId: 'late' } })).toThrowError(expect.objectContaining({ code: 'storyboard_revision_conflict' }))
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=? AND content_id=?").get(f.cell.cellId, contentId)?.n).toBe(1)
    expect(f.call('listStoryboardCellVersions', f.target)).toHaveLength(1)
  })
  it('rejects renderer-invented managed references and foreign-book context', () => {
    const f = fixture(), contentId = original(f), other = f.call('createStoryboardBook', { commandId: 'other', title: 'Other' })
    const save = (references: NonNullable<typeof f.cell.draft.references>) => f.call('applyStoryboardCommand', { commandId: 'save', clientId: 'test', bookId: f.target.bookId, guard: { cells: [{ cellId: f.cell.cellId, expectedDraftRevision: 0 }] }, operation: { kind: 'saveCellDraft', cellId: f.cell.cellId, draft: { ...emptyStoryboardDraft(), references } } })
    expect(() => save([{ referenceId: 'invented', order: 0, source: { kind: 'managed', contentId, mediaKind: 'image', name: 'injected' } }])).toThrowError(expect.objectContaining({ code: 'storyboard_owner_invalid' }))
    expect(() => save([{ referenceId: 'foreign', order: 0, source: { kind: 'storyboard_context', cellId: other.cells[0]!.cellId } }])).toThrowError(expect.objectContaining({ code: 'storyboard_owner_invalid' }))
  })
  it('attaches document originals and extracted text to text and motion drafts with guarded dual roots', () => {
    const f=fixture(),reference=documentOriginals(f),request={commandId:'attach-document',target:f.target,expectedDraftRevision:0,requestFingerprint:'document',reference}
    const receipt=f.call('attachStoryboardDraftReference',request)
    expect(f.call('attachStoryboardDraftReference',request)).toEqual(receipt)
    const saved=f.call('getStoryboardCell',{target:f.target})
    expect(saved.value).toEqual({kind:'empty'});expect(saved.valueRevision).toBe(0);expect(saved.draftRevision).toBe(1)
    expect(saved.draft.references).toEqual([reference])
    const roots=f.db.prepare("SELECT reference_id,content_id FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=? ORDER BY reference_id").all(f.cell.cellId)
    expect(roots).toEqual([{reference_id:'draft:document-reference',content_id:reference.source.contentId},{reference_id:'draft:document-reference:text',content_id:reference.source.textContentId}])
    for(const kind of ['motion','image','audio']) {
      const column=f.document.columns.find(column=>column.kind===kind)!,cell=f.document.cells.find(cell=>cell.columnId===column.columnId)!,target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
      const attach=()=>f.call('attachStoryboardDraftReference',{...request,commandId:'attach-'+kind,target})
      if(kind==='motion')expect(attach().event.changedCellIds).toEqual([cell.cellId])
      else { expect(attach).toThrowError(expect.objectContaining({code:'storyboard_reference_unsupported'}));expect(f.call('getStoryboardCell',{target}).draftRevision).toBe(0) }
    }
    expect(()=>f.call('attachStoryboardDraftReference',{...request,commandId:'late-document'})).toThrowError(expect.objectContaining({code:'storyboard_revision_conflict'}))
    expect(f.call('listStoryboardCellVersions',f.target)).toEqual([])
  })
  it('rejects forged document ownership and swapped extraction pairs while keeping authorized drafts editable', () => {
    const f=fixture(),reference=documentOriginals(f)
    const save=(commandId:string,references:NonNullable<typeof f.cell.draft.references>,revision:number)=>f.call('applyStoryboardCommand',{commandId,clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.cell.cellId,expectedDraftRevision:revision}]},operation:{kind:'saveCellDraft',cellId:f.cell.cellId,draft:{...emptyStoryboardDraft(),prompt:'保存草稿',references}}})
    expect(()=>save('invented',[reference],0)).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
    f.call('attachStoryboardDraftReference',{commandId:'import-document',target:f.target,expectedDraftRevision:0,requestFingerprint:'document',reference})
    save('edit-authorized',[reference],1)
    const forged={...reference,source:{...reference.source,textContentId:reference.source.contentId}}
    expect(()=>save('swap-text',[forged],2)).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
    expect(()=>save('new-id',[{...reference,referenceId:'invented-ref'}],2)).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
    const foreign=f.call('createStoryboardBook',{commandId:'foreign-document-book',title:'Foreign'}),foreignCell=foreign.cells.find(cell=>foreign.columns.some(column=>column.columnId===cell.columnId&&column.kind==='text'))!
    expect(()=>f.call('applyStoryboardCommand',{commandId:'foreign-pair',clientId:'test',bookId:foreign.book.bookId,guard:{cells:[{cellId:foreignCell.cellId,expectedDraftRevision:0}]},operation:{kind:'saveCellDraft',cellId:foreignCell.cellId,draft:{...emptyStoryboardDraft(),references:[reference]}}})).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
    expect(()=>f.call('applyStoryboardCommand',{commandId:'convert-documents',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:f.document.book.structureRevision},operation:{kind:'updateColumn',columnId:f.target.columnId,column:storyboardColumnDefinition('storyboard_image','Converted'),preserveIncompatible:true}})).toThrowError(expect.objectContaining({code:'storyboard_columns_fixed'}))
    expect(()=>f.call('applyStoryboardCommand',{commandId:'column-injection',clientId:'test',bookId:f.target.bookId,guard:{},operation:{kind:'setColumnGenerationDefaults',columnId:f.target.columnId,draft:{...emptyStoryboardDraft(),references:[reference]}}})).toThrowError(expect.objectContaining({code:'storyboard_input_invalid'}))
    const shared={...reference,referenceId:'same-original-and-text',source:{...reference.source,contentId:reference.source.textContentId}}
    f.call('attachStoryboardDraftReference',{commandId:'attach-plain-text',target:f.target,expectedDraftRevision:2,requestFingerprint:'plain-text',reference:shared})
    expect(f.call('getStoryboardCell',{target:f.target}).draft.references).toHaveLength(2)
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=? AND reference_id LIKE 'draft:same-original-and-text%'").get(f.cell.cellId)?.n).toBe(2)
  })
  it('retains both document contents and fresh reference identities through row copies, book copies and portable imports', () => {
    const f=fixture(),reference=documentOriginals(f)
    f.call('attachStoryboardDraftReference',{commandId:'document',target:f.target,expectedDraftRevision:0,requestFingerprint:'document',reference})
    f.call('applyStoryboardCommand',{commandId:'copy-document-row',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:f.document.book.structureRevision},operation:{kind:'copyRows',rowIds:[f.target.rowId]}})
    const rowCopy=f.call('getStoryboardBook',{bookId:f.target.bookId}).cells.find(cell=>cell.rowId!==f.target.rowId&&cell.draft.references?.length)!
    expect(rowCopy.draft.references?.[0]?.source).toEqual(reference.source);expect(rowCopy.draft.references?.[0]?.referenceId).not.toBe(reference.referenceId)
    const defaultReference={...reference,referenceId:'document-column-default'}
    f.db.prepare('UPDATE storyboard_columns SET generation_defaults_json=? WHERE id=?').run(JSON.stringify({...emptyStoryboardDraft(),references:[defaultReference]}),f.target.columnId)
    const copied=f.call('duplicateStoryboardBook',{commandId:'copy-document-book',bookId:f.target.bookId,title:'Document copy'})
    for(const cell of copied.cells.filter(cell=>cell.draft.references?.length)) {
      expect(cell.value).toEqual({kind:'empty'});expect(cell.draft.references?.[0]?.source).toEqual(reference.source)
      expect(cell.draft.references?.[0]?.referenceId).not.toBe(reference.referenceId)
      expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(cell.cellId)?.n).toBe(2)
    }
    const copiedColumn=copied.columns.find(column=>column.generationDefaults.references?.length)!
    expect(copiedColumn.generationDefaults.references?.[0]?.referenceId).not.toBe(defaultReference.referenceId)
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(copiedColumn.columnId)?.n).toBe(2)
    const captured=f.call('captureStoryboardPortable',{bookIds:[copied.book.bookId],includeHistory:false})
    expect(captured.contents.map(content=>content.kind==='managed'?content.contentId:content.dependencyId).sort()).toEqual([reference.source.contentId,reference.source.textContentId].sort())
    const mapped=remapPortableStoryboard(captured,allocateStoryboardIdentities(captured)),imported=f.call('importStoryboardPortable',{operationId:'import-document',document:mapped}),book=f.call('getStoryboardBook',{bookId:imported.bookIds[0]!})
    for(const cell of book.cells.filter(cell=>cell.draft.references?.length)) {
      expect(cell.draft.references?.[0]?.source).toEqual(reference.source);expect(cell.draft.references?.[0]?.referenceId).not.toBe(rowCopy.draft.references?.[0]?.referenceId)
      expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(cell.cellId)?.n).toBe(2)
    }
    const importedColumn=book.columns.find(column=>column.generationDefaults.references?.length)!
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(importedColumn.columnId)?.n).toBe(2)
    expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);expect(f.db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n).toBe(0)
  })
  it('rejects incomplete or mislabeled portable documents and preserves explicitly missing document placeholders', () => {
    const f=fixture(),reference=documentOriginals(f)
    f.call('attachStoryboardDraftReference',{commandId:'document',target:f.target,expectedDraftRevision:0,requestFingerprint:'document',reference})
    const captured=f.call('captureStoryboardPortable',{bookIds:[f.target.bookId],includeHistory:false})
    expect(()=>parsePortableStoryboard({...captured,contents:captured.contents.slice(0,1)})).toThrow()
    const image=f.document.columns.find(column=>column.kind==='image')!,imageCell=f.document.cells.find(cell=>cell.columnId===image.columnId)!
    const wrongColumn={...captured,books:captured.books.map(book=>({...book,document:{...book.document,cells:book.document.cells.map(cell=>cell.cellId===imageCell.cellId?{...cell,draft:{...cell.draft,references:[reference]}}:cell)}}))}
    expect(()=>parsePortableStoryboard(wrongColumn)).toThrow()
    const frozen:PortableStoryboardDocument={...captured,books:captured.books.map(book=>({...book,snapshots:[{snapshotId:'document-snapshot',bookId:f.target.bookId,rowId:f.target.rowId,acceptedRevisions:{structure:book.document.book.structureRevision,defaults:book.document.book.defaultsRevision},compilerVersion:'storyboard-cell/1',semanticHash:'a'.repeat(64),contentIds:[reference.source.contentId],snapshot:{inputSnapshot:{references:[reference]}}}]}))}
    expect(()=>parsePortableStoryboard(frozen)).toThrowError(/outside declared roots/)
    const rooted:PortableStoryboardDocument={...frozen,books:frozen.books.map(book=>({...book,snapshots:book.snapshots.map(snapshot=>({...snapshot,contentIds:[reference.source.contentId,reference.source.textContentId]}))}))}
    expect(parsePortableStoryboard(rooted).books[0]!.snapshots[0]!.snapshot).toMatchObject({inputSnapshot:{references:[{source:{textContentId:reference.source.textContentId}}]}})
    f.db.prepare("UPDATE workbench_managed_content SET content_kind='image' WHERE id=?").run(reference.source.textContentId)
    const mapped=remapPortableStoryboard(captured,allocateStoryboardIdentities(captured))
    expect(()=>f.call('importStoryboardPortable',{operationId:'invalid-extraction',document:mapped})).toThrowError(expect.objectContaining({code:'storyboard_media_kind_mismatch'}))
    expect(f.call('listStoryboardBooks',{}).total).toBe(1)
    f.db.prepare("UPDATE workbench_managed_content SET content_kind='text' WHERE id=?").run(reference.source.textContentId)
    const missing:PortableStoryboardDocument={...captured,contents:[{kind:'missing',dependencyId:reference.source.contentId,label:'Missing original'},{kind:'missing',dependencyId:reference.source.textContentId,label:'Missing extracted text'}]}
    const imported=f.call('importStoryboardPortable',{operationId:'missing-document',document:remapPortableStoryboard(missing,allocateStoryboardIdentities(missing))}),book=f.call('getStoryboardBook',{bookId:imported.bookIds[0]!}),cell=book.cells.find(cell=>cell.draft.references?.length)!
    expect(cell.draft.references?.[0]?.source).toEqual(reference.source)
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(cell.cellId)?.n).toBe(0)
    f.call('applyStoryboardCommand',{commandId:'edit-missing-placeholder',clientId:'test',bookId:book.book.bookId,guard:{cells:[{cellId:cell.cellId,expectedDraftRevision:cell.draftRevision}]},operation:{kind:'saveCellDraft',cellId:cell.cellId,draft:{...cell.draft,prompt:'保留缺失文档并继续编辑'}}})
    const recaptured=f.call('captureStoryboardPortable',{bookIds:imported.bookIds,includeHistory:false})
    expect(recaptured.books[0]!.document.cells.find(saved=>saved.cellId===cell.cellId)?.draft.prompt).toBe('保留缺失文档并继续编辑')
  })
  it('retains draft originals through row/book copies and portable remapping without adding cell content', () => {
    const f = fixture(), contentId = original(f)
    f.db.prepare('UPDATE storyboard_columns SET generation_defaults_json=? WHERE id=?').run(JSON.stringify({ ...emptyStoryboardDraft(), modelConfigId: 'legacy-cell-model', parameters: { temperature: 0.3 } }), f.target.columnId)
    f.call('attachStoryboardDraftReference', { commandId: 'reference', target: f.target, expectedDraftRevision: 0, requestFingerprint: 'reference', reference: { referenceId: 'stable-reference', order: 0, source: { kind: 'library', contentId, mediaKind: 'image', name: 'reference.png', entryId: 'local-entry', placementId: 'local-placement' } } })
    const copied = f.call('duplicateStoryboardBook', { commandId: 'copy', bookId: f.target.bookId, title: 'Copy' }), copiedCell = copied.cells.find(c => c.draft.references?.length)!
    expect(copiedCell.value).toEqual({ kind: 'empty' }); expect(copiedCell.draft.references?.[0]?.referenceId).not.toBe('stable-reference')
    expect(copied.columns.find(column=>column.columnId===copiedCell.columnId)?.generationDefaults).toMatchObject({ modelConfigId: 'legacy-cell-model', parameters: { temperature: 0.3 } })
    expect(f.db.prepare("SELECT content_id FROM workbench_content_roots WHERE owner_kind='storyboard' AND owner_id=?").get(copiedCell.cellId)?.content_id).toBe(contentId)
    const captured = f.call('captureStoryboardPortable', { bookIds: [f.target.bookId], includeHistory: false })
    expect(captured.contents).toHaveLength(1); expect(captured.books[0]!.versions).toEqual([])
    const remapped = remapPortableStoryboard(captured, allocateStoryboardIdentities(captured))
    const imported = f.call('importStoryboardPortable', { operationId: 'import', document: remapped })
    const importedCell = f.call('getStoryboardBook', { bookId: imported.bookIds[0]! }).cells.find(c => c.draft.references?.length)!
    expect(importedCell.draft.references?.[0]?.source).toEqual({ kind: 'managed', contentId, mediaKind: 'image', name: 'reference.png' })
    expect(importedCell.draft.references?.[0]?.referenceId).not.toBe('stable-reference')
    expect(importedCell.value).toEqual({ kind: 'empty' })
    expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n).toBe(0)
  })
  it('requires explicit audio slot adoption before postproduction originals become video references', () => {
    const f=fixture(), column=f.document.columns.find(c=>c.kind==='audio')!, cell=f.document.cells.find(c=>c.columnId===column.columnId)!
    f.db.prepare('UPDATE storyboard_columns SET binding_json=? WHERE id=?').run(JSON.stringify({kind:'postproduction'}),column.columnId)
    f.db.prepare("INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES('legacy-audio',?,'audio','managed/legacy.wav','audio/wav',12,'legacy.wav',?)").run('c'.repeat(64),now())
    const target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
    f.call('attachStoryboardMedia',{commandId:'legacy-audio',target,expectedValueRevision:0,role:'postproduction',version:{versionId:'legacy-version',cellId:cell.cellId,origin:'import',createdAt:now(),mediaSource:{contentId:'legacy-audio',mediaKind:'audio',name:'legacy.wav',availability:'missing'}}})
    const initial=f.call('getStoryboardCell',{target}),oldVersion=f.call('listStoryboardCellVersions',target)
    const convert=(commandId:string,binding:typeof column.binding)=>f.call('applyStoryboardCommand',{commandId,clientId:'test',bookId:cell.bookId,guard:{structureRevision:f.call('getStoryboardBook',{bookId:cell.bookId}).book.structureRevision},operation:{kind:'updateColumn',columnId:column.columnId,column:{title:'音频参考',kind:'audio',binding,options:[]},preserveIncompatible:true}})
    convert('rename-only',{kind:'postproduction'})
    expect(f.call('getStoryboardCell',{target}).value).toEqual(initial.value)
    expect(()=>convert('explicit-conversion',{kind:'reference',role:'reference_audio',semanticOrder:30})).toThrowError(expect.objectContaining({code:'storyboard_columns_fixed'}))
    if(initial.value.kind!=='media')throw Error('Expected an old audio slot')
    f.call('applyStoryboardCommand',{commandId:'convert-slot',bookId:cell.bookId,clientId:'test',guard:{cells:[{cellId:cell.cellId,expectedValueRevision:initial.valueRevision}]},operation:{kind:'adoptCellVersion',cellId:cell.cellId,versionId:'legacy-version',slotId:initial.value.slots[0]!.slotId}})
    expect(f.call('getStoryboardCell',{target}).value).toMatchObject({kind:'media',slots:[{role:'reference_audio',includedInVideoInput:true}]})
    expect(f.call('listStoryboardCellVersions',target)).toEqual(expect.arrayContaining([...oldVersion]))
  })
  it('keeps old postproduction slots excluded while new uploads and adopted audio candidates participate by slot identity', async () => {
    const f=fixture(),column=f.document.columns.find(c=>c.kind==='audio')!,cell=f.document.cells.find(c=>c.columnId===column.columnId)!
    f.db.prepare('UPDATE storyboard_columns SET binding_json=? WHERE id=?').run(JSON.stringify({kind:'postproduction'}),column.columnId)
    const target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},contentId='mixed-audio'
    f.db.prepare("INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,'audio','managed/mixed.wav','audio/wav',12,'mixed.wav',?)").run(contentId,'d'.repeat(64),now())
    const mediaSource={contentId,mediaKind:'audio' as const,name:'Audio original',availability:'available' as const}
    f.call('attachStoryboardMedia',{commandId:'old-audio',target,expectedValueRevision:0,role:'postproduction',version:{versionId:'old-audio-version',cellId:cell.cellId,origin:'import',createdAt:now(),mediaSource}})
    const old=f.call('getStoryboardCell',{target}),oldVersions=f.call('listStoryboardCellVersions',target)
    f.call('attachStoryboardMedia',{commandId:'new-upload',target,expectedValueRevision:old.valueRevision,role:'reference_audio',version:{versionId:'new-upload-version',cellId:cell.cellId,origin:'import',createdAt:now(),mediaSource}})
    new SqliteStoryboardGeneration(f.db,now).putVersion({versionId:'new-generated-version',cellId:cell.cellId,origin:'generation',createdAt:now(),mediaSource})
    const beforeAdopt=f.call('getStoryboardCell',{target})
    f.call('applyStoryboardCommand',{commandId:'adopt-new-audio',clientId:'test',bookId:cell.bookId,guard:{cells:[{cellId:cell.cellId,expectedValueRevision:beforeAdopt.valueRevision}]},operation:{kind:'adoptCellVersion',cellId:cell.cellId,versionId:'new-generated-version'}})
    const saved=f.call('getStoryboardCell',{target})
    expect(saved.value).toMatchObject({kind:'media',slots:[{role:'postproduction',includedInVideoInput:false},{role:'reference_audio',includedInVideoInput:true},{role:'reference_audio',includedInVideoInput:true}]})
    if(saved.value.kind!=='media'||old.value.kind!=='media')throw Error('Expected audio slots')
    expect(saved.value.slots[0]).toEqual(old.value.slots[0])
    const compiler=new StoryboardShotCompiler({getVersion:async versionId=>f.call('getStoryboardVersion',{versionId}),resolveOriginal:async id=>({contentId:id,mediaKind:'audio',sha256:'d'.repeat(64),mimeType:'audio/wav',sizeBytes:12,durationMs:1000}),validateModel:async()=>({capabilityVersion:'fixture/reference',diagnostics:[]})})
    const compiled=await compiler.compile(f.call('getStoryboardBook',{bookId:cell.bookId}),cell.rowId,{configuration:{modelConfigId:'target-model'}})
    expect(compiled.references.map(ref=>ref.slotId)).toEqual(saved.value.slots.slice(1).map(slot=>slot.slotId))
    expect(compiled.references.every(ref=>ref.role==='reference_audio')).toBe(true)
    expect(compiled.preview.configuration.mode).toBe('reference')
    expect(f.call('getStoryboardBook',{bookId:cell.bookId}).columns.find(c=>c.columnId===column.columnId)?.binding).toEqual({kind:'postproduction'})
    expect(f.call('listStoryboardCellVersions',target)).toEqual(expect.arrayContaining([...oldVersions]))
  })
  it('migrates inherited active cell configuration once while preserving legacy media semantics and custom data', () => {
    const f = fixture(19), image = f.document.columns.find(c => c.kind === 'image')!, audio = f.document.columns.find(c => c.kind === 'audio')!
    f.db.prepare("UPDATE storyboard_columns SET title='分镜图' WHERE id=?").run(image.columnId)
    f.db.prepare("UPDATE storyboard_columns SET title='用户自定义音轨',binding_json=? WHERE id=?").run(JSON.stringify({ kind: 'postproduction' }), audio.columnId)
    f.db.prepare('UPDATE storyboard_books SET defaults_json=? WHERE id=?').run(JSON.stringify({ configuration: { modelConfigId: 'old-video', mode: 'text_only' }, textModelConfigId: 'old-text' }), f.target.bookId)
    f.db.prepare('UPDATE storyboard_columns SET generation_defaults_json=? WHERE id=?').run(JSON.stringify({ ...emptyStoryboardDraft(), parameters: { temperature: 0.4 } }), f.cell.columnId)
    f.db.prepare('UPDATE storyboard_cells SET value_json=? WHERE id=?').run(JSON.stringify({ kind: 'text', text: '不要删除正文' }), f.cell.cellId)
    f.migrate(20)
    const migrated = f.call('getStoryboardBook', { bookId: f.target.bookId }), cell = migrated.cells.find(c => c.cellId === f.cell.cellId)!
    expect(cell.draft).toMatchObject({ modelConfigId: 'old-text', parameters: { temperature: 0.4 } }); expect(cell.value).toEqual({ kind: 'text', text: '不要删除正文' })
    expect(migrated.columns.find(c => c.columnId === image.columnId)?.title).toBe('分镜画面参考')
    expect(migrated.columns.find(c => c.columnId === audio.columnId)).toMatchObject({ title: '用户自定义音轨', binding: { kind: 'postproduction' } })
    f.migrate(20)
    expect(f.call('getStoryboardBook', { bookId: f.target.bookId })).toEqual(migrated)
    expect(f.db.prepare('SELECT COUNT(*) AS n FROM schema_migrations WHERE version=20').get()?.n).toBe(1)
  })
})
