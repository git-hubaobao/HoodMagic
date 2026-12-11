'use strict'
// Runs production built Main/Preload/Renderer against owned local files.
// Native picker queues are the only substituted application dependencies.
const { app, BrowserWindow, dialog, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, value) => { const p = path.relative(path.resolve(root), path.resolve(value)); return p === '' || (!path.isAbsolute(p) && p !== '..' && !p.startsWith(`..${path.sep}`)) }
if (!path.isAbsolute(config.profile) || !within(config.temporary, config.profile) || !within(path.join(config.projectRoot, 'tmp'), config.temporary) || !within(path.join(config.projectRoot, 'output', 'ui-optimization'), config.output)) throw new Error('Invalid owned UI optimization audit configuration')
if (app.getPath('userData') !== config.profile) throw new Error('Electron did not honor the isolated application profile')
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const openFiles = [], saveFiles = [], messages = [], network = []
let finished = false, mainWindow, timer
const emit = message => { fs.appendFileSync(path.join(config.output, 'steps.log'), `${new Date().toISOString()} ${message}\n`); console.log(`[native library audit] ${message}`) }
const capture = async name => {
  if (!/^[a-z0-9-]{1,80}$/u.test(name)) throw new Error('Invalid owned capture identity')
  await mainWindow.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const image = await mainWindow.webContents.capturePage()
  if (image.isEmpty()) throw new Error('The real application screenshot is empty')
  fs.writeFileSync(path.join(config.output, `${name}.png`), image.toPNG(), { flag: 'wx' })
}
const fail = async error => {
  if (finished) return
  finished = true; clearTimeout(timer)
  const report = { ok: false, error: String(error?.stack || error).slice(0, 16000), messages, network, actualUserData: app.getPath('userData') }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      report.visibleText = await mainWindow.webContents.executeJavaScript('document.body.innerText')
      await capture('failed-state')
    } catch {}
  }
  fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify(report, null, 2), { flag: 'wx' })
  app.exit(1)
}
process.on('uncaughtException', fail); process.on('unhandledRejection', fail)
dialog.showOpenDialog = async () => {
  const chosen = openFiles.shift()
  if (!chosen || !within(config.temporary, chosen)) throw new Error('The audit did not authorize this native open-file selection')
  emit(`native open: ${path.relative(config.temporary, chosen)}`)
  return { canceled: false, filePaths: [chosen] }
}
dialog.showSaveDialog = async () => {
  const chosen = saveFiles.shift()
  if (!chosen || !within(config.output, chosen)) throw new Error('The audit did not authorize this native save-file selection')
  emit(`native save: ${path.relative(config.output, chosen)}`)
  return { canceled: false, filePath: chosen }
}
dialog.showMessageBox = async (...args) => { throw new Error(`Unexpected native confirmation: ${args.at(-1)?.title || ''}`) }
require('node:diagnostics_channel').channel('undici:request:create').subscribe(message => {
  network.push({ kind: 'main', method: message.request?.method })
  void fail(new Error('The offline local-files smoke attempted a network request'))
})
app.on('browser-window-created', (_event, window) => {
  window.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) {
      const text = String(message).slice(0, 2000)
      if (messages.length < 100) messages.push(text)
      fs.appendFileSync(path.join(config.output, 'renderer.log'), `${text}\n`)
    }
  })
  window.webContents.on('render-process-gone', (_event, details) => { if (!finished) void fail(new Error(`Application renderer exited: ${details.reason}`)) })
})
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    network.push({ kind: 'renderer', method: details.method }); callback({ cancel: true })
  })
  timer = setTimeout(() => { void fail(new Error('The owned native smoke timed out')) }, 180_000)
  const polling = setInterval(async () => {
    if (finished || mainWindow) { clearInterval(polling); return }
    const windows = BrowserWindow.getAllWindows().filter(window => !window.isDestroyed())
    const recovery = windows.find(window => /startup-recovery\.html(?:$|[?#])/u.test(window.webContents.getURL()))
    if (recovery) { clearInterval(polling); await fail(new Error(`Production Main opened recovery: ${await recovery.webContents.executeJavaScript('document.body.innerText')}`)); return }
    const window = windows.find(window => /\/renderer\/index\.html(?:$|[?#])/u.test(window.webContents.getURL()))
    if (!window || window.webContents.isLoading()) return
    mainWindow = window; clearInterval(polling)
    try {
      // Parallel audit windows can occlude this window. Keep its animation
      // frames active without altering the production window security policy.
      window.webContents.setBackgroundThrottling(false)
      emit(`real Main window; profile ${app.getPath('userData')}`)
      const security = window.webContents.getLastWebPreferences()
      if (security.nodeIntegration || !security.contextIsolation || !security.sandbox) throw new Error('The production window security boundary changed')
      const result = await require('./uiOptimizationLibraryApplicationScenario.cjs')({ window, config, openFiles, saveFiles, emit, capture })
      if (openFiles.length || saveFiles.length) throw new Error('The native file-operation queue did not drain')
      if (network.length) throw new Error('The offline smoke attempted network access')
      fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify({ ok: true, result, actualUserData: app.getPath('userData'), electron: process.versions.electron, security: { sandbox: security.sandbox, contextIsolation: security.contextIsolation, nodeIntegration: security.nodeIntegration }, messages, network, finishedAt: new Date().toISOString() }, null, 2), { flag: 'wx' })
      finished = true; clearTimeout(timer)
      emit('passed; requesting production shutdown barrier')
      const forced = setTimeout(() => app.exit(2), 20_000); forced.unref()
      app.quit()
    } catch (error) { await fail(error) }
  }, 50)
}).catch(fail)
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(fail)
