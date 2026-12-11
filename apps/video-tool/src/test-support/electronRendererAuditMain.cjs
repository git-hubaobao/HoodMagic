'use strict'
// Test-only process. Never imports the application Main or opens a real user profile.
const { app, BrowserWindow, ipcMain, protocol } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
if (!/^[a-f0-9-]{36}$/.test(config.token) || !path.isAbsolute(config.profile) || !path.isAbsolute(config.output)) throw new Error('Invalid audit ownership configuration')
const origin = new URL(config.url).origin
if (!origin.startsWith('http://127.0.0.1:')) throw new Error('Audit pages must be local')
app.setPath('userData', config.profile)
// Offscreen software composition avoids depending on a visible desktop or RDP session.
// https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering
if (config.graphics === 'warp' || config.graphics === 'warp-offscreen') {
  if (process.platform !== 'win32') throw new Error('The WARP audit requires Windows')
  // Isolated test process only: the production application's graphics/security
  // settings are not imported or modified. WARP works in service Session 0.
  // warp-offscreen retains WebGL while never showing a native window.
  app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
} else app.disableHardwareAcceleration()
protocol.registerSchemesAsPrivileged(['hoodmagic-workbench', 'hoodmagic-image', 'hoodmagic-media'].map(scheme => ({ scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } })))
let window, reported = false
const messages = []
// Test-owned local diagnostics only. Logging must not change audit pass/fail,
// graphics, readiness deadlines, or the production application's settings.
let lastStage = 'process:start', lastStageAt = new Date().toISOString(), diagnosticCount = 0
let rendererGone
const childProcessesGone = []
const diagnosticRead = (read) => { try { return read() } catch { return 'unavailable' } }
const diagnosticSnapshot = () => ({
  lastStage, lastStageAt, rendererGone, childProcessesGone,
  gpuFeatureStatus: diagnosticRead(() => app.getGPUFeatureStatus()),
  systemMemory: diagnosticRead(() => process.getSystemMemoryInfo()),
  nativeVisible: diagnosticRead(() => window.isVisible()),
  nativeFocused: diagnosticRead(() => window.isFocused()),
  nativeDestroyed: diagnosticRead(() => window.isDestroyed()),
})
const diagnostic = (event, details = {}) => {
  if (diagnosticCount++ >= 1000) return
  try {
    fs.appendFileSync(path.join(config.output, 'diagnostic.jsonl'), JSON.stringify({
      at: new Date().toISOString(), event, lastStage, details,
    }) + '\n')
  } catch { /* Best-effort evidence must never replace the original result. */ }
}
const stage = (name, details) => {
  lastStage = name
  lastStageAt = new Date().toISOString()
  diagnostic('stage', details)
}
diagnostic('process:start', { pid: process.pid, versions: process.versions, graphics: config.graphics, focusIsolation: config.focusIsolation })
app.on('child-process-gone', (_event, details) => {
  childProcessesGone.push({ at: new Date().toISOString(), ...details })
  if (childProcessesGone.length > 20) childProcessesGone.shift()
  diagnostic('child-process-gone', { ...details, gpuFeatureStatus: diagnosticRead(() => app.getGPUFeatureStatus()) })
})
const own = (event, token) => {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || token !== config.token) throw new Error('Untrusted audit sender')
}
const reportFailure = (error) => {
  if (reported) return
  reported = true
  const diagnostics = diagnosticSnapshot()
  diagnostic('failure', { error: String(error?.stack || error), diagnostics })
  fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify({ ok: false, error: String(error?.stack || error), messages, diagnostics }), { flag: 'wx' })
  app.exit(1)
}
const READINESS_TIMEOUT_MS = 8000
const nativeState = (read) => { try { return read() } catch { return 'unavailable' } }
const readinessTimeout = (stage) => new Error(
  `Owned-window readiness timed out: stage=${stage}; nativeVisible=${nativeState(() => window.isVisible())}; nativeFocused=${nativeState(() => window.isFocused())}; webContentsFocused=${nativeState(() => window.webContents.isFocused())}; nativeMinimized=${nativeState(() => window.isMinimized())}; nativeDestroyed=${nativeState(() => window.isDestroyed())}`,
)
// Main's clock is independent of the renderer/compositor frame clock. A timer
// only rejects readiness; it never stands in for a delivered RAF or paint.
const withinReadinessDeadline = (stage, deadline, operation) => {
  let timer
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) { reject(readinessTimeout(stage)); return }
    timer = setTimeout(() => reject(readinessTimeout(stage)), remaining)
    Promise.resolve().then(() => {
      if (Date.now() >= deadline) throw readinessTimeout(stage)
      return operation()
    }).then(value => {
      if (Date.now() >= deadline) reject(readinessTimeout(stage))
      else resolve(value)
    }, reject)
  }).finally(() => clearTimeout(timer))
}
const waitForFrames = (stage, deadline, count) => withinReadinessDeadline(stage, deadline, () =>
  window.webContents.executeJavaScript(`new Promise(resolve => { let frames = ${count}; const next = () => { if (--frames === 0) resolve(); else requestAnimationFrame(next) }; requestAnimationFrame(next) })`),
)
// One subscription per owned WebContents; concurrent callers share presentation
// receipts without ending one another's subscription. A receipt only counts after
// this caller's post-RAF invalidation, never a timer or a cached screenshot.
const presentationWaiters = new Set()
let presentationSubscription, presentationSequence = 0, pointerPresentationReady = false
const releasePresentationSubscription = () => {
  if (presentationWaiters.size || !presentationSubscription) return
  presentationSubscription = undefined
  try {
    if (!window.webContents.isDestroyed()) window.webContents.endFrameSubscription()
  } catch (error) { diagnostic('presentation:cleanup-failed', { error: String(error) }) }
}
// Offscreen composition can deliver RAF before its first native hit-test surface.
// Each caller owns its listener; a late or empty paint cannot release another call.
let offscreenPointerReady = false
const waitForOffscreenPresentation = async (label, deadline) => {
  let painted, armed = false
  try {
    return await withinReadinessDeadline(label, deadline, () => new Promise(resolve => {
      painted = (_event, dirtyRect, image) => {
        if (!armed || image.isEmpty()) return
        const receipt = { sequence: ++presentationSequence, size: image.getSize(), dirtyRect }
        diagnostic('presentation:offscreen-paint', receipt)
        resolve(receipt)
      }
      window.webContents.on('paint', painted)
      diagnostic('presentation:requested', { label, afterSequence: presentationSequence, offscreen: true })
      window.webContents.invalidate()
      armed = true
    }))
  } finally {
    armed = false
    if (painted) window.webContents.removeListener('paint', painted)
  }
}
const waitForPresentation = async (label, deadline) => {
  if (config.graphics !== 'warp') return
  let waiter
  try {
    return await withinReadinessDeadline(label, deadline, () => new Promise((resolve, reject) => {
      waiter = { resolve, reject, armed: false }
      presentationWaiters.add(waiter)
      if (!presentationSubscription) {
        const owner = {}
        presentationSubscription = owner
        window.webContents.beginFrameSubscription((image, dirtyRect) => {
          if (presentationSubscription !== owner || image.isEmpty()) return
          const receipt = { sequence: ++presentationSequence, size: image.getSize(), dirtyRect }
          diagnostic('presentation:frame', receipt)
          for (const pending of presentationWaiters) if (pending.armed) pending.resolve(receipt)
        })
      }
      diagnostic('presentation:requested', { label, afterSequence: presentationSequence })
      window.webContents.invalidate()
      waiter.armed = true
    }))
  } finally {
    if (waiter) presentationWaiters.delete(waiter)
    releasePresentationSubscription()
  }
}
app.whenReady().then(async () => {
  stage('app:ready', { gpuFeatureStatus: diagnosticRead(() => app.getGPUFeatureStatus()) })
  const fixturePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNQ6bv9HwAE9AKN7xCUOQAAAABJRU5ErkJggg==', 'base64')
  // Synthetic pixels served only by this isolated test process. Never reads
  // production artifacts or requests supplier URLs.
  const sharp = require('sharp')
  const fixtureImages = await Promise.all([0, 1, 2].map(index => sharp({ create: { width: index === 0 ? 240 : 640, height: index === 0 ? 320 : 360, channels: 3, background: index === 0 ? '#668899' : index === 1 ? '#889966' : '#996688' } }).png().toBuffer()))
  const ownedMedia = request => {
    const fixture = config.mediaFixtures?.[request.url.split('?')[0]]
    if (!fixture) return undefined
    const bytes = fs.readFileSync(fixture.filePath)
    const headers = { 'content-type': fixture.mimeType, 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' }
    if (request.method === 'HEAD') return new Response(null, { headers: { ...headers, 'content-length': String(bytes.length) } })
    const range = request.headers.get('range')
    if (!range) return new Response(bytes, { headers: { ...headers, 'content-length': String(bytes.length) } })
    const match = /^bytes=(\d*)-(\d*)$/u.exec(range)
    const suffix = match && !match[1] && match[2] ? Number(match[2]) : undefined
    const start = suffix !== undefined ? suffix > 0 && Number.isSafeInteger(suffix) ? Math.max(0, bytes.length - suffix) : -1 : match?.[1] ? Number(match[1]) : -1
    const end = suffix !== undefined || !match?.[2] ? bytes.length - 1 : Math.min(Number(match[2]), bytes.length - 1)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= bytes.length)
      return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${bytes.length}` } })
    const body = bytes.subarray(start, end + 1)
    return new Response(body, { status: 206, headers: { ...headers, 'content-length': String(body.length), 'content-range': `bytes ${start}-${end}/${bytes.length}` } })
  }
  protocol.handle('hoodmagic-image', request => {
    const owned = ownedMedia(request); if (owned) return owned
    const match = /^hoodmagic-image:\/\/artifact\/ui-image-([012])$/.exec(request.url)
    return match ? new Response(fixtureImages[Number(match[1])], { headers: { 'content-type': 'image/png' } }) : new Response(null, { status: 404 })
  })
  const pcmBytes = 2 * 8000 * 2, fixtureWav = Buffer.alloc(44 + pcmBytes)
  fixtureWav.write('RIFF', 0); fixtureWav.writeUInt32LE(36 + pcmBytes, 4); fixtureWav.write('WAVEfmt ', 8)
  fixtureWav.writeUInt32LE(16, 16); fixtureWav.writeUInt16LE(1, 20); fixtureWav.writeUInt16LE(1, 22)
  fixtureWav.writeUInt32LE(8000, 24); fixtureWav.writeUInt32LE(16000, 28); fixtureWav.writeUInt16LE(2, 32); fixtureWav.writeUInt16LE(16, 34)
  fixtureWav.write('data', 36); fixtureWav.writeUInt32LE(pcmBytes, 40)
  protocol.handle('hoodmagic-media', request => ownedMedia(request) ?? (/^hoodmagic-media:\/\/artifact\/ui-audio-[012]$/.test(request.url)
    ? new Response(fixtureWav, { headers: { 'content-type': 'audio/wav', 'access-control-allow-origin': '*' } })
    : new Response(null, { status: 404 })))
  protocol.handle('hoodmagic-workbench', (request) => request.url === `hoodmagic-workbench://content/${'1'.repeat(64)}.png` ? new Response(fixturePng, { headers: { 'content-type': 'image/png' } }) : new Response(null, { status: 404 }))
  window = new BrowserWindow({ width: config.width, height: config.height, useContentSize: true, show: false, backgroundColor: '#151617', webPreferences: { preload: path.join(__dirname, 'electronRendererAuditPreload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: config.graphics !== 'warp', backgroundThrottling: false, additionalArguments: [`--hoodmagic-audit-token=${config.token}`] } })
  stage('window:created', { webContentsId: window.webContents.id })
  window.webContents.setZoomFactor(config.zoom)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => callback({ cancel: new URL(details.url).origin !== origin }))
  window.webContents.on('console-message', (_event, level, message) => { if (messages.length < 80) { const text = `[level:${level}] ${String(message).slice(0, 2000)}`; messages.push(text); console.error('[audit renderer]', text); fs.appendFileSync(path.join(config.output, 'renderer-live.log'), text + '\n') } })
  window.webContents.on('did-start-navigation', (details) => {
    diagnostic('did-start-navigation', { isMainFrame: details.isMainFrame, isInPlace: details.isInPlace, pathname: diagnosticRead(() => new URL(details.url).pathname) })
  })
  window.webContents.on('dom-ready', () => stage('renderer:dom-ready'))
  window.webContents.on('did-finish-load', () => stage('renderer:did-finish-load'))
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
    diagnostic('did-fail-load', { errorCode, errorDescription, isMainFrame })
  })
  window.webContents.on('unresponsive', () => diagnostic('renderer:unresponsive', diagnosticSnapshot()))
  window.webContents.on('render-process-gone', (_event, details) => {
    rendererGone = { at: new Date().toISOString(), ...details }
    diagnostic('render-process-gone', { ...details, diagnostics: diagnosticSnapshot() })
    reportFailure(new Error(`Audit renderer exited: ${details.reason}`))
  })
  // Preload observes real DOM delivery without synthesizing or cancelling events.
  ipcMain.on('hoodmagic-test:input-received', (event, token, receipt) => {
    own(event, token)
    if (!receipt || !['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'contextmenu'].includes(receipt.type) ||
        typeof receipt.trusted !== 'boolean' || JSON.stringify(receipt).length > 1500) return
    diagnostic('input:received', { ...receipt, presentationSequence })
  })
  ipcMain.handle('hoodmagic-test:viewport', async (event, token, size) => {
    own(event, token)
    if (!size || !Number.isInteger(size.width) || !Number.isInteger(size.height) || size.width < 360 || size.width > 2560 || size.height < 300 || size.height > 1600 || ![1, 1.25, 1.5].includes(size.zoom)) throw new Error('Invalid audit viewport')
    stage('viewport:start', { width: size.width, height: size.height, zoom: size.zoom })
    const deadline = Date.now() + READINESS_TIMEOUT_MS
    pointerPresentationReady = false
    window.setContentSize(size.width, size.height)
    window.webContents.setZoomFactor(size.zoom)
    await waitForFrames('viewport:frames', deadline, 2)
    await waitForPresentation('viewport:presentation', deadline)
    pointerPresentationReady = true
    return { width: size.width, height: size.height, zoom: size.zoom }
  })
  ipcMain.handle('hoodmagic-test:input', async (event, token, input) => {
    own(event, token)
    stage('input:start', { type: input?.type, keyCode: input?.keyCode, x: input?.x, y: input?.y, button: input?.button, presentationSequence, nativeFocused: diagnosticRead(() => window.isFocused()) })
    if (input && ['keyDown', 'keyUp'].includes(input.type)) {
      if (!['Tab', 'Escape', 'Enter', 'F2', 'Space', 'Backspace', 'Delete', 'Left', 'Right', 'Up', 'Down', 'Home', 'End', 'Z', 'S'].includes(input.keyCode) || input.modifiers && (!Array.isArray(input.modifiers) || input.modifiers.some(value => !['shift', 'control', 'alt', 'meta'].includes(value)))) throw new Error('Invalid owned-window keyboard input')
      // Direct native keys belong to this token-verified fixture window. A
      // concurrent production-App audit can have activated another HWND; merely
      // focusing webContents leaves Chromium's visible keyboard focus inactive.
      window.focus()
      window.webContents.focus()
      window.webContents.sendInputEvent(input)
      if (input.type === 'keyDown' && input.keyCode === 'Enter') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
      await waitForFrames(`input:${input.type}:frames`, Date.now() + READINESS_TIMEOUT_MS, 1)
      return true
    }
    if (input?.type === 'mouseWheel') {
      if (![input.x, input.y, input.deltaY].every(Number.isFinite) || Math.abs(input.deltaY) > 2000) throw new Error('Invalid owned-window scroll input')
      if (input.modifiers && (!Array.isArray(input.modifiers) || input.modifiers.some(value => !['control', 'shift', 'alt', 'meta'].includes(value)))) throw new Error('Invalid owned-window wheel modifiers')
      window.focus()
      window.webContents.focus()
      window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(input.x), y: Math.round(input.y) })
      window.webContents.sendInputEvent({ type: 'mouseWheel', x: Math.round(input.x), y: Math.round(input.y), deltaY: input.deltaY, deltaX: 0, canScroll: true, ...(input.modifiers ? {modifiers: input.modifiers} : {}) })
      await waitForFrames('input:mouseWheel:frames', Date.now() + READINESS_TIMEOUT_MS, 2)
      return true
    }
    if (!input || !['mouseMove', 'mouseDown', 'mouseUp'].includes(input.type) || !Number.isFinite(input.x) || !Number.isFinite(input.y) || input.x < 0 || input.y < 0 || input.x > 2560 || input.y > 1600 || input.button !== undefined && !['left', 'middle', 'right'].includes(input.button)) throw new Error('Invalid owned-window pointer input')
    if (input.modifiers && (!Array.isArray(input.modifiers) || input.modifiers.some(value => value !== 'leftButtonDown'))) throw new Error('Invalid owned-window pointer modifiers')
    if (input.clickCount !== undefined && (!['mouseDown', 'mouseUp'].includes(input.type) || ![1, 2].includes(input.clickCount))) throw new Error('Invalid owned-window click count')
    const deadline = Date.now() + READINESS_TIMEOUT_MS
    if (config.graphics === 'warp' ? !pointerPresentationReady : !offscreenPointerReady) {
      await waitForFrames(`input:${input.type}:frames`, deadline, 1)
      await (config.graphics === 'warp' ? waitForPresentation : waitForOffscreenPresentation)(`input:${input.type}:presentation`, deadline)
      offscreenPointerReady = true
      pointerPresentationReady = true
    }
    if (input.type === 'mouseDown') window.webContents.focus()
    window.webContents.sendInputEvent({ type: input.type, x: Math.round(input.x), y: Math.round(input.y), ...(input.button ? { button: input.button } : {}), ...(input.modifiers ? {modifiers: input.modifiers} : {}), ...(input.type === 'mouseDown' || input.type === 'mouseUp' ? { clickCount: input.clickCount ?? 1 } : {}) })
    await waitForFrames(`input:${input.type}:frames`, deadline, 1)
    return true
  })
  ipcMain.handle('hoodmagic-test:capture', async (event, token, name) => {
    own(event, token)
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(name)) throw new Error('Invalid screenshot identity')
    if (fs.readdirSync(config.output).filter((item) => item.endsWith('.png')).length >= 80) throw new Error('Audit screenshot quota exceeded')
    stage('capture:start', { name })
    const deadline = Date.now() + READINESS_TIMEOUT_MS
    let painted
    try {
      // One deadline includes frame draining AND capture/paint. A queued frame
      // from before the last React commit is not current screenshot evidence.
      await waitForFrames(`capture:${name}:frames`, deadline, 3)
      await waitForPresentation(`capture:${name}:presentation`, deadline)
      // D3D11 WARP uses capturePage; offscreen composition waits for real paint.
      const image = await withinReadinessDeadline(`capture:${name}:${config.graphics === 'warp' ? 'capturePage' : 'paint'}`, deadline, () =>
        config.graphics === 'warp' ? window.webContents.capturePage() : new Promise(resolve => {
          painted = (_paintEvent, _dirty, nextImage) => { if (!nextImage.isEmpty()) resolve(nextImage) }
          window.webContents.on('paint', painted)
          window.webContents.invalidate()
        }),
      )
      const target = path.join(config.output, `${name}.png`)
      fs.writeFileSync(target, image.toPNG(), { flag: 'wx' })
      stage('capture:complete', { name })
      return { name: `${name}.png`, width: image.getSize().width, height: image.getSize().height }
    } finally {
      if (painted) window.webContents.removeListener('paint', painted)
    }
  })
  ipcMain.handle('hoodmagic-test:report', async (event, token, report) => {
    own(event, token)
    if (reported || !report || typeof report.ok !== 'boolean' || JSON.stringify(report).length > 1024 * 1024) throw new Error('Invalid audit report')
    reported = true
    stage('renderer:report', { ok: report.ok })
    fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify({ ...report, messages, diagnostics: diagnosticSnapshot() }), { flag: 'wx' })
    setImmediate(() => { if (!window.isDestroyed()) window.destroy(); app.quit() })
    return true
  })
  if (config.graphics === 'warp') window.showInactive()
  stage('loadURL:start')
  await window.loadURL(config.url)
  stage('loadURL:resolved')
  if (config.focusIsolation) {
    // Attach to a loaded test-owned page, never the initial about:blank target.
    // Parallel windows may own OS foreground: emulate page activation only,
    // not DOM focus, native key delivery, keyboard handlers or focus CSS.
    stage('focus-emulation:start')
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    stage('focus-emulation:ready')
  }
}).catch(reportFailure)
app.on('window-all-closed', () => app.quit())
process.on('uncaughtException', reportFailure)
process.on('unhandledRejection', reportFailure)
