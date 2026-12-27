import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { registerPhotoEditor } from './registerPhotoEditor'
import { PhotoEditorService } from './PhotoEditorService'
import type { PhotoApi } from '../../shared/photo-editor'
import { imageCreationDimensions } from '../../shared/imageCreationPreferences'

it('uses current image defaults only for new blank documents without explicit dimensions', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const data = await mkdtemp(join(tmp, 'photo-preferences-'))
  const repository = new SqliteGenerationRepository(join(data, 'generation.sqlite'))
  try {
    const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(data, 'data.json')))
    const defaultSize = vi.fn(async () => imageCreationDimensions({ imageAspect: '9:16', imageResolution: '1k' }))
    const create = vi.fn(async (path: string, width: number, height: number) => {
      await sharp({ create: { width, height, channels: 3, background: 'white' } }).png().toFile(path)
    })
    const api = new PhotoEditorService({ projects, data, defaultSize, dialog: {} as never, publish: vi.fn(), engine: {
      create, edit: vi.fn(), importFile: vi.fn(), placeFile: vi.fn(),
      inspect: async path => {
        const { width, height } = await sharp(path).metadata()
        return { width, height, layers: [] }
      },
      exportFile: async (path, target) => { await sharp(path).png().toFile(target) },
    } })
    expect(imageCreationDimensions()).toEqual({ width: 1920, height: 1080 })
    const request = { operationId: 'new', title: 'New image' }
    const doc = await api.create(request)
    expect(doc).toMatchObject({ width: 540, height: 960 })
    expect(await api.create(request)).toMatchObject({ id: doc.id })
    expect(await api.create({ ...request, operationId: 'custom', width: 64, height: 80 })).toMatchObject({ width: 64, height: 80 })
    expect(defaultSize).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledTimes(2)
  } finally {
    repository.close()
    await rm(data, { recursive: true, force: true })
  }
})

it('keeps the human handoff across restarts, rejects concurrent edits and collects a copy only once',async()=>{
  const tmp=resolve('../../tmp')
  await mkdir(tmp,{recursive:true})
  const data=await mkdtemp(join(tmp,'photo-lease-'))
  const repository=new SqliteGenerationRepository(join(data,'generation.sqlite'))
  try {
    const projects=new CreativeProjectService(repository,new VideoToolDataStore(join(data,'data.json')))
    const edit=vi.fn(async()=>{})
    const api=()=>new PhotoEditorService({projects,data,dialog:{} as never,publish:vi.fn(),engine:{
      create:async path=>writeFile(path,'original'),edit,importFile:vi.fn(),placeFile:vi.fn(),
      inspect:async path=>({width:32,height:24,layers:[{kind:'Pixel',id:2,opacity:1,visible:true,name:await readFile(path,'utf8')}]}),
      exportFile:async (_,path)=>{await sharp({create:{width:32,height:24,channels:3,background:'black'}}).png().toFile(path)},
    }})
    const a=api(), doc=await a.create({operationId:'new',title:'Title'}), target={id:doc.id,expectedRevision:1}
    const token = randomUUID(), file = join(data, 'photocraft', token + '.pcraft')
    await writeFile(file, 'original')
    await projects.commit('lease', {token}, [{kind:'settings', id:'photo-desktop-' + doc.id, expectedRevision:0, value:{revision:1, token}}], {})
    const b=api(), change={...target,operationId:'desktop'}
    expect(await b.checkout(doc.id)).toBe(1)
    await expect(b.edit({...target,operationId:'edit',edit:{type:'rotate'}})).rejects.toMatchObject({code:'photocraft_busy'})
    expect(edit).not.toHaveBeenCalled()
    await expect(b.collect(change)).rejects.toThrow('Save changes')
    expect(await b.checkout(doc.id)).toBe(1)
    await writeFile(file,'edited in desktop')
    expect(await b.collect(change)).toMatchObject({revision:2,layers:[{name:'edited in desktop'}]})
    expect(await b.collect(change)).toMatchObject({revision:2})
    expect(await b.checkout(doc.id)).toBeNull()
    await projects.commit('lease-again', {token}, [{kind:'settings', id:'photo-desktop-' + doc.id, expectedRevision:2, value:{revision:2, token}}], {})
    await expect(b.release(target)).rejects.toMatchObject({code:'photocraft_stale'})
    await b.release({...target,expectedRevision:2})
    expect(await b.checkout(doc.id)).toBeNull()
    expect(await b.restore({...target,expectedRevision:2,revision:1,operationId:'undo'})).toMatchObject({revision:3,layers:[{name:'original'}]})

    await expect(b.importFile({...target,operationId:'wrong',mode:'unknown' as 'place'})).rejects.toThrow()
    await expect(b.edit({...target, expectedRevision:3, operationId:'outside', edit:{type:'stroke',layer:2,points:[[32,0]],color:'#000000',size:4}})).rejects.toThrow()
    expect(edit).not.toHaveBeenCalled()

    const image = await b.create({operationId:'legacy-photo',title:'新建 PhotoCraft 图像 2'})
    const discard = {id:image.id,operationId:'trash-photo',expectedRevision:1,restore:false}
    expect(await b.catalog({trashed:false})).toContainEqual(expect.objectContaining({
      id:image.id,title:'新建图片 2',width:32,height:24,layerCount:1,preview:expect.stringMatching(/^data:image\/webp/),
    }))
    await b.trash(discard)
    await api().trash(discard)
    expect((await b.list()).map(doc=>doc.id)).toEqual([doc.id])
    await expect(b.get(image.id)).rejects.toThrow()
    expect(await b.catalog({trashed:true})).toEqual([expect.objectContaining({id:image.id,revision:2})])
    const restore = {...discard,operationId:'restore-photo',restore:true}
    await expect(b.trash(restore)).rejects.toMatchObject({code:'photocraft_stale'})
    await b.trash({...restore,expectedRevision:2})
    expect(await b.catalog({trashed:true})).toEqual([])
    expect(await b.rename({id:image.id,operationId:'rename-photo',expectedRevision:3,title:'Portrait'}))
      .toMatchObject({title:'Portrait',revision:4,layers:image.layers})
  } finally {repository.close();await rm(data,{recursive:true,force:true})}
})

it('exposes only listed IPC actions and prevents paths, wrong senders and hidden authority parameters',async()=>{
  const handle=vi.fn(),removeHandler=vi.fn(),create=vi.fn(),fonts=vi.fn().mockResolvedValue(['Arial'])
  const dispose=registerPhotoEditor({handle,removeHandler},{create,fonts} as unknown as PhotoApi,event=>{if(!event)throw Error('untrusted')})
  const invoke=handle.mock.calls[0]![1]
  await expect(invoke(null,'create',{title:'x',operationId:'x'})).rejects.toThrow('untrusted')
  for(const action of ['constructor','__proto__','write','original','source','save','launch','inspect','assertProject'])await expect(invoke({},action,{})).rejects.toThrow()
  for(const extra of [{id:'foreign'},{projectId:'foreign'},{path:'file'}])await expect(invoke({},'create',{title:'x',operationId:'x',...extra})).rejects.toThrow()
  expect(create).not.toHaveBeenCalled()
  await expect(invoke({},'fonts',{path:'forged.ttf'})).rejects.toThrow()
  await expect(invoke(null,'fonts',{})).rejects.toThrow('untrusted')
  await expect(invoke({},'fonts',{})).resolves.toEqual(['Arial'])
  expect(fonts).toHaveBeenCalledOnce()
  await invoke({},'create',{title:'x',operationId:'x'})
  expect(create).toHaveBeenCalledExactlyOnceWith({title:'x',operationId:'x'})
  dispose()
  expect(removeHandler).toHaveBeenCalledOnce()
})
