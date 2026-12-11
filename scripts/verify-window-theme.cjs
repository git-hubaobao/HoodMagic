'use strict'

// Real packaged Main/Preload/Renderer, isolated settings, desktop pixels and OS
// mouse input. Page captures alone cannot verify native caption buttons.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
const sharp = requireApp('sharp')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/window-theme'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/window-theme/run-'))
  const output = path.join(root, 'output/window-theme-2026-10-15', `packaged-${path.basename(temporary).slice(4)}`)
  fs.mkdirSync(output, { recursive: true })
  const config = { applicationRoot, temporary, output, packaged: true, retainInspectorPromises: true, profile: path.join(temporary, 'profile') }
  const executable = path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe')
  const entry = path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
  const report = { status: 'Blocked', output, scope: process.argv.includes('--inspect-fullscreen') ? 'fullscreen diagnostic' : 'full window appearance acceptance', startedAt: new Date().toISOString(),
    buildIdentity: { executable, executableSha256: hash(executable), entry, sha256: hash(entry) },
    inputs: [], actions: [], captures: [], checks: [], states: [], restarts: [],
    nativeWindowsIme: 'Unrun', nativeWindowsDpiMatrix: 'Unrun', realProviders: 'Unrun', simulatedProviders: 'Unrun' }
  let child, driver, processLog = '', timer
  const check = (passed, label, details) => {
    report.checks.push({ status: passed ? 'Passed' : 'Failed', label, details })
    if (!passed) throw Error(label)
  }
  async function launch() {
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL; delete env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
    child = cp.spawn(executable, [`--user-data-dir=${config.profile}`, `--inspect=127.0.0.1:${config.port}`],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', data => { processLog += data })
    child.stderr.on('data', data => { processLog += data })
    timer = setTimeout(() => child.kill(), 240000)
    driver = await connect(config, child, report)
    await driver.main(id => {
      const w = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
      globalThis.__mediaInAppAudit.frameEvents = []
      for (const event of ['enter-full-screen', 'leave-full-screen', 'resize', 'resized']) {
        w.on(event, () => globalThis.__mediaInAppAudit.frameEvents.push({event,fullScreen:w.isFullScreen()}))
      }
      // Keep only this isolated audit window above unrelated desktop apps.
      // Otherwise an external foreground window can corrupt desktop pixels or
      // receive OS mouse input even though Main/Renderer measurements pass.
      w.setAlwaysOnTop(true)
      w.setPosition(80, 50); w.show(); w.focus()
    }, driver.getWindowId())
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('.app-settings-button')), 'navigation settings')
    await driver.click('.app-settings-button')
    await driver.wait(() => driver.evaluate(() => !!document.querySelector('[aria-label="选择界面主题"]')), 'General theme chooser')
    await driver.paint()
  }
  const state = () => driver.main(async id => {
    const { electron } = globalThis.__mediaInAppAudit, w = electron.BrowserWindow.fromId(id)
    const renderer = await w.webContents.executeJavaScript(`(() => {
      const bar=document.querySelector('.desktop-window-titlebar'), content=document.querySelector('.desktop-window-content');
      const rect=element=>element?.getBoundingClientRect().toJSON();
      const frame=window.hoodmagic?.windowFrame;
      return {theme:document.documentElement.dataset.theme, frame:frame?{titleBarOverlay:frame.titleBarOverlay,initialTheme:frame.initialTheme,fullScreen:frame.isFullScreen()}:null,
        bar:rect(bar),content:rect(content),workspace:rect(document.querySelector('.workspace')),
        shell:rect(document.querySelector('.app-shell')), background:bar?getComputedStyle(bar).backgroundColor:null,
        navigationBackground:getComputedStyle(document.querySelector('.app-navigation-rail')).backgroundColor,
        captionEmpty:bar?bar.childElementCount===0&&bar.textContent==='':true,
        redundantBanner:!!document.querySelector('.app-workspace > .topbar'),
        drag:bar?getComputedStyle(bar).getPropertyValue('-webkit-app-region'):null,
        viewport:{width:innerWidth,height:innerHeight},overlay:navigator.windowControlsOverlay?
          {visible:navigator.windowControlsOverlay.visible,rect:navigator.windowControlsOverlay.getTitlebarAreaRect().toJSON()}:null}
    })()`)
    return { ...renderer, nativeTheme: electron.nativeTheme.themeSource, backgroundColor: w.getBackgroundColor(),
      bounds: w.getBounds(), contentBounds: w.getContentBounds(), maximized: w.isMaximized(), minimized: w.isMinimized(),
      fullScreen: w.isFullScreen(), zoom: w.webContents.getZoomFactor(),
      frameEvents: globalThis.__mediaInAppAudit.frameEvents.slice(-10),
      scale: electron.screen.getDisplayMatching(w.getBounds()).scaleFactor, handle: w.getNativeWindowHandle().readBigUInt64LE().toString() }
  }, driver.getWindowId())
  async function native(action, values = {}) {
    const current = await state()
    const result = cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(root, 'scripts/window-theme/native-window-audit.ps1'),
      '-WindowHandle', current.handle, '-ExpectedProcessId', String(child.pid), '-Action', action,
      ...Object.entries(values).flatMap(([key, value]) => [`-${key}`, String(value)])],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 })
    if (result.status !== 0) throw Error(`Native ${action}: ${result.stderr}`)
    const value = JSON.parse(result.stdout.trim())
    report.actions.push({ transport: 'Windows user32 mouse input / desktop capture', ...value })
    await driver.delay(180)
    return value
  }
  async function verifyTheme(theme, name) {
    const expected = theme === 'light' ? '#fafafa' : '#0d0d0d', rgb = theme === 'light' ? 'rgb(250, 250, 250)' : 'rgb(13, 13, 13)'
    await driver.wait(async () => (await state()).theme === theme && (await state()).nativeTheme === theme, `saved ${theme} theme`)
    if (await driver.evaluate(() => Boolean(document.querySelector('.settings-modal-header .modal-close-button')))) {
      await driver.click('.settings-modal-header .modal-close-button')
    }
    // Sample neutral chrome, not a modal scrim or a top-layer notice's shadow.
    await clearNotices()
    await driver.paint()
    const current = await state()
    report.states.push({ name, ...current })
    check(current.background === rgb && current.navigationBackground === rgb && current.backgroundColor.toLowerCase().endsWith(expected.slice(1)), `${name}: matching caption and navigation surfaces`, current)
    check(current.captionEmpty && !current.redundantBanner, `${name}: caption brand and redundant page banner removed`, current)
    check(current.drag === 'drag' && current.overlay?.visible && current.bar.height > 0, `${name}: native overlay and drag region`, current)
    check(Math.abs(current.bar.height * current.zoom - 28) <= 2 && current.content.y >= current.bar.height - 1 &&
      Math.abs(current.workspace.height - current.content.height) <= 1 &&
      Math.abs(current.shell.bottom - current.viewport.height) <= 1, `${name}: content fits below caption at zoom`, current)
    await driver.input([{ type: 'mouseMove', x: 250, y: 100 }])
    const file = path.join(output, `${name}-native.png`)
    const capture = await native('capture', { OutputFile: file })
    const image = sharp(file), metadata = await image.metadata()
    const pixels = await image.removeAlpha().raw().toBuffer()
    const pixel = (x, y) => {
      const start = (Math.round(y) * metadata.width + Math.round(x)) * 3
      return '#' + [...pixels.subarray(start, start + 3)].map(v => v.toString(16).padStart(2, '0')).join('')
    }
    const sampleY = Math.round(18 * current.scale)
    const samples = [0.5, 0.7, 0.92].map(x => ({ x: Math.round(metadata.width * x), y: sampleY, color: pixel(metadata.width * x, sampleY) }))
    samples.push({ role: 'navigation', x: Math.round(28 * current.zoom * current.scale), y: Math.round(metadata.height * 0.6),
      color: pixel(28 * current.zoom * current.scale, metadata.height * 0.6) })
    report.captures.push({ name, file, kind: 'Windows desktop including native caption controls', ...capture, samples })
    check(samples.every(sample => sample.color === expected), `${name}: native titlebar pixels match App background`, samples)
  }
  async function clearNotices() {
    // The shared top-layer notice may intersect an upward-opening selector in
    // a small scaled modal. Dismiss it through its real action before editing.
    while (await driver.evaluate(() => [...document.querySelectorAll('.notification-dismiss')].some(button => button.getClientRects().length && !button.closest('[inert]')))) {
      await driver.click('.notification-dismiss')
    }
  }
  async function choose(theme) {
    await clearNotices()
    if (!(await driver.evaluate(() => Boolean(document.querySelector('[aria-label="选择界面主题"]'))))) {
      await driver.click('.app-settings-button')
    }
    await driver.click('[aria-label="选择界面主题"]')
    await driver.click('[role="option"]', [theme === 'light' ? '浅色' : '深色'])
    await driver.key('Escape')
  }
  async function close() {
    const closingChild = child
    // OS close button must go through the existing document-close barrier.
    const snapshot = await state()
    await driver.finish()
    const handle = snapshot.handle
    const result = cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(root, 'scripts/window-theme/native-window-audit.ps1'),
      '-WindowHandle', handle, '-ExpectedProcessId', String(closingChild.pid), '-Action', 'click',
      '-OffsetX', String(Math.round(snapshot.bounds.width * snapshot.scale - 28 * snapshot.scale)),
      '-OffsetY', String(Math.round(18 * snapshot.scale))],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 })
    if (result.status !== 0) throw Error(`Native close: ${result.stderr}`)
    const start = Date.now()
    while (closingChild.exitCode === null && Date.now() - start < 20000) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (closingChild.exitCode === null) throw Error('Native close with save barrier timed out')
    clearTimeout(timer); child = undefined; driver = undefined
    check(closingChild.exitCode === 0, 'native close completes gracefully', { exitCode: closingChild.exitCode })
  }
  try {
    await launch()
    await verifyTheme('dark', 'startup-dark')
    if (process.argv.includes('--inspect-fullscreen')) {
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).setFullScreen(true), driver.getWindowId())
      await driver.delay(500)
      report.states.push({name:'native-fullscreen-diagnostic',...await state()})
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).setFullScreen(false), driver.getWindowId())
      await driver.delay(500)
      await close()
      report.status = 'Passed'
      return
    }
    const beforeDrag = await state()
    await native('drag', { OffsetX: 500, OffsetY: 18, DeltaX: 60, DeltaY: 40 })
    const afterDrag = await state()
    check(afterDrag.bounds.x !== beforeDrag.bounds.x && afterDrag.bounds.y !== beforeDrag.bounds.y, 'native titlebar drag moves window', {before:beforeDrag.bounds,after:afterDrag.bounds})
    for (const [width, height, zoom] of [[1280, 820, 1], [980, 640, 1.25], [1280, 820, 1.5]]) {
      await driver.surface(width, height, zoom)
      await choose('light'); await verifyTheme('light', `light-${width}-${zoom}`)
      await choose('dark'); await verifyTheme('dark', `dark-${width}-${zoom}`)
    }
    await driver.surface(1280, 820, 1)
    await native('double-click', { OffsetX: 500, OffsetY: 18 })
    await driver.wait(async () => (await state()).maximized, 'double-click maximizes')
    await verifyTheme('dark', 'maximized-dark')
    await native('double-click', { OffsetX: 500, OffsetY: 18 })
    await driver.wait(async () => !(await state()).maximized, 'double-click restores')
    check(true, 'native double-click maximizes and restores')
    const beforeMinimize = await state()
    await native('click', { OffsetX: Math.round((beforeMinimize.bounds.width - 115) * beforeMinimize.scale), OffsetY: Math.round(18 * beforeMinimize.scale) })
    await driver.wait(async () => (await state()).minimized, 'native minimize button')
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).restore(), driver.getWindowId())
    check(true, 'native minimize button works; Main restores window')
    const beforeMaximize = await state()
    await native('click', { OffsetX: Math.round((beforeMaximize.bounds.width - 68) * beforeMaximize.scale), OffsetY: Math.round(18 * beforeMaximize.scale) })
    await driver.wait(async () => (await state()).maximized, 'native maximize button')
    await choose('light'); await verifyTheme('light', 'maximized-light')
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).unmaximize(), driver.getWindowId())
    check(true, 'native maximize button works; theme switches while maximized')
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).setFullScreen(true), driver.getWindowId())
    await driver.delay(350)
    report.states.push({ name: 'native-fullscreen', ...await state() })
    await driver.wait(async () => !(await state()).bar, 'fullscreen hides caption')
    const fullscreenState = await state()
    check(fullscreenState.frame.fullScreen && fullscreenState.content.y === 0, 'native fullscreen hides caption', fullscreenState)
    const fullscreenFile = path.join(output, 'native-fullscreen-light.png')
    report.captures.push({ name: 'native-fullscreen-light', kind: 'Windows desktop including native frame', ...await native('capture', { OutputFile: fullscreenFile }) })
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).setFullScreen(false), driver.getWindowId())
    await verifyTheme('light', 'fullscreen-restored-light')
    await close()
    await launch(); await verifyTheme('light', 'restart-light')
    check((await state()).frame.initialTheme === 'light', 'persisted light theme applied at construction and preload')
    await choose('dark'); await close()
    await launch(); await verifyTheme('dark', 'restart-dark')
    check((await state()).frame.initialTheme === 'dark', 'persisted dark theme applied at construction and preload')
    await close()
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
  } finally {
    clearTimeout(timer)
    if (driver) await driver.finish().catch(() => {})
    if (child && child.exitCode === null) child.kill()
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    fs.writeFileSync(path.join(output, 'process.log'), processLog)
    console.log(JSON.stringify({ status: report.status, checks: report.checks.length, captures: report.captures.length, output, error: report.error }, null, 2))
    if (report.status !== 'Passed') process.exitCode = 1
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
