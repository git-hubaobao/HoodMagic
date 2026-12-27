import { PhotoEditorService } from '../../photo-editor/PhotoEditorService'
import { PhotoEditorEngine } from '../../photo-editor/PhotoEditorEngine'
import { photoPublisher } from '../../photo-editor/registerPhotoEditor'
import { photoRecords } from '../../photo-editor/PhotoFiles'
import { mkdirSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { createProductionCreativeDeliveryVerifier } from '../../creative/tools/createProductionCreativeDeliveryVerifier'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })
async function isolated() {
  const f = await templateServiceTestFixture(path => {
    const storage = generationStoragePaths(dirname(path))
    mkdirSync(storage.storageRoot, { recursive: true })
    return new SqliteGenerationRepository(storage.databasePath)
  })
  cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { getGenerationStorageRuntime: () => ({ readModel: f.database }), getVideoToolDataDir: () => f.dataDirectory,
    getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library,
    getWorkbenchProjectRuntime: () => f.projects, getVideoAnnotationService: () => ({}) }
  const archive = new CreativeProjectArchive({ core: core as never, workflows: { getWorkflowRepository: () => f.repository } as never,
    projects, dialog: f.dialog as never, animation: {} as never, chatText: {} as never })
  return { ...f, archive, creative: projects }
}

function service(f:Awaited<ReturnType<typeof isolated>>,projectId:string,engine=new PhotoEditorEngine()) {
  return new PhotoEditorService({library:f.library,projects:f.creative,projectId,engine,data:f.dataDirectory,publish:photoPublisher(f.library,f.store),
    dialog:{showOpenDialog:async()=>({canceled:false,filePaths:[join(f.root,'input.png')]}),
      showSaveDialog:async()=>({canceled:false,filePath:join(f.root,'output.psd')})} as never})
}
it('publishes the exact layered revision once, rechecks its PNG, rejects stale input and preserves editable titles',async()=>{
  const f=await isolated()
  const actor=await f.creative.createProject({operationId:'new',title:'PhotoEditor',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const api=service(f,actor.projectId)
  const {id}=await api.create({operationId:'new-photo',title:'Poster',width:320,height:180})
  let doc=await api.edit({id,operationId:'type',expectedRevision:1,edit:{type:'text',text:'One',x:20,y:55,size:30,color:'#2255ff'}})
  const layer=doc.layers.find(l=>l.kind==='Type')!.id
  for(const text of ['Two','Three']) doc=await api.edit({id,operationId:'edit-'+text,expectedRevision:doc.revision,edit:{type:'editText',layer,text}})
  const request={id,expectedRevision:doc.revision,operationId:'publish'}
  await expect(api.publishForAgent({...request,expectedRevision:1})).rejects.toMatchObject({code:'photocraft_stale'})
  await expect(api.publishForAgent(request,async()=>{throw Error('revoked')})).rejects.toThrow('revoked')
  const result=await api.publishForAgent(request)
  expect(result.contentId).toBe(result.sha256+'.png')
  expect(await service(f,actor.projectId).publishForAgent(request)).toEqual(result)
  expect((await api.get(id)).layers.find(l=>l.id===layer)?.text).toBe('Three')
  expect((await f.library.list({scope:{kind:'local'},recursive:true,category:'image',limit:50})).items).toHaveLength(1)
  const scope={...actor,operationId:'publish'},tool='photocraft_publish'
  const artifacts=[{kind:'photocraft' as const,id,revision:doc.revision},
    {kind:'library_entry' as const,id:result.entryId,parentId:result.placementId,revision:result.entryRevision}]
  const receipt={...scope,tool,artifacts,result,phase:'completed'}
  await f.creative.commit('journal',scope,[{kind:'link',id:'output',projectId:actor.projectId,expectedRevision:0,value:{objectKind:'library_entry',objectId:result.entryId,
    parentId:result.placementId,relation:'owned',access:'write'}},{kind:'operation',id:scope.operationId,projectId:actor.projectId,expectedRevision:0,value:{scope,receipt,tool,phase:'completed'}}],null)
  const verifier=createProductionCreativeDeliveryVerifier({projects:f.creative,core:{getVideoToolDataDir:()=>f.dataDirectory,
    getWorkbenchLibraryService:()=>f.library} as never,workflows:{} as never,chatText:{} as never,animation:{} as never})
  const verify=()=>verifier.aggregate(actor,[{...receipt,state:'completed',targetRefs:artifacts}])
  expect(await verify()).toMatchObject({verified:true,delivery:'ready'})
  const [record]=await photoRecords(f.creative,actor.projectId)
  await writeFile(join(f.dataDirectory,'photocraft',record!.versions.at(-1)!.source+'.pcraft'),'corrupt')
  expect(await verify()).toMatchObject({verified:false,delivery:'blocked'})
  await expect(api.publishForAgent(request)).rejects.toThrow()
},60000)
it('edits real layers and restores historical PhotoEditor bytes from independent file and copy',async()=>{
  const f=await isolated(), engine=new PhotoEditorEngine()
  const parent=await f.creative.createProject({operationId:'new',title:'PhotoEditor',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const api=service(f,parent.projectId,engine)
  const create={operationId:'test-create',title:'图片编辑器海报',width:480,height:280}
  const doc=await api.create(create)
  expect(await api.create(create)).toEqual(doc)
  expect(()=>api.assertProject('wrong')).toThrow()
  await expect(service(f,'other',engine).get(doc.id)).rejects.toThrow()
  await expect(api.create({...create,title:'Conflict'})).rejects.toThrow()
  const task=await f.creative.createTask({...parent,operationId:'board',title:'Board',kind:'canvas'}) as {workspaceItemId:string}
  await f.repository.getPrimaryWorkflow(task.workspaceItemId,(owner,now)=>({...createCanvasPrimaryWorkflow(owner,now),nodes:[{
    id:'source',type:'photocraft_source',position:{x:4,y:3},data:{label:doc.title,documentId:doc.id,sourceRevision:1},
  }]}))
  const fontFamily=(await api.fonts())[0]!
  expect(fontFamily).toBeTruthy()
  const change={id:doc.id,operationId:'type',expectedRevision:1,edit:{type:'text' as const,text:'Studio 01',fontFamily,x:10,y:110,size:40,color:'#2255ff'}}
  const updated=await api.edit(change)
  expect(updated.layers).toContainEqual(expect.objectContaining({kind:'Type',text:'Studio 01',fontFamily}))
  expect(await api.edit(change)).toEqual(updated)
  await expect(api.edit({...change,operationId:'stale'})).rejects.toMatchObject({code:'photocraft_stale'})
  let checks=0
  await expect(api.edit({...change,operationId:'cancel',expectedRevision:2},async()=>{if(++checks===2)throw Error('revoked')})).rejects.toThrow('revoked')
  expect((await api.get(doc.id)).revision).toBe(2)
  const target={id:doc.id,expectedRevision:2}
  await api.exportFile({...target,format:'psd'})
  expect((await readFile(join(f.root,'output.psd'))).subarray(0,4).toString()).toBe('8BPS')
  await api.library({...target,operationId:'library'})
  await sharp({create:{width:150,height:120,channels:3,background:'blue'}}).png().toFile(join(f.root,'input.png'))
  expect(await api.importFile({...target,operationId:'import'})).toMatchObject({width:150,height:120,revision:3})
  const restored=await api.restore({...target,expectedRevision:3,operationId:'restore',revision:2})
  expect(restored.layers).toEqual(updated.layers)
  for(const copy of [false,true]){
    const g=await isolated(),operationId=copy?'copy':'save',destination=join(f.root,operationId+'.hoodcreative')
    const input={projectId:parent.projectId,operationId,destination}
    if(copy)await f.archive.saveCopy(input);else await f.archive.saveFile(input)
    const source=join(g.root,'only.hoodcreative')
    await writeFile(source,await readFile(destination))
    const opened=await g.archive.openFile({operationId:'open',source})
    const next=service(g,opened.projectId)
    const [current]=await next.list()
    expect(current?.id===doc.id).toBe(!copy)
    expect(current?.layers).toEqual(updated.layers)
    expect(await next.versions(current!.id)).toHaveLength(4)
    const [item]=(await g.data.read()).workspaceItems
    const board=await g.repository.getWorkflow(createCanvasPrimaryWorkflow(item!.id).id)
    expect(board.nodes[0]).toMatchObject({type:'photocraft_source',data:{documentId:current!.id}})
    const changed=await next.edit({id:current!.id,operationId:'after-open',expectedRevision:4,edit:{type:'rotate'}})
    expect(changed).toMatchObject({revision:5,width:280,height:480})
    expect((await api.get(doc.id)).revision).toBe(4)
  }
  const {entry,placement} = (await f.library.list({scope:{kind:'local'},recursive:true,category:'image',limit:50})).items[0]!
  const selection={operationId:'select',id:doc.id,expectedRevision:4,entryId:entry.id,expectedEntryRevision:entry.revision,placementId:placement.id,expectedPlacementRevision:placement.revision}
  await expect(api.importLibrary({...selection,expectedEntryRevision:entry.revision+1})).rejects.toThrow()
  expect(await api.importLibrary(selection)).toMatchObject({revision:5,width:480,height:280})
  expect(await api.rename({operationId:'rename',id:doc.id,expectedRevision:5,title:'Poster'})).toMatchObject({revision:6,title:'Poster'})
  const [record]=await photoRecords(f.creative,parent.projectId)
  await writeFile(join(f.dataDirectory,'photocraft',record!.versions[0]!.source+'.pcraft'),'corrupt')
  const destination=join(f.root,'save.hoodcreative'),before=await readFile(destination)
  await expect(f.archive.saveFile({projectId:parent.projectId,operationId:'corrupt',destination})).rejects.toThrow()
  expect(await readFile(destination)).toEqual(before)
},240000)
