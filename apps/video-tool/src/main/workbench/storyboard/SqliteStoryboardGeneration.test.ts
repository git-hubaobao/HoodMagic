import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach,describe,expect,it } from 'vitest'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { migrateGenerationDatabase } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { SqliteStoryboardGeneration } from './SqliteStoryboardGeneration'
import { SqliteChatAudioCatalog } from '../chatAudio/SqliteChatAudioCatalog'
import { SqliteStoryboardHistory } from './SqliteStoryboardHistory'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import type { StoryboardCellAddress,StoryboardCellVersion } from '../../../shared/workbench/storyboardContracts'
const databases:DatabaseSync[]=[];afterEach(()=>{for(const db of databases.splice(0))db.close()})
const now=()=> '2026-10-16T00:00:00.000Z'
function fixture(historical=false, initialText?:string, columnKind:'text'|'motion'='text',resultPlacement?:'cell'|'history') {
 const db=new DatabaseSync(':memory:');databases.push(db);db.exec('PRAGMA foreign_keys=ON');migrateGenerationDatabase(db)
 const store=new SqliteStoryboardGeneration(db,now),history=new SqliteStoryboardHistory(db,now),doc=store.create({commandId:'book',title:'test'}),column=doc.columns.find(c=>c.kind===columnKind)!,cell=doc.cells.find(c=>c.columnId===column.columnId)!
 const target:StoryboardCellAddress={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
 const inputSnapshot={version:1,prompt:'draft'},configurationSnapshot={version:1,modelConfigId:'local-model'},frozenInput={mediaKind:'text',inputSnapshot,configurationSnapshot,contextToken:'context-token',...(resultPlacement?{resultPlacement}:{}),...(historical?{historySource:{sourceVersionId:'historical-version',sourceRunId:'historical-run'}}:{})}
 if(initialText!==undefined) history.apply({commandId:'initial',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:target.cellId,value:columnKind==='motion'?{kind:'motion',text:initialText,slots:[]}:{kind:'text',text:initialText}}})
 const request={commandId:'generation',target,expectedValueRevision:initialText===undefined?0:1,expectedDraftRevision:0,expectedContextToken:'context-token'}
 const prepare=()=>store.prepare({request,dependencyGuard:{structureRevision:1,defaultsRevision:1,cells:[{cellId:target.cellId,expectedValueRevision:request.expectedValueRevision,expectedDraftRevision:0}]},frozenInput,contentIds:[]})
 const accept=()=>{
  const prepared=prepare(),runId='run',scope=prepared.executionScopeId,owner={kind:'storyboard',...target}
  db.prepare("INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,owner_json) VALUES(?,?,?,'text','accepted',0,1,?,?,?,?, 'user',0,?,?,?)").run(runId,scope,target.cellId,request.commandId,'fingerprint',JSON.stringify(inputSnapshot),JSON.stringify(configurationSnapshot),now(),now(),JSON.stringify(owner))
  const run={id:runId,workflowId:scope,nodeId:target.cellId,mediaKind:'text',owner,commandId:request.commandId,inputSnapshot,configurationSnapshot,expectedNodeRevision:0} as unknown as GenerationRun
  new SqliteChatAudioCatalog(db,now).attachAcceptedRun(run)
  return run
 }
 const finish=(run:GenerationRun,text='generated')=>{
  db.prepare("UPDATE generation_runs SET status='succeeded',completed_at=?,updated_at=? WHERE id=?").run(now(),now(),run.id)
  db.prepare("INSERT INTO artifacts(id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,locator_value,content_identity,metadata_json,created_at) VALUES('artifact',?,?,?,'text','output',0,1,'available','inline_text',?,'text:fixture','{}',?)").run(run.workflowId,run.id,run.nodeId,text,now())
  return {versionId:'candidate',cellId:target.cellId,origin:'generation' as const,text,createdAt:now(),sourceRunId:run.id,sourceArtifactId:'artifact'}
 }
 const recover=(source:GenerationRun)=>{
  db.prepare("UPDATE generation_runs SET status='failed',completed_at=updated_at,error_json=? WHERE id=?").run(JSON.stringify({recoveryAvailable:true}),source.id)
  db.prepare("INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,retry_mode,retry_source_run_id,owner_json) SELECT 'recovered',workflow_id,node_id,media_kind,'accepted',0,2,'recover-command','recover-fingerprint',input_snapshot_json,configuration_snapshot_json,'recovery',expected_node_revision,accepted_at,updated_at,'same_snapshot',id,owner_json FROM generation_runs WHERE id=?").run(source.id)
  const run={...source,id:'recovered',commandId:'recover-command',submittedBy:'recovery',retryMode:'same_snapshot',retrySourceRunId:source.id} as GenerationRun
  store.attachAcceptedRun(run)
  return run
 }
 return {db,store,history,doc,target,request,prepare,accept,finish,recover}
}
describe('Storyboard immutable generation ownership and candidates',()=>{
 it('keeps an older unknown completion in history when a newer explicit command owns the same cell',()=>{
  const f=fixture(),run=f.accept()
  f.db.prepare("UPDATE generation_runs SET status='submission_unknown' WHERE id=?").run(run.id)
  f.store.update({commandId:'generation',target:f.target,runId:run.id,state:'submission_unknown'})
  const previous=f.store.getRecord({commandId:'generation',target:f.target})!
  f.store.prepare({request:{...f.request,commandId:'newer'},dependencyGuard:previous.dependencyGuard,frozenInput:previous.frozenInput,contentIds:[]})
  f.db.prepare("INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,owner_json) SELECT 'newer-run',workflow_id,node_id,media_kind,'accepted',0,2,'newer','newer-fingerprint',input_snapshot_json,configuration_snapshot_json,'user',expected_node_revision,accepted_at,updated_at,owner_json FROM generation_runs WHERE id=?").run(run.id)
  f.store.attachAcceptedRun({...run,id:'newer-run',commandId:'newer'})
  const candidate=f.finish(run),saved=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeUndefined()
  expect(saved.view).toMatchObject({versionIds:['candidate'],adoptionBlocked:true})
  expect(saved.view.activeCommandId).toBe('newer')
  expect(saved.view.activeRunId).toBe('newer-run')
  const snapshot=f.store.listRecords({bookId:f.target.bookId,latestPerCell:true})
  expect(snapshot).toHaveLength(1)
  expect(snapshot[0]!.view.commandId).toBe('newer')
  expect(snapshot[0]!.view.projectionRevision).toBe(saved.view.projectionRevision)
  const repeated=f.store.update({commandId:'generation',target:f.target,state:'succeeded',runId:run.id})
  expect(repeated).toEqual(saved.view)
  expect(f.store.listRecords({bookId:f.target.bookId,latestPerCell:true})[0]!.view).toEqual(snapshot[0]!.view)
  const reopened=new SqliteStoryboardGeneration(f.db,now)
  const terminal=reopened.update({commandId:'newer',target:f.target,state:'cancelled'})
  expect(terminal.projectionRevision).toBeGreaterThan(saved.view.projectionRevision!)
  expect(terminal.activeCommandId).toBeNull()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'empty'})
 })
 it('keeps an old accepted text unknown in history and allows a new explicit command without freeing non-text uncertainty',()=>{
  const f=fixture(),run=f.accept()
  f.db.prepare("UPDATE generation_runs SET status='submission_unknown' WHERE id=?").run(run.id)
  f.store.update({commandId:'generation',target:f.target,runId:run.id,state:'submission_unknown'})
  const parent=f.store.getRecord({commandId:'generation',target:f.target})!
  const next=f.store.prepare({request:{...f.request,commandId:'explicit-new-command'},dependencyGuard:parent.dependencyGuard,frozenInput:parent.frozenInput,contentIds:[]})
  expect(next.view.commandId).toBe('explicit-new-command')
  expect(f.store.getRecord({commandId:'generation',target:f.target})?.view).toMatchObject({runId:run.id,state:'submission_unknown'})
  expect(f.db.prepare('SELECT count(*) AS count FROM generation_runs').get()?.count).toBe(1)
  const other=fixture(),audio=other.accept()
  other.db.prepare("UPDATE generation_runs SET media_kind='audio',status='submission_unknown' WHERE id=?").run(audio.id)
  other.db.prepare("UPDATE storyboard_generation_requests SET frozen_input_json=json_set(frozen_input_json,'$.mediaKind','audio') WHERE command_id='generation'").run()
  other.store.update({commandId:'generation',target:other.target,runId:audio.id,state:'submission_unknown'})
  const old=other.store.getRecord({commandId:'generation',target:other.target})!
  expect(other.store.prepare({request:{...other.request,commandId:'audio-new-command'},dependencyGuard:old.dependencyGuard,frozenInput:old.frozenInput,contentIds:[]} ).view.commandId).toBe('generation')
 })
 it('places every generated image in the cell once while retaining separate historical versions',()=>{
  const f=fixture(),column=f.doc.columns.find(c=>c.kind==='image')!,cell=f.doc.cells.find(c=>c.columnId===column.columnId)!
  const target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}
  const inputSnapshot={prompt:'two images'},configurationSnapshot={modelConfigId:'fixture'},commandId='image-generation'
  const prepared=f.store.prepare({request:{commandId,target,expectedValueRevision:0,expectedDraftRevision:0,expectedContextToken:'image-context'},dependencyGuard:{structureRevision:1,defaultsRevision:1,cells:[{cellId:cell.cellId,expectedValueRevision:0,expectedDraftRevision:0}]},frozenInput:{mediaKind:'image',inputSnapshot,configurationSnapshot},contentIds:[]})
  const runId='image-run',scope=prepared.executionScopeId,owner={kind:'storyboard',...target}
  f.db.prepare("INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,owner_json) VALUES(?,?,?,'image','accepted',0,1,?,?,?,?, 'user',0,?,?,?)").run(runId,scope,cell.cellId,commandId,'fingerprint',JSON.stringify(inputSnapshot),JSON.stringify(configurationSnapshot),now(),now(),JSON.stringify(owner))
  new SqliteChatAudioCatalog(f.db,now).attachAcceptedRun({id:runId,workflowId:scope,nodeId:cell.cellId,mediaKind:'image',owner,commandId,inputSnapshot,configurationSnapshot,expectedNodeRevision:0} as unknown as GenerationRun)
  f.db.prepare("UPDATE generation_runs SET status='succeeded',completed_at=? WHERE id=?").run(now(),runId)
  const versions=['a','b'].map((suffix,index)=>{
   const hash=suffix.repeat(64),artifactId='image-'+suffix,contentId=hash+'.png'
   new SqliteWorkbenchOperations(f.db,now).putContent({id:contentId,sha256:hash,relativePath:'blobs/'+contentId,mimeType:'image/png',sizeBytes:100,contentKind:'image',originalName:'image.png',createdAt:now()})
   f.db.prepare("INSERT INTO artifacts(id,workflow_id,run_id,node_id,media_kind,role,output_index,is_primary,availability,locator_kind,locator_value,content_identity,metadata_json,created_at) VALUES(?,?,?,?,'image','output',?,?,'available','controlled_local',?,?,'{}',?)").run(artifactId,scope,runId,cell.cellId,index,index===0?1:0,contentId,'sha256:'+hash,now())
   return {versionId:'candidate-'+suffix,cellId:cell.cellId,origin:'generation' as const,createdAt:now(),sourceRunId:runId,sourceArtifactId:artifactId,mediaSource:{contentId,mediaKind:'image' as const,name:'Generated image',availability:'available' as const}}
  })
  const result=f.store.candidates({commandId,target,runId,versions,allowAutoAdopt:true})
  expect(result.receipt).toBeDefined()
  const value=f.store.cell(cell.cellId,cell.bookId).value
  expect(value.kind).toBe('media')
  if(value.kind!=='media')throw Error('Expected media')
  expect(value.slots.map(slot=>slot.selectedVersionId)).toEqual(['candidate-a','candidate-b'])
  f.store.candidates({commandId,target,runId,versions,allowAutoAdopt:true})
  expect(f.store.cell(cell.cellId,cell.bookId).value).toEqual(value)
  expect(f.store.cell(cell.cellId,cell.bookId).valueRevision).toBe(1)
 })
 it.each(['text','motion'] as const)('writes a new result into an existing unchanged %s cell and preserves its previous value in history',(kind)=>{
  const f=fixture(false,'original body',kind),run=f.accept(),candidate=f.finish(run)
  const saved=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeDefined()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toMatchObject({kind,text:'generated'})
  expect(f.store.versions(f.target).some(v=>v.value&&'text' in v.value&&v.value.text==='original body')).toBe(true)
  const replay=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(replay.receipt).toBeUndefined()
  expect(replay.view).toEqual(saved.view)
  expect(f.store.cell(f.target.cellId,f.target.bookId).valueRevision).toBe(2)
 })
 it('does not replace an existing text cell edited after submission',()=>{
  const f=fixture(false,'original body'),run=f.accept(),candidate=f.finish(run)
  f.history.apply({commandId:'during-generation',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedValueRevision:1}]},operation:{kind:'setCellValue',cellId:f.target.cellId,value:{kind:'text',text:'new manual edit'}}})
  expect(f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true}).receipt).toBeUndefined()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'text',text:'new manual edit'})
  expect(f.store.versions(f.target).some(v=>v.versionId==='candidate')).toBe(true)
  expect(f.store.getRecord({commandId:'generation',target:f.target})?.view.adoptionBlocked).toBe(true)
 })
 it('adopts into the same cell after row reordering and an unrelated edit without relying on display position',()=>{
  const f=fixture(false,'original body'),run=f.accept()
  f.history.apply({commandId:'insert',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:1},operation:{kind:'insertRows',count:1,afterRowId:f.target.rowId}})
  const current=f.store.get(f.target.bookId),other=current.cells.find(cell=>cell.rowId!==f.target.rowId&&cell.columnId===f.target.columnId)!
  f.history.apply({commandId:'unrelated',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:other.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:other.cellId,value:{kind:'text',text:'Keep unrelated row edit'}}})
  f.history.apply({commandId:'reorder',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:current.book.structureRevision},operation:{kind:'moveRows',rowIds:current.rows.map(row=>row.rowId).reverse()}})
  const candidate=f.finish(run),saved=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeDefined()
  expect(saved.view.adoptionBlocked).toBeUndefined()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'text',text:'generated'})
  expect(f.store.cell(other.cellId,f.target.bookId).value).toEqual({kind:'text',text:'Keep unrelated row edit'})
  expect(f.store.get(f.target.bookId).rows[0]?.rowId).toBe(other.rowId)
 })
 it('historical recipe results never auto-adopt even into an unchanged empty cell',()=>{
  const f=fixture(true),run=f.accept(),candidate=f.finish(run)
  const saved=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeUndefined();expect(saved.view.versionIds).toEqual(['candidate'])
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'empty'})
  expect(f.db.prepare("SELECT initial_empty FROM storyboard_generation_requests WHERE command_id='generation'").get()?.initial_empty).toBe(0)
 })
 it('attaches accepted audio result recovery without replacing the original request or auto-adopting',()=>{
  const f=fixture(),source=f.accept()
  f.db.prepare("UPDATE generation_runs SET media_kind='audio',status='failed',completed_at=updated_at,error_json=? WHERE id=?").run(JSON.stringify({recoveryAvailable:true}),source.id)
  const parent=f.store.getRecord({commandId:'generation',target:f.target})!
  f.db.prepare("UPDATE storyboard_generation_requests SET frozen_input_json=? WHERE command_id='generation'").run(JSON.stringify({...parent.frozenInput as object,mediaKind:'audio'}))
  f.db.prepare("INSERT INTO generation_runs(id,workflow_id,node_id,media_kind,status,revision,submission_sequence,command_id,command_fingerprint,input_snapshot_json,configuration_snapshot_json,submitted_by,expected_node_revision,accepted_at,updated_at,owner_json) SELECT 'recovered',workflow_id,node_id,'audio','accepted',0,2,'recover-command','recover-fingerprint',input_snapshot_json,configuration_snapshot_json,'recovery',expected_node_revision,accepted_at,updated_at,owner_json FROM generation_runs WHERE id=?").run(source.id)
  const recovery={...source,id:'recovered',mediaKind:'audio',commandId:'recover-command',submittedBy:'recovery',retryMode:'same_snapshot',retrySourceRunId:source.id} as GenerationRun
  f.store.attachAcceptedRun(recovery);f.store.attachAcceptedRun(recovery)
  expect(f.store.getRecord({commandId:'generation',target:f.target})?.view.runId).toBe(source.id)
  expect(f.store.getRecord({commandId:'recover-command',target:f.target})?.view).toMatchObject({runId:'recovered',state:'queued',versionIds:[]})
  expect(f.db.prepare("SELECT initial_empty FROM storyboard_generation_requests WHERE command_id='recover-command'").get()?.initial_empty).toBe(0)
  expect(()=>f.store.attachAcceptedRun({...recovery,commandId:'forged-recovery',inputSnapshot:{prompt:'forged'}})).toThrowError(expect.objectContaining({code:'storyboard_snapshot_mismatch'}))
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
 })
 it.each(['text','motion'] as const)('saves a recovered text checkpoint into its unchanged original %s cell only once',(kind)=>{
  const f=fixture(false,'original body',kind,'cell'),source=f.accept(),recovered=f.recover(source)
  f.store.attachAcceptedRun(recovered)
  const original=f.store.getRecord({commandId:'generation',target:f.target})!,recipe=f.store.getRecord({commandId:'recover-command',target:f.target})!
  expect(recipe.dependencyGuard).toEqual(original.dependencyGuard)
  expect(recipe.frozenInput).toMatchObject({resultPlacement:'cell'})
  const candidate=f.finish(recovered,'saved checkpoint')
  const first=f.store.candidates({commandId:recovered.commandId,target:f.target,runId:recovered.id,versions:[candidate],allowAutoAdopt:true})
  expect(first.receipt).toBeDefined()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toMatchObject({kind,text:'saved checkpoint'})
  const savedVersionCount=f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cell_versions').get()?.n
  const replay=f.store.candidates({commandId:recovered.commandId,target:f.target,runId:recovered.id,versions:[{...candidate,versionId:'duplicate-event'}],allowAutoAdopt:true})
  expect(replay.receipt).toBeUndefined()
  expect(replay.view.versionIds).toEqual(['candidate'])
  expect(f.store.cell(f.target.cellId,f.target.bookId).valueRevision).toBe(2)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cell_versions WHERE source_run_id=? AND source_artifact_id IS NOT NULL').get(recovered.id)?.n).toBe(1)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cell_versions').get()?.n).toBe(savedVersionCount)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM generation_runs').get()?.n).toBe(2)
 })
 it.each(['value','draft','dependency','deleted'] as const)('retains recovered text as history when its original %s guard changed',(change)=>{
  const f=fixture(false,undefined,'text','cell'),source=f.accept(),recovered=f.recover(source)
  if(change==='value') f.history.apply({commandId:'edit-value',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:f.target.cellId,value:{kind:'text',text:'keep later edit'}}})
  if(change==='draft') f.history.apply({commandId:'edit-draft',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedDraftRevision:0}]},operation:{kind:'saveCellDraft',cellId:f.target.cellId,draft:{prompt:'new prompt',parameters:{},contextSelections:[],mediaSelections:[]}}})
  if(change==='dependency') { const book=f.store.book(f.target.bookId);f.history.apply({commandId:'edit-context',clientId:'test',bookId:f.target.bookId,guard:{defaultsRevision:book.defaultsRevision},operation:{kind:'setDefaults',defaults:book.defaults,globalContext:'new global context'}}) }
  if(change==='deleted') f.history.apply({commandId:'delete-target',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:1},operation:{kind:'deleteRows',rowIds:[f.target.rowId]}})
  const candidate=f.finish(recovered)
  const saved=f.store.candidates({commandId:recovered.commandId,target:f.target,runId:recovered.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeUndefined()
  expect(saved.view.versionIds).toEqual(['candidate'])
  expect(f.store.cell(f.target.cellId,f.target.bookId,true).value).toEqual(change==='value'?{kind:'text',text:'keep later edit'}:{kind:'empty'})
  expect(f.store.versions(f.target).some(version=>version.sourceRunId===recovered.id)).toBe(true)
 })
 it.each([
  {historical:false,placement:undefined},
  {historical:false,placement:'history'},
  {historical:true,placement:'cell'},
 ] as const)('keeps legacy or historical recovered text out of the cell ($historical / $placement)',({historical,placement})=>{
  const f=fixture(historical,undefined,'text',placement),recovered=f.recover(f.accept()),candidate=f.finish(recovered)
  const saved=f.store.candidates({commandId:recovered.commandId,target:f.target,runId:recovered.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeUndefined()
  expect(saved.view.versionIds).toEqual(['candidate'])
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'empty'})
 })
 it('recovers durable commands by exact cell and rejects cross-owner target substitution',()=>{
  const f=fixture();f.accept()
  expect(f.store.listRecords({target:f.target,limit:100}).map(r=>r.view.commandId)).toEqual(['generation'])
  const other=f.doc.cells.find(c=>c.cellId!==f.target.cellId)!
  expect(f.store.listRecords({target:{bookId:other.bookId,rowId:other.rowId,columnId:other.columnId,cellId:other.cellId}})).toEqual([])
  expect(()=>f.store.listRecords({target:{...f.target,rowId:'foreign'}})).toThrow()
 })
 it('verifies controlled long-text candidates by content hash rather than a local path',()=>{
  const f=fixture(),run=f.accept(),text='long text '.repeat(100),candidate=f.finish(run,text)
  const hash=createHash('sha256').update(text,'utf8').digest('hex')
  f.db.prepare("UPDATE artifacts SET locator_kind='controlled_local',locator_value='controlled.txt',content_identity=? WHERE id='artifact'").run('sha256:'+hash)
  expect(()=>f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[{...candidate,text:text+'forged'}],allowAutoAdopt:true})).toThrowError(expect.objectContaining({code:'storyboard_original_mismatch'}))
  const saved=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(saved.receipt).toBeDefined()
  expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'text',text})
 })
 it('atomically attaches accepted runs to explicit storyboard scopes and dedupes active submissions',()=>{
  const f=fixture(),prepared=f.prepare();expect(f.prepare()).toEqual(prepared)
  expect(f.db.prepare("SELECT kind,workspace_item_id,book_id FROM generation_execution_scopes WHERE id=?").get(prepared.executionScopeId)).toMatchObject({kind:'storyboard',workspace_item_id:null,book_id:f.target.bookId})
  const duplicate=f.store.prepare({request:{...f.request,commandId:'double-click'},dependencyGuard:prepared.dependencyGuard,frozenInput:prepared.frozenInput,contentIds:[]})
  expect(duplicate.view.commandId).toBe('generation')
  const run=f.accept();expect(f.store.getRecord({commandId:'generation',target:f.target})?.view).toMatchObject({runId:run.id,state:'queued'})
  expect(()=>f.store.getRecord({commandId:'generation',target:{...f.target,rowId:'foreign'}})).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
  expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
 })
 it('rejects snapshot substitution before acceptance and changed dependencies before publishing',()=>{
  const f=fixture(),prepared=f.prepare(),owner={kind:'storyboard' as const,...f.target}
  expect(()=>new SqliteChatAudioCatalog(f.db,now).attachAcceptedRun({id:'not-inserted',workflowId:prepared.executionScopeId,nodeId:f.target.cellId,commandId:'generation',owner,mediaKind:'text',inputSnapshot:{prompt:'substitute'},configurationSnapshot:{}} as unknown as GenerationRun)).toThrowError(expect.objectContaining({code:'storyboard_snapshot_mismatch'}))
  f.history.apply({commandId:'edit',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:f.target.cellId,value:{kind:'text',text:'new'}}})
  expect(()=>f.store.prepare({request:{...f.request,commandId:'changed'},dependencyGuard:prepared.dependencyGuard,frozenInput:prepared.frozenInput,contentIds:[]})).toThrow()
 })
 it('auto-adopts one successful candidate once and stores immutable values',()=>{
  const f=fixture(),run=f.accept(),candidate=f.finish(run)
  const first=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(first.receipt).toBeDefined();expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'text',text:'generated'})
  const replay=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[{...candidate,versionId:'different-retry-id'}],allowAutoAdopt:true})
  expect(replay.view.versionIds).toEqual(['candidate']);expect(f.store.cell(f.target.cellId,f.target.bookId).valueRevision).toBe(1)
  expect(f.db.prepare('SELECT COUNT(*) AS n FROM storyboard_cell_versions').get()?.n).toBe(2)
 })
 it('late results remain original-owner history after target edits and deletion',()=>{
  const f=fixture(),run=f.accept(),candidate=f.finish(run)
  f.history.apply({commandId:'manual',clientId:'test',bookId:f.target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:f.target.cellId,value:{kind:'text',text:'keep me'}}})
  f.history.apply({commandId:'delete',clientId:'test',bookId:f.target.bookId,guard:{structureRevision:1},operation:{kind:'deleteRows',rowIds:[f.target.rowId]}})
  const result=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(result.receipt).toBeUndefined();expect(f.store.cell(f.target.cellId,f.target.bookId,true).value).toEqual({kind:'text',text:'keep me'})
  expect(f.store.versions(f.target).some(v=>v.versionId==='candidate')).toBe(true)
  expect(f.store.getRecord({commandId:'generation',target:f.target})?.view.state).toBe('succeeded')
 })
 it('does not auto-adopt multiple candidates, mismatched artifacts, or partial failed outputs',()=>{
  const f=fixture(),run=f.accept(),candidate=f.finish(run)
  expect(()=>f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[{...candidate,text:'forged'}],allowAutoAdopt:true})).toThrowError(expect.objectContaining({code:'storyboard_original_mismatch'}))
  f.db.prepare("UPDATE generation_runs SET status='failed',error_json='{}' WHERE id=?").run(run.id)
  const result=f.store.candidates({commandId:'generation',target:f.target,runId:run.id,versions:[candidate],allowAutoAdopt:true})
  expect(result.receipt).toBeUndefined();expect(result.view.state).toBe('failed');expect(f.store.cell(f.target.cellId,f.target.bookId).value).toEqual({kind:'empty'})
 })
 it('retains imported and copied original versions through clearing, checkpoints and trash',()=>{
  const f=fixture(),column=f.doc.columns.find(c=>c.kind==='image')!,cell=f.doc.cells.find(c=>c.columnId===column.columnId)!,target={bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},hash='a'.repeat(64)
  new SqliteWorkbenchOperations(f.db,now).putContent({id:hash+'.png',sha256:hash,relativePath:'blobs/'+hash+'.png',mimeType:'image/png',sizeBytes:100,contentKind:'image',originalName:'frame.png',createdAt:now()})
  const version:StoryboardCellVersion={versionId:'imported',cellId:cell.cellId,origin:'import',createdAt:now(),mediaSource:{contentId:hash+'.png',mediaKind:'image',name:'frame',availability:'available'}}
  const receipt=f.store.attachMedia({commandId:'attach',target,expectedValueRevision:0,version,role:'reference_image',requestFingerprint:'safe-request'})
  expect(f.store.attachMedia({commandId:'attach',target,expectedValueRevision:0,version:{...version,versionId:'new-id'},role:'reference_image',requestFingerprint:'safe-request'})).toEqual(receipt)
  expect(()=>f.store.attachMedia({commandId:'attach',target,expectedValueRevision:0,version,role:'subject',requestFingerprint:'different-request'})).toThrowError(expect.objectContaining({code:'storyboard_command_conflict'}))
  const adopted=f.store.cell(cell.cellId,target.bookId).value
  if(adopted.kind!=='media') throw new Error('Expected adopted media')
  const slotId=adopted.slots[0]!.slotId
  const draft={prompt:'use original',parameters:{},contextSelections:[],mediaSelections:[slotId]}
  f.history.apply({commandId:'select-slot',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedDraftRevision:0}]},operation:{kind:'saveCellDraft',cellId:f.target.cellId,draft}})
  expect(()=>f.history.apply({commandId:'reject-version-id',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:f.target.cellId,expectedDraftRevision:1}]},operation:{kind:'saveCellDraft',cellId:f.target.cellId,draft:{...draft,mediaSelections:['imported']}}})).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
  const copy=f.store.duplicate({commandId:'copy',bookId:target.bookId,title:'copy'})
  const copied=copy.cells.find(c=>c.columnId===copy.columns.find(col=>col.kind==='image')!.columnId)!
  expect(copied.cellId).not.toBe(cell.cellId)
  if(copied.value.kind!=='media')throw new Error('Expected copied media')
  const copiedText=copy.cells.find(c=>c.columnId===copy.columns.find(col=>col.kind==='text')!.columnId)!
  expect(copiedText.draft.mediaSelections).toEqual([copied.value.slots[0]!.slotId])
  expect(copiedText.draft.mediaSelections).not.toContain(slotId)
  const versions=f.store.versions({bookId:copied.bookId,rowId:copied.rowId,columnId:copied.columnId,cellId:copied.cellId});expect(versions.some(v=>v.mediaSource?.contentId===hash+'.png')).toBe(true)
  f.history.apply({commandId:'clear',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:1}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{kind:'empty'}}})
  const book=f.store.book(target.bookId);f.store.trash({commandId:'trash',bookId:target.bookId,expectedRevision:book.revision,restore:false})
  expect(new SqliteWorkbenchOperations(f.db,now).listRoots().some(c=>c.id===hash+'.png')).toBe(true)
  expect(()=>f.db.prepare('DELETE FROM workbench_managed_content WHERE id=?').run(hash+'.png')).toThrow()
 })
})
