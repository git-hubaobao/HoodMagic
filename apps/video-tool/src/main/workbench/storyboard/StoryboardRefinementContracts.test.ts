import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import type { StoryboardCellVersion } from '../../../shared/workbench/storyboardContracts'
import { storyboardColumnDefinition } from '../../../shared/workbench/storyboardColumnCategories'
const databases: DatabaseSync[]=[]
afterEach(()=>{for(const db of databases.splice(0))db.close()})
const now=()=> '2026-10-18T00:00:00.000Z'
const address=(c:{bookId:string;rowId:string;columnId:string;cellId:string})=>({bookId:c.bookId,rowId:c.rowId,columnId:c.columnId,cellId:c.cellId})
function fixture(version=21) {
 const db=new DatabaseSync(':memory:');databases.push(db);db.exec('PRAGMA foreign_keys=ON')
 const migrate=(version:number)=>migrateGenerationDatabaseLifecycle(db,createGenerationDatabaseMigrationPlan({applicationId:GENERATION_DATABASE_APPLICATION_ID,initialChecksum:GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,initialSql:GENERATION_DATABASE_SCHEMA_V1_SQL,version}),now())
 migrate(version)
 const call=<K extends WorkbenchStoreMethod>(type:K,input:WorkbenchStoreCalls[K]['input']):WorkbenchStoreCalls[K]['result']=>{
  db.exec('BEGIN IMMEDIATE');try{const result=dispatchWorkbench(db,now,{type,input} as never);db.exec('COMMIT');return result as WorkbenchStoreCalls[K]['result']}catch(error){db.exec('ROLLBACK');throw error}
 }
 const document=call('createStoryboardBook',{commandId:'create',title:'Refinement'})
 const camera=document.columns.find(c=>c.binding.kind==='prompt'&&c.binding.role==='camera')!
 const cell=document.cells.find(c=>c.columnId===camera.columnId)!
 const original=(hash:string,kind:'video'|'image'='video')=>{
  const id=hash.repeat(64)+(kind==='video'?'.mp4':'.png')
  db.prepare('INSERT INTO workbench_managed_content(id,content_hash,content_kind,relative_path,mime_type,size_bytes,original_name,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,hash.repeat(64),kind,'managed/'+id,kind==='video'?'video/mp4':'image/png',12,'reference',now());return id
 }
 return {db,migrate,call,document,camera,cell,original}
}

it('appends a media batch once with stable slots, preserves camera text, and rolls back invalid mixed batches',()=>{
 const f=fixture(),target=address(f.cell)
 f.call('applyStoryboardCommand',{commandId:'text',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{kind:'motion',text:'缓慢推进',slots:[]}}})
 const contentIds=[f.original('a'),f.original('b')]
 const versions:StoryboardCellVersion[]=contentIds.map((contentId,index)=>({versionId:'video-'+index,cellId:target.cellId,origin:'import',createdAt:now(),mediaSource:{contentId,mediaKind:'video',name:'clip'+index,availability:'available'}}))
 const input={commandId:'batch',target,expectedValueRevision:1,versions,role:'reference_video' as const,requestFingerprint:'batch-input'}
 const receipt=f.call('attachStoryboardMediaBatch',input)
 expect(f.call('attachStoryboardMediaBatch',input)).toEqual(receipt)
 const saved=f.call('getStoryboardCell',{target})
 expect(saved.value).toMatchObject({kind:'motion',text:'缓慢推进',slots:[{selectedVersionId:'video-0',order:0},{selectedVersionId:'video-1',order:1}]})
 if(saved.value.kind!=='motion')throw Error('Expected camera content')
 expect(new Set(saved.value.slots.map(s=>s.slotId)).size).toBe(2);expect(saved.valueRevision).toBe(2)
 const bad=[{...versions[0]!,versionId:'rollback-first'},{...versions[1]!,versionId:'rollback-foreign',cellId:'foreign'}]
 expect(()=>f.call('attachStoryboardMediaBatch',{...input,commandId:'bad',versions:bad,expectedValueRevision:2,requestFingerprint:'bad-input'})).toThrowError(expect.objectContaining({code:'storyboard_owner_invalid'}))
 expect(f.call('getStoryboardVersion',{versionId:'rollback-first'})).toBeUndefined()
 expect(f.call('getStoryboardCell',{target})).toEqual(saved)
 expect(f.call('listStoryboardBooks',{}).items[0]?.cover).toMatchObject({contentId:contentIds[0],mediaKind:'video'})
})

it('keeps repeated nonparameter categories before parameters and rejects a second parameter controller',()=>{
 const f=fixture(),bookId=f.document.book.bookId
 for(let index=0;index<2;index++)f.call('applyStoryboardCommand',{commandId:'column-'+index,clientId:'test',bookId,guard:{structureRevision:f.call('getStoryboardBook',{bookId}).book.structureRevision},operation:{kind:'insertColumn',column:storyboardColumnDefinition('visual','自定义描述'+index)}})
 const document=f.call('getStoryboardBook',{bookId}),firstParameter=document.columns.findIndex(c=>c.kind==='parameter')
 expect(document.columns.slice(-3).map(c=>c.binding)).toEqual(f.document.columns.slice(-3).map(c=>c.binding))
 expect(document.columns.slice(firstParameter-2,firstParameter).map(c=>c.title)).toEqual(['自定义描述0','自定义描述1'])
 expect(()=>f.call('applyStoryboardCommand',{commandId:'duplicate-ratio',clientId:'test',bookId,guard:{structureRevision:document.book.structureRevision},operation:{kind:'insertColumn',column:storyboardColumnDefinition('aspect_ratio')}})).toThrowError(expect.objectContaining({code:'storyboard_parameter_duplicate'}))
})

it('migrates current camera text once by binding and keeps historical versions unchanged',()=>{
 const f=fixture(20),bookId=f.document.book.bookId,target=address(f.cell)
 f.db.prepare("UPDATE storyboard_columns SET kind='text',title='自定义名称' WHERE id=?").run(f.camera.columnId)
 f.call('applyStoryboardCommand',{commandId:'old-camera',clientId:'test',bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{kind:'text',text:'历史运镜原文'}}})
 const historical=f.call('listStoryboardCellVersions',target)
 f.migrate(21)
 const migrated=f.call('getStoryboardBook',{bookId})
 expect(migrated.columns.find(c=>c.columnId===f.camera.columnId)).toMatchObject({kind:'motion',title:'自定义名称'})
 expect(migrated.cells.find(c=>c.cellId===target.cellId)?.value).toEqual({kind:'motion',text:'历史运镜原文',slots:[]})
 expect(f.call('listStoryboardCellVersions',target)).toEqual(historical)
 f.migrate(21);expect(f.call('getStoryboardBook',{bookId})).toEqual(migrated)
 f.call('applyStoryboardCommand',{commandId:'adopt-old-text',clientId:'test',bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:2}]},operation:{kind:'adoptCellVersion',cellId:target.cellId,versionId:historical[0]!.versionId}})
 expect(f.call('getStoryboardCell',{target}).value).toEqual({kind:'motion',text:'历史运镜原文',slots:[]})
})

it('permanently hides only a trashed book and preserves frozen history and managed roots',()=>{
 const f=fixture(),bookId=f.document.book.bookId,target=address(f.cell),contentId=f.original('c')
 f.call('attachStoryboardMediaBatch',{commandId:'media',target,expectedValueRevision:0,requestFingerprint:'media',role:'reference_video',versions:[{versionId:'preserved-media',cellId:target.cellId,origin:'import',createdAt:now(),mediaSource:{contentId,mediaKind:'video',name:'clip',availability:'available'}}]})
 expect(()=>f.call('purgeStoryboardBook',{commandId:'not-trashed',bookId,expectedRevision:2})).toThrowError(expect.objectContaining({code:'storyboard_purge_requires_trash'}))
 f.db.prepare('INSERT INTO storyboard_shot_snapshots(id,book_id,row_id,semantic_hash,compiler_version,snapshot_json,created_at) VALUES(?,?,?,?,?,?,?)').run('frozen',bookId,target.rowId,'a'.repeat(64),'fixture',JSON.stringify({snapshotId:'frozen',bookId,rowId:target.rowId,contentIds:[contentId]}),now())
 const current=f.call('getStoryboardBook',{bookId})
 const trashed=f.call('trashStoryboardBook',{commandId:'trash',bookId,expectedRevision:current.book.revision,restore:false})
 const request={commandId:'purge',bookId,expectedRevision:trashed.revision},result=f.call('purgeStoryboardBook',request)
 expect(result).toEqual({bookId,deleted:true,preservedGenerationHistory:true});expect(f.call('purgeStoryboardBook',request)).toEqual(result)
 expect(f.call('listStoryboardBooks',{trash:true}).items).toEqual([]);expect(f.call('listStoryboardBooks',{}).items).toEqual([])
 expect(()=>f.call('getStoryboardBook',{bookId,includeDeleted:true})).toThrowError(expect.objectContaining({code:'storyboard_purged'}))
 expect(()=>f.call('trashStoryboardBook',{commandId:'restore',bookId,expectedRevision:trashed.revision+1,restore:true})).toThrowError(expect.objectContaining({code:'storyboard_purged'}))
 expect(f.call('getStoryboardVersion',{versionId:'preserved-media'})?.mediaSource?.contentId).toBe(contentId)
 expect(f.db.prepare('SELECT id FROM storyboard_shot_snapshots WHERE id=?').get('frozen')?.id).toBe('frozen')
 expect(f.db.prepare('SELECT content_id FROM workbench_content_roots WHERE owner_id=? AND content_id=?').get(target.cellId,contentId)?.content_id).toBe(contentId)
 expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('blocks permanent removal while an accepted cell generation remains active',()=>{
 const f=fixture(),bookId=f.document.book.bookId,target=address(f.cell)
 f.call('prepareStoryboardGeneration',{request:{commandId:'active',target,expectedValueRevision:0,expectedDraftRevision:0,expectedContextToken:'fixture-token'},dependencyGuard:{structureRevision:f.document.book.structureRevision,defaultsRevision:f.document.book.defaultsRevision,cells:[{cellId:target.cellId,expectedValueRevision:0,expectedDraftRevision:0}]},frozenInput:{fixture:true},contentIds:[]})
 const book=f.call('trashStoryboardBook',{commandId:'trash-active',bookId,expectedRevision:f.document.book.revision,restore:false})
 expect(()=>f.call('purgeStoryboardBook',{commandId:'purge-active',bookId,expectedRevision:book.revision})).toThrowError(expect.objectContaining({code:'storyboard_purge_generation_active'}))
 expect(f.call('listStoryboardBooks',{trash:true}).items.map(item=>item.bookId)).toEqual([bookId])
})
