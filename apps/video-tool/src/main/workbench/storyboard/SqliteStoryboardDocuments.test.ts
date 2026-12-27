import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateGenerationDatabase, GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import type { StoryboardCommandEnvelope, StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { STORYBOARD_COLUMN_CATEGORIES, storyboardColumnCategory } from '../../../shared/workbench/storyboardColumnCategories'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { storyboardMentionMarker } from '../../../shared/workbench/storyboardMentions'
const close:DatabaseSync[]=[]
afterEach(()=>{for(const db of close.splice(0)) db.close()})
const now=()=> '2026-10-16T00:00:00.000Z'
function fixture(version=19) {
 const db=new DatabaseSync(':memory:');close.push(db);db.exec('PRAGMA foreign_keys=ON')
 const plan=createGenerationDatabaseMigrationPlan({applicationId:GENERATION_DATABASE_APPLICATION_ID,initialChecksum:GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,initialSql:GENERATION_DATABASE_SCHEMA_V1_SQL,version})
 migrateGenerationDatabaseLifecycle(db,plan,now())
 const call=<K extends WorkbenchStoreMethod>(type:K,input:WorkbenchStoreCalls[K]['input']):WorkbenchStoreCalls[K]['result']=>{
  db.exec('BEGIN IMMEDIATE');try { const value=dispatchWorkbench(db,now,{type,input} as never);db.exec('COMMIT');return value as WorkbenchStoreCalls[K]['result'] }catch(e){db.exec('ROLLBACK');throw e}
 }
 const create=(commandId='create'):StoryboardDocument=>call('createStoryboardBook',{commandId,title:'分镜本'})
 return {db,call,create}
}
const address=(c: {bookId:string;rowId:string;columnId:string;cellId:string})=>({bookId:c.bookId,rowId:c.rowId,columnId:c.columnId,cellId:c.cellId})
function textCell(doc:StoryboardDocument) { const column=doc.columns.find(c=>c.kind==='text')!;return doc.cells.find(c=>c.columnId===column.columnId)! }
function command(doc:StoryboardDocument,id:string,operation:StoryboardCommandEnvelope['operation'],guard:StoryboardCommandEnvelope['guard']):StoryboardCommandEnvelope { return {commandId:id,clientId:'test',bookId:doc.book.bookId,operation,guard} }

describe('Storyboard normalized transactional documents',()=>{
 it.each([false,true])('repairs the historical default order and labels while keeping the same cells (already extended: %s)',alreadyExtended=>{
  const f=fixture(),d=f.create(),bookId=d.book.bookId
  const old=['storyboard_visual_reference','storyboard_visual_prompt','camera_motion','subject_reference','sound_description','audio_reference','aspect_ratio','resolution','duration']
  const roles=[...old,...STORYBOARD_COLUMN_CATEGORIES.filter(category=>!old.includes(category))]
  const byRole=new Map(d.columns.map(column=>[storyboardColumnCategory(column)!,column.columnId]))
  const legacyTitles:Record<string,string>={storyboard_visual_reference:'分镜画面',storyboard_visual_prompt:'画面描述',subject_reference:'画面主体'}
  for(const column of d.columns){
   const role=storyboardColumnCategory(column)!
   f.db.prepare('UPDATE storyboard_columns SET order_key=?,title=?,deleted_at=? WHERE id=?').run(roles.indexOf(role),legacyTitles[role]??column.title,!alreadyExtended&&!old.includes(role)?'old':null,column.columnId)
  }
  const original=alreadyExtended?roles:old
  const columns=original.map(role=>({columnId:byRole.get(role as typeof STORYBOARD_COLUMN_CATEGORIES[number])!,width:254,hidden:role==='audio_reference'}))
  const hostId='storyboard-main'
  f.db.prepare('UPDATE storyboard_view_preferences SET preferences_json=? WHERE book_id=? AND host_id=?').run(JSON.stringify({columns,rowHeight:'media',sort:'manual',search:'needle'}),bookId,hostId)
  const saved=f.call('getStoryboardBook',{bookId})
  expect(saved.columns.map(storyboardColumnCategory)).toEqual(STORYBOARD_COLUMN_CATEGORIES)
  expect(saved.columns.map(column=>column.title)).toEqual(d.columns.map(column=>column.title))
  expect(saved.cells.map(cell=>cell.cellId)).toEqual(expect.arrayContaining(d.cells.filter(cell=>columns.some(item=>item.columnId===cell.columnId)).map(cell=>cell.cellId)))
  const view=f.call('getStoryboardViewPreferences',{bookId,hostId})
  expect(view.search).toBe('needle')
  expect(view.columns.map(item=>item.columnId)).toEqual(saved.columns.map(column=>column.columnId))
  expect(view.columns[11]).toEqual({columnId:byRole.get('audio_reference'),width:254,hidden:true})
  expect(f.call('getStoryboardBook',{bookId})).toEqual(saved)
 })
 it('upgrades nine-column books atomically once and preserves user bindings, adopted versions, preferences and historical parameters',()=>{
  const f=fixture(),d=f.create(),bookId=d.book.bookId
  expect(d.rows.map(row=>row.shotNumber)).toEqual(['01'])
  expect(d.columns.map(storyboardColumnCategory)).toEqual(STORYBOARD_COLUMN_CATEGORIES)
  expect(d.cells.every(cell=>cell.value.kind==='empty')).toBe(true)
  const original=d.columns.filter(c=>['duration','storyboard_visual_prompt','storyboard_visual_reference','camera_motion','subject_reference','sound_description','audio_reference','aspect_ratio','resolution'].includes(storyboardColumnCategory(c)!))
  const visual=textCell(d),resolution=d.cells.find(cell=>d.columns.some(c=>c.columnId===cell.columnId&&storyboardColumnCategory(c)==='resolution'))!
  f.call('applyStoryboardCommand',command(d,'visual',{kind:'setCellValue',cellId:visual.cellId,value:{kind:'text',text:'旧稿内容'}},{cells:[{cellId:visual.cellId,expectedValueRevision:0}]}))
  const versions=f.call('listStoryboardCellVersions',address(visual))
  f.db.prepare("UPDATE storyboard_columns SET binding_json=json_set(binding_json,'$.role','visual'),title='用户改名' WHERE id=?").run(visual.columnId)
  f.db.prepare('UPDATE storyboard_cells SET value_json=? WHERE id=?').run(JSON.stringify({kind:'scalar',value:'1080P'}),resolution.cellId)
  for(const column of d.columns.filter(c=>!original.includes(c)))f.db.prepare("UPDATE storyboard_columns SET deleted_at='old' WHERE id=?").run(column.columnId)
  const columns=original.reverse().map(c=>({columnId:c.columnId,width:301,hidden:c.columnId===visual.columnId}))
  f.db.prepare("UPDATE storyboard_view_preferences SET preferences_json=? WHERE book_id=? AND host_id='storyboard-main'").run(JSON.stringify({columns,rowHeight:'media',sort:'manual',search:''}),bookId)
  f.db.exec("CREATE TRIGGER interrupt_upgrade BEFORE INSERT ON storyboard_columns WHEN NEW.title='场景提示词' BEGIN SELECT RAISE(ABORT,'interrupt'); END;")
  const failed=f.call('getStoryboardBook',{bookId})
  expect(failed.migrationDiagnostic?.code).toBe('storyboard_column_migration_failed')
  expect(failed.columns).toHaveLength(9)
  expect(failed.book.structureRevision).toBe(1)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cells').get()?.n).toBe(17)
  f.db.exec('DROP TRIGGER interrupt_upgrade')
  const saved=f.call('getStoryboardBook',{bookId})
  expect(saved.migrationDiagnostic).toBeUndefined()
  expect(saved.book.structureRevision).toBe(2)
  expect(saved.cells).toHaveLength(17)
  expect(new Set(saved.columns.map(storyboardColumnCategory))).toEqual(new Set(STORYBOARD_COLUMN_CATEGORIES))
  expect(saved.columns.find(c=>c.columnId===visual.columnId)?.title).toBe('用户改名')
  expect(saved.cells.find(c=>c.cellId===visual.cellId)?.value).toEqual({kind:'text',text:'旧稿内容'})
  expect(saved.cells.find(c=>c.cellId===resolution.cellId)?.value).toEqual({kind:'scalar',value:'1080P'})
  expect(f.call('listStoryboardCellVersions',address(visual))).toEqual(versions)
  expect(f.call('getStoryboardBook',{bookId})).toEqual(saved)
  const view=f.call('getStoryboardViewPreferences',{bookId,hostId:'storyboard-main'})
  expect(view.columns.slice(0,9)).toEqual(columns)
  expect(view.columns).toHaveLength(17)
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
 })
 it('requires a video prompt to be generated or adopted before manual edits and rejects a mixed first paste atomically',()=>{
  const f=fixture(),d=f.create(),visual=textCell(d)
  const cell=d.cells.find(cell=>d.columns.some(c=>c.columnId===cell.columnId&&storyboardColumnCategory(c)==='storyboard_video_prompt'))!
  const cellId=cell.cellId,value={kind:'text' as const,text:'手改'}
  const guard={cells:[{cellId,expectedValueRevision:0},{cellId:visual.cellId,expectedValueRevision:0}]}
  expect(()=>f.call('applyStoryboardCommand',command(d,'manual',{kind:'setCellValue',cellId,value},guard))).toThrowError(expect.objectContaining({code:'storyboard_generation_required'}))
  expect(()=>f.call('applyStoryboardCommand',command(d,'batch',{kind:'batchSetValues',values:[{cellId:visual.cellId,value},{cellId,value}]},guard))).toThrowError(expect.objectContaining({code:'storyboard_generation_required'}))
  expect(f.call('getStoryboardCell',{target:address(visual)})).toEqual(visual)
  new SqliteStoryboardDocuments(f.db,now).putVersion({versionId:'candidate',origin:'generation',cellId,text:'生成',createdAt:now()})
  f.call('applyStoryboardCommand',command(d,'adopt',{kind:'adoptCellVersion',cellId,versionId:'candidate'},guard))
  f.call('applyStoryboardCommand',command(d,'edit',{kind:'setCellValue',cellId,value},{cells:[{cellId,expectedValueRevision:1}]}))
  expect(f.call('getStoryboardCell',{target:address(cell)})).toMatchObject({value,valueRevision:2})
  expect(f.call('listStoryboardCellVersions',address(cell))).toEqual(expect.arrayContaining([expect.objectContaining({versionId:'candidate',text:'生成'})]))
 })
 it('rejects a new invalid text budget without changing the persisted draft or revisions',()=>{
  const f=fixture(),d=f.create(),c=textCell(d)
  expect(()=>f.call('applyStoryboardCommand',command(d,'invalid-text-budget',{kind:'saveCellDraft',cellId:c.cellId,draft:{...emptyStoryboardDraft(),parameters:{maxTokens:128000}}},{cells:[{cellId:c.cellId,expectedDraftRevision:0}]}))).toThrowError(expect.objectContaining({code:'storyboard_parameter_invalid'}))
  expect(f.call('getStoryboardCell',{target:address(c)})).toEqual(c)
 })
 it.each([
  {maxTokens:-1},{maxTokens:0},{maxTokens:1.5},{maxTokens:NaN},{maxTokens:Infinity},{maxTokens:32769},{maxTokens:128000},{maxTokens:'4096'},{maxTokens:null},
  {temperature:-0.1},{temperature:2.1},{temperature:NaN},{temperature:Infinity},{temperature:'0.4'},{temperature:null},
 ])('rejects illegal newly saved parameters in cell and column drafts atomically: %j',parameters=>{
  const f=fixture(),d=f.create(),c=textCell(d),draft={...emptyStoryboardDraft(),parameters} as never
  for(const [index,operation] of [{kind:'saveCellDraft',cellId:c.cellId,draft},{kind:'setColumnGenerationDefaults',columnId:c.columnId,draft}].entries()) {
   expect(()=>f.call('applyStoryboardCommand',command(d,'invalid-'+index,operation as never,index===0?{cells:[{cellId:c.cellId,expectedDraftRevision:0}]}:{defaultsRevision:1}))).toThrow()
   expect(f.call('getStoryboardCell',{target:address(c)})).toEqual(c)
   expect(f.call('getStoryboardBook',{bookId:d.book.bookId}).book).toEqual(d.book)
  }
 })
 it('retains an unchanged historical 128000 preference while rejecting new illegal changes and accepting legal boundaries',()=>{
  const f=fixture(),d=f.create(),c=textCell(d),legacy={...emptyStoryboardDraft(),parameters:{maxTokens:128000,temperature:0.4}}
  f.db.prepare('UPDATE storyboard_cells SET draft_json=? WHERE id=?').run(JSON.stringify(legacy),c.cellId)
  f.call('applyStoryboardCommand',command(d,'keep-legacy',{kind:'saveCellDraft',cellId:c.cellId,draft:{...legacy,prompt:'Edit only the prompt'}},{cells:[{cellId:c.cellId,expectedDraftRevision:0}]}))
  let saved=f.call('getStoryboardCell',{target:address(c)})
  expect(saved.draft.parameters).toEqual(legacy.parameters)
  expect(()=>f.call('applyStoryboardCommand',command(d,'different-illegal',{kind:'saveCellDraft',cellId:c.cellId,draft:{...saved.draft,parameters:{maxTokens:128001}}},{cells:[{cellId:c.cellId,expectedDraftRevision:saved.draftRevision}]}))).toThrowError(expect.objectContaining({code:'storyboard_parameter_invalid'}))
  for(const [index,parameters] of [{maxTokens:1,temperature:0},{maxTokens:32768,temperature:2}].entries()) {
   f.call('applyStoryboardCommand',command(d,'legal-boundary-'+index,{kind:'saveCellDraft',cellId:c.cellId,draft:{...saved.draft,parameters}},{cells:[{cellId:c.cellId,expectedDraftRevision:saved.draftRevision}]}))
   saved=f.call('getStoryboardCell',{target:address(c)});expect(saved.draft.parameters).toEqual(parameters)
  }
 })
 it.each(['rows','book'] as const)('remaps stable mentions in copied %s values, drafts and immutable history',mode=>{
  const f=fixture(),d=f.create(),c=textCell(d),image=d.cells.find(c=>d.columns.find(col=>col.columnId===c.columnId)?.kind==='image')!
  const slot={slotId:'stable-slot',role:'reference_image' as const,order:0,includedInVideoInput:true}
  f.call('applyStoryboardCommand',command(d,'image',{kind:'setCellValue',cellId:image.cellId,value:{kind:'media',slots:[slot]}},{cells:[{cellId:image.cellId,expectedValueRevision:0}]}))
  const marker=storyboardMentionMarker(slot.slotId),text='Follow '+marker+' literal 图片1'
  f.call('applyStoryboardCommand',command(d,'prompt',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text}},{cells:[{cellId:c.cellId,expectedValueRevision:0}]}))
  f.call('applyStoryboardCommand',command(d,'draft',{kind:'saveCellDraft',cellId:c.cellId,draft:{...emptyStoryboardDraft(),prompt:text}},{cells:[{cellId:c.cellId,expectedDraftRevision:0}]}))
  f.call('applyStoryboardCommand',command(d,'global',{kind:'setDefaults',defaults:d.book.defaults,globalContext:text},{defaultsRevision:1}))
  let copied:StoryboardDocument
  if(mode==='book') copied=f.call('duplicateStoryboardBook',{commandId:'copy',bookId:d.book.bookId,title:'copy'})
  else {f.call('applyStoryboardCommand',command(d,'copy',{kind:'copyRows',rowIds:[d.rows[0]!.rowId]},{structureRevision:1}));copied=f.call('getStoryboardBook',{bookId:d.book.bookId})}
  const row=copied.rows.find(row=>row.rowId!==d.rows[0]!.rowId)!,cells=copied.cells.filter(c=>c.rowId===row.rowId)
  const copiedImage=cells.find(c=>c.value.kind==='media')!,newSlot=copiedImage.value.kind==='media'?copiedImage.value.slots[0]!.slotId:''
  expect(newSlot).not.toBe(slot.slotId)
  const prompt=cells.find(c=>copied.columns.find(col=>col.columnId===c.columnId)?.kind==='text')!,expected='Follow '+storyboardMentionMarker(newSlot)+' literal 图片1'
  expect(prompt.value).toEqual({kind:'text',text:expected});expect(prompt.draft.prompt).toBe(expected)
  expect(f.call('listStoryboardCellVersions',address(prompt)).some(v=>v.value?.kind==='text'&&v.value.text===expected)).toBe(true)
  if(mode==='book') expect(copied.book.globalContext).toBe(expected)
  expect(f.call('getStoryboardCell',{target:address(c)}).value).toEqual({kind:'text',text})
 })

 it('stores column generation defaults with monotonic guards and reversible history',()=>{
  const f=fixture(),d=f.create(),column=d.columns.find(c=>c.kind==='text')!
  const draft={...emptyStoryboardDraft(),modelConfigId:'model',parameters:{temperature:0}}
  const edit=command(d,'column-default',{kind:'setColumnGenerationDefaults',columnId:column.columnId,draft},{defaultsRevision:1})
  f.call('applyStoryboardCommand',edit)
  const saved=f.call('getStoryboardBook',{bookId:d.book.bookId})
  expect(saved.book.defaultsRevision).toBe(2);expect(saved.columns.find(c=>c.columnId===column.columnId)?.generationDefaults).toEqual(draft)
  expect(()=>f.call('applyStoryboardCommand',{...edit,commandId:'stale-column-default'})).toThrowError(expect.objectContaining({code:'storyboard_revision_conflict'}))
  f.call('undoStoryboardCommand',{commandId:'undo-column-default',bookId:d.book.bookId,targetCommandId:edit.commandId})
  const undone=f.call('getStoryboardBook',{bookId:d.book.bookId})
  expect(undone.columns.find(c=>c.columnId===column.columnId)?.generationDefaults).toEqual(emptyStoryboardDraft())
  expect(undone.book.defaultsRevision).toBeGreaterThan(2)
 })

 it('SB03 creates independent books, upgrades empty schema and replays without generating a workflow',()=>{
  const f=fixture(),a=f.create();expect(f.create()).toEqual(a);expect(a.cells.length).toBe(a.columns.length)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM workflows').get()?.n).toBe(0)
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(()=>f.call('createStoryboardBook',{commandId:'create',title:'different'})).toThrowError(expect.objectContaining({code:'storyboard_command_conflict'}))
  expect(f.call('listStoryboardBooks',{search:'分镜'}).total).toBe(1)
 })
 it('SB04/05 unrelated cell and draft edits use per-entity guards, exact replay and immutable versions',()=>{
  const f=fixture(),d=f.create(),c=textCell(d),other=d.cells.find(item=>d.columns.find(column=>column.columnId===item.columnId)?.binding.kind==='parameter')!
  const edit=command(d,'edit',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'第一镜'}},{cells:[{cellId:c.cellId,expectedValueRevision:0}]})
  const result=f.call('applyStoryboardCommand',edit);expect(f.call('applyStoryboardCommand',edit)).toEqual(result)
  f.call('applyStoryboardCommand',command(d,'draft',{kind:'saveCellDraft',cellId:c.cellId,draft:{...emptyStoryboardDraft(),prompt:'重写'}},{cells:[{cellId:c.cellId,expectedDraftRevision:0}]}))
  f.call('applyStoryboardCommand',command(d,'unrelated',{kind:'setCellValue',cellId:other.cellId,value:{kind:'inherited',value:{mode:'inherit'}}},{cells:[{cellId:other.cellId,expectedValueRevision:0}]}))
  expect(()=>f.call('applyStoryboardCommand',{...edit,commandId:'stale'})).toThrowError(expect.objectContaining({code:'storyboard_revision_conflict'}))
  const stored=f.call('getStoryboardCell',{target:address(c)});expect(stored.valueRevision).toBe(1);expect(stored.draftRevision).toBe(1);expect(stored.draft.prompt).toBe('重写')
  expect(f.call('listStoryboardCellVersions',address(c))).toHaveLength(1)
  expect(()=>f.db.prepare("UPDATE storyboard_cell_versions SET origin='restore'").run()).toThrow('storyboard_version_immutable')
 })
 it('SB06 rejects invalid batches atomically and runtime payload injection',()=>{
  const f=fixture(),d=f.create(),c=textCell(d),other=d.cells.find(item=>item.cellId!==c.cellId)!
  expect(()=>f.call('applyStoryboardCommand',command(d,'batch',{kind:'batchSetValues',values:[{cellId:c.cellId,value:{kind:'text',text:'must rollback'}},{cellId:other.cellId,value:{kind:'text',text:'illegal model'}}]},{cells:[{cellId:c.cellId,expectedValueRevision:0},{cellId:other.cellId,expectedValueRevision:0}]}))).toThrow()
  expect(f.call('getStoryboardCell',{target:address(c)}).value).toEqual({kind:'empty'})
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cell_versions').get()?.n).toBe(0)
  expect(()=>f.call('applyStoryboardCommand',{...command(d,'inject',{kind:'renameBook',title:'x'},{}),path:'C:/private'} as never)).toThrow()
 })
 it('SB09 keeps view preferences outside semantic revisions and invalidates stale windows',()=>{
  const f=fixture(),d=f.create(),c=textCell(d)
  f.call('saveStoryboardViewPreferences',{bookId:d.book.bookId,hostId:'main',preferences:{columns:d.columns.map(c=>({columnId:c.columnId,width:200,hidden:true})),rowHeight:'media',search:'only view',sort:'shot_descending'}})
  expect(f.call('getStoryboardBook',{bookId:d.book.bookId}).book.revision).toBe(d.book.revision)
  f.call('applyStoryboardCommand',command(d,'edit',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'changed'}},{cells:[{cellId:c.cellId,expectedValueRevision:0}]}))
  expect(()=>f.call('getStoryboardSheetWindow',{bookId:d.book.bookId,offset:0,limit:1,sequence:d.book.revision})).toThrowError(expect.objectContaining({code:'storyboard_window_stale'}))
  const window=f.call('getStoryboardSheetWindow',{bookId:d.book.bookId,offset:1,limit:1});expect(window.rows).toEqual([]);expect(window.cells).toEqual([]);expect(window.columns).toHaveLength(d.columns.length)
 })
 it('SB19/40 undo and redo preserve unrelated values and reject conflicting touched fields',()=>{
  const f=fixture(),d=f.create(),c=textCell(d),other=d.cells.find(item=>d.columns.some(column=>column.columnId===item.columnId&&column.binding.kind==='parameter'&&column.binding.parameterKey==='aspectRatio'))!
  f.call('applyStoryboardCommand',command(d,'edit',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'one'}},{cells:[{cellId:c.cellId,expectedValueRevision:0}]}))
  f.call('applyStoryboardCommand',command(d,'other',{kind:'setCellValue',cellId:other.cellId,value:{kind:'inherited',value:{mode:'value',value:'16:9'}}},{cells:[{cellId:other.cellId,expectedValueRevision:0}]}))
  f.call('undoStoryboardCommand',{commandId:'undo',bookId:d.book.bookId,targetCommandId:'edit'})
  expect(f.call('getStoryboardCell',{target:address(c)}).value).toEqual({kind:'empty'})
  f.call('redoStoryboardCommand',{commandId:'redo',bookId:d.book.bookId,targetCommandId:'edit'})
  const after=f.call('getStoryboardCell',{target:address(c)});expect(after.value).toEqual({kind:'text',text:'one'});expect(after.valueRevision).toBe(3)
  f.call('applyStoryboardCommand',command(d,'new-edit',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'two'}},{cells:[{cellId:c.cellId,expectedValueRevision:3}]}))
  expect(()=>f.call('undoStoryboardCommand',{commandId:'undo-stale',bookId:d.book.bookId,targetCommandId:'edit'})).toThrowError(expect.objectContaining({code:'storyboard_undo_conflict'}))
  expect(f.call('getStoryboardCell',{target:address(other)}).value).toEqual({kind:'inherited',value:{mode:'value',value:'16:9'}})
 })
 it('SB42/43 copies identity, restores checkpoints monotonically and retains media through trash',()=>{
  const f=fixture(),d=f.create(),c=textCell(d)
  f.call('applyStoryboardCommand',command(d,'edit',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'original'}},{cells:[{cellId:c.cellId,expectedValueRevision:0}]}))
  const cp=f.call('createStoryboardCheckpoint',{commandId:'checkpoint',bookId:d.book.bookId,title:'v1'})
  f.call('applyStoryboardCommand',command(d,'edit2',{kind:'setCellValue',cellId:c.cellId,value:{kind:'text',text:'next'}},{cells:[{cellId:c.cellId,expectedValueRevision:1}]}))
  const before=f.call('getStoryboardBook',{bookId:d.book.bookId})
  f.call('restoreStoryboardCheckpoint',{commandId:'restore-cp',bookId:d.book.bookId,checkpointId:cp.checkpointId,expectedRevision:before.book.revision})
  expect(f.call('getStoryboardCell',{target:address(c)})).toMatchObject({value:{kind:'text',text:'original'},valueRevision:3})
  const copy=f.call('duplicateStoryboardBook',{commandId:'copy',bookId:d.book.bookId,title:'copy'})
  expect(copy.book.bookId).not.toBe(d.book.bookId);expect(copy.rows[0]?.rowId).not.toBe(d.rows[0]?.rowId);expect(textCell(copy).value).toEqual({kind:'text',text:'original'})
  const current=f.call('getStoryboardBook',{bookId:d.book.bookId}).book
  const trashed=f.call('trashStoryboardBook',{commandId:'trash',bookId:current.bookId,expectedRevision:current.revision,restore:false})
  expect(f.call('listStoryboardBooks',{trash:true}).total).toBe(1)
  expect(f.call('listStoryboardCellVersions',address(c)).length).toBeGreaterThan(2)
  expect(f.call('trashStoryboardBook',{commandId:'untrash',bookId:current.bookId,expectedRevision:trashed.revision,restore:true}).bookId).toBe(current.bookId)
 })
 it('enforces parameter uniqueness, ownership and complete structural reorder',()=>{
  const f=fixture(),d=f.create(),other=f.create('other'),c=textCell(d)
  expect(()=>f.call('applyStoryboardCommand',command(d,'duplicate-key',{kind:'insertColumn',column:{title:'duplicate',kind:'parameter',binding:{kind:'parameter',parameterKey:'aspectRatio'},options:[]}},{structureRevision:1}))).toThrowError(expect.objectContaining({code:'storyboard_parameter_duplicate'}))
  expect(()=>f.call('getStoryboardCell',{target:{...address(c),bookId:other.book.bookId}})).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
  expect(()=>f.call('applyStoryboardCommand',command(d,'bad-order',{kind:'moveRows',rowIds:[]},{structureRevision:1}))).toThrow()
 })
 it('protects newly inserted rows from destructive undo after editing a descendant and restores column changes visibly',()=>{
  const f=fixture(),d=f.create()
  f.call('applyStoryboardCommand',command(d,'insert',{kind:'insertRows',count:1},{structureRevision:1}))
  const inserted=f.call('getStoryboardBook',{bookId:d.book.bookId}),row=inserted.rows[1]!,column=inserted.columns.find(c=>c.kind==='text')!,cell=inserted.cells.find(c=>c.rowId===row.rowId&&c.columnId===column.columnId)!
  f.call('applyStoryboardCommand',command(d,'edit-new',{kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'do not hide'}},{cells:[{cellId:cell.cellId,expectedValueRevision:0}]}))
  expect(()=>f.call('undoStoryboardCommand',{commandId:'unsafe-undo',bookId:d.book.bookId,targetCommandId:'insert'})).toThrowError(expect.objectContaining({code:'storyboard_undo_conflict'}))
  f.call('applyStoryboardCommand',command(d,'column',{kind:'updateColumn',columnId:column.columnId,column:{title:'New title',kind:column.kind,binding:column.binding,options:column.options},preserveIncompatible:false},{structureRevision:2}))
  f.call('undoStoryboardCommand',{commandId:'column-undo',bookId:d.book.bookId,targetCommandId:'column'})
  expect(f.call('getStoryboardBook',{bookId:d.book.bookId}).columns.find(c=>c.columnId===column.columnId)?.title).toBe(column.title)
 })
 it('SB47 upgrades existing Chat/Canvas scopes without FK damage and rolls back failed migration',()=>{
  const f=fixture(18)
  f.db.exec("INSERT INTO workflows(id,created_at,updated_at) VALUES('chat-scope','t','t'),('canvas-scope','t','t'); INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,created_at) VALUES('chat-scope','chat','chat','t'),('canvas-scope','canvas','canvas','t'); INSERT INTO chat_audio_drafts(workspace_item_id,execution_scope_id,draft_json,updated_at) VALUES('chat','chat-scope','{}','t')")
  migrateGenerationDatabase(f.db)
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(f.db.prepare("SELECT workspace_item_id,book_id FROM generation_execution_scopes WHERE id='chat-scope'").get()).toMatchObject({workspace_item_id:'chat',book_id:null})
  expect(()=>f.db.prepare("INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,book_id,created_at) VALUES('bad','storyboard','pretend-workspace','book','t')").run()).toThrow()
  const g=fixture(18),plan=createGenerationDatabaseMigrationPlan({applicationId:GENERATION_DATABASE_APPLICATION_ID,initialChecksum:GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,initialSql:GENERATION_DATABASE_SCHEMA_V1_SQL,version:19})
  const broken={...plan,migrations:plan.migrations.map(m=>m.version===19?{...m,sql:m.sql+'\nSELECT missing_migration_function();'}:m)}
  expect(()=>migrateGenerationDatabaseLifecycle(g.db,broken,now())).toThrow()
  expect(g.db.prepare('PRAGMA user_version').get()?.user_version).toBe(18);expect(g.db.prepare('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1)
  expect(g.db.prepare("SELECT name FROM sqlite_master WHERE name='storyboard_books'").get()).toBeUndefined()
 })
})
