'use strict'
// Synthetic media and two new profiles. Replace only the native dialog answers.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs'), path = require('node:path')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { observeWorkers } = require('./project-canvas-fixtures/remotion-workers.cjs')
const tmp = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(tmp, { recursive: true })
const run = fs.mkdtempSync(path.join(tmp, 'remotion-audio-'))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status:'Failed', build:fileHash(path.join(applicationRoot,'out/main/remotion-title.js')), checks:[] }
const ffmpeg = createRequire(path.join(applicationRoot, 'package.json')).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
const media = (...args) => execFileSync(ffmpeg, ['-nostdin','-v','error', ...args], { windowsHide:true, maxBuffer:32*1024**2 })
const wav = path.join(run,'tone.wav'), movie = path.join(output,'title.mp4')
const file = path.join(run,'audio.hoodcreative'), copy = path.join(run,'copy.hoodcreative')
const call = driver => (method, ...args) => driver.evaluate((method, args) => window.videoTool.animation[method](...args),method,args)
async function settle(api, animationId, renderId, until) {
  for (let i=0; i<300; i++) {
    const task = (await api('renders',animationId)).find(item=>item.id===renderId)
    if (task && [until,'failed','cancelled','succeeded'].includes(task.state)) return task
    await new Promise(done=>setTimeout(done,100))
  }
  throw Error('Render did not reach expected state')
}
function decode() {
  const rgb = media('-i',movie,'-an','-vsync','0','-f','rawvideo','-pix_fmt','rgb24','-')
  assert.equal(rgb.length, 320*180*3*30)
  const samples = media('-i',movie,'-vn','-ar','16000','-ac','1','-f','s16le','-')
  const peak = (from,to) => {
    let max=0
    for(let i=from;i<to;i++) max=Math.max(max,Math.abs(samples.readInt16LE(i*2)))
    return max
  }
  report.decoded = { frames:30, samples:samples.length/2, leading:peak(0,2500), tone:peak(4000,8800), tail:peak(10800,15500) }
  assert(report.decoded.leading<80 && report.decoded.tone>600 && report.decoded.tail<80)
}
async function exercise() {
  media('-f','lavfi','-i','sine=frequency=440:duration=1:sample_rate=48000','-c:a','pcm_s16le','-n',wav)
  await launch({run,output,report},'source',{file,createTitle:'Audio title'},async driver=>{
    const api=call(driver)
    const checkWorker=await observeWorkers(driver, report)
    await driver.main((wav,movie)=>{
      const dialog=globalThis.__mediaInAppAudit.electron.dialog
      dialog.showOpenDialog=async opts=>{
        if(opts.filters[0].extensions.join(',')!=='wav,mp3,m4a,ogg') throw Error('Unexpected picker')
        return {canceled:false,filePaths:[wav]}
      }
      dialog.showSaveDialog=async ()=>({canceled:false,filePath:movie})
    },wav,movie)
    const title=await api('create',{template:'remotion-title',operationId:randomUUID(),title:'片头',width:320,height:180,frameCount:30})
    const animationId=title.id
    const imported=await api('importAsset',{animationId,expectedRevision:title.revision,operationId:randomUUID()})
    const [original]=imported.content.assets
    assert.equal(original.sha256,fileHash(wav))
    const audio=[{id:randomUUID(),assetId:original.id,startFrame:6,durationFrames:12,trimStartSeconds:0.2,volume:0.75}]
    const edited=await api('save',{animationId,expectedRevision:imported.revision,operationId:randomUUID(),content:{...imported.content,audio}})
    const identity={animationId,expectedRevision:edited.revision}
    const frame=await api('preview',{...identity,frame:10})
    assert.match(frame.dataUrl,/^data:image\/png;base64,/)
    await checkWorker('preview')
    assert.equal((await api('readAudio',{...identity,assetId:original.id})).contentId,original.contentId)
    report.checks.push('audio-only picker, managed WAV, preview frame and playback original')
    const request={...identity,operationId:randomUUID(),format:'mp4'}
    const job=await api('render',request)
    const finished=await settle(api,animationId,job.id)
    assert.equal(finished.state,'succeeded',finished.error)
    await checkWorker('render')
    assert.equal(finished.environmentSnapshot.renderer.engine,'Remotion Player')
    assert.equal((await api('render',request)).id,job.id)
    await api('exportFile',job.id)
    assert.equal(fileHash(movie)+'.mp4',finished.contentId)
    decode()
    report.checks.push('decoded 30 frames and timed AAC soundtrack, single published original, explicit MP4 export')
    const next=await api('render',{...request,operationId:randomUUID()})
    assert.equal((await settle(api,animationId,next.id,'rendering')).state,'rendering')
    await api('cancel',next.id)
    const cancelled=await settle(api,animationId,next.id)
    assert.equal(cancelled.state,'cancelled'); assert(!cancelled.contentId && !cancelled.entryId)
    await checkWorker('cancel')
    report.checks.push('cancel during rendering without output')
    // Close only the isolated worker window created for this synthetic job.
    const broken=await api('render',{...request,operationId:randomUUID()})
    assert.equal((await settle(api,animationId,broken.id,'rendering')).state,'rendering')
    const removed=await driver.main(()=>{
      const {BrowserWindow}=globalThis.__mediaInAppAudit.electron
      const workers=BrowserWindow.getAllWindows().filter(w=>!w.isVisible() && w.webContents.getURL().startsWith('data:text/html') && w.webContents.getURL().includes('__hoodAnimationFrame'))
      if(workers.length!==1)return false
      workers[0].destroy()
      return true
    })
    assert.equal(removed,true)
    const failed=await settle(api,animationId,broken.id)
    assert.equal(failed.state,'failed'); assert(!failed.contentId && !failed.entryId)
    await checkWorker('unexpected-close')
    assert.equal((await api('get',animationId)).revision,identity.expectedRevision)
    assert.equal((await api('renders',animationId)).find(r=>r.id===job.id).contentId,finished.contentId)
    // The previous preview at frame 10 is cached. Force a fresh worker after failure.
    assert.match((await api('preview',{...identity,frame:20})).dataUrl,/^data:image\/png;base64,/)
    await checkWorker('recovery')
    if (report.windowsWorkers) report.checks.push('Windows restricted token, low integrity, Job membership and renderer release in five operations')
    report.interruptedWorker=failed.error
    report.checks.push('unexpected worker window closure preserved the prior render and editable source, then preview recovered')
    report.assets=await driver.evaluate(async result=>{
      const api=window.videoTool
      const rows=await api.listWorkbenchLibrary({scope:{kind:'local'},category:'video',recursive:true})
      const {entry,placement}=rows.items.find(row=>row.entry.id===result.entryId)
      const selection={entryId:entry.id,placementId:placement.id,expectedEntryRevision:entry.revision,expectedPlacementRevision:placement.revision}
      const creative=async request=>{
        try {return (await api.creative(request)).result}
        catch (error) { throw Error([request.type,request.action,String(error)].join(' ')) }
      }
      const catalog=await creative({type:'canvasPlugin',action:'list'})
      const board=catalog.boards[0]
      const adopted=await creative({type:'adoptAnimation',request:{operationId:crypto.randomUUID(),renderId:result.id,target:{kind:'canvas',workspaceItemId:board.id,expectedGraphRevision:board.revision}}})
      const cut=await creative({type:'canvasPlugin',action:'create',pluginId:'editing',title:'Cut',operationId:crypto.randomUUID()})
      const input={editProjectId:cut.id,expectedRevision:cut.revision,operationId:crypto.randomUUID(),selection}
      const {project}=await api.referenceEditProjectAsset(input)
      const [asset]=project.assets
      const placed=await api.applyEditProjectCommand({editProjectId:cut.id,operationId:crypto.randomUUID(),expectedRevision:project.revision,type:'timeline',
        edit:{kind:'place',trackId:project.sequence.tracks[0].id,assetId:asset.id,startMs:0,mode:'move'}})
      await creative({type:'saveProjectFile',projectId:catalog.project.id,operationId:crypto.randomUUID()})
      return {hasAudio:asset.hasAudio,source:entry.source.fileId,adopted:adopted.contentId,cut:placed.project.sequence.tracks[0].clips[0].source.assetId}
    },{id:job.id,entryId:finished.entryId})
    assert.deepEqual(report.assets,{hasAudio:true,source:finished.contentId,adopted:finished.contentId,cut:finished.contentId})
    report.checks.push('same managed MP4 in local library, Canvas and EditProject')
  })
  fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL)
  await launch({run,output,report},'restored',{file:copy},async driver=>{
    const api=call(driver), [title]=await api('list'), doc=await api('get',title.id)
    const [asset]=doc.content.assets
    assert.equal(asset.sha256,fileHash(wav))
    assert.equal(doc.content.audio[0].assetId,asset.id)
    const identity={animationId:title.id,expectedRevision:doc.revision}
    assert.equal((await api('readAudio',{...identity,assetId:asset.id})).contentId,asset.contentId)
    assert.match((await api('preview',{...identity,frame:10})).dataUrl,/^data:image\/png;base64,/)
    const jobs=await api('renders',title.id)
    assert.equal(jobs.length,3)
    assert.equal(jobs.filter(j=>j.state==='failed'&&!j.contentId).length,1)
    assert.equal(jobs.find(j=>j.state==='succeeded').contentId,report.assets.cut)
    assert.equal(jobs.filter(j=>j.state==='cancelled').length,1)
    const restored=await driver.evaluate(async()=>{
      const api=window.videoTool, [cut]=await api.listEditProjects()
      const board=(await api.creative({type:'canvasPlugin',action:'list'})).result.boards[0]
      return {cut:cut.sequence.tracks[0].clips[0].source.assetId,hasAudio:cut.assets[0].hasAudio,
        video:(await api.getWorkflowForCanvasItem(board.id)).nodes.some(n=>n.type==='video_asset')}
    })
    assert.deepEqual(restored,{cut:report.assets.cut,hasAudio:true,video:true})
    report.checks.push('cold reopen in independent profile, WAV and MP4 identities, clip, Canvas and cancellation preserved')
  })
  const leftovers=fs.readdirSync(run,{recursive:true}).filter(name=>/(video-silent\.mp4|original\.mp4)$/i.test(name))
  assert.deepEqual(leftovers,[])
  assert.deepEqual(fs.readdirSync(run,{recursive:true}).filter(name=>name.replaceAll('\\','/').includes('/animation/job-')),[])
  report.checks.push('no scratch directory or MP4 after success, cancellation or an unexpected window closure')
}
exercise().then(()=>report.status='Passed').catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'remotion-audio.json'),JSON.stringify(report,null,2));console.log(output,report.status,report.checks,report.error??'')
})
