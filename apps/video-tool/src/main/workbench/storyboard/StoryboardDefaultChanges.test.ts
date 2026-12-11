import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { GENERATION_DATABASE_APPLICATION_ID, GENERATION_DATABASE_SCHEMA_V1_CHECKSUM, GENERATION_DATABASE_SCHEMA_V1_SQL } from '../../features/generation/sqlite/SqliteGenerationSchema'
import { createGenerationDatabaseMigrationPlan } from '../../features/generation/sqlite/SqliteGenerationMigrationPlan'
import { migrateGenerationDatabaseLifecycle } from '../../features/generation/sqlite/SqliteGenerationDatabaseLifecycle'
import { dispatchWorkbench } from '../SqliteWorkbenchDispatcher'
import type { WorkbenchStoreCalls, WorkbenchStoreMethod } from '../WorkbenchStoreContracts'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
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

describe('precise book default events',()=>{
 it('compares persistent before/after keys without losing false, zero, null or absence',()=>{
  const f=fixture(),d=f.create(),bookId=d.book.bookId
  let revision=1
  const set=(commandId:string,configuration:import('../../../shared/workbench/storyboardContracts').StoryboardDefaults['configuration'],globalContext='')=>f.call('applyStoryboardCommand',{commandId,clientId:'test',bookId,guard:{defaultsRevision:revision++},operation:{kind:'setDefaults',defaults:{configuration},globalContext}})
  expect(set('initial',{generateAudio:false,seed:0,mode:null}).event.defaultChanges).toEqual({configurationKeys:['mode','generateAudio','seed'],globalContextChanged:false})
  expect(set('same',{mode:null,seed:0,generateAudio:false}).event.defaultChanges).toEqual({configurationKeys:[],globalContextChanged:false})
  expect(set('next',{mode:null,seed:1,generateAudio:true}).event.defaultChanges).toEqual({configurationKeys:['generateAudio','seed'],globalContextChanged:false})
  expect(set('removed',{}).event.defaultChanges).toEqual({configurationKeys:['mode','generateAudio','seed'],globalContextChanged:false})
  const context=set('context',{},'context')
  expect(context.event.defaultChanges).toEqual({configurationKeys:[],globalContextChanged:true})
  expect(context.event).not.toHaveProperty('affectedCanvasTargets')
  const replay=f.call('applyStoryboardCommand',{commandId:'context',clientId:'test',bookId,guard:{defaultsRevision:5},operation:{kind:'setDefaults',defaults:{configuration:{}},globalContext:'context'}})
  expect(replay).toEqual(context)
 })
 it('undo and redo do not pretend to be precise pure default edits',()=>{
  const f=fixture(),d=f.create(),bookId=d.book.bookId
  f.call('applyStoryboardCommand',{commandId:'defaults',clientId:'test',bookId,guard:{defaultsRevision:1},operation:{kind:'setDefaults',defaults:{configuration:{seed:0}},globalContext:'context'}})
  for(const [type,commandId] of [['undoStoryboardCommand','undo'],['redoStoryboardCommand','redo']] as const){
   const result=f.call(type,{commandId,bookId,targetCommandId:'defaults'})
   expect(result.event).not.toHaveProperty('defaultChanges')
   expect(result.event.effectiveInputsMayHaveChanged).toBe(true)
  }
 })
 it('mixed checkpoint restoration stays conservative',()=>{
  const f=fixture(),d=f.create(),bookId=d.book.bookId
  const cp=f.call('createStoryboardCheckpoint',{commandId:'checkpoint',bookId,title:'Before'})
  f.call('applyStoryboardCommand',{commandId:'defaults',clientId:'test',bookId,guard:{defaultsRevision:1},operation:{kind:'setDefaults',defaults:{configuration:{seed:0}},globalContext:'context'}})
  const column=d.columns.find(c=>c.kind==='text')!,cell=d.cells.find(c=>c.columnId===column.columnId)!
  f.call('applyStoryboardCommand',{commandId:'cell',clientId:'test',bookId,guard:{cells:[{cellId:cell.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'changed'}}})
  const current=f.call('getStoryboardBook',{bookId})
  const result=f.call('restoreStoryboardCheckpoint',{commandId:'restore',bookId,checkpointId:cp.checkpointId,expectedRevision:current.book.revision})
  expect(result.event).not.toHaveProperty('defaultChanges')
  expect(result.event.changedCellIds).toContain(cell.cellId)
  expect(result.event.effectiveInputsMayHaveChanged).toBe(true)
 })
})
