'use strict'
// Optional scenario for the parent's production Main/Preload application driver.
// No API, protocol, service or supplier response is mocked. Only owned native
// picker results come from the driver's queue. Input uses physical mouse events.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { app, net } = require('electron')
const sharp = require('sharp')

module.exports = async ({ window, config, openFiles, saveFiles, emit, capture }) => {
  const within = (root, value) => {
    const relative = path.relative(path.resolve(root), path.resolve(value))
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
  }
  assert.equal(app.getPath('userData'), config.profile, 'Refuse to smoke-test a normal user profile')
  assert.ok(within(config.temporary, config.profile) && within(config.projectRoot, config.temporary))
  const fixtureRoot = path.join(config.temporary, 'library-smoke-inputs')
  assert.ok(within(config.temporary, fixtureRoot))
  fs.mkdirSync(fixtureRoot, { recursive: true })
  const originalImage = path.join(fixtureRoot, 'Native original image.png')
  const originalVideo = path.join(fixtureRoot, 'Native original movie.mp4')
  const opaqueFile = path.join(fixtureRoot, 'Native opaque file.bin')
  emit('creating real PNG, MP4 and opaque local fixtures')
  await sharp({ create: { width: 900, height: 600, channels: 3, background: '#208050' } }).png().toFile(originalImage)
  fs.writeFileSync(opaqueFile, Buffer.from('Opaque original; not an executable preview.'), { flag: 'wx' })
  const transcoder = require.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe').replace(/app\.asar([\\/])/u, 'app.asar.unpacked$1')
  const encoded = spawnSync(transcoder, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=0.3', '-pix_fmt', 'yuv420p', '-n', originalVideo], { windowsHide: true, stdio: 'ignore', shell: false, timeout: 15_000 })
  assert.equal(encoded.status, 0, 'The real local movie fixture was not encoded')
  const hashes = new Map([originalImage, originalVideo, opaqueFile].map(file => [path.basename(file), createHash('sha256').update(fs.readFileSync(file)).digest('hex')]))
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const api = (name, ...args) => evaluate((name, args) => window.videoTool[name](...args), name, args)
  const paint = () => evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const wait = async (read, label, timeout = 30_000) => {
    const deadline = Date.now() + timeout
    for (;;) {
      const value = await read()
      if (value) return value
      if (Date.now() >= deadline) throw new Error(`Native library smoke timed out: ${label}`)
      await new Promise(resolve => setTimeout(resolve, 25))
    }
  }
  const query = selector => evaluate(selector => Boolean([...document.querySelectorAll(selector)].find(element => element.getClientRects().length)), selector)
  const click = async ({ selector, text, scope }) => {
    const coordinates = await wait(() => evaluate(async ({ selector, text, scope }) => {
      const root = scope ? document.querySelector(scope) : document
      if (!root) return false
      const element = selector ? root.querySelector(selector) : [...root.querySelectorAll('button')].find(element => element.textContent.trim() === text || element.getAttribute('aria-label') === text)
      if (!element || !element.getClientRects().length || element.disabled) return false
      element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const rect = element.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
      const hit = document.elementFromPoint(x, y)
      if (!(rect.width > 0 && rect.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && hit && element.contains(hit))) throw new Error(`Native pointer target clipped or covered: ${selector || text}`)
      return { x, y }
    }, { selector, text, scope }), selector || text)
    const zoom = window.webContents.getZoomFactor()
    window.webContents.focus()
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, x: Math.round(coordinates.x * zoom), y: Math.round(coordinates.y * zoom), ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
    await paint()
  }
  const resize = async (width, height, zoom) => {
    window.setContentSize(width, height); window.webContents.setZoomFactor(zoom)
    let previous = '', stableSince = Date.now()
    await wait(async () => {
      await paint()
      const state = await evaluate(() => [innerWidth, innerHeight, document.querySelector('.library-preview-dialog')?.getBoundingClientRect().toJSON()])
      if (JSON.stringify(state) !== previous) { previous = JSON.stringify(state); stableSince = Date.now() }
      return Math.abs(state[0] - width / zoom) < 2 && Math.abs(state[1] - height / zoom) < 2 && Date.now() - stableSince >= 250
    }, `native viewport settled ${width}x${height}@${zoom}`)
  }
  const checkDialog = async () => {
    const geometry = await evaluate(() => {
      const panel = document.querySelector('.library-preview-dialog'), rect = panel.getBoundingClientRect()
      const backdrop = getComputedStyle(panel.parentElement)
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, viewport: [innerWidth, innerHeight], padding: [parseFloat(backdrop.paddingLeft), parseFloat(backdrop.paddingTop)] }
    })
    // Feature CSS intentionally uses a 10px inset in the compact viewport.
    // Assert the actual inset, not a hard-coded desktop padding.
    assert.ok(geometry.padding.every(value => value >= 8))
    assert.ok(geometry.x >= geometry.padding[0] - 1 && geometry.y >= geometry.padding[1] - 1 && geometry.right <= geometry.viewport[0] - geometry.padding[0] + 1 && geometry.bottom <= geometry.viewport[1] - geometry.padding[1] + 1, `Native preview escaped viewport: ${JSON.stringify(geometry)}`)
    return geometry
  }
  emit('reading production Preload settings')
  const settings = await api('getSettings'), english = settings.interfaceLanguage === 'en'
  const copy = english ? { assets: 'Assets', import: 'Import originals', close: 'Close', export: 'Export original', refresh: 'Refresh', available: 'Original available', unsupported: 'Thumbnail preview unsupported' } : { assets: '素材库', import: '导入原件', close: '关闭', export: '导出原件', refresh: '刷新', available: '原件可用', unsupported: '暂不支持缩略预览' }
  const beforeSize = window.getContentSize(), beforeZoom = window.webContents.getZoomFactor()
  const protocolChecks = [], layoutChecks = []
  try {
    emit('opening library using native pointer input')
    await resize(1329, 781, 1)
    await click({ text: copy.assets, scope: '.nav-list' })
    await wait(() => query('.workbench-library'), 'library inside production shell')
    assert.equal(await evaluate(() => Boolean(window.videoTool && document.querySelector('.sidebar') && document.querySelector('.app-shell .app-workspace > .workspace-content') && document.querySelector('.workspace .view-stage'))), true)
    for (const file of [originalImage, originalVideo, opaqueFile]) {
      openFiles.push(file)
      await click({ text: copy.import, scope: '.library-heading-actions' })
      await wait(async () => (await api('listWorkbenchImports')).some(batch => batch.items.some(item => item.name === path.basename(file) && item.state === 'succeeded')), `real Main import ${path.basename(file)}`)
      await wait(() => query('.library-imports-panel'), 'native import progress')
      await click({ text: copy.close, scope: '.library-imports-panel' })
      await wait(() => query(`.library-card strong[title="${path.basename(file)}"]`), 'published local original')
    }
    const page = await api('listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 60, recursive: true })
    const imported = [...hashes.keys()].map(name => {
      const row = page.items.find(row => row.entry.title === name)
      assert.ok(row, `The native imported ${name} is missing from Main's page`)
      assert.equal(row.entry.availability, 'available')
      return row
    })
    for (const row of imported.filter(row => ['image', 'video'].includes(row.entry.contentKind))) {
      assert.equal(row.entry.previewState, 'ready')
      assert.match(row.entry.thumbnailUrl, /^hoodmagic-image:\/\/workbench\/[a-f0-9]{64}\.png$/u)
      // Uses the running production Main's registered protocol, not a test handler.
      const response = await net.fetch(row.entry.thumbnailUrl)
      assert.equal(response.status, 200)
      const bytes = Buffer.from(await response.arrayBuffer()), facts = await sharp(bytes).metadata()
      assert.ok(facts.width <= 320 && facts.height <= 240)
      protocolChecks.push({ kind: row.entry.contentKind, status: response.status, width: facts.width, height: facts.height, sizeBytes: bytes.byteLength })
      const selector = `[data-library-entry="${row.entry.id}"]`
      await evaluate(async selector => {
        const image = document.querySelector(`${selector} img`)
        if (!image) throw new Error('The production Renderer omitted its controlled thumbnail')
        image.scrollIntoView({ block: 'nearest' })
        await image.decode()
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('The production thumbnail failed to decode')
      }, selector)
      await click({ selector: `${selector} .library-card-preview` })
      await wait(() => query('.library-preview-dialog'), 'native original preview')
      await wait(() => query(row.entry.contentKind === 'image' ? '.library-preview-image' : '.library-preview-video'), 'real preview media')
      const geometry = await checkDialog()
      if (row.entry.contentKind === 'image') {
        const dimensions = await evaluate(async () => { const image = document.querySelector('.library-preview-image'); await image.decode(); return [image.naturalWidth, image.naturalHeight] })
        assert.deepEqual(dimensions, [900, 600], 'Original preview accidentally served the small thumbnail')
      } else {
        await wait(() => evaluate(() => { const video = document.querySelector('.library-preview-video'); return video && video.readyState >= 1 && video.videoWidth > 0 }), 'real local movie metadata')
      }
      const exported = path.join(config.output, `library-native-${row.entry.contentKind}-original${row.entry.contentKind === 'image' ? '.png' : '.mp4'}`)
      assert.ok(within(config.output, exported))
      saveFiles.push(exported)
      await click({ text: copy.export, scope: '.library-preview-dialog' })
      await wait(() => fs.existsSync(exported), 'native original export')
      await wait(() => fs.statSync(exported).size === fs.statSync(row.entry.contentKind === 'image' ? originalImage : originalVideo).size, 'complete native export')
      assert.equal(createHash('sha256').update(fs.readFileSync(exported)).digest('hex'), hashes.get(row.entry.title))
      await capture(`library-native-${row.entry.contentKind}-original-ui`)
      await click({ text: copy.close, scope: '.library-preview-dialog' })
      await wait(() => evaluate(selector => document.activeElement === document.querySelector(`${selector} .library-card-preview`), selector), 'native preview restores opener focus')
      layoutChecks.push({ kind: row.entry.contentKind, zoom: 1, geometry })
    }
    const opaque = imported.find(row => row.entry.contentKind === 'file')
    assert.equal(opaque.entry.previewState, 'unsupported')
    assert.equal(await evaluate((id, text) => document.querySelector(`[data-library-entry="${id}"]`).innerText.includes(text), opaque.entry.id, copy.unsupported), true)
    const initialThumbnailUrls = imported.map(row => row.entry.thumbnailUrl)
    await click({ text: copy.refresh, scope: '.library-toolbar' })
    await wait(() => query('.library-items[aria-busy="false"]'), 'native refresh')
    const refreshed = await api('listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 60, recursive: true })
    assert.deepEqual(imported.map(row => refreshed.items.find(next => next.entry.id === row.entry.id).entry.thumbnailUrl), initialThumbnailUrls, 'Local refresh did not reuse the cache')
    for (const zoom of [1.25, 1.5]) {
      await resize(1100, 900, zoom)
      const imageRow = imported.find(row => row.entry.contentKind === 'image'), selector = `[data-library-entry="${imageRow.entry.id}"]`
      await click({ selector: `${selector} .library-card-preview` })
      await wait(() => query('.library-preview-dialog'), `native preview ${zoom}`)
      const geometry = await checkDialog()
      await capture(`library-native-preview-${Math.round(zoom * 100)}`)
      await click({ text: copy.close, scope: '.library-preview-dialog' })
      layoutChecks.push({ kind: 'image', zoom, geometry })
    }
    await capture('library-native-real-files')
    emit('library native smoke passed: real Main imports, controlled thumbnails/poster, original exports and physical clicks')
    return { protocolChecks, layoutChecks, importedKinds: imported.map(row => row.entry.contentKind), originalExportsVerified: 2, cacheReused: true, paidRequests: 0, evidenceKind: 'production-main-preload-local-files' }
  } finally {
    window.setContentSize(...beforeSize); window.webContents.setZoomFactor(beforeZoom); await paint()
  }
}
