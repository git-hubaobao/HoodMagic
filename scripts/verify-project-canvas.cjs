'use strict'
// Real Electron/Preload and Main services. Only the local registration is seeded;
// no model config, user profile, network endpoint or package is required.
const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const { randomUUID, createHash } = require('node:crypto')
const fs = require('node:fs')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')
const path = require('node:path')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const exe = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))('electron')
const temp = path.join(root, 'tmp/project-canvas'), output = path.join(root, 'output/project-canvas')
fs.mkdirSync(temp, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const run = fs.mkdtempSync(path.join(temp, 'app-'))
const report = { status: 'Failed', actions: [], inputs: [], captures: [], scenarios: [],
  build: createHash('sha256').update(fs.readFileSync(path.join(applicationRoot, 'out/main/index.js'))).digest('hex') }
async function inspect(host, file, create, check) {
  const h = createHash('sha256').update(file.toLowerCase()).digest('hex')
  const key = `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
  const dir = path.join(run, host, 'project-domains', key), profile = path.join(dir, 'profile')
  fs.mkdirSync(profile, { recursive: true })
  const descriptor = path.join(dir, 'instance.json')
  if (!fs.existsSync(descriptor)) fs.writeFileSync(descriptor, JSON.stringify({ file, operationId: randomUUID(), ...(create ? { createTitle: '同名工程' } : {}) }))
  const env = { ...process.env, TEMP: run, TMP: run }
  for (const name of Object.keys(env)) if (/^(HOODMAGIC_|ELECTRON_RUN_AS_NODE|ELECTRON_RENDERER_URL)/.test(name)) delete env[name]
  const port = await inspectorPort()
  const child = childProcess.spawn(exe, [applicationRoot, `--user-data-dir=${profile}`, `--hoodmagic-project=${key}`, `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp'], { cwd: root, env, windowsHide: true })
  let driver, log = ''
  child.stderr.on('data', data => { log += data }); child.stdout.on('data', data => { log += data })
  try {
    driver = await connect({ applicationRoot, profile, port, output, retainInspectorPromises: true, bootstrapSettleMs: 1200 }, child, report)
    await wait(() => driver.evaluate(() => window.videoTool?.projectFileWindow && !!document.querySelector('.creative-composer textarea')), 'project assistant')
    const snapshot = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
    assert.equal(snapshot.projects.length, 1); assert.equal(snapshot.sessions.length, 1)
    assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas'])
    const scope = { projectId: snapshot.projects[0].id, sessionId: snapshot.sessions[0].id, boardId: snapshot.tasks[0].value.workspaceItemId }
    assert.equal(snapshot.tasks[0].value.sessionId, scope.sessionId)
    assert.equal(JSON.parse(fs.readFileSync(descriptor)).projectId, scope.projectId)
    await check(driver, scope, snapshot)
    await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 100) })
    await driver.finish(); driver = undefined
    assert.deepEqual(report.network, []); assert.deepEqual(report.consoleErrors, [])
    await wait(() => child.exitCode !== null, 'app quit', 15000)
    assert.equal(child.exitCode, 0)
    return scope
  } finally {
    if (driver) await driver.finish().catch(() => {})
    if (child.exitCode === null) child.kill()
    fs.writeFileSync(path.join(output, `${path.basename(run)}-${host}-${path.basename(file)}.log`), log)
  }
}
async function verify() {
  const aFile = path.join(run, 'A.hoodcreative'), bFile = path.join(run, 'B.hoodcreative')
  const a = await inspect('host', aFile, true, async (driver, scope) => {
    await driver.click('.creative-composer textarea'); await driver.type('Private A')
    await wait(() => driver.evaluate(async () => (await window.videoTool.creative({type:'snapshot'})).snapshot.sessions[0].value.draft === 'Private A'), 'auto-saved draft')
    const info = await driver.evaluate(async scope => {
      const api = window.videoTool
      const before = await api.getWorkflowForCanvasItem(scope.boardId)
      const result = await api.applyCanvasCommand({ workflowId: before.id, expectedGraphRevision: before.revision, commandId: 'manual-edit',
        operations: [{ type: 'add_nodes', nodes: [{ id: 'manual', type: 'prompt', position: {x:100,y:100}, data: {label:'Text',text:'Manual draft A'} }] }] })
      const saved = (await api.creative({ type: 'saveProjectFile', projectId: scope.projectId, operationId: 'save-a' })).result
      return [before.nodes.length, result.ok ? result.result.workflow.nodes[0].data.text : result, saved.taskCount]
    }, scope)
    assert.deepEqual(info,[0,'Manual draft A',1]); report.scenarios.push('empty board, real keyboard draft, manual node and file save')
  })
  const b = await inspect('host', bFile, true, async (driver, scope, snapshot) => {
    assert.notEqual(scope.projectId,a.projectId); assert(!JSON.stringify(snapshot).includes('Private A'))
    assert.deepEqual(await driver.evaluate(async a => {
      const api = window.videoTool
      return Promise.all([api.getWorkflowForCanvasItem(a.boardId), api.creative({type:'snapshot',projectId:a.projectId}), api.creative({type:'canvasIntent',action:'list',...a}), api.creative({type:'saveProjectFile',operationId:'wrong',projectId:a.projectId})].map(p => p.then(()=>false,()=>true)))
    }, a), [true,true,true,true]); report.scenarios.push('same-name B denies A board, snapshot, intent and save')
  })
  assert.notEqual(a.boardId,b.boardId)
  const check = async (driver,scope,snapshot) => {
    assert.deepEqual(scope,a); assert.equal(snapshot.sessions[0].value.draft,'Private A')
    assert.equal(await driver.evaluate(async id => (await window.videoTool.getWorkflowForCanvasItem(id)).nodes[0].data.text,scope.boardId),'Manual draft A')
  }
  await inspect('host',aFile,false,check); report.scenarios.push('local restart')
  const moved = path.join(run,'moved.hoodcreative'); fs.copyFileSync(aFile,moved)
  await inspect('clean',moved,false,check); report.scenarios.push('only file moved into clean profile')
  report.status = 'Passed'
}
verify().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  fs.writeFileSync(path.join(output, 'app.json'), JSON.stringify(report,null,2)); console.log(report.status, report.scenarios, report.error ?? '')
})
