import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'

it('validates exact library identities, motion video originals and independent draft inputs through Main and SQLite',async()=>{
  const root=resolve('..','..','tmp','main-tests');await mkdir(root,{recursive:true})
  const directory=await mkdtemp(join(root,'storyboard-picker-originals-')),image=join(directory,'reference.png'),video=join(directory,'camera.mp4')
  await sharp({create:{width:64,height:40,channels:3,background:'#466b8d'}}).png().toFile(image)
  execFileSync(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),['-y','-f','lavfi','-i','color=c=blue:s=64x48:r=10:d=0.3','-c:v','libx264','-pix_fmt','yuv420p',video],{windowsHide:true,stdio:'pipe'})
  const data=createDefaultVideoToolData()
  data.assetCache.items.push(...([{id:'image-original',name:'Reference image',assetType:'Image',localFilePath:image,mimeType:'image/png'},{id:'video-original',name:'Camera video',assetType:'Video',localFilePath:video,mimeType:'video/mp4'}] as const).map(item=>({...item,status:'Active' as const,libraryKind:'local' as const,url:'https://example.invalid/not-fetched',assetUrl:'https://example.invalid/not-fetched'})))
  let store=new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  const forbidden=vi.fn(async()=>{throw Error('No network or native dialog is authorized in this fixture')})
  const makeLibrary=()=>new WorkbenchLibraryService({dataDirectory:directory,store,readData:async()=>data,listCloudConnections:async()=>[],listControlledArtifacts:async()=>[],getTextItem:async()=>undefined,
    dialog:{showOpenDialog:forbidden,showSaveDialog:forbidden,showMessageBox:forbidden}as unknown as WorkbenchLibraryDependencies['dialog'],cloud:{headObject:forbidden,uploadFile:forbidden},fetchImpl:forbidden})
  let library=makeLibrary()
  try {
    const document=await store.workbench({type:'createStoryboardBook',input:{commandId:'picker-book',title:'Picker originals'}})
    const camera=document.cells.find(cell=>document.columns.find(column=>column.columnId===cell.columnId)?.kind==='motion'),imageCell=document.cells.find(cell=>document.columns.find(column=>column.columnId===cell.columnId)?.kind==='image')
    if(!camera||!imageCell)throw Error('Default camera/image cells unavailable')
    const target={bookId:camera.bookId,rowId:camera.rowId,columnId:camera.columnId,cellId:camera.cellId},draftTarget={bookId:imageCell.bookId,rowId:imageCell.rowId,columnId:imageCell.columnId,cellId:imageCell.cellId}
    await store.workbench({type:'applyStoryboardCommand',input:{commandId:'camera-body',bookId:target.bookId,clientId:'test',guard:{cells:[{cellId:target.cellId,expectedValueRevision:0}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{kind:'motion',text:'缓慢环绕主体',slots:[]}}}})
    const page=await library.list({scope:{kind:'local'}}),picture=page.items.find(item=>item.entry.contentKind==='image'),clip=page.items.find(item=>item.entry.contentKind==='video')
    if(!picture||!clip)throw Error('Verified library originals unavailable')
    const selection=(item:typeof picture)=>({entryId:item.entry.id,placementId:item.placement.id,expectedEntryRevision:item.entry.revision})
    const media=new StoryboardMediaService(store,library,()=>{})
    await expect(media.attachLibrary({commandId:'wrong-motion-kind',target,expectedValueRevision:1,role:'reference_video',...selection(picture)})).rejects.toMatchObject({code:'storyboard_cell_type_mismatch'})
    expect((await store.workbench({type:'getStoryboardCell',input:{target}})).value).toEqual({kind:'motion',text:'缓慢环绕主体',slots:[]})
    await expect(media.attachLibrary({commandId:'stale-entry',target,expectedValueRevision:1,role:'reference_video',...selection(clip),expectedEntryRevision:clip.entry.revision+1})).rejects.toMatchObject({code:'storyboard_selection_changed'})
    const bodyRequest={commandId:'camera-video',target,expectedValueRevision:1,role:'reference_video' as const,...selection(clip)},bodyReceipt=await media.attachLibrary(bodyRequest)
    expect(await media.attachLibrary(bodyRequest)).toEqual(bodyReceipt)
    const before=await store.workbench({type:'getStoryboardCell',input:{target:draftTarget}})
    const draftRequest={commandId:'image-draft',target:draftTarget,expectedDraftRevision:before.draftRevision,...selection(picture)},draftReceipt=await media.attachDraftLibrary(draftRequest)
    expect(await media.attachDraftLibrary(draftRequest)).toEqual(draftReceipt)
    const cameraSaved=await store.workbench({type:'getStoryboardCell',input:{target}}),draftSaved=await store.workbench({type:'getStoryboardCell',input:{target:draftTarget}})
    expect(cameraSaved.value).toMatchObject({kind:'motion',text:'缓慢环绕主体',slots:[{role:'reference_video'}]})
    expect(draftSaved.value).toEqual(before.value);expect(draftSaved.valueRevision).toBe(before.valueRevision)
    expect(draftSaved.draft.references?.[0]?.source).toMatchObject({kind:'library',entryId:picture.entry.id,placementId:picture.placement.id,mediaKind:'image'})
    const compiler=new StoryboardShotCompiler({getVersion:versionId=>store.workbench({type:'getStoryboardVersion',input:{versionId}}),resolveOriginal:contentId=>media.original(contentId),validateModel:async()=>({capabilityVersion:'fixture/1',diagnostics:[]})})
    const compiled=await compiler.compile(await store.workbench({type:'getStoryboardBook',input:{bookId:target.bookId}}),target.rowId,{configuration:{modelConfigId:'fixture-target-video'}})
    expect(compiled.preview.configuration.mode).toBe('reference');expect(compiled.preview.prompt).toContain('缓慢环绕主体')
    expect(compiled.references).toHaveLength(1);expect(compiled.references[0]?.original).toMatchObject({mediaKind:'video',mimeType:'video/mp4',width:64,height:48})
    expect(compiled.references[0]?.original.durationMs).toBeGreaterThan(0)
    await library.dispose();await store.close();store=new SqliteGenerationRepository(join(directory,'generation.sqlite'));library=makeLibrary()
    expect(await store.workbench({type:'getStoryboardCell',input:{target}})).toEqual(cameraSaved)
    expect(await store.workbench({type:'getStoryboardCell',input:{target:draftTarget}})).toEqual(draftSaved)
    const restored=new StoryboardMediaService(store,library,()=>{}),preview=await restored.draftReferencePreviews(draftTarget)
    expect(preview[0]?.source).toMatchObject({mediaKind:'image',availability:'available',width:64,height:40})
    expect(forbidden).not.toHaveBeenCalled()
    const evidence={directory,bodyVideo:true,motionTextPreserved:true,wrongKindRejected:true,staleIdentityRejected:true,draftBodySeparate:true,exactLibrarySource:true,reopened:true,compiledReference:true,providerCalls:0}
    const output=resolve('..','..','output','storyboard-details-2026-10-19');await mkdir(output,{recursive:true});await writeFile(join(output,'picker-main-evidence.json'),JSON.stringify(evidence,null,2))
    console.log('STORYBOARD_PICKER_MAIN_EVIDENCE '+JSON.stringify(evidence))
  } finally {await library.dispose();await store.close()}
},30_000)
