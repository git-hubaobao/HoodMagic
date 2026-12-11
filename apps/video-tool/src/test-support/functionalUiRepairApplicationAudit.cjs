'use strict'
// Loads production Main/Preload/Renderer. Only native file dialogs and the explicit
// production provider-chain test transport are substituted; product APIs are not.
const { app, BrowserWindow, session, dialog, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (parent, target) => {
  const relative = path.relative(path.resolve(parent), path.resolve(target))
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
}
if (!inside(path.join(config.root, 'tmp'), config.profile) ||
    !inside(path.join(config.root, 'output'), config.output) ||
    path.resolve(app.getPath('userData')) !== path.resolve(config.profile)) throw Error('Unsafe isolated audit profile')
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { kind: 'actual-electron-production-main-offline-fixture', phase: config.phase, build: config.build,
  profile: config.profile, startedAt: new Date().toISOString(), checks: [], network: [], dialogs: [],
  screenshots: [], geometry: [], limits: [
    'No real supplier, package, physical DPI, IME device or screen reader validation.',
    'Fixtures are setup data; only recorded UI input and asserted persisted outcomes count as UI acceptance.',
  ] }
const originalIpcHandle = ipcMain.handle
ipcMain.handle = function (channel, listener) {
  return originalIpcHandle.call(this, channel, async function (...args) {
    try {
      const response = await listener.apply(this, args)
      if (channel === 'hoodmagic:canvas-media:draft-changed') {
        result.editorDirtySignals ??= []
        result.editorDirtySignals.push({ webContentsId: args[0].sender.id, dirty: args[1]?.dirty, at: Date.now() })
      }
      if (channel === 'hoodmagic:canvas-media:save') {
        result.editorMainSaves ??= []
        result.editorMainSaves.push({ webContentsId: args[0].sender.id,
          requestedDraft: args[1]?.draft, returnedDraft: response?.draft, revision: response?.draftRevision, at: Date.now() })
      }
      return response
    }
    catch (error) {
      result.mainIpcErrors ??= []
      result.mainIpcErrors.push({ channel, name: error?.name, code: error?.code,
        message: String(error?.message ?? error), stack: String(error?.stack ?? '') })
      throw error
    }
  })
}
app.on('web-contents-created', (_event, contents) => {
  contents.on('console-message', details => {
    result.rendererConsole ??= []
    result.rendererConsole.push({ webContentsId: contents.id, level: details.level,
      message: details.message, line: details.lineNumber, sourceId: details.sourceId })
    if (result.rendererConsole.length > 100) result.rendererConsole.shift()
  })
})
let finished = false, mainWindow, inputPackage = config.packagePath, savePath = path.join(config.output, 'project-export.hoodproject')
const writeResult = () => fs.writeFileSync(path.join(config.output, `${config.phase}-result.json`), JSON.stringify(result, null, 2))
const finish = error => {
  if (finished) return
  finished = true
  if (error) result.error = String(error.stack || error)
  result.finishedAt = new Date().toISOString()
  result.status = !error && !result.network.length && result.checks.length &&
    result.checks.every(check => check.status === 'Passed') ? 'Passed' : 'Failed'
  writeResult()
  app.exit(result.status === 'Passed' ? 0 : 1)
}
process.on('uncaughtException', finish)
process.on('unhandledRejection', finish)
// This audit never permits Node TCP, global fetch or Chromium HTTP traffic.
// The production test transport supplies fixture Responses without opening sockets.
const deny = layer => {
  result.network.push({ layer, at: new Date().toISOString(), blocked: true })
  throw Error(`Offline audit blocked ${layer} network request`)
}
require('node:net').Socket.prototype.connect = function () { return deny('node-tcp') }
globalThis.fetch = async () => deny('global-fetch')
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => deny('undici'))
const blockSession = target => target.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
  result.network.push({ layer: 'chromium', method: details.method, blocked: true })
  callback({ cancel: true })
})
app.on('session-created', blockSession)
dialog.showOpenDialog = async () => {
  result.dialogs.push({ kind: 'open', file: inputPackage })
  return { canceled: false, filePaths: [inputPackage] }
}
dialog.showSaveDialog = async () => {
  result.dialogs.push({ kind: 'save', file: savePath })
  return { canceled: false, filePath: savePath }
}
// Native confirmation launch/cancel can be observed without an unattended OS
// message box hanging the run. This does not stand in for native dialog geometry.
dialog.showMessageBoxSync = (_window, options) => {
  const value = options || _window
  result.dialogs.push({ kind: 'native-confirmation', message: value.message,
    buttons: value.buttons, syntheticDecision: 'cancel' })
  return value.cancelId ?? 1
}
dialog.showMessageBox = async (_window, options) => {
  const value = options || _window
  result.dialogs.push({ kind: 'native-confirmation', message: value.message,
    buttons: value.buttons, syntheticDecision: 'cancel' })
  return { response: value.cancelId ?? 1, checkboxChecked: false }
}
const wait = async (operation, label, timeout = 18000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const value = await operation()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 80))
  }
  throw Error(`Timeout: ${label}`)
}
const assert = (value, message) => { if (!value) throw Error(message) }
app.whenReady().then(async () => {
  blockSession(session.defaultSession)
  mainWindow = await wait(() => {
    const windows = BrowserWindow.getAllWindows()
    assert(!windows.some(window => window.webContents.getURL().startsWith('data:text/html')), 'Production startup entered recovery')
    return windows.find(window => /\/renderer\/index.html/.test(window.webContents.getURL()) && !window.webContents.isLoading())
  }, 'production window', 35000)
  mainWindow.setContentSize(1440, 900)
  mainWindow.webContents.setBackgroundThrottling(false)
  mainWindow.show()
  mainWindow.focus()
  const evaluate = async (target, fn, ...args) => {
    const value = await target.webContents.executeJavaScript(`(async () => {
      try { return await (${fn.toString()})(...${JSON.stringify(args)}) }
      catch (error) { return { __functionalUiEvaluationError: {
        message: String(error?.message ?? error), stack: String(error?.stack ?? ''),
        code: typeof error?.code === 'string' ? error.code : undefined } } }
    })()`, true)
    if (value?.__functionalUiEvaluationError) {
      const detail = value.__functionalUiEvaluationError
      result.rendererRejections ??= []
      result.rendererRejections.push({ webContentsId: target.webContents.id, ...detail })
      throw Object.assign(new Error(detail.message), { stack: detail.stack || detail.message, code: detail.code })
    }
    return value
  }
  const ev = (fn, ...args) => evaluate(mainWindow, fn, ...args)
  const paint = target => evaluate(target || mainWindow, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const setSurface = async (width, height, zoom = 1, target = mainWindow) => {
    target.setContentSize(width, height)
    target.webContents.setZoomFactor(zoom)
    await wait(() => evaluate(target, (width, height) => Math.abs(innerWidth - width) < 2 &&
      Math.abs(innerHeight - height) < 2, width / zoom, height / zoom), 'native content resized and zoomed')
    await paint(target)
  }
  const key = async (keyCode, modifiers = [], target = mainWindow) => {
    target.focus()
    target.webContents.focus()
    for (const type of ['keyDown', 'keyUp']) target.webContents.sendInputEvent({ type, keyCode, modifiers })
    await paint(target)
  }
  const pointClick = async (point, target = mainWindow, button = 'left') => {
    const scale = target.webContents.getZoomFactor()
    await evaluate(target, () => {
      window.__functionalUiPointerEvents = []
      if (window.__functionalUiPointerObserver) return
      window.__functionalUiPointerObserver = true
      for (const type of ['mousedown', 'mouseup', 'click', 'focusin']) document.addEventListener(type, event => {
        window.__functionalUiPointerEvents.push({ type, trusted: event.isTrusted,
          x: event.clientX, y: event.clientY, tag: event.target?.tagName,
          className: String(event.target?.className || ''), at: event.timeStamp })
        if (window.__functionalUiPointerEvents.length > 20) window.__functionalUiPointerEvents.shift()
      }, true)
    })
    target.focus()
    target.webContents.focus()
    const physical = { x: Math.round(point.x * scale), y: Math.round(point.y * scale) }
    target.webContents.sendInputEvent({ type: 'mouseMove', ...physical })
    for (const type of ['mouseDown', 'mouseUp']) target.webContents.sendInputEvent({ type, ...physical, button, clickCount: 1 })
    await paint(target)
    const observed = await evaluate(target, () => ({ events: window.__functionalUiPointerEvents,
      active: { tag: document.activeElement?.tagName, className: String(document.activeElement?.className || '') },
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio } }))
    result.pointerInputs ??= []
    result.pointerInputs.push({ webContentsId: target.webContents.id, cssPoint: point, physicalPoint: physical, scale, ...observed })
    if (result.pointerInputs.length > 160) result.pointerInputs.shift()
  }
  const clickPoint = (selector, text, target = mainWindow) =>
    wait(() => evaluate(target, (selector, text) => {
      const candidates = [...document.querySelectorAll(selector)]
      const element = candidates.find(element => element.getClientRects().length && !element.disabled &&
        (!text || element.textContent.trim() === text || element.getAttribute('aria-label') === text || element.title === text))
      if (!element) return null
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || !element.contains(document.elementFromPoint(x, y))) return null
      return { x, y }
    }, selector, text), `clickable ${selector} ${text || ''}`)
  const click = async (selector, text, target = mainWindow) => {
    await pointClick(await clickPoint(selector, text, target), target)
  }
  const hover = async (selector, target = mainWindow) => {
    const point = await clickPoint(selector, undefined, target)
    const scale = target.webContents.getZoomFactor()
    target.focus()
    target.webContents.focus()
    target.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(point.x * scale), y: Math.round(point.y * scale) })
    await paint(target)
    await wait(() => evaluate(target, selector => document.querySelector(selector)?.matches(':hover'), selector),
      'native hover ' + selector)
  }
  const rapidDoubleClick = async (selector, text, target) => {
    const point = await clickPoint(selector, text, target)
    await evaluate(target, (selector, text) => {
      const button = [...document.querySelectorAll(selector)].find(element =>
        element.getClientRects().length && element.textContent.trim() === text && !element.disabled)
      window.__functionalUiDoubleClick = []
      for (const type of ['mousedown', 'mouseup', 'click', 'dblclick']) button.addEventListener(type, event => {
        window.__functionalUiDoubleClick.push({ type: event.type, detail: event.detail,
          trusted: event.isTrusted, at: event.timeStamp, disabled: button.disabled,
          prompt: document.querySelector('textarea')?.value })
      }, { capture: true })
    }, selector, text)
    const scale = target.webContents.getZoomFactor()
    const physical = { x: Math.round(point.x * scale), y: Math.round(point.y * scale) }
    target.focus()
    target.webContents.focus()
    target.webContents.sendInputEvent({ type: 'mouseMove', ...physical })
    const dispatched = [], startedAt = Date.now()
    // Two native gestures without an intervening frame, wait or IPC submit.
    for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) {
      target.webContents.sendInputEvent({ type, ...physical, button: 'left', clickCount })
      dispatched.push({ type, clickCount, elapsedMs: Date.now() - startedAt })
    }
    await paint(target)
    return { selector, text, cssPoint: point, physicalPoint: physical, dispatched }
  }
  const clickLabel = async (selector, labels, target = mainWindow) => {
    const label = await wait(() => evaluate(target, (selector, labels) => {
      const button = [...document.querySelectorAll(selector)].find(element => element.getClientRects().length &&
        !element.disabled && labels.includes(element.textContent.trim()))
      return button?.textContent.trim()
    }, selector, labels), 'current operation label ' + labels.join('/'))
    await click(selector, label, target)
    return label
  }
  const fill = async (selector, value, target = mainWindow) => {
    let focused = false
    for (let attempt = 0; attempt < 3; attempt++) {
      await click(selector, undefined, target)
      focused = await evaluate(target, selector => document.activeElement?.matches(selector), selector)
      if (focused) break
      await paint(target)
    }
    assert(focused, `Native pointer did not focus input: ${selector}; ${JSON.stringify(result.pointerInputs?.at(-1))}`)
    await key('A', ['control'], target)
    // insertText goes through Chromium's native editing/input path (including React).
    target.webContents.insertText(value)
    await paint(target)
    assert(await evaluate(target, (selector, value) => document.querySelector(selector)?.value === value, selector, value),
      `Input did not receive text: ${selector}`)
  }
  const capture = async (name, target = mainWindow) => {
    await paint(target)
    const file = `${config.phase}-${name}.png`
    fs.writeFileSync(path.join(config.output, file), (await target.webContents.capturePage()).toPNG())
    result.screenshots.push(file)
    return file
  }
  const run = async (id, operation) => {
    const check = { id, status: 'Unrun', startedAt: new Date().toISOString() }
    result.checks.push(check)
    console.log(`RUN ${config.phase}/${id}`)
    try {
      check.evidence = await operation()
      check.status = 'Passed'
    } catch (error) {
      check.status = 'Failed'
      check.error = String(error.stack || error)
      try {
        check.dom = await ev(() => document.body.innerText.slice(0, 18000))
        check.screenshot = await capture(`failure-${id.replace(/[^a-z0-9-]/gi, '-').slice(0, 75)}`)
      } catch {}
    }
    check.finishedAt = new Date().toISOString()
    writeResult()
    console.log(`${check.status} ${config.phase}/${id}${check.error ? ': ' + check.error.split('\n')[0] : ''}`)
    return check.status === 'Passed' ? check.evidence : undefined
  }
  const blocked = (id, reason) => result.checks.push({ id, status: 'Blocked', reason })
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.new-task-button')), 'production App ready')
  const workflow = () => ev(async () => {
    const state = await window.videoTool.getSessionState()
    return state.activeWorkspaceItem?.kind === 'canvas' ? window.videoTool.getWorkflowForCanvasItem(state.activeWorkspaceItem.id) : null
  })
  const settings = () => ev(() => window.videoTool.getSettings())
  const language = async value => {
    if ((await settings()).interfaceLanguage === value) return
    await click('.topbar-select button[aria-label="选择界面语言"], .topbar-select button[aria-label="Select interface language"]')
    await click(`.select-menu-option[data-value="${value}"]`)
    await key('Escape')
    await wait(async () => (await settings()).interfaceLanguage === value, 'stored language')
  }
  const theme = async value => {
    if ((await settings()).appearanceTheme === value) return
    await click('.topbar-select button[data-value]')
    await click(`.select-menu-option[data-value="${value}"]`)
    await key('Escape')
    await wait(async () => (await settings()).appearanceTheme === value, 'stored theme')
  }
  const dismiss = async () => {
    for (let count = 0; count < 12 && await ev(() => !!document.querySelector('.notification-dismiss')); count++)
      await click('.notification-dismiss')
  }
  const reload = async () => {
    await new Promise(resolve => { mainWindow.webContents.once('did-finish-load', resolve); mainWindow.webContents.reload() })
    await wait(() => ev(() => !!document.querySelector('.new-task-button') && !!window.videoTool), 'reloaded App')
  }
  const createCanvas = async title => {
    await click('.new-task-button')
    await fill('.new-task-dialog input:not([type=radio])', title)
    await click('.workspace-kind-card[data-kind=canvas]')
    await click('.new-task-dialog button', '创建')
    await wait(() => ev(() => !document.querySelector('.new-task-dialog')), 'canvas created')
    await dismiss()
    return wait(workflow, 'canvas persisted')
  }
  const projectMenu = async label => {
    await click('.canvas-project-menu > button')
    await click('[role=menuitem]', label)
  }
  const importProject = async (mode, title) => {
    await projectMenu(mode === 'merge' ? '导入到当前画板' : '打开画板工程')
    await click('.project-transfer-panel button', '选择工程包')
    await wait(() => ev(() => {
      const alert = document.querySelector('.project-transfer-panel [role=alert]')
      if (alert?.textContent) throw Error('Production inspection rejected: ' + alert.textContent)
      return !!document.querySelector('[data-project-import]')
    }), 'project inspected')
    const inspection = await ev(() => ({
      id: document.querySelector('[data-project-import]').getAttribute('data-project-import'),
      text: document.querySelector('[data-project-import]').textContent,
      checkboxCount: document.querySelectorAll('[data-project-import] input[type=checkbox]').length,
    }))
    assert(!inspection.checkboxCount, 'Complete project requires an acknowledgement checkbox')
    if (title) await fill('.project-transfer-name input', title)
    const screenshot = await capture(`${mode}-inspection`)
    await clickLabel('.project-transfer-footer button', mode === 'merge' ? ['导入', '导入到当前画板'] : ['打开', '导入新画板'])
    await wait(() => ev(() => !document.querySelector('.project-transfer-panel')), 'project published')
    await wait(async () => (await workflow())?.nodes.length >= config.fixture.nodeCount, 'published graph')
    await dismiss()
    return { inspection, screenshot, workflow: await workflow() }
  }
  const exportProject = async destination => {
    savePath = destination
    await projectMenu('导出画板工程')
    await clickLabel('.project-transfer-panel button', ['导出', '检查并冻结当前画板'])
    await wait(() => ev(() => !!document.querySelector('[data-project-export]')), 'production collector froze project')
    const inspection = await ev(async () => {
      const id = document.querySelector('[data-project-export]').getAttribute('data-project-export')
      return window.videoTool.getCanvasProjectExport(id)
    })
    assert(inspection.offlineComplete && !inspection.externalDependencies.length,
      'Production collector reported incomplete originals: ' + JSON.stringify(inspection.externalDependencies))
    await capture('complete-export-inspection')
    await clickLabel('.project-transfer-footer button', ['导出', '保存完整工程'])
    await wait(() => fs.existsSync(destination) && fs.statSync(destination).size > 0, 'exported bytes')
    // The completed panel intentionally retains the transfer receipt.
    if (await ev(() => !!document.querySelector('.project-transfer-panel')))
      await click('.project-transfer-close')
    await wait(() => ev(() => !document.querySelector('.project-transfer-panel')), 'export modal closed')
    return { path: destination, size: fs.statSync(destination).size,
      sha256: createHash('sha256').update(fs.readFileSync(destination)).digest('hex'),
      inspection: { operationId: inspection.operationId, offlineComplete: inspection.offlineComplete,
        nodes: inspection.nodeCount, outputs: inspection.outputCount, files: inspection.fileCount } }
  }
  const verifyClosure = async doc => {
    const includesNative = doc.nodes.some(node => node.data.label === 'Native image history')
    assert(doc.nodes.length === config.fixture.nodeCount + (includesNative ? 4 : 0) &&
      doc.edges.length === config.fixture.edgeCount, 'Graph node/edge count changed')
    const snapshots = await ev(id => window.videoTool.listImportedCanvasResults(id), doc.id)
    assert(snapshots.length === (includesNative ? 24 : 12) &&
      snapshots.reduce((total, snapshot) => total + snapshot.outputs.length, 0) === (includesNative ? 48 : 24),
      'Three histories × two outputs × four media not preserved')
    for (const kind of ['image', 'video', 'audio', 'text']) {
      const family = snapshots.filter(snapshot => snapshot.mediaKind === kind &&
        snapshot.sourceSummary.label === 'Functional UI audit history')
      assert(family.length === 3 && family.every(snapshot => snapshot.outputs.length === 2), `History lost for ${kind}`)
      assert(family.every(snapshot => snapshot.selectedOutputId === snapshot.outputs[1].id &&
        snapshot.outputs[0].index === 0 && snapshot.outputs[1].index === 1 &&
        snapshot.outputs[0].role === 'primary' && snapshot.outputs[1].role === 'alternate'), `Output identity/order lost for ${kind}`)
    }
    const available = []
    for (const snapshot of snapshots) for (const output of snapshot.outputs) {
      const preview = await ev((id, reference) => window.videoTool.previewImportedCanvasResult(id, reference),
        doc.id, { snapshotId: snapshot.id, outputId: output.id })
      assert(preview.availability === 'available', `Original unavailable: ${snapshot.name}/${output.name}`)
      available.push({ name: output.name, kind: preview.mediaKind, url: preview.mediaUrl, text: preview.text })
    }
    const decoded = {}
    for (const kind of ['image', 'video', 'audio', 'text']) {
      const preview = available.find(item => item.kind === kind)
      decoded[kind] = await ev(async (kind, preview) => {
        if (kind === 'text') { if (!preview.text) throw Error('Empty text original'); return { characters: preview.text.length } }
        const element = document.createElement(kind === 'image' ? 'img' : kind)
        element.src = preview.url
        element.style.cssText = 'position:fixed;left:0;top:0;width:160px;z-index:99999'
        document.body.append(element)
        try {
          if (kind === 'image') { await element.decode(); return { width: element.naturalWidth, height: element.naturalHeight } }
          element.muted = true
          await new Promise((resolve, reject) => {
            element.addEventListener('loadedmetadata', resolve, { once: true })
            element.addEventListener('error', () => reject(Error('Local original decode failed')), { once: true })
            setTimeout(() => reject(Error('Original decode timeout')), 10000)
          })
          await element.play()
          await new Promise(resolve => setTimeout(resolve, 240))
          element.pause()
          if (!(element.currentTime > 0)) throw Error('Original playback did not advance')
          return { width: element.videoWidth, height: element.videoHeight, duration: element.duration, currentTime: element.currentTime }
        } finally { element.remove() }
      }, kind, preview)
    }
    const old = snapshots.find(snapshot => snapshot.name === 'image history 1')
    const pin = doc.edges.find(edge => edge.binding?.mode === 'imported' &&
      edge.binding.snapshotId === old.id && edge.binding.outputId === old.outputs[1].id)
    assert(pin, 'Fixed old H1/O2 reference changed to latest output')
    assert(doc.groups?.some(group => group.name === '自定义分组 / Named group' && group.color === 'blue'), 'Named/colored group lost')
    assert(doc.nodes.some(node => node.data.name === '用户图片素材 · Current B'), 'Custom asset name lost')
    const expectedText = config.fixture.bundle.canvas.nodes.find(node => node.type === 'text_generation')
    const actualText = doc.nodes.find(node => node.type === 'text_generation' && !node.data.label.startsWith('Native '))
    assert(actualText?.data.documentText === expectedText.data.documentText,
      'Identity remapping changed literal node/edge/snapshot names inside the text document')
    const fixedAsset = doc.edges.find(edge => edge.binding?.mode === 'asset' &&
      doc.nodes.find(node => node.id === edge.sourceNodeId)?.type === 'image_asset' &&
      doc.nodes.find(node => node.id === edge.sourceNodeId)?.data.assetId !== edge.binding.assetId)
    assert(fixedAsset, 'Current replacement incorrectly rewrote the pinned old asset edge')
    const edit = doc.nodes.find(node => node.data.label === '标注编辑草稿')
    const frameNode = doc.nodes.find(node => node.data.label === '固定首尾帧 · Pinned frames')
    assert(edit?.data.annotationDocument && edit.data.editRange?.endSeconds === 4.5, 'Annotation/edit range lost')
    const annotation = await ev(reference => window.videoTool.loadVideoAnnotationDocument(reference), edit.data.annotationDocument)
    assert(annotation.keyframes.length === 1 && annotation.keyframes[0].objects[0]?.id === 'audit-rectangle', 'Annotation/frame content lost')
    assert(frameNode?.data.frameInputs?.slots.length === 2, 'Explicit first/last frames lost')
    assert(frameNode.data.frameInputs.slots[0].source.outputId === old.outputs[1].id, 'First frame changed from pinned old output')
    return { historyCount: snapshots.length, outputCount: available.length, decoded,
      group: doc.groups, pin, annotation: { reference: annotation.reference, frames: annotation.keyframes.length },
      frameInputs: frameNode.data.frameInputs, fixedAsset }
  }
  const viewportNode = async (nodeId, canvasZoom = 1) => {
    await wait(() => ev(() => !!document.querySelector('.react-flow__viewport') &&
      !!document.querySelector('.react-flow__pane')), 'actual Canvas mounted before native viewport input')
    const doc = await workflow()
    const node = doc.nodes.find(node => node.id === nodeId)
    assert(node, 'Viewport target missing from Main graph: ' + nodeId)
    const read = () => ev(() => {
      const flow = document.querySelector('.react-flow'), r = flow.getBoundingClientRect()
      const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform)
      return { x: matrix.m41, y: matrix.m42, zoom: matrix.m11,
        left: r.left, top: r.top, width: flow.clientWidth, height: flow.clientHeight }
    })
    const blank = (dx = 0, dy = 0) => ev((dx, dy) => {
      const flow = document.querySelector('.react-flow'), r = flow.getBoundingClientRect()
      const xs = dx >= 0 ? [0.2, 0.35, 0.5, 0.65, 0.8] : [0.8, 0.65, 0.5, 0.35, 0.2]
      const ys = dy >= 0 ? [0.2, 0.35, 0.5, 0.65, 0.8] : [0.8, 0.65, 0.5, 0.35, 0.2]
      for (const fy of ys) for (const fx of xs) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy
        if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return {
          x, y, dx: Math.max(r.left + 20 - x, Math.min(r.right - 20 - x, dx)),
          dy: Math.max(r.top + 20 - y, Math.min(r.bottom - 20 - y, dy)) }
      }
      return null
    }, dx, dy)
    const nativePoint = point => {
      const scale = mainWindow.webContents.getZoomFactor()
      return { x: Math.round(point.x * scale), y: Math.round(point.y * scale) }
    }
    const gestures = []
    mainWindow.focus(); mainWindow.webContents.focus()
    for (let attempt = 0; attempt < 8; attempt++) {
      const before = await read()
      if (Math.abs(before.zoom - canvasZoom) < 0.007) break
      const point = await blank()
      assert(point, 'No uncovered canvas point for native zoom')
      const deltaY = Math.log2(canvasZoom / before.zoom) / 0.002
      mainWindow.webContents.sendInputEvent({ type: 'mouseWheel', ...nativePoint(point),
        deltaX: 0, deltaY, canScroll: true, hasPreciseScrollingDeltas: true })
      await new Promise(resolve => setTimeout(resolve, 180))
      await paint()
      const after = await read()
      gestures.push({ kind: 'native-wheel', deltaY, before: before.zoom, after: after.zoom })
      assert(Math.abs(after.zoom - before.zoom) > 0.0001, 'Native wheel did not zoom the actual canvas')
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      const viewport = await read()
      const dx = viewport.width / 2 - (node.position.x + 180) * viewport.zoom - viewport.x
      const dy = viewport.height / 2 - (node.position.y + 110) * viewport.zoom - viewport.y
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) break
      const point = await blank(dx, dy)
      assert(point, 'No uncovered canvas point for native pan')
      const start = nativePoint(point), end = nativePoint({ x: point.x + point.dx, y: point.y + point.dy })
      mainWindow.webContents.sendInputEvent({ type: 'mouseMove', ...start })
      mainWindow.webContents.sendInputEvent({ type: 'mouseDown', ...start, button: 'middle', clickCount: 1 })
      for (let step = 1; step <= 5; step++) mainWindow.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(start.x + (end.x - start.x) * step / 5), y: Math.round(start.y + (end.y - start.y) * step / 5), button: 'middle' })
      mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...end, button: 'middle', clickCount: 1 })
      await paint()
      gestures.push({ kind: 'native-middle-pan', dx: point.dx, dy: point.dy })
    }
    const actual = await read()
    assert(Math.abs(actual.zoom - canvasZoom) < 0.01, 'Actual canvas zoom differs from the requested scenario')
    result.viewportInputs ??= []
    result.viewportInputs.push({ nodeId, requestedZoom: canvasZoom, actual, gestures })
    await wait(() => ev(id => !!document.querySelector(`.react-flow__node[data-id="${id}"]`), nodeId),
      'target node mounted after native pan: ' + nodeId)
    await paint()
  }
  const geometry = async (selectors, label, target = mainWindow) => {
    const value = await evaluate(target, (selectors, label) => {
      const rect = element => {
        const r = element.getBoundingClientRect()
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
      }
      return { label, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
        elements: selectors.flatMap(selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length)
          .map(element => ({ selector, text: (element.getAttribute('aria-label') || element.textContent).trim().slice(0, 90),
            rect: rect(element), style: { gap: getComputedStyle(element).gap, padding: getComputedStyle(element).padding },
            hit: (() => { const r = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })() }))) }
    }, selectors, label)
    result.geometry.push(value)
    assert(value.elements.length > 0, 'No geometry targets rendered')
    for (const element of value.elements) {
      const r = element.rect
      assert(r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 &&
        r.right <= value.viewport.width + 1 && r.bottom <= value.viewport.height + 1,
      `${label}: geometry outside viewport ${element.selector} ${JSON.stringify(r)}`)
    }
    return value
  }
  const openEditor = async (node, kind) => {
    await viewportNode(node.id)
    await click(`.react-flow__node[data-id="${node.id}"] .workflow-image-editor-trigger`)
    const child = await wait(() => BrowserWindow.getAllWindows().find(window => window !== mainWindow &&
      /canvas-media-window.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()), `native ${kind} editor`)
    child.webContents.setBackgroundThrottling(false)
    await wait(() => evaluate(child, () => !!window.canvasMediaWindow && !!document.querySelector('textarea')), 'native editor ready')
    return child
  }
  const closeEditor = async (child, cleanup = false) => {
    if (child.isDestroyed()) return { alreadyClosed: true, cleanup }
    await wait(() => evaluate(child, () => ![...document.querySelectorAll('button')].some(button =>
      /保存中|Saving|提交中|Submitting/.test(button.textContent))), 'native editor save/submit busy finished')
    const discarded = []
    for (let attempt = 0; cleanup && attempt < 3; attempt++) {
      if (await evaluate(child, () => document.querySelector('.media-window')?.getAttribute('data-mode') === 'preview')) break
      await key('Escape', [], child)
      if (await evaluate(child, () => !!document.querySelector('.media-window__leave'))) {
        discarded.push(await clickLabel('.media-window__leave button', ['放弃未保存更改', 'Discard unsaved edits'], child))
      }
      await paint(child)
    }
    const dialogCount = result.dialogs.length
    const webContentsId = child.webContents.id
    child.close()
    await wait(async () => {
      if (child.isDestroyed()) return true
      if (result.dialogs.slice(dialogCount).some(dialog => dialog.kind === 'native-confirmation')) {
        result.editorCloseRefusals ??= []
        const diagnosis = { webContentsId, cleanup,
          latestDirtySignal: result.editorDirtySignals?.filter(item => item.webContentsId === webContentsId).at(-1),
          session: await evaluate(child, () => window.canvasMediaWindow.readSession()),
          uiPrompt: await evaluate(child, () => document.querySelector('textarea')?.value),
          confirmation: result.dialogs.slice(dialogCount) }
        result.editorCloseRefusals.push(diagnosis)
        throw Error('Native product close guard refused editor after busy ended: ' + JSON.stringify(diagnosis))
      }
      return false
    }, 'native editor closed')
    return { nativeClosedThroughProductGuard: true, cleanup, discarded, webContentsId }
  }
  const offlineEditors = async () => {
    const evidence = []
    result.offlineEditorSaves ??= []
    for (const kind of ['image', 'video']) {
      const doc = await workflow(), node = doc.nodes.find(node => node.type === `${kind}_generation` &&
        node.data.functionMode === `${kind}_editor`)
      const child = await openEditor(node, kind)
      let record
      try {
        await setSurface(kind === 'video' ? 1024 : 1440, kind === 'video' ? 768 : 900,
          kind === 'video' ? 1.25 : 1, child)
        const before = await evaluate(child, () => window.canvasMediaWindow.readSession())
        assert(before.models.length === 0 && before.target.nodeId === node.id && before.availability === 'available',
          `${kind}: no-provider editor source/target unavailable`)
        if (kind === 'image') await wait(() => evaluate(child, () => [...document.images].some(image => image.complete && image.naturalWidth)), 'decoded editor image')
        else await wait(() => evaluate(child, () => document.querySelector('video')?.videoWidth > 0), 'decoded editor video')
        const prompt = `离线保存 ${kind} ${config.phase}`
        await fill('textarea', prompt, child)
        const fieldGeometry = await geometry(['textarea'], `${kind}-native-editor`, child)
        await click('button', '保存草稿', child)
        const saved = await wait(() => evaluate(child, async (prompt, revision) => {
          const session = await window.canvasMediaWindow.readSession()
          const text = session.draft?.kind === 'image' ? session.draft.prompt : session.draft?.operationDraft.prompt
          const error = document.body.innerText.match(/标注帧与参考图片数量超出模型额度|Annotation frames and reference images exceed the model limit|保存失败，编辑内容已保留，请重试。|Save failed\. Your edits are preserved; please retry\./)?.[0]
          if (error) throw Error('Editor UI refused offline draft save: ' + error)
          return text === prompt && session.draftRevision > revision ? session : null
        }, prompt, before.draftRevision), 'Main persisted offline editor draft')
        await wait(() => evaluate(child, () => [...document.querySelectorAll('button')].some(button =>
          button.textContent.trim() === '保存草稿' && !button.disabled)), 'offline editor Save busy finished')
        if (kind === 'video') {
          await wait(() => evaluate(child, () => document.querySelector('video')?.readyState >= 2), 'saved editor video decoded')
          await new Promise(resolve => setTimeout(resolve, 250))
        }
        record = { kind, nodeId: node.id, revision: saved.draftRevision, fieldGeometry,
          annotationDocument: saved.draft?.operationDraft?.annotationDocument,
          screenshot: await capture(`${kind}-offline-editor`, child) }
        evidence.push(record)
        result.offlineEditorSaves.push(record)
        record.close = await closeEditor(child)
        const reopened = await openEditor((await workflow()).nodes.find(item => item.id === node.id), kind)
        try {
          const session = await evaluate(reopened, () => window.canvasMediaWindow.readSession())
          const reopenedPrompt = session.draft?.kind === 'image' ? session.draft.prompt : session.draft?.operationDraft.prompt
          assert(reopenedPrompt === prompt, `${kind}: reopening lost the saved offline prompt`)
          assert(JSON.stringify(session.draft?.operationDraft?.annotationDocument) ===
            JSON.stringify(saved.draft?.operationDraft?.annotationDocument), `${kind}: reopening lost the saved annotation identity`)
          record.reopened = { prompt: reopenedPrompt, revision: session.draftRevision,
            annotationDocument: session.draft?.operationDraft?.annotationDocument,
            exactMainDraftMatches: JSON.stringify(session.draft) === JSON.stringify(saved.draft) }
          record.reopenedClose = await closeEditor(reopened)
        } finally {
          if (!reopened.isDestroyed()) record.reopenedCleanup = await closeEditor(reopened, true)
        }
      } catch (error) {
        result.offlineEditorFailures ??= []
        result.offlineEditorFailures.push({ kind, nodeId: node.id, error: String(error.stack || error),
          ...(child.isDestroyed() ? { editorClosed: true } : {
            session: await evaluate(child, () => window.canvasMediaWindow.readSession()),
            dom: await evaluate(child, () => document.body.innerText.slice(0, 18000)),
            screenshot: await capture(`${kind}-offline-editor-failed`, child) }) })
        throw error
      } finally {
        try {
          if (!child.isDestroyed()) {
            const cleanup = await closeEditor(child, true)
            result.editorCleanups ??= []
            result.editorCleanups.push({ kind, nodeId: node.id, ...cleanup })
          }
        } catch (error) {
          result.offlineEditorCloseFailures ??= []
          result.offlineEditorCloseFailures.push({ kind, nodeId: node.id, error: String(error.stack || error) })
          if (!result.offlineEditorFailures?.some(item => item.nodeId === node.id)) throw error
        }
      }
    }
    return evidence
  }
  if (config.phase === 'project') {
    let merged, opened
    await run('merge-actual-menu-preserves-existing-graph', async () => {
      let base = await createCanvas('验收保留原有内容')
      const seeded = await ev(doc => window.videoTool.applyCanvasCommand({ commandId: 'functional-existing',
        workflowId: doc.id, expectedGraphRevision: doc.revision, operations: [{ type: 'add_nodes', nodes: [
          { id: 'existing-audit-prompt', type: 'prompt', position: { x: -500, y: 0 },
            data: { label: 'Existing content', text: 'Must survive merge, undo and redo.' } },
        ] }] }), base)
      assert(seeded.ok, 'Cannot seed existing graph')
      await reload()
      base = await workflow()
      merged = await importProject('merge')
      assert(merged.workflow.id === base.id && merged.workflow.nodes.length === base.nodes.length + config.fixture.nodeCount, 'Merge replaced or switched graph')
      assert(JSON.stringify(merged.workflow.nodes.find(node => node.id === base.nodes[0].id)) === JSON.stringify(base.nodes[0]), 'Merge changed existing node')
      assert(merged.workflow.edges.every(edge => edge.sourceNodeId !== base.nodes[0].id && edge.targetNodeId !== base.nodes[0].id), 'Merge auto-connected existing graph')
      const replay = await ev(operationId => window.videoTool.publishCanvasProject({ operationId }), merged.inspection.id)
      assert(replay.workflow.id === base.id && (await workflow()).nodes.length === merged.workflow.nodes.length, 'Publication replay duplicated graph')
      return { base: base.id, merged: merged.workflow.id, operationId: merged.inspection.id, nodes: merged.workflow.nodes.length }
    })
    if (merged) await run('one-native-ui-undo-redo', async () => {
      await click('.canvas-view-island button', '撤销')
      await wait(async () => (await workflow()).nodes.length === 1, 'one merge undo')
      await capture('merge-undone')
      await click('.canvas-view-island button', '重做')
      await wait(async () => (await workflow()).nodes.length === config.fixture.nodeCount + 1, 'one merge redo')
      const restored = await workflow()
      assert(JSON.stringify(restored.nodes) === JSON.stringify(merged.workflow.nodes) &&
        JSON.stringify(restored.edges) === JSON.stringify(merged.workflow.edges), 'Redo changed fixed old asset/output references')
      const fixed = restored.edges.find(edge => edge.binding?.mode === 'asset' &&
        restored.nodes.find(node => node.id === edge.sourceNodeId)?.data.assetId !== edge.binding.assetId)
      assert(fixed, 'Redo lost the fixed old asset edge after current source replacement')
      return { screenshot: await capture('merge-redone') }
    })
    else blocked('one-native-ui-undo-redo', 'Merge publication did not complete')
    await run('same-package-independent-open', async () => {
      // Close any failed import surface through its public cancel action.
      if (await ev(() => !!document.querySelector('.project-transfer-panel')))
        await clickLabel('.project-transfer-panel button', ['取消操作', '继续使用当前画板', 'Cancel operation', 'Keep using current Canvas'])
      if (!await workflow()) await createCanvas('验收打开入口')
      opened = await importProject('open', '独立完整工程')
      assert(!merged || opened.workflow.id !== merged.workflow.id, 'Open reused merge destination')
      return { id: opened.workflow.id, nodes: opened.workflow.nodes.length, screenshot: await capture('opened') }
    })
    if (opened) {
      await run('complete-reference-closure-and-actual-decoding', () => verifyClosure(opened.workflow))
      await run('no-provider-native-editor-save', offlineEditors)
      await run('history-import-no-local-usage', async () => {
        const usage = (await ev(() => window.videoTool.queryGenerationHistory({ timezone: 'Asia/Shanghai', limit: 1 }))).summary
        assert(!usage.totalAttempts && !usage.confirmedTokens && !usage.estimatedTokens, 'Imported history increased local usage')
        return usage
      })
      await run('production-ui-collector-reexport', async () => {
        const doc = await workflow()
        const exported = await exportProject(path.join(config.output, 'project-export.hoodproject'))
        fs.writeFileSync(path.join(config.output, 'expected-workflow.json'), JSON.stringify(doc, null, 2))
        fs.writeFileSync(path.join(config.output, 'project-profile-ready.json'), JSON.stringify({ workflowId: doc.id, workspaceItemId: doc.projectId }))
        return exported
      })
      await run('prepare-native-three-run-two-output-fixture', async () => {
        const doc = await workflow()
        const templates = ['image', 'video', 'audio', 'text'].map((kind, index) => {
          const original = doc.nodes.find(node => node.type === kind + '_generation')
          const { importedSelection: _selection, materialOrigin: _origin, ...node } = original
          const data = kind === 'image' ? { ...node.data, functionMode: 'generate', invocationInputs: [] }
            : kind === 'video' ? { ...node.data, functionMode: 'generate', generationMode: 'text_only', prompt: 'Native video draft' } : node.data
          return { ...node, id: 'native-' + kind, position: { x: 1600 + index * 420, y: 0 },
            data: { ...data, label: 'Native ' + kind + ' history' } }
        })
        const receipt = await ev((doc, nodes) => window.videoTool.applyCanvasCommand({ commandId: 'native-fixture-nodes',
          workflowId: doc.id, expectedGraphRevision: doc.revision, operations: [{ type: 'add_nodes', nodes }] }), doc, templates)
        assert(receipt.ok, 'Cannot prepare native nodes: ' + JSON.stringify(receipt))
        result.nativeSeedWorkflow = await workflow()
        const assignments = receipt.nodeIdentityAssignments ?? result.nativeSeedWorkflow.appliedCanvasCommands
          ?.find(command => command.commandId === 'native-fixture-nodes')?.nodeIdentityAssignments
        result.nativeNodeIds = Object.fromEntries(['image', 'video', 'audio', 'text'].map(kind => {
          const assigned = assignments?.find(item => item.draftNodeId === 'native-' + kind)?.permanentNodeId
          assert(assigned && result.nativeSeedWorkflow.nodes.some(node => node.id === assigned), 'Native permanent identity missing: ' + kind)
          return [kind, assigned]
        }))
        fs.writeFileSync(path.join(config.output, 'native-node-identities.json'), JSON.stringify(result.nativeNodeIds, null, 2))
        return { nodeIds: result.nativeNodeIds, assignments, source: 'synthetic-native-generation-repository', realProviderCalls: 0 }
      })
    } else for (const id of ['complete-reference-closure-and-actual-decoding', 'no-provider-native-editor-save',
      'history-import-no-local-usage', 'production-ui-collector-reexport']) blocked(id, 'Independent open did not publish')
  } else if (config.phase === 'native') {
    if (!fs.existsSync(path.join(config.output, 'native-fixture-seeded.json'))) blocked('native-history-collector-export', 'Native fixture not seeded')
    else {
      await run('native-three-runs-two-outputs-four-media', async () => {
        const nodeIds = JSON.parse(fs.readFileSync(path.join(config.output, 'native-fixture-seeded.json'), 'utf8')).nodeIds
        const doc = await workflow(), views = {}
        for (const kind of ['image', 'video', 'audio', 'text']) {
          const view = await ev((workflowId, kind, nodeId) => window.videoTool['get' + kind[0].toUpperCase() + kind.slice(1) + 'GenerationNodeView']({
            workflowId, nodeId }), doc.id, kind, nodeIds[kind])
          assert(view.runs.length === 3 && view.artifacts.length === 6 &&
            view.runs.every(run => run.status === 'succeeded' && run.purpose === 'generation' && run.artifactIds.length === 2), 'Native history incomplete: ' + kind)
          assert(view.selection?.artifactId === `native-${kind}-run-1-output-1`, 'Native pinned old output lost: ' + kind)
          views[kind] = view
        }
        return views
      })
      await run('native-and-imported-history-production-ui-reexport', async () => {
        const exported = await exportProject(path.join(config.output, 'native-export.hoodproject'))
        const doc = await workflow()
        fs.writeFileSync(path.join(config.output, 'expected-workflow.json'), JSON.stringify(doc, null, 2))
        return exported
      })
    }
  } else if (config.phase === 'restart') {
    const expectedFile = path.join(config.output, 'expected-workflow.json')
    if (!fs.existsSync(expectedFile)) blocked('cross-process-restart', 'Project phase did not save expected workflow')
    else {
      await run('cross-process-reference-history-draft-recovery', async () => {
        const expected = JSON.parse(fs.readFileSync(expectedFile, 'utf8')), actual = await wait(workflow, 'restored graph')
        assert(JSON.stringify(actual.nodes) === JSON.stringify(expected.nodes) &&
          JSON.stringify(actual.edges) === JSON.stringify(expected.edges) &&
          JSON.stringify(actual.groups) === JSON.stringify(expected.groups), 'Restart changed persisted graph/drafts')
        return { nodes: actual.nodes.length, edges: actual.edges.length, groups: actual.groups }
      })
      await run('restart-ui-reexport', () => exportProject(path.join(config.output, 'restart-export.hoodproject')))
    }
  } else if (config.phase === 'reimport') {
    inputPackage = path.join(config.output, 'restart-export.hoodproject')
    if (!fs.existsSync(inputPackage)) blocked('second-machine-import', 'Restart export unavailable')
    else {
      await run('second-fresh-profile-ui-open-closure', async () => {
        await createCanvas('二次迁移入口')
        const opened = await importProject('open', '二次迁移完整工程')
        return verifyClosure(opened.workflow)
      })
      await run('native-history-import-is-nonexecuting-and-unbilled', async () => {
        const doc = await workflow(), histories = {}
        const sourceNodeIds = JSON.parse(fs.readFileSync(path.join(config.output, 'native-node-identities.json'), 'utf8'))
        const remappedNodeIds = {}
        for (const kind of ['image', 'video', 'audio', 'text']) {
          const node = doc.nodes.find(node => node.data.label === 'Native ' + kind + ' history')
          assert(node, 'Imported native node missing: ' + kind)
          assert(node.id !== sourceNodeIds[kind], 'Reimport reused the exporting machine native node identity: ' + kind)
          remappedNodeIds[kind] = { sourceNodeId: sourceNodeIds[kind], importedNodeId: node.id }
          const view = await ev((workflowId, nodeId, kind) => window.videoTool['get' + kind[0].toUpperCase() + kind.slice(1) + 'GenerationNodeView']({
            workflowId, nodeId }), doc.id, node.id, kind)
          assert(view.runs.length === 3 && view.artifacts.length === 6 &&
            view.runs.every(run => run.purpose === 'result_transfer' && !run.providerBinding),
          'Imported native history resumed generation or lost outputs: ' + kind)
          assert(view.selection?.policy === 'pinned' && view.selection?.hasNewerVersion, 'Imported native old version pin lost: ' + kind)
          histories[kind] = { runs: view.runs.map(run => ({ id: run.id, purpose: run.purpose })),
            outputs: view.artifacts.length, selection: view.selection }
        }
        const usage = (await ev(() => window.videoTool.queryGenerationHistory({ timezone: 'Asia/Shanghai', limit: 1 }))).summary
        assert(!usage.totalAttempts && !usage.confirmedTokens && !usage.estimatedTokens, 'Native imported histories billed locally')
        fs.writeFileSync(path.join(config.output, 'reimport-native-node-identities.json'), JSON.stringify(remappedNodeIds, null, 2))
        return { histories, usage, remappedNodeIds }
      })
      await run('second-fresh-profile-offline-editor', offlineEditors)
    }
  } else if (config.phase === 'ui') {
    if (!fs.existsSync(path.join(config.output, 'project-profile-ready.json'))) {
      // UI coverage remains independent of project failures: try the package in
      // this profile and record setup failure explicitly.
      await run('ui-profile-project-setup', async () => {
        await createCanvas('界面验收入口')
        return importProject('open', '界面工程')
      })
    }
    await run('actual-video-library-picker-local-imported-covers', async () => {
      await language('zh')
      const upload = await ev(bytes => window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local',
        assetType: 'Video', name: '验收本地视频封面', fileName: '验收本地视频封面.mp4', mimeType: 'video/mp4',
        bytes: Uint8Array.from(atob(bytes), character => character.charCodeAt(0)).buffer }), config.fixture.providerResultVideo)
      assert(upload.asset, 'Production local video upload did not return asset')
      await reload()
      const doc = await workflow(), node = doc.nodes.find(node => node.type === 'video_asset')
      const dtos = await ev(async ids => Promise.all(ids.map(async id => {
        const asset = await window.videoTool.getAsset(id)
        return { id: asset.id, name: asset.name, originalAvailability: asset.originalAvailability,
          previewState: asset.previewState, thumbnailUrl: asset.thumbnailUrl, url: asset.url, assetUrl: asset.assetUrl }
      })), [node.data.assetId, upload.asset.id])
      const identityEvidence = { requestedAssetIds: [node.data.assetId, upload.asset.id], dtos }
      result.pickerAssetDiagnostics ??= []
      result.pickerAssetDiagnostics.push(identityEvidence)
      assert(dtos[0].id === node.data.assetId && dtos[1].id === upload.asset.id &&
        dtos[0].id !== dtos[1].id, 'Returned local upload/imported asset DTO identity mismatch')
      // Private original hashes are intentionally absent from Renderer DTOs.
      // Read only this isolated profile's persisted records/files in Main.
      const persistedAssets = JSON.parse(fs.readFileSync(path.join(config.profile, 'video-tool/data.json'), 'utf8')).assetCache.items
      const profileRoot = fs.realpathSync(config.profile)
      const mainOriginals = dtos.map(dto => {
        const asset = persistedAssets.find(item => item.id === dto.id)
        assert(asset?.localFilePath && asset.contentHash, 'Persisted local asset original identity missing')
        const stat = fs.lstatSync(asset.localFilePath), originalPath = fs.realpathSync(asset.localFilePath)
        assert(stat.isFile() && !stat.isSymbolicLink() && inside(profileRoot, originalPath),
          'Audit original file is outside its isolated profile')
        const measuredContentHash = createHash('sha256').update(fs.readFileSync(originalPath)).digest('hex')
        assert(measuredContentHash === asset.contentHash && stat.size === asset.sizeBytes,
          'Persisted local asset content identity disagrees with its original file')
        return { id: dto.id, name: asset.name, contentHash: asset.contentHash, measuredContentHash,
          sizeBytes: stat.size, profileRelativePath: path.relative(profileRoot, originalPath) }
      })
      identityEvidence.mainOriginals = mainOriginals
      assert(mainOriginals[0].contentHash !== mainOriginals[1].contentHash,
        'Independent local upload unexpectedly deduplicated against the imported original')
      assert(mainOriginals[0].contentHash === createHash('sha256').update(Buffer.from(config.fixture.media.video, 'base64')).digest('hex') &&
        mainOriginals[1].contentHash === createHash('sha256').update(Buffer.from(config.fixture.providerResultVideo, 'base64')).digest('hex'),
        'Imported/local upload original lost its submitted byte identity')
      assert(dtos.every(dto => dto.originalAvailability === 'available' && dto.previewState === 'ready' && dto.thumbnailUrl),
        'Production video asset DTO does not provide a ready original/thumbnail')
      await viewportNode(node.id, 1)
      await click(`.react-flow__node[data-id="${node.id}"] .node-upload-trigger`)
      await click('.node-upload-menu button', '从素材库选择')
      let evidence
      try {
        const covers = []
        for (const dto of dtos) {
          const cover = await wait(() => ev(dto => {
            const button = [...document.querySelectorAll('.canvas-asset-item')].find(button =>
              button.querySelector('strong')?.textContent === dto.name && button.querySelector('img')?.src === dto.thumbnailUrl)
            const image = button?.querySelector('img')
            if (!image?.complete || !image.naturalWidth || button.disabled) return null
            return { assetId: dto.id, name: dto.name, width: image.naturalWidth, height: image.naturalHeight, src: image.src,
              durationText: button.querySelector('small')?.textContent }
          }, dto), 'actual video thumbnail ' + dto.name, 30000)
          covers.push(cover)
        }
        assert(!await ev(() => document.querySelector('.canvas-asset-list')?.querySelector('video')), 'Library cards mount full video decoders')
        evidence = { covers, dtos, mainOriginals, screenshot: await capture('actual-picker-video-covers'),
          origins: ['local-upload', 'portable-project-import'], otherVideoOrigins: 'Unrun in this picker check' }
        return evidence
      } finally {
        if (await ev(() => !!document.querySelector('.canvas-asset-drawer header > button'))) {
          await click('.canvas-asset-drawer header > button')
          await wait(() => ev(() => !document.querySelector('.canvas-asset-drawer')), 'picker closed through native X')
          result.pickerClosures ??= []
          result.pickerClosures.push({ nativeX: true, sourceNodeId: node.id, unchangedAssetId: node.data.assetId })
          if (evidence) evidence.closedWithNativeX = true
        }
        assert((await workflow()).nodes.find(item => item.id === node.id).data.assetId === node.data.assetId,
          'Cancelling replacement changed source identity')
      }
    })
    await run('ui-reference-capability-setup', async () => {
      const model = await ev(async () => {
        const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
        const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine',
          connectionKind: 'official', url: 'https://ark.cn-beijing.volces.com',
          apiKey: 'test-provider-chain-synthetic-functional', displayName: 'Local UI reference capability' })
        return api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id,
          upstreamModel: 'doubao-seedance-2-5-260628' })
      })
      const doc = await workflow(), target = doc.nodes.find(node => node.type === 'video_generation' &&
        node.data.generationMode === 'reference')
      await ev((doc, targetId, modelId) => window.videoTool.saveWorkflow({ expectedRevision: doc.revision,
        workflow: { ...doc, nodes: doc.nodes.map(node => node.id === targetId
          ? { ...node, data: { ...node.data, modelConfigId: modelId } } : node),
          edges: doc.edges.filter(edge => edge.targetNodeId !== targetId || edge.binding?.mode === 'imported') } }),
      doc, target.id, model.id)
      await reload()
      return { modelId: model.id, realNetworkCalls: 0, referenceCount: 1,
        note: 'Capability setup and one-reference geometry fixture; graph identity tests ran before this UI-only setup.' }
    })
    const matrix = [
      { width: 1440, height: 900, zoom: 1, language: 'zh', theme: 'dark', canvasZoom: 0.75 },
      { width: 1440, height: 900, zoom: 1.25, language: 'en', theme: 'light', canvasZoom: 1 },
      { width: 1024, height: 768, zoom: 1, language: 'en', theme: 'dark', canvasZoom: 1.5 },
      { width: 1024, height: 768, zoom: 1.25, language: 'zh', theme: 'light', canvasZoom: 1 },
    ]
    for (const scenario of matrix) {
      const id = `${scenario.width}x${scenario.height}-${scenario.language}-${scenario.theme}-app${scenario.zoom * 100}-canvas${scenario.canvasZoom * 100}`
      await run(`player-${id}`, async () => {
        await setSurface(scenario.width, scenario.height, scenario.zoom)
        await language(scenario.language); await theme(scenario.theme); await dismiss()
        const doc = await workflow()
        assert(doc, 'No UI Canvas')
        const node = doc.nodes.find(node => node.type === 'video_asset')
        await viewportNode(node.id, scenario.canvasZoom)
        const scope = `.react-flow__node[data-id="${node.id}"]`
        await wait(() => ev(scope => document.querySelector(scope + ' video')?.videoWidth > 0, scope), 'node video metadata')
        const before = await ev(scope => ({ transform: document.querySelector(scope).style.transform,
          viewport: document.querySelector('.react-flow__viewport').style.transform }), scope)
        await hover(scope + ' .canvas-node-video-player')
        await click(scope + ' [data-canvas-video-control=play-pause]')
        await wait(() => ev(scope => document.querySelector(scope + ' video').currentTime > 0.05 &&
          !document.querySelector(scope + ' video').paused, scope), 'actual node playback')
        await click(scope + ' [data-canvas-video-control=play-pause]')
        await wait(() => ev(scope => document.querySelector(scope + ' video').paused, scope), 'pause')
        await click(scope + ' [data-canvas-video-control=mute]')
        assert(await ev(scope => document.querySelector(scope + ' video').muted, scope), 'Mute did not change video')
        // Native range dragging needs a real pointer over the same live control.
        // Record hit targets and trusted events so a missed input can be separated
        // from a decoded player that receives input but does not seek.
        await hover(scope + ' [data-canvas-video-control=seek]')
        const seek = await ev(scope => {
          const range = document.querySelector(scope + ' [data-canvas-video-control=seek]')
          const r = range.getBoundingClientRect()
          return { from: { x: r.left + r.width * 0.15, y: r.top + r.height / 2 },
            to: { x: r.left + r.width * 0.7, y: r.top + r.height / 2 },
            rect: { x: r.x, y: r.y, width: r.width, height: r.height } }
        }, scope)
        const scale = mainWindow.webContents.getZoomFactor()
        const seekEvidence = { scenario, nodeId: node.id, scale, seek, before, states: [] }
        result.playerSeekDiagnostics ??= []
        result.playerSeekDiagnostics.push(seekEvidence)
        await ev(scope => {
          window.__functionalUiRangeCleanup?.()
          window.__functionalUiRangeEvents = []
          const range = document.querySelector(scope + ' [data-canvas-video-control=seek]')
          const types = ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'focusin', 'input', 'change']
          const observe = event => {
            window.__functionalUiRangeEvents.push({ type: event.type, trusted: event.isTrusted,
              x: event.clientX, y: event.clientY, buttons: event.buttons, value: range.value,
              currentTime: document.querySelector(scope + ' video')?.currentTime, at: event.timeStamp })
            if (window.__functionalUiRangeEvents.length > 100) window.__functionalUiRangeEvents.shift()
          }
          for (const type of types) range.addEventListener(type, observe, true)
          window.__functionalUiRangeCleanup = () => {
            for (const type of types) range.removeEventListener(type, observe, true)
            delete window.__functionalUiRangeCleanup
          }
        }, scope)
        const rangeState = point => ev((scope, point) => {
          const range = document.querySelector(scope + ' [data-canvas-video-control=seek]')
          const video = document.querySelector(scope + ' video')
          const hit = document.elementFromPoint(point.x, point.y)
          const r = range.getBoundingClientRect()
          const controls = range.closest('.canvas-node-video-player__controls')
          return { point, hitRange: hit === range, hitTag: hit?.tagName,
            hitClass: String(hit?.className || ''), hitControl: hit?.getAttribute('data-canvas-video-control'),
            rect: { x: r.x, y: r.y, width: r.width, height: r.height }, disabled: range.disabled,
            rangeValue: range.value, rangeMax: range.max, currentTime: video.currentTime,
            duration: video.duration, paused: video.paused, readyState: video.readyState,
            activeRange: document.activeElement === range, hoveredRange: range.matches(':hover'),
            controlsOpacity: getComputedStyle(controls).opacity, controlsPointerEvents: getComputedStyle(controls).pointerEvents,
            nodeTransform: document.querySelector(scope).style.transform,
            viewportTransform: document.querySelector('.react-flow__viewport').style.transform,
            events: [...window.__functionalUiRangeEvents] }
        }, scope, point)
        const physicalPoint = point => ({ x: Math.round(point.x * scale), y: Math.round(point.y * scale) })
        let seekButtonDown = false
        try {
          mainWindow.webContents.sendInputEvent({ type: 'mouseMove', ...physicalPoint(seek.from) })
          await paint()
          const start = await rangeState(seek.from)
          seekEvidence.states.push({ stage: 'pointer-positioned-before-down', ...start })
          assert(start.hitRange && !start.disabled && start.controlsPointerEvents !== 'none',
            'Native seek start did not hit the enabled live range: ' + JSON.stringify(start))
          mainWindow.webContents.sendInputEvent({ type: 'mouseDown', ...physicalPoint(seek.from), button: 'left', clickCount: 1 })
          seekButtonDown = true
          await paint()
          seekEvidence.states.push({ stage: 'after-down', ...await rangeState(seek.from) })
          for (let step = 1; step <= 8; step++) {
            mainWindow.webContents.sendInputEvent({ type: 'mouseMove',
              ...physicalPoint({ x: seek.from.x + (seek.to.x - seek.from.x) * step / 8, y: seek.to.y }),
              modifiers: ['leftButtonDown'] })
            await paint()
          }
          mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...physicalPoint(seek.to), button: 'left', clickCount: 1 })
          seekButtonDown = false
          await paint()
          seekEvidence.states.push({ stage: 'after-up', ...await rangeState(seek.to) })
          // Keep the original actual-media outcome threshold; do not replace
          // it with a DOM value write or a successful pointer dispatch.
          await wait(() => ev(scope => document.querySelector(scope + ' video').currentTime > 2, scope), 'native range seek')
          const end = await rangeState(seek.to)
          seekEvidence.states.push({ stage: 'actual-seek-completed', ...end })
          assert(end.activeRange && end.events.some(event => event.type === 'input' && event.trusted) &&
            end.events.some(event => event.type === 'change' && event.trusted),
          'Actual seek has no trusted range input/change evidence')
        } finally {
          if (seekButtonDown) {
            mainWindow.webContents.sendInputEvent({ type: 'mouseUp', ...physicalPoint(seek.to), button: 'left', clickCount: 1 })
            await paint()
            seekEvidence.releasedAfterFailure = true
          }
          seekEvidence.finalState = await rangeState(seek.to)
          await ev(() => window.__functionalUiRangeCleanup?.())
        }
        const after = await ev(scope => ({ transform: document.querySelector(scope).style.transform,
          viewport: document.querySelector('.react-flow__viewport').style.transform }), scope)
        assert(JSON.stringify(before) === JSON.stringify(after), 'Player controls dragged node or panned Canvas')
        const measurements = await geometry([scope + ' .canvas-node-video-player',
          scope + ' [data-canvas-video-control]', scope + ' .node-upload-trigger'], id)
        const replacement = await ev(scope => document.querySelector(scope + ' .node-upload-trigger')?.textContent.trim(), scope)
        assert(replacement === (scenario.language === 'zh' ? '替换' : 'Replace'), 'Material replacement trigger has wrong visible text')
        return { scenario, before, after, seekEvidence, measurements, screenshot: await capture(`player-${id}`) }
      })
      await run(`composer-${id}`, async () => {
        const doc = await workflow(), node = doc.nodes.find(node => node.type === 'video_generation' && node.data.generationMode === 'reference')
        await viewportNode(node.id, scenario.canvasZoom)
        // The header/name is an editing control, so use the production keyboard
        // activator's explicit F2 operation without triggering rename.
        await ev(id => document.querySelector(`.react-flow__node[data-id="${id}"] .workflow-node-keyboard-activation`).focus(), node.id)
        await key('F2')
        await wait(() => ev(() => !!document.querySelector('.canvas-node-composer')), 'selected node composer')
        const reference = await ev(() => {
          const one = document.querySelector('.canvas-composer-pick-materials')
          return { text: one?.textContent, count: one?.querySelectorAll('img').length,
            unavailable: [...(one?.querySelectorAll('.composer-material__unavailable') || [])].map(element => element.title),
            previewImages: [...(one?.querySelectorAll('img') || [])].map(image =>
              ({ src: image.src, complete: image.complete, width: image.naturalWidth, height: image.naturalHeight })),
            classes: [...(one?.querySelectorAll('[class]') || [])].map(element => element.className) }
        })
        const edge = doc.edges.find(edge => edge.targetNodeId === node.id && edge.binding?.mode === 'imported')
        const mainPreview = edge && await ev((workflowId, reference) =>
          window.videoTool.previewImportedCanvasResult(workflowId, reference),
          doc.id, { snapshotId: edge.binding.snapshotId, outputId: edge.binding.outputId })
        result.composerReferenceDiagnostics ??= []
        result.composerReferenceDiagnostics.push({ scenario, nodeId: node.id, edge, mainPreview, initialReference: reference })
        assert(!reference.classes.some(value => /stack/.test(value)), 'Single reference still uses stacked visual')
        await wait(() => ev(() => {
          const one = document.querySelector('.canvas-composer-pick-materials')
          const images = [...(one?.querySelectorAll('img') || [])]
          return !one?.querySelector('.composer-material__unavailable') && images.length === 1 &&
            images[0].complete && images[0].naturalWidth > 0
        }), 'single imported image reference rendered and decoded in actual composer', 4000)
        const measurements = await geometry(['.canvas-node-composer', '.canvas-composer-pick-materials__add'], id)
        await click('.canvas-composer-pick-materials__add')
        assert(await ev(() => !!document.querySelector('[data-canvas-node-picking=true]') ||
          /选择.*素材|Select.*material|Click.*node/.test(document.body.innerText)), 'Add button did not begin Canvas picking')
        await key('Escape')
        return { scenario, reference, measurements, screenshot: await capture(`composer-${id}`) }
      })
      await run(`composer-mention-${id}`, async () => {
        const doc = await workflow()
        const node = doc.nodes.find(node => node.type === 'video_generation' && node.data.generationMode === 'reference')
        const edge = doc.edges.find(edge => edge.targetNodeId === node.id && edge.binding?.mode === 'imported')
        assert(edge, 'Imported prompt mention has no fixed source edge')
        const expected = JSON.parse(fs.readFileSync(path.join(config.output, 'expected-workflow.json'), 'utf8'))
        const expectedNode = expected.nodes.find(item => item.id === node.id)
        const expectedEdge = expected.edges.find(item => item.id === edge.id)
        assert(expected.id === doc.id && expectedNode &&
          expectedNode.data.prompt === node.data.prompt && JSON.stringify(expectedEdge) === JSON.stringify(edge),
          'UI setup changed the original persisted prompt or fixed imported edge from the project phase')
        const bindingId = `edge:${edge.id}`
        const marker = `{{hoodmagic:material-ref:${encodeURIComponent(bindingId)}}}`
        assert(node.data.prompt.includes(marker) && node.data.prompt.split(marker).length === 2,
          'Original prompt does not contain exactly its fixed imported edge marker')
        const histories = await ev(id => window.videoTool.listImportedCanvasResults(id), doc.id)
        const old = histories.find(snapshot => snapshot.name === 'image history 1')
        const latest = histories.find(snapshot => snapshot.name === 'image history 3')
        const source = doc.nodes.find(item => item.id === edge.sourceNodeId)
        assert(old && latest && edge.binding.snapshotId === old.id && edge.binding.outputId === old.outputs[1].id &&
          source.importedSelection?.snapshotId === latest.id && edge.binding.snapshotId !== latest.id,
          'Imported prompt mention lost its old H1/O2 pin or replaced it with the H3 fallback')
        const mainCandidates = await ev(request => window.videoTool.getVideoPromptMaterialMentionCandidates(request),
          { workflowId: doc.id, targetVideoNodeId: node.id })
        const matches = mainCandidates.candidates.filter(item => item.bindingId === bindingId)
        const mainPreview = await ev((workflowId, reference) =>
          window.videoTool.previewImportedCanvasResult(workflowId, reference),
          doc.id, { snapshotId: edge.binding.snapshotId, outputId: edge.binding.outputId })
        const nativeSourceView = await ev((workflowId, nodeId) =>
          window.videoTool.getImageGenerationNodeView({ workflowId, nodeId }), doc.id, source.id)
        const readChip = () => ev(bindingId => {
          const chips = [...document.querySelectorAll('.canvas-node-composer .video-prompt-mention-editor__chip')]
            .filter(chip => chip.getAttribute('data-binding-id') === bindingId)
          const chip = chips[0], root = getComputedStyle(document.documentElement)
          const danger = root.getPropertyValue('--status-danger').trim()
          const hex = /^#([a-f0-9]{6})$/i.exec(danger)?.[1]
          const dangerColor = hex ? `rgb(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)})` : danger
          return { count: chips.length, bindingId: chip?.getAttribute('data-binding-id'),
            marker: chip?.getAttribute('data-marker'), broken: chip?.getAttribute('data-broken'),
            text: chip?.textContent, name: chip?.querySelector('.video-prompt-mention-editor__chip-name')?.textContent,
            title: chip?.title, ariaLabel: chip?.getAttribute('aria-label'),
            color: chip ? getComputedStyle(chip).color : undefined,
            nameColor: chip?.querySelector('.video-prompt-mention-editor__chip-name')
              ? getComputedStyle(chip.querySelector('.video-prompt-mention-editor__chip-name')).color : undefined,
            dangerColor, background: chip ? getComputedStyle(chip).backgroundColor : undefined }
        }, bindingId)
        const initialChip = await wait(async () => {
          const chip = await readChip()
          return chip.count ? chip : null
        }, 'actual imported prompt chip rendered after native F2')
        const after = await workflow()
        const afterNode = after.nodes.find(item => item.id === node.id)
        const afterEdge = after.edges.find(item => item.id === edge.id)
        const afterSource = after.nodes.find(item => item.id === source.id)
        const evidence = { scenario, workflowId: doc.id, nodeId: node.id, bindingId, marker,
          originalPrompt: node.data.prompt, currentPrompt: afterNode.data.prompt,
          projectPhasePrompt: expectedNode.data.prompt, projectPhaseEdge: expectedEdge,
          fixedEdge: edge, currentEdge: afterEdge, sourceSelection: source.importedSelection,
          currentSourceSelection: afterSource.importedSelection, mainCandidates, mainPreview, initialChip,
          nativeSourceSelection: nativeSourceView.selection ?? null,
          nativeSourceRunCount: nativeSourceView.runs.length,
          nativeSourceArtifactCount: nativeSourceView.artifacts.length }
        result.composerMentionDiagnostics ??= []
        result.composerMentionDiagnostics.push(evidence)
        // Keep actual evidence even when the availability assertion fails:
        // decoded H1/O2 thumbnail and the same broken prompt chip can coexist.
        evidence.inspectionScreenshot = await capture(`composer-mention-inspection-${id}`)
        assert(afterNode.data.prompt === node.data.prompt && JSON.stringify(afterEdge) === JSON.stringify(edge) &&
          JSON.stringify(afterSource.importedSelection) === JSON.stringify(source.importedSelection),
          'Prompt mention inspection changed its marker/source or followed the H3 fallback')
        assert(mainPreview.availability === 'available' && mainPreview.reference.snapshotId === old.id &&
          mainPreview.reference.outputId === old.outputs[1].id && mainPreview.name === 'image H1 output 2',
          'Exact old imported prompt source is unavailable or mismatched in Main')
        assert(mainCandidates.workflowId === doc.id && matches.length === 1 &&
          matches[0].bindingMode === 'imported' && matches[0].sourceNodeId === source.id &&
          matches[0].connected && matches[0].mediaKind === 'image' &&
          matches[0].targetHandle === edge.targetHandle && matches[0].group === 'connected' &&
          matches[0].ordinal === 1,
          'Main prompt mention candidate lost its exact imported edge/source identity')
        assert(matches[0].available === true && !matches[0].disabledReason,
          `Exact imported prompt mention candidate is unavailable: ${matches[0].disabledReason ?? 'unknown'}`)
        evidence.chip = await wait(async () => {
          const chip = await readChip()
          return chip.count === 1 && chip.bindingId === bindingId && chip.marker === marker &&
            chip.broken === 'false' && !/已失效|Unavailable/i.test([chip.text, chip.title, chip.ariaLabel].join(' ')) &&
            chip.color !== chip.dangerColor && chip.nameColor !== chip.dangerColor ? chip : null
        }, 'exact imported prompt chip available with original marker and no danger styling', 4000)
        evidence.screenshot = await capture(`composer-mention-${id}`)
        return evidence
      })
    }
    await setSurface(1440, 900)
    await language('zh'); await theme('dark')
    await run('provider-parent-first-child', async () => {
      const ids = await ev(async () => {
        const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions(), ids = []
      for (const displayName of ['功能验收 Ark 一', '功能验收 Ark 二']) ids.push((await api.upsertProviderInstallation({
          registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
          url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-functional', displayName })).id)
        return ids
      })
      await click('.topbar-settings-button')
      await click('.settings-nav button', '供应商')
      const parentLabel = await ev(() => [...document.querySelectorAll('.settings-provider-group > button')]
        .find(button => button.querySelector('strong')?.textContent === '火山引擎')?.textContent.trim())
      assert(parentLabel, 'Volcengine provider parent absent')
      await click('.settings-provider-group > button', parentLabel)
      const selection = await wait(() => ev(() => {
        const selected = [...document.querySelectorAll('.settings-provider-instance[aria-pressed=true]')]
        return selected.length === 1 ? { text: selected[0].textContent, allSelected: document.querySelectorAll('.settings-provider-sidebar [aria-pressed=true]').length } : null
      }), 'parent automatically shows first saved child')
      const first = await ev(() => document.querySelector('.settings-provider-group .settings-provider-instance')?.textContent)
      assert(selection.text === first && selection.allSelected === 1, 'Parent did not show first saved child exclusively')
      return { ids, selection, screenshot: await capture('provider-parent') }
    })
    await run('storage-spacing-maintenance-modal', async () => {
      if (!await ev(() => !!document.querySelector('.settings-nav'))) await click('.topbar-settings-button')
      await click('.settings-nav button', '对象存储')
      const measurements = [], distances = []
      const rows = await ev(() => [...document.querySelectorAll('.settings-retained-section:not([hidden]) .object-storage-actions, .settings-retained-section:not([hidden]) .generation-maintenance-actions')]
        .filter(row => row.getClientRects().length).map((row, index) => { row.setAttribute('data-audit-action-row', index); return index }))
      for (const width of [1440, 1024]) {
        await setSurface(width, width === 1440 ? 900 : 768)
        for (const index of rows) {
          const selector = `[data-audit-action-row="${index}"]`
          await ev(selector => document.querySelector(selector).scrollIntoView({ block: 'center' }), selector)
          await paint()
          measurements.push(await geometry([selector], `storage-${width}-row-${index}`))
          distances.push(...await ev(selector => {
            const buttons = [...document.querySelector(selector).querySelectorAll('button')].filter(button => button.getClientRects().length)
            return buttons.slice(1).map((button, index) => { const a = buttons[index].getBoundingClientRect(), b = button.getBoundingClientRect()
              return { a: buttons[index].textContent, b: button.textContent,
                separated: b.left >= a.right + 2 || b.top >= a.bottom + 2 } })
          }, selector))
        }
        await capture(`storage-spacing-${width}`)
      }
      assert(distances.length && distances.every(pair => pair.separated), 'Storage action buttons touch/overlap')
      const backupButton = await ev(() => [...document.querySelectorAll('.generation-storage-maintenance-panel button')]
        .find(button => /创建备份|备份数据库/.test(button.textContent))?.textContent.trim())
      assert(backupButton, 'Maintenance create-backup action absent')
      const beforeNative = result.dialogs.filter(dialog => dialog.kind === 'native-confirmation').length
      const beforeBackups = await ev(() => window.videoTool.getGenerationStorageMaintenanceSnapshot())
      await click('.generation-storage-maintenance-panel button', backupButton)
      if (result.dialogs.filter(dialog => dialog.kind === 'native-confirmation').length > beforeNative) {
        const afterBackups = await ev(() => window.videoTool.getGenerationStorageMaintenanceSnapshot())
        assert(afterBackups.backups.length === beforeBackups.backups.length, 'Native confirmation cancel still created backup')
        result.limits.push('Maintenance uses native Windows confirmation: UI launch and cancel observed; native dialog backdrop/geometry Unrun.')
        await capture('maintenance-native-confirm-cancelled')
        return { measurements, distances, confirmation: result.dialogs.at(-1), backupCount: afterBackups.backups.length,
          nativeDialogGeometry: 'Unrun' }
      }
      await wait(() => ev(() => !!document.querySelector('[role=dialog] input')), 'application maintenance confirmation modal')
      const dialogBefore = await ev(() => document.querySelector('[role=dialog] input')?.closest('[role=dialog]')?.textContent)
      // Click a real uncovered backdrop point; operation dialogs must stay open.
      const background = await ev(() => {
        const surface = document.querySelector('[role=dialog] input').closest('[role=dialog]')
        const backdrop = surface.parentElement, r = backdrop.getBoundingClientRect()
        for (const p of [{ x: r.left + 8, y: r.top + 8 }, { x: r.right - 8, y: r.bottom - 8 }])
          if (document.elementFromPoint(p.x, p.y) === backdrop) return p
        return null
      })
      assert(background, 'No maintenance backdrop hit point')
      await pointClick(background)
      assert(await ev(() => !!document.querySelector('[role=dialog] input')), 'Outside click dismissed maintenance operation')
      const modal = await geometry(['[role=dialog] input', '[role=dialog] button'], 'maintenance-modal')
      await capture('maintenance-backdrop-retained')
      await key('Escape')
      return { measurements, distances, dialogBefore, modal }
    })
    await run('operation-modal-backdrop-text-input-explicit-close', async () => {
      // A workspace rename goes through the actual shared TextInputDialog.
      const settingsClose = await ev(() => [...document.querySelectorAll('button')].find(button => button.getClientRects().length &&
        /关闭设置|Close settings/.test(button.getAttribute('aria-label') || button.title))?.getAttribute('aria-label'))
      if (settingsClose) await click('button', settingsClose)
      else await key('Escape')
      await dismiss()
      const rowSelector = '.workspace-item-row[data-selected=true]'
      await click(rowSelector + ' .workspace-item-actions > button')
      await clickLabel('[role=menuitem]', ['重命名', '重命名项目', 'Rename project'])
      await wait(() => ev(() => !!document.querySelector('.text-input-dialog input')), 'shared text input dialog')
      await fill('.text-input-dialog input', '保留验收输入草稿')
      const backdrop = await ev(() => {
        const background = document.querySelector('.text-input-dialog-backdrop'), r = background.getBoundingClientRect()
        for (const point of [{ x: r.left + 8, y: r.top + 8 }, { x: r.right - 8, y: r.bottom - 8 }])
          if (document.elementFromPoint(point.x, point.y) === background) return point
        return null
      })
      assert(backdrop, 'Text dialog backdrop not exposed')
      await pointClick(backdrop)
      assert(await ev(() => document.querySelector('.text-input-dialog input')?.value === '保留验收输入草稿'),
        'Outside click closed text dialog or discarded input')
      const measurements = await geometry(['.text-input-dialog input', '.text-input-dialog-close'], 'text-dialog-1024')
      const screenshot = await capture('text-dialog-retained-backdrop')
      await click('.text-input-dialog-close')
      await wait(() => ev(() => !document.querySelector('.text-input-dialog')), 'explicit close')
      return { measurements, screenshot, draftRetainedOnBackdrop: true, explicitClose: true }
    })
  } else if (config.phase === 'provider') {
    let imported, model
    await run('provider-fixture-project-setup', async () => {
      await createCanvas('供应商夹具入口')
      imported = await importProject('open', '编辑生产管线夹具')
      model = await ev(async () => {
        const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
        const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine',
          connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video',
          url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-functional', displayName: 'Local fixture Ark' })
        const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id,
          upstreamModel: 'doubao-seedance-2-5-260628' })
        await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
        const settings = await api.getSettings()
        await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss',
          authMode: 'long_term_key', accessKeyId: 'test-provider-chain-synthetic-access',
          accessKeySecret: 'test-provider-chain-synthetic-secret', region: 'cn-beijing', bucket: 'synthetic',
          publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true,
          autoCreateSeedanceAsset: false, autoPollAssetActive: false })
        return model
      })
      let doc = await workflow()
      await ev((doc, modelId) => {
        const nodes = doc.nodes.map(node => {
          if (node.data.label !== '标注编辑草稿') return node
          // The archived portable recipe intentionally retains seed 42. Seedance
          // does not support seed; this new execution fixture omits that field.
          const { seed: _seed, ...data } = node.data
          return { ...node, data: { ...data, modelConfigId: modelId } }
        })
        const annotated = nodes.find(node => node.data.label === '标注编辑草稿')
        const { annotationDocument: _annotation, editRange: _range, ...plainData } = annotated.data
        nodes.push({ ...annotated, id: 'functional-ui-plain-edit',
          position: { x: annotated.position.x + 420, y: annotated.position.y },
          data: { ...plainData, label: '普通编辑双击草稿', prompt: 'Change the background color while preserving camera motion.' } })
        return window.videoTool.saveWorkflow({ expectedRevision: doc.revision, workflow: { ...doc, nodes } })
      }, doc, model.id)
      await reload()
      return { workflowId: imported.workflow.id, modelId: model.id }
    })
    const nativePosts = () => {
      const file = path.join(config.output, 'provider-requests.ndjson')
      if (!fs.existsSync(file)) return []
      return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
        .filter(line => line.method === 'POST' && line.path === '/api/v3/contents/generations/tasks')
    }
    const editThroughUi = async annotated => {
      const doc = await workflow(), node = doc.nodes.find(node =>
        node.data.label === (annotated ? '标注编辑草稿' : '普通编辑双击草稿'))
      const postsBefore = nativePosts().length
      const expectedRequestIndex = annotated ? 2 : 1
      const expectedProviderTaskId = annotated ? 'functional-ui-annotated-edit-task' : 'functional-ui-plain-edit-task'
      assert(postsBefore === expectedRequestIndex - 1, 'Plain/annotated provider submit order or prior POST count changed')
      const child = await openEditor(node, 'video')
      let closeEvidence
      try {
        await setSurface(annotated ? 1024 : 1440, annotated ? 768 : 900, annotated ? 1.25 : 1, child)
        const session = await evaluate(child, () => window.canvasMediaWindow.readSession())
        assert(session.availability === 'available' && session.target.kind === 'existing' &&
          session.target.nodeId === node.id, 'Imported video or original Canvas editor target unavailable for submit')
        if (!annotated) assert(!session.draft?.operationDraft?.annotationDocument,
          'Ordinary editor fixture still contains annotations')
        await wait(() => evaluate(child, () => document.querySelector('video')?.videoWidth > 0), 'decoded fixed-source editor video')
        const prompt = annotated ? 'Remove only the marked object and preserve camera motion.'
          : 'Change the background color while preserving the original camera motion.'
        await fill('textarea', prompt, child)
        const submit = await evaluate(child, () => [...document.querySelectorAll('button')].find(button =>
          !button.disabled && ['生成', 'Generate'].includes(button.textContent.trim()))?.textContent.trim())
        assert(submit, 'Native editor submit action unavailable')
        let input
        if (annotated) {
          await click('button', submit, child)
          input = { nativeClickCount: 1 }
        } else input = await rapidDoubleClick('button.video-composer-control--primary', submit, child)
        const view = await wait(() => ev(async (workflowId, nodeId) => {
          const view = await window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId })
          const run = view.runs[0]
          if (run?.status === 'failed' || run?.status === 'cancelled') throw Error(`Production run failed: ${JSON.stringify(run.error)}`)
          return run?.status === 'succeeded' ? view : null
        }, doc.id, node.id), `production ${annotated ? 'annotated' : 'ordinary'} edit succeeded`, 90000)
        const requests = nativePosts().slice(postsBefore)
        assert(requests.length === 1 && requests[0].matched, 'UI submit did not make exactly one fixture native request')
        assert(requests[0].requestIndex === expectedRequestIndex, 'Provider fixture matched the wrong create request index')
        assert(view.runs.length === 1, 'The same editor draft produced more than one durable Main run')
        const run = view.runs[0]
        assert(run.providerBinding?.providerTaskId === expectedProviderTaskId,
          'Plain and annotated runs shared or lost their independent provider task receipt')
        assert(run.purpose === 'generation' && run.owner?.kind === 'canvas' && run.owner.workspaceItemId === doc.projectId &&
          run.owner.workflowId === doc.id && run.owner.nodeId === node.id,
        'Editor result lost its original Canvas owner')
        const persisted = (await workflow()).nodes.find(item => item.id === node.id)
        assert(JSON.stringify(persisted.data.primarySource) === JSON.stringify(session.primarySource),
          'Edit replaced the fixed original source')
        const body = requests[0].nativeBody
        assert(body.model === 'doubao-seedance-2-5-260628' && body.omni_reference_task_type === 'edit' &&
          body.ratio === 'adaptive' && body.duration === -1, 'Seedance native edit/adaptive/-1 contract wrong')
        assert(body.content.filter(item => item.role === 'reference_video').length === 1 &&
          body.content.some(item => item.type === 'text' && item.text.includes(prompt)),
        'Request lost its single primary video or UI prompt')
        const images = body.content.filter(item => item.role === 'reference_image')
        assert(annotated ? images.length === 1 && body.content.some(item =>
          item.type === 'text' && item.text.includes('1.000 秒')) : images.length === 0,
        annotated ? 'Annotated request lost its actual frame/time reference' : 'Ordinary edit incorrectly sent annotation references')
        assert(!('mask' in body) && !('annotationDocument' in body), 'Internal annotation fields leaked into the provider request')
        const artifact = view.artifacts.find(artifact => artifact.runId === run.id && artifact.availability === 'available')
        const hash = createHash('sha256').update(Buffer.from(config.fixture.providerResultVideo, 'base64')).digest('hex')
        const sourceHash = createHash('sha256').update(Buffer.from(config.fixture.media.video, 'base64')).digest('hex')
        assert(hash !== sourceHash, 'Provider fixture output collides with the original video')
        assert(artifact?.contentIdentity === 'sha256:' + hash, 'Fixture output identity changed')
        if (!annotated) {
          input.observed = await evaluate(child, () => window.__functionalUiDoubleClick)
          assert(input.dispatched.length === 4 && input.observed.some(event => event.type === 'click' && event.trusted) &&
            input.observed.every(event => event.prompt === prompt),
            'Rapid double click did not reach the actual editor button through trusted native input')
        }
        const saved = await evaluate(child, () => window.canvasMediaWindow.readSession())
        assert(saved.draft?.operationDraft?.prompt === prompt && saved.submission?.runId === run.id,
          'Main journal lost the submitted UI draft or command receipt')
        const screenshot = await capture(annotated ? 'annotated-edit-succeeded' : 'plain-edit-double-click-succeeded', child)
        closeEvidence = await closeEditor(child)
        return { nodeId: node.id, runId: run.id, commandId: saved.submission.commandId, owner: run.owner,
          providerTaskId: run.providerBinding.providerTaskId, requestIndex: requests[0].requestIndex,
          primarySource: persisted.data.primarySource, annotation: annotated, request: body, input,
          nativePostsBefore: postsBefore, nativePostsAfter: postsBefore + requests.length, durableRunCount: view.runs.length,
          outputIdentity: artifact.contentIdentity, sourceIdentity: 'sha256:' + sourceHash,
          screenshot, closeEvidence }
      } catch (error) {
        if (!child.isDestroyed()) {
          try {
            result.providerFailures ??= []
            result.providerFailures.push({ nodeId: node.id, annotated, error: String(error.stack || error),
              session: await evaluate(child, () => window.canvasMediaWindow.readSession()),
              dom: await evaluate(child, () => document.body.innerText.slice(0, 18000)),
              screenshot: await capture(annotated ? 'annotated-edit-failed' : 'plain-edit-double-click-failed', child),
              nativePosts: nativePosts().slice(postsBefore) })
            writeResult()
          } catch {}
        }
        throw error
      } finally {
        // Native close enters the production handler without awaiting an unloading renderer.
        if (!child.isDestroyed()) {
          const cleanup = await closeEditor(child, true)
          result.editorCleanups ??= []
          result.editorCleanups.push({ nodeId: node.id, annotated, ...cleanup })
        }
      }
    }
    for (const [id, annotated] of [
      ['native-editor-ui-plain-edit-rapid-double-click-one-native-POST', false],
      ['native-editor-ui-production-Main-annotated-Seedance-request', true],
    ]) {
      if (imported && model) await run(id, () => editThroughUi(annotated))
      else blocked(id, 'Fixture project/model setup failed')
    }
    result.limits.push('Explicit refusal/retry and unknown-acceptance process recovery are delegated to the existing seedance-edit-repair production audit; not rerun here.')
  }
  if (result.network.length) result.checks.push({ id: 'offline-network-guard', status: 'Failed', requests: result.network })
  else result.checks.push({ id: 'offline-network-guard', status: 'Passed', chromiumHttpBlocked: true, nodeTcpBlocked: true, globalFetchBlocked: true })
  finish()
}).catch(async error => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      result.failureDom = await mainWindow.webContents.executeJavaScript('document.body.innerText.slice(0,18000)')
      fs.writeFileSync(path.join(config.output, `${config.phase}-fatal.png`), (await mainWindow.webContents.capturePage()).toPNG())
    } catch {}
  }
  finish(error)
})
setTimeout(() => finish(Error('Functional UI audit process deadline exceeded')), 400000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(finish)
