'use strict'
// Isolated production Electron. Only synthetic H.264 responses may leave the
// offline provider fixture. All rejected attempts must produce zero requests.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')
const { root, applicationRoot, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { videoRoutes } = require('./project-canvas-fixtures/plan-shots.cjs')
const { install } = require('./project-canvas-fixtures/provider.cjs')
const base = path.join(root,'tmp/project-canvas')
fs.mkdirSync(base,{recursive:true})
const run = fs.mkdtempSync(path.join(base,'video-ui-'))
const output = path.join(root,'output/project-canvas',path.basename(run))
fs.mkdirSync(output,{recursive:true})
const report = { status:'Failed', stage:'fixture', actions:[], inputs:[], captures:[], checks:[], realAPI:'Unrun' }
const fixture = path.join(run,'offline.json'), logPath = path.join(output,'transport.jsonl')
const blocked = 'doubao-seedance-1-5-Pro-251215'
const checkCancellation = process.argv.includes('--cancel')
const checkUnknown = process.argv.includes('--timeout')
const requests = () => fs.existsSync(logPath) ? fs.readFileSync(logPath,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)) : []
const pass = label => { report.checks.push(label); console.log('Passed:',label) }

async function scenario(ui) {
  report.stage='video admission'
  await wait(()=>ui.find('.creative-sidebar-heading'), 'assistant')
  const snapshot = await ui.evaluate(async ()=>(await window.videoTool.creative({type:'snapshot'})).snapshot)
  const board = snapshot.tasks[0].value.workspaceItemId, projectId = snapshot.projects[0].id
  const valid = await ui.evaluate(install,'video',projectId)
  report.admission = await ui.evaluate(async (valid,blocked)=>{
    const api = window.videoTool
    const {registryFingerprint} = await api.listProviderInstallationDefinitions()
    const enabled = (await api.listManagedProviderModels()).find(m=>m.id===valid.modelConfigId)
    const rejected = await api.addManagedProviderModel({registryFingerprint,providerInstallationId:enabled.providerInstallationId,upstreamModel:blocked})
      .then(()=>false,e=>/provider_installation_model_(not_supported|runtime_unavailable)/.test(e.message))
    const unchanged = !(await api.listManagedProviderModels()).some(m=>m.upstreamModel===blocked)
    const catalog = await api.listProviderRuntimeCatalog()
    return { rejected,unchanged,approvedDefault:catalog.defaults.video===valid.modelConfigId,
      ready:catalog.models.filter(m=>m.mediaKind==='video'&&m.readiness==='ready').map(m=>m.modelConfigId) }
  }, valid,blocked)
  assert.deepEqual(report.admission,{rejected:true,unchanged:true,approvedDefault:true,ready:[valid.modelConfigId]})
  assert.deepEqual(requests(),[])
  pass('Rejected a historical model through the real configuration API, approved default preserved')
  // A public configuration IPC write made outside Settings does not refresh
  // the current renderer catalog. Exercise a fresh renderer against Main.
  const reload = async () => ui.main(async id => {
    const wc=globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents
    await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
  },ui.getWindowId())
  await reload()
  await wait(()=>ui.find('.creative-sidebar-heading'),'reloaded assistant')

  const graph = ()=>ui.evaluate(id=>window.videoTool.getWorkflowForCanvasItem(id),board)
  const empty = await graph()
  const video = {id:'new-video',type:'video_generation',position:{x:110,y:90},data:{label:'Video',generationMode:'reference',
    resolution:'720p',ratio:'16:9',duration:5,prompt:'First take',modelConfigId:valid.modelConfigId,
    generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false}}
  const mutate = (current,type,node)=>ui.evaluate(request=>window.videoTool.applyCanvasCommand(request),{
    workflowId:current.id,expectedGraphRevision:current.revision,commandId:randomUUID(),operations:[{type,nodes:[node]}]})
  const added = await mutate(empty,'add_nodes',video)
  assert.ok(added.ok,JSON.stringify(added))
  const first = (await graph()).nodes[0]
  const id = first.id
  const read = ()=>ui.evaluate(input=>window.videoTool.getVideoGenerationNodeView(input),{workflowId:empty.id,nodeId:id})
  const identity = workflow=>({nodeId:id,workflowId:workflow.id,expectedWorkflowRevision:workflow.revision})
  const submit = request=>ui.evaluate(input=>window.videoTool.startCanvasNodeGeneration(input),request)
  const preflight = current=>ui.evaluate(input=>window.videoTool.preflightCanvasNodeGeneration(input),identity(current))
  report.stage='video mode picker'
  await ui.click('.nav-button',['画板'])
  await ui.click('.react-flow__node[data-id="'+id+'"]')
  await ui.click('.select-menu-button',['视频模式'])
  await wait(()=>ui.evaluate(()=>!!document.querySelector('[role=listbox][aria-label="视频模式"] [role=option]')),'mode options')
  report.modes = await ui.evaluate(()=>[...document.querySelectorAll('[role=listbox][aria-label="视频模式"] [role=option]')]
    .map(o=>({value:o.dataset.value,label:o.getAttribute('aria-label'),enabled:!o.disabled})))
  assert.deepEqual(report.modes,[{value:'reference',label:'全能参考',enabled:true},{value:'edit',label:'视频编辑',enabled:true}])
  await ui.capture('video-mode-menu')
  await ui.key('Escape')
  await ui.click('.nav-button',['创作助手'])
  await wait(()=>ui.find('.creative-sidebar-heading'),'assistant')
  pass('Only Omni reference and Edit video appear on a real selected video node')

  report.stage='obsolete modes'
  report.obsolete = []
  for (const generationMode of ['first_frame','last_frame','first_last_frame','extend','avatar','lip_sync','motion_control']) {
    const before = await graph()
    const legacy = {...first,data:{...first.data,generationMode}}
    const change = await mutate(before,'replace_nodes',legacy)
    if (!change.ok) {
      assert.deepEqual((await graph()).nodes,before.nodes)
      report.obsolete.push({generationMode,outcome:'authoring denied'})
    } else {
      const current = await graph()
      assert.equal(current.nodes[0].data.generationMode,generationMode,'Legacy mode silently converted')
      const check = await preflight(current)
      assert.equal(check.ok,false,'Old mode preflight accepted: '+generationMode)
      assert.equal(await submit({...identity(current),commandId:randomUUID()}).then(()=>false,()=>true),true)
      report.obsolete.push({generationMode,outcome:'preflight and start denied',code:check.diagnostics[0]?.code})
      assert.ok((await mutate(current,'replace_nodes',first)).ok)
    }
    assert.deepEqual(requests(),[])
    assert.equal((await read()).runs.length,0)
  }
  pass('Seven obsolete video modes blocked before acceptance without transport')

  const prompts = ['First take','Second take']
  const runs = []
  for (const [index,prompt] of prompts.entries()) {
    report.stage='manual generation '+index
    let run
    if (index === 0) {
      const current = await graph()
      const check = await preflight(current)
      assert.equal(check.ok,true,JSON.stringify(check))
      run = await submit({...identity(current),commandId:randomUUID()})
    } else {
      await reload()
      await wait(()=>ui.find('.creative-sidebar-heading'),'reloaded assistant')
      await ui.click('.nav-button',['画板'])
      await ui.click('.react-flow__node[data-id="'+id+'"]')
      const editor = '.video-prompt-mention-editor__surface[contenteditable=true]'
      await ui.click(editor)
      await ui.key('A',['control'])
      await ui.type(prompt)
      await wait(()=>ui.evaluate((selector,expected)=>document.querySelector(selector)?.innerText.trim()===expected,editor,prompt),'native keyboard prompt')
      await ui.capture('edited-video')
      await ui.click('.canvas-node-composer__prompt-region .media-composer__send[data-action=run]')
      run = await wait(async()=>(await read()).runs.find(r=>!runs.includes(r.id)),'new accepted run')
    }
    assert.ok(run.id)
    await wait(async()=>{
      const latest = (await read()).runs.find(r=>r.id===run.id)
      if (['failed','cancelled','submission_unknown'].includes(latest?.status)) throw Error('Unexpected run state: '+latest.status)
      return latest?.status==='succeeded'
    },'video completion',60000)
    const posts = requests().filter(r=>r.method==='POST')
    assert.equal(posts.length,index+1)
    assert.ok(posts[index].nativeBody.content.some(c=>c.type==='text'&&c.text.includes(prompt)))
    runs.push(run.id)
  }
  const after = await graph()
  assert.equal(after.nodes.length,1)
  assert.equal(after.nodes[0].id,id)
  assert.equal(after.nodes[0].data.prompt,prompts[1])
  assert.equal(new Set(runs).size,2)
  assert.deepEqual((await read()).runs.map(r=>r.id).sort(),runs.sort())
  assert.ok(requests().every(r=>r.matched))
  report.runs=runs
  pass('Manual Canvas edit and second synthetic generation on the original node with both runs retained')
  if (checkCancellation) {
    report.stage='cancel accepted video'
    const send = '.canvas-node-composer__prompt-region .media-composer__send'
    const third = async () => (await read()).runs.find(item=>!runs.includes(item.id))
    await ui.click(send+'[data-action=run]')
    await wait(async()=> (await third())?.status==='queued' && requests().some(row=>row.path.endsWith('/offline-shot-3')&&row.method==='GET'), 'queued provider task',25000)
    await ui.capture('queued-video')
    await ui.click(send+'[data-action=cancel]')
    await wait(async()=> (await third())?.status==='cancelled', 'provider confirmed cancellation',10000)
    const cancelled = await third()
    const deletes = requests().filter(r=>r.method==='DELETE')
    assert.equal(deletes.length,1)
    assert.ok(deletes[0].path.endsWith('/offline-shot-3'))
    assert.equal(requests().filter(r=>r.method==='POST').length,3)
    assert.ok(requests().every(r=>r.matched))
    assert.equal((await read()).runs.filter(r=>r.status==='succeeded').length,2)
    report.cancelled={id:cancelled.id,status:cancelled.status,providerPath:deletes[0].path}
    pass('Cancelled an accepted queued task from its node, one provider DELETE, no duplicate POST')
  }
  if (checkUnknown) {
    report.stage='unacknowledged submission'
    const prompt='Timeout and reconcile'
    const add=await mutate(await graph(),'add_nodes',{...video,id:'unacknowledged-video',position:{x:440,y:90},data:{...video.data,prompt}})
    assert.ok(add.ok,JSON.stringify(add))
    const current=await graph()
    const nodeId=current.nodes.find(node=>node.data.prompt===prompt).id
    const command={...identity(current),nodeId,commandId:randomUUID()}
    const accepted=await submit(command)
    const lookup=()=>ui.evaluate(input=>window.videoTool.getVideoGenerationNodeView(input),{workflowId:current.id,nodeId})
    const state=await wait(async()=>{
      const latest=(await lookup()).runs.find(r=>r.id===accepted.id)
      if(['failed','succeeded','cancelled'].includes(latest?.status)) throw Error('Unexpected timeout state: '+latest.status)
      return latest?.status==='submission_unknown' && latest.status
    },'unacknowledged submission journal',15000)
    report.unknown={nodeId,workflowId:current.id,runId:accepted.id,state}
    const replay=await submit(command).then(r=>r.id===accepted.id?'same run':'different run',()=>'denied')
    report.unknown.replay=replay
    assert.notEqual(replay,'different run')
    const denied=await ui.evaluate(sourceRunId=>window.videoTool.retryVideoGeneration({commandId:crypto.randomUUID(),sourceRunId})
      .then(()=>false,()=>true),accepted.id)
    report.unknown.retryDenied=denied
    assert.ok(denied,'A submission with an unknown outcome was accepted for retry')
    assert.deepEqual((await lookup()).runs.map(r=>r.id),[accepted.id])
    assert.equal(requests().filter(r=>r.method==='POST').length,checkCancellation?4:3)
    assert.ok(requests().every(row=>row.matched))
    pass('Provider 408 kept a single unknown run, repeated command did not duplicate, snapshot retry denied')
  }
}

async function verify() {
  const main = path.join(applicationRoot,'out/main/index.js')
  report.build = fileHash(main)
  const file = path.join(run,'test.hoodcreative')
  const hash = createHash('sha256').update(process.platform==='win32'?file.toLowerCase():file).digest('hex')
  const key = [hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')
  const domain=path.join(run,'host/project-domains',key), profile=path.join(domain,'profile'), home=path.join(run,'home')
  fs.mkdirSync(profile,{recursive:true});fs.mkdirSync(home)
  fs.writeFileSync(path.join(domain,'instance.json'), JSON.stringify({file,operationId:randomUUID(),createTitle:'Video test'}),{flag:'wx'})
  const {routes} = videoRoutes(run)
  if (checkCancellation) {
    const queued=routes.find(r=>r.method==='GET'&&r.path.endsWith('/offline-shot-3'))
    queued.json={id:queued.json.id,model:queued.json.model,status:'queued'}
    routes.push({host:queued.host,path:queued.path,method:'DELETE',status:204})
  }
  if (checkUnknown) {
    const post=routes.find(r=>r.method==='POST'&&r.requestIndex===3)
    const timeout={...post,requestIndex:checkCancellation?4:3,status:408,json:{error:{code:'RequestTimeout',message:'Synthetic request timeout'}}}
    if (checkCancellation) routes.push(timeout)
    else Object.assign(post,timeout)
  }
  fs.writeFileSync(fixture,JSON.stringify({routes,logPath,captureNativeRequests:true,localObjectStorage:true}),{flag:'wx'})
  const env = {TEMP:run,TMP:run,USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixture}
  for (const k of ['SystemRoot','WINDIR','PATH','COMSPEC','PATHEXT','SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData']) if (process.env[k]) env[k]=process.env[k]
  const exe = require('node:module').createRequire(path.join(applicationRoot,'package.json'))('electron')
  await launch(profile,key,env,exe,report,scenario)
  assert.equal(fileHash(main),report.build)
  // Simulate a retained, disabled model in this run's synthetic profile.
  // This intentionally supplies the approved model's capability flags too.
  // The exact legacy upstream ID must still fail product admission.
  report.stage='disabled historical configuration'
  const dataFile=path.join(profile,'video-tool/data.json')
  assert.equal(fs.realpathSync(dataFile),dataFile)
  assert.ok(dataFile.startsWith(run+path.sep))
  const data=JSON.parse(fs.readFileSync(dataFile,'utf8'))
  const models=data.providerConfigurationV5.mediaModelConfigs
  const admitted=models.find(m=>m.upstreamModel==='doubao-seedance-2-5-260628')
  assert.ok(admitted)
  const oldId='model_'+randomUUID().replaceAll('-','')
  models.push({...admitted,id:oldId,label:blocked,upstreamModel:blocked,enabled:false})
  fs.writeFileSync(dataFile,JSON.stringify(data))
  const before=requests()
  report.reopen={actions:[],inputs:[],captures:[]}
  await launch(profile,key,env,exe,report.reopen,async ui=>{
    await wait(()=>ui.find('.creative-sidebar-heading'),'historical configuration startup')
    const status=await ui.evaluate(async oldId=>{
      const api=window.videoTool
      const {registryFingerprint}=await api.listProviderInstallationDefinitions()
      const list=async()=>(await api.listManagedProviderModels()).find(m=>m.id===oldId)
      const before=await list()
      const enableDenied=await api.setManagedProviderModelEnabled({registryFingerprint,modelConfigId:oldId,enabled:true}).then(()=>false,()=>true)
      const defaultDenied=await api.setDefaultManagedProviderModel({registryFingerprint,mediaKind:'video',modelConfigId:oldId}).then(()=>false,()=>true)
      const after=await list(), runtime=await api.listProviderRuntimeCatalog()
      return {initiallyDisabled:before?.enabled===false,enableDenied,defaultDenied,disabled:after?.enabled===false,
        ready:runtime.models.some(m=>m.modelConfigId===oldId&&m.readiness==='ready'),defaultId:runtime.defaults.video}
    },oldId)
    report.disabledModel=status
    assert.deepEqual(status,{initiallyDisabled:true,enableDenied:true,defaultDenied:true,disabled:true,ready:false,defaultId:admitted.id})
    const verdict=await ui.evaluate(async oldId=>{
      const api=window.videoTool, snapshot=(await api.creative({type:'snapshot'})).snapshot
      const board=snapshot.tasks[0].value.workspaceItemId, graph=await api.getWorkflowForCanvasItem(board)
      const node=graph.nodes.find(n=>n.type==='video_generation')
      if(!node)throw Error('No video node in synthetic profile')
      const change=await api.applyCanvasCommand({workflowId:graph.id,expectedGraphRevision:graph.revision,commandId:crypto.randomUUID(),
        operations:[{type:'replace_nodes',nodes:[{...node,data:{...node.data,modelConfigId:oldId}}]}]})
      if(!change.ok)return 'authoring denied'
      const current=await api.getWorkflowForCanvasItem(board)
      if(current.nodes.find(n=>n.id===node.id)?.data.modelConfigId!==oldId)throw Error('Legacy model silently replaced')
      const identity={workflowId:current.id,nodeId:node.id,expectedWorkflowRevision:current.revision}
      const preflight=await api.preflightCanvasNodeGeneration(identity)
      const denied=await api.startCanvasNodeGeneration({...identity,commandId:crypto.randomUUID()}).then(()=>false,()=>true)
      return !preflight.ok&&denied?'submission denied':'unexpected admission'
    },oldId)
    assert.ok(['authoring denied','submission denied'].includes(verdict),verdict)
    report.disabledModel.execution=verdict
    if(checkUnknown){
      const {nodeId,workflowId,runId}=report.unknown
      const restored=await ui.evaluate(input=>window.videoTool.getVideoGenerationNodeView(input),{workflowId,nodeId})
      report.unknown.reopened=restored.runs.map(({id,status})=>({id,status}))
      assert.deepEqual(report.unknown.reopened,[{id:runId,status:'submission_unknown'}])
      assert.deepEqual(requests(),before)
      pass('Cold reopen retained the unknown run under its original ID without dispatch')
    }
    assert.deepEqual(requests(),before)
  })
  assert.deepEqual(requests(),before)
  pass('Retained disabled model cannot be enabled, selected as default or dispatched after restart')
  assert.equal(fileHash(main),report.build)
  report.stage='complete';report.status='Passed'
}

async function launch(profile,key,env,exe,trace,exercise) {
  const port = await inspectorPort()
  const child=spawn(exe,[applicationRoot,'--user-data-dir='+profile,'--hoodmagic-project='+key,'--provider-chain-test',
    '--inspect=127.0.0.1:'+port,'--use-angle=d3d11-warp','--disable-background-networking','--disable-component-update',
    '--proxy-server=http://127.0.0.1:1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
    {cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']})
  let ui,log=''
  for (const stream of [child.stdout,child.stderr]) stream.on('data',bytes=>{log+=bytes})
  try {
    await new Promise((resolve,reject)=>child.once('spawn',resolve).once('error',reject))
    ui = await connect({applicationRoot,profile,port,output,bootstrapSettleMs:1200,retainInspectorPromises:true},child,trace)
    assert.ok(await ui.main(path=>process.argv.includes('--provider-chain-test')&&process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE===path,fixture))
    await exercise(ui)
  } catch (error) {
    if (ui) await ui.capture('failure').catch(()=>{})
    throw error
  } finally {
    if(ui){
      await ui.main(()=>{setTimeout(()=>globalThis.__mediaInAppAudit.electron.app.quit(),200)}).catch(()=>{})
      await ui.finish().catch(error=>{trace.finishError=String(error)})
      await wait(()=>child.exitCode!==null,'app exit',15000).catch(()=>{})
    }
    if(child.pid && child.exitCode===null)child.kill()
    fs.writeFileSync(path.join(output,trace===report?'process.log':'reopen.log'),log)
  }
  assert.equal(trace.finishError,undefined)
  assert.deepEqual(trace.network,[]);assert.deepEqual(trace.consoleErrors,[])
  assert.equal(child.exitCode,0)
}
console.log(output)
verify().catch(error=>{report.error=String(error.stack);console.error(report.stage,error);process.exitCode=1})
  .finally(()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)))
