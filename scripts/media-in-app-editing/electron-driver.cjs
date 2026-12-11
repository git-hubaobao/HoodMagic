'use strict'

const fs = require('node:fs')
const path = require('node:path')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function wait(read, label, timeout = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const value = await read()
    if (value) return value
    await delay(80)
  }
  throw Error(`Timeout: ${label}`)
}

/**
 * The debugger is bound to loopback on an ephemeral port of this run's process.
 * Both modes drive the actual Electron Main/webContents; packaged mode launches
 * HoodMagic.exe, not electron.exe against app.asar. No product bridge is patched.
 */
async function connect(config, child, report) {
  const target = await wait(async () => {
    if (child.exitCode !== null) throw Error(`Electron exited ${child.exitCode} before inspector connected`)
    try {
      return (await (await fetch(`http://127.0.0.1:${config.port}/json/list`)).json())[0]
    } catch { return null }
  }, 'Electron Main inspector', 45000)
  // An inspector evaluation can re-enter Electron while its ESM facade is
  // being initialized. Allow the audited application to finish native startup
  // before loading any Electron export in this opt-in full App harness.
  if (config.bootstrapSettleMs) await delay(Math.min(10000, config.bootstrapSettleMs))
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  let sequence = 0
  const pending = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    message.error ? entry.reject(Error(JSON.stringify(message.error))) : entry.resolve(message.result)
  })
  ws.addEventListener('close', () => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(Error('Main inspector closed')) }
    pending.clear()
  })
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`Inspector timeout: ${method}`)) }, 30000)
    pending.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const main = async (fn, ...args) => {
    const expression = `(async()=>{try{return await (${fn.toString()})(...${JSON.stringify(args)})}
      catch(error){return {__auditError:String(error?.stack||error)}}})()`
    const response = await send('Runtime.evaluate', {
      // During restart V8 may collect an inspector-only awaited Promise. The
      // opt-in audit root keeps it alive until the next sequential evaluation.
      expression: config.retainInspectorPromises ? `globalThis.__mediaInAppAuditEvaluation = ${expression}` : expression,
      awaitPromise: true, returnByValue: true,
    })
    if (response.exceptionDetails) throw Error(JSON.stringify(response.exceptionDetails))
    const value = response.result?.value
    if (value?.__auditError) throw Error(value.__auditError)
    return value
  }
  await wait(() => main(applicationRoot => {
    const require = process.getBuiltinModule('module').createRequire(applicationRoot + '/package.json')
    // The inspector can accept evaluations before Electron installs its native
    // module exports. Re-read the module until its public app API is available;
    // do not retain the npm electron executable path returned during bootstrap.
    let electron
    try { electron = require('electron/main') }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND') return false; throw error }
    if (!electron?.app || typeof electron.app.isReady !== 'function') return false
    globalThis.__mediaInAppAudit = { electron, fs: require('node:fs'), network: [], errors: [] }
    return true
  }, config.applicationRoot), 'Electron native Main API', 45000)
  const runtime = await wait(() => main(() => {
    const { app, BrowserWindow, screen } = globalThis.__mediaInAppAudit.electron
    if (!app.isReady()) return null
    const window = BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) &&
      !w.webContents.isLoading())
    if (!window) return null
    return { windowId: window.id, executable: process.execPath, isPackaged: app.isPackaged,
      profile: app.getPath('userData'), appPath: app.getAppPath(), versions: process.versions,
      minimumSize: window.getMinimumSize(), bounds: window.getBounds(), contentBounds: window.getContentBounds(),
      displays: screen.getAllDisplays().map(d => ({ bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor })) }
  }), 'production main window', 45000)
  if (path.resolve(runtime.profile).toLowerCase() !== path.resolve(config.profile).toLowerCase()) {
    throw Error('Refusing to drive a non-isolated profile')
  }
  if (config.packaged && !runtime.isPackaged) throw Error('Packaged acceptance requires actual HoodMagic.exe isPackaged=true')
  report.runtime = runtime
  await main(windowId => {
    const audit = globalThis.__mediaInAppAudit
    const window = audit.electron.BrowserWindow.fromId(windowId)
    audit.mediaOpenErrors = []
    const handlers = audit.electron.ipcMain._invokeHandlers
    if (handlers instanceof Map) for (const channel of ['hoodmagic:chat-media:open', 'hoodmagic:canvas-media:open']) {
      const original = handlers.get(channel)
      if (typeof original !== 'function') continue
      handlers.set(channel, async (event, ...args) => {
        try { return await original(event, ...args) }
        catch (error) {
          audit.mediaOpenErrors.push({ channel, sender: event.sender.id, args, error: String(error?.stack || error) })
          throw error
        }
      })
    }
    window.webContents.setBackgroundThrottling(false)
    window.show()
    window.focus()
    window.webContents.on('console-message', (_event, ...args) => {
      const message = args.find(value => value && typeof value === 'object' && 'message' in value)
      if (message?.level === 'error') audit.errors.push({ level: message.level, message: message.message })
    })
    audit.electron.session.defaultSession.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*'] },
      (details, callback) => {
        audit.network.push({ method: details.method, resourceType: details.resourceType, url: new URL(details.url).origin })
        callback({ cancel: true })
      },
    )
    // Every provider request must go through the production synthetic transport.
    process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(() => {
      audit.network.push({ kind: 'unexpected-main-network' })
    })
  }, runtime.windowId)
  let windowId = runtime.windowId
  const evaluate = (fn, ...args) => main(async (id, expression) => {
    const window = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
    if (!window || window.isDestroyed()) throw Error('Audit window has closed')
    return window.webContents.executeJavaScript(expression, true)
  }, windowId, `(async()=>{try{return await (${fn.toString()})(...${JSON.stringify(args)})}
    catch(error){return {__auditError:String(error?.stack||error)}}})()`).then(value => {
      if (value?.__auditError) throw Error(value.__auditError)
      return value
    })
  const paint = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const input = async events => {
    report.inputs.push({ at: new Date().toISOString(), windowId, events, transport: 'Electron webContents.sendInputEvent' })
    await main(async (id, events) => {
      const window = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
      window.show(); window.focus(); window.webContents.focus()
      const zoom = window.webContents.getZoomFactor()
      for (const event of events) {
        const value = { ...event }
        if ('x' in value) { value.x = Math.round(value.x * zoom); value.y = Math.round(value.y * zoom) }
        window.webContents.sendInputEvent(value)
        await new Promise(resolve => setTimeout(resolve, 12))
      }
    }, windowId, events)
    await paint()
  }
  const key = async (keyCode, modifiers = [], character) => {
    const events = [{ type: 'keyDown', keyCode, modifiers }]
    if (character !== undefined || (keyCode === 'Enter' && !modifiers.includes('control'))) {
      events.push({ type: 'char', keyCode: character ?? '\r', modifiers })
    }
    events.push({ type: 'keyUp', keyCode, modifiers })
    await input(events)
  }
  const type = async text => {
    for (const character of text) {
      if (character === '\n') await key('Enter')
      else await key(character === ' ' ? 'Space' : character, [], character)
    }
  }
  const point = async (x, y, clickCount = 1) => input([
    { type: 'mouseMove', x, y },
    { type: 'mouseDown', x, y, button: 'left', clickCount },
    { type: 'mouseUp', x, y, button: 'left', clickCount },
  ])
  const find = (selector, labels, index = 0) => evaluate((selector, labels, index) => {
    let elements = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length &&
      !e.disabled && (!labels || labels.includes((e.getAttribute('aria-label') || e.textContent).trim())))
    const element = elements[index]
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = element.getBoundingClientRect()
    const points = [...element.getClientRects()].flatMap(r => [
      { x: r.x + r.width / 2, y: r.y + r.height / 2 }, { x: r.x + Math.min(8, r.width / 2), y: r.y + r.height / 2 },
    ])
    const hit = points.find(p => p.x > 0 && p.y > 0 && p.x < innerWidth && p.y < innerHeight &&
      element.contains(document.elementFromPoint(p.x, p.y)))
    return { point: hit, rect: rect.toJSON(), name: element.getAttribute('aria-label') || element.textContent.trim() }
  }, selector, labels, index)
  const click = async (selector, labels, index) => {
    let target = await wait(() => find(selector, labels, index), `${selector} ${labels || ''}`)
    if (!target.point && target.rect.width > 0 && target.rect.height > 0) {
      // Canvas media actions become interactive on native hover. Keep the
      // real hit test after hover; an overlay still cannot be clicked through.
      await input([{ type: 'mouseMove', x: target.rect.x + target.rect.width / 2,
        y: target.rect.y + target.rect.height / 2 }])
      await delay(150)
      target = await find(selector, labels, index)
    }
    if (!target.point) throw Error(`Action is occluded/outside client area: ${target.name}`)
    report.actions.push({ windowId, selector, labels, name: target.name, point: target.point })
    await point(target.point.x, target.point.y)
  }
  const surface = async (width, height, zoom = 1) => {
    const measurement = await main((id, width, height, zoom) => {
      const window = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
      window.setSize(width, height)
      window.webContents.setZoomFactor(zoom)
      return { requested: { width, height, zoom }, bounds: window.getBounds(), contentBounds: window.getContentBounds(),
        minimumSize: window.getMinimumSize(), actualZoom: window.webContents.getZoomFactor() }
    }, windowId, width, height, zoom)
    await paint()
    return measurement
  }
  const capture = async name => {
    await paint(); await delay(250)
    let captureName = name, sequence = 1
    while (fs.existsSync(path.join(config.output, `${captureName}.png`))) captureName = `${name}-${++sequence}`
    const file = path.join(config.output, `${captureName}.png`)
    const detail = await main(async (id, file) => {
      const { electron, fs } = globalThis.__mediaInAppAudit
      const window = electron.BrowserWindow.fromId(id)
      const image = await window.webContents.capturePage()
      if (image.isEmpty()) throw Error('Screenshot is empty')
      fs.writeFileSync(file, image.toPNG(), { flag: 'wx' })
      return { size: image.getSize(), bounds: window.getBounds(), contentBounds: window.getContentBounds(),
        zoom: window.webContents.getZoomFactor() }
    }, windowId, file)
    report.captures.push({ name: captureName, file, windowId, ...detail })
    return file
  }
  const paste = async text => {
    await main(text => {
      const audit = globalThis.__mediaInAppAudit, clipboard = audit.electron.clipboard
      if (!audit.clipboard) audit.clipboard = clipboard.availableFormats().map(format => [format, clipboard.readBuffer(format)])
      clipboard.writeText(text)
    }, text)
    await key('V', ['control'])
  }
  return { main, evaluate, paint, input, point, key, type, find, click, surface, capture, paste, wait, delay,
    useWindow: id => { windowId = id }, getWindowId: () => windowId,
    windows: () => main(() => globalThis.__mediaInAppAudit.electron.BrowserWindow.getAllWindows().map(w =>
      ({ id: w.id, webContentsId: w.webContents.id, url: w.webContents.getURL(), bounds: w.getBounds() }))),
    finish: async () => {
      try {
        const diagnostics = await main(() => {
          const audit = globalThis.__mediaInAppAudit
          if (audit.clipboard) {
            const clipboard = audit.electron.clipboard
            clipboard.clear()
            for (const [format, buffer] of audit.clipboard) clipboard.writeBuffer(format, buffer)
          }
          return { network: audit.network, consoleErrors: audit.errors, mediaOpenErrors: audit.mediaOpenErrors }
        })
        Object.assign(report, diagnostics)
      } finally { ws.close() }
    },
  }
}

module.exports = { connect, wait, delay }
