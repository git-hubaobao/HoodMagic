import { inspectSceneDirectory } from '../apps/video-tool/src/main/animation/remotion/ImportScene'
import { packSceneProject } from '../apps/video-tool/src/shared/animation/remotionProject'
import { withRemotionScene } from '../apps/video-tool/src/shared/animation/model'
import assert from 'node:assert/strict'
import { walkingDuck } from '../apps/video-tool/src/shared/animation/walkingDuck'
import { app } from 'electron'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { AnimationService } from '../apps/video-tool/src/main/animation/AnimationService'
import { createAnimationManagedAssets } from '../apps/video-tool/src/main/animation/AnimationManagedAssets'
import type { SoundRecipe } from '../apps/video-tool/src/main/animation/MotionSound'
import { executeAnimationNative } from '../apps/video-tool/src/main/creative/tools/NativeAnimationToolRegistry'
import { createEditingAgent } from '../apps/video-tool/src/main/creative/tools/NativeEditingAgent'
import { SqliteGenerationRepository } from '../apps/video-tool/src/main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../apps/video-tool/src/main/videoToolDataStore'
import { bundledVideoTranscoder } from '../apps/video-tool/src/main/videos/videoPreviewProxy'
import { WorkbenchLibraryService } from '../apps/video-tool/src/main/workbench/library/WorkbenchLibraryService'
import { EditProjectAssets } from '../apps/video-tool/src/main/editProjects/EditProjectAssets'
import { EditProjectMedia } from '../apps/video-tool/src/main/editProjects/EditProjectMedia'
import { EditProjectService } from '../apps/video-tool/src/main/editProjects/EditProjectService'
import type { AnimationDocument, AnimationLayer, AnimationRender } from '../apps/video-tool/src/shared/animation/contracts'

const output = resolve('output/production-agents')
const width = 1280, height = 720, fps = 24, frameCount = 96
const lime = '#DAFB46', paper = '#F6F5EB', background = '#141516'
const actor = {projectId:'motion',sessionId:'local-verification'}
const frames = (start:number,end:number,from:number,to:number) =>
  [{frame:start,value:from,easing:'ease-out' as const},{frame:end,value:to,easing:'linear' as const}]

function layer(id:string, text:string, x:number, y:number, size:number, color:string, w:number, keyframes:AnimationLayer['keyframes']={}): AnimationLayer {
  return {id,name:id,text,kind:text?'text':'shape',visible:true,startFrame:0,endFrame:frameCount,
    transform:{x,y,scale:1,rotation:0,opacity:1},color,width:w,height:text?size*1.25:size,fontSize:Math.max(8,size),keyframes}
}
function titles(index:number) {
  const strip = [
    layer('mark','',73,61,16,lime,16),
    layer('label','HOODMAGIC',178,62,23,paper,166),
    layer('count','0'+(index+1)+'   /   03',1154,62,23,paper,130),
    layer('rail','',640,658,2,'#484A45',1152),
    layer('progress','',640,658,4,lime,1152,{
      x:frames(0,95,64+index*192,64+(index+1)*192),scale:frames(0,95,Math.max(.001,index/3),(index+1)/3),
    }),
  ]
  if (index===0) return [...strip,
    ...Array.from({length:7},(_,i)=>layer('slice-'+i,'',255+i*128,360,195,lime,84,{
      y:frames(0,14+i*2,700,360), rotation:frames(0,28,0,18),
      scale:frames(24+i,40+i,1,.001),opacity:frames(32+i,40+i,1,0),
    })),
    layer('title','VIBE MOTION',640,354,148,paper,1150,{y:frames(34,56,418,354),opacity:frames(34,52,0,1)}),
    layer('tag','A   S T U D Y   I N   M O T I O N',640,474,24,lime,900,{opacity:frames(48,66,0,1)})]
  return [...strip,
    layer('section', index===1?'ORBIT':'TRACE',568,62,29,paper,143,{y:frames(0,17,72,62),opacity:frames(0,16,0,1)}),
    layer('technique',index===1?'THREE.JS':'PYTHON',707,62,23,lime,132,{opacity:frames(7,21,0,1)})]
}

function soundtrack(): SoundRecipe {
  const events: SoundRecipe['events'][number][] = []
  const chords = [[110,165,220,330],[87.31,130.81,174.61,261.63],[98,146.83,196,293.66]]
  for(let i=0;i<24;i++) {
    const chord = chords[Math.floor(i/8)]!, startMs=i*500
    events.push({startMs,durationMs:460,shape:'sine',hz:chord[0]!,gain:.19,fadeInMs:15,fadeOutMs:250},
      {startMs,durationMs:180,shape:'sine',hz:125,endHz:40,gain:.24,fadeOutMs:160},
      {startMs:startMs+250,durationMs:95,shape:'noise',hz:6800,gain:.052,fadeOutMs:90},
      {startMs:startMs+(i%2)*125,durationMs:370,shape:'triangle',hz:chord[[1,2,3,2,1,3,2,3][i%8]!]!*2,gain:.063,fadeOutMs:330})
  }
  return {title:'Motion pulse',durationMs:12000,seed:17,events}
}

async function inspect(path:string) {
  const ffmpeg = (args:string[]) => execFileSync(bundledVideoTranscoder(),['-y','-nostdin','-v','error','-i',path,...args],
    {windowsHide:true,timeout:60_000,maxBuffer:8*1024*1024})
  const samples=ffmpeg(['-map','0:a:0','-ar','48000','-ac','1','-f','f32le','-'])
  let peak=0, energy=0
  const seconds=samples.length/4/48000
  for(let i=0;i<samples.length;i+=4){
    const value=samples.readFloatLE(i)
    peak=Math.max(peak,Math.abs(value))
    energy+=value*value
  }
  const rms = Math.sqrt(energy/(samples.length/4))
  assert(Math.abs(seconds-12)<.05 && peak<1 && rms>.01)
  const pixels=ffmpeg(['-map','0:v:0','-vf','scale=96:54','-pix_fmt','gray','-f','rawvideo','-'])
  const size=96*54
  assert.equal(pixels.length,size*288)
  const unique=Array.from({length:3},(_,shot)=>new Set(Array.from({length:96},(_,i)=>{
    const start=(shot*96+i)*size
    return createHash('sha256').update(pixels.subarray(start,start+size)).digest('hex')
  })).size)
  assert(unique.every(n=>n>40))
  ffmpeg(['-vf',"select='eq(mod(n,24),12)',scale=416:234,tile=4x3:padding=4:color=gray",'-frames:v','1',join(output,'motion-contact.png')])
  return {seconds,peak,rms,frameCount:pixels.length/size,distinctFrames:unique,sha256:createHash('sha256').update(await readFile(path)).digest('hex')}
}

async function verify(){
  const directory = join(app.getAppPath(),'profile')
  assert.equal(resolve(app.getPath('userData')),resolve(directory))
  await mkdir(output,{recursive:true})
  const store = new SqliteGenerationRepository(join(directory,'generation.sqlite'))
  const data = new VideoToolDataStore(join(directory,'data.json'))
  await data.transact(x=>x)
  const forbidden = async ():Promise<never> => { throw new Error('Unexpected Canvas, external service or dialog') }
  const dialog = { showOpenDialog:forbidden,showSaveDialog:forbidden,showMessageBox:forbidden }
  const library = new WorkbenchLibraryService({dataDirectory:directory,store,readData:()=>data.readStrict(),
    transactData:update=>data.transact(update),getTextItem:async()=>undefined,listCloudConnections:async()=>[],
    listControlledArtifacts:async()=>[],cloud:{uploadFile:forbidden,headObject:forbidden},fetchImpl:forbidden,dialog})
  await library.initialize()
  const animation = new AnimationService({library,directory:join(directory,'animation'),
    assets:createAnimationManagedAssets({library,store,dialog:dialog as never,dataDirectory:directory}),
    persistence:{execute:input=>store.workbench({type:'animationCall',input})}})
  let seq=0
  const call = async<T>(name:string,args:Record<string,unknown>) => {
    console.log(name)
    return await executeAnimationNative(name,args,{animation,authorize:async()=>{},scope:{...actor,operationId:name+'-'+(++seq)}}) as T
  }
  try {
    if(process.argv.includes('--scene-only')){
      const folder=join(directory,'import-test')
      const files={
        'src/index.ts':'import {registerRoot} from "remotion"; import {Root} from "./Root"; registerRoot(Root)',
        'src/Root.tsx':`import {Composition} from "remotion"
          import Scene from "./Scene"
          export const Root=()=> <>{["First","Second"].map((id,i)=>
            <Composition key={id} id={id} component={Scene} width={640} height={360} durationInFrames={48} fps={24} defaultProps={{color:i?"#fc5130":"#20c997"}} />)}</>`,
        'src/Scene.tsx':`import {AbsoluteFill,useCurrentFrame,Img,staticFile} from "remotion"
          import {Circle} from "@remotion/shapes"
          import {TransitionSeries,linearTiming} from "@remotion/transitions"
          import {fade} from "@remotion/transitions/fade"
          import {distance} from "local-motion"
          import "./theme.css"
          export default function Scene({color}){const x=distance(useCurrentFrame());return <TransitionSeries>
          <TransitionSeries.Sequence durationInFrames={30}><AbsoluteFill className="sky"><div style={{marginTop:80,marginLeft:x}}><Circle radius={70} fill={color}/></div></AbsoluteFill></TransitionSeries.Sequence>
          <TransitionSeries.Transition presentation={fade()} timing={linearTiming({durationInFrames:12})}/>
          <TransitionSeries.Sequence durationInFrames={30}><AbsoluteFill style={{background:color}}><Img src={staticFile("logo.svg")}/></AbsoluteFill></TransitionSeries.Sequence>
          </TransitionSeries>}`,
        'src/theme.css':'.sky{background:#1a2433}',
        'public/logo.svg':'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><path fill="#fff" d="M300 100L400 180L300 260Z"/></svg>',
        'node_modules/local-motion/package.json':'{"module":"dist/index.js"}',
        'node_modules/local-motion/dist/index.js':'export const distance = frame => 20 + frame*12',
      }
      for(const [name,source] of Object.entries(files)){
        await mkdir(join(folder,name,'..'),{recursive:true})
        await writeFile(join(folder,name),source)
      }
      const scene=await inspectSceneDirectory(folder)
      assert.deepEqual(scene.options.map(o=>o.id),['First','Second'])
      const {id,...spec}=scene.options[1]!
      const first=await animation.create({...spec,operationId:'import',template:'blank',title:id})
      const imported=await animation.save({animationId:first.id,operationId:'import-source',expectedRevision:first.revision,
        content:withRemotionScene(first.content,packSceneProject({...scene.project,composition:id}))})
      const targetScene={animationId:imported.id,expectedRevision:imported.revision}
      const previews=new Set<string>()
      for(const frame of [0,23,47]){
        const preview=await animation.preview({...targetScene,frame})
        previews.add(preview.dataUrl)
        await writeFile(join(output,'project-'+frame+'.png'),Buffer.from(preview.dataUrl.split(',')[1]!,'base64'))
      }
      assert.equal(previews.size,3)
      const updated=await call<AnimationDocument>('animation_save',{...targetScene,edit:{type:'update_remotion_files',files:[{path:'src/theme.css',source:'.sky{background:#f2ebdc}'}]}})
      assert.equal(updated.revision,imported.revision+1)
      assert(!previews.has((await animation.preview({animationId:updated.id,expectedRevision:updated.revision,frame:0})).dataUrl))
      let movie=await animation.render({operationId:'multi-export',animationId:updated.id,expectedRevision:updated.revision,format:'mp4'})
      const end=Date.now()+90000
      while(!['succeeded','failed','cancelled','interrupted'].includes(movie.state)&&Date.now()<end){
        await delay(150)
        movie=(await animation.renders(updated.id)).find(item=>item.id===movie.id)!
      }
      assert.equal(movie.state,'succeeded',movie.error??movie.state)
      await copyFile((await library.managed.resolve(movie.contentId!)).filePath,join(output,'multi-scene.mp4'))
      console.log('Multi-file project, transitions, local dependencies and editing verified',movie.completedFrames)
      const blank=await call<AnimationDocument>('animation_create',{title:'Walking duck',template:'blank',width:640,height:360,frameCount:90})
      const tsx=[
        'import React from "react"',
        'import {AbsoluteFill, useCurrentFrame as useFrame, useVideoConfig} from "remotion"',
        '',
        walkingDuck.replace('Foot({offset, color})', 'Foot({offset, color}: {offset: number; color: string})')
          .replaceAll('useCurrentFrame()', 'useFrame()')
          .replace('function Scene(', 'export default function DuckScene('),
      ].join('\n')
      const doc=await call<AnimationDocument>('animation_save',{animationId:blank.id,expectedRevision:blank.revision,edit:{type:'set_remotion_scene',tsx}})
      await writeFile(join(output,'WalkingDuck.tsx'),doc.content.source,'utf8')
      const target={animationId:doc.id,expectedRevision:doc.revision}
      assert.equal(doc.revision,blank.revision+1)
      const images=new Set<string>()
      for(const frame of [0,43,89]){
        const preview=await call<{dataUrl:string}>('animation_preview',{...target,frame})
        images.add(preview.dataUrl)
        await writeFile(join(output,'duck-'+frame+'.png'),Buffer.from(preview.dataUrl.split(',')[1]!,'base64'))
      }
      assert.equal(images.size,3)
      let job=await call<AnimationRender>('animation_render',{...target,format:'mp4'})
      const deadline=Date.now()+90000
      while(!['succeeded','failed','cancelled','interrupted'].includes(job.state)&&Date.now()<deadline){
        await delay(200)
        job=(await animation.renders(doc.id)).find(r=>r.id===job.id)!
      }
      assert.equal(job.state,'succeeded',job.error??job.state)
      assert(job.contentId)
      await copyFile((await library.managed.resolve(job.contentId)).filePath,join(output,'walking-duck.mp4'))
      // Prove transforms and keyframes reach the same compositor as the exported scene.
      const layers=doc.content.layers.map(layer=>({...layer,keyframes:{opacity:[
        {frame:0,value:0,easing:'linear'},{frame:43,value:1,easing:'linear'},{frame:89,value:0,easing:'linear'}
      ]}}))
      const source=doc.content.source.replace('function Foot(', 'const random = () => 1\nfunction Foot(')
      const next=await call<AnimationDocument>('animation_save',{...target,content:{...doc.content,source,layers}})
      const preview=async(frame:number)=>(await call<{dataUrl:string}>('animation_preview',{animationId:next.id,expectedRevision:next.revision,frame})).dataUrl
      const hidden=await preview(0)
      assert.equal(await preview(89),hidden)
      assert(!images.has(hidden))
      assert(images.has(await preview(43)))
      console.log(job.environment,job.completedFrames,'opacity keyframes and local binding verified')
      return
    }
    const engines = await call('animation_motion_probe',{})
    console.log(engines)
    const shots = []
    for(const [i,title] of ['Opening','Orbit','Trace'].entries()){
      let doc = await call<AnimationDocument>('animation_create',{title,template:i?'blank':'remotion-title',width,height,frameCount})
      const target=()=>({animationId:doc.id,expectedRevision:doc.revision})
      if(i) doc = await call<AnimationDocument>('animation_motion_scene',{...target(),scene:i===1?
        {engine:'three',shape:'torus',color:lime,orbitDegrees:145,turns:-.22,cameraDistance:6,endDistance:4.2}:
        {engine:'python',color:lime,turns:1.5}})
      doc = await call<AnimationDocument>('animation_save',{...target(),content:{...doc.content,fps,background,
        layers:[...doc.content.layers.filter(l=>l.kind==='code'),...titles(i)]}})
      const job = await call<AnimationRender>('animation_render',{...target(),format:'mp4'})
      const deadline=Date.now()+75_000
      let result=job
      while(!['succeeded','failed','cancelled','interrupted'].includes(result.state) && Date.now()<deadline){
        await delay(200)
        result=(await animation.renders(doc.id)).find(r=>r.id===job.id)!
      }
      assert.equal(result.state,'succeeded',result.error??result.state)
      assert(result.contentId)
      shots.push({title,animationId:doc.id,revision:doc.revision,renderId:job.id,contentId:result.contentId})
    }
    const music=await call<{contentId:string}>('animation_sound_create',{recipe:soundtrack()})
    const hit=await call<{contentId:string}>('animation_sound_create',{recipe:{title:'Orbit accent',durationMs:720,seed:31,events:[
      {shape:'sine',startMs:0,durationMs:630,hz:990,endHz:275,gain:.15,fadeOutMs:600},
      {shape:'noise',startMs:0,durationMs:500,hz:5400,endHz:400,gain:.18,fadeOutMs:475}]}})
    const local=await call<{items:{contentId:string}[]}>('animation_sound_search',{search:'Orbit accent'})
    assert.equal(local.items[0]?.contentId,hit.contentId)
    const assets = new EditProjectAssets({directory,library:async()=>library,chooseFiles:forbidden})
    const open=()=>new EditProjectService(directory,{adoptEditProject:forbidden,getWorkflow:forbidden},undefined,undefined,assets)
    const projects=open()
    const media=new EditProjectMedia(projects,join(directory,'edit-projects','render'),async(_,source)=>assets.resolveOriginal(source),forbidden)
    const agent=createEditingAgent({directory,store,library,assets,projects,media})
    const edit=(name:string,args:Record<string,unknown>,manualApproved=false) => {
      console.log(name)
      return agent.execute(name,args,{...actor,operationId:name+'-'+(++seq)},new AbortController().signal,{manualApproved})
    }
    const editProjectId=(await edit('editing_create',{name:'Vibe Motion'})).artifacts[0]!.id
    await edit('editing_assemble',{editProjectId,expectedRevision:0,width,height,fps,clips:[
      ...shots.map(({contentId},i)=>({contentId,startMs:i*4000,outMs:4000})),
      {contentId:music.contentId,startMs:0,fadeOutMs:420},
      {contentId:local.items[0]!.contentId,startMs:4500,track:1},{contentId:hit.contentId,startMs:8000,track:1}]})
    const before=await open().get(editProjectId)
    const old={editProjectId,expectedRevision:before.revision}
    const first=(await edit('editing_preview',old)).result as {previewId:string}
    await assert.rejects(edit('editing_render',{...old,previewId:first.previewId}),/manual_approval_required/)
    await edit('editing_adjust',{...old,clipId:before.sequence.tracks[2]!.clips[0]!.id,startMs:4000})
    const after=await open().get(editProjectId)
    const current={editProjectId,expectedRevision:after.revision}
    assert.equal(after.sequence.tracks[2]!.clips[0]!.startMs,4000)
    await assert.rejects(edit('editing_render',{...current,previewId:first.previewId},true),/preview_stale/)
    type Publication={previewId:string,contentId:string,report:{frameCount:number,decoded:boolean,hasAudio:boolean,width:number,height:number}}
    const preview=(await edit('editing_preview',current)).result as Publication
    const final=(await edit('editing_render',{...current,previewId:preview.previewId},true)).result as Publication
    for(const [name,pub] of [['motion-preview',preview],['motion-final',final]] as const) {
      assert(pub.report.decoded && pub.report.hasAudio)
      assert.equal(pub.report.frameCount,288)
      assert.equal(pub.report.width,name==='motion-final'?width:width/2)
      assert.equal(pub.report.height,name==='motion-final'?height:height/2)
      await copyFile((await library.managed.resolve(pub.contentId)).filePath,join(output,name+'.mp4'))
    }
    const checks=await inspect(join(output,'motion-final.mp4'))
    const report={engines,shots,editProjectId,approval:'simulated in isolated fixture',providerCalls:0,
      unapprovedRejected:true,staleRejected:true,adjustedCueMs:[4500,4000],preview:preview.report,final:final.report,checks}
    await writeFile(join(output,'motion-report.json'),JSON.stringify(report,null,2))
    console.log(checks)
  } finally {
    await animation.dispose()
    await library.dispose()
    await store.close()
  }
}
app.on('window-all-closed',()=>{})
app.whenReady().then(verify).then(()=>app.exit(0),error=>{console.error(error);app.exit(1)})
