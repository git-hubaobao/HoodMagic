import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { cpus, totalmem, tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { StoryboardCommandEnvelope } from '../../../shared/workbench/storyboardContracts'
const cleanup:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const action of cleanup.splice(0))await action()})
const p95=(values:number[])=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]!
describe('Storyboard isolated disk SQLite scale baseline',()=>{
 it.each([100,1000])('records %i rows x20 columns without claiming UI or IPC timing',async rowCount=>{
  const directory=await mkdtemp(join(tmpdir(),'hoodmagic-storyboard-scale-')),store=new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  cleanup.push(async()=>{await store.close();await rm(directory,{recursive:true,force:true})})
  let document=await store.workbench({type:'createStoryboardBook',input:{commandId:'create-scale',title:'Scale fixture'}}),sequence=0
  const apply=async(operation:StoryboardCommandEnvelope['operation'],guard:StoryboardCommandEnvelope['guard'])=>store.workbench({type:'applyStoryboardCommand',input:{commandId:'scale-'+ ++sequence,clientId:'isolated-scale',bookId:document.book.bookId,operation,guard}})
  while(document.columns.length<20){await apply({kind:'insertColumn',column:{title:'Record '+document.columns.length,kind:'text',binding:{kind:'record_only'},options:[]}},{structureRevision:document.book.structureRevision});document=await store.workbench({type:'getStoryboardBook',input:{bookId:document.book.bookId}})}
  const started=performance.now();await apply({kind:'insertRows',count:rowCount-1},{structureRevision:document.book.structureRevision});const insertMs=performance.now()-started
  document=await store.workbench({type:'getStoryboardBook',input:{bookId:document.book.bookId}})
  expect(document.rows).toHaveLength(rowCount);expect(document.cells).toHaveLength(rowCount*20)
  const column=document.columns.find(c=>c.kind==='text')!,cell=document.cells.find(c=>c.columnId===column.columnId)!,save:number[]=[],read:number[]=[]
  for(let index=0;index<35;index++){
   const t=performance.now();await apply({kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'镜头 '+index}},{cells:[{cellId:cell.cellId,expectedValueRevision:index}]});const ms=performance.now()-t;if(index>=5)save.push(ms)
   const r=performance.now(),window=await store.workbench({type:'getStoryboardSheetWindow',input:{bookId:document.book.bookId,offset:Math.min(index,rowCount-1),limit:25}});const elapsed=performance.now()-r;if(index>=5)read.push(elapsed);expect(window.rows.length).toBeLessThanOrEqual(25);expect(window.cells.length).toBeLessThanOrEqual(500)
  }
  const final=await store.workbench({type:'getStoryboardCell',input:{target:{bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId}}});expect(final.valueRevision).toBe(35)
  console.info('STORYBOARD_SQLITE_SCALE '+JSON.stringify({scope:'real disk SQLite; no Electron, IPC or media decode',rows:rowCount,columns:20,warmSamples:30,cpu:cpus()[0]?.model,logicalCpus:cpus().length,memoryGiB:Math.round(totalmem()/1024**3),node:process.version,platform:process.platform,insertMs,saveP95Ms:p95(save),windowP95Ms:p95(read),saveBudgetMet:p95(save)<=500}))
 },120000)
})
