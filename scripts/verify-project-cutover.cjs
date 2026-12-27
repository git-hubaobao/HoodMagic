'use strict'
// Exercise the home window and two concurrently open, same-title project files.
// Only the system picker result and the per-child inspector port are supplied.
// The production launcher, renderer, IPC, writer and instance locks remain active.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')

const base = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'cutover-'))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const bundle = () => Object.fromEntries(['main/index.js','preload/index.cjs','renderer/index.html'].map(name =>
  [name, fileHash(path.join(applicationRoot, 'out', name))]))
const report = { status: 'Failed', stage: 'launch', build: bundle(), realAPI: 'Unrun', checks: [], rejections: [] }
const context = { run, output, report }
const pass = label => { report.checks.push(label); console.log('Passed:', label) }
const snapshot = ui => ui.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
const labels = ['创作助手','画板','工具箱','素材库','模板库','生成任务历史','设置']
const title = 'Cutover Test'
const trace = () => ({ actions: [], inputs: [], captures: [] })
const filename = key => path.join(run, key + '.hoodcreative')

async function navigation(ui, key) {
  report.stage = key + ': default navigation'
  await wait(() => ui.find('.creative-sidebar-heading'), 'project tree').catch(async error => {
    report[key].startup = await ui.evaluate(() => ({text:document.body.innerText.slice(0,1000), nav:[...document.querySelectorAll('.nav-button')].map(e=>e.getAttribute('aria-label'))}))
    await ui.capture(key + '-startup-failed')
    throw error
  })
  const result = await ui.evaluate(() => [...document.querySelectorAll('.app-navigation-rail .nav-button')]
    .map(el => ({ label: el.getAttribute('aria-label'), current: el.getAttribute('aria-current'), visible: !!el.getClientRects().length })))
  assert.deepEqual(result.map(e => e.label), labels)
  assert.deepEqual(result.filter(e => e.current === 'page').map(e => e.label), ['创作助手'])
  assert.ok(result.every(e => e.visible))
  report[key].navigation = result
  pass(key + ': seven visible entries and assistant selected')
}

async function oldProduction(ui, key) {
  report.stage = key + ': retired interfaces'
  const oldMethods = ['createConversation','setActiveConversation','moveConversation','setChatVideoDraft','setChatGenerationMode',
    'writeChatText','saveChatTextDraft','restoreChatTextVersion','addChatResultToCanvas','submitChatAudio','regenerateChatAudio',
    'createVideoTask','regenerateVideoTask','createImageTask','regenerateImageTask']
  const oldChannels = ['video-tool:create-conversation','video-tool:set-active-conversation','video-tool:set-chat-video-draft',
    'video-tool:set-chat-generation-mode','video-tool:create-video-task','video-tool:regenerate-video-task','video-tool:create-image-task',
    'hoodmagic:image:regenerate-task','hoodmagic:chat-text:write','hoodmagic:chat-text:save-draft','hoodmagic:chat-text:restore',
    'hoodmagic:chat-audio:submit','hoodmagic:chat-audio:regenerate','hoodmagic:chat-media:submit']
  const methods = await ui.evaluate(names => names.filter(name => name in window.videoTool), oldMethods)
  const channels = await ui.main(names => {
    const handlers = globalThis.__mediaInAppAudit.electron.ipcMain._invokeHandlers
    if (!(handlers instanceof Map) || !handlers.has('video-tool:get-session-state')) throw Error('Cannot verify IPC registrations')
    return names.filter(name => handlers.has(name))
  }, oldChannels)
  report[key].retired = { oldMethods, oldChannels, methods, channels }
  assert.deepEqual({methods, channels}, {methods:[], channels:[]})
  const denied = await ui.evaluate(async () => {
    const api = window.videoTool
    const before = (await api.creative({type:'snapshot'})).snapshot
    const attempts = [
      () => api.createWorkspaceItem({ kind: 'chat', title: 'Retired owner' }),
      () => api.creative({ type: 'createProject', title: 'Retired mode', creationMode: 'mixed', operationId: crypto.randomUUID() }),
    ]
    if (before.projects.length === 1) attempts.push(() => api.creative({ type: 'createTask', projectId: before.projects[0].id,
      sessionId: before.sessions[0].id, operationId: crypto.randomUUID(), title: 'Retired task', kind:'chat' }))
    const rejected = []
    for (const fn of attempts) rejected.push(await fn().then(() => false, () => true))
    const after = (await api.creative({type:'snapshot'})).snapshot
    return {rejected, unchanged: before.projects.length === after.projects.length && before.tasks.length === after.tasks.length,
      chats: (await api.getSessionState()).workspaceItems.filter(row => row.kind === 'chat').length}
  })
  assert.deepEqual(denied, { rejected: key === 'home' ? [true,true] : [true,true,true], unchanged:true, chats:0 })
  pass(key + ': old Preload methods and IPC not registered, owner writes denied')
}

async function boardDialog(ui, key) {
  report.stage = key + ': board dialog'
  await ui.click('.nav-button', ['画板'])
  await ui.click('.workbench-task-panel .new-task-button')
  await wait(() => ui.find('.new-task-dialog input'), 'new board dialog')
  const dialog = await ui.evaluate(() => {
    const root = document.querySelector('.new-task-dialog')
    return { text: root.innerText, radios: root.querySelectorAll('input[type=radio], [role=radio]').length }
  })
  assert.match(dialog.text, /画板名称/)
  assert.doesNotMatch(dialog.text, /混合|聊天|任务类型|Chat|Mixed/i)
  assert.equal(dialog.radios, 0)
  await ui.key('Escape')
  await wait(() => ui.evaluate(() => !document.querySelector('.new-task-dialog')), 'Escape closes dialog')
  pass(key + ': board naming only, Escape cancelled')
}

async function projectOutput(ui,key) {
  const row = await wait(() => ui.evaluate(async () => {
    const api = window.videoTool
    const { items } = await api.listWorkbenchLibrary({scope:{kind:'local'}, collection:'outputs', category:'text'})
    if (items.length !== 1) return
    const { entry, placement } = items[0]
    const {text} = await api.previewWorkbenchLibrary(entry.id,placement.id)
    return {entry:entry.id,placement:placement.id,text}
  }), 'project output')
  assert.equal(row.text,'# Draft ' + key)
  return row
}

async function offlineBoard(ui,key,scope) {
  report.stage = key + ': offline Canvas agent'
  const selector = '[data-workspace-item-id="' + scope.boardId + '"]'
  await wait(() => ui.find(selector),'owned Canvas')
  await ui.click(selector)
  await wait(() => ui.find('.creative-canvas-dock-toggle'), 'agent toggle')
  await ui.click('.creative-canvas-dock-toggle')
  const state = await wait(() => ui.evaluate(() => document.querySelector('.board-agent-log') ? 'ready'
    : document.querySelector('.board-agent')?.innerText.includes('将父会话切换到此画板') ? 'switch' : null), 'agent panel')
  if(state === 'switch') await ui.click('.board-agent button',['将父会话切换到此画板'])
  await wait(() => ui.evaluate(() => document.querySelector('.board-agent-composer textarea')?.readOnly === false &&
    document.querySelector('.board-agent .shot-composer') && document.querySelector('.board-agent-status')?.innerText.includes('未选择助手模型')), 'offline tools and draft')
  await ui.capture(key+'-offline-agent')
  await ui.click('.creative-canvas-dock-toggle')
  report.stage = key + ': project library'
  await ui.evaluate(async ({projectId,key}) => window.videoTool.creative({type:'saveDocument',projectId,operationId:crypto.randomUUID(),
    documentId:crypto.randomUUID(),expectedRevision:0,title:'Project output',text:'# Draft '+key}),{...scope,key})
  const row = await projectOutput(ui,key)
  await ui.click('.nav-button',['素材库'])
  await wait(() => ui.find('[data-library-outputs]'),'project folder')
  await ui.click('[data-library-outputs]')
  await wait(() => ui.evaluate(title => document.querySelector('.library-breadcrumbs')?.innerText.includes(title) &&
    document.querySelectorAll('[data-library-entry]').length === 1,title),'project root')
  await ui.capture(key+'-library')
  pass(key + ': offline Canvas agent and scoped library')
  return row
}

async function tools(ui, key, projectId) {
  report.stage = key + ': toolbox'
  await ui.click('.nav-button', ['工具箱'])
  await wait(() => ui.find('.toolbox-create'), 'toolbox ready')
  const group = await ui.evaluate(() => ({ title: [...document.querySelectorAll('.toolbox-scope')].map(el => el.textContent),
    buttons: [...document.querySelectorAll('.toolbox-create:not(:disabled)')].map(e => e.getAttribute('aria-label')) }))
  assert.ok(group.title.includes(projectId ? '项目 · ' + title : '独立工作'))
  assert.deepEqual(group.buttons.slice().sort(), ['新建动画','新建剪辑工程','新建 3D 场景','新建分镜本'].sort())
  const api = toolbox(ui,report)
  assert.equal((await api.list()).project?.id, projectId)
  await ui.click('.toolbox-create', ['新建分镜本'])
  const doc = await wait(async () => (await api.list()).documents.find(d => d.pluginId === 'storyboard'), 'native storyboard')
  await api.read(doc)
  await wait(() => ui.evaluate(() => !document.querySelector('.toolbox')), 'open storyboard')
  await ui.click('.nav-button',['工具箱'])
  await wait(() => ui.find('.toolbox-list .toolbox-original'), 'new storyboard listed')
  assert.equal((await api.list()).documents.filter(d => d.id === doc.id).length, 1)
  await ui.capture(key + '-toolbox')
  await ui.click('.nav-button', ['创作助手'])
  await wait(() => ui.find('.creative-sidebar-heading'), 'return to assistant')
  pass(key + ': four available tools, storyboard created in correct scope')
  return doc.id
}

async function ownedChild(host, key, opened) {
  report.stage = key + ': click create project'
  const file = filename(key), port = await inspectorPort()
  assert.ok(!fs.existsSync(file))
  await host.main((key, file, port) => {
    const audit = globalThis.__mediaInAppAudit
    audit.jobs ??= {}
    audit.picker = {key,file,port}
    audit.electron.dialog.showSaveDialog = async () => ({ canceled:false, filePath:file })
    if (audit.hooked) return
    audit.hooked = true
    const cp = process.getBuiltinModule('child_process'), spawn = cp.spawn
    cp.spawn = function(exe,args,options) {
      if (exe !== process.execPath || !args.some(a => a.startsWith('--hoodmagic-project='))) return spawn(exe,args,options)
      const {key,port} = audit.picker
      if (audit.jobs[key]) throw Error('Duplicate project launch')
      const profile = args.find(a => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length)
      const child = spawn(exe,[...args,'--inspect=127.0.0.1:' + port,'--use-angle=d3d11-warp'],options)
      audit.jobs[key] = {child,profile}
      return child
    }
    process.getBuiltinModule('module').syncBuiltinESMExports()
  }, key, file, port)
  await host.click('.creative-new-project', ['新建工程'])
  await host.click('.text-input-dialog input')
  await host.type(title)
  const dialog = await host.evaluate(() => document.querySelector('.text-input-dialog').innerText)
  assert.doesNotMatch(dialog,/Chat|Mixed|混合|任务类型|项目类型/)
  await host.click('.text-input-dialog [type=submit]')
  const profile = await wait(() => host.main(key => globalThis.__mediaInAppAudit.jobs[key]?.profile,key), 'child profile')
  assert.ok(profile.startsWith(path.join(run, 'home/profile/project-domains') + path.sep))
  const diagnostics = report[key] = trace()
  const ui = await connect({applicationRoot,profile,port,output,retainInspectorPromises:true,bootstrapSettleMs:1200},
    {exitCode:null}, diagnostics)
  opened.set(key,ui)
  await wait(() => host.evaluate(() => !document.querySelector('.text-input-dialog')), 'production launch acknowledgement', 60000)
  assert.ok(fs.statSync(file).size > 0)
  assert.equal(await ui.evaluate(() => window.videoTool.projectFileWindow),true)
  await navigation(ui,key)
  const initial = await snapshot(ui)
  assert.equal(initial.projects.length,1)
  assert.equal(initial.projects[0].value.title,title)
  assert.equal(initial.sessions.length,1)
  assert.equal(initial.sessions[0].value.role,'primary')
  assert.deepEqual(initial.tasks.map(t => t.value.taskKind), ['canvas'])
  const scope = { projectId:initial.projects[0].id, sessionId:initial.sessions[0].id, boardId:initial.tasks[0].value.workspaceItemId }
  assert.equal(initial.tasks[0].value.sessionId,scope.sessionId)
  assert.equal(JSON.parse(fs.readFileSync(path.join(path.dirname(profile),'instance.json'),'utf8')).projectId,scope.projectId)
  pass(key + ': UI creation launched a persisted project with one primary session and one board')
  await oldProduction(ui,key)
  await boardDialog(ui,key)
  const outputRow = await offlineBoard(ui,key,scope)
  const doc = await tools(ui,key,scope.projectId)
  assert.equal((await toolbox(ui,report).list()).documents.find(d=>d.id===doc).boardId,scope.boardId)
  const draft = 'Private ' + key
  await ui.click('.creative-composer textarea'); await ui.type(draft)
  await wait(async () => (await snapshot(ui)).sessions[0].value.draft === draft, 'persisted draft')
  const before = fileHash(file)
  await ui.key('S',['control'])
  await wait(() => fileHash(file) !== before && !fs.existsSync(file + '.lock'), 'Ctrl+S checkpoint',30000)
  report[key].scope = scope
  pass(key + ': keyboard draft and Ctrl+S')
  return {ui,scope,doc,draft,file,key,outputRow}
}

async function isolation(from, other, standalone) {
  report.stage = from.key + ': cross-project access'
  const {ui} = from
  const digest = fileHash(other.file)
  const rejects = await ui.evaluate(async ({row,boardId,projectId}) => {
    const api=window.videoTool
    return Promise.all([api.previewWorkbenchLibrary(row.entry,row.placement),
      api.creative({type:'moveTask',workspaceItemId:boardId,projectId,expectedRevision:2,operationId:crypto.randomUUID()}),
      api.creative({type:'projectMaterial',action:'list'})].map(p=>p.then(()=>false,()=>true)))
  }, {row:other.outputRow,boardId:from.scope.boardId,projectId:other.scope.projectId})
  assert.deepEqual(rejects,[true,true,true])
  const initial = await snapshot(ui)
  assert.ok(!JSON.stringify(initial).includes(other.draft))
  const denied = await ui.evaluate(async scope => {
    const api = window.videoTool
    return Promise.all([api.getWorkflowForCanvasItem(scope.boardId),api.creative({type:'snapshot',projectId:scope.projectId}),
      api.creative({type:'canvasIntent',action:'list',...scope}),api.creative({type:'saveProjectFile',operationId:crypto.randomUUID(),projectId:scope.projectId}),
      api.creative({type:'createSession',operationId:crypto.randomUUID(),projectId:scope.projectId,title:'Cross-scope write'})]
      .map(p => p.then(() => false, () => true)))
  },other.scope)
  assert.deepEqual(denied,[true,true,true,true,true])
  const api = toolbox(ui, report)
  for (const id of [standalone,other.doc]) await api.deny('foreign storyboard', {action:'read',pluginId:'storyboard',id})
  assert.deepEqual((await api.list()).documents.map(d => d.id),[from.doc])
  const after = await snapshot(other.ui)
  assert.equal(after.sessions.length,1)
  assert.equal(after.sessions[0].value.draft,other.draft)
  assert.equal(fileHash(other.file),digest)
  pass(from.key + ': other project and standalone data isolated; foreign writes denied')
}

async function saveCopy({ui,file}) {
  report.stage='A: save a project copy'
  const target = filename('separate')
  assert.ok(!fs.existsSync(target))
  const sourceHash=fileHash(file)
  await ui.main(target=>{
    globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:target})
  },target)
  await ui.click('[data-project-drag-id] .action-menu-trigger')
  await ui.click('[role=menuitem]',['另存工程副本…'])
  await wait(()=>fs.existsSync(target)&&!fs.existsSync(target+'.lock'),'published project copy',30000)
  assert.equal(fileHash(file),sourceHash)
  assert.notEqual(fileHash(target),sourceHash)
  pass('Save a copy through the visible project menu, source digest unchanged')
}

async function verify() {
  let expected
  await launch(context, 'home', undefined, async host => {
    const opened = new Map()
    try {
      await navigation(host,'home')
      await oldProduction(host,'home')
      await boardDialog(host,'home')
      const independent = await tools(host,'home')
      const a = await ownedChild(host,'A',opened)
      const b = await ownedChild(host,'B',opened)
      for (const key of ['projectId','boardId','sessionId']) assert.notEqual(a.scope[key],b.scope[key])
      assert.notEqual(a.doc,b.doc)
      await isolation(a,b,independent)
      await isolation(b,a,independent)
      await saveCopy(a)
      expected = a
    } catch (error) {
      await host.capture('host-failure').catch(()=>{})
      for (const [key,ui] of opened) await ui.capture(key + '-failure').catch(()=>{})
      throw error
    } finally {
      for (const [key,ui] of opened) {
        await ui.main(() => {setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(),200)}).catch(()=>{})
        await ui.finish().catch(e => {report[key].finishError=String(e)})
        report[key].exit = await wait(() => host.main(k => {
          const status = globalThis.__mediaInAppAudit.jobs[k].child.exitCode
          return status === null ? undefined : {status}
        },key),'child exit',15000).catch(() => undefined)
      }
      await host.main(() => {
        for (const job of Object.values(globalThis.__mediaInAppAudit.jobs ?? {})) if (job.child.exitCode === null) job.child.kill()
      }).catch(()=>{})
    }
    for (const key of ['A','B']) {
      assert.equal(report[key].exit?.status,0)
      assert.deepEqual(report[key].network,[])
      assert.deepEqual(report[key].consoleErrors,[])
    }
  })
  const moved = filename('moved')
  fs.copyFileSync(expected.file,moved,fs.constants.COPYFILE_EXCL)
  await launch(context,'moved',{file:moved},async ui => {
    await navigation(ui,'moved')
    await projectOutput(ui,'A')
    const restored = await snapshot(ui)
    assert.equal(restored.projects[0].id,expected.scope.projectId)
    assert.equal(restored.sessions[0].value.draft,expected.draft)
    assert.equal(restored.tasks[0].value.workspaceItemId,expected.scope.boardId)
    const documents = (await toolbox(ui,report).list()).documents
    assert.deepEqual(documents.map(d => d.id),[expected.doc])
    pass('File-only move restored the same project, board, draft and storyboard')
  })
  await launch(context,'copy',{file:filename('separate')},async ui => {
    await navigation(ui,'copy')
    await projectOutput(ui,'A')
    const restored=await snapshot(ui)
    assert.equal(restored.projects.length,1)
    assert.equal(restored.sessions.length,1)
    assert.equal(restored.tasks.length,1)
    assert.notEqual(restored.projects[0].id,expected.scope.projectId)
    assert.notEqual(restored.sessions[0].id,expected.scope.sessionId)
    assert.notEqual(restored.tasks[0].value.workspaceItemId,expected.scope.boardId)
    assert.equal(restored.sessions[0].value.draft,expected.draft)
    const docs=(await toolbox(ui,report).list()).documents
    assert.equal(docs.length,1)
    assert.notEqual(docs[0].id,expected.doc)
    pass('Save-as file reopened independently with remapped project, board, session and storyboard IDs')
  })
  assert.deepEqual(bundle(), report.build, 'Build changed during verification')
  report.stage='complete'; report.status='Passed'
}
console.log(output)
verify().catch(e => { report.error=String(e.stack); console.error(report.stage,e); process.exitCode=1 })
  .finally(()=>fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)))
