import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { StoryboardPackageService } from './StoryboardPackageService'
const cleanups:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const cleanup of cleanups.splice(0))await cleanup()})
describe('Standalone storyboard package native boundary',()=>{
 it('round trips managed originals with new identities and durable same-command replay',async()=>{
  const root=await mkdtemp(join(tmpdir(),'hoodmagic-storyboard-package-')),dataDirectory=join(root,'profile')
  await mkdir(dataDirectory)
  const store=new SqliteGenerationRepository(join(dataDirectory,'generation.sqlite'))
  cleanups.push(async()=>{await store.close();await rm(root,{recursive:true,force:true})})
  const managed=new ManagedContentStore(dataDirectory,store),archive=join(root,'project.hoodstoryboard')
  const open=vi.fn(async()=>({canceled:false,filePaths:[archive]})),save=vi.fn(async()=>({canceled:false,filePath:archive}))
  const library={managed,initialize:async()=>{},dependencies:{dataDirectory,dialog:{showOpenDialog:open,showSaveDialog:save}}} as unknown as WorkbenchLibraryService
  const document=await store.workbench({type:'createStoryboardBook',input:{commandId:'create-package-book',title:'Original'}})
  const column=document.columns.find(c=>c.kind==='image')!,cell=document.cells.find(c=>c.columnId===column.columnId)!
  const original=join(root,'source.png');await writeFile(original,await sharp({create:{width:16,height:16,channels:3,background:'#336699'}}).png().toBuffer())
  const {content}=await managed.importFile(original)
  await store.workbench({type:'attachStoryboardMedia',input:{commandId:'attach-package-image',target:{bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},expectedValueRevision:0,role:'reference_image',version:{versionId:'package-image-version',cellId:cell.cellId,origin:'import',createdAt:new Date().toISOString(),mediaSource:{contentId:content.id,mediaKind:'image',name:'source.png',availability:'available'}}}})
  const service=new StoryboardPackageService(store,library)
  expect(await service.export({commandId:'export-package',bookId:document.book.bookId,includeHistory:true})).toEqual({exported:true})
  const restored=await service.import({commandId:'import-package'})
  expect(restored?.bookIds).toHaveLength(1);expect(restored?.bookIds[0]).not.toBe(document.book.bookId)
  const imported=await store.workbench({type:'getStoryboardBook',input:{bookId:restored!.bookIds[0]!}})
  expect(imported.cells.some(c=>c.cellId===cell.cellId)).toBe(false)
  const imageCell=imported.cells.find(c=>c.columnId===imported.columns.find(x=>x.kind==='image')!.columnId)!
  const versions=await store.workbench({type:'listStoryboardCellVersions',input:{bookId:imageCell.bookId,rowId:imageCell.rowId,columnId:imageCell.columnId,cellId:imageCell.cellId}})
  expect(versions.some(v=>v.mediaSource?.contentId===content.id&&v.foreignHistory===true)).toBe(true)
  expect(await new StoryboardPackageService(store,library).import({commandId:'import-package'})).toEqual(restored)
  expect(open).toHaveBeenCalledTimes(1)
  const before=(await store.workbench({type:'listStoryboardBooks',input:{}})).total
  const malformed=join(root,'malformed.hoodstoryboard');await writeFile(malformed,'not a zip file')
  open.mockResolvedValueOnce({canceled:false,filePaths:[malformed]})
  await expect(service.import({commandId:'reject-malformed-package'})).rejects.toThrow()
  expect((await store.workbench({type:'listStoryboardBooks',input:{}})).total).toBe(before)
  open.mockResolvedValueOnce({canceled:true,filePaths:[]})
  expect(await service.import({commandId:'cancel-package'})).toBeUndefined()
  expect((await store.workbench({type:'listStoryboardBooks',input:{}})).total).toBe(before)
  const managedPath=(await managed.resolve(content.id)).filePath,offline=managedPath+'.offline'
  await rename(managedPath,offline)
  try { expect(await service.export({commandId:'export-missing-original',bookId:document.book.bookId,includeHistory:true})).toEqual({exported:true}) }
  finally { await rename(offline,managedPath) }
  const missing=await service.import({commandId:'import-missing-original'})
  const missingBook=await store.workbench({type:'getStoryboardBook',input:{bookId:missing!.bookIds[0]!}})
  const missingColumn=missingBook.columns.find(c=>c.kind==='image')!,missingCell=missingBook.cells.find(c=>c.columnId===missingColumn.columnId)!
  const missingVersions=await store.workbench({type:'listStoryboardCellVersions',input:{bookId:missingCell.bookId,rowId:missingCell.rowId,columnId:missingCell.columnId,cellId:missingCell.cellId}})
  expect(missingVersions.some(v=>v.mediaSource?.contentId===content.id&&v.mediaSource.availability==='missing')).toBe(true)

 })
})
