'use strict'

// Actual Director render/export -> Canvas -> portable project export/import ->
// native node/history preview. Main, Preload, Renderer and media are production.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const root = path.resolve(__dirname, '..'), applicationRoot = path.join(root, 'apps/video-tool')
const packaged = process.argv.includes('--packaged'), baseline = process.argv.includes('--baseline')
const materialNodes = process.argv.includes('--material-nodes')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/imported-material-preview'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/imported-material-preview/run-'))
  const output = path.join(root, materialNodes ? 'output/imported-node-materials-2026-10-14' : 'output/imported-material-preview-2026-10-14',
    `${baseline ? 'baseline' : packaged ? 'packaged' : 'development'}-${path.basename(temporary).slice(4)}`)
  fs.mkdirSync(output, { recursive: true })
  const config = { applicationRoot, temporary, output, packaged, profile: path.join(temporary, 'profile'),
    fixtureFile: path.join(temporary, 'transport.json'), requestLog: path.join(output, 'requests.ndjson') }
  fs.mkdirSync(config.profile)
  fs.writeFileSync(config.fixtureFile, JSON.stringify({ routes: [], logPath: config.requestLog }))
  const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = packaged ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe') : requireApp('electron')
  const entry = packaged ? path.join(applicationRoot, 'release/win-unpacked/resources/app.asar') : path.join(applicationRoot, 'out/main/index.js')
  const report = { status: 'Blocked', baseline, packaged, materialNodes, startedAt: new Date().toISOString(),
    buildIdentity: { executable, entry, exeSha256: hash(executable), entrySha256: hash(entry) },
    inputs: [], actions: [], captures: [], checks: [], scenarios: [],
    realSuppliers: 'Unrun', nativeSystemDpi: 'Unrun', nativeWindowsIme: 'Unrun',
    themeEvidence: 'Preview themes use production html CSS. Inline Canvas themes use native App theme menu and ReactFlow colorMode; 125% is page zoom, not system DPI' }
  const check = (name, condition, detail) => {
    report.checks.push({ name, status: condition ? 'Passed' : 'Failed', detail })
    if (!baseline && !condition) throw Error(name)
  }
  let child, driver, timer, processLog = ''
  try {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    child = cp.spawn(executable, [...(packaged ? [] : [applicationRoot]), `--user-data-dir=${config.profile}`,
      '--provider-chain-test', `--inspect=127.0.0.1:${config.port}`, '--use-angle=d3d11-warp'],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', bytes => { processLog += bytes })
    child.stderr.on('data', bytes => { processLog += bytes })
    timer = setTimeout(() => child.kill(), 300000)
    driver = await connect(config, child, report)
    const setup = await driver.evaluate(async materialNodes => {
      const api = window.videoTool
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Director preview source Canvas' })
      const canvas = (await api.getSessionState()).workspaceItems.find(item => item.title === 'Director preview source Canvas')
      const scene = await api.createDirectorScene({ operationId: crypto.randomUUID(), title: 'Imported preview scene' })
      const content = structuredClone(scene.content)
      content.timeline.frameCount = 24
      content.shots = content.shots.map(shot => ({ ...shot, firstFrame: 0, lastFrame: 23 }))
      content.cameras = content.cameras.map(camera => ({ ...camera,
        keyframes: [{ ...camera.keyframes[0], frame: 0 },
          { ...camera.keyframes[0], frame: 23, position: [
            camera.keyframes[0].position[0] + 2, camera.keyframes[0].position[1], camera.keyframes[0].position[2] - 1,
          ] }] }))
      content.objects.push({ id: crypto.randomUUID(), name: 'Box', kind: 'box', position: [1, 0.5, 0],
        quaternion: [0, 0, 0, 1], scale: [1, 1, 1], color: '#72868b', visible: true, locked: false })
      const saved = await api.saveDirectorScene({ operationId: crypto.randomUUID(), sceneId: scene.id,
        expectedRevision: scene.revision, content })
      const exports = []
      const variants = [{ kind: 'video', aspect: materialNodes ? '9:16' : '16:9' }, { kind: 'image', imageFrame: 0 },
        ...(materialNodes ? [
          { kind: 'image', imageFrame: 23, aspect: '9:16' }, { kind: 'image', trajectory: { kind: 'top' }, aspect: '1:1' },
          { kind: 'image', trajectory: { kind: 'side' } },
          { kind: 'image', trajectory: { kind: 'editor', position: [6, 5, 8], target: [0, 0, 0] } },
        ] : [])]
      for (const { aspect = '16:9', ...variant } of variants) exports.push(await api.startDirectorExport({
        operationId: crypto.randomUUID(), sceneId: saved.id, expectedRevision: saved.revision,
        shotId: saved.content.activeShotId, spec: { resolution: '720p', aspect, fps: 24 }, ...variant,
      }))
      return { canvas, sceneId: saved.id, exports, variants }
    }, materialNodes)
    const originals = []
    for (const pending of setup.exports) {
      originals.push(await driver.wait(async () => {
        const value = await driver.evaluate(id => window.videoTool.getDirectorExport(id), pending.id)
        if (['failed', 'cancelled', 'interrupted'].includes(value.state)) throw Error('Director render: ' + JSON.stringify(value))
        return value.state === 'completed' ? value : null
      }, 'actual Director ' + pending.kind + ' render/encode/publish', 90000))
    }
    report.directorExports = originals
    await driver.evaluate(async input => {
      for (const original of input.originals) {
        const graph = await window.videoTool.getWorkflowForCanvasItem(input.canvasId)
        await window.videoTool.attachDirectorExport({ operationId: crypto.randomUUID(), exportId: original.id,
          target: { kind: 'canvas', workspaceItemId: input.canvasId, expectedGraphRevision: graph.revision } })
      }
    }, { originals, canvasId: setup.canvas.id })
    const archive = path.join(temporary, 'director-originals.hoodproject')
    await driver.main(file => {
      globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    }, archive)
    const exported = await driver.evaluate(async canvasId => {
      const graph = await window.videoTool.getWorkflowForCanvasItem(canvasId)
      const request = { operationId: crypto.randomUUID(), workspaceItemId: canvasId,
        expectedRevision: graph.revision, format: 'zip' }
      const inspection = await window.videoTool.prepareCanvasProjectExport(request)
      const result = await window.videoTool.exportCanvasProject(request)
      return { inspection, result }
    }, setup.canvas.id)
    check('real-director-project-export', !exported.result.cancelled && fs.existsSync(archive) && fs.statSync(archive).size > 0, exported.inspection)
    await driver.main(file => {
      globalThis.__mediaInAppAudit.electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, archive)
    const imported = await driver.evaluate(async () => {
      const api = window.videoTool, operationId = crypto.randomUUID()
      const inspection = await api.inspectCanvasProject({ operationId, format: 'zip' })
      if (!inspection) throw Error('Real exported project inspection canceled')
      const publication = await api.publishCanvasProject({ operationId, title: 'Director project imported preview audit' })
      return { inspection, publication }
    })
    report.project = { exported: exported.inspection, archiveSha256: hash(archive), imported }
    const canvasId = imported.publication.workspaceItemId
    const graphBefore = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
    const summaries = await driver.evaluate(id => window.videoTool.listImportedCanvasResults(id), graphBefore.id)
    check('director-provenance-retained-on-project-import', summaries.filter(row => row.directorExportId).length >= 2, summaries)
    await driver.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), canvasId)
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
    await driver.wait(() => driver.evaluate(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'App reloaded')
    await driver.click('.workspace-item-select', ['Director project imported preview audit'])
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('.canvas-workbench')), 'imported Canvas visible')
    await driver.surface(1266, 813)
    for (const kind of ['video', 'image']) {
      const node = graphBefore.nodes.find(row => row.type === 'imported_result' && row.data.mediaKind === kind)
      check('actual-imported-' + kind + '-node', !!node)
      const preview = await driver.evaluate(input => window.videoTool.previewImportedCanvasResult(input.workflowId, input.reference),
        { workflowId: graphBefore.id, reference: node.data.reference })
      const original = originals.find(row => row.kind === kind)
      check('actual-' + kind + '-original-dimensions', preview.width === original.width && preview.height === original.height, preview)
      for (const source of ['node', 'history']) {
        const prefix = kind + '-' + source
        const selector = `.react-flow__node[data-id="${node.id}"]`
        if (source === 'history') {
          await driver.click(selector + ' .imported-history-trigger')
          await driver.wait(() => driver.evaluate(() => !!document.querySelector('.imported-original [data-media-viewer-trigger]')), 'history original ready')
          await driver.click(`.imported-original [data-media-viewer-trigger="${kind}"]`)
        } else await driver.click(selector + ` [data-media-viewer-trigger="${kind}"]`)
        await driver.wait(() => driver.evaluate(kind => {
          const media = document.querySelector(kind === 'video' ? '.media-preview video' : '.media-preview__image')
          return media && (kind === 'video' ? media.readyState >= 2 && media.videoWidth > 0 : media.complete && media.naturalWidth > 0)
        }, kind), prefix + ' original decoded')
        const state = await driver.evaluate(() => {
          const actions = [...document.querySelectorAll('.media-preview__actions button')].map(b => b.getAttribute('aria-label') || b.textContent.trim())
          const media = document.querySelector('.media-preview video,.media-preview__image')
          return { actions, src: media.currentSrc, width: media.videoWidth || media.naturalWidth,
            height: media.videoHeight || media.naturalHeight }
        })
        check(prefix + '-editing-hidden', !state.actions.some(label => /编辑图片|编辑视频|Edit image|Edit video/.test(label)), state.actions)
        check(prefix + '-download-close-preserved', state.actions.some(label => /下载|Download/.test(label)) &&
          state.actions.some(label => /关闭|Close/.test(label)), state.actions)
        check(prefix + '-exact-dimensions', state.width === original.width && state.height === original.height, state)
        if (!baseline) {
          if (kind === 'video') {
            await driver.click('[data-media-workspace-video-controls] button', ['播放视频', 'Play video'])
            await driver.wait(() => driver.evaluate(() => {
              const video = document.querySelector('.media-preview video')
              return !video.paused && video.currentTime > 0 && video.getVideoPlaybackQuality().totalVideoFrames >= 2
            }), prefix + ' native playback')
            await driver.click('[data-media-workspace-video-controls] button', ['暂停视频', 'Pause video'])
            check(prefix + '-play-pause', await driver.evaluate(() => document.querySelector('.media-preview video').paused))
          } else {
            const transform = await driver.evaluate(() => document.querySelector('.media-preview__image').style.transform)
            await driver.click('.media-preview__actions button', ['放大', 'Zoom in'])
            check(prefix + '-zoom', await driver.evaluate(before => document.querySelector('.media-preview__image').style.transform !== before, transform))
            await driver.click('.media-preview__actions button', ['复位图片', 'Reset image'])
          }
          const destination = path.join(temporary, prefix + (kind === 'video' ? '.mp4' : '.png'))
          await driver.main(file => {
            globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
          }, destination)
          await driver.click('.media-preview__actions button', kind === 'video' ? ['下载视频', 'Download video'] : ['下载图片', 'Download image'])
          const expectedHash = original.contentId.split('.')[0]
          await driver.wait(() => fs.existsSync(destination) && hash(destination) === expectedHash, prefix + ' Main exact original download')
          check(prefix + '-download-original-hash', hash(destination) === expectedHash)
        }
        await driver.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
        await driver.capture(prefix + '-dark')
        if (!baseline) {
          await driver.evaluate(() => { document.documentElement.dataset.theme = 'light' })
          await driver.capture(prefix + '-light')
          await driver.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
          await driver.surface(1266, 813, 1.25)
          check(prefix + '-scaled-actions-reachable', await driver.evaluate(() => {
            const buttons = [...document.querySelectorAll('.media-preview__actions button')].filter(b => b.getClientRects().length)
            return buttons.length >= 2 && buttons.every(button => {
              const rect = button.getBoundingClientRect()
              return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight &&
                button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
            })
          }))
          await driver.capture(prefix + '-dark-125zoom')
          await driver.surface(1266, 813, 1)
        }
        report.scenarios.push({ kind, source, nodeId: node.id, reference: node.data.reference, state })
        await driver.click('.media-preview__actions button', ['关闭预览', 'Close preview'])
        await driver.wait(() => driver.evaluate(() => !document.querySelector('.media-workspace-dialog')), prefix + ' closed')
        if (source === 'history') {
          check(prefix + '-parent-history-preserved', await driver.evaluate(() => !!document.querySelector('.project-transfer-panel')))
          await driver.key('Escape')
          await driver.wait(() => driver.evaluate(() => !document.querySelector('.project-transfer-panel')), 'parent history closed')
        }
      }
    }
    const graphAfter = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
    check('preview-does-not-create-or-edit-nodes', JSON.stringify(graphAfter) === JSON.stringify(graphBefore))
    if (materialNodes) await verifyMaterialNodes({ driver, report, check, canvasId, originals, summaries, setup })
    check('no-supplier-or-object-storage-requests', !fs.existsSync(config.requestLog) || fs.readFileSync(config.requestLog, 'utf8').trim() === '')
    report.status = report.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Passed'
  } catch (error) {
    report.status = report.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Blocked'
    report.error = String(error.stack || error)
    if (driver) await driver.capture('failure').catch(() => {})
  } finally {
    clearTimeout(timer)
    if (driver) await driver.finish().catch(error => { report.status = 'Blocked'; report.cleanupError = String(error) })
    if (child && child.exitCode === null) child.kill()
    if (hash(entry) !== report.buildIdentity.entrySha256) { report.status = 'Blocked'; report.error = 'Build changed during audit' }
    if (report.network?.some(row => row.kind === 'unexpected-main-network')) { report.status = 'Blocked'; report.error = 'Unexpected Main network' }
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron.log'), processLog)
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log(report.status, path.join(output, 'report.json'))
    if (!baseline && report.status !== 'Passed') process.exitCode = 1
  }
}

async function verifyMaterialNodes({ driver, report, check, canvasId, originals, summaries, setup }) {
  // Reposition only this isolated audit graph so the real stage/ports and all
  // Director images are visible. The source nodes and references stay intact.
  let graph = await driver.evaluate(async id => {
    const graph = await window.videoTool.getWorkflowForCanvasItem(id)
    return window.videoTool.saveWorkflow({ expectedRevision: graph.revision, workflow: {
      ...graph, nodes: graph.nodes.map((node, index) => ({ ...node,
        position: { x: 40 + index % 3 * 380, y: 100 + Math.floor(index / 3) * 350 },
      })),
    } })
  }, canvasId)
  await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
  await driver.wait(() => driver.evaluate(() => !!document.querySelector('.canvas-workbench')), 'material audit Canvas reloaded')
  await driver.surface(1560, 980)
  await driver.click('.react-flow__controls-fitview')
  await driver.wait(() => driver.evaluate(() => [...document.querySelectorAll('.workflow-imported-result-preview img')]
    .filter(image => image.complete && image.naturalWidth > 0).length === 5), 'five real Director images decoded inline')
  await driver.wait(() => driver.evaluate(() => document.querySelector('.workflow-imported-result-preview video')?.videoWidth > 0),
    'Director portrait video decoded inline')
  for (const { theme, zoom, zoomOut } of [
    { theme: 'dark', zoom: 1, zoomOut: false }, { theme: 'light', zoom: 1, zoomOut: false },
    { theme: 'light', zoom: 1.25, zoomOut: false }, { theme: 'dark', zoom: 1, zoomOut: true },
  ]) {
    await driver.surface(1560, 980, zoom)
    await driver.click('.react-flow__controls-fitview')
    if (zoomOut) await driver.click('.react-flow__controls-zoomout')
    // Updating only html CSS leaves ReactFlow's own colorMode unchanged.
    // Use the actual settings menu so the Canvas and app share the same theme.
    await driver.click('[aria-label="选择界面主题"]')
    await driver.click('[role="option"]', [theme === 'light' ? '浅色' : '深色'])
    await driver.wait(() => driver.evaluate(theme =>
      document.documentElement.dataset.theme === theme && document.querySelector('.react-flow')?.classList.contains(theme),
    theme), 'App and Canvas share ' + theme + ' theme')
    await driver.key('Escape')
    await driver.paint()
    const label = theme + '-page-' + String(zoom).replace('.', '-') + (zoomOut ? '-canvas-zoomout' : '-fit')
    const appearance = await driver.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      canvasClass: document.querySelector('.react-flow').className,
      canvasBackground: getComputedStyle(document.querySelector('.react-flow')).backgroundColor,
      themeMenuClosed: document.querySelector('[aria-label="选择界面主题"]').getAttribute('aria-expanded') !== 'true',
    }))
    check(label + '-app-and-canvas-share-theme', appearance.theme === theme &&
      appearance.canvasClass.split(' ').includes(theme) && appearance.themeMenuClosed, appearance)
    const inline = await driver.evaluate(() => [...document.querySelectorAll('.workflow-imported-result-preview img')].map(image => {
      const surface = image.closest('.workflow-imported-result-preview').getBoundingClientRect(), rect = image.getBoundingClientRect()
      return { nodeId: image.closest('.react-flow__node').dataset.id, url: image.currentSrc,
        natural: [image.naturalWidth, image.naturalHeight], rect: rect.toJSON(), surface: surface.toJSON(),
        fits: rect.width > 0 && rect.height > 0 && rect.left >= surface.left - 1 && rect.top >= surface.top - 1 &&
          rect.right <= surface.right + 1 && rect.bottom <= surface.bottom + 1 && getComputedStyle(image).objectFit === 'contain' }
    }))
    check(label + '-all-keyframe-and-trajectory-node-images-fit', inline.length === 5 && inline.every(image => image.fits), inline)
    const layout = await driver.evaluate(() => [...document.querySelectorAll('.workflow-node-imported-result')].map(node => {
      const surface = node.querySelector('.workflow-imported-result-preview').getBoundingClientRect()
      const port = node.querySelector('.react-flow__handle.source').getBoundingClientRect()
      const history = node.querySelector('.imported-history-trigger[data-imported-active="true"]')
      const dx = port.x + port.width / 2 - surface.right
      const dy = port.y + port.height / 2 - (surface.y + surface.height / 2)
      const media = node.querySelector('img,video')
      const natural = media instanceof HTMLImageElement ? [media.naturalWidth, media.naturalHeight] : [media.videoWidth, media.videoHeight]
      const longEdge = Math.max(parseFloat(getComputedStyle(node).getPropertyValue('--canvas-media-node-width')),
        parseFloat(getComputedStyle(node).getPropertyValue('--canvas-media-node-height')))
      return { nodeId: node.closest('.react-flow__node').dataset.id, surface: surface.toJSON(), port: port.toJSON(),
        natural, ratioFits: Math.abs(surface.width / surface.height - natural[0] / natural[1]) < 0.01 && longEdge === 256,
        dx, dy, centered: Math.abs(dx) < 1 && Math.abs(dy) < 1,
        clean: !node.querySelector('.workflow-imported-result-caption') && !node.textContent.includes('来自导入工程，不是本机新生成任务'),
        historyRetained: history?.textContent.includes('工程') === true }
    }))
    check(label + '-all-media-output-ports-centered', layout.length === 6 && layout.every(node => node.centered), layout)
    check(label + '-only-history-badge-shows-origin', layout.length === 6 && layout.every(node => node.clean && node.historyRetained), layout)
    check(label + '-all-media-use-actual-ratio-and-shared-long-edge', layout.length === 6 && layout.every(node => node.ratioFits), layout)
    report.inlineImages ??= []
    report.inlineImages.push({ theme, zoom, zoomOut, images: inline })
    report.nodeLayouts ??= []
    report.nodeLayouts.push({ label, nodes: layout })
    await driver.capture('director-material-nodes-' + label)
    const stage = await driver.evaluate(() => document.querySelector('.react-flow').getBoundingClientRect().toJSON())
    await driver.point(stage.x + 12, stage.y + 12)
    const hoverStates = []
    for (const [index, value] of layout.entries()) {
      const selector = `.react-flow__node[data-id="${value.nodeId}"] .workflow-imported-result-media`
      await driver.input([{ type: 'mouseMove', x: 10, y: 10 }])
      await driver.wait(() => driver.evaluate(selector => getComputedStyle(document.querySelector(selector)).boxShadow === 'none', selector),
        'imported node idle shadow clears')
      const media = await driver.find(selector)
      await driver.input([{ type: 'mouseMove', x: media.rect.x + media.rect.width / 2, y: media.rect.y + media.rect.height / 2 }])
      await driver.wait(() => driver.evaluate(selector => document.querySelector(selector).matches(':hover') &&
        getComputedStyle(document.querySelector(selector)).boxShadow !== 'none', selector), 'imported node native hover shadow')
      const hovered = await driver.evaluate(selector => {
        const element = document.querySelector(selector), rect = element.getBoundingClientRect()
        return { nodeId: element.closest('.react-flow__node').dataset.id, rect: rect.toJSON(), shadow: getComputedStyle(element).boxShadow }
      }, selector)
      hoverStates.push({ ...hovered, stable: Math.abs(hovered.rect.width - value.surface.width) < 0.1 &&
        Math.abs(hovered.rect.height - value.surface.height) < 0.1 })
      if (index === 2) await driver.capture('director-material-node-hover-' + label)
    }
    await driver.input([{ type: 'mouseMove', x: 10, y: 10 }])
    check(label + '-native-hover-shadows-do-not-change-media-size', hoverStates.length === 6 &&
      hoverStates.every(node => node.stable && node.shadow !== 'none'), hoverStates)
    report.nodeHoverStates ??= []
    report.nodeHoverStates.push({ label, nodes: hoverStates })
  }
  await driver.surface(1560, 980, 1)
  report.portCreations = []
  const videoNode = graph.nodes.find(node => node.type === 'imported_result' && node.data.mediaKind === 'video')
  const imageNode = graph.nodes.find(node => node.type === 'imported_result' && node.data.mediaKind === 'image')
  const cases = [{ source: videoNode, target: 'video', options: ['视频生成'] },
    { source: imageNode, target: 'image', options: ['图片生成', '视频生成'] },
    { source: imageNode, target: 'video', options: ['图片生成', '视频生成'] }]
  for (const [index, value] of cases.entries()) {
    const selector = `.react-flow__node[data-id="${value.source.id}"] .react-flow__handle.source`
    await driver.click('.react-flow__controls-fitview')
    const handle = await driver.find(selector)
    report.portDiagnostics ??= []
    report.portDiagnostics.push(await driver.evaluate(selector => ({
      selector, stage: document.querySelector('.react-flow')?.getBoundingClientRect().toJSON(),
      handles: [...document.querySelectorAll('.react-flow__handle')].map(port => {
        const box = port.getBoundingClientRect(), hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return { nodeId: port.closest('.react-flow__node')?.dataset.id, classes: port.className,
          rect: box.toJSON(), pointerEvents: getComputedStyle(port).pointerEvents,
          hit: hit?.outerHTML.slice(0, 300), selectorMatches: port.matches(selector) }
      }),
    }), selector))
    // Ports activate on node hover. Start inside the source media surface;
    // the handle center can round just outside its parent's right boundary.
    if (handle) await driver.input([{ type: 'mouseMove',
      x: handle.rect.x - 16, y: handle.rect.y + handle.rect.height / 2 }])
    const points = await driver.wait(() => driver.evaluate(selector => {
      const port = document.querySelector(selector), stage = document.querySelector('.react-flow')
      if (!port || !stage) return null
      const box = port.getBoundingClientRect(), bounds = stage.getBoundingClientRect()
      if (box.right < bounds.left || box.left > bounds.right || box.bottom < bounds.top || box.top > bounds.bottom) return null
      const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      if (!port.contains(document.elementFromPoint(start.x, start.y))) return null
      // Find a true blank Canvas point rather than releasing onto another node.
      const candidates = [{ x: Math.min(bounds.right - 180, start.x + 210), y: start.y },
        { x: bounds.right - 200, y: bounds.bottom - 100 }, { x: bounds.right - 240, y: bounds.top + 60 }]
      for (let y = bounds.top + 80; y < bounds.bottom - 60; y += 40)
        for (let x = bounds.left + 80; x < bounds.right - 80; x += 40)
          if (Math.hypot(x - start.x, y - start.y) >= 100) candidates.push({ x, y })
      candidates.sort((a, b) => Math.hypot(a.x - start.x - 180, a.y - start.y) -
        Math.hypot(b.x - start.x - 180, b.y - start.y))
      const end = candidates.find(point => {
        const element = document.elementFromPoint(point.x, point.y)
        return element?.closest('.react-flow') && !element.closest('.react-flow__node,.react-flow__edge,.react-flow__controls')
      })
      return end ? { start, end } : null
    }, selector), 'visible source handle and blank stage')
    const events = [{ type: 'mouseMove', ...points.start }, { type: 'mouseDown', ...points.start, button: 'left' }]
    for (let step = 1; step <= 10; step++) events.push({ type: 'mouseMove',
      x: points.start.x + (points.end.x - points.start.x) * step / 10,
      y: points.start.y + (points.end.y - points.start.y) * step / 10, modifiers: ['leftButtonDown'] })
    events.push({ type: 'mouseUp', ...points.end, button: 'left' })
    await driver.input(events)
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('.canvas-port-create-menu')), 'native imported port opens creation menu')
    const options = await driver.evaluate(() => [...document.querySelectorAll('.canvas-port-create-menu button')].map(button => ({
      text: button.querySelector('strong')?.textContent.trim() || button.textContent.trim(), disabled: button.disabled,
    })))
    check('imported-' + value.source.data.mediaKind + '-port-options-' + index,
      JSON.stringify(options.map(row => row.text)) === JSON.stringify(value.options) && options.every(row => !row.disabled), options)
    await driver.capture('imported-' + value.source.data.mediaKind + '-port-menu-' + index)
    const before = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
    const buttonIndex = value.target === 'image' ? 0 : value.options.indexOf('视频生成')
    await driver.click('.canvas-port-create-menu button', undefined, buttonIndex)
    const created = await driver.wait(async () => {
      const current = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
      return current.nodes.length === before.nodes.length + 1 && current.edges.length === before.edges.length + 1 ? current : null
    }, 'Main persists created generation node and its reference')
    const addedNode = created.nodes.find(node => !before.nodes.some(previous => previous.id === node.id))
    const addedEdge = created.edges.find(edge => !before.edges.some(previous => previous.id === edge.id))
    check('port-creation-target-and-pinned-original-' + index,
      addedNode.type === value.target + '_generation' && addedEdge.sourceNodeId === value.source.id &&
      addedEdge.targetNodeId === addedNode.id && addedEdge.binding?.mode === 'imported' &&
      addedEdge.binding.snapshotId === value.source.data.reference.snapshotId &&
      addedEdge.binding.outputId === value.source.data.reference.outputId, { addedNode, addedEdge })
    // Escape closes the anchored composer so keyboard Undo belongs to Canvas.
    await driver.key('Escape')
    await driver.click('.canvas-toolbar button', ['撤销'])
    await driver.wait(async () => {
      const current = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
      return current.nodes.length === before.nodes.length && current.edges.length === before.edges.length &&
        current.nodes.every(node => before.nodes.some(previous => previous.id === node.id)) &&
        current.edges.every(edge => before.edges.some(previous => previous.id === edge.id)) &&
        !current.nodes.some(node => node.id === addedNode.id) && !current.edges.some(edge => edge.id === addedEdge.id)
    }, 'single undo removes node and edge together')
    await driver.click('.canvas-toolbar button', ['重做'])
    await driver.wait(async () => {
      const current = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
      return current.nodes.some(node => node.id === addedNode.id) &&
        current.edges.some(edge => edge.id === addedEdge.id && edge.sourceNodeId === addedEdge.sourceNodeId &&
          edge.targetNodeId === addedNode.id && JSON.stringify(edge.binding) === JSON.stringify(addedEdge.binding))
    }, 'redo restores same generation node and pinned original')
    check('port-creation-undo-redo-' + index, true)
    await driver.capture('imported-port-created-' + index)
    report.portCreations.push({ source: value.source.id, target: value.target, options, addedNode, addedEdge })
    // Restore the independent source graph before exercising the next option.
    await driver.click('.canvas-toolbar button', ['撤销'])
    graph = await driver.wait(async () => {
      const current = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), canvasId)
      return current.nodes.length === before.nodes.length && current.edges.length === before.edges.length &&
        current.nodes.every(node => before.nodes.some(previous => previous.id === node.id)) &&
        current.edges.every(edge => before.edges.some(previous => previous.id === edge.id)) &&
        !current.nodes.some(node => node.id === addedNode.id) && !current.edges.some(edge => edge.id === addedEdge.id) ? current : null
    }, 'audit branch removed through ordinary Undo')
  }
  const mappings = []
  for (const node of graph.nodes.filter(node => node.type === 'imported_result')) {
    const snapshot = summaries.find(snapshot => snapshot.id === node.data.reference.snapshotId)
    const preview = await driver.evaluate(input => window.videoTool.previewImportedCanvasResult(input.workflowId, input.reference),
      { workflowId: graph.id, reference: node.data.reference })
    const contentId = preview.mediaUrl ? path.basename(new URL(preview.mediaUrl).pathname) : undefined
    // Portable import remaps Director export IDs; the verified media content
    // remains identical and is the authoritative original-to-import mapping.
    const exportIndex = originals.findIndex(original => original.contentId === contentId)
    mappings.push({ nodeId: node.id, reference: node.data.reference, directorExportId: snapshot?.directorExportId,
      contentId, originalExportId: originals[exportIndex]?.id, variant: setup.variants[exportIndex] })
  }
  check('all-director-keyframe-trajectory-originals-retained', mappings.length === 6 && mappings.every(row => row.variant) &&
    new Set(mappings.map(row => row.directorExportId)).size === 6 &&
    new Set(mappings.map(row => row.contentId)).size === 6 &&
    originals.every(original => mappings.some(row => row.contentId === original.contentId)), mappings)
}
run().catch(error => { console.error(error); process.exitCode = 1 })
