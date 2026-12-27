'use strict'
// Production Electron host -> native file picker result -> production child process.
// The inspector only supplies a synthetic picker path and a loopback debug port.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const exe = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))('electron')
const temp = path.join(root, 'tmp/project-canvas'), output = path.join(root, 'output/project-canvas')
fs.mkdirSync(temp, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const run = fs.mkdtempSync(path.join(temp, 'launch-')), profile = path.join(run, 'host')
const file = path.join(run, '主画板 A.hoodcreative'), copy = path.join(run, '副本.hoodcreative')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const trace = () => ({ actions: [], inputs: [], captures: [] })
const report = { status: 'Failed', build: hash(path.join(applicationRoot, 'out/main/index.js')), host: trace(), project: trace(), checks: [] }
async function test() {
  const hostPort = await inspectorPort(), childPort = await inspectorPort()
  const env = { TEMP: run, TMP: run }
  for (const name of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData','USERPROFILE','LOCALAPPDATA','APPDATA']) if(process.env[name]) env[name] = process.env[name]
  const host = spawn(exe, [applicationRoot, `--user-data-dir=${profile}`, `--inspect=127.0.0.1:${hostPort}`, '--use-angle=d3d11-warp'], { cwd:root, env, windowsHide:true, stdio:'ignore' })
  let driver, child
  const close = async ui => {
    await ui.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(),200) })
    await ui.finish()
  }
  try {
    driver = await connect({ applicationRoot,profile,port:hostPort,output,retainInspectorPromises:true,bootstrapSettleMs:1200 },host,report.host)
    assert.equal(await driver.evaluate(() => window.videoTool.projectFileWindow),false)
    await driver.main((file, port) => {
      const audit = globalThis.__mediaInAppAudit, cp = process.getBuiltinModule('child_process'), spawn = cp.spawn
      audit.electron.dialog.showSaveDialog = async () => ({canceled:false,filePath:file})
      audit.electron.dialog.showOpenDialog = async () => ({canceled:false,filePaths:[file]})
      cp.spawn = function(exe, args, options) {
        if (exe !== process.execPath || !args.some(a=>a.startsWith('--hoodmagic-project=')) || audit.project) return spawn(exe,args,options)
        audit.profile = args.find(arg=>arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length)
        audit.project = spawn(exe,[...args,`--inspect=127.0.0.1:${port}`,'--use-angle=d3d11-warp'],options)
        return audit.project
      }
      process.getBuiltinModule('module').syncBuiltinESMExports()
    },file,childPort)
    const launch = await driver.evaluate(async () => (await window.videoTool.creative({type:'createProjectFile',title:'主画板',operationId:'launch'})).result)
    assert.equal(launch.launched,true); assert.ok(fs.statSync(file).size > 0)
    const owned = await driver.main(() => globalThis.__mediaInAppAudit.profile)
    assert.ok(owned.startsWith(path.join(profile,'project-domains')+path.sep))
    child = await connect({ applicationRoot, profile:owned,port:childPort,output,retainInspectorPromises:true },host,report.project)
    assert.equal(await child.evaluate(() => window.videoTool.projectFileWindow),true)
    report.checks.push('host create, real child and durable receipt')
    assert.equal(await driver.evaluate(async () => (await window.videoTool.creative({type:'openProjectFile',operationId:'focus'})).result.launched),true)
    report.checks.push('single-instance focus and receipt')
    const info = await child.evaluate(async () => {
      const api=window.videoTool, snap=async ()=>(await api.creative({type:'snapshot'})).snapshot
      const start=await snap(), projectId=start.projects[0].id
      await api.creative({type:'createSession',operationId:'second-dialog',projectId,title:'B'})
      await api.createWorkspaceItem({kind:'canvas',title:'B'})
      const denied=await api.createWorkspaceItem({kind:'chat',title:'legacy'}).then(()=>false,()=>true)
      const after=await snap()
      const second=after.tasks.find(t=>t.id!==start.tasks[0].id)
      const sessionId=after.sessions.find(s=>s.id!==start.sessions[0].id).id
      const scope={projectId,sessionId,type:'canvasIntent'}
      const select=async (t,revision)=>(await api.creative({...scope,action:'select',taskId:t.id,taskRevision:t.revision,boardId:t.value.workspaceItemId,selectionRevision:revision})).result
      const first=await select(second,0)
      const read=()=>api.creative({...scope,action:'list',boardId:second.value.workspaceItemId,selectionRevision:first.selectionRevision})
      const result=await read()
      await select(start.tasks[0],first.selectionRevision)
      const stale=await read().then(()=>false,()=>true)
      return {projectId, denied,stale,boards:after.tasks.length,sessions:after.sessions.length, receipts:result.result.receipts.length}
    })
    assert.deepEqual(info,{projectId:info.projectId,denied:true,stale:true,boards:2,sessions:2,receipts:0})
    report.checks.push('second session and board, stale target and Chat rejected')
    const before=hash(file)
    await child.key('S',['control']); await wait(()=> hash(file)!==before&&!fs.existsSync(file+'.lock'),'Ctrl+S durable checkpoint')
    await child.main(file=>{globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},copy)
    const receipt=await child.evaluate(async projectId=>(await window.videoTool.creative({type:'copyProjectFile',projectId,operationId:'copy'})).result, info.projectId)
    assert.equal(receipt.taskCount,2); assert.notEqual(receipt.projectId,info.projectId); assert.notEqual(hash(copy),hash(file))
    report.checks.push('Ctrl+S and remapped copy with two boards')
    await close(child); child=undefined
    await wait(()=>driver.main(()=>globalThis.__mediaInAppAudit.project.exitCode===0),'project exit')
    await close(driver); driver=undefined
    await wait(()=>host.exitCode===0,'host exit')
    for (const trace of [report.host,report.project]) { assert.deepEqual(trace.network,[]);assert.deepEqual(trace.consoleErrors,[]) }
    report.status='Passed'
  } finally {
    if(child) await close(child).catch(()=>{})
    if(driver){await driver.main(()=>{ const own=globalThis.__mediaInAppAudit.project;if(own?.exitCode===null)own.kill() }).catch(()=>{});await close(driver).catch(()=>{})}
    if(host.exitCode===null) host.kill()
  }
}
test().catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{fs.writeFileSync(path.join(output,'launch.json'),JSON.stringify(report,null,2));console.log(report.status,report.checks,report.error??'')})
