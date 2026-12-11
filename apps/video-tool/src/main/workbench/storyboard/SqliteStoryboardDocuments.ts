import { storyboardCreativeView } from '../../../shared/workbench/storyboardLayout'
import { resolveTextExecutionParameters } from '@hoodmagic/video-core'
import type { DatabaseSync } from 'node:sqlite'
import type { StoryboardBook, StoryboardCell, StoryboardCellValue, StoryboardCellVersion, StoryboardCheckpoint, StoryboardColumnDefinition, StoryboardCommandEnvelope, StoryboardCommandReceipt, StoryboardDocument, StoryboardMediaSlot, StoryboardOperation } from '../../../shared/workbench/storyboardContracts'
import { remapStoryboardMentions } from '../../../shared/workbench/storyboardMentions'
import { STORYBOARD_PARAMETER_KEYS } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft, storyboardBaseColumns } from '../../../shared/workbench/storyboardDefaults'
import { parseStoryboardCommand } from '../../../shared/workbench/storyboardCommandValidation'
import { StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { markAuthoritativePreflightRefusal } from '../../persistence/AuthoritativePreflightRefusal'
import { parseStoryboardAddress, parseStoryboardViewPreferences, storyboardBoolean, storyboardIdentity, storyboardInteger, storyboardRecord, storyboardText, validateStoryboardValue } from '../../../shared/workbench/storyboardValidation'
import type { StoryboardStoreCalls } from './StoryboardStoreContracts'
import { StoryboardRows, bookFromRow, cellFromRow, columnFromRow, rowFromRow, sbFail, sbId, sbJson, sbParse, storyboardFingerprint, type Patch, type Row } from './SqliteStoryboardRecords'

/** All writes run within the existing generation worker transaction. No per-keystroke document replacement. */
export class SqliteStoryboardDocuments extends StoryboardRows {
 constructor(db: DatabaseSync, now: () => string) { super(db,now) }
 list(input: StoryboardStoreCalls['listStoryboardBooks']['input']): StoryboardStoreCalls['listStoryboardBooks']['result'] {
  const r = storyboardRecord(input,['search','trash','offset','limit'])
  const search = r.search === undefined ? '' : storyboardText(r.search,1000), trash = r.trash === undefined ? false : storyboardBoolean(r.trash)
  const offset = storyboardInteger(r.offset ?? 0), limit = Math.max(1,storyboardInteger(r.limit ?? 50,200))
  const where = `deleted_at IS ${trash ? 'NOT ' : ''}NULL AND instr(lower(title),lower(?))>0 AND NOT EXISTS(SELECT 1 FROM workbench_mutation_receipts p WHERE p.operation_id='storyboard-purged:'||storyboard_books.id)`
  const total = Number(this.db.prepare(`SELECT COUNT(*) AS count FROM storyboard_books WHERE ${where}`).get(search)?.count)
  const rows = this.db.prepare(`SELECT *, (SELECT COUNT(*) FROM storyboard_rows WHERE book_id=storyboard_books.id AND deleted_at IS NULL) AS row_count FROM storyboard_books WHERE ${where} ORDER BY updated_at DESC,id LIMIT ? OFFSET ?`).all(search,limit,offset) as Row[]
  return {items:rows.map(row=>{
   const selected=this.db.prepare(`SELECT v.version_json FROM storyboard_cells c JOIN storyboard_rows r ON r.id=c.row_id JOIN storyboard_columns k ON k.id=c.column_id JOIN json_each(c.value_json,'$.slots') s JOIN storyboard_cell_versions v ON v.id=json_extract(s.value,'$.selectedVersionId') AND v.cell_id=c.id WHERE c.book_id=? AND r.deleted_at IS NULL AND k.deleted_at IS NULL AND json_extract(v.version_json,'$.mediaSource.mediaKind') IN ('image','video') ORDER BY r.order_key,k.order_key,CAST(json_extract(s.value,'$.order') AS INTEGER),v.id LIMIT 1`).get(String(row.id))
   const source=selected?sbParse<StoryboardCellVersion>(selected.version_json).mediaSource:undefined
   const {previewUrl:_stored,...cover}=source??{}
   return {...bookFromRow(row),rowCount:Number(row.row_count),...(source?{cover:cover as NonNullable<typeof source>}:{})}
  }),total}
 }
 get(bookId: string, includeDeleted = false): StoryboardDocument {
  return this.readDocument(this.book(bookId,includeDeleted),includeDeleted)
 }
 protected retainedDocument(bookId:string):StoryboardDocument { return this.readDocument(bookFromRow(this.raw('storyboard_books',bookId)),true) }
 private readDocument(book:StoryboardBook,includeDeleted:boolean):StoryboardDocument {
  const bookId=book.bookId,deleted = includeDeleted ? '' : ' AND deleted_at IS NULL'
  const columns = (this.db.prepare('SELECT * FROM storyboard_columns WHERE book_id=?'+deleted+' ORDER BY order_key,id').all(bookId) as Row[]).map(columnFromRow)
  const rows = (this.db.prepare('SELECT * FROM storyboard_rows WHERE book_id=?'+deleted+' ORDER BY order_key,id').all(bookId) as Row[]).map(rowFromRow)
  const cells = (this.db.prepare(`SELECT c.* FROM storyboard_cells c JOIN storyboard_rows r ON r.id=c.row_id JOIN storyboard_columns k ON k.id=c.column_id WHERE c.book_id=?${includeDeleted ? '' : ' AND r.deleted_at IS NULL AND k.deleted_at IS NULL'} ORDER BY r.order_key,k.order_key,c.id`).all(bookId) as Row[]).map(cellFromRow)
  return {book,columns,rows,cells}
 }
 window(input: StoryboardStoreCalls['getStoryboardSheetWindow']['input']): StoryboardDocument {
  storyboardRecord(input,['bookId','offset','limit','sequence'])
  const bookId = storyboardIdentity(input.bookId), book = this.book(bookId), offset = storyboardInteger(input.offset), limit = Math.max(1,storyboardInteger(input.limit,1000))
  if(input.sequence !== undefined && storyboardInteger(input.sequence)!==book.revision) return sbFail('storyboard_window_stale','The document changed. Refresh the sheet window.')
  const columns=(this.db.prepare('SELECT * FROM storyboard_columns WHERE book_id=? AND deleted_at IS NULL ORDER BY order_key,id').all(bookId) as Row[]).map(columnFromRow)
  const rows=(this.db.prepare('SELECT * FROM storyboard_rows WHERE book_id=? AND deleted_at IS NULL ORDER BY order_key,id LIMIT ? OFFSET ?').all(bookId,limit,offset) as Row[]).map(rowFromRow)
  const cells = rows.length ? (this.db.prepare(`SELECT c.* FROM storyboard_cells c JOIN storyboard_columns k ON k.id=c.column_id WHERE c.book_id=? AND k.deleted_at IS NULL AND c.row_id IN (${rows.map(()=>'?').join(',')})`).all(bookId,...rows.map(row=>row.rowId)) as Row[]).map(cellFromRow) : []
  return {book,columns,rows,cells}
 }
 address(input: StoryboardStoreCalls['getStoryboardCell']['input']): StoryboardCell {
  storyboardRecord(input,['target','includeDeleted']); const a=parseStoryboardAddress(input.target), c=this.cell(a.cellId,a.bookId,input.includeDeleted===true)
  if(c.rowId!==a.rowId || c.columnId!==a.columnId) return sbFail('storyboard_owner_invalid','The cell address does not match its row and column.')
  return c
 }
 create(input: StoryboardStoreCalls['createStoryboardBook']['input']): StoryboardDocument {
  storyboardRecord(input,['commandId','title']); const request={commandId:storyboardIdentity(input.commandId),title:storyboardText(input.title,256)}
  return this.receipt(request.commandId,{kind:'create',...request},()=>{
   const id=sbId(),now=this.now()
   this.db.prepare('INSERT INTO storyboard_books(id,title,defaults_json,global_context,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,request.title,sbJson({configuration:{}}),'',now,now)
   for(const [index,column] of storyboardBaseColumns().entries()) this.insertColumn(id,column,index,[])
   this.insertRow(id,0,[]);
   const document=this.get(id)
   this.savePreferences({bookId:id,hostId:'storyboard-main',preferences:storyboardCreativeView(document.columns)})
   this.checkpoint(id,'创建分镜本')
   return this.get(id)
  })
 }
 duplicate(input: StoryboardStoreCalls['duplicateStoryboardBook']['input']): StoryboardDocument {
  storyboardRecord(input,['commandId','bookId','title'])
  const request={commandId:storyboardIdentity(input.commandId),bookId:storyboardIdentity(input.bookId),title:storyboardText(input.title,256)}
  return this.receipt(request.commandId,{kind:'duplicate',...request},()=>{
   const source=this.get(request.bookId), id=sbId(), now=this.now(), columnMap=new Map<string,string>(),rowMap=new Map<string,string>()
   this.db.prepare('INSERT INTO storyboard_books(id,title,defaults_json,global_context,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,request.title,sbJson(source.book.defaults),source.book.globalContext,now,now)
   for(const [index,column] of source.columns.entries()) columnMap.set(column.columnId,this.insertColumn(id,column,index,[]))
   for(const [index,row] of source.rows.entries()) { const next=this.insertRow(id,index,[]); rowMap.set(row.rowId,next); this.db.prepare('UPDATE storyboard_rows SET shot_number=?,title=? WHERE id=?').run(row.shotNumber,row.title,next) }
   const slots=this.cloneCells(source.cells,id,rowMap,columnMap)
   // Hidden legacy defaults remain part of a duplicated document, even though new
   // cell generation no longer inherits the retired book/video configuration.
   const cells=new Map(source.cells.map(cell=>[cell.cellId,String(this.db.prepare('SELECT id FROM storyboard_cells WHERE book_id=? AND row_id=? AND column_id=?').get(id,rowMap.get(cell.rowId)!,columnMap.get(cell.columnId)!)?.id)]))
   for(const column of source.columns) {
    const draft={...column.generationDefaults,prompt:remapStoryboardMentions(column.generationDefaults.prompt,slots,true),contextSelections:column.generationDefaults.contextSelections.flatMap(cellId=>cells.has(cellId)?[cells.get(cellId)!]:[]),mediaSelections:column.generationDefaults.mediaSelections.flatMap(slotId=>slots[slotId]?[slots[slotId]]:[]),...(column.generationDefaults.references===undefined?{}:{references:column.generationDefaults.references.map(reference=>{const source=reference.source;return {...reference,referenceId:sbId(),source:source.kind==='managed'||source.kind==='library'||source.kind==='document'?source:source.kind==='storyboard_context'?{...source,cellId:cells.get(source.cellId)??source.cellId}:{...source,cellId:cells.get(source.cellId)??source.cellId,slotId:slots[source.slotId]??source.slotId}}})})}
    const columnId=columnMap.get(column.columnId)!
    this.db.prepare('UPDATE storyboard_columns SET generation_defaults_json=? WHERE id=?').run(sbJson(draft),columnId)
    this.retainDraftReferences(columnId,draft)
   }
   this.db.prepare('UPDATE storyboard_books SET global_context=? WHERE id=?').run(remapStoryboardMentions(source.book.globalContext,slots,true),id)
   this.checkpoint(id,'复制分镜本')
   return this.get(id)
  })
 }
 trash(input: StoryboardStoreCalls['trashStoryboardBook']['input']): StoryboardBook {
  storyboardRecord(input,['commandId','bookId','expectedRevision','restore'])
  const request={commandId:storyboardIdentity(input.commandId),bookId:storyboardIdentity(input.bookId),expectedRevision:storyboardInteger(input.expectedRevision),restore:storyboardBoolean(input.restore)}
  return this.receipt(request.commandId,{kind:'trash',...request},()=>{
   const b=this.book(request.bookId,true); if(b.revision!==request.expectedRevision) return sbFail('storyboard_revision_conflict','The document changed.')
   const at=request.restore?null:this.now()
   this.db.prepare('UPDATE storyboard_books SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=?').run(at,this.now(),b.bookId)
   this.db.prepare("UPDATE generation_execution_scopes SET deleted_at=? WHERE kind='storyboard' AND book_id=?").run(at,b.bookId)
   return this.book(b.bookId,true)
  })
 }
 purge(input:StoryboardStoreCalls['purgeStoryboardBook']['input']):StoryboardStoreCalls['purgeStoryboardBook']['result'] {
  storyboardRecord(input,['commandId','bookId','expectedRevision'])
  const request={commandId:storyboardIdentity(input.commandId),bookId:storyboardIdentity(input.bookId),expectedRevision:storyboardInteger(input.expectedRevision)}
  return this.receipt(request.commandId,{kind:'purge',...request},()=>{
   const book=this.book(request.bookId,true)
   if(!book.deletedAt)return sbFail('storyboard_purge_requires_trash','Move this document to the recycle bin first.')
   if(book.revision!==request.expectedRevision)return sbFail('storyboard_revision_conflict','The document changed.')
   if(this.db.prepare("SELECT command_id FROM storyboard_generation_requests WHERE book_id=? AND state IN ('preparing','queued','running','submission_unknown','materialization_pending') LIMIT 1").get(book.bookId)||this.db.prepare("SELECT g.id FROM generation_runs g JOIN generation_execution_scopes s ON s.id=g.workflow_id WHERE s.kind='storyboard' AND s.book_id=? AND g.status NOT IN ('succeeded','failed','cancelled','interrupted') LIMIT 1").get(book.bookId))return sbFail('storyboard_purge_generation_active','Wait for active generation to finish before deleting this document.')
   if(this.db.prepare("SELECT id FROM generation_runs WHERE status NOT IN ('succeeded','failed','cancelled','interrupted') AND (json_extract(graph_snapshot_json,'$.storyboard.bookId')=? OR json_extract(input_snapshot_json,'$.storyboard.bookId')=?) LIMIT 1").get(book.bookId,book.bookId))return sbFail('storyboard_purge_generation_active','Wait for the Canvas generation using this book to finish before deleting it.')
   const preservedGenerationHistory=Boolean(this.db.prepare('SELECT id FROM storyboard_shot_snapshots WHERE book_id=? LIMIT 1').get(book.bookId)||this.db.prepare('SELECT command_id FROM storyboard_generation_requests WHERE book_id=? LIMIT 1').get(book.bookId))
   // A non-restorable catalog tombstone preserves IDs required by immutable runs and snapshots.
   this.db.prepare('DELETE FROM storyboard_commands WHERE book_id=?').run(book.bookId)
   this.db.prepare('DELETE FROM storyboard_checkpoints WHERE book_id=?').run(book.bookId)
   this.db.prepare('DELETE FROM storyboard_view_preferences WHERE book_id=?').run(book.bookId)
   this.db.prepare('UPDATE storyboard_cells SET value_json=?,draft_json=?,current_value_version_id=NULL,value_revision=value_revision+1,draft_revision=draft_revision+1,revision=revision+1 WHERE book_id=?').run(sbJson({kind:'empty'}),sbJson(emptyStoryboardDraft()),book.bookId)
   this.db.prepare('UPDATE storyboard_columns SET generation_defaults_json=? WHERE book_id=?').run(sbJson(emptyStoryboardDraft()),book.bookId)
   this.db.prepare("UPDATE storyboard_books SET title='已删除分镜本',defaults_json=?,global_context='',revision=revision+1,updated_at=? WHERE id=?").run(sbJson({configuration:{}}),this.now(),book.bookId)
   this.db.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run('storyboard-purged:'+book.bookId,storyboardFingerprint({kind:'storyboard_catalog_tombstone',bookId:book.bookId}),sbJson({bookId:book.bookId}),this.now())
   return {bookId:book.bookId,deleted:true,preservedGenerationHistory}
  })
 }
 apply(input: StoryboardCommandEnvelope): StoryboardCommandReceipt {
  const request=parseStoryboardCommand(input), previous=this.commandReplay(request.commandId,request)
  if(previous) return previous
  // This owned guard precedes checkpoints and every semantic mutation inside
  // the worker transaction. Later parser/storage errors are never marked here.
  try { this.checkGuard(request.bookId,request.guard) }
  catch (error) { if(error instanceof StoryboardInputError && error.code==='storyboard_revision_conflict')throw markAuthoritativePreflightRefusal(error,'storyboard');throw error }
  const patches:Patch[]=[],operation=request.operation, structural=this.structural(operation)
  if(structural) this.checkpoint(request.bookId,'结构变更前')
  const beforeDefaults = operation.kind === 'setDefaults' ? this.book(request.bookId) : undefined
  this.execute(request.bookId,operation,patches)
  const afterDefaults = beforeDefaults ? this.book(request.bookId) : undefined
  // Only this single-operation path proves there were no other semantic edits.
  // History/checkpoint and mixed internal commands deliberately omit this metadata.
  const defaultChanges = beforeDefaults && afterDefaults ? {
   configurationKeys: STORYBOARD_PARAMETER_KEYS.filter(key =>
    Object.hasOwn(beforeDefaults.defaults.configuration,key) !== Object.hasOwn(afterDefaults.defaults.configuration,key) ||
    beforeDefaults.defaults.configuration[key] !== afterDefaults.defaults.configuration[key]),
   globalContextChanged: beforeDefaults.globalContext !== afterDefaults.globalContext,
  } : undefined
  return this.finish(request.commandId,request.bookId,request,patches,structural,operation.kind!=='saveCellDraft' && operation.kind!=='renameBook' && operation.kind!=='renameRow' && operation.kind!=='moveRows',defaultChanges)
 }
 private structural(op:StoryboardOperation):boolean { return ['insertRows','copyRows','moveRows','deleteRows','restoreRows','insertColumn','updateColumn','deleteColumn','restoreColumn'].includes(op.kind) }
 private execute(bookId:string,op:StoryboardOperation,patches:Patch[]):void {
  switch(op.kind) {
   case 'setCellValue': this.setValue(bookId,op.cellId,op.value,patches); return
   case 'setCameraMotionText': {
    const cell=this.cell(op.cellId,bookId), column=columnFromRow(this.raw('storyboard_columns',cell.columnId))
    if(column.binding.kind!=='prompt'||column.binding.role!=='camera'||(column.kind!=='motion'&&column.kind!=='text')) return sbFail('storyboard_cell_type_mismatch','The target must be a live camera-prompt cell.')
    const value:StoryboardCellValue=column.kind==='motion'?{kind:'motion',text:op.text,slots:cell.value.kind==='motion'?cell.value.slots:[]}:{kind:'text',text:op.text}
    this.setValue(bookId,op.cellId,value,patches); return
   }
   case 'batchSetValues': for(const item of op.values) this.validateValue(bookId,item.cellId,item.value); for(const item of op.values) this.setValue(bookId,item.cellId,item.value,patches); return
   case 'saveCellDraft': {
    const c=this.cell(op.cellId,bookId)
    this.validateDraftTextParameterChanges(op.draft,c.draft)
    this.validateDraftReferences(c,op.draft)
    for(const id of op.draft.contextSelections) { const selected=this.cell(id,bookId),column=columnFromRow(this.raw('storyboard_columns',selected.columnId)); if(!['text','motion'].includes(selected.value.kind) && !(column.binding.kind==='parameter' && column.binding.parameterKey==='durationSeconds' && ['scalar','inherited','empty'].includes(selected.value.kind))) return sbFail('storyboard_owner_invalid','A draft context must select adopted text or shot duration in this book.') }
    const referenceCells=op.draft.mediaSelections.length ? (this.db.prepare(`SELECT DISTINCT c.* FROM storyboard_cells c JOIN storyboard_rows r ON r.id=c.row_id JOIN storyboard_columns k ON k.id=c.column_id JOIN json_each(c.value_json,'$.slots') s WHERE c.book_id=? AND r.deleted_at IS NULL AND k.deleted_at IS NULL AND json_extract(s.value,'$.slotId') IN (${op.draft.mediaSelections.map(()=>'?').join(',')})`).all(bookId,...op.draft.mediaSelections) as Row[]).map(cellFromRow) : []
    for(const id of op.draft.mediaSelections) {
     const matches=referenceCells.filter(item=>(item.value.kind==='media'||item.value.kind==='motion')&&item.value.slots.some(slot=>slot.slotId===id)),selected=matches[0]
     if(matches.length!==1 || !selected || (selected.value.kind!=='media'&&selected.value.kind!=='motion')) return sbFail('storyboard_owner_invalid','A draft media slot must identify one adopted source in this book.')
     this.requireColumn(selected.columnId,bookId)
     const slot=selected.value.slots.find(item=>item.slotId===id),v=slot?.selectedVersionId?this.version(slot.selectedVersionId,selected.cellId):undefined
     if(!v?.mediaSource) return sbFail('storyboard_owner_invalid','A draft media slot requires an adopted original.')
    }
    this.patch('storyboard_cells',c.cellId,{draft_json:sbJson(op.draft),draft_revision:c.draftRevision+1,revision:c.revision+1},patches); return
   }
   case 'insertRows': {
    const rows=this.activeRows(bookId), after=op.afterRowId===undefined?rows.length-1:rows.findIndex(r=>r.id===op.afterRowId)
    if(op.afterRowId!==undefined && after<0) return sbFail('storyboard_owner_invalid','The insertion row is unavailable.')
    const inserted:string[]=[]; for(let i=0;i<op.count;i++) inserted.push(this.insertRow(bookId,rows.length+i,patches))
    this.reorderRows([...rows.slice(0,after+1).map(r=>String(r.id)),...inserted,...rows.slice(after+1).map(r=>String(r.id))],patches); return
   }
   case 'copyRows': {
    const source=op.rowIds.map(id=>this.requireRow(id,bookId)), rowMap=new Map<string,string>(), columns=this.db.prepare('SELECT id FROM storyboard_columns WHERE book_id=?').all(bookId) as Row[]
    let order=this.activeRows(bookId).length
    for(const row of source) { const id=this.insertRow(bookId,order++,patches); rowMap.set(String(row.id),id); this.patch('storyboard_rows',id,{title:String(row.title),shot_number:String(row.shot_number)},patches) }
    const cells=source.length?(this.db.prepare(`SELECT * FROM storyboard_cells WHERE row_id IN (${source.map(()=>'?').join(',')})`).all(...source.map(row=>String(row.id))) as Row[]).map(cellFromRow):[]
    this.cloneCells(cells,bookId,rowMap,new Map(columns.map(col=>[String(col.id),String(col.id)])))
    // Capture copied values as guards, never let undo hide edits made after the copy.
    for(const rowId of rowMap.values()) for(const cell of this.db.prepare('SELECT * FROM storyboard_cells WHERE row_id=?').all(rowId) as Row[]) patches.push({table:'storyboard_cells',id:String(cell.id),before:{value_json:cell.value_json??null,draft_json:cell.draft_json??null,value_revision:cell.value_revision??0,draft_revision:cell.draft_revision??0},after:{value_json:cell.value_json??null,draft_json:cell.draft_json??null,value_revision:cell.value_revision??0,draft_revision:cell.draft_revision??0}})
    return
   }
   case 'moveRows': { const rows=this.activeRows(bookId); if(rows.length!==op.rowIds.length || rows.some(row=>!op.rowIds.includes(String(row.id)))) return sbFail('storyboard_input_invalid','Reordering must name every active row exactly once.'); this.reorderRows(op.rowIds,patches); return }
   case 'deleteRows': case 'restoreRows': for(const id of op.rowIds) { const row=this.requireRow(id,bookId,true); this.patch('storyboard_rows',id,{deleted_at:op.kind==='deleteRows'?this.now():null,revision:Number(row.revision)+1},patches) }; return
   case 'renameRow': { const row=this.requireRow(op.rowId,bookId); this.patch('storyboard_rows',op.rowId,{title:op.title,shot_number:op.shotNumber,revision:Number(row.revision)+1},patches); return }
   case 'insertColumn': {
    this.uniqueParameter(bookId,op.column)
    const firstParameter=op.column.binding.kind==='parameter'?undefined:this.db.prepare("SELECT MIN(order_key) AS n FROM storyboard_columns WHERE book_id=? AND deleted_at IS NULL AND json_extract(binding_json,'$.kind')='parameter'").get(bookId)?.n
    const order=firstParameter==null?Number(this.db.prepare('SELECT COALESCE(MAX(order_key),-1)+1 AS n FROM storyboard_columns WHERE book_id=?').get(bookId)?.n):Number(firstParameter)
    if(firstParameter!=null)for(const column of this.db.prepare('SELECT id,order_key,revision FROM storyboard_columns WHERE book_id=? AND order_key>=?').all(bookId,order) as Row[])this.patch('storyboard_columns',String(column.id),{order_key:Number(column.order_key)+1,revision:Number(column.revision)+1},patches)
    this.insertColumn(bookId,op.column,order,patches);return
   }
   case 'updateColumn': {
    const column=this.requireColumn(op.columnId,bookId); this.uniqueParameter(bookId,op.column,op.columnId)
    if(column.kind!==op.column.kind && this.db.prepare("SELECT command_id FROM storyboard_generation_requests WHERE column_id=? AND state IN ('preparing','queued','running','submission_unknown','materialization_pending') LIMIT 1").get(op.columnId)) return sbFail('storyboard_generation_active','Wait for active cell generation before converting this column to a different content type.')
    const cells=(this.db.prepare('SELECT * FROM storyboard_cells WHERE column_id=?').all(op.columnId) as Row[]).map(cellFromRow)
    if(!['text','motion'].includes(op.column.kind)&&[columnFromRow(column).generationDefaults,...cells.map(c=>c.draft)].some(draft=>draft.references?.some(reference=>reference.source.kind==='document')))sbFail('storyboard_conversion_required','Remove document references before converting this column to a non-text generation type.')
    const previousBinding=columnFromRow(column).binding
    const roleChanged=op.column.binding.kind==='reference' && (previousBinding.kind!=='reference' || previousBinding.role!==op.column.binding.role)
    for(const c of cells) {
     try { validateStoryboardValue(op.column,c.value) } catch { if(!op.preserveIncompatible) return sbFail('storyboard_conversion_required','The column contains incompatible content. Keep it archived or create a new column.'); this.setValue(bookId,c.cellId,{kind:'empty'},patches,'restore',true); continue }
     if(roleChanged && op.column.binding.kind==='reference' && (c.value.kind==='media'||c.value.kind==='motion')) {
      const role=op.column.binding.role
      this.setValue(bookId,c.cellId,{...c.value,slots:c.value.slots.map(slot=>({...slot,role,includedInVideoInput:role!=='postproduction'}))},patches,'restore',true)
     }
    }
    this.patch('storyboard_columns',op.columnId,{title:op.column.title,kind:op.column.kind,binding_json:sbJson(op.column.binding),options_json:sbJson(op.column.options),revision:Number(column.revision)+1},patches); return
   }
   case 'deleteColumn': case 'restoreColumn': { const column=this.requireColumn(op.columnId,bookId,true); if(op.kind==='restoreColumn') this.uniqueParameter(bookId,columnFromRow(column),op.columnId); this.patch('storyboard_columns',op.columnId,{deleted_at:op.kind==='deleteColumn'?this.now():null,revision:Number(column.revision)+1},patches); return }
   case 'setColumnGenerationDefaults': {
    const column=this.requireColumn(op.columnId,bookId),b=this.book(bookId)
    if(!['text','image','audio','video','motion'].includes(String(column.kind))) return sbFail('storyboard_generation_unsupported','This column does not support generation defaults.')
    this.validateDraftTextParameterChanges(op.draft,columnFromRow(column).generationDefaults)
    this.patch('storyboard_columns',op.columnId,{generation_defaults_json:sbJson(op.draft),revision:Number(column.revision)+1},patches)
    this.patch('storyboard_books',bookId,{defaults_revision:b.defaultsRevision+1},patches);return
   }
   case 'setDefaults': { const b=this.book(bookId); this.patch('storyboard_books',bookId,{defaults_json:sbJson(op.defaults),global_context:op.globalContext,defaults_revision:b.defaultsRevision+1},patches); return }
   case 'renameBook': this.patch('storyboard_books',bookId,{title:op.title},patches); return
   case 'adoptCellVersion': {
    const c=this.cell(op.cellId,bookId),v=this.version(op.versionId,c.cellId); if(!v) return sbFail('storyboard_version_missing','The selected version is unavailable.')
    const value=this.adoptedValue(c,v,op.slotId); this.setValue(bookId,c.cellId,value,patches,'restore',false,v); return
   }
  }
 }
 private activeRows(bookId:string):Row[] { return this.db.prepare('SELECT * FROM storyboard_rows WHERE book_id=? AND deleted_at IS NULL ORDER BY order_key,id').all(bookId) as Row[] }
 private validateDraftTextParameterChanges(draft:StoryboardCell['draft'],previous:StoryboardCell['draft']):void {
  // Old persisted preferences remain readable/editable. A new parameter value
  // must satisfy the same application contract as Canvas and execution.
  const changed = Object.fromEntries(['maxTokens','temperature'].flatMap(key =>
   Object.hasOwn(draft.parameters,key) && !Object.is(draft.parameters[key],previous.parameters[key]) ? [[key,draft.parameters[key]]] : []))
  try { resolveTextExecutionParameters(changed) }
  catch { return sbFail('storyboard_parameter_invalid','Text output must be an integer from 1 to 32768 tokens; sampling must be within 0 to 2.') }
 }
 private validateDraftReferences(target:StoryboardCell,draft:StoryboardCell['draft']):void {
  for(const reference of draft.references??[]) {
   const source=reference.source
   if(source.kind==='document') {
    if(!['text','motion'].includes(String(this.raw('storyboard_columns',target.columnId).kind)))sbFail('storyboard_reference_unsupported','Document references are supported only by text and motion drafts.')
    // Main attachment/import is the only creator of a document pair. Retain
    // trusted missing imports as editable placeholders; generic old roots from
    // undo history never authorize a Renderer to construct a new pair.
    if(!(target.draft.references??[]).some(r=>r.referenceId===reference.referenceId&&r.source.kind==='document'&&r.source.contentId===source.contentId&&r.source.textContentId===source.textContentId))sbFail('storyboard_owner_invalid','Import this document into the target draft before selecting it.')
   } else if(source.kind==='managed'||source.kind==='library') {
    const root=this.db.prepare("SELECT c.content_kind FROM workbench_content_roots r JOIN workbench_managed_content c ON c.id=r.content_id WHERE r.owner_kind='storyboard' AND r.owner_id=? AND r.content_id=? LIMIT 1").get(target.cellId,source.contentId)
    const previouslyOwned=(target.draft.references??[]).some(r=>(r.source.kind==='managed'||r.source.kind==='library')&&r.source.contentId===source.contentId&&r.source.mediaKind===source.mediaKind)
    // Missing imported originals remain editable placeholders, never executable inputs.
    if(root?.content_kind!==source.mediaKind&&!previouslyOwned)return sbFail('storyboard_owner_invalid','Import this original into the target draft before selecting it.')
   } else {
    const cell=this.cell(source.cellId,target.bookId),column=columnFromRow(this.raw('storyboard_columns',cell.columnId))
    if(source.kind==='storyboard_context') {
     if(!['text','motion'].includes(cell.value.kind)&&!(column.binding.kind==='parameter'&&column.binding.parameterKey==='durationSeconds'))return sbFail('storyboard_owner_invalid','Context references require adopted text or duration.')
    } else {
     const slot=cell.value.kind==='media'||cell.value.kind==='motion'?cell.value.slots.find(s=>s.slotId===source.slotId):undefined
     if(!slot?.selectedVersionId||!this.version(slot.selectedVersionId,cell.cellId)?.mediaSource)return sbFail('storyboard_reference_missing','A referenced book slot no longer has an adopted original.')
    }
   }
  }
 }
 private requireRow(id:string,bookId:string,deleted=false):Row { const r=this.raw('storyboard_rows',id); if(r.book_id!==bookId || !deleted && r.deleted_at) return sbFail('storyboard_owner_invalid','The row is not available in this document.'); return r }
 private requireColumn(id:string,bookId:string,deleted=false):Row { const c=this.raw('storyboard_columns',id); if(c.book_id!==bookId || !deleted && c.deleted_at) return sbFail('storyboard_owner_invalid','The column is not available in this document.'); return c }
 private uniqueParameter(bookId:string,column:StoryboardColumnDefinition,except=''):void {
  if(column.binding.kind==='parameter' && this.db.prepare("SELECT id FROM storyboard_columns WHERE book_id=? AND id<>? AND deleted_at IS NULL AND json_extract(binding_json,'$.kind')='parameter' AND json_extract(binding_json,'$.parameterKey')=?").get(bookId,except,column.binding.parameterKey)) return sbFail('storyboard_parameter_duplicate','A video parameter may be bound to only one active column.')
 }
 private insertColumn(bookId:string,column:StoryboardColumnDefinition,order:number,patches:Patch[]):string {
  const id=sbId(); this.db.prepare('INSERT INTO storyboard_columns(id,book_id,kind,binding_json,title,options_json,generation_defaults_json,order_key) VALUES(?,?,?,?,?,?,?,?)').run(id,bookId,column.kind,sbJson(column.binding),column.title,sbJson(column.options),sbJson(emptyStoryboardDraft()),order)
  patches.push({table:'storyboard_columns',id,before:{deleted_at:this.now(),revision:1},after:{deleted_at:null,revision:1}})
  for(const row of this.db.prepare('SELECT id FROM storyboard_rows WHERE book_id=?').all(bookId) as Row[]) { const cellId=this.insertCell(bookId,String(row.id),id);patches.push({table:'storyboard_cells',id:cellId,before:{value_revision:0,draft_revision:0},after:{value_revision:0,draft_revision:0}}) }
  return id
 }
 private insertRow(bookId:string,order:number,patches:Patch[]):string {
  const id=sbId(); this.db.prepare('INSERT INTO storyboard_rows(id,book_id,order_key,shot_number,title) VALUES(?,?,?,?,?)').run(id,bookId,order,String(order+1).padStart(2,'0'),'')
  patches.push({table:'storyboard_rows',id,before:{deleted_at:this.now(),revision:1},after:{deleted_at:null,revision:1}})
  for(const column of this.db.prepare('SELECT id FROM storyboard_columns WHERE book_id=?').all(bookId) as Row[]) { const cellId=this.insertCell(bookId,id,String(column.id));patches.push({table:'storyboard_cells',id:cellId,before:{value_revision:0,draft_revision:0},after:{value_revision:0,draft_revision:0}}) }
  return id
 }
 private insertCell(bookId:string,rowId:string,columnId:string):string { const id=sbId(); this.db.prepare('INSERT INTO storyboard_cells(id,book_id,row_id,column_id,value_json,draft_json) VALUES(?,?,?,?,?,?)').run(id,bookId,rowId,columnId,sbJson({kind:'empty'}),sbJson(emptyStoryboardDraft())); return id }
 private reorderRows(ids:readonly string[],patches:Patch[]):void { for(const [index,id] of ids.entries()) { const row=this.raw('storyboard_rows',id); if(Number(row.order_key)!==index) this.patch('storyboard_rows',id,{order_key:index,revision:Number(row.revision)+1},patches) } }
 private validateValue(bookId:string,cellId:string,value:StoryboardCellValue,includeDeleted=false):StoryboardCell {
  const c=this.cell(cellId,bookId,includeDeleted),column=columnFromRow(this.raw('storyboard_columns',c.columnId)); validateStoryboardValue(column,value)
  if(value.kind==='media' || value.kind==='motion') for(const slot of value.slots) {
   if(!slot.selectedVersionId) continue
   const v=this.version(slot.selectedVersionId,c.cellId); if(!v?.mediaSource) return sbFail('storyboard_original_missing','Only an adopted immutable media version can fill a slot.')
   if(column.kind!=='motion' && column.kind!==v.mediaSource.mediaKind) return sbFail('storyboard_cell_type_mismatch','The media kind does not match this column.')
   if(column.kind==='motion'&&column.binding.kind==='prompt'&&column.binding.role==='camera'&&v.mediaSource.mediaKind!=='video')return sbFail('storyboard_cell_type_mismatch','Camera motion accepts video originals alongside its text.')
   if(slot.role==='reference_audio' && v.mediaSource.mediaKind!=='audio' || slot.role==='reference_video' && v.mediaSource.mediaKind!=='video' || !['reference_audio','reference_video','postproduction'].includes(slot.role) && v.mediaSource.mediaKind!=='image') return sbFail('storyboard_cell_type_mismatch','The media role does not match its original.')
  }
  return c
 }
 setValue(bookId:string,cellId:string,value:StoryboardCellValue,patches:Patch[],origin:StoryboardCellVersion['origin']='manual',includeDeleted=false,provenance?:StoryboardCellVersion):void {
  const c=this.validateValue(bookId,cellId,value,includeDeleted),versionId=sbId()
  this.putVersion({versionId,cellId,origin,value,createdAt:this.now(),...(provenance?.frozenInputId?{frozenInputId:provenance.frozenInputId}:{}),...(provenance?.sourceRunId?{sourceRunId:provenance.sourceRunId}:{}),...(provenance?.foreignHistory?{foreignHistory:true}:{})})
  this.patch('storyboard_cells',cellId,{value_json:sbJson(value),current_value_version_id:versionId,value_revision:c.valueRevision+1,revision:c.revision+1},patches)
 }
 adoptedValue(c:StoryboardCell,version:StoryboardCellVersion,slotId?:string,role?:StoryboardMediaSlot['role']):StoryboardCellValue {
  if(version.value) return this.raw('storyboard_columns',c.columnId).kind==='motion'&&version.value.kind==='text'?{kind:'motion',text:version.value.text,slots:c.value.kind==='motion'?c.value.slots:[]}:version.value
  if(version.text!==undefined) return this.raw('storyboard_columns',c.columnId).kind==='motion'?{kind:'motion',text:version.text,slots:c.value.kind==='motion'?c.value.slots:[]}:{kind:'text',text:version.text}
  if(!version.mediaSource) return sbFail('storyboard_version_missing','The selected version has no reusable content.')
  const column=columnFromRow(this.raw('storyboard_columns',c.columnId)),slots=c.value.kind==='media'||c.value.kind==='motion'?[...c.value.slots]:[]
  const index=slotId?slots.findIndex(slot=>slot.slotId===slotId):-1
  if(slotId && index<0) return sbFail('storyboard_slot_missing','The media slot is no longer available.')
  const selectedRole=role??(column.kind==='audio'&&version.mediaSource.mediaKind==='audio'?'reference_audio':index>=0?slots[index]!.role:column.binding.kind==='reference'?column.binding.role:version.mediaSource.mediaKind==='audio'?'reference_audio':version.mediaSource.mediaKind==='video'?'reference_video':'reference_image')
  const slot:StoryboardMediaSlot={slotId:slotId??sbId(),selectedVersionId:version.versionId,role:selectedRole,order:index>=0?slots[index]!.order:slots.length,includedInVideoInput:selectedRole!=='postproduction'}
  if(index>=0) slots[index]=slot; else slots.push(slot)
  return column.kind==='motion'?{kind:'motion',text:c.value.kind==='motion'?c.value.text:'',slots}:{kind:'media',slots}
 }
 versions(input:StoryboardStoreCalls['listStoryboardCellVersions']['input']):readonly StoryboardCellVersion[] { const c=this.address({target:input,includeDeleted:true}); return (this.db.prepare('SELECT version_json FROM storyboard_cell_versions WHERE cell_id=? ORDER BY created_at DESC,id DESC LIMIT 500').all(c.cellId) as Row[]).map(r=>sbParse(r.version_json)) }
 private cloneCells(source:readonly StoryboardCell[],bookId:string,rowMap:Map<string,string>,columnMap:Map<string,string>):Record<string,string> {
  const cellMap=new Map<string,string>(), versionMap=new Map<string,string>(),slotMap=new Map<string,string>()
  for(const c of source) { const rowId=rowMap.get(c.rowId),columnId=columnMap.get(c.columnId); if(!rowId||!columnId) continue; const next=this.db.prepare('SELECT id FROM storyboard_cells WHERE book_id=? AND row_id=? AND column_id=?').get(bookId,rowId,columnId); if(next) cellMap.set(c.cellId,String(next.id)) }
  const versions:StoryboardCellVersion[]=[]
  for(const old of cellMap.keys()) for(const r of this.db.prepare('SELECT version_json FROM storyboard_cell_versions WHERE cell_id=? ORDER BY created_at,id').all(old) as Row[]) { const v=sbParse<StoryboardCellVersion>(r.version_json); versions.push(v); versionMap.set(v.versionId,sbId()) }
  // Allocate every current/historical slot first: prompt columns may precede media.
  for(const value of [...source.filter(c=>cellMap.has(c.cellId)).map(c=>c.value),...versions.flatMap(v=>v.value?[v.value]:[])])
   if(value.kind==='media'||value.kind==='motion') for(const slot of value.slots) if(!slotMap.has(slot.slotId)) slotMap.set(slot.slotId,sbId())
  const slots=Object.fromEntries(slotMap), text=(value:string)=>remapStoryboardMentions(value,slots,true)
  const rewrite=(value:StoryboardCellValue):StoryboardCellValue=>{
   if(value.kind==='text') return {...value,text:text(value.text)}
   if(value.kind!=='media'&&value.kind!=='motion') return value
   return {...value,...(value.kind==='motion'?{text:text(value.text)}:{}),slots:value.slots.map(slot=>({...slot,slotId:slotMap.get(slot.slotId)!,...(slot.selectedVersionId?{selectedVersionId:versionMap.get(slot.selectedVersionId)??slot.selectedVersionId}:{})}))}
  }
  // Insert leaf candidates before versions which reference them.
  for(const v of versions.filter(v=>!v.value)) this.putVersion({...v,versionId:versionMap.get(v.versionId)!,cellId:cellMap.get(v.cellId)!,...(v.text!==undefined?{text:text(v.text)}:{}),foreignHistory:true})
  for(const v of versions.filter(v=>v.value)) this.putVersion({...v,versionId:versionMap.get(v.versionId)!,cellId:cellMap.get(v.cellId)!,value:rewrite(v.value!),foreignHistory:true})
  for(const c of source) { const id=cellMap.get(c.cellId); if(!id) continue
   const draft={...c.draft,prompt:text(c.draft.prompt),contextSelections:c.draft.contextSelections.map(id=>cellMap.get(id)??id).filter(id=>Boolean(this.db.prepare('SELECT id FROM storyboard_cells WHERE id=? AND book_id=?').get(id,bookId))),mediaSelections:c.draft.mediaSelections.flatMap(id=>slotMap.has(id)?[slotMap.get(id)!]:this.db.prepare("SELECT c.id FROM storyboard_cells c,json_each(c.value_json,'$.slots') s WHERE c.book_id=? AND json_extract(s.value,'$.slotId')=? LIMIT 1").get(bookId,id)?[id]:[]),...(c.draft.references===undefined?{}:{references:c.draft.references.flatMap<import('../../../shared/workbench/storyboardContracts').StoryboardDraftReference>(reference=>{
    const source=reference.source
    if(source.kind==='managed'||source.kind==='library'||source.kind==='document')return [{...reference,referenceId:sbId(),source}]
    const cellId=cellMap.get(source.cellId)??source.cellId
    if(!this.db.prepare('SELECT id FROM storyboard_cells WHERE id=? AND book_id=?').get(cellId,bookId))return []
    return [{...reference,referenceId:sbId(),source:source.kind==='storyboard_context'?{...source,cellId}:{...source,cellId,slotId:slotMap.get(source.slotId)??source.slotId}}]
   })})}
   this.db.prepare('UPDATE storyboard_cells SET value_json=?,current_value_version_id=?,value_revision=?,draft_json=?,draft_revision=?,revision=? WHERE id=?').run(sbJson(rewrite(c.value)),c.currentValueVersionId?versionMap.get(c.currentValueVersionId)??null:null,c.valueRevision,sbJson(draft),c.draftRevision,c.revision,id)
   this.retainDraftReferences(id,draft)
  }
  return slots
 }
 protected retainDraftReferences(ownerId:string,draft:StoryboardCell['draft']):void {
  for(const reference of draft.references??[]) {
    const source=reference.source
    if(source.kind==='managed'||source.kind==='library'||source.kind==='document')this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) SELECT 'storyboard',?,?,id FROM workbench_managed_content WHERE id=?").run(ownerId,'draft:'+reference.referenceId,source.contentId)
    if(source.kind==='document')this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) SELECT 'storyboard',?,?,id FROM workbench_managed_content WHERE id=?").run(ownerId,'draft:'+reference.referenceId+':text',source.textContentId)
  }
 }
 checkpoint(bookId:string,title:string):StoryboardCheckpoint { const doc=this.get(bookId,true),id=sbId(),createdAt=this.now(); this.db.prepare('INSERT INTO storyboard_checkpoints(id,book_id,title,sequence,document_json,created_at) VALUES(?,?,?,?,?,?)').run(id,bookId,title,doc.book.revision,sbJson(doc),createdAt); return {checkpointId:id,bookId,title,createdAt,sequence:doc.book.revision} }
 checkpoints(bookId:string):readonly StoryboardCheckpoint[] { this.book(bookId,true); return (this.db.prepare('SELECT * FROM storyboard_checkpoints WHERE book_id=? ORDER BY created_at DESC,id DESC LIMIT 200').all(bookId) as Row[]).map(r=>({checkpointId:String(r.id),bookId,title:String(r.title),createdAt:String(r.created_at),sequence:Number(r.sequence)})) }
 createCheckpoint(input:StoryboardStoreCalls['createStoryboardCheckpoint']['input']):StoryboardCheckpoint { storyboardRecord(input,['commandId','bookId','title']); storyboardIdentity(input.bookId); storyboardText(input.title,256); return this.receipt(storyboardIdentity(input.commandId),{kind:'checkpoint',...input},()=>this.checkpoint(input.bookId,input.title)) }
 preferences(input:StoryboardStoreCalls['getStoryboardViewPreferences']['input']):StoryboardStoreCalls['getStoryboardViewPreferences']['result'] {
  storyboardRecord(input,['bookId','hostId']); this.book(input.bookId); const row=this.db.prepare('SELECT preferences_json FROM storyboard_view_preferences WHERE book_id=? AND host_id=?').get(input.bookId,storyboardIdentity(input.hostId))
  return row?sbParse(row.preferences_json):input.hostId.startsWith('canvas:')?storyboardCreativeView(this.get(input.bookId).columns,undefined,'canvas'):{columns:this.get(input.bookId).columns.map(c=>({columnId:c.columnId,width:180,hidden:false})),rowHeight:'compact',search:'',sort:'manual'}
 }
 savePreferences(input:StoryboardStoreCalls['saveStoryboardViewPreferences']['input']):void {
  storyboardRecord(input,['bookId','hostId','preferences']); this.book(input.bookId); const p=parseStoryboardViewPreferences(input.preferences)
  if(new Set(p.columns.map(c=>c.columnId)).size!==p.columns.length) return sbFail('storyboard_input_invalid','Display columns must be unique.')
  for(const c of p.columns) this.requireColumn(c.columnId,input.bookId,true)
  for(const rowId of Object.keys(p.rowHeights??{}))this.requireRow(rowId,input.bookId,true)
  const previous=p.rowHeights===undefined?this.preferences({bookId:input.bookId,hostId:input.hostId}):undefined
  const saved=p.rowHeights===undefined&&previous?.rowHeights?{...p,rowHeights:previous.rowHeights}:p
  this.db.prepare('INSERT INTO storyboard_view_preferences(book_id,host_id,preferences_json) VALUES(?,?,?) ON CONFLICT(book_id,host_id) DO UPDATE SET preferences_json=excluded.preferences_json').run(input.bookId,storyboardIdentity(input.hostId),sbJson(saved))
 }
 commandReplay(commandId:string,input:unknown):StoryboardCommandReceipt|undefined {
  storyboardIdentity(commandId); const r=this.db.prepare('SELECT fingerprint,receipt_json FROM storyboard_commands WHERE command_id=?').get(commandId)
  if(r) { if(r.fingerprint!==storyboardFingerprint(input)) return sbFail('storyboard_command_conflict','This command identity has different input.'); return sbParse(r.receipt_json) }
  if(this.db.prepare('SELECT operation_id FROM workbench_mutation_receipts WHERE operation_id=?').get(commandId)) return sbFail('storyboard_command_conflict','This command identity was already used.')
  return undefined
 }
 finish(commandId:string,bookId:string,request:unknown,patches:Patch[],structureChanged:boolean,effective:boolean,defaultChanges?:StoryboardCommandReceipt['event']['defaultChanges'],acceptedRequest?:Readonly<Record<string,unknown>>):StoryboardCommandReceipt {
  this.db.prepare('UPDATE storyboard_books SET revision=revision+1,structure_revision=structure_revision+?,updated_at=? WHERE id=?').run(structureChanged?1:0,this.now(),bookId)
  const sequence=this.book(bookId,true).revision, changedRowIds=new Set<string>(),changedColumnIds=new Set<string>(),changedCellIds=new Set<string>()
  for(const patch of patches) { if(patch.table==='storyboard_rows') changedRowIds.add(patch.id); if(patch.table==='storyboard_columns') changedColumnIds.add(patch.id); if(patch.table==='storyboard_cells') { changedCellIds.add(patch.id); const c=this.raw('storyboard_cells',patch.id); changedRowIds.add(String(c.row_id)); changedColumnIds.add(String(c.column_id)) } }
  const receipt:StoryboardCommandReceipt={commandId,bookId,sequence,event:{bookId,sequence,operationId:commandId,changedRowIds:[...changedRowIds],changedColumnIds:[...changedColumnIds],changedCellIds:[...changedCellIds],structureChanged,effectiveInputsMayHaveChanged:effective,...(defaultChanges?{defaultChanges}:{})}}
  // Keep the existing replay fingerprint. The accepted media request contains
  // Main-assigned version and CAS fields omitted from its replay wrapper;
  // retain them in this same native command for later read-only provenance.
  const storedRequest=acceptedRequest?{...(request as Record<string,unknown>),acceptedRequest,acceptedRequestFingerprint:storyboardFingerprint(acceptedRequest)}:request
  this.db.prepare('INSERT INTO storyboard_commands(command_id,book_id,fingerprint,request_json,patches_json,receipt_json,created_at) VALUES(?,?,?,?,?,?,?)').run(commandId,bookId,storyboardFingerprint(request),sbJson(storedRequest),sbJson(this.mergePatches(patches)),sbJson(receipt),this.now())
  return receipt
 }
 private mergePatches(patches:Patch[]):Patch[] { const merged=new Map<string,Patch>(); for(const p of patches){const key=p.table+':'+p.id,old=merged.get(key); if(!old) merged.set(key,{...p,before:{...p.before},after:{...p.after}}); else { for(const [k,v] of Object.entries(p.before)) if(!(k in old.before)) old.before[k]=v; Object.assign(old.after,p.after) }} return [...merged.values()] }
 receipt<T>(commandId:string,request:unknown,change:()=>T):T {
  const r=this.db.prepare('SELECT fingerprint,result_json FROM workbench_mutation_receipts WHERE operation_id=?').get(commandId)
  if(r){ if(r.fingerprint!==storyboardFingerprint(request)) return sbFail('storyboard_command_conflict','This command identity has different input.'); return sbParse(r.result_json) }
  if(this.db.prepare('SELECT command_id FROM storyboard_commands WHERE command_id=?').get(commandId)) return sbFail('storyboard_command_conflict','This command identity was already used.')
  const result=change(); this.db.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(commandId,storyboardFingerprint(request),sbJson(result),this.now()); return result
 }
}
