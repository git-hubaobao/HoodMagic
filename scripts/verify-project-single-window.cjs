'use strict'
// Run after building apps/video-tool. Only native picker choices are simulated.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { isolate, choose, verifyPickers } = require('./project-canvas-fixtures/template-electron.cjs')
const { inspectorPort } = require('./project-canvas-fixtures/inspector-port.cjs')

const parent = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(parent, { recursive: true })
const run = fs.mkdtempSync(path.join(parent, 'single-window-'))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const file = path.join(run, '窗口切换.hoodcreative')
const packaged = process.argv.includes('--packaged')
const report = { status: 'Failed', checks: [], build: fileHash(path.join(applicationRoot, packaged ? 'release/win-unpacked/resources/app.asar' : 'out/main/index.js')) }

// The ordinary driver calls show() and focus() when connecting. Inspect the
// project directly so a hidden project cannot pass the visibility check.
async function inspectAndClose(port, pid) {
  const [target] = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = () => reject(Error('Project inspector unavailable'))
    })
    const read = async (root, expectedPid) => {
      if (process.pid !== expectedPid) throw Error('Unexpected inspector target')
      const { BrowserWindow } = process.getBuiltinModule('module').createRequire(root + '/package.json')('electron/main')
      const visible = BrowserWindow.getAllWindows().filter(w => w.isVisible())
      const window = visible[0]
      if (visible.length !== 1 || window.isMinimized()) throw Error(JSON.stringify(BrowserWindow.getAllWindows().map(w=>[w.id,w.isVisible(),w.isMinimized(),w.getBounds()])))
      const id = await window.webContents.executeJavaScript(
        'window.videoTool.projectFileWindow && window.videoTool.creative({type:"snapshot"}).then(r => r.snapshot.projects[0].id)')
      const bounds = window.getBounds()
      setTimeout(() => window.close(), 350)
      return { id, bounds, maximized: window.isMaximized() }
    }
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Project inspection timeout')), 15000)
      socket.onmessage = event => {
        const message = JSON.parse(event.data)
        if (message.id !== 1) return
        clearTimeout(timer)
        if (message.error || message.result.exceptionDetails) reject(Error(event.data))
        else resolve(message.result.result.value)
      }
      socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
        expression: `(${read})(${JSON.stringify(applicationRoot)},${pid})`, awaitPromise: true, returnByValue: true,
      } }))
    })
    assert.ok(result.id)
    return result
  } finally { socket.close() }
}

async function verify(host) {
  await isolate(host)
  const home = () => host.main(id => {
    const { electron, child } = globalThis.__mediaInAppAudit
    const window = electron.BrowserWindow.fromId(id) ?? electron.BrowserWindow.getAllWindows()[0]
    return { id: window?.id, visible: !!window?.isVisible(), loaded: !!window && !window.webContents.isLoading(),
      maximized: window?.isMaximized(), bounds: window?.getBounds(), pid: child?.pid, exit: child?.exitCode,
      rendererPids: electron.app.getAppMetrics().filter(m => m.type === 'Tab').map(m => m.pid) }
  }, host.getWindowId())
  const invoke = type => host.evaluate(async request => (await window.videoTool.creative(request)).result,
    { type, operationId: randomUUID(), ...(type === 'createProjectFile' ? { title: '窗口切换' } : {}) })
  assert.equal((await home()).visible, true)
  let id
  for (const kind of ['save', 'open']) {
    report.stage = kind
    if (kind === 'open') {
      await host.main(id => { globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).maximize() }, host.getWindowId())
      await wait(async () => (await home()).maximized, 'home maximized')
    }
    const origin = await home()
    const port = await inspectorPort()
    await choose(host, run, kind, 'hoodcreative', file, port)
    try {
      assert.equal((await invoke(kind === 'save' ? 'createProjectFile' : 'openProjectFile')).launched, true)
      assert.ok(fs.statSync(file).size > 0)
      assert.ok(origin.rendererPids.length)
      await wait(async () => {
        const state = await home()
        return !state.id && !state.rendererPids.length
      }, 'old renderer released after confirmed saves')
      const before = await home()
      assert.equal(before.exit, null)
      const project = await inspectAndClose(port, before.pid)
      assert.equal(project.maximized, origin.maximized)
      if (!origin.maximized) assert.deepEqual(project.bounds, origin.bounds)
      if (id) assert.equal(project.id, id)
      id = project.id
      assert.equal((await home()).visible, false)
      await wait(async () => {
        const state = await home()
        return state.exit === 0 && state.visible && state.loaded && state.id !== origin.id
      }, 'normal project close restores original home', 20000)
      const after = await home()
      host.useWindow(after.id)
      assert.equal(await host.evaluate(() => window.videoTool.projectFileWindow), false)
      report.checks.push({ kind, origin, before, project, after })
    } finally {
      await host.main(() => {
        const { child } = globalThis.__mediaInAppAudit
        if (child?.exitCode === null) child.kill()
      })
    }
  }
  report.stage = 'cancel'
  const before = await home()
  await choose(host, run, 'open', 'hoodcreative')
  assert.equal((await invoke('openProjectFile')).cancelled, true)
  assert.deepEqual(await home(), before)
  report.stage = 'invalid file'
  const invalid = path.join(run, 'broken.hoodcreative')
  fs.writeFileSync(invalid, 'not a project')
  await choose(host, run, 'open', 'hoodcreative', invalid, await inspectorPort())
  const failed = await invoke('openProjectFile').catch(() => undefined)
  assert.ok(!failed?.launched)
  assert.equal((await home()).visible, true)
  report.checks.push('Invalid project leaves home visible')
  await verifyPickers(host, report.host, 4)
  report.checks.push('Cancel leaves the original home visible without launching another process')
}

launch({ run, output, report }, 'host', null, verify, { packaged })
  .then(() => { report.status = 'Passed' })
  .catch(error => { report.error = String(error.stack); process.exitCode = 1 })
  .finally(() => {
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log(report.status, output, report.error ?? '')
  })
