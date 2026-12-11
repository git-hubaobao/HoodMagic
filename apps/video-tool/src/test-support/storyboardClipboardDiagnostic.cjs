'use strict'
// Focused no-generation clipboard check on an explicitly supplied existing test profile.
// Does not rebuild, touch the real user profile, or re-run successful media cases.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { createHash } = require('node:crypto'), { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '../../../..'), applicationRoot = path.join(root, 'apps/video-tool')
const inside = (parent, target) => { const relative = path.relative(parent, target); return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) }
function builtFiles() {
  const directory = path.join(applicationRoot, 'out'), files = {}
  const walk = current => { for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink()); const file = path.join(current, entry.name)
    if (entry.isDirectory()) walk(file)
    else if (entry.isFile()) files[path.relative(directory, file)] = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  } }
  walk(directory); return files
}
function sourceFingerprint() {
  const names = [...new Set(require('node:child_process').execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean))].sort()
  const hash = createHash('sha256')
  for (const name of names) {
    if (!/^(?:apps\/|packages\/|scripts\/|[^/]+\.(?:json|ya?ml|cjs|mjs))/.test(name)) continue
    const file = path.join(root, name); hash.update(name); hash.update(fs.existsSync(file) && fs.lstatSync(file).isFile() ? fs.readFileSync(file) : '<absent>')
  }
  return hash.digest('hex')
}
async function launch() {
  assert.equal(process.argv[2], '--run')
  const sourceConfig = path.resolve(root, process.argv[3])
  assert(inside(path.join(root, 'tmp/storyboard-application-acceptance'), sourceConfig))
  const previous = JSON.parse(fs.readFileSync(sourceConfig, 'utf8'))
  assert.equal(previous.root, root); assert.equal(previous.applicationRoot, applicationRoot)
  assert(inside(path.join(root, 'tmp/storyboard-application-acceptance'), previous.profile))
  assert(inside(path.join(root, 'output/storyboard-application-acceptance'), previous.output))
  assert(process.argv[4]?.startsWith('--build-evidence='), 'Supply a successful build evidence file for the current source')
  const buildPath = path.resolve(root, process.argv[4].slice('--build-evidence='.length))
  assert(inside(path.join(root, 'output'), buildPath))
  const build = JSON.parse(fs.readFileSync(buildPath, 'utf8')), source = sourceFingerprint()
  assert.equal(build.exitCode, 0); assert.equal(build.sourceUnchanged, true)
  assert.equal(build.productSha256After, source, 'Focused audit requires a matching current-source build')
  assert(build.command.some(part => part === 'build'))
  const before = builtFiles(); assert(before['main' + path.sep + 'index.js'])
  const base = path.join(root, 'output/storyboard-clipboard-acceptance')
  fs.mkdirSync(base, { recursive: true })
  const output = fs.mkdtempSync(path.join(base, 'run-'))
  const temporaryBase = path.join(root, 'tmp/storyboard-clipboard-acceptance')
  fs.mkdirSync(temporaryBase, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryBase, 'run-'))
  const requestLog = path.join(output, 'requests.ndjson'), fixture = path.join(temporary, 'transport.json')
  fs.writeFileSync(fixture, JSON.stringify({ localObjectStorage: true, captureNativeRequests: true, logPath: requestLog, routes: [] }))
  const config = { root, applicationRoot, profile: previous.profile, output, requestLog, originalOutput: previous.output, buildEvidence: path.relative(root, buildPath), sourceSha256: source }
  const configPath = path.join(output, 'config.json'); fs.writeFileSync(configPath, JSON.stringify(config))
  console.log('CLIPBOARD_OUTPUT ' + output)
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
  delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const child = require('node:child_process').spawn(require('electron'), [__filename, configPath, '--user-data-dir=' + config.profile, '--provider-chain-test'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const fd = fs.openSync(path.join(output, 'process.log'), 'wx')
  child.stdout.on('data', data => fs.writeSync(fd, data)); child.stderr.on('data', data => fs.writeSync(fd, data))
  const exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
  fs.closeSync(fd)
  const report = JSON.parse(fs.readFileSync(path.join(output, 'result.json'), 'utf8'))
  const after = builtFiles(); report.builtUnchanged = JSON.stringify(before) === JSON.stringify(after)
  report.sourceUnchanged = sourceFingerprint() === source
  report.matchedBuildEvidence = path.relative(root, buildPath); report.sourceMatchesBuild = true
  report.originalOutput = previous.output; report.sourceSha256 = source
  const requests = fs.existsSync(requestLog) ? fs.readFileSync(requestLog, 'utf8').trim() : ''
  report.providerRequests = requests
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  assert.deepEqual(after, before); assert.equal(report.sourceUnchanged, true); assert.equal(requests, ''); assert.equal(exitCode, 0); assert.equal(report.status, 'Passed')
  console.log(JSON.stringify({ status: report.status, checks: report.checks, output }))
}
async function audit() {
  const { app, BrowserWindow, session } = require('electron')
  const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  assert(inside(path.join(root, 'tmp/storyboard-application-acceptance'), config.profile))
  assert(inside(path.join(root, 'output/storyboard-clipboard-acceptance'), config.output))
  assert.equal(app.getPath('userData'), config.profile)
  app.setAppPath(applicationRoot); app.setName('HoodMagic'); app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
  const result = { status: 'Unrun', checks: [], uiActions: [], network: [], captures: [] }
  let window, finished = false
  const done = error => {
    if (finished) return; finished = true
    result.status = error ? 'Failed' : 'Passed'; if (error) result.error = String(error.stack || error)
    fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify(result, null, 2))
    app.exit(error ? 1 : 0)
  }
  process.on('uncaughtException', done); process.on('unhandledRejection', done)
  require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected actual network request')))
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  const ev = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
  const wait = async (fn, label) => {
    const start = Date.now(); for (;;) { const value = await fn(); if (value) return value; if (Date.now() - start > 15000) throw Error('Timed out: ' + label); await delay(100) }
  }
  const capture = async name => {
    const filename = name + '.png'; fs.writeFileSync(path.join(config.output, filename), (await window.webContents.capturePage()).toPNG()); result.captures.push(filename)
  }
  // Preserve the original acceptance click contract; the helper must await its layout.
  const click = async (selector, textPattern) => {
    const point = await wait(() => ev((selector, textPattern) => {
      const element = [...document.querySelectorAll(selector)].find(element => element.getBoundingClientRect().width && !element.disabled && (!textPattern || new RegExp(textPattern).test(element.textContent || element.getAttribute('aria-label') || '')))
      if (!element) return; element.scrollIntoView({ block: 'nearest' }); const rect = element.getBoundingClientRect()
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    }, selector, textPattern), 'click ' + selector)
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point }); await delay(60)
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
    result.uiActions.push({ type: 'native-click', selector, textPattern, point }); await delay(180)
  }
  const check = async (id, fn) => {
    try { result.checks.push({ id, status: 'Passed', ...await fn() }) }
    catch (error) {
      result.checks.push({ id, status: 'Failed', error: String(error.stack || error) })
      result.failureDom = await ev(() => ({ text: document.body.innerText.slice(-10000), activeElement: document.activeElement?.outerHTML, cells: [...document.querySelectorAll('[role="gridcell"]')].map(element => ({ id: element.dataset.gridAddress, selected: element.getAttribute('aria-selected'), label: element.getAttribute('aria-label'), rect: element.getBoundingClientRect().toJSON() })) })).catch(() => undefined)
      await capture(id + '-failure').catch(() => {}); throw error
    }
  }
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (detail, callback) => { result.network.push({ method: detail.method, url: detail.url }); callback({ cancel: true }) })
    window = await wait(() => BrowserWindow.getAllWindows().find(window => /\/renderer\/index.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()), 'built window')
    window.setSize(1440, 1000); window.webContents.setBackgroundThrottling(false); window.show(); window.restore(); window.focus(); await delay(400)
    await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'trusted App preload')
    await click('.nav-list button', '分镜|Storyboard')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-books'))), 'catalog')
    const page = await ev(() => window.videoTool.listStoryboardBooks({ limit: 100 }))
    const index = page.items.findIndex(book => book.title === '隔离分镜验收 Synthetic shots'); assert(index >= 0)
    const bookId = page.items[index].bookId
    await click('.storyboard-book:nth-child(' + (index + 1) + ') .storyboard-book-open')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'original test book')
    await require('./storyboardClipboardApplicationCases.cjs')({ ev, check, wait, click, capture, window, result, delay, bookId })
    assert.equal(result.network.length, 0); done()
  }).catch(done)
  setTimeout(() => done(Error('Focused clipboard deadline exceeded')), 90000)
  import(pathToFileURL(path.join(applicationRoot, 'out/main/index.js')).href).catch(done)
}
;(process.versions.electron ? audit() : launch()).catch(error => { console.error(error); process.exitCode = 1 })
