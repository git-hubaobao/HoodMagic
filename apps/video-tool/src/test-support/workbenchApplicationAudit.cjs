'use strict'
// Isolated driver for the unmodified, built application Main/Preload/Renderer.
// No application API is replaced. Only native file-picker choices are supplied
// from the owned fixture; credentials, models and provider responses are absent.
const { app, BrowserWindow, dialog, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (root, value) => { const p = path.relative(root, value); return p === '' || (!path.isAbsolute(p) && p !== '..' && !p.startsWith(`..${path.sep}`)) }
if (!path.isAbsolute(config.profile) || !within(config.temporary, config.profile) || !within(config.projectRoot, config.temporary) || !within(path.join(config.projectRoot, 'output'), config.output) || !['A', 'B', 'C'].includes(config.phase)) throw new Error('Invalid owned application audit configuration')
// --user-data-dir was empirically checked against app.getPath before any Main
// code loads. Refuse to start when the actual application-data root differs.
if (app.getPath('userData') !== config.profile) throw new Error('Electron did not honor the isolated application profile')
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const openFiles = [], saveFiles = [], choices = [], messages = [], network = []
let finished = false, mainWindow, timer
const emit = (message) => { fs.appendFileSync(path.join(config.output, `${config.phase}-steps.log`), `${new Date().toISOString()} ${message}\n`); console.log(`[application audit ${config.phase}] ${message}`) }
const safe = (error) => String(error?.stack || error).slice(0, 16000)
const fail = (error) => {
  if (finished) return
  finished = true; clearTimeout(timer)
  fs.writeFileSync(path.join(config.output, `${config.phase}-result.json`), JSON.stringify({ ok: false, phase: config.phase, error: safe(error), messages, network, actualUserData: app.getPath('userData') }, null, 2), { flag: 'wx' })
  app.exit(1)
}
process.on('uncaughtException', fail); process.on('unhandledRejection', fail)
dialog.showOpenDialog = async () => {
  const chosen = openFiles.shift()
  if (!chosen) throw new Error('The audit did not authorize this native open-file selection')
  emit(`native open: ${path.relative(config.temporary, chosen)}`)
  return { canceled: false, filePaths: [chosen] }
}
dialog.showSaveDialog = async () => {
  const chosen = saveFiles.shift()
  if (!chosen) throw new Error('The audit did not authorize this native save-file selection')
  if (!within(config.output, chosen)) throw new Error('An export escaped the owned evidence directory')
  emit(`native save: ${path.relative(config.output, chosen)}`)
  return { canceled: false, filePath: chosen }
}
dialog.showMessageBox = async (...args) => {
  const options = args.at(-1), choice = choices.shift()
  if (!choice || !options?.buttons?.includes(choice)) throw new Error(`Unexpected native confirmation: ${options?.title || ''} ${options?.message || ''}`)
  emit(`native decision: ${choice}`)
  return { response: options.buttons.indexOf(choice), checkboxChecked: false }
}
// No network is necessary for an offline creative-workspace acceptance. These
// are restrictions in this test process, not edits to the application policies.
require('node:diagnostics_channel').channel('undici:request:create').subscribe((message) => { network.push({ kind: 'main', method: message.request?.method }); fail(new Error('An offline acceptance attempted a network request')) })
app.on('browser-window-created', (_event, window) => {
  window.webContents.on('console-message', (_event, level, message) => { if (level >= 2) { const text = String(message).slice(0, 2000); if (messages.length < 100) messages.push(text); fs.appendFileSync(path.join(config.output, `${config.phase}-renderer.log`), `${text}\n`) } })
  window.webContents.on('render-process-gone', (_event, details) => { if (!finished) fail(new Error(`Application renderer exited: ${details.reason}`)) })
})
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => { network.push({ kind: 'renderer', method: details.method }); callback({ cancel: true }) })
  timer = setTimeout(() => fail(new Error('The owned application acceptance did not reach its terminal report')), 240_000)
  const polling = setInterval(async () => {
    if (finished || mainWindow) { clearInterval(polling); return }
    const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
    const recovery = windows.find((window) => /startup-recovery\.html(?:$|[?#])/u.test(window.webContents.getURL()))
    if (recovery) { clearInterval(polling); fail(new Error(`Production Main opened its recovery window: ${await recovery.webContents.executeJavaScript('document.body.innerText')}`)); return }
    const window = windows.find((window) => /\/renderer\/index\.html(?:$|[?#])/u.test(window.webContents.getURL()))
    if (!window || window.webContents.isLoading()) return
    mainWindow = window; clearInterval(polling)
    try {
      emit(`real Main window ${window.webContents.id}; profile ${app.getPath('userData')}`)
      const security = window.webContents.getLastWebPreferences()
      if (security.nodeIntegration || !security.contextIsolation || !security.sandbox) throw new Error('The production window security settings changed during acceptance')
      const capture = async (name) => {
        if (!/^[a-z0-9-]{1,80}$/u.test(name)) throw new Error('Invalid owned capture identity')
        await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        const image = await window.webContents.capturePage()
        if (image.isEmpty()) throw new Error('The real application screenshot is empty')
        fs.writeFileSync(path.join(config.output, `${config.phase}-${name}.png`), image.toPNG(), { flag: 'wx' })
      }
      const result = await require(config.scenario === 'chat-canvas-templates' ? './chatCanvasTemplateApplicationScenario.cjs' : './workbenchApplicationScenario.cjs')({ window, config, openFiles, saveFiles, choices, emit, capture })
      if (openFiles.length || saveFiles.length || choices.length) throw new Error('The native file-operation queue did not drain')
      if (network.length) throw new Error('The offline application acceptance attempted network access')
      fs.writeFileSync(path.join(config.output, `${config.phase}-result.json`), JSON.stringify({ ok: true, phase: config.phase, result, actualUserData: app.getPath('userData'), actualDataRoot: path.join(app.getPath('userData'), 'video-tool'), electron: process.versions.electron, security: { sandbox: security.sandbox, contextIsolation: security.contextIsolation, nodeIntegration: security.nodeIntegration }, messages, network, finishedAt: new Date().toISOString() }, null, 2), { flag: 'wx' })
      finished = true; clearTimeout(timer)
      emit('scenario passed; requesting the real application shutdown barrier')
      const forced = setTimeout(() => app.exit(2), 20_000); forced.unref()
      app.quit()
    } catch (error) { fail(error) }
  }, 50)
}).catch(fail)
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(fail)
