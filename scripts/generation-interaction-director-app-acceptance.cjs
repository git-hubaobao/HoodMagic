'use strict'

// Full production Electron acceptance. Only fixture preparation and readback use
// the public preload API; all six source selections use native mouse input.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { prepareSession } = require('./text-generation-app-support/session.cjs')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const silentPcmOriginal = () => {
  const rate = 16000, seconds = 16, bytes = Buffer.alloc(44 + rate * seconds * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}
async function bounded(promise, label, timeout = 15000) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await bounded(Promise.resolve().then(read), label + ' readback', Math.min(10000, Math.max(1, end - Date.now())))
    if (value) return value
    await delay(100)
  }
  throw Error('Timeout: ' + label)
}

async function runGenerationInteractionDirectorAppAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('generation-interaction-director')
  try {
  const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
  const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  const packaged = options.packaged === true
  const packageIdentity = packaged ? { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) } : session.build
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256)
  if (packaged) session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
  const transportLog = path.join(session.output, 'transport.ndjson')
  fs.writeFileSync(session.launch.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE, JSON.stringify({ routes: [], logPath: transportLog }))
  const reportFile = path.join(session.output, 'director-adoption-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), profile: session.profile, output: session.output,
    evidenceClass: 'Full Electron App, production Main/preload/SQLite, local Director WebGL render and FFmpeg, native adoption clicks, cold restart',
    packageIdentity, packaged, realSupplierCalls: 0, cloudUploads: 0, checks: [], actions: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  let app, page, pid, identity
  const evaluate = (fn, value) => bounded(page.evaluate(fn, value), 'formal Main API')
  const graph = () => evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), identity.itemId)
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const capture = async label => { const file = path.join(session.output, label + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible', timeout: 15000 }); await locator.scrollIntoViewIfNeeded({ timeout: 5000 })
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: Boolean(element.disabled) } })
    assert.equal(hit.clear, true, 'Covered native target: ' + label); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    await page.mouse.click(hit.x, hit.y); report.actions.push({ via: 'native-mouse', label, at: new Date().toISOString() }); save()
  }
  const check = async (id, operation) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save()
    try { Object.assign(row, await bounded(Promise.resolve().then(operation), id, 180000)); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const closeApp = async () => {
    if (!app) return
    const closing = app; app = undefined
    try { await bounded(closing.close(), 'isolated App close', 12000) }
    catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } }
  }
  const launch = async () => {
    app = await bounded(electronLauncher.launch(session.launch), 'Electron launch', 60000); pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'main renderer', 60000)
    page.setDefaultTimeout(15000); await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(value => !value.isDestroyed() && value.webContents.getURL().includes('/renderer/index.html'))
      if (!window) throw Error('Main renderer native window is unavailable')
      // Capture the actual startup geometry before the acceptance viewport resize.
      const initialNativeBounds = window.getBounds(), initialContentBounds = window.getContentBounds()
      const initialMaximized = window.isMaximized(), initialFullScreen = window.isFullScreen()
      window.setSize(1680, 1080)
      return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath(),
        initialNativeBounds, initialContentBounds, initialMaximized, initialFullScreen, acceptanceNativeBounds: window.getBounds() }
    })
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); assert.equal(runtime.packaged, packaged)
    if (packaged) { assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(executable).toLowerCase()); assert.equal(hash(asar), packageIdentity.asarSha256) }
    report.runtime = runtime; report.launches = (report.launches || 0) + 1
    report.runtimeHistory = [...report.runtimeHistory || [], { launch: report.launches, ...runtime }]; save()
  }
  const dismiss = async () => { for (let i = 0; i < 10 && await page.locator('.notification-dismiss:visible').count(); i++) await click(page.locator('.notification-dismiss:visible').first(), 'dismiss notification') }
  const nativeEscape = async label => {
    const input = await bounded(app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(value => !value.isDestroyed() && value.webContents.getURL().includes('/renderer/index.html'))
      if (!window) throw Error('Native Escape main window is unavailable')
      window.focus(); window.webContents.focus()
      const events = [{ type: 'keyDown', keyCode: 'Escape' }, { type: 'keyUp', keyCode: 'Escape' }]
      for (const event of events) window.webContents.sendInputEvent(event)
      return { windowId: window.id, url: window.webContents.getURL(), focused: window.isFocused(), events }
    }), 'single native Electron Escape pair')
    report.actions.push({ via: 'Electron webContents.sendInputEvent', label, ...input, at: new Date().toISOString() }); save()
  }
  const selectTheme = async theme => {
    const current = await page.evaluate(() => document.documentElement.dataset.theme)
    if (current === theme) return
    const composer = page.locator('.storyboard-cell-composer')
    if (await composer.count()) {
      await click(composer.getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close cell before actual theme settings')
      await composer.waitFor({ state: 'detached' })
    }
    // Theme selection lives in General settings. Follow the same real entry,
    // persisted preference and close sequence as the history App acceptance.
    await click(page.locator('.app-settings-button'), 'open actual Settings for ' + theme + ' theme')
    await page.locator('.settings-modal').waitFor({ state: 'visible' })
    await click(page.locator('.settings-nav').getByRole('button', { name: /^(通用|General)$/u }), 'open actual General settings')
    const trigger = page.getByRole('button', { name: /^(选择界面主题|Select appearance theme)$/u })
    if (await trigger.getAttribute('data-value') !== theme) {
      await click(trigger, 'open actual appearance theme')
      await click(page.locator('[role="option"][data-value=' + JSON.stringify(theme) + ']'), 'choose ' + theme + ' theme')
      await page.keyboard.press('Escape')
      await page.locator('.select-menu-popover').waitFor({ state: 'detached' })
    }
    await waitFor(async () => (await evaluate(() => window.videoTool.getSettings())).appearanceTheme === theme, 'Main persisted appearance theme ' + theme)
    await delay(250)
    await click(page.locator('.settings-modal-header .modal-close-button'), 'close actual Settings after ' + theme + ' theme')
    await page.locator('.settings-modal').waitFor({ state: 'detached' })
    await waitFor(async () => await page.evaluate(value => document.documentElement.dataset.theme === value, theme), 'actual App theme ' + theme)
    ;(report.themeChanges ??= []).push({ from: current, to: theme, via: 'native Settings > General > appearance > close', persisted: true, at: new Date().toISOString() }); save()
  }
  const auditMediaButton = async (locator, label, transparent = true, keyboardTarget = locator) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const read = (target = locator) => target.evaluate(element => {
      const style = getComputedStyle(element), svg = element.querySelector('svg'), bounds = element.getBoundingClientRect()
      return { label: element.getAttribute('aria-label') || element.textContent.trim(), role: element.getAttribute('role'), gridAddress: element.getAttribute('data-grid-address'), theme: document.documentElement.dataset.theme,
        color: style.color, background: style.backgroundColor, backgroundImage: style.backgroundImage, shadow: style.boxShadow,
        textToken: style.getPropertyValue('--text-primary').trim(), focusVisible: element.matches(':focus-visible'),
        active: element.matches(':active'), hover: element.matches(':hover'), focused: element === document.activeElement,
        strokeWidth: svg ? getComputedStyle(svg).strokeWidth : null, bounds: bounds.toJSON() }
    })
    const result = { label, states: {} }
    const safeRelease = await locator.evaluate(element => {
      const modal = element.closest('[role="dialog"], [role="alertdialog"]')
      if (!modal) return { x: 24, y: 24, modal: false }
      const heading = modal.querySelector('.media-preview__heading strong, .media-preview__heading')
      if (!heading) throw Error('Media button audit requires a non-interactive heading inside its actual modal')
      const bounds = heading.getBoundingClientRect(), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2
      if (!modal.contains(document.elementFromPoint(x, y))) throw Error('Safe media audit release point is outside its actual modal')
      return { x, y, modal: true, target: heading.tagName }
    })
    result.safeRelease = safeRelease
    ;(report.mediaButtonAudits ??= []).push(result)
    await page.mouse.move(24, 24); await delay(150); result.states.default = await read()
    let bounds = await locator.boundingBox(); assert(bounds && bounds.width >= 16 && bounds.height >= 16, label + ' has no usable hit area')
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await delay(150)
    result.states.hover = await read(); assert(result.states.hover.hover, label + ' never received actual native hover')
    await page.mouse.down()
    try { result.states.pressed = await read(); assert(result.states.pressed.active, label + ' never received native pressed state') }
    finally { await page.mouse.move(safeRelease.x, safeRelease.y); await page.mouse.up(); save() }
    // Ordinary media controls return to the same button. Storyboard deliberately
    // owns keyboard navigation; Home selects this row's heading and ArrowRight
    // reaches its cell even at the last column/row. Wait for each real grid move.
    // Enter on that cell opens the same generator. Never substitute DOM focus().
    const keyboardKeys = []
    if (keyboardTarget !== locator) {
      const columnIndex = Number(await keyboardTarget.getAttribute('aria-colindex'))
      assert(Number.isInteger(columnIndex) && columnIndex > 1, 'Storyboard keyboard target has no valid column index')
      await page.keyboard.press('Home'); keyboardKeys.push('Home')
      await waitFor(async () => keyboardTarget.evaluate(element => document.activeElement?.getAttribute('role') === 'rowheader' && document.activeElement.closest('[role="row"]') === element.closest('[role="row"]')), 'native Home reached the same Storyboard row heading')
      for (let index = 2; index <= columnIndex; index++) {
        await page.keyboard.press('ArrowRight'); keyboardKeys.push('ArrowRight')
        await waitFor(async () => keyboardTarget.evaluate((element, expected) => document.activeElement?.getAttribute('aria-colindex') === String(expected) && document.activeElement.closest('[role="row"]') === element.closest('[role="row"]'), index), 'native ArrowRight reached Storyboard column ' + index)
      }
    } else {
      await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); keyboardKeys.push('Tab', 'Shift+Tab')
    }
    await delay(150); result.keyboardNavigation = { via: 'native-keyboard', keys: keyboardKeys }
    result.states.focus = await read()
    result.keyboardFocus = await read(keyboardTarget)
    save()
    assert(result.keyboardFocus.focused && result.keyboardFocus.focusVisible, label + ' cannot receive native keyboard focus at its owning control')
    for (const [name, state] of Object.entries(result.states)) {
      assert(state.color && state.color !== 'rgba(0, 0, 0, 0)', label + ' lost foreground in ' + name)
      if (transparent) {
        assert(['transparent', 'rgba(0, 0, 0, 0)'].includes(state.background), label + ' has a preselected background in ' + name + ': ' + state.background)
        assert.equal(state.backgroundImage, 'none', label + ' has a filled background image in ' + name)
      }
    }
    report.actions.push({ via: 'native-mouse-and-keyboard', keys: keyboardKeys, label: 'media button default/hover/pressed/focus: ' + label }); save()
    return result
  }
  const fit = async () => { await page.keyboard.press('Escape'); await dismiss(); await click(page.getByRole('button', { name: 'Fit View', exact: true }), 'fit Canvas'); await delay(200) }
  const showCanvas = async () => { await click(page.getByRole('button', { name: '工作台', exact: true }), 'open Canvas'); await node(identity.nodes[0].id).waitFor(); await fit() }
  const canvasAsset = async (target, job) => waitFor(async () => {
    const current = await graph(), adopted = current.nodes.find(value => value.id === target.id)
    const assetId = adopted?.data.assetId ?? adopted?.data.sourceAsset?.assetId
    if (!assetId) return undefined
    const projected = await evaluate(id => window.videoTool.getAsset(id), assetId)
    assert.equal(projected.localFilePath, undefined); assert.equal(projected.contentHash, undefined)
    const asset = JSON.parse(fs.readFileSync(path.join(session.profile, 'video-tool/data.json'), 'utf8')).assetCache.items.find(value => value.id === assetId)
    assert(asset, 'Main-persisted original registration absent')
    assert.equal(asset.directorExportId, job.id); assert.equal(asset.contentHash, job.videoSha256); assert.equal(asset.assetType.toLowerCase(), job.kind)
    const localRelativePath = path.relative(path.join(session.profile, 'video-tool/local-assets'), asset.localFilePath)
    assert.match(localRelativePath, /^[^/\\]+\.(png|mp4)$/u, 'Adoption must use the verified flat Main-owned original')
    assert.equal(hash(asset.localFilePath), job.videoSha256)
    return { nodeId: adopted.id, nodeType: adopted.type, kind: job.kind, assetId, directorExportId: asset.directorExportId, sha256: asset.contentHash, localRelativePath }
  }, 'adopted registered Director original')
  const previewLoaded = async target => waitFor(async () => node(target.id).evaluate(element => {
    const image = element.querySelector('img'), video = element.querySelector('video')
    return image?.naturalWidth > 0 || video?.videoWidth > 0
  }), 'real node preview decoded')
  const chooseCanvas = async (target, job, entrance) => {
    await fit()
    await click(node(target.id).locator('.workflow-generator-preview'), 'select ' + target.label + ' preview')
    const trigger = page.locator('.canvas-node-top-tools[data-node-id=' + JSON.stringify(target.id) + '] .workflow-node-upload-trigger').first()
    await click(trigger, 'open ' + entrance + ' upload ' + job.kind)
    await click(page.locator('.workflow-node-upload-menu').getByRole('button', { name: entrance === 'director' ? job.kind === 'image' ? '导演台关键帧' : '导演台运镜' : '素材库', exact: true }), 'choose ' + entrance + ' source')
    const surface = entrance === 'director' ? page.locator('.asset-selection-drawer') : page.locator('.canvas-asset-drawer[data-asset-picker-mode="binding"]')
    await surface.waitFor()
    const selector = entrance === 'director' ? '[data-selection-id=' + JSON.stringify(job.id) + ']' : '[data-selection-id=' + JSON.stringify(identity.placements[job.kind]) + ']'
    await click(surface.locator(selector), 'adopt actual ' + job.kind + ' through ' + entrance)
    const adopted = await canvasAsset(target, job); await previewLoaded(target); await capture('canvas-' + entrance + '-' + job.kind)
    return adopted
  }
  const storyboardPreview = async (target, job) => waitFor(async () => {
    const previews = await evaluate(address => window.videoTool.getStoryboardCellPreviews(address), target)
    if (!previews.length) return undefined
    assert.equal(previews.length, 1); assert.equal(previews[0].source.contentId, job.contentId); assert.equal(previews[0].source.availability, 'available'); assert.equal(previews[0].source.mediaKind, job.kind)
    return previews
  }, 'Storyboard original identity')
  const chooseStoryboard = async (target, job, source) => {
    await page.keyboard.press('Escape'); await dismiss()
    const cell = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
    await click(await cell.locator('.storyboard-media-cell').count() ? cell.locator('.storyboard-media-cell') : cell, 'open Storyboard ' + job.kind + ' cell')
    await click(page.getByRole('button', { name: '上传到单元格', exact: true }), 'open cell upload menu')
    await click(page.locator('.storyboard-menu').getByRole('button', { name: source === 'director' ? '导演台运镜视频' : '素材库', exact: true }), 'choose Storyboard source')
    const picker = page.locator('.storyboard-reference-drawer'); await picker.waitFor()
    await click(picker.locator('[data-selection-id=' + JSON.stringify(source === 'director' ? job.id : identity.placements[job.kind]) + ']'), 'adopt Storyboard actual ' + job.kind)
    const previews = await storyboardPreview(target, job)
    await waitFor(async () => cell.evaluate(element => { const image = element.querySelector('img'), video = element.querySelector('video'); return image?.naturalWidth > 0 || video?.videoWidth > 0 }), 'Storyboard preview decoded')
    await capture('storyboard-' + job.kind); await page.keyboard.press('Escape')
    return previews
  }
  try {
    save(); await launch()
    await check('real-local-director-render-fixture', async () => {
      const scene = await evaluate(async () => {
        const api = window.videoTool
        let value = await api.createDirectorScene({ operationId: crypto.randomUUID(), title: 'Local Director adoption acceptance' })
        const content = { ...value.content, timeline: { fps: 24, frameCount: 96 },
          shots: value.content.shots.map(shot => ({ ...shot, firstFrame: 0, lastFrame: 95 })),
          cameras: value.content.cameras.map(camera => ({ ...camera, keyframes: camera.keyframes.map((key, index) => ({ ...key, frame: index ? 95 : 0 })) })) }
        return api.saveDirectorScene({ operationId: crypto.randomUUID(), sceneId: value.id, expectedRevision: value.revision, content })
      })
      identity = { sceneId: scene.id, jobs: {}, placements: {}, nodes: [] }
      for (const kind of ['image', 'video']) {
        const submitted = await evaluate(async ({ scene, kind }) => window.videoTool.startDirectorExport({ operationId: crypto.randomUUID(), sceneId: scene.id,
          expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind, ...(kind === 'image' ? { imageFrame: 0 } : {}) }), { scene, kind })
        identity.jobs[kind] = await waitFor(async () => {
          const job = await evaluate(id => window.videoTool.getDirectorExport(id), submitted.id)
          if (['failed', 'cancelled', 'interrupted'].includes(job.state)) throw Error('Real local Director export failed: ' + JSON.stringify(job))
          return job.state === 'completed' ? job : undefined
        }, 'real local ' + kind + ' export completed', 120000)
        assert.match(identity.jobs[kind].videoSha256, /^[a-f0-9]{64}$/u)
      }
      const staged = await evaluate(async jobs => {
        const api = window.videoTool, title = 'Director adoption three entrances'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.kind === 'canvas' && value.title === title)
        let graph = await api.getWorkflowForCanvasItem(item.id)
        const nodes = ['director-image', 'director-video', 'library-image', 'library-video'].map((label, index) => ({ id: label,
          type: label.endsWith('image') ? 'image_generation' : 'video_generation', position: { x: 80 + index % 2 * 540, y: 80 + Math.floor(index / 2) * 500 },
          data: label.endsWith('image') ? { label, prompt: 'Retained draft ' + label, modelConfigId: '', providerProfileId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 }
            : { label, prompt: 'Retained draft ' + label, modelConfigId: '', generationMode: 'text_only', ratio: '16:9', resolution: '720p', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }))
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes }] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        graph = await api.getWorkflowForCanvasItem(item.id)
        await api.setActiveWorkspaceItem(item.id)
        const book = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Director Storyboard adoption acceptance' })
        const imageColumn = book.columns.find(column => column.kind === 'image' && column.binding.kind === 'reference' && column.binding.role === 'reference_image')
        const motionColumn = book.columns.find(column => column.kind === 'motion')
        const cell = column => { const value = book.cells.find(value => value.rowId === book.rows[0].rowId && value.columnId === column.columnId); return { bookId: value.bookId, rowId: value.rowId, columnId: value.columnId, cellId: value.cellId } }
        await api.saveStoryboardViewPreferences({ bookId: book.book.bookId, hostId: 'storyboard-main', preferences: {
          columns: book.columns.map(column => ({ columnId: column.columnId, width: 280, hidden: ![imageColumn.columnId, motionColumn.columnId].includes(column.columnId) })), rowHeight: 'media', rowHeights: {}, search: '', sort: 'manual' } })
        const library = await api.listWorkbenchLibrary({ scope: { kind: 'local' }, recursive: true, limit: 100 })
        const placements = {}
        for (const kind of ['image', 'video']) { const found = library.items.find(value => value.entry.id === jobs[kind].entryId); if (!found) throw Error('Director export library registration absent'); placements[kind] = found.placement.id }
        return { itemId: item.id, canvasTitle: title, workflowId: graph.id, nodes: graph.nodes.filter(node => nodes.some(value => value.data.label === node.data.label)).map(node => ({ id: node.id, label: node.data.label })),
          bookId: book.book.bookId, bookTitle: book.book.title, imageTarget: cell(imageColumn), motionTarget: cell(motionColumn), placements }
      }, identity.jobs)
      Object.assign(identity, staged); report.identity = identity; await page.reload(); await page.locator('.app-settings-button').waitFor(); await showCanvas()
      return { sceneId: scene.id, exports: identity.jobs, preparation: 'Public production API, no stubbed render/original/library service' }
    })
    await check('native-node-director-menu-image-video', async () => {
      const adopted = []
      for (const kind of ['image', 'video']) adopted.push(await chooseCanvas(identity.nodes.find(node => node.label === 'director-' + kind), identity.jobs[kind], 'director'))
      report.directorMenu = adopted; return { adopted }
    })
    await check('native-right-drawer-image-video', async () => {
      const adopted = []
      for (const kind of ['image', 'video']) adopted.push(await chooseCanvas(identity.nodes.find(node => node.label === 'library-' + kind), identity.jobs[kind], 'library'))
      report.drawer = adopted; return { adopted }
    })
    await check('native-real-video-hover-manual-controls-and-audio-coexistence', async () => {
      await page.keyboard.press('Escape'); await page.mouse.move(24, 24)
      const audioFile = path.join(session.temporary, 'manual-playback-silence.wav')
      fs.writeFileSync(audioFile, silentPcmOriginal())
      await app.evaluate(({ dialog }, filePath) => {
        const original = dialog.showOpenDialog
        dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [filePath] } }
      }, audioFile)
      const imported = await evaluate(() => window.videoTool.importLocalAssets({ assetType: 'Audio', allowMultiple: false }))
      assert.equal(imported.cancelled, false); assert.equal(imported.items.length, 1)
      const playback = await evaluate(async ({ videoAssetId, audioAsset }) => {
        const api = window.videoTool, title = 'Real native video and audio playback'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.kind === 'canvas' && value.title === title)
        let graph = await api.getWorkflowForCanvasItem(item.id)
        const videoAsset = await api.getAsset(videoAssetId)
        const media = (id, type, x, asset, y = 100) => ({ id, type, position: { x, y }, data: {
          assetId: asset.id, name: id, assetUrl: asset.assetUrl ?? asset.url, namespace: 'hoodmagic', status: 'Active',
          ...(asset.width ? { width: asset.width, height: asset.height } : {}) } })
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
          operations: [{ type: 'add_nodes', nodes: [media('hover-real-video', 'video_asset', 100, videoAsset), media('manual-real-audio', 'audio_asset', 760, audioAsset),
            media('hover-second-video', 'video_asset', 100, videoAsset, 500), { id: 'hover-gesture-target', type: 'video_generation', position: { x: 760, y: 500 },
              data: { label: 'hover-gesture-target', prompt: 'Gesture-only fixture, never submitted', modelConfigId: '', generationMode: 'reference', ratio: '16:9', resolution: '720p',
                duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }] }] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        graph = await api.getWorkflowForCanvasItem(item.id); await api.setActiveWorkspaceItem(item.id)
        return { itemId: item.id, videoId: graph.nodes.find(node => node.data.name === 'hover-real-video').id,
          audioId: graph.nodes.find(node => node.data.name === 'manual-real-audio').id, videoAssetId, audioAssetId: audioAsset.id,
          secondVideoId: graph.nodes.find(node => node.data.name === 'hover-second-video').id, targetId: graph.nodes.find(node => node.data.label === 'hover-gesture-target').id }
      }, { videoAssetId: report.directorMenu.find(value => value.kind === 'video').assetId, audioAsset: imported.items[0] })
      await page.reload(); await page.locator('.app-settings-button').waitFor()
      await click(page.getByRole('button', { name: '工作台', exact: true }), 'open native playback Canvas'); await fit(); await page.mouse.move(24, 24)
      const video = node(playback.videoId).locator('video'), audio = node(playback.audioId).locator('audio')
      const state = element => element.evaluate(media => ({ paused: media.paused, muted: media.muted, currentTime: media.currentTime,
        duration: media.duration, readyState: media.readyState, videoWidth: media.videoWidth ?? 0, nativeControls: media.controls }))
      const moveTo = async id => {
        const rect = await node(id).boundingBox(); assert(rect, 'Actual media node must be visible')
        await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
        report.actions.push({ via: 'native-mouse-move', label: 'enter ' + id })
      }
      await waitFor(async () => { const v = await state(video), a = await state(audio); return v.readyState >= 2 && v.videoWidth === 1280 && a.readyState >= 1 }, 'real original video and audio decoded')
      const initial = { video: await state(video), audio: await state(audio) }
      assert.equal(initial.video.muted, true); assert.equal(initial.video.paused, true); assert.equal(initial.audio.paused, true)
      assert.equal(initial.video.nativeControls, false); assert(initial.video.duration >= 3.9)
      await moveTo(playback.videoId)
      await waitFor(async () => { const value = await state(video); return !value.paused && value.muted && value.currentTime > .12 }, 'native hover advances the actual muted decoder')
      await moveTo(playback.audioId)
      await waitFor(async () => (await state(video)).paused, 'native leave pauses actual video')
      const left = await state(video); await delay(180)
      assert(Math.abs((await state(video)).currentTime - left.currentTime) < .08); assert.equal((await state(audio)).paused, true, 'Audio hover must remain manual')
      await moveTo(playback.videoId)
      await waitFor(async () => { const value = await state(video); return !value.paused && value.muted && value.currentTime > left.currentTime + .05 }, 'native re-entry resumes retained video time')
      const controls = node(playback.videoId).locator('.canvas-node-video-player')
      await click(controls.locator('[data-canvas-video-control="play-pause"]'), 'manually pause within the current video hover')
      await waitFor(async () => (await state(video)).paused, 'manual pause reached actual decoder')
      const manual = await state(video); await moveTo(playback.videoId); await delay(220)
      assert.equal((await state(video)).paused, true); assert(Math.abs((await state(video)).currentTime - manual.currentTime) < .08)
      await click(controls.locator('[data-canvas-video-control="seek"]'), 'native video timeline seek')
      await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight')
      await waitFor(async () => { const value = await state(video); return value.paused && value.currentTime > .01 && value.currentTime < .2 }, 'native keyboard seek writes actual paused video time')
      const seeked = await state(video)
      await click(controls.locator('[data-canvas-video-control="mute"]'), 'native unmute control')
      assert.equal((await state(video)).muted, false)
      await click(controls.locator('[data-canvas-video-control="mute"]'), 'native mute control')
      assert.equal((await state(video)).muted, true)
      await moveTo(playback.audioId); await moveTo(playback.videoId)
      await waitFor(async () => { const value = await state(video); return !value.paused && value.muted && value.currentTime > seeked.currentTime + .05 }, 'leaving and re-entering clears only this-hover manual pause')
      await moveTo(playback.audioId)
      await click(node(playback.audioId).locator('.compact-audio-player__play'), 'manually play actual local PCM original')
      await waitFor(async () => { const value = await state(audio); return !value.paused && value.currentTime > .12 }, 'manual audio advances its actual decoder')
      const audioBeforeHover = await state(audio)
      await moveTo(playback.videoId)
      await waitFor(async () => { const value = await state(video); return !value.paused && value.muted }, 'silent video hover while audio is playing')
      await delay(220)
      const concurrent = { video: await state(video), audio: await state(audio) }
      assert.equal(concurrent.audio.paused, false); assert(concurrent.audio.currentTime > audioBeforeHover.currentTime + .1)
      assert.equal(concurrent.video.muted, true); await capture('native-real-video-audio-concurrent-playback')
      await page.mouse.move(24, 24); await waitFor(async () => (await state(video)).paused, 'video pauses after concurrent hover leaves')
      assert.equal((await state(audio)).paused, false)
      await click(node(playback.audioId).locator('.compact-audio-player__play'), 'manually stop audio after coexistence test')
      await waitFor(async () => (await state(audio)).paused, 'manual audio pause reached actual decoder')
      const secondVideo = node(playback.secondVideoId).locator('video'), gestureStates = []
      const readPlaybackGraph = () => evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), playback.itemId)
      const retainStopped = async label => {
        await waitFor(async () => (await state(video)).paused && (await state(secondVideo)).paused, label + ' stopped both actual decoders', 3000)
        const before = { video: await state(video), second: await state(secondVideo), audio: await state(audio) }; await delay(220)
        const after = { video: await state(video), second: await state(secondVideo), audio: await state(audio) }
        assert(after.video.paused && after.second.paused && after.audio.paused, label + ' unexpectedly restored playback')
        assert(Math.abs(before.video.currentTime - after.video.currentTime) < .08 && Math.abs(before.second.currentTime - after.second.currentTime) < .08, label + ' lost paused decoder time')
        gestureStates.push({ label, before, after }); report.mediaGestureStates = gestureStates; save()
      }
      await moveTo(playback.secondVideoId); await waitFor(async () => (await state(secondVideo)).readyState >= 2, 'second real original decoder')
      await moveTo(playback.videoId); await waitFor(async () => !(await state(video)).paused, 'hover before actual progress drag')
      const seekBounds = await controls.locator('[data-canvas-video-control="seek"]').boundingBox(); assert(seekBounds)
      await page.mouse.move(seekBounds.x + seekBounds.width * .15, seekBounds.y + seekBounds.height / 2); await page.mouse.down()
      try {
        await page.mouse.move(seekBounds.x + seekBounds.width * .35, seekBounds.y + seekBounds.height / 2, { steps: 12 }); await delay(80)
        report.nativeSeekHeld = { ...await video.evaluate(media => ({ paused: media.paused, currentTime: media.currentTime, duration: media.duration, ended: media.ended })),
          mouseButtonHeld: true, observationDelayMs: 80, intendedTimelineFraction: .35 }; save()
        assert(report.nativeSeekHeld.paused && !report.nativeSeekHeld.ended, 'Native seek must suppress automatic hover while held, before the actual video ends: ' + JSON.stringify(report.nativeSeekHeld))
        await retainStopped('native seek drag suppresses automatic hover')
      }
      finally { await page.mouse.up() }
      identity.playback = playback; report.identity = identity
      const nativeWindowsBeforePreview = (await app.windows()).map(window => window.url()).sort()
      await moveTo(playback.videoId)
      await click(node(playback.videoId).locator('[data-media-viewer-trigger="video"]'), 'open actual Main-owned complete video preview')
      const preview = page.locator('.media-workspace-dialog .media-preview'), previewVideo = preview.locator('video')
      await preview.waitFor()
      await waitFor(async () => { const value = await state(previewVideo); return value.readyState >= 2 && value.videoWidth === 1280 }, 'complete player decodes actual Director original')
      assert.equal((await state(video)).paused, true, 'Opening complete media workspace left hover video playing')
      const completeControls = preview.locator('[data-media-workspace-video-controls]')
      assert.equal(await completeControls.locator('button').count(), 3); assert.equal(await completeControls.locator('input[type=range]').count(), 1)
      if (!(await state(previewVideo)).paused) await click(completeControls.getByRole('button', { name: '暂停视频', exact: true }), 'pause initial complete player')
      const previewInitial = await state(previewVideo)
      await click(completeControls.getByRole('button', { name: '播放视频', exact: true }), 'complete player native Play')
      await waitFor(async () => { const value = await state(previewVideo); return !value.paused && value.currentTime > previewInitial.currentTime + .1 }, 'complete native player advances')
      await click(completeControls.getByRole('button', { name: '暂停视频', exact: true }), 'complete player native Pause')
      await click(completeControls.locator('input[type=range]'), 'complete player native timeline')
      await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight')
      await waitFor(async () => { const value = await state(previewVideo); return value.paused && value.currentTime >= .04 && value.currentTime <= .15 }, 'complete player seek remains paused')
      const beforeMute = await state(previewVideo)
      await click(completeControls.locator('button[aria-pressed]'), 'complete player native mute toggle')
      assert.equal((await state(previewVideo)).muted, !beforeMute.muted)
      await click(completeControls.locator('button[aria-pressed]'), 'complete player restore mute state')
      await click(completeControls.getByRole('button', { name: '视频全屏', exact: true }), 'complete player native Fullscreen')
      const fullscreen = await waitFor(async () => page.evaluate(() => {
        const surface = document.querySelector('.media-workspace-dialog .media-preview')
        return surface && document.fullscreenElement === surface ? { exactSurface: true, bounds: surface.getBoundingClientRect().toJSON(),
          focusedInside: surface.contains(document.activeElement), videoUrl: surface.querySelector('video').currentSrc } : undefined
      }), 'native fullscreen selects actual complete preview', 10000)
      await capture('native-complete-video-player-fullscreen')
      await nativeEscape('first complete preview fullscreen Escape')
      await waitFor(async () => page.evaluate(() => !document.fullscreenElement && Boolean(document.querySelector('.media-workspace-dialog .media-preview'))), 'first Escape exits fullscreen and retains complete player')
      const complete = { initial: previewInitial, seeked: await state(previewVideo), fullscreen,
        nativeWindowsBeforePreview, nativeWindowsDuringPreview: (await app.windows()).map(window => window.url()).sort(),
        presentation: 'Main-pinned media session rendered in current complete App workspace', nativeActivation: true }
      assert.deepEqual(complete.nativeWindowsDuringPreview, nativeWindowsBeforePreview, 'Current media workspace replaced or opened a native window')
      await nativeEscape('second complete preview close Escape'); await preview.waitFor({ state: 'detached' }); await page.mouse.move(24, 24)
      const buttonStates = []
      for (const theme of ['dark', 'light']) {
        await selectTheme(theme); await moveTo(playback.videoId)
        for (const [selector, label] of [['[data-canvas-video-control="play-pause"]', 'Canvas video play/pause'], ['[data-canvas-video-control="mute"]', 'Canvas video mute'], ['[data-media-viewer-trigger="video"]', 'Canvas complete preview opener']]) {
          await moveTo(playback.videoId); buttonStates.push(await auditMediaButton(node(playback.videoId).locator(selector), label))
        }
        for (const [selector, label] of [['.compact-audio-player__play', 'Canvas audio play/pause'], ['.compact-audio-player__details button', 'Canvas audio mute']]) buttonStates.push(await auditMediaButton(node(playback.audioId).locator(selector), label))
        await moveTo(playback.videoId); await click(node(playback.videoId).locator('[data-media-viewer-trigger="video"]'), 'open complete video controls in ' + theme)
        await preview.waitFor(); await waitFor(async () => (await state(previewVideo)).readyState >= 2, 'complete player decoder in ' + theme)
        for (let index = 0; index < 3; index++) buttonStates.push(await auditMediaButton(completeControls.locator('button').nth(index), 'Complete preview transport ' + index))
        await capture('native-media-button-states-' + theme)
        await page.keyboard.press('Escape'); await preview.waitFor({ state: 'detached' })
      }
      await selectTheme('dark')
      report.completeVideoPlayer = complete; report.mediaButtonStates = buttonStates; save()
      await page.mouse.move(24, 24); await fit(); await moveTo(playback.videoId)
      await waitFor(async () => !(await state(video)).paused, 'hover before native header drag')
      const beforeDrag = (await readPlaybackGraph()).nodes.find(value => value.id === playback.videoId).position
      const header = await node(playback.videoId).locator('.workflow-node-header').boundingBox(); assert(header)
      await page.mouse.move(header.x + 10, header.y + header.height / 2); await page.mouse.down()
      try { await page.mouse.move(header.x + 90, header.y + header.height / 2 + 35, { steps: 20 }); await retainStopped('native node header drag while held') }
      finally { await page.mouse.up() }
      await waitFor(async () => { const p = (await readPlaybackGraph()).nodes.find(value => value.id === playback.videoId).position; return p.x !== beforeDrag.x || p.y !== beforeDrag.y }, 'native header drag persisted an actual node move')
      await page.mouse.move(24, 24); await retainStopped('native node drag release'); await fit()
      await moveTo(playback.videoId); await waitFor(async () => !(await state(video)).paused, 'hover before actual edge connection')
      const sourceHandle = await node(playback.videoId).locator('.react-flow__handle.source[data-handleid="reference-out"]').boundingBox(), targetHandle = await node(playback.targetId).locator('.react-flow__handle.target[data-handleid="context-in"]').boundingBox(); assert(sourceHandle && targetHandle)
      await page.mouse.move(sourceHandle.x + sourceHandle.width / 2, sourceHandle.y + sourceHandle.height / 2); await page.mouse.down()
      try { await page.mouse.move(targetHandle.x + targetHandle.width / 2, targetHandle.y + targetHandle.height / 2, { steps: 24 }); await retainStopped('native edge connection while held') }
      finally { await page.mouse.up() }
      await waitFor(async () => (await readPlaybackGraph()).edges.some(edge => edge.sourceNodeId === playback.videoId && edge.targetNodeId === playback.targetId), 'native port drag created one legal video reference edge')
      await page.mouse.move(24, 24); await retainStopped('native edge release'); await fit()
      const selection = await page.evaluate(ids => { const rects = ids.map(id => document.querySelector('.react-flow__node[data-id="' + id + '"]').getBoundingClientRect());
        return { left: Math.min(...rects.map(r => r.left)) - 30, top: Math.min(...rects.map(r => r.top)) - 30, right: Math.max(...rects.map(r => r.right)) + 25, bottom: Math.max(...rects.map(r => r.bottom)) + 25 } }, [playback.videoId, playback.secondVideoId])
      assert.match(String(await page.evaluate(p => document.elementFromPoint(p.left, p.top)?.className, selection)), /react-flow__(?:pane|selectionpane)/u)
      await page.keyboard.down('Shift'); await page.mouse.move(selection.left, selection.top); await page.mouse.down()
      try { await page.mouse.move(selection.right, selection.bottom, { steps: 24 }); await retainStopped('native Shift box-selection while held') }
      finally { await page.mouse.up().catch(() => {}); await page.keyboard.up('Shift').catch(() => {}) }
      assert(await page.locator('.react-flow__node.selected').count() >= 2, 'Native box selection did not select both video nodes')
      await page.mouse.move(24, 24); await retainStopped('native box selection release'); await page.keyboard.press('Escape'); await fit()
      const selectCanvas = async (title, itemId, label) => {
        if (!await page.locator('.workbench-task-panel:visible').count()) {
          await click(page.locator('.nav-list button[aria-controls][aria-expanded="false"]'), 'open actual Canvas task panel before ' + label)
          await page.locator('.workbench-task-panel').waitFor({ state: 'visible' })
        }
        await click(page.locator('.workspace-item-select[aria-label=' + JSON.stringify(title) + ']'), label)
        const active = await waitFor(async () => {
          const session = await evaluate(() => window.videoTool.getSessionState())
          return session.activeWorkspaceItem?.kind === 'canvas' && session.activeWorkspaceItem.id === itemId ? session.activeWorkspaceItem : undefined
        }, label + ' Main active Canvas identity')
        const workflow = await evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), itemId)
        return { active, workflowId: workflow.id }
      }
      const switchAway = async label => {
        // Node IDs are local to a workflow: both prepared canvases contain
        // video-1/video-2. Hold the actual departing decoder elements instead.
        const departing = await Promise.all([video.elementHandle(), secondVideo.elementHandle()])
        assert(departing.every(Boolean), 'Playback Canvas must expose both departing native decoders')
        try {
          const target = await selectCanvas(identity.canvasTitle, identity.itemId, label)
          await node(identity.nodes[0].id).locator('img').waitFor({ state: 'visible' })
          const departed = await waitFor(async () => {
            const values = await Promise.all(departing.map(element => element.evaluate(media => ({ connected: media.isConnected,
              paused: media.paused, currentTime: media.currentTime, src: media.getAttribute('src'), label: media.getAttribute('aria-label') }))))
            return values.every(value => !value.connected && value.paused) ? values : undefined
          }, label + ' detached and paused previous native decoders')
          assert.equal(target.workflowId, identity.workflowId)
          ;(report.nativeCanvasSwitches ??= []).push({ label, direction: 'away', fromItemId: playback.itemId, ...target, departed }); save()
        } finally { await Promise.all(departing.filter(Boolean).map(element => element.dispose())) }
      }
      const switchBack = async label => {
        const target = await selectCanvas('Real native video and audio playback', playback.itemId, label)
        await node(playback.videoId).locator('video[aria-label="hover-real-video"]').waitFor({ state: 'visible' })
        await node(playback.secondVideoId).locator('video[aria-label="hover-second-video"]').waitFor({ state: 'visible' })
        await waitFor(async () => (await state(video)).readyState >= 2 && (await state(secondVideo)).readyState >= 2, label + ' restored exact playback decoders')
        await page.mouse.move(24, 24); await retainStopped(label)
        ;(report.nativeCanvasSwitches ??= []).push({ label, direction: 'back', fromItemId: identity.itemId, ...target,
          restored: { video: await state(video), secondVideo: await state(secondVideo), audio: await state(audio) } }); save()
      }
      await moveTo(playback.videoId); await waitFor(async () => !(await state(video)).paused, 'hover before native Canvas switch')
      await switchAway('native switch to original Canvas'); await switchBack('native restore media Canvas')
      // Separate exploratory observation: native actions only, no injected
      // business events or media behavior overrides. Retain the actual states.
      const exploration = { startedAt: new Date().toISOString(), actions: [], observations: [] }, explorationStart = Date.now()
      for (let cycle = 0; Date.now() - explorationStart < 30000; cycle++) {
        for (const id of [playback.videoId, playback.secondVideoId, playback.audioId, playback.videoId, playback.audioId]) {
          await moveTo(id); await delay(90); exploration.actions.push({ cycle, action: 'native-pointer-enter', id, elapsedMs: Date.now() - explorationStart })
          exploration.observations.push({ elapsedMs: Date.now() - explorationStart, video: await state(video), secondVideo: await state(secondVideo), audio: await state(audio) })
          assert.equal((await state(audio)).paused, true, 'Exploratory hover started manual-only audio')
        }
        await moveTo(playback.videoId); await click(node(playback.videoId).locator('[data-media-viewer-trigger="video"]'), 'exploratory open preview ' + cycle)
        await preview.waitFor(); await waitFor(async () => (await state(previewVideo)).readyState >= 2, 'exploratory original preview decoded')
        await page.keyboard.press('Escape'); await preview.waitFor({ state: 'detached' })
        exploration.actions.push({ cycle, action: 'native-preview-open-Escape-close', elapsedMs: Date.now() - explorationStart })
        await switchAway('exploratory switch Canvas ' + cycle); await switchBack('exploratory restore Canvas ' + cycle)
        exploration.actions.push({ cycle, action: 'native-Canvas-switch-and-restore', elapsedMs: Date.now() - explorationStart })
      }
      exploration.durationMs = Date.now() - explorationStart; exploration.finishedAt = new Date().toISOString()
      assert(exploration.durationMs >= 30000 && exploration.observations.length >= 5)
      report.nativeMediaExploration = exploration; save(); await capture('native-media-gestures-and-exploration-complete')
      await evaluate(id => window.videoTool.setActiveWorkspaceItem(id), identity.itemId)
      await page.reload(); await page.locator('.app-settings-button').waitFor(); await showCanvas()
      return { playback, originalAudioSha256: hash(audioFile), initial, left, manual, seeked, concurrent, complete, buttonStates, gestureStates, exploration,
        manualPauseScope: 'current hover only; leave/re-entry resumes muted at retained time', mediaBehaviorOverrides: false, supplierCalls: 0 }
    })
    await check('native-storyboard-library-image-director-video', async () => {
      await page.keyboard.press('Escape'); await dismiss(); await click(page.locator('.sidebar').getByRole('button', { name: '分镜本', exact: true }), 'open Storyboard catalog')
      await click(page.locator('.storyboard-book-open').filter({ hasText: identity.bookTitle }), 'open prepared Storyboard')
      const image = await chooseStoryboard(identity.imageTarget, identity.jobs.image, 'library')
      const video = await chooseStoryboard(identity.motionTarget, identity.jobs.video, 'director')
      const storyboardButtonStates = []; report.storyboardButtonStates = storyboardButtonStates
      for (const theme of ['dark', 'light']) {
        await selectTheme(theme)
        for (const [target, kind] of [[identity.imageTarget, 'image'], [identity.motionTarget, 'video']]) {
          const cell = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
          const button = cell.locator('button.composer-material__preview').first()
          assert.match(await button.getAttribute('aria-label'), /^(打开生成提示词：|Open generation prompt for )/u)
          const states = await auditMediaButton(button, 'Storyboard ' + kind + ' generation opener', true, cell)
          storyboardButtonStates.push(states)
          assert.equal(states.keyboardFocus.role, 'gridcell'); assert.equal(states.keyboardFocus.gridAddress, target.cellId)
          assert.equal(await cell.getAttribute('aria-selected'), 'true')
          const document = await evaluate(id => window.videoTool.getStoryboardBook(id), target.bookId)
          const column = document.columns.find(value => value.columnId === target.columnId)
          assert(column, 'Storyboard keyboard target column is absent')
          await page.keyboard.press('Enter')
          const composer = page.locator('.storyboard-cell-composer'); await composer.waitFor({ state: 'visible' })
          assert.equal(await composer.locator(':scope > header strong').innerText(), column.title)
          assert.equal(await cell.getAttribute('aria-selected'), 'true')
          states.keyboardGeneration = { via: 'native-keyboard', keys: [...states.keyboardNavigation.keys, 'Enter'], cellId: target.cellId, columnTitle: column.title }
          await click(composer.getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close keyboard-opened ' + kind + ' generation panel')
          await composer.waitFor({ state: 'detached' })
          const originals = await storyboardPreview(target, identity.jobs[kind])
          await button.scrollIntoViewIfNeeded()
          const hit = await button.evaluate(element => { const bounds = element.getBoundingClientRect(), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
            return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')) } })
          assert.equal(hit.clear, true, 'Original preview double-click target is covered'); assert.equal(hit.inert, false)
          await page.mouse.dblclick(hit.x, hit.y)
          const preview = page.locator('.storyboard-reference-preview'); await preview.waitFor({ state: 'visible' })
          assert.equal(await preview.locator('h3').innerText(), originals[0].source.name)
          const media = preview.locator(kind === 'image' ? 'img' : 'video')
          await waitFor(async () => media.evaluate(element => element instanceof HTMLImageElement ? element.naturalWidth > 0 : element.readyState >= 2 && element.videoWidth > 0), 'Storyboard ' + kind + ' original modal decoded')
          assert.equal(await media.getAttribute('src'), originals[0].source.previewUrl)
          const closePreview = preview.getByRole('button', { name: /^(关闭|Close)$/u })
          let closeFocus, tabs = 0
          // Browser video controls participate in the modal's native Tab order.
          // Traverse that order; retain the actual keyboard-focused close button.
          do {
            await page.keyboard.press('Tab'); await delay(30); tabs++
            closeFocus = await closePreview.evaluate(element => ({ focused: document.activeElement === element, focusVisible: element.matches(':focus-visible') }))
          } while ((!closeFocus.focused || !closeFocus.focusVisible) && tabs < 20)
          assert(closeFocus.focused && closeFocus.focusVisible, 'Storyboard original modal close action is not keyboard reachable')
          states.originalPreview = { via: 'native double-click', cellId: target.cellId, contentId: originals[0].source.contentId, kind, decoded: true, nativeKeyboardClose: { tabs, ...closeFocus } }
          save(); await capture('native-storyboard-original-preview-' + kind + '-' + theme)
          await page.keyboard.press('Enter'); await preview.waitFor({ state: 'detached' })
          // A double-click's first click can also open the generation popover.
          // Close it through the real control before auditing the next cell.
          if (await composer.count()) {
            await click(composer.getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close retained generation panel after original ' + kind + ' preview')
            await composer.waitFor({ state: 'detached' })
          }
          report.actions.push({ via: 'native-keyboard-and-double-click', label: 'Storyboard ' + kind + ' generation and original preview are distinct actions', cellId: target.cellId, theme }); save()
        }
        await capture('native-storyboard-media-button-states-' + theme)
      }
      await selectTheme('dark'); report.storyboardButtonStates = storyboardButtonStates
      return { image, video, storyboardButtonStates }
    })
    await check('native-connected-node-and-edge-multidelete-toolbar-keyboard-undo-redo', async () => {
      await page.keyboard.press('Escape')
      const deletion = await evaluate(async assetId => {
        const api = window.videoTool, title = 'Connected multi-delete acceptance'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.kind === 'canvas' && value.title === title)
        let graph = await api.getWorkflowForCanvasItem(item.id)
        const asset = await api.getAsset(assetId)
        const source = (id, x) => ({ id, type: 'image_asset', position: { x, y: 60 }, data: {
          assetId, name: id, assetUrl: asset.assetUrl ?? asset.url, namespace: 'hoodmagic', status: 'Active' } })
        const target = (id, x) => ({ id, type: 'video_generation', position: { x, y: 460 }, data: {
          label: id, prompt: 'Must survive exact undo', modelConfigId: '', generationMode: 'reference', ratio: '16:9', resolution: '720p', duration: 5,
          generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } })
        let receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
          operations: [{ type: 'add_nodes', nodes: [source('delete-source', 80), target('delete-target', 80), source('keep-source', 800), target('keep-target', 800)] }] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        graph = await api.getWorkflowForCanvasItem(item.id)
        const find = label => graph.nodes.find(node => node.data.label === label || node.data.name === label).id
        const selectedIds = [find('delete-source'), find('delete-target')], keptIds = [find('keep-source'), find('keep-target')]
        const groupId = 'native-connected-delete-group'
        receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [
          { type: 'replace_nodes', nodes: graph.nodes.filter(node => selectedIds.includes(node.id)).map(node => ({ ...node, groupId })) },
          { type: 'replace_groups', groups: [{ id: groupId, name: 'Delete this complete group' }] },
          { type: 'connect_edges', edges: [selectedIds, keptIds].map((ids, index) => ({ id: 'native-delete-edge-' + index, sourceNodeId: ids[0], sourceHandle: 'image',
            targetNodeId: ids[1], targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: ids[0], assetId } })) },
        ] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        await api.setActiveWorkspaceItem(item.id)
        return { itemId: item.id, selectedIds, keptIds, assetId, groupId }
      }, report.directorMenu[0].assetId)
      const read = () => evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), deletion.itemId)
      const comparable = document => ({ nodes: document.nodes, edges: document.edges, groups: document.groups ?? [], archivedEdges: document.archivedEdges ?? [] })
      await page.reload(); await page.locator('.app-settings-button').waitFor(); await click(page.getByRole('button', { name: '工作台', exact: true }), 'open deletion Canvas'); await fit()
      const before = await read(), expected = { nodes: before.nodes.filter(value => deletion.keptIds.includes(value.id)), edges: before.edges.filter(value => deletion.keptIds.includes(value.sourceNodeId) && deletion.keptIds.includes(value.targetNodeId)), groups: [], archivedEdges: [] }
      const expectedSelectedEdges = before.edges.filter(edge => deletion.selectedIds.includes(edge.sourceNodeId) && deletion.selectedIds.includes(edge.targetNodeId)).map(edge => edge.id).sort()
      const select = async method => {
        await fit()
        for (const id of deletion.selectedIds) await node(id).waitFor({ state: 'visible' })
        const bounds = await page.evaluate(ids => {
          const rects = ids.map(id => document.querySelector('.react-flow__node[data-id="' + id + '"]').getBoundingClientRect())
          return { left: Math.min(...rects.map(r => r.left)) - 45, top: Math.min(...rects.map(r => r.top)) - 55,
            right: Math.max(...rects.map(r => r.right)) + 40, bottom: Math.max(...rects.map(r => r.bottom)) + 35 }
        }, deletion.selectedIds)
        const startHit = await page.evaluate(({ left, top }) => document.elementFromPoint(left, top)?.className, bounds)
        assert.match(String(startHit), /react-flow__(?:pane|selectionpane)/u, 'Native box selection must begin on the actual blank Canvas pane')
        await page.keyboard.down('Shift')
        try {
          await page.mouse.move(bounds.left, bounds.top); await page.mouse.down()
          await page.mouse.move(bounds.right, bounds.bottom, { steps: 24 })
        } finally { await page.mouse.up().catch(() => {}); await page.keyboard.up('Shift').catch(() => {}) }
        await waitFor(async () => await page.locator('.react-flow__node.selected').count() === 2 && await page.locator('.react-flow__edge.selected').count() >= 1, 'nodes and their incident edge selected together')
        const selected = await page.locator('.react-flow__node.selected').evaluateAll(elements => elements.map(element => element.dataset.id).sort())
        const selectedEdges = await page.locator('.react-flow__edge.selected').evaluateAll(elements => elements.map(element => element.dataset.id).sort())
        assert.deepEqual(selected, [...deletion.selectedIds].sort()); assert.deepEqual(selectedEdges, expectedSelectedEdges)
        report.actions.push({ via: 'native-Shift-mouse-drag', label: method + ' simultaneous node and incident edge selection', bounds, selected, selectedEdges })
        await capture('native-node-edge-selection-' + method)
      }
      for (const method of ['toolbar', 'Delete', 'Backspace']) {
        await select(method)
        const beforeDelete = await read()
        if (method === 'toolbar') await click(page.locator('.canvas-multi-selection-toolbar').getByRole('button', { name: '删除所选节点', exact: true }), 'delete connected selection through toolbar')
        else { await page.keyboard.press(method); report.actions.push({ via: 'native-keyboard', label: method + ' connected node-and-edge selection' }) }
        const deleted = await waitFor(async () => { const value = await read(); return value.nodes.length === 2 ? value : undefined }, 'single transaction removed only selected group and incident edge')
        assert.deepEqual(comparable(deleted), expected)
        const receipt = deleted.appliedCanvasCommands.at(-1)
        assert.equal(deleted.revision, beforeDelete.revision + 1, 'One native deletion must commit one graph revision')
        assert.equal(receipt.graphRevision, deleted.revision)
        assert(deletion.selectedIds.every(id => receipt.changedNodeIds.includes(id)))
        await click(page.locator('.canvas-toolbar button[aria-label^="撤销"]'), 'undo connected ' + method)
        await waitFor(async () => JSON.stringify(comparable(await read())) === JSON.stringify(comparable(before)), 'one undo restored nodes edges group order and source')
        await click(page.locator('.canvas-toolbar button[aria-label^="重做"]'), 'redo connected ' + method)
        await waitFor(async () => JSON.stringify(comparable(await read())) === JSON.stringify(expected), 'one redo restored exact deletion')
        if (method !== 'Backspace') { await click(page.locator('.canvas-toolbar button[aria-label^="撤销"]'), 'restore fixture for next native deletion'); await waitFor(async () => (await read()).nodes.length === 4, 'fixture restored') }
      }
      const publicAsset = await evaluate(id => window.videoTool.getAsset(id), deletion.assetId)
      assert.equal(publicAsset.directorExportId, identity.jobs.image.id)
      await page.keyboard.press('Control+s'); await capture('native-multidelete-keeps-unselected-shared-original')
      identity.deletion = { ...deletion, expected }; report.identity = identity
      await evaluate(id => window.videoTool.setActiveWorkspaceItem(id), identity.itemId)
      return { methods: ['toolbar', 'Delete', 'Backspace'], selectedIncidentEdges: true, exactUndoRedo: true, preservedSharedOriginal: deletion.assetId, persistedRemainingGraph: expected }
    })
    await check('cold-restart-identities-and-real-previews', async () => {
      await page.keyboard.press('Escape'); await page.keyboard.press('Control+s'); await closeApp(); await launch()
      for (const adopted of [...report.directorMenu, ...report.drawer]) {
        const target = identity.nodes.find(node => node.id === adopted.nodeId)
        assert.deepEqual(await canvasAsset(target, identity.jobs[adopted.kind]), adopted)
      }
      const image = await storyboardPreview(identity.imageTarget, identity.jobs.image), video = await storyboardPreview(identity.motionTarget, identity.jobs.video)
      if (identity.deletion) {
        const deleted = await evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), identity.deletion.itemId)
        assert.deepEqual({ nodes: deleted.nodes, edges: deleted.edges, groups: deleted.groups ?? [], archivedEdges: deleted.archivedEdges ?? [] }, identity.deletion.expected)
        assert.equal((await evaluate(id => window.videoTool.getAsset(id), identity.deletion.assetId)).directorExportId, identity.jobs.image.id)
      }
      await showCanvas()
      for (const target of identity.nodes) await previewLoaded(target)
      await capture('cold-restart-canvas-originals')
      return { retainedCanvasOriginals: 4, retainedStoryboardOriginals: 2, image, video, launches: report.launches }
    })
    const requests = fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
    assert.equal(requests.length, 0, 'Director local adoption must never call a supplier or cloud transport')
    report.requests = requests; report.status = 'Passed'; return { ...report, reportFile }
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw Object.assign(error, { reportFile }) }
  finally { await closeApp(); report.finishedAt = new Date().toISOString(); save() }
  } finally { await session.close() }
}

module.exports = { runGenerationInteractionDirectorAppAcceptance }

if (require.main === module) {
  const playwright = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runGenerationInteractionDirectorAppAcceptance(require(playwright)._electron, { packaged: process.argv.includes('--packaged'),
    expectedAsarSha256: process.argv.find(value => value.startsWith('--expected-asar='))?.slice('--expected-asar='.length) })
    .then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 },
      error => { process.stderr.write(JSON.stringify({ error: String(error.stack || error), reportFile: error.reportFile }) + '\n'); process.exitCode = 1 })
}
