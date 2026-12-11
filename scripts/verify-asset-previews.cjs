'use strict'

// Real production Main/Preload/Renderer, run-local uploads, native clicks.
// --baseline labels old build measurements; it does not weaken final assertions.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const { fixtures } = require('./media-in-app-editing/fixtures.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const packaged = process.argv.includes('--packaged'), baseline = process.argv.includes('--baseline')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/asset-preview'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/asset-preview/run-'))
  const output = path.join(root, 'output/asset-preview-followup-2026-10-13',
    `${baseline ? 'baseline' : packaged ? 'packaged' : 'development'}-${path.basename(temporary).slice(4)}`)
  fs.mkdirSync(output, { recursive: true })
  const config = { applicationRoot, temporary, output, packaged, profile: path.join(temporary, 'profile'),
    fixtureFile: path.join(temporary, 'transport.json'), requestLog: path.join(output, 'requests.ndjson') }
  fs.mkdirSync(config.profile)
  const report = { status: 'Blocked', baseline, packaged, output, startedAt: new Date().toISOString(),
    inputs: [], actions: [], captures: [], measurements: [], checks: [], nativeWindowsIme: 'Unrun',
    nativeWindowsDpi: 'Unrun', realProviders: 'Unrun', simulatedProviders: 'Unrun',
    themeEvidence: 'Production CSS themes applied to html; Settings theme workflow not covered' }
  const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = packaged ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe') : requireApp('electron')
  const entry = packaged ? path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
    : path.join(applicationRoot, 'out/main/index.js')
  report.buildIdentity = { executable, entry, sha256: hash(entry), executableSha256: hash(executable) }
  let child, driver, timer, processLog = ''
  try {
    const media = await fixtures(config)
    // 4K image at the supported decoded pixel ceiling. Deterministic high-detail
    // pixels prevent a single-colour image from understating read/decode work.
    const width = 3840, height = 2160, pixels = Buffer.alloc(width * height * 3)
    let value = 123456789
    for (let i = 0; i < pixels.length; i++) { value ^= value << 13; value ^= value >>> 17; value ^= value << 5; pixels[i] = value & 255 }
    const large = await requireApp('sharp')(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer()
    fs.writeFileSync(path.join(temporary, 'large.png'), large)
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    const args = [...(packaged ? [] : [applicationRoot]), `--user-data-dir=${config.profile}`,
      '--provider-chain-test', `--inspect=127.0.0.1:${config.port}`, '--use-angle=d3d11-warp']
    child = cp.spawn(executable, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', data => { processLog += data })
    child.stderr.on('data', data => { processLog += data })
    timer = setTimeout(() => child.kill(), 300000)
    driver = await connect(config, child, report)
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      audit.timings = []
      const handlers = audit.electron.ipcMain._invokeHandlers
      for (const [channel, original] of handlers) {
        if (!/canvas-media|canvas.*command|workflow.*save/.test(channel)) continue
        handlers.set(channel, async (...args) => {
          const start = performance.now()
          try { return await original(...args) }
          finally { audit.timings.push({ stage: channel, durationMs: performance.now() - start }) }
        })
      }
    })
    const setup = await driver.evaluate(async input => {
      const api = window.videoTool
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Asset preview isolated audit' })
      const canvas = (await api.getSessionState()).workspaceItems.find(x => x.title === 'Asset preview isolated audit')
      const graph = await api.getWorkflowForCanvasItem(canvas.id), uploads = []
      for (const [name, kind, bytes] of [['Small uploaded image', 'image', input.image],
        ['Large uploaded image', 'image', input.large], ['Uploaded video', 'video', input.video]]) {
        const result = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: kind === 'image' ? 'Image' : 'Video',
          name, fileName: kind === 'image' ? 'fixture.png' : 'fixture.mp4',
          mimeType: kind === 'image' ? 'image/png' : 'video/mp4',
          bytes: Uint8Array.from(atob(bytes), c => c.charCodeAt(0)).buffer })
        if (!result.asset) throw Error('Upload failed: ' + name)
        uploads.push({ kind, asset: result.asset })
      }
      const receipt = await api.applyCanvasCommand({ commandId: 'asset-preview-fixtures', workflowId: graph.id,
        expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: uploads.map((row, i) => ({
          id: 'asset-preview-' + i, type: row.kind + '_asset', position: { x: 60 + i * 320, y: 80 },
          data: { assetId: row.asset.id, assetUrl: row.asset.assetUrl, name: row.asset.name,
            status: row.asset.status, namespace: 'hoodmagic', width: row.asset.width, height: row.asset.height },
        })) }] })
      if (!receipt.ok) throw Error('Canvas fixture failed')
      const actual = await api.getWorkflowForCanvasItem(canvas.id)
      return { canvas, uploads: uploads.map(row => ({ ...row, nodeId: actual.nodes.find(n => n.data.assetId === row.asset.id).id })) }
    }, { ...media, large: large.toString('base64') })
    report.fixtures = setup.uploads.map(x => ({ kind: x.kind, nodeId: x.nodeId, name: x.asset.name,
      width: x.asset.width, height: x.asset.height, sizeBytes: x.asset.sizeBytes, library: x.asset.libraryKind }))
    await driver.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), setup.canvas.id)
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
    await driver.wait(() => driver.evaluate(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'fixture App reloaded')
    await driver.click('.workspace-item-select', [setup.canvas.title])
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('.canvas-workbench')), 'Canvas mounted')
    await driver.surface(1440, 940)
    await driver.wait(() => driver.evaluate(() => [...document.querySelectorAll('[data-media-viewer-trigger]')].length >= 3), 'asset previews')
    const check = (name, condition, detail) => {
      report.checks.push({ name, status: condition ? 'Passed' : 'Failed', detail })
      if (!baseline && !condition) throw Error(name)
    }
    for (const [index, row] of setup.uploads.entries()) {
      for (let repeat = 0; repeat < (row.kind === 'image' ? 3 : 1); repeat++) {
        const selector = `.react-flow__node[data-id="${row.nodeId}"] [data-media-viewer-trigger="${row.kind}"]`
        await driver.main(() => { globalThis.__mediaInAppAudit.timings = [] })
        await driver.evaluate(() => {
          const trace = globalThis.__assetPreviewTrace = { startedAt: performance.now() }
          document.addEventListener('click', event => {
            if (event.target.closest?.('[data-media-viewer-trigger]')) trace.startedAt = performance.now()
          }, { capture: true, once: true })
          const observer = new MutationObserver(() => {
            if (!trace.dialogAt && document.querySelector('.media-workspace-dialog')) trace.dialogAt = performance.now()
            const image = document.querySelector('.media-preview__image')
            if (image && image.complete && image.naturalWidth && !trace.loadedAt) trace.loadedAt = performance.now()
          })
          observer.observe(document.body, { subtree: true, childList: true, attributes: true })
          document.addEventListener('load', event => {
            if (event.target.matches?.('.media-preview__image')) trace.loadedAt = performance.now()
          }, { capture: true, once: true })
          trace.observer = observer
        })
        await driver.click(selector)
        await driver.wait(() => driver.evaluate(kind => {
          const media = document.querySelector(kind === 'image' ? '.media-preview__image' : '.media-preview video')
          return media && (kind === 'image' ? media.complete && media.naturalWidth > 0 : media.readyState >= 1 && media.videoWidth > 0)
        }, row.kind), row.asset.name + ' preview loaded', 60000)
        const detail = await driver.evaluate(kind => {
          const trace = globalThis.__assetPreviewTrace
          trace.observer.disconnect()
          const actions = [...document.querySelectorAll('.media-preview__actions button')].map(b => b.getAttribute('aria-label') || b.textContent.trim())
          const media = document.querySelector(kind === 'image' ? '.media-preview__image' : '.media-preview video')
          return { dialogMs: trace.dialogAt - trace.startedAt, loadedMs: (trace.loadedAt || performance.now()) - trace.startedAt,
            actions, src: media.currentSrc, width: media.naturalWidth || media.videoWidth, height: media.naturalHeight || media.videoHeight,
            videoControls: !!document.querySelector('[data-media-workspace-video-controls]'),
            imageControls: [...document.querySelectorAll('.media-preview button')].map(b => b.getAttribute('aria-label')).filter(Boolean) }
        }, row.kind)
        const stages = await driver.main(() => globalThis.__mediaInAppAudit.timings)
        report.measurements.push({ name: row.asset.name, repeat, ...detail, stages })
        console.log(JSON.stringify({ name: row.asset.name, repeat, dialogMs: detail.dialogMs, loadedMs: detail.loadedMs }))
        check(row.asset.name + '-edit-hidden-' + repeat, !detail.actions.some(x => /编辑|Edit (image|video)/.test(x)), detail.actions)
        check(row.asset.name + '-download-close-' + repeat, detail.actions.some(x => /下载|Download/.test(x))
          && detail.actions.some(x => /关闭|Close/.test(x)), detail.actions)
        check(row.asset.name + '-controls-' + repeat, row.kind === 'video' ? detail.videoControls
          : detail.imageControls.some(x => /复位|重置|Reset/.test(x)), detail.imageControls)
        if (!repeat && !baseline) {
          if (row.kind === 'video') {
            await driver.click('[data-media-workspace-video-controls] button', ['播放视频', 'Play video'])
            await driver.wait(() => driver.evaluate(() => {
              const video = document.querySelector('.media-preview video')
              return video && !video.paused && video.currentTime > 0 && video.getVideoPlaybackQuality().totalVideoFrames >= 2
            }), 'video native playback')
            await driver.click('[data-media-workspace-video-controls] button', ['暂停视频', 'Pause video'])
            check('video-native-play-pause', await driver.evaluate(() => document.querySelector('.media-preview video').paused))
          } else {
            const before = await driver.evaluate(() => document.querySelector('.media-preview__image').style.transform)
            await driver.click('.media-preview__actions button', ['放大', 'Zoom in'])
            check(row.asset.name + '-native-zoom', await driver.evaluate(before =>
              document.querySelector('.media-preview__image').style.transform !== before, before))
            await driver.click('.media-preview__actions button', ['复位图片', 'Reset image'])
          }
          const destination = path.join(temporary, 'download-' + index + (row.kind === 'image' ? '.png' : '.mp4'))
          await driver.main(destination => {
            globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination })
          }, destination)
          await driver.click('.media-preview__actions button', row.kind === 'image'
            ? ['下载图片', 'Download image'] : ['下载视频', 'Download video'])
          const expected = index === 0 ? Buffer.from(media.image, 'base64') : index === 1 ? large : Buffer.from(media.video, 'base64')
          const expectedHash = crypto.createHash('sha256').update(expected).digest('hex')
          await driver.wait(() => fs.existsSync(destination) && fs.statSync(destination).size === expected.length
            && hash(destination) === expectedHash, 'Main finishes saving the exact original', 30000)
          check(row.asset.name + '-download-original-hash', hash(destination) === expectedHash)
        }
        if (!repeat) {
          await driver.capture(`asset-${index}-dark`)
          await driver.evaluate(async () => {
            const settings = await window.videoTool.getSettings()
            await window.videoTool.saveSettings({ ...settings, appearanceTheme: 'light' })
            document.documentElement.dataset.theme = 'light'
          })
          check(row.asset.name + '-light-theme-applied', await driver.evaluate(() => document.documentElement.dataset.theme === 'light'))
          await driver.capture(`asset-${index}-light`)
          await driver.evaluate(async () => {
            const settings = await window.videoTool.getSettings()
            await window.videoTool.saveSettings({ ...settings, appearanceTheme: 'dark' })
            document.documentElement.dataset.theme = 'dark'
          })
          if (!baseline) {
            report.scaledSurfaces ??= []
            report.scaledSurfaces.push(await driver.surface(1266, 813, 1.25))
            await driver.capture(`asset-${index}-dark-125zoom`)
            check(row.asset.name + '-scaled-controls-reachable', await driver.evaluate(() =>
              [...document.querySelectorAll('.media-preview__actions button')].filter(b => b.getClientRects().length)
                .every(b => {
                  const r = b.getBoundingClientRect()
                  return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
                    && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
                })))
            await driver.surface(1440, 940, 1)
          }
        }
        await driver.click('.media-preview__actions button', ['关闭预览', 'Close preview'])
        await driver.wait(() => driver.evaluate(() => !document.querySelector('.media-workspace-dialog')), 'preview closed')
      }
    }
    report.status = report.checks.some(x => x.status === 'Failed') ? 'Failed' : 'Passed'
  } catch (error) {
    report.error = String(error.stack || error)
    report.status = report.checks.some(x => x.status === 'Failed') ? 'Failed' : 'Blocked'
    if (driver) await driver.capture('failure').catch(() => {})
  } finally {
    clearTimeout(timer)
    if (driver) await driver.finish().catch(error => { report.cleanupError = String(error) })
    if (child && child.exitCode === null) child.kill()
    if (hash(entry) !== report.buildIdentity.sha256) { report.status = 'Blocked'; report.error = 'Build changed during audit' }
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron.log'), processLog)
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log(report.status, path.join(output, 'report.json'))
    if (report.status !== 'Passed' && !baseline) process.exitCode = 1
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
