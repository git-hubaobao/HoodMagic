'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')
const { withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')
const base = path.join(root,'tmp/project-canvas')
fs.mkdirSync(base,{recursive:true})
const run=fs.mkdtempSync(path.join(base,'anim-library-'))
const output=path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const ffmpeg=createRequire(path.join(applicationRoot,'package.json')).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
const file=path.join(run,'source.hoodcreative'), wav=path.join(run,'tone.wav')
const report={status:'Failed',stage:'synthetic media',checks:[],realAPI:'Unrun'}
const context={run,output,report}
const inspect=(driver,id)=>driver.evaluate(async id=>{
  const api=window.videoTool.animation
  const doc=await api.get(id)
  const [asset]=doc.content.assets
  if (!asset) return {assets:0}
  const original=await api.readAudio({animationId:id,expectedRevision:doc.revision,assetId:asset.id})
  return {id,revision:doc.revision,assets:doc.content.assets.length,sha256:asset.sha256,assetId:asset.id,
    track:doc.content.audio[0]?.assetId,contentId:original.contentId,source:asset.contentId}
},id)
async function main(){
  execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=440:duration=1:sample_rate=48000','-c:a','pcm_s16le','-n',wav],{windowsHide:true})
  await launch(context,'source',{file,createTitle:'Local animation'},async d=>withDiagnostics(d,report,async()=>{
    report.stage='import local audio'
    const api=toolbox(d,report), catalog=await api.list()
    const doc=await api.create('animation','音轨测试')
    await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},wav)
    await d.evaluate(async()=>window.videoTool.importWorkbenchLibrary({operationId:crypto.randomUUID(),
      target:{scope:{kind:'local'},folderId:null},source:{kind:'native_picker'}}))
    await d.wait(()=>d.evaluate(async()=> (await window.videoTool.listWorkbenchLibrary({scope:{kind:'local'},category:'audio'})).items.length===1),'managed WAV')
    report.stage='local library replacement'
    const readEntry=()=>d.evaluate(async()=> (await window.videoTool.listWorkbenchLibrary({scope:{kind:'local'},category:'audio'})).items[0])
    const before=await readEntry()
    const replaced=path.join(run,'second.wav')
    execFileSync(ffmpeg,['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=880:duration=1:sample_rate=48000','-c:a','pcm_s16le','-n',replaced],{windowsHide:true})
    await d.click('.nav-button',['素材库','Library','Assets'])
    await d.click('.library-card-preview')
    await d.click('.library-dialog-footer button',['引用与替换','References'])
    await d.wait(()=>d.find('.library-usage button'),'managed original')
    await d.capture('original')
    const choose=path=>d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},path)
    await choose(replaced)
    await d.click('.library-usage button',['替换库中原件','Replace original'])
    const changed=await d.wait(async()=>{const item=await readEntry();return item.entry.revision>before.entry.revision && item},'replacement receipt')
    assert.equal(changed.entry.id,before.entry.id)
    assert.equal(changed.placement.id,before.placement.id)
    assert.notEqual(changed.entry.source.fileId,before.entry.source.fileId)
    await d.wait(()=>d.evaluate(()=>!document.querySelector('.library-usage')),'preview refreshed')
    await d.click('.library-dialog-footer button',['引用与替换','References'])
    await d.click('.library-usage button',['重新关联原件','Relink original'])
    await d.wait(async()=>(await readEntry()).entry.revision>changed.entry.revision,'relink same content')
    await d.key('Escape')
    report.checks.push('replacement and identical original relink keep local entry and placement')
    await d.main(()=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>{throw Error('Unexpected second file dialog')}})
    report.stage='pick and cancel'
    await d.click('.nav-button',['工具箱','Toolbox'])
    await d.click('.toolbox-list button',['打开原作: '+doc.title,'Open original: '+doc.title])
    const open=async()=>{
      await d.click('[data-animation-library]')
      await d.wait(()=>d.find('.animation-library-picker section button'),'local picker entry')
    }
    await open()
    await d.capture('picker')
    await d.click('.animation-library-picker header button')
    assert.equal((await inspect(d,doc.id)).assets,0)
    report.checks.push('picker cancelled without asset changes')
    report.stage='select and add track'
    await open()
    await d.click('.animation-library-picker section button')
    await d.wait(()=>d.evaluate(()=>{
      const err=document.querySelector('.animation-library-picker [role=alert],.animation-error')
      if(err)throw Error(err.textContent)
      return !!document.querySelector('.animation-assets button')
    }),'asset attached')
    await d.click('.animation-assets button',['添加音轨','Add soundtrack'])
    await d.click('.animation-header button',['保存','Save'])
    await d.wait(async()=>!!(await inspect(d,doc.id)).track,'saved soundtrack')
    await d.capture('track')
    const saved=await inspect(d,doc.id)
    assert.equal(saved.sha256,fileHash(replaced))
    assert.equal(saved.assets,1)
    assert.equal(saved.track,saved.assetId)
    assert.equal(saved.contentId,saved.source)
    report.saved=saved
    report.checks.push('library WAV, managed identity and saved soundtrack')
    report.stage='history without renders'
    await d.click('.animation-header button',['版本','Versions'])
    await d.click('.animation-history button[aria-pressed]',undefined,1)
    const first=await d.wait(()=>d.evaluate(()=>{
      const img=document.querySelector('.animation-history-frame img')
      return img?.naturalWidth && img.alt
    }),'unrendered historical version')
    await d.capture('history-frame')
    await d.evaluate(()=>{
      const slider=document.querySelector('.animation-history-frame input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,slider.max)
      slider.dispatchEvent(new Event('input',{bubbles:true}))
    })
    await d.wait(()=>d.evaluate(first=>{
      const img=document.querySelector('.animation-history-frame img')
      return img?.naturalWidth && img.alt!==first
    },first),'historical final frame')
    await d.click('[aria-label="关闭版本"],[aria-label="Close versions"]')
    assert.deepEqual(await inspect(d,doc.id),saved)
    report.checks.push('unrendered historical first and last frame with current soundtrack unchanged')
    await d.click('.animation-header button',['返回来源','Back to source'])
    await d.wait(()=>d.evaluate(()=>!document.querySelector('.animation-editor')),'editor closed')
    report.stage='checkpoint'
    const receipt=await d.evaluate(async projectId=>(await window.videoTool.creative({type:'saveProjectFile',projectId,operationId:crypto.randomUUID()})).result,catalog.project.id)
    assert.equal(receipt.projectId,catalog.project.id)
  }))
  report.stage='cold open'
  const moved=path.join(run,'transfer.hoodcreative')
  fs.copyFileSync(file,moved,fs.constants.COPYFILE_EXCL)
  await launch(context,'cold',{file:moved},async d=>{
    report.restored=await inspect(d,report.saved.id)
    assert.deepEqual(report.restored,report.saved)
    report.checks.push('file-only transfer keeps original, asset ID and track')
  })
  report.stage='complete'
  report.status='Passed'
}
main().catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2))
  console.log(output,report.status,report.stage,report.error??'')
})
