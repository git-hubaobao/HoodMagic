import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardDocumentService } from './StoryboardDocumentService'
import { managedContentUrl } from '../library/ManagedContentStore'
import { nativeStoryboardDocumentSchema, nativeStoryboardMediaSourceSchema, schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

it('imports multiple image/audio/video originals per dialog through real Main/SQLite without overwriting camera text',async()=>{
 const root=resolve('..','..','tmp','main-tests');await mkdir(root,{recursive:true})
 const directory=await mkdtemp(join(root,'storyboard-body-batch-'))
 const png=[join(directory,'image-a.png'),join(directory,'image-b.png')]
 for(const[index,path]of png.entries())await sharp({create:{width:48+index,height:32,channels:3,background:index?'#a95f3a':'#445a95'}}).png().toFile(path)
 const wav=[join(directory,'audio-a.wav'),join(directory,'audio-b.wav')]
 const mp4=[join(directory,'video-a.mp4'),join(directory,'video-b.mp4')]
 const ffmpeg=createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
 for(const[index,path]of wav.entries())execFileSync(ffmpeg,['-y','-f','lavfi','-i',`sine=frequency=${440+index*110}:duration=0.3`,'-c:a','pcm_s16le',path],{windowsHide:true,stdio:'pipe'})
 for(const[index,path]of mp4.entries())execFileSync(ffmpeg,['-y','-f','lavfi','-i',`color=c=${index?'red':'blue'}:s=64x48:r=10:d=0.3`,'-c:v','libx264','-pix_fmt','yuv420p',path],{windowsHide:true,stdio:'pipe'})
 const queue=[png,wav,mp4],showOpenDialog=vi.fn(async(_options:unknown)=>({canceled:false,filePaths:queue.shift()!}))
 const forbiddenNetwork=vi.fn(async()=>{throw Error('No supplier calls permitted')})
 let store=new SqliteGenerationRepository(join(directory,'generation.sqlite'))
 const makeLibrary=()=>new WorkbenchLibraryService({dataDirectory:directory,store,readData:async()=>createDefaultVideoToolData(),listCloudConnections:async()=>[],listControlledArtifacts:async()=>[],getTextItem:async()=>undefined,dialog:{showOpenDialog,showSaveDialog:forbiddenNetwork,showMessageBox:forbiddenNetwork}as unknown as WorkbenchLibraryDependencies['dialog'],cloud:{headObject:forbiddenNetwork,uploadFile:forbiddenNetwork},fetchImpl:forbiddenNetwork})
 let library=makeLibrary()
 try{
  const document=await store.workbench({type:'createStoryboardBook',input:{commandId:'book',title:'Batch originals'}})
  const media=new StoryboardMediaService(store,library,()=>{})
  const saved=[]
  for(const kind of ['image','audio','motion']as const){
   const column=document.columns.find(c=>c.kind===kind)!,body=document.cells.find(c=>c.columnId===column.columnId)!,target={bookId:body.bookId,rowId:body.rowId,columnId:body.columnId,cellId:body.cellId}
   if(kind==='motion')await store.workbench({type:'applyStoryboardCommand',input:{commandId:'camera-text',clientId:'test',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{kind:'motion',text:'镜头环绕主体',slots:[]}}}})
   const request={commandId:'import-'+kind,target,expectedValueRevision:kind==='motion'?1:0,role:kind==='image'?'reference_image' as const:kind==='audio'?'reference_audio' as const:'reference_video'as const}
   const receipt=await media.import(request);expect(await media.import(request)).toEqual(receipt)
   const cell=await store.workbench({type:'getStoryboardCell',input:{target}})
   if(cell.value.kind!=='media'&&cell.value.kind!=='motion')throw Error('Expected slots')
   expect(cell.value.slots).toHaveLength(2);expect(new Set(cell.value.slots.map(s=>s.slotId)).size).toBe(2)
   if(cell.value.kind==='motion')expect(cell.value.text).toBe('镜头环绕主体')
   const previews=await media.previews(target)
   for(const preview of previews)validateNativeDomainSchema(nativeStoryboardMediaSourceSchema,preview.source)
   validateNativeDomainSchema(schemaForNativeResult('storyboard_cell_versions')!,await store.workbench({type:'listStoryboardCellVersions',input:target}))
   saved.push({target,cell,previews})
  }
  expect(showOpenDialog).toHaveBeenCalledTimes(3)
  for(const[options]of showOpenDialog.mock.calls)expect(options).toMatchObject({properties:['openFile','multiSelections']})
  const documents=new StoryboardDocumentService(store,()=>{},{resolveCover:async source=>{await library.managed.resolve(source.contentId);return{...source,availability:'available',previewUrl:managedContentUrl(source.contentId)}}})
  expect((await documents.list({})).items[0]?.cover).toMatchObject({mediaKind:'image',name:'image-a.png',availability:'available'})
  validateNativeDomainSchema(schemaForNativeResult('storyboard_list')!,await documents.list({}))
  validateNativeDomainSchema(nativeStoryboardDocumentSchema,await documents.get(document.book.bookId))
  const captured=await store.workbench({type:'captureStoryboardPortable',input:{bookIds:[document.book.bookId],includeHistory:false}})
  expect(captured.contents).toHaveLength(6)
  await library.dispose();await store.close();store=new SqliteGenerationRepository(join(directory,'generation.sqlite'));library=makeLibrary()
  for(const item of saved){
   expect(await store.workbench({type:'getStoryboardCell',input:{target:item.target}})).toEqual(item.cell)
   for(const preview of item.previews){const original=await library.managed.resolve(preview.source.contentId);expect((await readFile(original.filePath)).byteLength).toBeGreaterThan(0)}
  }
  expect(forbiddenNetwork).not.toHaveBeenCalled()
  const evidence={directory,dialogs:3,originals:6,stableSlotsAfterReopen:true,cameraTextPreserved:true,portableContents:captured.contents.length,providerCalls:0}
  const evidenceDirectory=resolve('..','..','output','storyboard-refinement-2026-10-18');await mkdir(evidenceDirectory,{recursive:true});await writeFile(join(evidenceDirectory,'media-batch-main-evidence.json'),JSON.stringify(evidence,null,2))
  console.log('STORYBOARD_BODY_BATCH_EVIDENCE '+JSON.stringify(evidence))
 }finally{await library.dispose();await store.close()}
},30_000)
