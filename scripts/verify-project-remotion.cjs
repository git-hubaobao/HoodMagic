'use strict'
// Built-in offline composition only. No API keys or existing userData.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs'), path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const tmp = path.join(root, 'tmp/project-canvas'); fs.mkdirSync(tmp, { recursive: true })
const run = fs.mkdtempSync(path.join(tmp, 'remotion-'))
const output = path.join(root, 'output/project-canvas', path.basename(run)); fs.mkdirSync(output, { recursive: true })
const report = {status:'Failed',build:fileHash(path.join(applicationRoot,'out/main/remotion-title.js')),checks:[]}
async function verify(driver, networkProbe, fileProbe) {
  const api = (action,...args) => driver.evaluate(async (method,input) => window.videoTool.animation[method](...input),action,args)
  const count = () => driver.main(() => globalThis.__mediaInAppAudit.electron.BrowserWindow.getAllWindows().length)
  const windows = await count()
  const doc = await api('create',{template:'remotion-title',operationId:randomUUID(),title:'新片头 </script> 标题',width:320,height:180,frameCount:24})
  const identity = {animationId:doc.id,expectedRevision:doc.revision}
  assert.equal(doc.content.source,'hoodmagic:remotion/title@1')
  const compiled = await api('compile',identity)
  assert.match(compiled.compiler,/remotion\/player/);assert.equal(compiled.javascript,'')
  report.checks.push('trusted title preset; no project JavaScript')
  await assert.rejects(api('save',{...identity,operationId:randomUUID(),content:{...doc.content,source:'function render() {}'}}))
  await assert.rejects(api('save',{...identity,operationId:randomUUID(),content:{...doc.content,layers:[{...doc.content.layers[0],kind:'code'}]}}))
  assert.equal((await api('get',doc.id)).revision,doc.revision)
  await driver.main((networkProbe, fileProbe)=>{
    const audit = globalThis.__mediaInAppAudit
    audit.electron.app.once('browser-window-created',(_event,win)=>{
      const web = win.webContents
      web.once('dom-ready',()=>{
        audit.sandboxCheck=web.executeJavaScript(`(async()=>{
          const blocked = async url=>{try { await fetch(url);return false } catch { return true }}
          return {node: typeof require, bridge:typeof window.videoTool, origin:location.origin,
            network:await blocked(${JSON.stringify(networkProbe)}), file:await blocked(${JSON.stringify(fileProbe)}),
            write:await (async()=>{try{await fetch(${JSON.stringify(networkProbe)}, {method:'POST',mode:'no-cors',body:'test'});return false}catch{return true}})(),
            storage:(()=>{try{localStorage.setItem('test','1');return false}catch{return true}})(),
            window: window.open('about:blank')===null}
        })()`)
      })
    })
  },networkProbe,fileProbe)
  const frames = []
  for (const frame of [0,20]) {
    const {dataUrl} = await api('preview',{...identity,frame})
    assert.match(dataUrl,/^data:image\/png;base64,/)
    const bytes = Buffer.from(dataUrl.split(',')[1],'base64')
    assert.equal(bytes.readUInt32BE(16),320);assert.equal(bytes.readUInt32BE(20),180)
    fs.writeFileSync(path.join(output,`title-${frame}.png`),bytes)
    frames.push(dataUrl)
  }
  report.sandbox = await driver.main(async()=>await globalThis.__mediaInAppAudit.sandboxCheck)
  assert.deepEqual(report.sandbox,{node:'undefined',bridge:'undefined',origin:'null',network:true,file:true,write:true,storage:true,window:true})
  report.checks.push('no node or preload, opaque origin; denied network, file, storage, popup and code edits')
  assert.notEqual(frames[0],frames[1]);assert.equal(await count(),windows)
  report.checks.push('Remotion frame 0 and 20 differ, correct size, windows released')
  const end = async id => {
    for(let i=0;i<160;i++) {
      const row = (await api('renders',doc.id)).find(r=>r.id===id)
      if (['failed','cancelled','interrupted','succeeded'].includes(row?.state)) return row
      await new Promise(r=>setTimeout(r,250))
    }
    throw Error('Render did not settle')
  }
  const request = {...identity,format:'mp4',operationId:randomUUID()}
  const task = await api('render',request)
  assert.equal(task.environmentSnapshot.renderer.engine,'Remotion Player')
  const complete = await end(task.id)
  report.render = {state:complete.state,contentId:complete.contentId,frames:complete.completedFrames,engine:complete.environmentSnapshot.renderer.engine,error:complete.error}
  assert.equal(complete.state,'succeeded');assert.ok(complete.contentId && complete.entryId);assert.equal(complete.completedFrames,24)
  assert.equal((await api('render',request)).id,task.id)
  report.checks.push('verified MP4 published exactly once')
  const other = await api('render',{...request,operationId:randomUUID()})
  await api('cancel',other.id)
  const cancelled = await end(other.id);assert.equal(cancelled.state,'cancelled');assert.ok(!cancelled.contentId)
  assert.equal(await count(),windows)
  report.checks.push('cancelled without publication, renderer released')
}
async function projectCheck(){
  const file = path.join(run,'title.hoodcreative')
  await launch({run,output,report},'offline',{file,createTitle:'Title'},async driver=>{
    const probe = path.join(run,'other-domain.txt')
    fs.writeFileSync(probe,'synthetic',{flag:'wx'})
    const listener = require('node:http').createServer((request,response)=>{
      response.setHeader('Access-Control-Allow-Origin','*'); response.end('control')
    })
    let connections = 0
    listener.on('connection',()=>connections++)
    await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve))
    try {
      const url = `http://127.0.0.1:${listener.address().port}/probe`
      assert.equal(await (await fetch(url, {headers:{Connection:'close'}})).text(),'control')
      assert.equal(connections,1)
      await verify(driver,url,require('node:url').pathToFileURL(probe).href)
      assert.equal(connections,1);assert.equal(fs.readFileSync(probe,'utf8'),'synthetic')
      report.checks.push('reachable loopback control, no sandbox GET or POST connection; existing file unreadable')
    } finally { listener.closeAllConnections();listener.close() }
    const root = await driver.evaluate(async()=> (await window.videoTool.creative({type:'snapshot'})).snapshot.projects[0].id)
    await driver.evaluate(async projectId=>window.videoTool.creative({type:'saveProjectFile',projectId,operationId:crypto.randomUUID()}),root)
  })
  const copy = path.join(run,'moved.hoodcreative')
  fs.copyFileSync(file,copy,fs.constants.COPYFILE_EXCL)
  await launch({run,output,report},'restored',{file:copy},async driver=>{
    const rows = await driver.evaluate(async()=>{const a=window.videoTool.animation;const docs=await a.list();return a.renders(docs[0].id)})
    assert.equal(rows.length,2);assert.equal(rows.find(r=>r.state==='succeeded')?.contentId,report.render.contentId)
    assert.equal(rows.filter(r=>r.state==='cancelled').length,1)
    report.checks.push('project-only migration preserved output and inert cancellation')
    const result = await driver.evaluate(async renderId=>{
      const api = window.videoTool
      const catalog = (await api.creative({type:'canvasPlugin',action:'list'})).result
      const board = catalog.boards[0]
      const request = {operationId:crypto.randomUUID(), renderId, target:{kind:'canvas',workspaceItemId:board.id,expectedGraphRevision:board.revision}}
      const adoption = (await api.creative({type:'adoptAnimation',request})).result
      const before = await api.getWorkflowForCanvasItem(board.id)
      const undo = {type:'undoPluginAdoption',pluginId:'animation',request}
      const receipt = (await api.creative(undo)).result
      const again = (await api.creative(undo)).result
      const after = await api.getWorkflowForCanvasItem(board.id)
      await api.creative({type:'saveProjectFile',projectId:catalog.project.id,operationId:crypto.randomUUID()})
      return {node:before.nodes.find(n=>n.id===adoption.nodeId)?.type, same:receipt.nodeId===adoption.nodeId && again.graphRevision===receipt.graphRevision,
        removed:!after.nodes.some(n=>n.id===adoption.nodeId), count:(await api.animation.renders(adoption.animationId)).length}
    },rows.find(r=>r.state==='succeeded').id)
    assert.deepEqual(result,{node:'video_asset',same:true,removed:true,count:2})
    report.checks.push('adopt restored MP4, undo only its node, replay undo and save again')
    const still = await driver.evaluate(async()=>{
      const api = window.videoTool.animation
      const doc = await api.create({template:'remotion-title',operationId:crypto.randomUUID(),title:'Still',width:320,height:180,frameCount:1})
      const frame = await api.preview({animationId:doc.id,expectedRevision:doc.revision,frame:0})
      return [frame.dataUrl.startsWith('data:image/png;base64,'),doc.content.layers.find(l=>l.kind==='text').keyframes.opacity]
    })
    assert.equal(still[0],true);assert.equal(still[1].length,1);assert.equal(still[1][0].value,1)
    report.checks.push('single-frame title keeps final pose')
  })
}
projectCheck().then(()=>report.status='Passed').catch(error=>{report.error=String(error.stack);process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'remotion.json'),JSON.stringify(report,null,2));console.log(output,report.status,report.checks,report.error??'')
})
