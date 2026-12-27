import { mkdir, mkdtemp, readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAnimationContent } from '../../shared/animation/model'
import type { AnimationDocument } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { executeAnimationNative,validateAnimationNativeInput } from '../creative/tools/NativeAnimationToolRegistry'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'
import { motionResultSchemas } from '../creative/tools/NativeMotionAgent'
import { compileAnimation } from './AnimationCompiler'
import { AnimationService } from './AnimationService'
import { prepareMotionScene, motionProbe, blenderScene } from './MotionScene'
import { blenderFrames } from './MotionBlender'
import { synthesizeSound, type SoundRecipe } from './MotionSound'
import { pythonPath } from './MotionRunner'
import { verifyAnimationAudio } from './AnimationAudio'

const recipe:SoundRecipe = {title:'双击',durationMs:300,seed:29,events:[
  {shape:'sine',hz:1200,endHz:260,startMs:0,durationMs:90,gain:.5},
  {shape:'noise',hz:4000,endHz:1100,startMs:200,durationMs:95,gain:.28},
]}
const directory = async () => {
  const parent=resolve('../../tmp/motion-native')
  await mkdir(parent,{recursive:true})
  return mkdtemp(join(parent,'run-'))
}
const blank = {...createAnimationContent('offline','blank',x=>x),width:160,height:96,frameCount:3}
const cleanup: Array<()=>Promise<void>> = []
afterEach(async()=>{for(const action of cleanup.splice(0).reverse()) await action()})
async function fixture() {
  const profile=await directory()
  const store=new SqliteGenerationRepository(join(profile,'work.sqlite'))
  cleanup.push(()=>store.close())
  let data=createDefaultVideoToolData()
  const forbidden=vi.fn(async()=>{throw new Error('No remote, file picker, provider or other plugin allowed.')})
  const library=new WorkbenchLibraryService({dataDirectory:profile,store,readData:async()=>data,transactData:async fn=>{data=fn(data)},
    listCloudConnections:async()=>[],listControlledArtifacts:async()=>[],getTextItem:async()=>undefined,
    cloud:{uploadFile:forbidden,headObject:forbidden},dialog:{showOpenDialog:forbidden,showSaveDialog:forbidden,showMessageBox:forbidden},fetchImpl:forbidden})
  cleanup.push(()=>library.dispose())
  await library.initialize()
  const animation=new AnimationService({library,directory:join(profile,'animation'),assets:{read:forbidden,import:forbidden,publish:forbidden,exportFile:forbidden},
    persistence:{execute:input=>store.workbench({type:'animationCall',input})}})
  cleanup.push(()=>animation.dispose())
  const call=(name:string,args:Record<string,unknown>,operationId:string)=>executeAnimationNative(name,args,{
    animation,authorize:async()=>{},scope:{projectId:'motion',sessionId:'local',operationId} as never})
  return {library,animation,call,forbidden}
}
describe('local motion authoring and audio stems',()=>{
  it('creates a blank document and saves a bounded Three.js shot, leaving an existing editor lease intact',async()=>{
    const {call,animation,forbidden}=await fixture()
    const doc=await call('animation_create',{title:'Orbit',template:'blank',frameCount:120},'make') as AnimationDocument
    const args={animationId:doc.id,expectedRevision:doc.revision,scene:{engine:'three',shape:'torus',orbitDegrees:120,endDistance:4}}
    const shot=await call('animation_motion_scene',args,'draft') as AnimationDocument
    expect(shot.revision).toBe(doc.revision+1)
    expect(shot.content.source).toContain('const mesh=')
    expect((await animation.compile({animationId:doc.id,expectedRevision:shot.revision})).ok).toBe(true)
    await expect(call('animation_motion_scene',args,'stale')).rejects.toThrow()
    await animation.editorLease({action:'acquire',animationId:doc.id,editorId:'human'})
    await expect(call('animation_motion_scene',{...args,expectedRevision:shot.revision},'busy')).rejects.toThrow()
    expect((await animation.get(doc.id)).revision).toBe(shot.revision)
    expect(forbidden).not.toHaveBeenCalled()
  })
  it('creates an exact sound selection, imports it into a Remotion title and keeps it across a title edit',async()=>{
    const {call,animation,library,forbidden}=await fixture()
    const result=await call('animation_sound_create',{recipe},'sfx') as Awaited<ReturnType<AnimationService['soundCreate']>>
    validateNativeDomainSchema(motionResultSchemas.animation_sound_create!,result)
    const original=await library.managed.resolve(result.contentId)
    const candidates=await call('animation_sound_search',{search:'双击'},'find')
    validateNativeDomainSchema(motionResultSchemas.animation_sound_search!,candidates)
    expect(candidates).toMatchObject({items:[{selection:result.selection,rights:'unconfirmed',sha256:result.sha256}]})
    expect(await call('animation_sound_search',{search:'其他'},'none')).toEqual({items:[]})
    await expect(call('animation_sound_search',{scope:{kind:'cloud'}},'cloud')).rejects.toThrow()
    expect(await readFile(original.filePath)).toEqual(synthesizeSound(recipe).bytes)
    if (process.platform==='win32') await verifyAnimationAudio(original.filePath)
    const title=await call('animation_create',{title:'片头',template:'remotion-title',frameCount:90},'title') as AnimationDocument
    const withAudio=await animation.importAsset({operationId:'import',animationId:title.id,expectedRevision:title.revision,selection:result.selection})
    const track={id:'sound-a',assetId:withAudio.content.assets[0]!.id,startFrame:0,durationFrames:9,trimStartSeconds:0,volume:1}
    const saved=await call('animation_save',{animationId:title.id,expectedRevision:withAudio.revision,content:{...withAudio.content,audio:[track]}},'sound') as AnimationDocument
    const edited=await call('animation_save',{animationId:title.id,expectedRevision:saved.revision,content:{...saved.content,layers:saved.content.layers.map(l=>l.kind==='text'?{...l,text:'新片头'}:l)}},'edited') as AnimationDocument
    expect(edited.content.audio).toEqual([track])
    expect(edited.content.layers.some(l=>l.text==='新片头')).toBe(true)
    expect(forbidden).not.toHaveBeenCalled()
  })
  it('rejects script, URL, path, forged editor, invalid cues and clipping',async()=>{
    for(const extra of [{script:'run.py'},{url:'https://example.invalid'},{path:'../outside'},{editorId:'other'}])
      expect(()=>validateAnimationNativeInput('animation_motion_scene',{animationId:'a',expectedRevision:1,scene:{engine:'blender',...extra}})).toThrow()
    expect(()=>synthesizeSound({...recipe,durationMs:285})).toThrow()
    expect(()=>synthesizeSound({...recipe,events:Array(4).fill(recipe.events[0])})).toThrow()
    await expect(prepareMotionScene(blank,{engine:'three',imageAssetId:'missing'})).rejects.toThrow()
    expect(()=>blenderScene({...blank,source:'// HoodMagic Motion v1 {"engine":"blender","path":"x"}\nfunction render(){ throw Error("Blender requires the native motion renderer") }'})).toThrow()
  })
  it.runIf(process.env.HOODMAGIC_TEST_MOTION_ENGINES==='1')('probes the local installations, uses Python and renders a real Blender sequence',async()=>{
    const engines=await motionProbe()
    validateNativeDomainSchema(motionResultSchemas.animation_motion_probe!,engines)
    expect(engines.python.available).toBe(true)
    expect(engines.blender.available).toBe(true)
    const curve=await prepareMotionScene(blank,{engine:'python',turns:.5})
    expect((await compileAnimation(curve.source)).ok).toBe(true)
    expect(await pythonPath(10,1)).toEqual(await pythonPath(10,1))
    const controller=new AbortController()
    const shot=await prepareMotionScene(blank,{engine:'blender',shape:'icosahedron',orbitDegrees:70})
    const root=await directory(),producer=await blenderFrames(root,shot,controller.signal)
    try {
      const first=await producer.frame(0),end=await producer.frame(2)
      expect(first.rgba.byteLength).toBe(blank.width*blank.height*4)
      expect(first.png).not.toEqual(end.png)
      expect(await readdir(join(root,'blender-sources'))).toHaveLength(1)
    } finally { await producer.dispose() }
    controller.abort()
    await expect(blenderFrames(root,shot,controller.signal)).rejects.toThrow()
  },60000)
})
