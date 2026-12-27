'use strict'
// Prerequisites and pinned upstream inputs: main/editProjects/opencut/README.md.
// All media is synthetic. Only native picker answers are substituted in HoodMagic.
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { pipeline } = require('node:stream/promises')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const local = createRequire(path.join(applicationRoot, 'package.json'))
const ffmpeg = local.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
const video = (...args) => execFileSync(ffmpeg, ['-nostdin','-v','error',...args],{ windowsHide:true,maxBuffer:16*1024**2 })
const fixture = path.join(root,'tmp/f-opencut')
const probe = path.join(applicationRoot,'src/main/editProjects/opencut/probe')
const run = fs.mkdtempSync(path.join(root,'tmp/project-canvas/classic-app-'))
const output = path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{ recursive:true })
const report = { status:'Failed', stage:'fixture', checks:[] }
console.log(output)
const mp4 = path.join(run,'silent.mp4'), wav = path.join(run,'tone.wav')
const sent = path.join(run,'send.hoodclassic'), returned = path.join(run,'received.hoodclassic')
const file = path.join(run,'classic.hoodcreative'), copy = path.join(run,'copy.hoodcreative')
async function classicRoundTrip() {
  const zip = await local('yauzl').openPromise(sent,{lazyEntries:true})
  const files = new Map()
  try {
    for await (const entry of zip.eachEntry()) {
      const chunks = []
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk)
      files.set(entry.fileName,Buffer.concat(chunks))
    }
  } finally {zip.close()}
  assert.equal(files.size,4)
  const manifest = JSON.parse(files.get('manifest.json'))
  const document = JSON.parse(files.get('scene.json'))
  assert.equal(manifest.format,'hoodmagic-classic')
  const media = manifest.media.map(item=>({...item,data:files.get('media/'+item.id).toString('base64')}))
  const dir = fs.mkdtempSync(path.join(fixture,'run-'))
  const env = {TEMP:dir,TMP:dir,USERPROFILE:path.join(dir,'home'),APPDATA:path.join(dir,'home/AppData/Roaming'),LOCALAPPDATA:path.join(dir,'home/AppData/Local')}
  for(const folder of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(folder,{recursive:true})
  for (const name of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData']) if (process.env[name]) env[name]=process.env[name]
  for (const input of [{id:manifest.editProjectId,document,media,target:'video'},{id:manifest.editProjectId}]) {
    fs.writeFileSync(path.join(dir,'input.json'),JSON.stringify(input))
    execFileSync(local('electron'),['--user-data-dir='+path.join(dir,'profile'),path.join(probe,'electron.cjs')],{cwd:dir,env,windowsHide:true,timeout:50000})
  }
  const first=JSON.parse(fs.readFileSync(path.join(dir,'edited.json')))
  const cold=JSON.parse(fs.readFileSync(path.join(dir,'cold.json')))
  for (const result of [first,cold]) {
    assert.equal(result.supported,true); assert.equal(result.node,'undefined'); assert.equal(result.blocked,true); assert.deepEqual(result.denied,[])
    for (const original of manifest.media) assert.deepEqual(result.media.find(a=>a.id===original.id),original)
  }
  assert.deepEqual(first.original,document)
  assert.deepEqual(first.trimmed,cold.reopened)
  const webm=path.join(output,'classic.webm')
  fs.copyFileSync(path.join(dir,'classic.webm'),webm,fs.constants.COPYFILE_EXCL)
  assert.equal(video('-i',webm,'-an','-vsync','0','-f','rawvideo','-pix_fmt','rgb24','-').length,30*320*180*3)
  report.engine={...manifest.classic,frames:30,sha256:fileHash(webm)}
  files.set('scene.json',Buffer.from(JSON.stringify(cold.reopened)))
  const archive=new (local('yazl').ZipFile)()
  const done=pipeline(archive.outputStream,fs.createWriteStream(returned,{flags:'wx'}))
  for(const [name,bytes] of files)archive.addBuffer(bytes,name)
  archive.end();await done
}
async function main() {
  execFileSync(process.execPath,[path.join(probe,'build.mjs')],{cwd:fixture,windowsHide:true})
  video('-f','lavfi','-i','color=red:s=320x180:r=25:d=1.6','-pix_fmt','yuv420p','-c:v','libx264','-n',mp4)
  video('-f','lavfi','-i','sine=frequency=440:duration=1:sample_rate=44100','-c:a','pcm_s16le','-n',wav)
  await launch({run,output,report},'source',{file,createTitle:'Classic exchange'},async d=>{
    report.stage='create synthetic multi-track edit'
    await d.main((mp4,wav,sent,returned)=>{
      const dialog=globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog=async(...args)=>({canceled:false,filePaths:args.at(-1).filters[0].extensions.includes('hoodclassic')?[returned]:[mp4,wav]})
      dialog.showSaveDialog=async(...args)=>{
        if(!args.at(-1).filters[0].extensions.includes('hoodclassic'))throw Error('Unexpected save picker')
        return {canceled:false,filePath:sent}
      }
    },mp4,wav,sent,returned)
    const prepared = await d.evaluate(async()=>{
      const api=window.videoTool
      const plugin=async body=>(await api.creative({type:'canvasPlugin',...body})).result
      const catalog=await plugin({action:'list'})
      const {id,revision}=await plugin({action:'create',pluginId:'editing',operationId:crypto.randomUUID(),title:'Cut'})
      const {project}=await api.importEditProjectAssets({editProjectId:id,expectedRevision:revision,operationId:crypto.randomUUID()})
      const picture=project.sequence.tracks[0].id
      const steps=[{kind:'settings',settings:{width:320,height:180,frameRate:{numerator:25,denominator:1}}},
        {kind:'place',trackId:picture,startMs:0,assetId:project.assets.find(a=>a.kind==='video').id,mode:'move'},
        {kind:'track',trackId:'sound',trackKind:'audio'},
        {kind:'place',trackId:'sound',startMs:0,assetId:project.assets.find(a=>a.kind==='audio').id,mode:'move'},
        {kind:'track',trackId:'sub',trackKind:'subtitle'},
        {kind:'cue',trackId:'sub',cueId:'title',cue:{text:'Classic',startMs:200,endMs:800}}]
      let current=project
      for(const edit of steps) current=(await api.applyEditProjectCommand({editProjectId:id,expectedRevision:current.revision,operationId:crypto.randomUUID(),type:'timeline',edit})).project
      const board=catalog.boards[0]
      await plugin({action:'attach',operationId:crypto.randomUUID(),pluginId:'editing',id,boardId:board.id,expectedRevision:current.revision,expectedGraphRevision:board.revision})
      return { id,revision:current.revision,projectId:catalog.project.id,boardId:board.id }
    })
    report.stage='open export panel'
    await d.click('.nav-button',['工具箱','Toolbox'])
    await d.click('.toolbox-actions .secondary-button')
    await d.click('.ve-export > button')
    await d.click('.ve-classic summary')
    report.stage='export exchange'
    await d.click('.ve-classic button',['导出副本…','Export copy…'])
    await d.wait(()=>fs.existsSync(sent),'archive',15000)
    report.checks.push('Desktop editor exported a Classic exchange file from the native board-linked timeline')
    report.stage='upstream command and cold render'
    await classicRoundTrip()
    report.checks.push('Actual pinned Classic split, OPFS cold reopen, WebM render, FFmpeg decode')
    report.stage='inspect and confirm'
    await d.click('.ve-classic button',['检查回传文件…','Check returned file…'])
    await d.wait(()=>d.find('.ve-classic .ve-primary'),'review')
    await d.capture('review')
    const current=()=>d.evaluate(id=>window.videoTool.getEditProject(id),prepared.id)
    assert.equal((await current()).revision,prepared.revision)
    await d.click('.ve-classic .ve-primary')
    await d.wait(async()=>(await current()).revision===prepared.revision+1,'native commit')
    report.edit=await current()
    assert.equal(report.edit.sequence.tracks[0].clips[0].outMs,1200)
    report.checks.push('Inspection left the original version intact. Confirmation committed exactly one native trim')
    report.stage='save native checkpoint'
    await d.evaluate(async projectId=>{const response=await window.videoTool.creative({type:'saveProjectFile',projectId,operationId:crypto.randomUUID()});if(response.error)throw Error('Save failed')},prepared.projectId)
  })
  fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL)
  await launch({run,output,report},'restored',{file:copy},async d=>{
    report.stage='cold restore'
    const restored=await d.evaluate(async()=>{
      const api=window.videoTool,[edit]=await api.listEditProjects()
      const catalog=(await api.creative({type:'canvasPlugin',action:'list'})).result
      const graph=await api.getWorkflowForCanvasItem(catalog.boards[0].id)
      const id=graph.nodes.find(n=>n.type==='edit_sequence').data.editProjectId
      const available=[]
      for(const asset of edit.assets) available.push(!(await api.getEditProjectAssetPreview({editProjectId:id,assetId:asset.id,expectedRevision:edit.revision})).missing)
      return {edit,id,available}
    })
    assert.equal(restored.id,report.edit.id)
    assert.deepEqual(restored.edit,report.edit)
    assert.deepEqual(restored.available,[true,true])
    report.checks.push('Independent profile cold restore retained Canvas binding, timeline, captions, MP4, WAV and undo state')
  })
  report.status='Passed';report.stage='complete'
}
main().catch(error=>{ report.error=String(error);console.error(error);process.exitCode=1 }).finally(()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)))
