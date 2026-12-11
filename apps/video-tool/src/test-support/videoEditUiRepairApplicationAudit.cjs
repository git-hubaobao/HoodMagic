'use strict'

const { app, BrowserWindow, session, screen } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (parent, target) => {
  const relative = path.relative(parent, target)
  return Boolean(relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
}
if (!inside(path.join(config.root, 'tmp/video-edit-ui-repair-2026-10-11'), config.profile) ||
  !inside(path.join(config.root, 'output/video-edit-ui-repair-2026-10-11'), config.output) ||
  path.resolve(app.getPath('userData')) !== path.resolve(config.profile)) throw Error('Isolated audit paths required')
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { ...config.report, observations: [], captures: [], geometry: [], inputs: [], network: [], boundaries: [], checkpoints: [],
  initialWindowBounds: [], savedTargets: {}, supplementalFlows: [],
  visualReview: { status: 'Unrun', reason: 'Reference pairing requires screenshot review; no pixel-equivalence claim.' } }
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const assert = (value, message) => { if (!value) throw Error(message) }
const observe = (id, status, reason, detail) => {
  result.observations.push({ id, status, reason, ...(detail === undefined ? {} : { detail }) })
  console.log(`AUDIT ${id} ${status} ${reason}`)
}
const check = async (ids, name, action) => {
  try {
    const detail = await action()
    for (const id of ids) observe(id, 'Passed', name, detail)
    return true
  } catch (error) {
    for (const id of ids) observe(id, 'Failed', `${name}: ${error.message}`)
    return false
  }
}
let finished = false
function done(error) {
  if (finished) return
  finished = true
  if (error) result.error = String(error.stack || error)
  // An exercised subset of a broad matrix row is never promoted to full Passed.
  const partialRows = new Set(['U02', 'U03', 'U05', 'U09', 'U10', 'U11', 'U12', 'U13', 'U15', 'U16',
    'U17', 'U18', 'U19', 'U20', 'U21', 'U22', 'U23', 'U25', 'U26', 'U27'])
  result.matrix = config.matrix.map(row => {
    const events = result.observations.filter(event => event.id === row.id)
    const failed = events.filter(event => event.status === 'Failed')
    const blocked = events.filter(event => event.status === 'Blocked')
    const passed = events.filter(event => event.status === 'Passed')
    return { ...row, status: failed.length ? 'Failed' : blocked.length ? 'Blocked'
      : passed.length && !partialRows.has(row.id) ? 'Passed' : 'Unrun',
    reason: (passed.length && partialRows.has(row.id) ? 'Partial coverage; entire row remains Unrun. ' : '') +
      (events.map(event => `${event.status}: ${event.reason}`).join('; ') ||
      (row.id === 'U14' ? '原生 Windows IME 未操作，insertText 不能替代' : '此 harness 尚未执行该完整场景')),
    partial: Boolean(passed.length && partialRows.has(row.id)), observations: events }
  })
  result.status = error ? 'Blocked' : result.observations.some(event => event.status === 'Failed') ? 'Failed'
    : result.matrix.some(row => row.status === 'Blocked' || row.status === 'Unrun') ? 'Blocked' : 'Passed'
  result.automatedChecksStatus = result.observations.some(event => event.status === 'Failed') ? 'Failed'
    : error || result.observations.some(event => event.status === 'Blocked') ? 'Blocked'
    : result.observations.some(event => event.status === 'Passed') ? 'Passed' : 'Unrun'
  result.observationCounts = Object.fromEntries(['Passed', 'Failed', 'Blocked', 'Unrun']
    .map(status => [status, result.observations.filter(event => event.status === status).length]))
  fs.writeFileSync(path.join(config.output, 'application-result.json'), JSON.stringify(result, null, 2))
  fs.writeFileSync(path.join(config.output, 'initial-window-bounds.json'), JSON.stringify(result.initialWindowBounds, null, 2))
  app.exit(result.status === 'Failed' ? 1 : result.status === 'Blocked' ? 2 : 0)
}
process.on('uncaughtException', done)
process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected real network request')))
const wait = async (read, label, timeout = 15000) => {
  const started = Date.now()
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() - started > timeout) throw Error(`Timed out: ${label}`)
    await delay(100)
  }
}
const evaluate = async (target, fn, ...args) => {
  if (target.isDestroyed()) throw Error('Audit target window was closed')
  let timer
  const value = await Promise.race([
    target.webContents.executeJavaScript(`(async () => {
      try { return await (${fn.toString()})(...${JSON.stringify(args)}) }
      catch(error) { return { __auditError: String(error?.stack || error) } }
    })()`, true),
    new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Audit evaluation timed out or sender closed')), 12000) }),
  ]).finally(() => clearTimeout(timer))
  if (value?.__auditError) throw Error(value.__auditError)
  return value
}
const paint = target => evaluate(target, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const records = () => fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8')
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
const counters = () => {
  const rows = records()
  return { generate: rows.filter(row => row.method === 'POST').length,
    upload: rows.filter(row => row.method === 'PUT').length, requests: rows.length }
}
const sameCounters = (before, after) => before.generate === after.generate && before.upload === after.upload
async function pointInput(target, point, clickCount = 1) {
  const zoom = target.webContents.getZoomFactor()
  target.show()
  target.focus()
  target.webContents.focus()
  const native = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) }
  target.webContents.sendInputEvent({ type: 'mouseMove', ...native })
  for (const type of ['mouseDown', 'mouseUp']) target.webContents.sendInputEvent({ type, ...native, button: 'left', clickCount })
  await paint(target)
  result.inputs.push({ kind: 'pointer', webContentsId: target.webContents.id, css: point, native, zoom, clickCount })
}
async function key(target, keyCode, modifiers = []) {
  target.focus()
  target.webContents.focus()
  target.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  // Chromium needs the CHAR event for Enter's default newline insertion.
  // keyDown alone only exercises shortcut handlers and would report a false bug.
  if (keyCode === 'Enter' && !modifiers.includes('control') && !modifiers.includes('meta')) {
    target.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers })
  }
  target.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  await paint(target)
}
async function find(target, selector, labels, requireEnabled = true) {
  return evaluate(target, (selector, labels, requireEnabled) => {
    const element = [...document.querySelectorAll(selector)].find(element => {
      if (!element.getClientRects().length || (requireEnabled && element.disabled)) return false
      if (requireEnabled && element.matches('[data-annotation-description]') && !element.isContentEditable) return false
      const names = [element.textContent?.trim(), element.getAttribute('aria-label'), element.title]
      return !labels || labels.some(label => names.includes(label))
    })
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // A wrapped inline editor has multiple fragments. Its union rectangle's
    // center can hit another frame tag or the gap between lines.
    const fragments = [...element.getClientRects()]
    const candidates = fragments.flatMap(r => [
      { x: r.x + r.width / 2, y: r.y + r.height / 2 },
      { x: r.x + Math.min(8, r.width / 2), y: r.y + r.height / 2 },
    ])
    const reachable = point => point.x > 0 && point.y > 0 && point.x < innerWidth && point.y < innerHeight &&
      element.contains(document.elementFromPoint(point.x, point.y))
    const point = candidates.find(reachable) || candidates[0]
    return { ...point, disabled: Boolean(element.disabled), name: element.getAttribute('aria-label') || element.textContent.trim(),
      reachable: Boolean(point && reachable(point)), fragments: fragments.map(r => r.toJSON()) }
  }, selector, labels, requireEnabled)
}
const click = async (target, selector, labels) => {
  const point = await wait(() => find(target, selector, labels), `enabled ${selector}: ${labels}`)
  assert(point.reachable, `Action unreachable: ${point.name}`)
  await pointInput(target, point)
}
async function fill(target, selector, text) {
  const point = await wait(() => find(target, selector), `editable ${selector}`)
  assert(point.reachable, `Editable unreachable: ${selector}`)
  await pointInput(target, point)
  const inline = await evaluate(target, selector => Boolean(document.querySelector(selector)?.matches('[data-annotation-description]')), selector)
  if (inline) {
    // U16 has one editing host. Ctrl+A would select and delete every frame tag.
    // Read native Selection, then use native arrows to select ONLY this span.
    // No Range/Selection mutation, DOM value assignment or synthetic events.
    const state = () => evaluate(target, selector => {
      const element = document.querySelector(selector), selection = getSelection()
      if (!element || !selection?.rangeCount) return null
      const range = selection.getRangeAt(0)
      const host = element.closest('[contenteditable]')
      const value = element.innerText.replace(/\r\n?/g, '\n')
      const offset = (node, offset) => {
        if (!node || !host?.contains(node)) return null
        const prefix = document.createRange()
        prefix.selectNodeContents(element)
        // comparePoint is read-only relative to the description's boundaries.
        const relative = prefix.comparePoint(node, offset)
        if (relative < 0) return 0
        if (relative > 0) return value.length
        prefix.setEnd(node, offset)
        return prefix.toString().replace(/\r\n?/g, '\n').length
      }
      const segment = node => (node instanceof Element ? node : node?.parentElement)?.closest('[data-entry-id]')
      const inEntry = node => element.contains(node) || segment(node) === element.closest('[data-entry-id]')
      return { entryId: element.dataset.annotationDescription, value, editable: element.isContentEditable,
        collapsed: range.collapsed, anchor: offset(selection.anchorNode, selection.anchorOffset),
        focus: offset(selection.focusNode, selection.focusOffset),
        inEntry: inEntry(selection.anchorNode) && inEntry(selection.focusNode),
        touchesTag: !range.collapsed && [...(host?.querySelectorAll('[data-annotation-tag]') || [])].some(tag => range.intersectsNode(tag)),
        otherEntries: [...(host?.querySelectorAll('[data-annotation-description]') || [])].filter(other => other !== element)
          .map(other => ({ entryId: other.dataset.annotationDescription, value: other.innerText })),
      }
    }, selector)
    let cursor = await wait(async () => {
      const value = await state()
      return value?.editable && value.inEntry ? value : null
    }, 'native caret within scoped annotation description', 3000)
    const original = cursor
    assert(cursor.collapsed, 'Native description click did not place a collapsed caret')
    // Move right only while the caret is before THIS field's end. Each key
    // moves a native grapheme; offsets are read back from the actual Selection.
    for (let index = 0; cursor.focus !== cursor.value.length && index <= original.value.length + 2; index++) {
      await key(target, 'Right')
      cursor = await state()
      assert(cursor?.inEntry && cursor.collapsed, 'Native caret left the description while finding its end')
    }
    assert(cursor.focus === original.value.length, 'Native caret did not reach description end')
    const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(original.value)].length
    for (let index = 0; index < graphemes; index++) await key(target, 'Left', ['shift'])
    cursor = await state()
    assert(cursor?.inEntry && Math.min(cursor.anchor, cursor.focus) === 0 &&
      Math.max(cursor.anchor, cursor.focus) === original.value.length && !cursor.touchesTag,
    'Native selection is not exactly the scoped description; refusing to alter frame tags')
    result.inputs.push({ kind: 'native-inline-description-selection', selector, entryId: cursor.entryId,
      anchor: cursor.anchor, focus: cursor.focus, touchesTag: cursor.touchesTag })
    if (config.nativeDescriptionTyping) {
      // Exercise ordinary key delivery. insertText alone bypasses the dead
      // inherited-span focus state that a user reaches through native Tab.
      if (!text && original.value) await key(target, 'Backspace')
      for (const character of text) {
        target.webContents.sendInputEvent({ type: 'keyDown', keyCode: character })
        target.webContents.sendInputEvent({ type: 'char', keyCode: character })
        target.webContents.sendInputEvent({ type: 'keyUp', keyCode: character })
      }
      result.inputs.push({ kind: 'native-description-keyboard', selector, characters: [...text].length })
    } else await target.webContents.insertText(text)
    await paint(target)
    const after = await state()
    assert(after?.value === text, `Actual native inline text mismatch: ${JSON.stringify(after?.value)} vs ${JSON.stringify(text)}`)
    assert(JSON.stringify(after.otherEntries) === JSON.stringify(original.otherEntries), 'Native description replacement changed another frame')
    return
  }
  // Standalone textarea/contenteditable (including annotation-object text).
  await key(target, 'A', ['control'])
  await key(target, 'Backspace')
  await target.webContents.insertText(text)
  await paint(target)
  const value = await evaluate(target, selector => {
    const element = document.querySelector(selector)
    return element && ('value' in element ? element.value : element.innerText)
  }, selector)
  assert(value === text, `Actual native text mismatch: ${JSON.stringify(value)} vs ${JSON.stringify(text)}`)
}
async function setSurface(target, width, height, zoom = 1) {
  target.setContentSize(width, height)
  target.webContents.setZoomFactor(zoom)
  await wait(() => evaluate(target, (width, height, zoom) => Math.abs(innerWidth - width / zoom) < 2 &&
    Math.abs(innerHeight - height / zoom) < 2, width, height, zoom), 'content size and CSS zoom')
  await paint(target)
}
// Read-only DOM inspection: actual contain geometry, never inferred from CSS names.
async function geometry(target) {
  return evaluate(target, () => {
    const rect = element => element?.getBoundingClientRect().toJSON() || null
    const stage = document.querySelector('.video-annotation-stage,.video-advanced-editor__preview')
    const video = stage?.querySelector('video')
    const box = rect(video), outer = rect(stage)
    const media = video ? { width: video.videoWidth, height: video.videoHeight, duration: video.duration,
      currentTime: video.currentTime, readyState: video.readyState, controls: video.controls,
      objectFit: getComputedStyle(video).objectFit, visibility: getComputedStyle(video).visibility } : null
    let contain = null
    if (box && media.width && media.height) {
      const scale = Math.min(box.width / media.width, box.height / media.height)
      const width = media.width * scale, height = media.height * scale
      contain = { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2,
        width, height, left: box.x + (box.width - width) / 2, right: box.x + (box.width + width) / 2,
        top: box.y + (box.height - height) / 2, bottom: box.y + (box.height + height) / 2 }
    }
    const visible = element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden'
    const active = document.activeElement
    const selection = getSelection()
    const individual = element => !element.querySelector('[data-annotation-description]') &&
      !element.matches('.video-annotation-session-input__body,.video-annotation-materials__flow')
    return {
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      theme: document.documentElement.dataset.theme, language: document.documentElement.lang,
      stage: outer, video: box, contain, media,
      annotation: rect(document.querySelector('.video-annotation-canvas')),
      frozen: rect(document.querySelector('.video-annotation-frame img')),
      toolbar: rect(document.querySelector('.video-advanced-editor__tools')),
      dock: rect(document.querySelector('.video-advanced-editor__dock,.video-advanced-editor__session')),
      timebar: rect(document.querySelector('.video-annotation-timebar')),
      scroll: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
      buttons: [...document.querySelectorAll('button')].filter(visible).map(element => {
        const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
        return { text: element.textContent.trim(), aria: element.getAttribute('aria-label'), disabled: element.disabled,
          rect: r.toJSON(), reachable: x >= 0 && y >= 0 && x < innerWidth && y < innerHeight &&
            element.contains(document.elementFromPoint(x, y)) }
      }),
      editables: [...document.querySelectorAll('[data-annotation-description],textarea,input[role="textbox"],[role="textbox"],' +
        '[contenteditable="true"],[contenteditable="plaintext-only"]')].filter(element => visible(element) && individual(element)).map(element => ({
        entryId: element.dataset.annotationDescription || element.closest('[data-entry-id]')?.getAttribute('data-entry-id'),
        aria: element.getAttribute('aria-label'), placeholder: element.getAttribute('placeholder') || element.dataset.placeholder,
        value: 'value' in element ? element.value : element.innerText, rect: rect(element),
        fragments: [...element.getClientRects()].map(r => r.toJSON()),
        focused: element === active || Boolean(selection?.isCollapsed && selection.anchorNode &&
          element.contains(selection.anchorNode) && (element.closest('[contenteditable]')?.contains(active))),
        selectionAnchorInside: Boolean(selection?.anchorNode && element.contains(selection.anchorNode)),
        selectionFocusInside: Boolean(selection?.focusNode && element.contains(selection.focusNode)),
        editingHostActive: element.closest('[contenteditable]') === active,
        caretColor: getComputedStyle(element).caretColor, background: getComputedStyle(element).backgroundColor,
      })),
      objects: [...document.querySelectorAll('.video-annotation-canvas [data-annotation-id]')].map(element => ({
        id: element.getAttribute('data-annotation-id'), tag: element.tagName, text: element.textContent, rect: rect(element),
      })),
      bodyText: document.body.innerText.slice(0, 12000),
      openSelectMenus: [...document.querySelectorAll('.select-menu-options')].filter(visible).length,
      trustedEvents: window.__videoEditAuditTrustedEvents || [],
    }
  })
}
async function capture(target, name) {
  if (name.startsWith('saved-')) {
    // Escape only a visible dropdown. With no menu open, Escape can dismiss
    // the Canvas composer itself, removing the subject of the screenshot.
    if (await evaluate(target, () => [...document.querySelectorAll('.select-menu-options')]
      .some(element => element.getClientRects().length))) await key(target, 'Escape')
    await wait(() => evaluate(target, () => ![...document.querySelectorAll('.select-menu-options')]
      .some(element => element.getClientRects().length)), 'dropdown closed before saved screenshot')
  }
  await paint(target)
  await delay(250)
  const detail = await geometry(target)
  if (name.startsWith('saved-')) assert(detail.openSelectMenus === 0, 'Saved screenshot contains a model dropdown')
  const file = `${name}.png`
  fs.writeFileSync(path.join(config.output, file), (await target.webContents.capturePage()).toPNG())
  fs.writeFileSync(path.join(config.output, `${name}.geometry.json`), JSON.stringify(detail, null, 2))
  result.captures.push({ file, zoom: target.webContents.getZoomFactor(), windowBounds: target.getBounds(),
    contentBounds: target.getContentBounds(), viewport: detail.viewport, theme: detail.theme, language: detail.language })
  result.geometry.push({ name, ...detail })
  return detail
}
function assertGeometry(value, drawing = false) {
  const { stage, contain, video, media, annotation, frozen, viewport, buttons } = value
  assert(stage && contain && video && media.readyState >= 2, 'Decoded media rect unavailable')
  const tolerance = 3
  assert(media.objectFit === 'contain', `Media object-fit is ${media.objectFit}`)
  assert(Math.abs(contain.left - stage.left - (stage.right - contain.right)) < tolerance, 'Horizontal asymmetric blank area')
  assert(Math.abs(contain.top - stage.top - (stage.bottom - contain.bottom)) < tolerance, 'Vertical asymmetric blank/dead area')
  assert(!media.controls, 'Native controls duplicate custom timebar')
  if (drawing) {
    for (const [label, r] of [['annotation', annotation], ['frozen', frozen]]) {
      assert(r && ['x', 'y', 'width', 'height'].every(key => Math.abs(r[key] - contain[key]) < tolerance),
        `${label} does not equal real contain content rectangle`)
    }
  }
  const actions = buttons.filter(button => /添加至输入框|Add to input|保存|Save|取消|Cancel/.test(`${button.text} ${button.aria}`))
  assert(actions.every(button => button.reachable), 'Save/Add/Cancel outside viewport or occluded')
  assert(value.scroll.width <= viewport.width + 2, 'Horizontal overflow')
  assert(!value.toolbar || !value.dock || value.toolbar.bottom <= value.dock.top + tolerance, 'Toolbar overlaps dock')
}
async function observeInputs(target) {
  await evaluate(target, () => {
    window.__videoEditAuditTrustedEvents = []
    for (const type of ['pointerdown', 'pointerup', 'beforeinput', 'input', 'keydown', 'dblclick']) {
      document.addEventListener(type, event => {
        const rows = window.__videoEditAuditTrustedEvents
        rows.push({ type: event.type, trusted: event.isTrusted, key: event.key, inputType: event.inputType,
          target: event.target?.tagName, at: event.timeStamp })
        if (rows.length > 80) rows.shift()
      }, true)
    }
  })
}
async function annotationInputSelector(target, index = 0, entryId, scope) {
  return evaluate(target, (index, entryId, scope) => {
    let elements = [...document.querySelectorAll('[data-annotation-description],[data-entry-id] [role="textbox"],' +
      '[data-entry-id] textarea,[data-entry-id] [contenteditable="true"],[data-entry-id] [contenteditable="plaintext-only"],' +
      '.video-annotation-input textarea,.video-annotation-input [contenteditable="true"],' +
      '.video-advanced-editor__dock textarea,.video-advanced-editor__dock [contenteditable="true"],' +
      '.video-annotation-materials textarea,.video-annotation-materials [contenteditable="true"],.video-annotation-materials [contenteditable="plaintext-only"]')]
      .filter(element => element.getClientRects().length && (!scope || element.closest(scope)) &&
        !element.querySelector('[data-annotation-description]') &&
        !element.matches('.video-annotation-session-input__body,.video-annotation-materials__flow'))
    elements = [...new Set(elements)]
    const element = entryId ? elements.find(element =>
      (element.dataset.annotationDescription || element.closest('[data-entry-id]')?.dataset.entryId) === entryId) : elements[index]
    if (!element) return null
    // Derive a locator without changing DOM attributes or business state.
    const segments = []
    let current = element
    while (current instanceof Element) {
      if (current.id) { segments.unshift(`#${CSS.escape(current.id)}`); break }
      const siblings = current.parentElement ? [...current.parentElement.children].filter(other => other.tagName === current.tagName) : [current]
      segments.unshift(`${current.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(current) + 1})`)
      current = current.parentElement
    }
    return segments.join(' > ')
  }, index, entryId, scope)
}
const documentEntries = document => document?.keyframes?.map(frame => ({
  entryId: frame.entryId || `frame-${frame.frame.id}`, frameId: frame.frame.id,
  timestamp: frame.frame.timestamp, description: frame.description ?? '', objects: frame.objects,
})) || []

app.whenReady().then(async () => {
  result.display = screen.getAllDisplays().map(display => ({ bounds: display.bounds, workArea: display.workArea,
    scaleFactor: display.scaleFactor, note: 'Observed scale factor only; native DPI test Unrun' }))
  result.runtime = { electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node,
    productVersion: JSON.parse(fs.readFileSync(path.join(config.applicationRoot, 'package.json'), 'utf8')).version,
    appRuntimeVersion: app.getVersion(), appPath: app.getAppPath(), executable: process.execPath }
  const entry = path.join(config.buildDirectory, 'main/index.js')
  result.runtime.mainSha256 = crypto.createHash('sha256').update(fs.readFileSync(entry)).digest('hex')
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.network.push({ method: details.method, type: details.resourceType })
    callback({ cancel: true })
  })
  const main = await wait(() => BrowserWindow.getAllWindows().find(window =>
    /\/renderer\/index.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()), 'production main', 45000)
  main.webContents.setBackgroundThrottling(false)
  main.show()
  await wait(() => evaluate(main, () => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'production preload')
  await setSurface(main, 1440, 1000)
  await observeInputs(main)
  const api = (fn, ...args) => evaluate(main, fn, ...args)
  const model = await api(async () => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine',
      connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video',
      url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-video-edit-ui' })
    const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id,
      upstreamModel: 'doubao-seedance-2-5-260628' })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
    const settings = await api.getSettings()
    await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
      accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret',
      region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid',
      generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false })
    return model
  })
  const owners = await api(async media => {
    const api = window.videoTool
    await api.createWorkspaceItem({ kind: 'chat', title: 'Video edit UI audit Chat' })
    await api.createWorkspaceItem({ kind: 'canvas', title: 'Video edit UI audit Canvas' })
    const state = await api.getSessionState()
    const chat = state.workspaceItems.find(item => item.title === 'Video edit UI audit Chat')
    const canvas = state.workspaceItems.find(item => item.title === 'Video edit UI audit Canvas')
    const workflow = await api.getWorkflowForCanvasItem(canvas.id)
    const assets = {}
    for (const name of ['portrait', 'landscape', 'square']) {
      const upload = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video', name: `testsrc2-${name}`,
        fileName: `${name}.mp4`, mimeType: 'video/mp4',
        bytes: Uint8Array.from(atob(media[name].base64), value => value.charCodeAt(0)).buffer })
      if (!upload.asset) throw Error('Local fixture asset import failed')
      assets[name] = upload.asset
    }
    const receipt = await api.applyCanvasCommand({ commandId: 'ui-audit-source-nodes', workflowId: workflow.id,
      expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes',
        nodes: Object.entries(assets).map(([name, asset], index) => ({ id: `source-${name}`, type: 'video_asset',
          position: { x: 50 + index * 400, y: 40 }, data: { assetId: asset.id, assetUrl: asset.assetUrl,
            name: asset.name, status: asset.status, namespace: 'hoodmagic' } })) }] })
    if (!receipt.ok) throw Error(`Canvas fixture setup failed: ${JSON.stringify(receipt)}`)
    const actual = await api.getWorkflowForCanvasItem(canvas.id)
    const nodeIds = Object.fromEntries(Object.entries(assets).map(([name, asset]) =>
      [name, actual.nodes.find(node => node.data.assetId === asset.id).id]))
    return { chat, canvas, assets, workflowId: workflow.id, nodeIds }
  }, config.media)
  const tasks = {}
  for (const [name, ratio] of [['portrait', '9:16'], ['landscape', '16:9'], ['square', '1:1']]) {
    const task = await api((owner, modelConfigId, ratio) => window.videoTool.createVideoTask({
      conversationId: owner, modelConfigId, model: '', mode: 'text_only', prompt: 'Synthetic animated source fixture',
      content: [{ type: 'text', text: 'Synthetic animated source fixture' }], duration: 5, ratio,
      resolution: '720p', generateAudio: false, watermark: false, returnLastFrame: false,
    }), owners.chat.id, model.id, ratio)
    tasks[name] = await wait(async () => {
      const value = await api(id => window.videoTool.refreshVideoTask(id), task.id)
      if (value?.status === 'failed') throw Error(`Source task failed: ${JSON.stringify(value)}`)
      return value?.status === 'succeeded' && value.localFileUrl ? value : null
    }, `source task ${name}`, 45000)
  }
  result.setup = { owners, modelId: model.id, taskIds: Object.fromEntries(Object.entries(tasks).map(([name, task]) => [name, task.id])),
    excludedCounters: counters(), note: 'Setup generation is synthetic and excluded from Add/Save invariants.' }
  const readHost = async (surface, request) => surface === 'chat'
    ? api((workspaceItemId, source) => window.videoTool.readChatVideoOperationDraft({ workspaceItemId, source }), request.workspaceItemId,
      request.source)
    : api(id => window.videoTool.getWorkflowForCanvasItem(id), owners.canvas.id)
  const childApi = async (child, method, ...args) => evaluate(child, async (method, args) => {
    const api = window.chatMediaWindow || window.canvasMediaWindow
    if (!api || typeof api[method] !== 'function') throw Error(`Missing public child API: ${method}`)
    return api[method](...args)
  }, method, args)
  const open = async (surface, name = 'portrait', existingNodeId) => {
    const request = surface === 'chat' ? { workspaceItemId: owners.chat.id,
      source: { kind: 'video_task', taskId: tasks[name].id }, initialMode: 'edit' }
      : { workspaceItemId: owners.canvas.id, workflowId: owners.workflowId, nodeId: existingNodeId || owners.nodeIds[name],
        source: { kind: 'asset', assetId: owners.assets[name].id },
        target: existingNodeId ? { kind: 'existing', nodeId: existingNodeId } : { kind: 'derived' }, initialMode: 'edit' }
    await api((surface, request) => surface === 'chat' ? window.videoTool.openChatMediaWindow(request)
      : window.videoTool.openCanvasMediaWindow(request), surface, request)
    const child = await wait(() => BrowserWindow.getAllWindows().find(window =>
      new RegExp(surface === 'chat' ? '(?:^|/)media-window.html' : 'canvas-media-window.html').test(window.webContents.getURL()) &&
      !window.webContents.isLoading()), `${surface} independent editor`)
    // Capture production sizing before any harness setSurface/setContentSize.
    // The runtime chooses the parent's display and clamps its edit purpose
    // bounds to that display's workArea; media ratio must not change this size.
    const initial = child.getBounds()
    const display = screen.getDisplayMatching(main.getBounds())
    const sizing = { surface, sourceName: name, existingNodeId: existingNodeId || null,
      purpose: request.initialMode, measuredBeforeSetSurface: true, webContentsId: child.webContents.id,
      initial, contentBounds: child.getContentBounds(), displayId: display.id, workArea: display.workArea,
      expected: { width: Math.min(900, display.workArea.width), height: Math.min(700, display.workArea.height) } }
    result.initialWindowBounds.push(sizing)
    await check(['U26'], `${surface} actual initial edit bounds before harness resize (${name})`, () => {
      assert(initial.width === sizing.expected.width && initial.height === sizing.expected.height,
        `Production edit size ${initial.width}x${initial.height}; expected ${sizing.expected.width}x${sizing.expected.height}`)
      return sizing
    })
    child.webContents.setBackgroundThrottling(false)
    child.show()
    await wait(() => evaluate(child, () => Boolean(document.querySelector('.video-advanced-editor video'))), 'advanced edit component')
    await wait(() => evaluate(child, () => { const video = document.querySelector('.video-advanced-editor video')
      return video?.readyState >= 2 && video.videoWidth > 0 }), 'real video decode', 30000)
    await observeInputs(child)
    return { child, request }
  }
  const close = async child => { child.destroy(); await delay(100) } // isolated audit window; never user windows
  const preference = async (theme, language) => {
    for (const [selector, value] of [['.topbar-select button[data-value]', theme],
      ['.topbar-select:nth-of-type(2) button[data-value]', language]]) {
      await click(main, selector)
      await click(main, `.select-menu-option[data-value="${value}"]`)
      await key(main, 'Escape')
    }
  }
  const surfaces = [[900, 700], [640, 800]].flatMap(([width, height]) =>
    ['dark', 'light'].flatMap(theme => ['zh', 'en'].flatMap(language =>
      [1, 1.25].map(zoom => ({ width, height, theme, language, zoom })))))
  const geometrySurface = async (surface, name, settings) => {
    await preference(settings.theme, settings.language)
    const { child } = await open(surface, name)
    await setSurface(child, settings.width, settings.height, settings.zoom)
    const label = `${surface}-${name}-${settings.width}x${settings.height}-${settings.theme}-${settings.language}-z${settings.zoom}`
    const value = await capture(child, `${label}-empty`)
    await check(['U04', 'U05', 'U26'], label, () => {
      assert(value.theme === settings.theme && value.language.startsWith(settings.language), 'Theme/language did not reach editor')
      assertGeometry(value)
      return { capture: `${label}-empty.png`, media: value.media }
    })
    await draw(child, 0)
    const drawing = await capture(child, `${label}-annotating`)
    await check(['U05', 'U26'], `${label} actual drawing geometry and tool reachability`, () => {
      assertGeometry(drawing, true)
      const toolbarButtons = drawing.buttons.filter(button => button.rect.top >= drawing.toolbar.top && button.rect.bottom <= drawing.toolbar.bottom)
      assert(toolbarButtons.every(button => button.reachable), 'Drawing toolbar action is occluded/outside viewport')
      return { capture: `${label}-annotating.png`, annotation: drawing.annotation }
    })
    await close(child)
  }
  const draw = async (child, timestamp = 0) => {
    await evaluate(child, async timestamp => {
      const video = document.querySelector('.video-advanced-editor video')
      video.pause()
      if (Math.abs(video.currentTime - timestamp) > .01) {
        await new Promise(resolve => { video.addEventListener('seeked', resolve, { once: true }); video.currentTime = timestamp })
      }
    }, timestamp)
    await click(child, '.video-advanced-editor__tools button', ['矩形', 'Rectangle'])
    await wait(() => evaluate(child, () => {
      const canvas = document.querySelector('.video-annotation-canvas')
      const image = document.querySelector('.video-annotation-frame img')
      if (!canvas || canvas.dataset.tool !== 'rectangle' || !image?.complete || !image.naturalWidth) return false
      const rect = canvas.getBoundingClientRect(), viewBox = canvas.viewBox.baseVal
      return rect.width > 0 && rect.height > 0 && Math.abs(rect.width / rect.height - viewBox.width / viewBox.height) < .01
    }),
      'actual frame annotation surface', 30000)
    await paint(child)
    await delay(150)
    const box = await evaluate(child, () => document.querySelector('.video-annotation-canvas').getBoundingClientRect().toJSON())
    const zoom = child.webContents.getZoomFactor()
    const from = { x: box.x + box.width * .2, y: box.y + box.height * .22 }
    const to = { x: box.x + box.width * .55, y: box.y + box.height * .48 }
    const physical = point => ({ x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) })
    child.focus()
    child.webContents.focus()
    child.webContents.sendInputEvent({ type: 'mouseMove', ...physical(from) })
    child.webContents.sendInputEvent({ type: 'mouseDown', ...physical(from), button: 'left', clickCount: 1 })
    for (let index = 1; index <= 5; index++) {
      child.webContents.sendInputEvent({ type: 'mouseMove', ...physical({
        x: from.x + (to.x - from.x) * index / 5, y: from.y + (to.y - from.y) * index / 5,
      }) })
      await delay(16)
    }
    child.webContents.sendInputEvent({ type: 'mouseUp', ...physical(to), button: 'left', clickCount: 1 })
    await paint(child)
    result.inputs.push({ kind: 'native-drag', from, to, zoom })
    await wait(() => evaluate(child, () => new Set([...document.querySelectorAll('.video-annotation-canvas [data-annotation-id]')]
      .map(element => element.getAttribute('data-annotation-id'))).size >= 1), 'native drag creates real annotation object', 3000)
  }
  if (!config.textOnly && !config.flowOnly) for (const surface of ['chat', 'canvas']) {
    for (const settings of surfaces) await geometrySurface(surface, 'portrait', settings)
    for (const name of ['landscape', 'square']) await geometrySurface(surface, name, surfaces[0])
  }
  const addLabels = ['添加至输入框', 'Add to input', 'Add to input box']
  const checkpoint = async (surface, stage, beforeCounts, beforeHost, request) => {
    const after = counters(), host = await readHost(surface, request)
    const value = { surface, stage, before: beforeCounts, after,
      delta: { generate: after.generate - beforeCounts.generate, upload: after.upload - beforeCounts.upload },
      hostUnchanged: JSON.stringify(host) === JSON.stringify(beforeHost) }
    result.checkpoints.push(value)
    return value
  }
  const rapidAction = async (child, selector, labels) => {
    const point = await wait(() => find(child, selector, labels), `rapid action ${selector}`)
    assert(point.reachable, 'Rapid action is unreachable')
    const zoom = child.webContents.getZoomFactor()
    const native = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) }
    child.focus()
    child.webContents.focus()
    child.webContents.sendInputEvent({ type: 'mouseMove', ...native })
    for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) {
      child.webContents.sendInputEvent({ type, ...native, button: 'left', clickCount })
    }
    result.inputs.push({ kind: 'rapid-native-double-action', selector, labels, zoom, native })
  }
  async function textAudit(surface) {
    await preference('dark', 'zh')
    const { child, request } = await open(surface, 'landscape')
    await setSurface(child, 900, 700)
    const beforeCounts = counters(), beforeHost = await readHost(surface, request)
    try {
      await draw(child, 0)
      const textSelector = '.video-annotation-text-edit textarea'
      const counts = () => evaluate(child, () => ({
        ids: [...new Set([...document.querySelectorAll('.video-annotation-canvas [data-annotation-id]')]
          .map(element => element.getAttribute('data-annotation-id')))],
        texts: [...document.querySelectorAll('.video-annotation-canvas [data-annotation-id] text')]
          .map(element => ({ id: element.closest('[data-annotation-id]').dataset.annotationId,
            text: [...element.querySelectorAll('tspan')].map(span => span.textContent).join('\n') })),
      }))
      const textPoint = () => wait(() => evaluate(child, () => {
        const element = document.querySelector('.video-annotation-canvas [data-annotation-id] text')
        const rect = element?.getBoundingClientRect()
        return rect && { x: rect.x + Math.min(rect.width / 2, 20), y: rect.y + Math.min(rect.height / 2, 8) }
      }), 'rendered text-object hit point')
      const deselect = async () => {
        await click(child, '.video-advanced-editor__tools button', ['选择', 'Select'])
        const rect = await evaluate(child, () => document.querySelector('.video-annotation-canvas').getBoundingClientRect().toJSON())
        await pointInput(child, { x: rect.x + rect.width * .08, y: rect.y + rect.height * .8 })
      }
      const start = async () => {
        await click(child, '.video-advanced-editor__tools button', ['文字', 'Text'])
        const box = await evaluate(child, () => document.querySelector('.video-annotation-canvas').getBoundingClientRect().toJSON())
        await pointInput(child, { x: box.x + box.width * .62, y: box.y + box.height * .58 })
        await wait(() => evaluate(child, selector => Boolean(document.querySelector(selector)), textSelector), 'in-place text input')
      }
      await start()
      const insertion = await capture(child, `${surface}-text-empty-caret`)
      await check(['U13'], `${surface} real text insertion location/caret`, () => {
        const input = insertion.editables.find(editable => editable.aria === '标注文字')
        assert(input && input.focused && input.rect.width >= 20 && input.rect.height >= 12, 'No visible focused in-place input')
        assert(input.caretColor !== 'rgba(0, 0, 0, 0)', 'Transparent caret')
        return { caret: input.caretColor, background: input.background, rect: input.rect,
          note: 'Pixel contrast against both bright/dark media still requires visual review.' }
      })
      await targetText(child, '中文标记')
      await key(child, 'Enter')
      await targetText(child, '末字丁')
      const value = await evaluate(child, selector => document.querySelector(selector)?.value, textSelector)
      assert(value === '中文标记\n末字丁', 'Enter newline or final text character lost')
      await key(child, 'Enter', ['control'])
      const committed = await counts()
      assert(committed.texts.length === 1 && committed.texts[0].text === value, 'Ctrl+Enter did not commit one multiline text object')
      const originalId = committed.texts[0].id
      observe('U15', 'Passed', `${surface}: native Enter newline and Ctrl+Enter preserve last character`, committed)
      await deselect()
      await click(child, '.video-advanced-editor__tools button', ['文字', 'Text'])
      await pointInput(child, await textPoint())
      await wait(() => evaluate(child, selector => Boolean(document.querySelector(selector)), textSelector), 'text-tool existing-object edit')
      await fill(child, textSelector, '重编辑原对象末字戊')
      // A pointer tool switch must commit the original object and preserve new tool.
      await click(child, '.video-advanced-editor__tools button', ['画笔', 'Brush'])
      const switched = await counts()
      await check(['U13'], `${surface} text-tool click and switch keep object identity`, async () => {
        assert(switched.texts.length === 1 && switched.texts[0].id === originalId &&
          switched.texts[0].text === '重编辑原对象末字戊', 'Text switch duplicated/replaced object or lost text')
        assert(await evaluate(child, () => document.querySelector('.video-annotation-canvas')?.dataset.tool === 'brush'),
          'Text commit reverted selected Brush tool')
      })
      await click(child, '.video-advanced-editor__tools button', ['选择', 'Select'])
      const position = await textPoint()
      await pointInput(child, position, 1)
      await pointInput(child, position, 2)
      await wait(() => evaluate(child, selector => Boolean(document.querySelector(selector)), textSelector), 'native double-click edit')
      await fill(child, textSelector, '这次修改将被取消')
      await key(child, 'Escape')
      await check(['U13', 'U15'], `${surface} native double click and Escape cancel original object`, async () => {
        const cancelled = await counts()
        assert(cancelled.texts.length === 1 && cancelled.texts[0].id === originalId &&
          cancelled.texts[0].text === '重编辑原对象末字戊', 'Escape did not restore original text object')
      })
      await click(child, '.video-advanced-editor__tools button', ['撤销标注', 'Undo annotation'])
      await check(['U15'], `${surface} one undo restores previous text`, async () => {
        const undone = await counts()
        assert(undone.texts.length === 1 && undone.texts[0].text === '中文标记\n末字丁', 'Text edit produced broken undo')
      })
      await deselect()
      await click(child, '.video-advanced-editor__tools button', ['文字', 'Text'])
      const frameBox = await evaluate(child, () => document.querySelector('.video-annotation-canvas').getBoundingClientRect().toJSON())
      const existingCount = (await counts()).ids.length
      await pointInput(child, { x: frameBox.x + frameBox.width * .1, y: frameBox.y + frameBox.height * .8 })
      await wait(() => evaluate(child, selector => Boolean(document.querySelector(selector)), textSelector), 'new empty text')
      await click(child, '.video-advanced-editor__tools button', ['箭头', 'Arrow'])
      await check(['U15'], `${surface} switching away from empty text creates no invisible object`, async () => {
        assert((await counts()).ids.length === existingCount, 'Empty text persisted an invisible object')
      })
      await capture(child, `${surface}-text-after-native-edit`)
      const boundary = await checkpoint(surface, 'text-only-no-save', beforeCounts, beforeHost, request)
      assert(boundary.delta.generate === 0 && boundary.delta.upload === 0 && boundary.hostUnchanged, 'Text tests mutated host/network')
    } catch (error) {
      observe('U13', 'Failed', `${surface} text audit: ${error.message}`)
      await capture(child, `${surface}-text-failure`).catch(() => {})
    } finally {
      await close(child)
    }
  }
  async function targetText(child, text) {
    await child.webContents.insertText(text)
    await paint(child)
  }
  if (!config.flowOnly) for (const surface of ['chat', 'canvas']) await textAudit(surface)
  async function roundtrip(surface) {
    await preference('dark', 'zh')
    const { child, request } = await open(surface)
    await setSurface(child, 900, 700)
    const beforeHost = await readHost(surface, request), beforeCounts = counters()
    const empty = await capture(child, `${surface}-empty`)
    await check(['U01'], `${surface} empty default value and Save`, async () => {
      assert(empty.editables.every(editable => editable.value === ''), 'New source has an actual default description')
      assert(!empty.editables.some(editable => /柴犬|black dog|red box/.test(editable.placeholder || '')), 'Business example placeholder remains')
      const save = await find(child, '[data-video-editor-save]', undefined, false)
      assert(save?.disabled, 'Empty new source Save is enabled')
    })
    await draw(child, 0)
    const annotating = await capture(child, `${surface}-annotating`)
    await checkpoint(surface, 'drawing-before-add', beforeCounts, beforeHost, request)
    await check(['U05'], `${surface} frozen/annotation/media contain alignment`, () => assertGeometry(annotating, true))
    const add = await find(child, 'button', addLabels)
    await check(['U06'], `${surface} pre-Add host/node/request boundary`, async () => {
      assert(add, 'Add to input action is absent in running production build')
      assert(sameCounters(beforeCounts, counters()), 'Drawing caused generation/upload')
      assert(JSON.stringify(await readHost(surface, request)) === JSON.stringify(beforeHost), 'Drawing mutated host')
    })
    if (!add) {
      for (const id of ['U02', 'U03', 'U07', 'U08', 'U09', 'U10', 'U11', 'U12', 'U17', 'U18', 'U19', 'U20', 'U23', 'U24', 'U28']) {
        observe(id, 'Blocked', `${surface}: running build lacks Add; no fallback direct Save used`)
      }
      await capture(child, `${surface}-blocked-no-add`)
      await close(child)
      return
    }
    await click(child, 'button', addLabels)
    await wait(() => annotationInputSelector(child), 'first Add settles')
    const single = await capture(child, `${surface}-single`)
    await checkpoint(surface, 'after-single-add', beforeCounts, beforeHost, request)
    await check(['U07', 'U02', 'U28'], `${surface} first Add is local and focuses empty inline description`, async () => {
      assert(single.media.visibility !== 'hidden' && !single.annotation, 'Add did not restore clean video preview')
      assert(single.editables.some(editable => editable.focused && editable.value === ''), 'Add did not focus new empty description')
      assert(sameCounters(beforeCounts, counters()), 'Add generated/uploaded')
      assert(JSON.stringify(await readHost(surface, request)) === JSON.stringify(beforeHost), 'Add wrote host or created node')
    })
    const firstSelector = await annotationInputSelector(child)
    assert(firstSelector, 'First inline description unavailable')
    const firstText = '仅调整标记区域的颜色，保留画面其余细节。末字甲'
    await fill(child, firstSelector, firstText)
    await draw(child, 3)
    await click(child, 'button', addLabels)
    const secondSelector = await annotationInputSelector(child, 1)
    assert(secondSelector, 'Second inline description unavailable')
    const secondText = '在第二帧标记处调整亮度，保持运动连续。末字乙'
    await fill(child, secondSelector, secondText)
    const double = await capture(child, `${surface}-double`)
    await checkpoint(surface, 'after-double-add', beforeCounts, beforeHost, request)
    await check(['U08'], `${surface} two confirmed inline frames`, () => {
      const values = double.editables.map(editable => editable.value)
      assert(values.includes(firstText) && values.includes(secondText), 'Descriptions merged or assigned to wrong frame')
      assert(!/保存描述|Save description/.test(double.bodyText), 'Per-frame save form remains')
      assert(double.editables.every(editable => !/将红框|Replace the black dog/.test(editable.value)), 'Placeholder became actual description')
      assertGeometry(double)
    })
    // Re-edit through stable entry identity; cancel restores the entry baseline,
    // and the next Add updates that entry without creating a third material.
    const firstEntryId = double.editables[0].entryId
    assert(firstEntryId, 'Window inline description lacks stable entryId')
    const tag = `[data-entry-id="${firstEntryId}"] .video-annotation-session-input__tag`
    const ids = () => evaluate(child, () => [...new Set([...document.querySelectorAll('.video-annotation-canvas [data-annotation-id]')]
      .map(element => element.getAttribute('data-annotation-id')))])
    await click(child, tag)
    await wait(() => evaluate(child, () => Boolean(document.querySelector('.video-annotation-canvas'))), 'reedit first stable entry')
    const originalObjects = await ids()
    await draw(child, 0)
    assert((await ids()).length === originalObjects.length + 1, 'Reedit did not create an actual working change')
    await click(child, '.video-advanced-editor__tools button', ['取消', 'Cancel'])
    await click(child, tag)
    const restored = await wait(async () => {
      const value = await ids()
      return value.length ? value : null
    }, 'restored original frame objects')
    await check(['U09'], `${surface} cancel reedit restores original objects and preserves second entry`, async () => {
      assert(JSON.stringify(restored) === JSON.stringify(originalObjects), 'Cancel failed to restore original objects')
      const view = await geometry(child)
      assert(view.editables.some(editable => editable.value === secondText), 'Reedit cancel lost other frame description')
    })
    await draw(child, 0)
    await rapidAction(child, 'button', addLabels)
    await wait(() => evaluate(child, () => !document.querySelector('.video-annotation-canvas')), 'reedit Add settles')
    await check(['U10', 'U12'], `${surface} repeated Add upserts original entry without duplicate`, async () => {
      const view = await geometry(child)
      assert(view.editables.length === 2 && view.editables[0].entryId === firstEntryId, 'Reedit Add inserted a duplicate or changed identity')
      assert(view.editables[0].value === firstText && view.editables[1].value === secondText, 'Reedit Add changed descriptions')
      return { firstEntryId, entries: view.editables.map(editable => editable.entryId) }
    })
    await capture(child, `${surface}-reedit-upsert`)
    // Exercise a third working copy; an attempted Save must not consume it.
    await draw(child, 1.5)
    const working = await capture(child, `${surface}-unconfirmed`)
    await check(['U11'], `${surface} Save cannot silently include current working frame`, async () => {
      const save = await find(child, '[data-video-editor-save]', undefined, false)
      if (save && !save.disabled) await pointInput(child, save)
      await delay(200)
      assert(sameCounters(beforeCounts, counters()), 'Unconfirmed Save generated/uploaded')
      assert(JSON.stringify(await readHost(surface, request)) === JSON.stringify(beforeHost), 'Save silently committed unconfirmed frame')
      assert(working.objects.length, 'No unconfirmed object was present for this check')
    })
    await click(child, '.video-advanced-editor__tools button', ['取消', 'Cancel'])
    const cancelled = await geometry(child)
    await check(['U09'], `${surface} local Cancel preserves other added descriptions`, () => {
      assert(cancelled.editables.some(editable => editable.value === firstText) &&
        cancelled.editables.some(editable => editable.value === secondText), 'Cancel discarded staged frames')
    })
    await rapidAction(child, '[data-video-editor-save]')
    // Production final Save closes the child. Read the durable host rather than
    // awaiting JavaScript in a sender that can disappear before replying.
    const saved = await wait(async () => {
      const host = await readHost(surface, request)
      if (surface === 'chat') return host.draft?.annotationDocument
        ? { draft: { operationDraft: host.draft }, hostRevision: host.revision } : null
      const target = host.nodes.find(node => node.type === 'video_generation' && node.data.annotationDocument &&
        node.data.primarySource?.assetId === request.source.assetId)
      return target ? { targetNodeId: target.id, draft: { operationDraft: { annotationDocument: target.data.annotationDocument } } } : null
    }, `${surface} production target Save receipt`, 30000)
    const reference = saved.draft.operationDraft.annotationDocument
    const doc = await api(ref => window.videoTool.loadVideoAnnotationDocument(ref), reference)
    const entries = documentEntries(doc)
    result.savedTargets[surface] = { request, saved, entries }
    result.boundaries.push({ surface, beforeCounts, afterSave: counters(), beforeHost,
      afterHost: await readHost(surface, request), savedSession: saved, document: doc })
    await checkpoint(surface, 'after-final-save', beforeCounts, beforeHost, request)
    await check(['U03', ...(surface === 'canvas' ? ['U20'] : []), 'U24', 'U28'], `${surface} final Save only two confirmed frames, zero generate/upload`, async () => {
      assert(entries.length === 2, `Save included ${entries.length} entries`)
      assert(entries[0].description === firstText && entries[1].description === secondText, 'Saved description lost final character or association')
      assert(entries[0].timestamp < .05 && Math.abs(entries[1].timestamp - 3) < .05, 'Real frame timestamps wrong')
      assert(new Set(entries.map(entry => entry.entryId)).size === 2, 'Duplicate entry identity')
      assert(entries[0].entryId === firstEntryId && entries[0].objects.length === originalObjects.length + 1,
        'Reedit upsert was not persisted to original entry')
      assert(sameCounters(beforeCounts, counters()), 'Final Save generated/uploaded')
      if (surface === 'canvas') {
        const host = await readHost(surface, request)
        assert(host.nodes.length === beforeHost.nodes.length + 1, 'Derived Save did not create exactly one node')
        assert(host.nodes.find(node => node.id === saved.targetNodeId)?.data.functionMode === 'video_editor', 'Derived target not standard editor')
      }
    })
    if (!child.isDestroyed()) await close(child)
    await api(id => window.videoTool.setActiveWorkspaceItem(id), surface === 'chat' ? owners.chat.id : owners.canvas.id)
    await new Promise(resolve => { main.webContents.once('did-finish-load', resolve); main.webContents.reload() })
    await wait(() => evaluate(main, () => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'host reload')
    await observeInputs(main)
    await setSurface(main, 1440, 1000)
    if (surface === 'chat') {
      // Use real mode selectors, never React internals or a replacement API.
      await click(main, '.media-composer .select-menu-button[aria-label="生成模式"]')
      await click(main, '.select-menu-option[data-value="video"]')
      await click(main, '.media-composer .select-menu-button', ['视频模型', 'Video model', '选择模型', 'Select model', 'Choose model'])
      await click(main, `.select-menu-option[data-value="${model.id}"]`)
      const modeButton = await wait(() => evaluate(main, () => {
        const element = [...document.querySelectorAll('.media-composer .select-menu-button')]
          .find(element => element.getAttribute('aria-label') === '视频操作' || element.dataset.value === 'text_only')
        if (!element) return null
        return `.media-composer .select-menu-button[aria-label="${CSS.escape(element.getAttribute('aria-label'))}"]`
      }), 'Chat video operation selector')
      await click(main, modeButton)
      await click(main, '.select-menu-option[data-value="edit"]')
    } else {
      // Native context-menu keyboard command uses the production Fit Canvas action.
      const stage = await find(main, '.canvas-stage')
      if (stage?.reachable) {
        await pointInput(main, stage)
        await key(main, 'F10', ['shift'])
        const fit = await find(main, '.canvas-context-menu button', ['适应画布', 'Fit Canvas'])
        if (fit?.reachable) { await pointInput(main, fit); await delay(300) }
        else await key(main, 'Escape')
      }
      const selected = await wait(() => evaluate(main, nodeId => {
        const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
        if (!node) return null
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const r = node.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + Math.min(28, r.height / 2) }
      }, saved.targetNodeId), 'saved Canvas target DOM')
      await pointInput(main, selected)
    }
    // A derived local editing node may intentionally have no model. Choose the
    // configured fixture model through the real host UI before testing Generate.
    const modelButton = await find(main, '.media-composer .select-menu-button', ['视频模型', 'Video model', '选择模型', 'Choose model', 'Select model'])
    if (modelButton?.reachable) {
      await pointInput(main, modelButton)
      await click(main, `.select-menu-option[data-value="${model.id}"]`)
    }
    const external = await wait(() => annotationInputSelector(main, 0, entries[0].entryId), `${surface} external stable entryId input`)
    const savedHostView = await capture(main, `saved-${surface}`)
    assert(savedHostView.openSelectMenus === 0, 'Saved Chat/Canvas screenshot contains a model dropdown')
    await check([surface === 'chat' ? 'U18' : 'U19', 'U21'], `${surface} external R3 structure and source menu`, async () => {
      const value = await geometry(main)
      assert(!/编辑范围与附件|Edit range and attachments|保存描述|Save description/.test(value.bodyText), 'Permanent extra settings or per-frame forms remain')
      assert(!value.buttons.some(button => /重新绑定来源|Rebind source/.test(button.text)), 'Normal source has permanent Rebind action')
      assert(value.editables.some(editable => editable.entryId === entries[0].entryId), 'External frame missing stable entry identity')
    })
    const latestText = '从外部立即生成时采用最新描述和最后一个字丙'
    await fill(main, external, latestText)
    // Immediate real Generate pointer gesture exercises blur/flush race.
    const preGenerate = counters()
    await click(main, '.media-composer__send[data-action="run"]')
    await wait(() => counters().generate > preGenerate.generate, `${surface} explicit external Generate native POST`, 30000)
    const wires = records().filter(row => row.method === 'POST').slice(preGenerate.generate)
    await check(['U23', 'U24', 'U28'], `${surface} latest description flush and single native edit request`, () => {
      assert(wires.length === 1, 'External Generate dispatched more than one POST')
      const body = wires[0].nativeBody, text = body.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
      const images = body.content.filter(item => item.role === 'reference_image')
      const videos = body.content.filter(item => item.role === 'reference_video')
      assert(text.includes(latestText) && text.includes(secondText) && !text.includes(firstText), 'Generate used stale or misassigned description')
      assert(!/描述你希望如何修改|将红框内的黑色柴犬|Replace the black dog/.test(text), 'Request consumed placeholder')
      assert(images.length === 2 && new Set(images.map(item => item.image_url.url)).size === 2, 'Duplicate/missing annotation refs')
      assert(videos.length === 1 && body.omni_reference_task_type === 'edit', 'Native primary-video/edit contract wrong')
      assert(!text.includes('1.500 秒') && !text.includes('1.5 秒'), 'Unconfirmed working frame reached request')
      result.boundaries.push({ surface, preGenerate, afterGenerate: counters(), nativeBody: body })
    })
    if (surface === 'chat') {
      const setupIds = Object.values(tasks).map(task => task.id)
      const generated = await wait(async () => {
        const current = await api(() => window.videoTool.listVideoTasks())
        const task = current.find(item => item.conversationId === owners.chat.id && !setupIds.includes(item.id))
        if (!task) return null
        const refreshed = await api(id => window.videoTool.refreshVideoTask(id), task.id)
        if (refreshed?.status === 'failed') throw Error('Synthetic Chat video generation failed')
        return refreshed?.status === 'succeeded' && refreshed.localFileUrl ? refreshed : null
      }, 'Chat synthetic generation completes with a local result', 45000)
      result.boundaries.push({ surface, scenario: 'synthetic-generation-complete',
        taskId: generated.id, status: generated.status, localFileUrl: generated.localFileUrl })
      observe('U24', 'Passed', 'Explicit Chat synthetic edit generation completed with a local video result',
        { taskId: generated.id, status: generated.status })
    }
    await capture(main, `${surface}-after-generate`)
    // Reopen the saved owner via production session API, checking persisted IDs.
    const reopened = await open(surface, 'portrait', surface === 'canvas' ? saved.targetNodeId : undefined)
    const reloadDoc = await childApi(reopened.child, 'loadVideoAnnotationDocument',
      (await childApi(reopened.child, 'readSession')).draft.operationDraft.annotationDocument)
    await check(['U03', surface === 'chat' ? 'U18' : 'U19'], `${surface} reopen preserves source and saved entry identity`, () => {
      const again = documentEntries(reloadDoc)
      assert(again.length === 2 && again[0].entryId === entries[0].entryId && again[0].description === latestText, 'Reopen lost latest entry/description')
    })
    await close(reopened.child)
  }
  async function emptyDescriptionSave(surface) {
    await preference('dark', 'zh')
    const { child, request } = await open(surface, 'square')
    const beforeCounts = counters(), beforeHost = await readHost(surface, request)
    await setSurface(child, 900, 700)
    await draw(child, 0)
    const add = await find(child, 'button', addLabels)
    if (!add) {
      observe('U02', 'Blocked', `${surface}: running build lacks Add; empty-description persistence cannot be tested`)
      await close(child)
      return
    }
    await click(child, 'button', addLabels)
    const view = await capture(child, `${surface}-empty-description-added`)
    assert(view.editables.length === 1 && view.editables[0].value === '', 'Empty description was populated on Add')
    await rapidAction(child, '[data-video-editor-save]')
    const reference = await wait(async () => {
      const host = await readHost(surface, request)
      return surface === 'chat' ? host.draft?.annotationDocument
        : host.nodes.find(node => node.type === 'video_generation' && node.data.primarySource?.assetId === request.source.assetId &&
          node.data.annotationDocument)?.data.annotationDocument
    }, `${surface} empty description saved`)
    const doc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), reference)
    await check(['U02'], `${surface} actual Add/Save persists empty description, no placeholder`, async () => {
      const entries = documentEntries(doc)
      assert(entries.length === 1 && entries[0].description === '' && entries[0].objects.length > 0,
        'Saved empty description became placeholder or objects were lost')
      const boundary = await checkpoint(surface, 'empty-description-save', beforeCounts, beforeHost, request)
      assert(boundary.delta.generate === 0 && boundary.delta.upload === 0, 'Empty Add/Save generated or uploaded')
      result.boundaries.push({ surface, scenario: 'empty-description-save', document: doc })
    })
    if (!child.isDestroyed()) await close(child)
  }
  const reloadHost = async workspaceItemId => {
    await api(id => window.videoTool.setActiveWorkspaceItem(id), workspaceItemId)
    await new Promise(resolve => { main.webContents.once('did-finish-load', resolve); main.webContents.reload() })
    await wait(() => evaluate(main, () => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'supplement host reload')
    await setSurface(main, 1440, 1000)
    await observeInputs(main)
  }
  const selectChatEdit = async () => {
    await click(main, '.media-composer .select-menu-button[aria-label="生成模式"]')
    await click(main, '.select-menu-option[data-value="video"]')
    await click(main, '.media-composer .select-menu-button', ['视频模型', 'Video model', '选择模型', 'Select model', 'Choose model'])
    await click(main, `.select-menu-option[data-value="${model.id}"]`)
    await click(main, '.media-composer .select-menu-button[aria-label="视频操作"]')
    await click(main, '.select-menu-option[data-value="edit"]')
  }
  const selectCanvasTarget = async nodeId => {
    const stage = await find(main, '.canvas-stage')
    if (stage?.reachable) {
      await pointInput(main, stage)
      await key(main, 'F10', ['shift'])
      const fit = await find(main, '.canvas-context-menu button', ['适应画布', 'Fit Canvas'])
      if (fit?.reachable) { await pointInput(main, fit); await delay(300) }
      else await key(main, 'Escape')
    }
    const selected = await wait(() => evaluate(main, nodeId => {
      const element = document.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + Math.min(28, r.height / 2) }
    }, nodeId), 'existing Canvas target in host')
    await pointInput(main, selected)
  }
  async function chatAssetInputRoundtrip() {
    await preference('dark', 'zh')
    const source = { kind: 'asset', assetId: owners.assets.landscape.id }
    const request = { workspaceItemId: owners.chat.id, source }
    const taskRequest = { workspaceItemId: owners.chat.id, source: { kind: 'video_task', taskId: tasks.portrait.id } }
    const unrelated = await readHost('chat', taskRequest)
    // Fixture setup uses the real public Main-owned draft API. The acceptance
    // path below enters Advanced from the visible Chat INPUT composer.
    await api(async (workspaceItemId, source, modelConfigId) => {
      const snapshot = await window.videoTool.readChatVideoOperationDraft({ workspaceItemId, source })
      return window.videoTool.writeChatVideoOperationDraft({ workspaceItemId, source,
        operationId: crypto.randomUUID(), expectedRevision: snapshot.revision, activate: true,
        draft: { source, modelConfigId, prompt: '', duration: -1, resolution: '720p',
          aspectRatio: 'adaptive', outputFormat: 'mp4', direction: 'forward' } })
    }, owners.chat.id, source, model.id)
    await reloadHost(owners.chat.id)
    await selectChatEdit()
    await wait(async () => (await readHost('chat', request)).draft?.source?.assetId === source.assetId, 'Chat asset source activation')
    await click(main, '.video-composer-control', ['高级编辑', 'Advanced edit'])
    await wait(() => evaluate(main, () => {
      const video = document.querySelector('.video-advanced-editor video')
      return video?.readyState >= 2 && video.videoWidth > 0
    }), 'Chat INPUT advanced editor media decode', 30000)
    const beforeCounts = counters(), beforeHost = await readHost('chat', request)
    const empty = await capture(main, 'chat-source-asset-empty')
    assert(empty.editables.every(editable => !editable.entryId || editable.value === ''),
      'Chat input new asset inherited a frame description')
    await draw(main, 0)
    await capture(main, 'chat-source-asset-annotating')
    const add = await find(main, 'button', addLabels)
    if (!add) {
      observe('U18', 'Blocked', 'Chat source-asset input: running build lacks Add')
      await click(main, '.video-advanced-editor__tools button', ['取消', 'Cancel'])
      await key(main, 'Escape')
      return false
    }
    await click(main, 'button', addLabels)
    const selector = await wait(() => annotationInputSelector(main, 0, undefined, '.video-advanced-editor'), 'Chat asset new inline description')
    const single = await capture(main, 'chat-source-asset-single')
    const entry = single.editables.find(editable => editable.entryId && editable.focused)
    assert(entry?.value === '', 'Chat asset Add did not focus a new empty description')
    assert(!single.annotation && single.media.visibility !== 'hidden', 'Chat asset Add retained drawing overlay')
    const added = await checkpoint('chat', 'source-asset-after-add', beforeCounts, beforeHost, request)
    assert(added.hostUnchanged && added.delta.generate === 0 && added.delta.upload === 0, 'Chat asset Add crossed host/network boundary')
    const description = '素材输入入口仅修改此帧标记区域。最后字丁'
    await fill(main, selector, description)
    await click(main, '[data-video-editor-save]')
    const saved = await wait(async () => {
      const snapshot = await readHost('chat', request)
      return snapshot.draft?.annotationDocument && snapshot.revision > beforeHost.revision ? snapshot : null
    }, 'Chat source-asset production Save', 30000)
    await wait(() => evaluate(main, () => !document.querySelector('.video-advanced-editor')), 'Chat asset Save returns to input')
    const doc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), saved.draft.annotationDocument)
    const entries = documentEntries(doc)
    assert(JSON.stringify(doc.source) === JSON.stringify(source), 'Chat asset Save changed source')
    assert(entries.length === 1 && entries[0].entryId === entry.entryId && entries[0].description === description &&
      entries[0].objects.length > 0, 'Chat asset one-frame Save lost identity, objects or final character')
    assert(saved.draft.prompt === '', 'Chat asset frame description leaked into overall prompt')
    assert(JSON.stringify(await readHost('chat', taskRequest)) === JSON.stringify(unrelated), 'Chat asset edit changed the result-source draft')
    const boundary = await checkpoint('chat', 'source-asset-after-save', beforeCounts, beforeHost, request)
    assert(boundary.delta.generate === 0 && boundary.delta.upload === 0, 'Chat asset Add/Save generated or uploaded')
    await wait(() => annotationInputSelector(main, 0, entry.entryId, '.media-composer'), 'Chat asset saved external inline input')
    await capture(main, 'saved-chat-source-asset')
    // Open again through the same visible input action, not a fabricated child.
    await click(main, '.video-composer-control', ['高级编辑', 'Advanced edit'])
    await wait(() => evaluate(main, () => Boolean(document.querySelector('.video-advanced-editor video'))), 'Chat asset input reopens')
    const reopenedSelector = await wait(() => annotationInputSelector(main, 0, entry.entryId, '.video-advanced-editor'), 'Chat asset reopen stable entry')
    const reopenedText = await evaluate(main, selector => {
      const element = document.querySelector(selector)
      return 'value' in element ? element.value : element.innerText
    }, reopenedSelector)
    assert(reopenedText === description, 'Chat asset reopen lost saved description')
    await key(main, 'Escape')
    await wait(() => evaluate(main, () => !document.querySelector('.video-advanced-editor')), 'Chat asset reopened editor closes cleanly')
    result.boundaries.push({ surface: 'chat', scenario: 'source-asset-input-roundtrip', request, beforeHost, saved, document: doc })
    observe('U18', 'Passed', 'Chat source-asset INPUT native rect/Add/inline description/Save/reopen; result-source draft unchanged',
      { source, entryId: entry.entryId, capture: 'saved-chat-source-asset.png' })
    observe('U28', 'Passed', 'Chat source-asset INPUT Add/Save has zero generation/upload', boundary)
    return true
  }
  async function canvasExistingUpdateRoundtrip() {
    const targetNodeId = result.savedTargets.canvas?.saved.targetNodeId
    if (!targetNodeId) {
      observe('U19', 'Blocked', 'Canvas existing-update requires a successfully saved derived target from this run')
      return false
    }
    await preference('dark', 'zh')
    // Seed nondefault metadata and a real connected edge on the saved target,
    // so preservation is tested against concrete values rather than [].
    await api(async (workspaceItemId, targetNodeId) => {
      const api = window.videoTool, workflow = await api.getWorkflowForCanvasItem(workspaceItemId)
      const node = workflow.nodes.find(node => node.id === targetNodeId)
      if (!node) throw Error('Existing audit target missing')
      const promptId = 'ui-audit-existing-prompt'
      const response = await api.applyCanvasCommand({ commandId: 'ui-audit-existing-metadata', workflowId: workflow.id,
        expectedGraphRevision: workflow.revision, operations: [
          { type: 'replace_nodes', nodes: [{ ...node, position: { x: 640, y: 220 },
            data: { ...node.data, label: '保留此编辑节点名称', labelMode: 'custom' } }] },
          { type: 'add_nodes', nodes: [{ id: promptId, type: 'prompt', position: { x: 220, y: 300 },
            data: { label: '保持连接的测试输入', text: '保留画板连接关系' } }] },
          { type: 'connect_edges', edges: [{ id: 'ui-audit-existing-prompt-edge', sourceNodeId: promptId,
            sourceHandle: 'text', targetNodeId, targetHandle: 'prompt', order: 0 }] },
        ] })
      if (!response.ok) throw Error(`Existing metadata setup rejected: ${JSON.stringify(response)}`)
    }, owners.canvas.id, targetNodeId)
    const { child, request } = await open('canvas', 'portrait', targetNodeId)
    await setSurface(child, 900, 700)
    const beforeHost = await readHost('canvas', request), beforeCounts = counters()
    const original = beforeHost.nodes.find(node => node.id === targetNodeId)
    const beforeDoc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), original.data.annotationDocument)
    const oldEntries = documentEntries(beforeDoc)
    const beforeRuns = await api((workflowId, nodeId) => window.videoTool.listWorkflowRuns(workflowId, nodeId), owners.workflowId, targetNodeId)
    const beforeGenerationView = await api((workflowId, nodeId) =>
      window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId }), owners.workflowId, targetNodeId)
    const incoming = beforeHost.edges.filter(edge => edge.targetNodeId === targetNodeId)
    assert(incoming.length > 0, 'Canvas existing preservation fixture has no actual connected edge')
    await draw(child, 2)
    await capture(child, 'canvas-existing-annotating')
    await click(child, 'button', addLabels)
    const view = await capture(child, 'canvas-existing-added')
    const newEntry = view.editables.find(editable => editable.entryId && !oldEntries.some(entry => entry.entryId === editable.entryId))
    assert(newEntry && newEntry.value === '' && newEntry.focused, 'Canvas existing Add did not create/focus one new empty entry')
    const added = await checkpoint('canvas', 'existing-after-add', beforeCounts, beforeHost, request)
    assert(added.hostUnchanged && added.delta.generate === 0 && added.delta.upload === 0, 'Canvas existing Add mutated node/graph or network')
    const selector = await annotationInputSelector(child, 0, newEntry.entryId)
    const description = '更新原画板编辑节点的单帧要求。最后字戊'
    await fill(child, selector, description)
    await click(child, '[data-video-editor-save]')
    const afterHost = await wait(async () => {
      const workflow = await readHost('canvas', request)
      const node = workflow.nodes.find(node => node.id === targetNodeId)
      return node?.data.annotationDocument &&
        JSON.stringify(node.data.annotationDocument) !== JSON.stringify(original.data.annotationDocument) ? workflow : null
    }, 'Canvas existing production Save updates exact original node', 30000)
    const updated = afterHost.nodes.find(node => node.id === targetNodeId)
    const doc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), updated.data.annotationDocument)
    const entries = documentEntries(doc)
    assert(afterHost.nodes.length === beforeHost.nodes.length, 'Existing Save created or removed a node')
    assert(JSON.stringify(updated.position) === JSON.stringify(original.position), 'Existing Save moved original node')
    assert(updated.data.label === original.data.label && updated.data.labelMode === original.data.labelMode &&
      updated.data.name === original.data.name, 'Existing Save changed node name')
    assert(JSON.stringify(afterHost.edges) === JSON.stringify(beforeHost.edges), 'Existing Save rewrote connected edges')
    assert(JSON.stringify(afterHost.nodes.filter(node => node.id !== targetNodeId)) ===
      JSON.stringify(beforeHost.nodes.filter(node => node.id !== targetNodeId)), 'Existing Save modified another node')
    const { annotationDocument: _before, ...beforeData } = original.data
    const { annotationDocument: _after, ...afterData } = updated.data
    assert(JSON.stringify(afterData) === JSON.stringify(beforeData), 'Existing Save changed configuration, source or persisted selection')
    assert(entries.length === oldEntries.length + 1, 'Existing Save duplicated/lost entries')
    for (const entry of oldEntries) assert(JSON.stringify(entries.find(item => item.entryId === entry.entryId)) === JSON.stringify(entry),
      `Existing Save changed an original entry: ${entry.entryId}`)
    const addedEntry = entries.find(entry => entry.entryId === newEntry.entryId)
    assert(addedEntry?.description === description && addedEntry.objects.length > 0 &&
      Math.abs(addedEntry.timestamp - 2) < .05, 'Existing Save lost new frame association or final character')
    const afterRuns = await api((workflowId, nodeId) => window.videoTool.listWorkflowRuns(workflowId, nodeId), owners.workflowId, targetNodeId)
    assert(beforeRuns.every(run => afterRuns.some(item => item.id === run.id)), 'Existing Save removed historical run identity')
    const afterGenerationView = await api((workflowId, nodeId) =>
      window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId }), owners.workflowId, targetNodeId)
    assert(beforeGenerationView.runs.length > 0, 'Existing editor fixture has no actual generation history')
    assert(JSON.stringify(afterGenerationView.runs) === JSON.stringify(beforeGenerationView.runs),
      'Existing Save changed complete generation run history')
    assert(JSON.stringify(afterGenerationView.artifacts) === JSON.stringify(beforeGenerationView.artifacts),
      'Existing Save changed generated artifact history')
    const boundary = await checkpoint('canvas', 'existing-after-save', beforeCounts, beforeHost, request)
    assert(boundary.delta.generate === 0 && boundary.delta.upload === 0, 'Canvas existing Add/Save generated or uploaded')
    if (!child.isDestroyed()) await close(child)
    await reloadHost(owners.canvas.id)
    await selectCanvasTarget(targetNodeId)
    await wait(() => annotationInputSelector(main, 0, newEntry.entryId), 'Existing Canvas external saved stable entry')
    await capture(main, 'saved-canvas-existing')
    const reopened = await open('canvas', 'portrait', targetNodeId)
    const reference = (await childApi(reopened.child, 'readSession')).draft.operationDraft.annotationDocument
    const again = documentEntries(await childApi(reopened.child, 'loadVideoAnnotationDocument', reference))
    assert(JSON.stringify(again) === JSON.stringify(entries), 'Existing Canvas reopen changed persisted entries')
    await close(reopened.child)
    result.boundaries.push({ surface: 'canvas', scenario: 'existing-update-roundtrip', targetNodeId,
      beforeHost, afterHost, document: doc, beforeRunIds: beforeRuns.map(run => run.id), afterRunIds: afterRuns.map(run => run.id),
      beforeGenerationView, afterGenerationView })
    observe('U19', 'Passed', 'Canvas EXISTING native one-frame Add/Save/reopen preserves original id/position/name/edges/configuration',
      { targetNodeId, entryId: newEntry.entryId, position: updated.position, label: updated.data.label,
        connectedEdgeIds: incoming.map(edge => edge.id), historicalRunCount: beforeRuns.length,
        historyVerification: beforeRuns.length ? 'Historical run identities preserved; full payload/undo not asserted' : 'Unrun: no baseline historical runs',
        capture: 'saved-canvas-existing.png' })
    observe('U28', 'Passed', 'Canvas existing editor Add/Save has zero generation/upload', boundary)
    return true
  }
  async function canvasPinnedResultRoundtrip() {
    const sourceNodeId = result.savedTargets.canvas?.saved.targetNodeId
    if (!sourceNodeId) {
      observe('U20', 'Blocked', 'Pinned result requires the explicitly generated Canvas result from this run')
      return false
    }
    const completed = await wait(async () => {
      const view = await api((workflowId, nodeId) =>
        window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId }), owners.workflowId, sourceNodeId)
      const artifact = view.activeArtifact || view.artifacts.find(item => item.mediaKind === 'video')
      const run = artifact && view.runs.find(item => item.id === artifact.runId)
      if (run?.status === 'failed') throw Error('Synthetic Canvas generation failed before result editing')
      return run?.status === 'succeeded' && artifact?.availability === 'available' ? { artifact, run, view } : null
    }, 'Canvas synthetic generation succeeds and has a local result', 45000)
    const source = { kind: 'generation_artifact', runId: completed.run.id, artifactId: completed.artifact.id }
    const request = { workspaceItemId: owners.canvas.id, workflowId: owners.workflowId, nodeId: sourceNodeId,
      source, target: { kind: 'derived' }, initialMode: 'edit' }
    await api(request => window.videoTool.openCanvasMediaWindow(request), request)
    const child = await wait(() => BrowserWindow.getAllWindows().find(window => window !== main &&
      /(?:^|\/)canvas-media-window.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()),
      'Canvas pinned result advanced editor')
    await wait(() => evaluate(child, () => {
      const video = document.querySelector('.video-advanced-editor video')
      return video?.readyState >= 2 && video.videoWidth > 0
    }), 'pinned generated result decode', 30000)
    await observeInputs(child)
    await setSurface(child, 900, 700)
    const beforeHost = await readHost('canvas', request), beforeCounts = counters()
    await draw(child, 0)
    await capture(child, 'canvas-pinned-result-annotating')
    await click(child, 'button', addLabels)
    const added = await capture(child, 'canvas-pinned-result-added')
    const entry = added.editables.find(item => item.entryId && item.focused)
    assert(entry?.value === '', 'Pinned result Add inherited another source description')
    const local = await checkpoint('canvas', 'pinned-result-after-add', beforeCounts, beforeHost, request)
    assert(local.hostUnchanged && local.delta.generate === 0 && local.delta.upload === 0,
      'Pinned result Add created a node, generated or uploaded')
    await fill(child, await annotationInputSelector(child, 0, entry.entryId), '只修改固定生成版本的标记区域。最后字己')
    await click(child, '[data-video-editor-save]')
    const saved = await wait(async () => {
      const workflow = await readHost('canvas', request)
      const node = workflow.nodes.find(item => item.data.annotationDocument &&
        item.data.primarySource?.kind === source.kind && item.data.primarySource.runId === source.runId &&
        item.data.primarySource.artifactId === source.artifactId)
      return node ? { workflow, node } : null
    }, 'Pinned result Save creates one standard editor', 30000)
    assert(saved.workflow.nodes.length === beforeHost.nodes.length + 1, 'Pinned result Save created duplicate nodes')
    assert(saved.node.data.functionMode === 'video_editor', 'Pinned result target is not a standard video editor')
    const doc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), saved.node.data.annotationDocument)
    const entries = documentEntries(doc)
    assert(doc.source.kind === source.kind && doc.source.runId === source.runId &&
      doc.source.artifactId === source.artifactId, 'Pinned run/artifact identity changed on Save')
    assert(entries.length === 1 && entries[0].entryId === entry.entryId &&
      entries[0].description === '只修改固定生成版本的标记区域。最后字己', 'Pinned result entry or last character was lost')
    const boundary = await checkpoint('canvas', 'pinned-result-after-save', beforeCounts, beforeHost, request)
    assert(boundary.delta.generate === 0 && boundary.delta.upload === 0, 'Pinned result Add/Save generated or uploaded')
    if (!child.isDestroyed()) await close(child)
    result.boundaries.push({ surface: 'canvas', scenario: 'pinned-generation-result', source,
      targetNodeId: saved.node.id, document: doc, completedRun: completed.run })
    observe('U20', 'Passed', 'Canvas completed generated artifact is pinned through native mark/Add/Save; only Save creates one editor',
      { source, targetNodeId: saved.node.id, entryId: entry.entryId })
    observe('U28', 'Passed', 'Pinned generated result Add/Save has zero generation/upload', boundary)
    return true
  }
  async function descriptionOnlyClear(surface) {
    const targetNodeId = result.savedTargets.canvas?.saved.targetNodeId
    const source = surface === 'chat'
      ? { kind: 'asset', assetId: owners.assets.landscape.id }
      : { kind: 'asset', assetId: owners.assets.portrait.id }
    const target = surface === 'chat'
      ? await api((workspaceItemId, source) => window.videoTool.readChatVideoOperationDraft({ workspaceItemId, source }),
        owners.chat.id, source)
      : await api(workspaceItemId => window.videoTool.getWorkflowForCanvasItem(workspaceItemId), owners.canvas.id)
    const reference = surface === 'chat' ? target.draft.annotationDocument
      : target.nodes.find(node => node.id === targetNodeId).data.annotationDocument
    const doc = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), reference)
    const entryId = doc.keyframes[0].entryId
    const authored = '清空说明必须保留这张原始帧'
    const annotation = { source, previous: reference, keyframes: doc.keyframes.map((entry, index) => ({
      entryId: entry.entryId, frameId: entry.frame.id, objects: index ? entry.objects : [],
      description: index ? entry.description : authored,
    })) }
    const seeded = await api((surface, identity, reference, annotation) => {
      const request = { ...identity, operationId: crypto.randomUUID(), expectedAnnotationDocument: reference, annotation }
      return surface === 'chat' ? window.videoTool.saveChatVideoAnnotationTarget(request)
        : window.videoTool.saveCanvasVideoAnnotationTarget(request)
    }, surface, surface === 'chat' ? { workspaceItemId: owners.chat.id, source }
      : { workflowId: owners.workflowId, nodeId: targetNodeId, source }, reference, annotation)
    const image = seeded.materials.find(item => item.entryId === entryId).imageAssetId
    await reloadHost(surface === 'chat' ? owners.chat.id : owners.canvas.id)
    if (surface === 'chat') await selectChatEdit()
    else await selectCanvasTarget(targetNodeId)
    const selector = await wait(() => annotationInputSelector(main, 0, entryId, '.media-composer'),
      `${surface} persisted description-only external entry`)
    const beforeCounts = counters()
    await fill(main, selector, '')
    // Blur only, without invoking generation; Main owns the resulting document write.
    const toolbar = await find(main, '.media-composer .select-menu-button')
    await pointInput(main, toolbar)
    await key(main, 'Escape')
    const current = await wait(async () => {
      const host = surface === 'chat'
        ? await api((workspaceItemId, source) => window.videoTool.readChatVideoOperationDraft({ workspaceItemId, source }),
          owners.chat.id, source)
        : await api(workspaceItemId => window.videoTool.getWorkflowForCanvasItem(workspaceItemId), owners.canvas.id)
      const ref = surface === 'chat' ? host.draft.annotationDocument
        : host.nodes.find(node => node.id === targetNodeId).data.annotationDocument
      if (!ref || ref.id === seeded.document.id) return null
      const document = await api(reference => window.videoTool.loadVideoAnnotationDocument(reference), ref)
      const entry = document.keyframes.find(item => item.entryId === entryId)
      return entry?.description === '' ? { document, ref, host } : null
    }, `${surface} clearing description persists without deleting the original frame`)
    const projection = await api(reference => window.videoTool.projectVideoAnnotationDocument(reference), current.ref)
    assert(current.document.keyframes.length === doc.keyframes.length &&
      projection.find(item => item.entryId === entryId)?.imageAssetId === image,
    'Clearing a description-only entry removed or replaced its image')
    assert(sameCounters(beforeCounts, counters()), 'Description clearing generated or uploaded')
    await capture(main, `${surface}-description-only-cleared`)
    result.boundaries.push({ surface, scenario: 'description-only-clear', entryId,
      originalImage: image, document: current.document, materials: projection })
    observe('U16', 'Passed', `${surface} actual Main external clearing preserves saved description-only entry and image`)
    observe('U28', 'Passed', `${surface} description clearing has zero generation/upload`)
    return true
  }
  // The two surfaces remain independent even if one reports an actionable failure.
  if (!config.textOnly) for (const surface of ['chat', 'canvas']) {
    try { await roundtrip(surface) }
    catch (error) {
      observe(surface === 'chat' ? 'U18' : 'U19', 'Failed', `${surface} roundtrip stopped: ${error.message}`)
      await capture(main, `${surface}-host-failure`).catch(() => {})
      const child = BrowserWindow.getAllWindows().find(window => window !== main)
      if (child && !child.isDestroyed()) { await capture(child, `${surface}-failure`).catch(() => {}); await close(child) }
      for (const id of ['U23', 'U24']) observe(id, 'Blocked', `${surface}: upstream interaction prevented final Generate`)
    }
  }
  if (!config.textOnly) for (const surface of ['chat', 'canvas']) {
    try { await emptyDescriptionSave(surface) }
    catch (error) {
      observe('U02', 'Failed', `${surface} empty-description save: ${error.message}`)
      const child = BrowserWindow.getAllWindows().find(window => window !== main)
      if (child && !child.isDestroyed()) { await capture(child, `${surface}-empty-description-failure`).catch(() => {}); await close(child) }
    }
  }
  if (!config.textOnly) for (const [name, id, run] of [
    ['chat-source-asset-input', 'U18', chatAssetInputRoundtrip],
    ['canvas-pinned-result', 'U20', canvasPinnedResultRoundtrip],
    ['canvas-existing-update', 'U19', canvasExistingUpdateRoundtrip],
    ['chat-description-only-clear', 'U16', () => descriptionOnlyClear('chat')],
    ['canvas-description-only-clear', 'U16', () => descriptionOnlyClear('canvas')],
  ]) {
    const flow = { name, status: 'Unrun' }
    result.supplementalFlows.push(flow)
    try { flow.status = await run() ? 'Passed' : 'Blocked' }
    catch (error) {
      flow.status = 'Failed'
      flow.error = error.message
      observe(id, 'Failed', `${name}: ${error.message}`)
      await capture(main, `${name}-host-failure`).catch(() => {})
      const child = BrowserWindow.getAllWindows().find(window => window !== main)
      if (child && !child.isDestroyed()) { await capture(child, `${name}-failure`).catch(() => {}); await close(child) }
      // The Chat input editor is a modal in the host, not a child window.
      if (await evaluate(main, () => Boolean(document.querySelector('.video-advanced-editor'))).catch(() => false)) {
        await key(main, 'Escape').catch(() => {})
      }
    }
  }
  await check(['U28'], 'No unexpected real renderer network', () => assert(result.network.length === 0, 'Renderer attempted external network'))
  result.finalCounters = { setup: result.setup.excludedCounters, total: counters(),
    deltaAfterSetup: { generate: counters().generate - result.setup.excludedCounters.generate,
      upload: counters().upload - result.setup.excludedCounters.upload } }
  done()
}).catch(done)
import(pathToFileURL(path.join(config.buildDirectory, 'main/index.js')).href).catch(done)
