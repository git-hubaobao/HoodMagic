'use strict'
// U06. Real development Electron, WARP, local exports and a file-only restart.
// No remote models, credentials, picker automation or real profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')

fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
const run = fs.mkdtempSync(path.join(root, 'tmp/agentic-'))
const output = path.join(root, 'output/ux-20261216/C', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const file = path.join(run, 'Director.hoodcreative')
const report = { status: 'Failed', modelCalls: 'Unrun', checks: [], build: {} }
const context = { run, output, report }
const packaged = process.argv.includes('--packaged')
if(packaged) report.build.asar=fileHash(path.join(applicationRoot,'release/win-unpacked/resources/app.asar'))
const save = () => fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
const step = name => { report.stage = name; console.log(name); save() }

async function editor(driver, fresh) {
  await driver.surface(1440, 900)
  await driver.click('.nav-button', ['工具箱', 'Toolbox'])
  await driver.click('[data-return="dir:director"]')
  await driver.click(fresh ? '.director-catalog-header .primary-button' : '.director-scene-open')
  return driver.wait(() => driver.evaluate(() => {
    const editor = document.querySelector('.hm-agentic')
    return editor?.querySelector('canvas')?.width && editor.dataset.sceneId
  }), 'Director viewport and scene identity')
}

async function arrange(d) {
  const initial=fileHash(file)
  report.displays=await d.main(()=>globalThis.__mediaInAppAudit.electron.screen.getAllDisplays().map(({bounds,scaleFactor})=>({bounds,scaleFactor})))
  step('Open upstream editor')
  const id = await editor(d,true)
  report.id = id
  const read = () => d.evaluate(id=>window.videoTool.getDirectorScene(id),id)
  assert.equal((await read()).content.desk.format,'agentic-3d-director/v1')
  await d.capture('01-editor')
  await d.click('.hm-agentic button[aria-label="添加角色"]')
  await d.click('.hm-agentic [aria-label="选择角色体型"] button:nth-child(2)')
  await d.click('.hm-agentic .top-bar-actions button:last-child')
  const saved=await d.wait(async()=>{const s=await read();return s.content.desk.project.objects.length===3 && s},'Saved second actor')
  report.objects=saved.content.desk.project.objects
  await d.capture('02-actors')
  step('Pose actor 02 and edit the first walking keyframe')
  await d.click('.hm-agentic .character-inspector button',['姿势'])
  await d.click('.hm-agentic .preset-grid button',['行走'])
  await d.click('.hm-agentic button[aria-label="动画时间轴"]')
  await d.click('.animation-timeline-create-actions button',['新建轨道'])
  const height='.hm-agentic input[aria-label="轨迹关键帧位置 Y"]'
  const changeHeight=async value=>{
    await d.click(height)
    await d.key('A',['control'])
    await d.type(value)
    await d.key('Tab')
    assert.equal(await d.evaluate(sel=>Number(document.querySelector(sel).value),height),Number(value))
  }
  await changeHeight('0.6631')
  await d.wait(()=>d.evaluate(()=>document.querySelector('.hm-agentic[data-dirty="false"], .hm-agentic .desk-error')!==null),'autosave or warning')
  await d.capture('02-walk')
  assert.equal(await d.evaluate(()=>document.querySelector('.hm-agentic .desk-error')?.textContent ?? ''),'')
  const track=(await read()).content.desk.project.timeline.tracks[0]
  assert.equal(track.motion,'walk')
  assert.equal(track.preset,'line')
  assert.equal(track.orientToPath,true)
  assert.equal(track.keyframes[0].transform.position[1],0.6631)
  report.autosavedProject=(await read()).content.desk.project
  report.checks.push('Walk preset and line trajectory autosaved at Y=0.6631')
  step('Reject a mismatched checkpoint reply and retry the same operation')
  // Change only the returned copy in this isolated test process. Keep the
  // persisted checkpoint and the production save handler untouched.
  await d.main(sceneId=>{
    const handlers=globalThis.__mediaInAppAudit.electron.ipcMain._invokeHandlers
    const channel='hoodmagic:director:checkpoint'
    const original=handlers.get(channel)
    const calls=globalThis.__mediaInAppAudit.deskCheckpointCalls=[]
    handlers.set(channel,async(event,input)=>{
      const reply=await original(event,input)
      if(input.sceneId!==sceneId || !reply.ok) return reply
      calls.push(input.operationId)
      if(calls.length===1) {
        const copy=structuredClone(reply)
        copy.value.content.desk.project.timeline.tracks[0].keyframes[0].transform.position[1]=99
        return copy
      }
      handlers.set(channel,original)
      return reply
    })
  },id)
  await changeHeight('0.25')
  await d.wait(()=>d.evaluate(()=>document.querySelector('.hm-agentic[data-dirty="true"] .desk-error')?.textContent.includes('保存回执')),'specific warning')
  await d.capture('02-retry')
  await d.click('.hm-agentic .desk-error button',['重试保存'])
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.hm-agentic[data-dirty="false"]') && !document.querySelector('.desk-error')),'retry success')
  const calls=await d.main(()=>globalThis.__mediaInAppAudit.deskCheckpointCalls)
  assert.equal(calls.length,2)
  assert.equal(calls[0],calls[1])
  assert.equal((await read()).content.desk.project.timeline.tracks[0].keyframes[0].transform.position[1],0.25)
  report.checks.push('Changed Y in one test response was rejected, retry reused operation ID and saved Y=0.25')
  await changeHeight('0.125')
  await d.click('.hm-agentic .top-bar-actions button:last-child')
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.hm-agentic[data-dirty="false"]')),'manual save')
  const project=(await read()).content.desk.project
  report.objects=project.objects
  report.timeline=project.timeline
  assert.equal(report.timeline.tracks[0].keyframes[0].transform.position[1],0.125)
  assert.equal(report.objects.find(o=>o.id===track.objectId).characterRig.posePresetId,'walk')
  assert.deepEqual(await d.evaluate(id=>window.videoTool.listDirectorRecoveries(id),id),[])
  step('Record the Agentic timeline from the viewport')
  await d.click('.hm-agentic [aria-label="播放动画"]')
  await d.wait(()=>d.evaluate(()=>Number(document.querySelector('.hm-agentic input[aria-label="当前时间"]').value)>0),'moving playhead')
  await d.click('.hm-agentic [aria-label="暂停动画"]')
  await d.capture('02-timeline')
  await d.main(dir=>{
    globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async opt=>({canceled:false,filePath:dir+'/timeline.'+opt.filters[0].extensions[0]})
  },output)
  await d.click('.hm-agentic [aria-label="导出时间轴视频"]')
  const movie=await d.wait(()=>['webm','mp4'].map(ext=>path.join(output,'timeline.'+ext)).find(f=>fs.existsSync(f)&&fs.statSync(f).size>1024),'timeline WebM or MP4',50000)
  await d.wait(()=>d.evaluate(()=>!document.querySelector('.hm-agentic button[aria-label="导出时间轴视频"]')?.disabled),'recording completed')
  const ffmpeg=require('node:module').createRequire(path.join(applicationRoot,'package.json')).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  require('node:child_process').execFileSync(ffmpeg,['-v','error','-xerror','-i',movie,'-f','null','-'],{windowsHide:true})
  report.movie={bytes:fs.statSync(movie).size,sha256:fileHash(movie)}
  await d.click('.hm-agentic button[aria-label="动画时间轴"]')
  await d.click('.hm-agentic .mode-toggle button:last-child')
  await d.capture('03-camera')
  for (const [w,h] of [[1280,820],[800,640]]) {
    await d.surface(w,h)
    await d.capture('04-camera-'+w)
  }
  await d.click('.hm-agentic .top-bar-left button')
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.director-scene-open')),'Return to catalog')
  await d.key('S',['control'])
  await d.wait(()=>!fs.existsSync(file+'.lock') && fileHash(file)!==initial,'File checkpoint',30000)
}
async function reopen(d) {
  const id=await editor(d,false)
  assert.equal(report.id,id)
  const saved=await d.evaluate(id=>window.videoTool.getDirectorScene(id),id)
  assert.deepEqual(saved.content.desk.project.objects,report.objects)
  assert.deepEqual(saved.content.desk.project.timeline,report.timeline)
  report.checks.push('Manual save at Y=0.125 retained identical timeline and actor poses after file-only restart')
  await d.capture('05-reopened')
  step('Import browser project as an independent scene')
  const json=path.join(run,'browser.json')
  const project=saved.content.desk.project
  project.objects[0].name='来自浏览器'
  project.objects[0].characterRig.rigType='ue4-mannequin'
  fs.writeFileSync(json,JSON.stringify(project))
  await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},json)
  await d.click('.hm-agentic .top-bar-actions button:first-child')
  const next=await d.wait(()=>d.evaluate(old=>{
    const el=document.querySelector('.hm-agentic')
    return el?.dataset.sceneId!==old && el?.dataset.sceneId
  },id),'new browser scene')
  const imported=await d.evaluate(id=>window.videoTool.getDirectorScene(id),next)
  assert.deepEqual(imported.content.desk.project,project)
  assert.deepEqual((await d.evaluate(id=>window.videoTool.getDirectorScene(id),id)).content.desk.project.objects,report.objects)
  report.imported=next
  const obj=path.join(run,'triangle.obj')
  fs.writeFileSync(obj,'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')
  await d.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},obj)
  await d.click('.hm-agentic [aria-label="导入本地模型"]')
  await d.wait(()=>d.evaluate(async id=>(await window.videoTool.getDirectorScene(id)).content.desk.project.assets.length===1,next),'import local OBJ')
  await d.capture('06-import')
  if (process.argv.includes('--matrix')) await matrix(d,next)
  if (process.argv.includes('--restore-fixture')) await restoreFixture(d,next)
}
// Optional local JSON fixture from a prior failed autosave in an isolated test profile.
async function restoreFixture(d,id) {
  step('Restore an earlier checkpoint into the isolated import scene')
  await d.surface(1440,900)
  const fixture=process.argv.find(arg=>arg.startsWith('--checkpoint='))
  const desk=fixture ? JSON.parse(fs.readFileSync(fixture.slice('--checkpoint='.length),'utf8')).desk :
    { format:'agentic-3d-director/v1', project:report.autosavedProject }
  report.recoverySource=fixture ? 'previous checkpoint' : 'current autosave'
  await d.click('.hm-agentic .top-bar-left button')
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.director-scene-open')),'catalog before recovery')
  const saved=await d.evaluate(id=>window.videoTool.getDirectorScene(id),id)
  await d.evaluate(request=>window.videoTool.checkpointDirectorScene(request),{
    sceneId:id, clientId:'old-editor', expectedRevision:0, baseRevision:saved.revision,
    operationId:randomUUID(),content:{...saved.content,desk}
  })
  await d.click('.director-scene-open')
  await d.wait(()=>d.evaluate(()=>!!document.querySelector('.director-recovery-panel')),'recovery decision')
  const facts=await d.evaluate(()=>document.querySelector('.director-recovery-card:last-of-type .director-recovery-facts').textContent)
  assert.match(facts,/10 s · 24 fps · 2 (关键帧|keys)/)
  assert.match(facts,/角色\s*02/)
  await d.capture('07-recovery')
  await d.click('.director-recovery-card .director-inline-actions .primary-button')
  await d.wait(()=>d.evaluate(id=>document.querySelector('.hm-agentic')?.dataset.sceneId===id,id),'restored scene')
  const restored=await d.evaluate(id=>window.videoTool.getDirectorScene(id),id)
  assert.deepEqual(restored.content.desk,desk)
  assert.equal(restored.revision,saved.revision+1)
  assert.deepEqual(await d.evaluate(id=>window.videoTool.listDirectorRecoveries(id),id),[])
  report.checks.push('Restored checkpoint in isolated copy with identical desk contents')
  await d.capture('08-restored')
}
async function audit(phase, project, callback) {
  await launch(context, phase, project, async driver => {
    try { await callback(driver) }
    catch (error) {
      await driver.capture(phase + '-error').catch(() => {})
      report.failureText = await driver.evaluate(() => document.body.innerText.slice(0, 3600)).catch(() => null)
      throw error
    }
  },{packaged})
}

async function main() {
  console.log(output)
  if(!packaged) for (const entry of ['main/index.js', 'renderer/index.html']) report.build[entry] = fileHash(path.join(applicationRoot, 'out', entry))
  await audit('arrange', { file, createTitle: '双人预演' }, arrange)
  const copy = path.join(run, 'Reopened.hoodcreative')
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL)
  const hash = fileHash(file)
  await audit('reopen', { file: copy }, reopen)
  assert.equal(fileHash(file), hash)
  report.status = 'Passed'
  step('Complete')
}

const settings = d => d.evaluate(async () => {
  const { interfaceLanguage,appearanceTheme,desktopPreferences } = await window.videoTool.getSettings()
  return { interfaceLanguage,appearanceTheme,...desktopPreferences }
})
async function select(d, key, value) {
  const button = '.general-settings-panel button[id$="' + key + '"]'
  if (await d.evaluate((s,v) => document.querySelector(s)?.dataset.value === v,button,value)) return
  await d.click(button)
  await d.click('[role=option][data-value="' + value + '"]')
  await d.wait(() => d.evaluate((s,v) => document.querySelector(s)?.dataset.value === v && !document.querySelector('.select-menu-popover'),button,value),key)
}

async function matrix(d,id) {
  report.matrix=[]
  for(const lang of ['zh','en']) for(const theme of ['dark','light']) {
    await d.surface(1280,820)
    await d.click('.app-settings-button')
    await d.click('[data-settings-section=general]')
    await select(d,'language',lang)
    await select(d,'theme',theme)
    await d.wait(async()=>{const s=await settings(d);return s.interfaceLanguage===lang && s.appearanceTheme===theme},'saved display options')
    await d.key('Escape')
    await d.wait(()=>d.evaluate(id=>document.querySelector('.hm-agentic')?.dataset.sceneId===id,id),'same scene')
    for (const [w,h] of [[800,640],[1280,820],[1440,900]]) for (const zoom of [1,1.25,1.5]) {
      await d.surface(w,h,zoom)
      const controls=['.top-bar-left button','.mode-toggle button:last-child','.top-bar-actions button:last-child','button[aria-label="添加角色"]','button[aria-label="动画时间轴"]']
      const missed=[]
      for(const control of controls) if(!(await d.find('.hm-agentic '+control))?.point) missed.push(control)
      const layout=await d.evaluate(()=>[innerWidth,innerHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight])
      report.matrix.push({w,h,zoom,lang,theme,layout,missed})
      if(missed.length || w===800 && zoom===1.5)await d.capture([lang,theme,w,zoom].join('-'))
    }
  }
  assert.deepEqual(report.matrix.filter(x=>x.missed.length || x.layout[0]<x.layout[2] || x.layout[1]<x.layout[3]),[])
}
main().catch(error => { report.error = String(error.stack || error); console.error(error); process.exitCode = 1 }).finally(save)
