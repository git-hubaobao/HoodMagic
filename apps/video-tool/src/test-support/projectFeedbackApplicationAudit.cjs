'use strict'
const { app, BrowserWindow, session, dialog } = require('electron')
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, target) => { const value = path.relative(root, target); return value && !path.isAbsolute(value) && value !== '..' && !value.startsWith('..' + path.sep) }
if (!within(path.join(config.root, 'tmp'), config.profile) || !within(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) throw Error('Unsafe isolated profile')
app.setAppPath(config.applicationRoot); app.setName('HoodMagic'); app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { kind: 'production-application-offline-project', phase: config.phase, profile: config.profile, checks: [], network: [] }
let finished = false, window
const done = error => { if (finished) return; finished = true; result.status = error ? 'Failed' : 'Passed'; if (error) result.error = String(error.stack || error); fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2)); app.exit(error ? 1 : 0) }
process.on('uncaughtException', done); process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected actual network request')))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [config.packagePath] })
dialog.showSaveDialog = async () => ({ canceled: false, filePath: config.exportPath })
const wait = async (fn, label) => { const started = Date.now(); for (;;) { const value = await fn(); if (value) return value; if (Date.now() - started > 30000) throw Error('Timed out ' + label); await new Promise(resolve => setTimeout(resolve, 80)) } }
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => { result.network.push('renderer'); callback({ cancel: true }) })
  window = await wait(() => BrowserWindow.getAllWindows().find(candidate => /\/renderer\/index.html/.test(candidate.webContents.getURL()) && !candidate.webContents.isLoading()), 'production window')
  window.setSize(1536, 900); window.webContents.setBackgroundThrottling(false)
  const evaluate = (target, fn, ...args) => target.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const ev = (fn, ...args) => evaluate(window, fn, ...args)
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'App ready')
  const capture = async (name, target = window) => { await evaluate(target, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); fs.writeFileSync(path.join(config.output, config.phase + '-' + name + '.png'), (await target.webContents.capturePage()).toPNG()) }
  const click = async (selector, text, target = window) => {
    const point = await wait(() => evaluate(target, (selector, text) => { const element = [...document.querySelectorAll(selector)].find(element => element.getClientRects().length && !element.disabled && (!text || element.textContent.trim() === text || element.getAttribute('aria-label') === text)); if (!element) return null; element.scrollIntoView({ block: 'nearest' }); const rect = element.getBoundingClientRect(); return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) } }, selector, text), 'control ' + selector + ' ' + text)
    target.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 }); target.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
    await evaluate(target, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  const set = async (selector, value, target = window) => evaluate(target, (selector, value) => { const input = document.querySelector(selector); if (!input) throw Error('Missing input ' + selector); Object.getOwnPropertyDescriptor(input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })) }, selector, value)
  const workflow = () => ev(async () => { const state = await window.videoTool.getSessionState(); if (state.activeWorkspaceItem?.kind !== 'canvas') return null; return window.videoTool.getWorkflowForCanvasItem(state.activeWorkspaceItem.id) })
  const createCanvas = async title => { await click('button', '新建任务'); await set('.new-task-dialog input:not([type=radio])', title); await click('.workspace-kind-card[data-kind=canvas]'); await click('.new-task-dialog button', '创建'); return wait(workflow, 'new canvas') }
  const projectMenu = async name => { await click('.canvas-project-menu > button'); await click('[role=menuitem]', name) }
  const importProject = async (mode, title) => {
    await projectMenu(mode === 'merge' ? '导入到当前画板' : '打开画板工程')
    await click('.project-transfer-panel button', '选择工程包')
    await wait(() => ev(() => !!document.querySelector('[data-project-import]')), 'project inspection')
    if (await ev(() => document.querySelectorAll('[data-project-import] input[type=checkbox]').length)) throw Error('Complete project still requires checkbox')
    const operationId = await ev(() => document.querySelector('[data-project-import]').getAttribute('data-project-import'))
    if (title) await set('.project-transfer-name input', title)
    await capture(mode + '-inspection')
    await click('.project-transfer-footer button', mode === 'merge' ? '导入' : '打开')
    await wait(() => ev(() => !document.querySelector('.project-transfer-panel')), 'import closed')
    result.checks.push(mode + '-actual-menu-and-publication')
    return { operationId, workflow: await workflow() }
  }
  const fit = async () => {
    const point = await ev(() => { const r = document.querySelector('.react-flow__pane').getBoundingClientRect(); for (let y = r.top + 30; y < r.bottom - 20; y += 40) for (let x = r.left + 30; x < r.right - 20; x += 40) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x: Math.round(x), y: Math.round(y) }; throw Error('No blank Canvas point') })
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, ...point, button: 'right', clickCount: 1 })
    await click('.canvas-context-menu button', '适应画布')
    await ev(() => new Promise(resolve => setTimeout(resolve, 300)))
  }
  const librarySource = async () => {
    for (const kind of ['image', 'video']) {
      const bytes = fs.readFileSync(kind === 'image' ? config.fixture.imagePath : config.fixture.videoPath).toString('base64')
      const upload = await ev((kind, bytes) => window.videoTool.uploadLocalAssetFile({targetLibrary:'local',assetType:kind === 'image' ? 'Image' : 'Video',name:'Library source '+kind,fileName:kind === 'image' ? 'original.png' : 'original.mov',mimeType:kind === 'image' ? 'image/png' : 'video/quicktime',bytes:Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer}),kind,bytes)
      if (!upload.asset) throw Error('Library upload failed')
      const point = await ev(() => { const r = document.querySelector('.react-flow__pane').getBoundingClientRect(); for (let y=r.top+40;y<r.bottom-20;y+=40) for(let x=r.left+40;x<r.right-20;x+=40) if(document.elementFromPoint(x,y)?.classList.contains('react-flow__pane')) return {x:Math.round(x),y:Math.round(y)};throw Error('No blank point') })
      for(const type of ['mouseDown','mouseUp']) window.webContents.sendInputEvent({type,...point,button:'right',clickCount:1})
      await click('.canvas-context-menu button',kind === 'image' ? '图片节点' : '视频节点')
      const pendingNode = await wait(async () => (await workflow()).nodes.find(node => node.type === kind + '_generation'), 'created ' + kind + ' generation node')
      await click('.canvas-node-top-tools[data-node-id="' + pendingNode.id + '"] .node-upload-trigger')
      await click('.node-upload-menu button','从素材库选择')
      await wait(() => ev(kind => [...document.querySelectorAll('.canvas-asset-item strong')].some(e=>e.textContent==='Library source '+kind),kind),'library picker asset')
      await ev(kind=>{const e=[...document.querySelectorAll('.canvas-asset-item')].find(e=>e.querySelector('strong')?.textContent==='Library source '+kind);e.setAttribute('data-audit-source','true')},kind)
      await click('[data-audit-source=true]')
      await wait(async()=> (await workflow()).nodes.some(n=>n.type===kind+'_asset'&&n.data.assetId===upload.asset.id),'library asset node')
      if(await ev(()=>!!document.querySelector('.canvas-asset-drawer'))) await click('.canvas-asset-drawer header button')
      await capture('library-selected-'+kind)
      result.checks.push('real-library-picker-'+kind)
    }
    const arranged = await ev(async () => { const state=await window.videoTool.getSessionState(),doc=await window.videoTool.getWorkflowForCanvasItem(state.activeWorkspaceItem.id);return window.videoTool.applyCanvasCommand({commandId:'arrange-library-sources',workflowId:doc.id,expectedGraphRevision:doc.revision,operations:[{type:'move_nodes',positions:Object.fromEntries(doc.nodes.map((node,index)=>[node.id,{x:0,y:index*450}]))}]}) })
    if (!arranged.ok) throw Error('Arrange sources failed '+JSON.stringify(arranged))
    await ev(()=>location.reload());await wait(()=>ev(()=>!!document.querySelector('.canvas-project-menu')),'arranged canvas reload')
    for(const [kind,label] of [['image','图片编辑器'],['video','视频编辑'],['video','视频延长']]) {
      await fit(); const doc=await workflow(),node=doc.nodes.find(n=>n.type===kind+'_asset')
      const points=await ev(id=>{const r=document.querySelector(`.react-flow__node[data-id="${id}"] .react-flow__handle.source`).getBoundingClientRect(),pane=document.querySelector('.react-flow__pane').getBoundingClientRect();for(let y=pane.top+50;y<pane.bottom-20;y+=40)for(let x=pane.right-60;x>pane.left+20;x-=40)if(document.elementFromPoint(x,y)?.classList.contains('react-flow__pane'))return {from:{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)},to:{x:Math.round(x),y:Math.round(y)}};throw Error('No drag target')},node.id)
      result.portDiagnostics = await ev(points => ({points,from:document.elementFromPoint(points.from.x,points.from.y)?.outerHTML,to:document.elementFromPoint(points.to.x,points.to.y)?.outerHTML.slice(0,300)}),points)
      window.webContents.sendInputEvent({type:'mouseMove',...points.from})
      window.webContents.sendInputEvent({type:'mouseDown',...points.from,button:'left',clickCount:1})
      await new Promise(resolve=>setTimeout(resolve,80))
      for(let step=1;step<=10;step++) { window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(points.from.x+(points.to.x-points.from.x)*step/10),y:Math.round(points.from.y+(points.to.y-points.from.y)*step/10),modifiers:['leftButtonDown']});await new Promise(resolve=>setTimeout(resolve,20)) }
      window.webContents.sendInputEvent({type:'mouseUp',...points.to,button:'left',clickCount:1})
      await wait(()=>ev(label=>[...document.querySelectorAll('.canvas-port-create-menu button')].some(e=>e.querySelector('strong')?.textContent===label),label),'derived menu '+label)
      await ev(label=>[...document.querySelectorAll('.canvas-port-create-menu button')].find(e=>e.querySelector('strong')?.textContent===label).setAttribute('data-audit-derive','true'),label)
      await click('[data-audit-derive=true]')
      await wait(async()=>(await workflow()).nodes.length===doc.nodes.length+1,'derived creation '+label)
      result.checks.push('real-port-derived-'+label)
    }
    const arrangedEditors = await ev(async () => { const state=await window.videoTool.getSessionState(),doc=await window.videoTool.getWorkflowForCanvasItem(state.activeWorkspaceItem.id);return window.videoTool.applyCanvasCommand({commandId:'arrange-library-editors',workflowId:doc.id,expectedGraphRevision:doc.revision,operations:[{type:'move_nodes',positions:Object.fromEntries(doc.nodes.map(node=>[node.id,node.type==='image_asset'?{x:0,y:0}:node.type==='video_asset'?{x:0,y:450}:node.type==='image_generation'?{x:450,y:0}:node.data.functionMode==='video_extender'?{x:900,y:450}:{x:450,y:450}]))}]}) })
    if (!arrangedEditors.ok) throw Error('Arrange editors failed '+JSON.stringify(arrangedEditors))
    await ev(()=>location.reload());await wait(()=>ev(()=>!!document.querySelector('.canvas-project-menu')),'editor canvas reload')
  }
  const openEditors = async () => {
    let doc = await workflow()
    for (const kind of ['image', 'video']) {
      const node = doc.nodes.find(node => node.type === kind + '_generation' && node.data.functionMode === kind + '_editor')
      if (!node) throw Error('Missing imported ' + kind + ' editor')
      await fit()
      await click(`.react-flow__node[data-id="${node.id}"] .workflow-image-editor-trigger`)
      const child = await wait(() => BrowserWindow.getAllWindows().find(candidate => candidate !== window && /canvas-media-window.html/.test(candidate.webContents.getURL()) && !candidate.webContents.isLoading()), 'existing ' + kind + ' advanced editor')
      await wait(() => evaluate(child, () => !!window.canvasMediaWindow && !!document.querySelector('textarea')), 'editor controls')
      const before = await evaluate(child, () => window.canvasMediaWindow.readSession())
      if (before.models.length || before.target.nodeId !== node.id || before.availability !== 'available') throw Error('Offline editor identity or availability failed')
      if (kind === 'image') await wait(() => evaluate(child, () => [...document.images].some(image => image.complete && image.naturalWidth > 0)), 'decoded imported image')
      else result.video = await evaluate(child, async () => { const video = document.querySelector('video'); if (!video) throw Error('Video element absent'); video.muted = true; await video.play(); await new Promise(resolve => setTimeout(resolve, 180)); video.pause(); if (!video.videoWidth || video.currentTime <= 0) throw Error('Imported video did not play'); return { width: video.videoWidth, height: video.videoHeight, currentTime: video.currentTime } })
      const nextPrompt = '离线保存 ' + kind + ' 草稿 ' + config.phase + ' ' + Date.now()
      await set('textarea', nextPrompt, child)
      await click('button', '保存草稿', child)
      const saved = await wait(() => evaluate(child, async (expected, revision) => { const session = await window.canvasMediaWindow.readSession(); const prompt = session.draft?.kind === 'image' ? session.draft.prompt : session.draft?.operationDraft.prompt; return prompt === expected && session.draftRevision > revision ? session : null }, nextPrompt, before.draftRevision), 'saved local draft')
      if (saved.draftRevision <= before.draftRevision) throw Error('Draft revision did not advance')
      await capture(kind + '-advanced-offline-draft', child)
      result.checks.push(kind + '-actual-node-editor-offline-save')
      await evaluate(child, () => { void window.canvasMediaWindow.close(); return true })
      await wait(() => child.isDestroyed(), 'editor close'); doc = await workflow()
    }
    return doc
  }
  if (config.phase === 'roundtrip') {
    await wait(()=>ev(()=>!!document.querySelector('.react-flow__pane') && !!document.querySelector('.canvas-project-menu')),'restored export canvas mounted')
    const before=await workflow();if(before.nodes.length!==5) throw Error('Roundtrip must begin from imported five-node graph')
    await projectMenu('导出画板工程');await click('.project-transfer-panel button','导出')
    await wait(()=>ev(()=>!!document.querySelector('[data-project-export]')),'roundtrip frozen export')
    await click('.project-transfer-footer button','导出');await wait(()=>fs.existsSync(config.exportPath),'roundtrip export bytes')
    await capture('reexport');result.checks.push('imported-project-real-UI-reexport');done();return
  }
  if (config.phase === 'geometry') {
    await wait(()=>ev(()=>document.querySelectorAll('.workflow-asset-replace svg').length>=2),'replacement icons mounted')
    await fit()
    result.icons = await ev(()=>[...document.querySelectorAll('.workflow-asset-replace button')].map(button=>{const svg=button.querySelector('svg'),b=button.getBoundingClientRect(),r=svg.getBoundingClientRect();return {button:{width:b.width,height:b.height},svg:{width:r.width,height:r.height},computedWidth:getComputedStyle(svg).width,padding:getComputedStyle(button).padding}}))
    if (result.icons.some(icon=>icon.computedWidth!=='16px'||icon.svg.width/icon.button.width<0.45||icon.svg.height/icon.button.height<0.45)) throw Error('Replacement icon collapsed '+JSON.stringify(result.icons))
    await capture('replacement-icons');result.checks.push('replacement-icons-real-layout');done();return
  }
  if (config.phase === 'restart') {
    const doc = await wait(workflow, 'restored canvas')
    await wait(()=>ev(()=>!!document.querySelector('.react-flow__pane') && !!document.querySelector('.canvas-project-menu')),'restored canvas mounted')
    if (doc.nodes.length !== 5) throw Error('Restart lost imported nodes')
    await openEditors(); result.checks.push('cross-process-editor-recovery'); done(); return
  }
  result.preinspection = await ev(async () => { try { const inspection = await window.videoTool.inspectCanvasProject({ operationId: 'preinspection', format: 'zip' }); await window.videoTool.cancelProjectTransfer('preinspection'); return { ok: true, nodeCount: inspection.nodeCount } } catch (error) { return { ok: false, message: error.message, code: error.code, stack: error.stack } } })
  if (!result.preinspection.ok) throw Error('Preinspection: ' + JSON.stringify(result.preinspection))
  let base = await createCanvas(config.phase === 'source' ? '来源画板' : '保留原图')
  if (config.phase === 'source') {
    await librarySource()
    await openEditors()
    await projectMenu('导出画板工程')
    await click('.project-transfer-panel button', '导出')
    await wait(() => ev(() => !!document.querySelector('[data-project-export]')), 'frozen export')
    await click('.project-transfer-footer button', '导出')
    await wait(() => fs.existsSync(config.exportPath), 'exported package')
    await capture('complete-export'); result.checks.push('real-Main-collector-export'); done(); return
  }
  const seeded = await ev(doc => window.videoTool.applyCanvasCommand({commandId:'existing-text-fixture',workflowId:doc.id,expectedGraphRevision:doc.revision,operations:[{type:'add_nodes',nodes:[{id:'existing-text',type:'prompt',position:{x:-400,y:0},data:{label:'Existing content',text:'Must survive complete import, undo and redo'}}]}]}),base)
  if (!seeded.ok) throw Error('Existing node rejected '+JSON.stringify(seeded))
  await ev(()=>location.reload());await wait(()=>ev(()=>!!document.querySelector('.react-flow__pane')),'existing canvas mounted')
  base = await workflow(); if (!base.nodes.length) throw Error('Pre-existing node fixture was not accepted'); const originalNodes = structuredClone(base.nodes)
  const merged = await importProject('merge')
  if (merged.workflow.id !== base.id || merged.workflow.nodes.length !== base.nodes.length + 5) throw Error('Merge switched canvas or lost nodes')
  for (const node of originalNodes) if (JSON.stringify(merged.workflow.nodes.find(item => item.id === node.id)) !== JSON.stringify(node)) throw Error('Existing node changed')
  const replay = await ev(operationId => window.videoTool.publishCanvasProject({ operationId }), merged.operationId)
  if (replay.workflow.id !== base.id || (await workflow()).nodes.length !== base.nodes.length + 5) throw Error('Merge replay duplicated graph')
  await capture('merged')
  const key = async code => { window.webContents.sendInputEvent({ type: 'keyDown', keyCode: code, modifiers: ['control'] }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: code, modifiers: ['control'] }) }
  await click('.react-flow__pane'); await key('z')
  await wait(async () => (await workflow()).nodes.length === base.nodes.length, 'single merge undo')
  await capture('undo'); await key('y')
  await wait(async () => (await workflow()).nodes.length === base.nodes.length + 5, 'single merge redo')
  await capture('redo'); result.checks.push('merge-preserves-existing', 'idempotent-publication', 'one-undo-redo')
  const separate = await importProject('open', '独立导入工程')
  if (separate.workflow.id === base.id || separate.workflow.nodes.length !== 5) throw Error('Open failed to create independent canvas')
  await openEditors()
  const summary = (await ev(() => window.videoTool.queryGenerationHistory({ timezone: 'Asia/Shanghai', limit: 1 }))).summary
  if (summary.totalAttempts || summary.confirmedTokens || summary.estimatedTokens) throw Error('Imported history billed locally')
  result.checks.push('no-config-required-for-local-edit', 'import-adds-no-local-usage'); result.summary = summary
  done()
}).catch(async error => { if (window && !window.isDestroyed()) { try { result.failureDom = await window.webContents.executeJavaScript('document.body.innerText'); fs.writeFileSync(path.join(config.output, config.phase + '-failure.png'), (await window.webContents.capturePage()).toPNG()) } catch {} } done(error) })
setTimeout(() => done(Error('Project App audit timed out')), 210000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
