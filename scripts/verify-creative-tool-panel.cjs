'use strict'

const assert = require('node:assert/strict')
const childProcess = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const net = require('node:net')
const path = require('node:path')
const { connect, wait } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const entry = path.join(applicationRoot, 'out/main/index.js')
const executable = createRequire(path.join(applicationRoot, 'package.json'))('electron')
const panel = '[data-context-kind=tools]'
const assistant = '[data-testid=creative-assistant]'
const trigger = '.creative-header button[aria-expanded]:last-child'
const titles = { assistant: ['Creative Assistant', '创作助手'], editing: ['Video editing', '视频剪辑'] }
const cutName = 'Standalone smoke cut'
const cutInput = '#video-editing-project-title'
const cutRow = '.video-editing-projects li button'
const cutEditor = '.video-editing-workspace [data-presentation=workspace]'

async function run() {
  assert.equal(process.platform, 'win32')
  assert(fs.existsSync(entry), 'Run pnpm run build before this audit.')
  const tmp = path.join(root, 'tmp/creative-tool-panel-smoke')
  const out = path.join(root, 'output/creative-tool-panel-smoke')
  fs.mkdirSync(tmp, { recursive: true }); fs.mkdirSync(out, { recursive: true })
  const runDir = fs.mkdtempSync(path.join(tmp, 'run-'))
  const profile = path.join(runDir, 'profile')
  const output = path.join(out, path.basename(runDir)); fs.mkdirSync(output)
  const report = { status: 'Failed', profile, executable, entry, entrySha256: createHash('sha256').update(fs.readFileSync(entry)).digest('hex'), actions: [], inputs: [], captures: [], scenarios: [] }
  let child, driver, log = ''
  const close = async () => {
    if (driver) {
      try { await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 50) }); await driver.finish() }
      finally { driver = undefined }
      assert(!report.network.length, 'The isolated smoke does not use a network or model provider.')
    }
    if (child?.exitCode === null) await wait(() => child.exitCode !== null, 'graceful app shutdown', 10000)
  }
  const launch = async () => {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    for (const name of Object.keys(env)) if (name.startsWith('HOODMAGIC_')) delete env[name]
    child = childProcess.spawn(executable, [applicationRoot, `--user-data-dir=${profile}`, `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp'], { cwd: root, env, windowsHide: true })
    child.stdout.on('data', data => { log += data }); child.stderr.on('data', data => { log += data })
    driver = await connect({ applicationRoot, profile, port, output, retainInspectorPromises: true, bootstrapSettleMs: 1000 }, child, report)
  }
  const selectAssistant = async () => {
    await driver.click('.nav-list button', titles.assistant)
    await wait(() => driver.evaluate(selector => !!document.querySelector(selector)?.getClientRects().length, assistant), 'visible production assistant')
  }
  const selectEditing = async () => {
    await driver.click('.nav-list button', titles.editing)
    await wait(() => driver.evaluate(selector => document.querySelector(selector)?.disabled === false, cutInput), 'ready native editing project list')
  }
  const readCut = async () => driver.evaluate(async name => (await window.videoTool.listEditProjects())
    .filter(project => project.name === name).map(project => ({ id: project.id, revision: project.revision, canvas: project.canvas ?? null })), cutName)
  const focusCutEditor = async () => wait(() => driver.evaluate((selector, name) => {
    const editor = document.querySelector(selector)
    return editor?.querySelector('h2')?.textContent === name && editor.contains(document.activeElement)
  }, cutEditor, cutName), 'correct editor is open and focused')
  const read = async () => driver.evaluate((assistant, panel, trigger) => ({
    session: document.querySelector(assistant)?.dataset.sessionId,
    draft: document.querySelector(`${assistant} .creative-composer textarea`)?.value,
    panelOpen: !!document.querySelector(panel), overlay: document.querySelector(panel)?.getAttribute('role') === 'dialog',
    count: document.querySelectorAll(`${panel} li`).length,
    focusReturned: document.activeElement === document.querySelector(trigger),
    oldEntrances: [...document.querySelectorAll('.creative-header button')].filter(button => /View results|Materials|查看成果|项目资料/.test(button.textContent + ' ' + button.getAttribute('aria-label'))).length,
  }), assistant, panel, trigger)
  try {
    await launch()
    // Seed through the actual renderer contextBridge; the inspector cannot set DB state.
    const identities = await driver.evaluate(async () => {
      const call = async (type, fields) => (await window.videoTool.creative({ type, operationId: crypto.randomUUID(), ...fields })).result
      const project = await call('createProject', { title: 'Panel smoke A', creationMode: 'mixed' })
      const next = await call('createSession', { projectId: project.projectId, title: 'Panel smoke B' })
      return { projectId: project.projectId, first: project.sessionId, second: next.sessionId }
    })
    await selectAssistant()
    const pick = async id => driver.click(`[data-testid=creative-session-row][data-session-id="${id}"]`)
    await driver.surface(1280, 820, 1)
    await pick(identities.first)
    await wait(async () => (await read()).session === identities.first, 'first session')
    const composer = `${assistant} .creative-composer textarea`
    await driver.click(composer); await driver.type('draft A')
    await driver.click(trigger)
    await wait(async () => (await read()).panelOpen, 'wide panel')
    let state = await read()
    assert.equal(state.oldEntrances, 0); assert.equal(state.overlay, false); assert.equal(state.count, 0)
    await driver.capture('1280x820-wide-task-panel')
    await driver.key('Escape')
    await wait(async () => !(await read()).panelOpen, 'docked Escape close')
    assert((await read()).focusReturned, 'wide close returns to its trigger')
    await pick(identities.second)
    await wait(async () => (await read()).session === identities.second, 'second session')
    assert.equal((await read()).draft, '')
    await driver.click(composer); await driver.type('draft B')
    await driver.surface(800, 640, 1)
    await driver.click(trigger)
    await wait(async () => (await read()).overlay, 'narrow overlay')
    await driver.key('Tab'); await driver.key('Escape')
    await wait(async () => !(await read()).panelOpen, 'narrow Escape close')
    assert((await read()).focusReturned, 'narrow close returns to its trigger')
    const persisted = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot.sessions.map(s => [s.id, s.value.draft]))
    assert.equal(new Map(persisted).get(identities.first), 'draft A')
    assert.equal(new Map(persisted).get(identities.second), 'draft B')
    report.scenarios.push('wide/narrow task panel, native Escape and focus, actual project/session IPC and independent drafts')
    await driver.surface(1280, 820, 1)
    await selectEditing()
    await driver.click(cutInput); await driver.type(cutName); await driver.key('Enter')
    await focusCutEditor()
    const cuts = await readCut()
    assert.equal(cuts.length, 1, 'created exactly one editing project through Main and Preload')
    assert.equal(cuts[0].canvas, null, 'standalone project does not require a canvas')
    report.editProject = cuts[0]
    await driver.capture('standalone-editing-project')
    await driver.key('Escape')
    await wait(() => driver.evaluate((selector, name) => document.activeElement?.matches(selector) && document.activeElement.textContent.trim() === name, cutRow, cutName), 'editor Escape focuses exact project row')
    await selectAssistant()
    await wait(async () => { const result = await read(); return result.session === identities.second && result.draft === 'draft B' }, 'return from editing preserves active session and draft')
    report.scenarios.push('standalone editing via actual app navigation and IPC, focused editor and exact row, return to same assistant draft')
    await close()
    await launch()
    await selectAssistant()
    state = await wait(async () => { const result = await read(); return result.session === identities.second && result.draft === 'draft B' ? result : undefined }, 'cold process reopen hydrates B and its draft')
    assert(!state.panelOpen)
    report.scenarios.push('cold process restart retains selected session and its draft')
    await driver.capture('cold-reopen-session-B')
    await selectEditing()
    assert.deepEqual(await readCut(), cuts, 'cold load returns the same standalone project ID and revision')
    await driver.click(cutRow, [cutName])
    await focusCutEditor()
    report.scenarios.push('cold process restart reopens the same standalone editing project')
    await close()
    report.status = 'Passed'
  } catch (error) {
    report.error = String(error.stack || error)
    process.exitCode = 1
    if (driver) await driver.capture('failure').catch(() => {})
  } finally {
    try { if (driver) await close() } catch (error) { report.cleanupError = String(error) }
    if (child?.exitCode === null) child.kill()
    fs.writeFileSync(path.join(output, 'process.log'), log)
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`${report.status}: ${path.relative(root, output)}${report.error ? '\n' + report.error : ''}`)
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 })
