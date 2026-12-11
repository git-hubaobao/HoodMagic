'use strict'
const { app, BrowserWindow, dialog, session } = require('electron')
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const cfg = JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
const within = (root,p) => {const r=path.relative(root,p);return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
assert.ok(within(path.join(cfg.root,'tmp'),cfg.profile) && within(path.join(cfg.root,'output'),cfg.output))
assert.equal(app.getPath('userData'),cfg.profile)
app.setAppPath(cfg.applicationRoot); app.setName('HoodMagic')
const report = { checks:[], network:[], phase:cfg.phase, userData:cfg.profile, electron:process.versions.electron,
  controller:'production Main/Preload/Renderer and IPC; OS pickers scripted, historical Canvas fixtures seeded over IPC' }
let settled=false, win, next=0, releaseExportPicker
const step = (name, data) => {report.checks.push({name,data}); console.log(`[${cfg.phase}] ${name}`)}
const done = async error => {
  if(settled)return;settled=true
  report.ok=!error
  if(error){
    report.error=String(error.stack||error)
    if(win&&!win.isDestroyed()) {
      try { report.body=await win.webContents.executeJavaScript('document.body.innerText.slice(0,4000)') } catch {}
      try { fs.writeFileSync(path.join(cfg.output,`${cfg.phase}-failure.png`),(await win.webContents.capturePage()).toPNG()) } catch {}
    }
  }
  fs.writeFileSync(path.join(cfg.output,`${cfg.phase}-report.json`),JSON.stringify(report,null,2)); app.exit(error?1:0)
}
process.on('uncaughtException',done);process.on('unhandledRejection',done)
dialog.showOpenDialog=async()=>{assert.equal(cfg.phase,'edit');return {canceled:false,filePaths:cfg.files}}
dialog.showSaveDialog=async()=>{
  const index=next++, filePath=cfg.target[index]
  assert.ok(filePath)
  // Main has read the current revision before asking for the destination. Hold
  // the dialog open until a newer committed revision exists, then really encode.
  if(index===2)await new Promise(resolve=>{releaseExportPicker=resolve})
  return {canceled:false,filePath}
}
require('node:diagnostics_channel').channel('undici:request:create').subscribe(m=>{report.network.push({method:m.request?.method,source:'main'});void done(Error('Unexpected network'))})
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms))
const wait = async (get,label,timeout=10000)=>{const limit=Date.now()+timeout;for(;;){const value=await get();if(value)return value;if(Date.now()>limit)throw Error(`Timed out: ${label}`);await delay(45)}}
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>{report.network.push({method:details.method,source:'renderer'});cb({cancel:true})})
  win=await wait(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/renderer/index.html')&&!w.webContents.isLoading()),'production main window',20000)
  win.unmaximize();win.setSize(1280,820);win.focus()
  const ev=(fn,...args)=>win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true)
  const installHelpers=()=>ev(()=>{
    window.__veAudit={
      set(selector,value){const e=document.querySelector(selector);if(!e)throw Error(selector);Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,value);e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}))},
      hit(selector,pattern){return [...document.querySelectorAll(selector)].find(e=>{
        const labelledBy=e.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent).filter(Boolean).join(' ')
        const name=e.getAttribute('aria-label')||labelledBy||e.innerText
        return e.getClientRects().length&&!e.disabled&&!e.closest('[inert]')&&(!pattern||new RegExp(pattern,'iu').test(name))
      })},
    }
  })
  await installHelpers()
  win.webContents.on('dom-ready',()=>{void installHelpers().catch(()=>{})})
  const has=(selector,pattern)=>ev((selector,pattern)=>Boolean(window.__veAudit?.hit(selector,pattern)),selector,pattern)
  const click=async(selector,pattern)=>{
    await wait(()=>has(selector,pattern),`${selector} ${pattern||''}`)
    await ev((selector,pattern)=>{const e=window.__veAudit.hit(selector,pattern);e.scrollIntoView({block:'nearest',inline:'nearest'});e.click()},selector,pattern)
  }
  const set=(s,v)=>ev((s,v)=>window.__veAudit.set(s,v),s,v)
  const capture=async name=>{
    await ev(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    fs.writeFileSync(path.join(cfg.output,`${name}.png`),(await win.webContents.capturePage()).toPNG())
  }
  const changeFor=async (project,action,label)=>{const before=(await project()).revision;await action();return wait(async()=>{const p=await project();return p.revision>before&&p},label)}
  const times=async(ms,row)=>ev((ms,row)=>{const ruler=document.querySelector('.ve-ruler'), r=ruler.getBoundingClientRect(), max=Number(ruler.getAttribute('aria-valuemax'))
    const y=(row?document.querySelector(row).getBoundingClientRect():r);return [r.left+r.width*ms/Math.max(10000,max+1500),y.top+y.height/2]},ms,row)
  const pointer=(type,p,modifiers=[])=>{const zoom=win.webContents.getZoomFactor();win.webContents.sendInputEvent({type,x:Math.round(p[0]*zoom),y:Math.round(p[1]*zoom),button:'left',clickCount:1,modifiers})}
  const seek=async ms=>{
    await ev(()=>document.querySelector('.ve-time-scroll').scrollTo({top:0,behavior:'instant'}))
    const p=await times(ms);for(const type of ['mouseMove','mouseDown','mouseUp'])pointer(type,p)
    await wait(()=>ev(ms=>Math.abs(Number(document.querySelector('.ve-ruler').getAttribute('aria-valuenow'))-ms)<16,ms),`seek ${ms}`)
  }
  if(cfg.phase==='legacy') {
    await require('./editing-workspace-legacy-audit.cjs')({ev,wait,click,has,step,capture,changeFor,seek,importBytes:fs.readFileSync(cfg.files[0],'base64')})
    assert.equal(report.network.length,0);return done()
  }
  await wait(async()=>{
    if(await has('.edit-directory'))return true
    if(await has('.nav-list button','^Video editing$|^视频剪辑$'))await click('.nav-list button','^Video editing$|^视频剪辑$')
    await delay(250);return false
  },'project directory after startup settles',18000)
  const name='Windows editing acceptance'
  const saved=cfg.phase==='restart' ? JSON.parse(fs.readFileSync(cfg.stateFile,'utf8')) : undefined
  if(!saved){
    await capture('project-directory-empty')
    await click('.edit-directory button','^New project$|^新建工程$')
    await wait(()=>has('.edit-directory-dialog input'),'new project dialog')
    await set('.edit-directory-dialog input',name)
    await click('[role=dialog] button[type=submit]')
  } else await click('.edit-directory button',`^${name}$`)
  await wait(()=>has('.ve-editor'),'standalone editor')
  const projectId=await ev(async name=>(await window.videoTool.listEditProjects()).find(p=>p.name===name).id,name)
  const project=()=>ev(id=>window.videoTool.getEditProject(id),projectId)
  const change=(action,label)=>changeFor(project,action,label)
  // Narrow and reference-window measurements are based on the actual workbench DOM.
  const layout=()=>ev(()=>{
    const rect=s=>{const e=document.querySelector(s),r=e?.getBoundingClientRect();return r&&{x:r.left,y:r.top,w:r.width,h:r.height,b:r.bottom}}
    return {viewport:[innerWidth,innerHeight],compact:document.querySelector('.ve-upper')?.dataset.compact==='true',
      bin:rect('.ve-bin'),monitor:rect('.sequence-monitor'),timeline:rect('.ve-timeline'),picture:rect('.ve-track-row[data-kind=video]'),
      audio:rect('.ve-track-row[data-kind=audio]'),trackScroller:rect('.ve-time-scroll')}
  })
  if(saved){
    const p=await project();assert.equal(p.id,saved.id);assert.deepEqual(p.sequence,saved.sequence);assert.equal(p.assets.length,4)
    const latest=await ev(id=>window.videoTool.getLatestEditProjectExport(id),projectId)
    assert.equal(latest.status,'complete');assert.equal(latest.revision,p.revision)
    const frozen=JSON.parse(fs.readFileSync(path.join(cfg.output,'edit-report.json'),'utf8')).checks.find(check=>check.name==='export 2 burn').data
    assert.deepEqual(await ev(request=>window.videoTool.getEditProjectExport(request),{editProjectId:p.id,jobId:frozen.id}),
      Object.fromEntries(Object.entries(frozen).filter(([key])=>!['revisionBeforeEncoding','retainedOlderRevision'].includes(key))))
    const undone=await change(()=>click('.ve-editor header button','^Undo$|^撤销$'),'undo after actual restart')
    assert.equal(undone.revision,p.revision+1)
    step('cold restart: sequence, assets, export receipt and continued editing', {revision:p.revision, undo:undone.revision, latest})
    assert.equal(report.network.length,0);return done()
  }
  const empty=await layout()
  assert.ok(empty.bin?.w>100&&empty.monitor?.h>100&&empty.timeline?.h>100,JSON.stringify(empty))
  await capture('1280x820-empty-editor')
  step('empty 1280×820 editor',{outer:win.getSize(),...empty})
  await change(()=>click('.ve-bin button','Import media|导入素材'),'four verified imports')
  assert.equal((await project()).assets.length,4)
  await wait(()=>has('.ve-assets .ve-asset-thumb img[src^="data:image/jpeg"]'),'real managed video poster')
  const title=async (asset, action)=>click('.ve-bin button',`${action}.*${asset}`)
  await title('A-red','Preview|预览')
  await wait(()=>ev(()=>{const v=document.querySelector('.sequence-monitor video:not([hidden])');return v&&v.readyState>=1&&v.videoWidth===128}),'Chromium opened managed source')
  await click('.sequence-monitor button','^Play preview$|^播放预览$')
  await wait(()=>ev(()=>document.querySelector('.sequence-monitor video')?.currentTime>.15),'Chromium advanced managed source playback')
  await click('.sequence-monitor button','^Back to project$|^返回工程预览$')
  step('Chromium plays the managed source and returns to project preview')
  await title('End-green','Preview|预览')
  await wait(()=>ev(()=>{const img=document.querySelector('.sequence-monitor__picture img');return img?.naturalWidth===180&&img.naturalHeight===320}),'portrait original keeps native dimensions in Chromium')
  await capture('portrait-still-source-preview')
  await click('.sequence-monitor button','^Back to project$|^返回工程预览$')
  const place=asset=>change(()=>title(asset,'Add to timeline|加入时间线'),`place ${asset}`)
  await place('A-red')
  await wait(()=>has('.ve-filmstrip img'),'real filmstrip raster')
  await seek(5000);await place('B-blue')
  const nativePatch=async(label,make)=>{
    const p=await project(), edits=make(p)
    const result=await ev(req=>window.videoTool.applyEditProjectCommand(req),{type:'patch',editProjectId:p.id,expectedRevision:p.revision,operationId:label,edits})
    await delay(120);return result.project
  }
  // Normalize the 30000/1001 source's 5.005 s to exactly 5 s for frame-count assertions.
  await nativePatch('fixture-normalize-B',p=>[{clipId:p.sequence.tracks[0].clips[1].id,outMs:5000}])
  const mark=async(start,end)=>{
    await ev(()=>document.querySelector('.ve-time-scroll').scrollTo(0,0))
    const lane='.ve-track-row[data-kind=video] .ve-lane', a=await times(start,lane), b=await times(end,lane)
    await ev(()=>{ window.__rangeEvents=[]; for(const k of ['pointerdown','pointermove','pointerup','lostpointercapture'])document.addEventListener(k,e=>window.__rangeEvents.push({k,buttons:e.buttons,shift:e.shiftKey,x:e.clientX,target:String(e.target.className)}),{capture:true}) })
    pointer('mouseMove',a,['shift']);pointer('mouseDown',a,['shift']);await delay(45)
    pointer('mouseMove',b,['shift','leftButtonDown']);await delay(75);pointer('mouseUp',b,['shift'])
    await delay(120);step('range pointer delivery',await ev(()=>window.__rangeEvents.slice(-18)))
    await wait(()=>has('.ve-range'),'range overlay inside occupied clip')
  }
  const exportMode=async(mode,index,afterFreeze)=>{
    const expected=await project()
    if(!await has('.ve-export .ve-popover'))await click('.ve-export > button')
    await wait(()=>has('.ve-export .ve-popover select'),'export mode selector ready')
    await set('.ve-export .ve-popover select',mode)
    await click('.ve-export .ve-popover button','Choose location|选择位置并导出')
    let changed
    if(afterFreeze){
      await wait(()=>releaseExportPicker,'Main reached export picker with frozen revision')
      try { changed=await afterFreeze(expected);assert.equal(changed.revision,expected.revision+1) } finally { releaseExportPicker();releaseExportPicker=undefined }
    }
    const started=await wait(async()=>{const job=await ev(id=>window.videoTool.getLatestEditProjectExport(id),projectId);return job?.fileName===path.basename(cfg.target[index])&&job},`job accepted ${mode}`)
    const job=await wait(async()=>{const job=await ev(request=>window.videoTool.getEditProjectExport(request),{editProjectId:projectId,jobId:started.id});return job.status!=='rendering'&&job},`real export ${mode}`,45000)
    assert.equal(job.revision,expected.revision)
    assert.equal(job.status,'complete',JSON.stringify(job));assert.ok(fs.statSync(cfg.target[index]).size>0)
    step(`export ${index} ${mode}`,{...job,...(changed&&{revisionBeforeEncoding:changed.revision,retainedOlderRevision:true})})
    if(await has('.ve-export .ve-popover'))await click('.ve-export > button')
  }
  await mark(2000,3000)
  let p=await change(()=>click('.ve-time-tools button','Delete, leave gap|删除留空'),'delete without ripple')
  assert.deepEqual(p.sequence.tracks[0].clips.map(c=>c.startMs),[0,3000,5000]);await exportMode('none',0)
  await change(()=>click('.ve-editor header button','^Undo$|^撤销$'),'one undo restores before range edit')
  await mark(2000,3000)
  p=await change(async()=>{await click('.ve-time-tools button','Delete options|删除选项');await click('[role=menuitem]','Ripple delete|波纹删除')},'ripple delete')
  assert.deepEqual(p.sequence.tracks[0].clips.map(c=>c.startMs),[0,2000,4000]);await exportMode('none',1)
  const addTrack=pattern=>change(async()=>{await click('.ve-time-ruler-head button','^Add track$|^添加轨道$');await click('[role=menuitem]',pattern)},pattern)
  await addTrack('Add video track|添加画面轨');await seek(1000)
  const upper=(await project()).sequence.tracks.filter(t=>t.kind==='video').at(-1)
  // Exercise the internal asset-to-position drop path with the actual rendered lane geometry.
  const bAsset=(await project()).assets.find(a=>a.name.includes('B-blue'))
  const bPosition=await times(1000,`[data-lane="${upper.id}"]`)
  await change(()=>ev((id,lane,point)=>{
    const transfer=new DataTransfer();transfer.setData('application/x-hoodmagic-editing-asset',id)
    document.querySelector(`[data-lane="${lane}"]`).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:point[0],clientY:point[1]}))
  },bAsset.id,upper.id,bPosition),'drop B-roll onto overlay at 1000ms')
  await nativePatch('trim-and-mute-overlay',p=>[{clipId:p.sequence.tracks.find(t=>t.id===upper.id).clips[0].id,outMs:1000,muted:true}])
  await seek(1300)
  await click(`[data-lane="${upper.id}"] .ve-clip-body`,'B-blue')
  await wait(()=>has('.sequence-monitor__move'),'monitor picture movement handle')
  const layer=p=>p.sequence.tracks.find(t=>t.id===upper.id).clips[0]
  const beforeMove=await project()
  const handleCenter=()=>ev(()=>{const r=document.querySelector('.sequence-monitor__move').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})
  const send=(type,point,extra={})=>win.webContents.sendInputEvent({type,...point,...extra})
  const beginMove=async()=>{const from=await handleCenter(), to={x:from.x+33,y:from.y+14};send('mouseMove',from);send('mouseDown',from,{button:'left',clickCount:1});await delay(40);send('mouseMove',to,{modifiers:['leftButtonDown']});await delay(80);return {from,to}}
  const cancelDrag=await beginMove()
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});await delay(50)
  win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'})
  send('mouseUp',cancelDrag.to,{button:'left',clickCount:1});await delay(100)
  assert.equal((await project()).revision,beforeMove.revision);assert.deepEqual(await handleCenter(),cancelDrag.from)
  const drag=await beginMove()
  assert.ok((await handleCenter()).x>drag.from.x+10,'shows a transient candidate while dragging')
  assert.equal((await project()).revision,beforeMove.revision)
  const moved=await change(()=>send('mouseUp',drag.to,{button:'left',clickCount:1}),'commit one monitor transform')
  assert.equal(moved.revision,beforeMove.revision+1);assert.ok(layer(moved).transform.x>0&&layer(moved).transform.y>0)
  const restored=await change(()=>click('.ve-editor header button','^Undo$|^撤销$'),'undo monitor transform')
  assert.deepEqual(layer(restored),layer(beforeMove));step('monitor picture drag: candidate, Escape, single revision, one undo', {x:layer(moved).transform.x,y:layer(moved).transform.y})
  await click('.ve-inspector summary','^Transform$|^画面变换$')
  await set('.ve-inspector input[name=scale]',.5);await set('.ve-inspector input[name=x]',.25)
  await change(()=>click('.ve-inspector button','Apply transform|应用变换'),'keep a B-roll inset with main picture visible')
  await seek(9000);await click('.ve-track-row[data-kind=video] .ve-time-track-select','(?:^Video|^画面) 1$');await place('End-green')
  await addTrack('Add audio track|添加音轨');await seek(0);await place('Music')
  await wait(()=>has('.ve-track-row[data-kind=audio] .ve-waveform path'),'real audio waveform')
  await click('.ve-track-row[data-kind=audio] .ve-clip-body','Music')
  await set('.ve-inspector input[name=gain]',25)
  await change(()=>click('.ve-inspector button','Apply sound|应用声音设置'),'quarter-gain music saved')
  await addTrack('Add subtitle track|添加字幕轨')
  for(const [start,end,text] of [[1100,1800,'第一句：持续旁白'],[5700,6800,'第二句：中文换行\n可以继续剪']]){
    await click('.ve-track-row[data-kind=subtitle] button','^Add subtitle$|^添加字幕$')
    await wait(()=>has('.ve-subtitle-dialog textarea'),'subtitles modal')
    await set('.ve-subtitle-dialog textarea',text);await set('.ve-subtitle-dialog input[name=start]',start);await set('.ve-subtitle-dialog input[name=end]',end)
    await change(()=>click('.ve-subtitle-dialog button','Save subtitle|保存字幕'),'save Chinese cue')
    await wait(async()=>!await has('.ve-subtitle-dialog'),'subtitle dialog closed')
  }
  await click('.ve-settings summary');await set('.ve-settings input[name=width]',320);await set('.ve-settings input[name=height]',568)
  p=await change(()=>click('.ve-settings button','Save project settings|保存工程设置'),'save portrait project settings')
  assert.deepEqual([p.sequence.settings.width,p.sequence.settings.height],[320,568])
  await seek(1300)
  const preview=await wait(()=>ev(()=>{
    const c=document.querySelector('.sequence-monitor canvas');if(!c?.width||!c.height)return false
    const ctx=c.getContext('2d'), pixel=(x,y)=>[...ctx.getImageData(Math.floor(x*c.width),Math.floor(y*c.height),1,1).data.slice(0,3)]
    const outside=pixel(.25,.5), inside=pixel(.75,.5)
    return outside[0]>180&&inside[2]>180&&{outside,inside}
  }), 'real monitor draws red main picture and blue inset across the same frame')
  step('Chromium project preview composites both picture layers',preview)
  // Measure populated layout with the main picture and audio tracks visible, plus the narrow layout.
  await ev(()=>document.querySelector('.ve-time-scroll').scrollTo(0,0));await delay(120)
  const filled=await layout();assert.ok(filled.picture.b<=filled.trackScroller.b&&filled.audio.b<=filled.trackScroller.b,JSON.stringify(filled));step('populated 1280×820 window',{outer:win.getSize(),...filled})
  await capture('1280x820')
  win.setSize(990,760);win.webContents.setZoomFactor(1.25)
  try {
    const narrow=await wait(async()=>{const l=await layout();return l.compact&&l.monitor?.h>100&&l.timeline?.h>100&&l},'compact editor at 125% application zoom')
    assert.equal(win.webContents.getZoomFactor(),1.25)
    assert.ok(narrow.viewport[0]<850&&narrow.bin?.w===0,JSON.stringify(narrow))
    await capture('990x760-125pct-compact')
    await click('.ve-editor-panels button','^Media$|^素材$')
    const drawer=await wait(async()=>{const l=await layout();return l.bin?.w>150&&l},'compact Media drawer opens')
    assert.deepEqual(drawer.monitor,narrow.monitor,'opening Media must not shift or shrink the monitor')
    assert.deepEqual(drawer.timeline,narrow.timeline,'opening Media must not shift or shrink the timeline')
    await capture('990x760-125pct-media-drawer')
    const lastTrack=await ev(()=>{
      const scroll=document.querySelector('.ve-time-scroll')
      scroll.scrollTop=scroll.scrollHeight
      const last=[...scroll.querySelectorAll('.ve-track-row')].at(-1),button=last.querySelector('.ve-time-track-select')
      const r=button.getBoundingClientRect(),s=scroll.getBoundingClientRect()
      const x=r.left+r.width/2,y=r.top+r.height/2
      return {kind:last.dataset.kind,scrollTop:scroll.scrollTop,visible:r.top>=s.top&&r.bottom<=s.bottom+1,
        hit:button.contains(document.elementFromPoint(x,y)),point:[x,y]}
    })
    assert.equal(lastTrack.kind,'subtitle');assert.ok(lastTrack.visible&&lastTrack.hit,JSON.stringify(lastTrack))
    for(const type of ['mouseMove','mouseDown','mouseUp'])pointer(type,lastTrack.point)
    await wait(()=>ev(()=>document.activeElement?.matches('.ve-track-row[data-kind=subtitle] .ve-time-track-select[aria-pressed=true]')),'select and focus the last track from compact timeline')
    await capture('990x760-125pct-last-track')
    step('compact 990×760 at 125%: Media overlays unchanged monitor and last track is interactive',{
      outer:win.getSize(),zoom:win.webContents.getZoomFactor(),closed:narrow,open:drawer,lastTrack,
    })
  } finally {
    if(await has('.ve-editor-panels button[aria-expanded=true]','^Media$|^素材$'))await click('.ve-editor-panels button[aria-expanded=true]','^Media$|^素材$')
    win.webContents.setZoomFactor(1);win.setSize(1280,820)
  }
  await exportMode('burn',2,async expected=>{
    const music=p=>p.sequence.tracks.find(t=>t.kind==='audio').clips[0]
    assert.equal(music(expected).muted,false)
    const edited=await nativePatch('fixture-newer-mute-while-exporting',()=>[{clipId:music(expected).id,muted:true}])
    assert.equal(music(edited).muted,true)
    return edited
  })
  await change(()=>click('.ve-editor header button','^Undo$|^撤销$'),'restore score for the independent soft-subtitle export')
  await exportMode('soft',3)
  p=await project();fs.writeFileSync(cfg.stateFile,JSON.stringify(p,null,2));assert.equal(report.network.length,0)
  return done()
}).catch(done)
setTimeout(()=>done(Error('Audit watchdog timed out')),135000).unref()
import(pathToFileURL(path.join(cfg.applicationRoot,'out/main/index.js')).href).catch(done)
