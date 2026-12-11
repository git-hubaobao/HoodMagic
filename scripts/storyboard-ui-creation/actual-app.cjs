'use strict'

const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { actualCaseStatus } = require('./case-status.cjs')
const { createRequire } = require('node:module')
const { connect, wait, delay } = require('../media-in-app-editing/electron-driver.cjs')
const { fixtures } = require('../media-in-app-editing/fixtures.cjs')
const root = path.resolve(__dirname, '../..')
const applicationRoot = path.join(root, 'apps/video-tool')
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const relative = file => path.relative(root, file).replaceAll('\\', '/')
const contained = (base, file) => {
  const part = path.relative(path.resolve(base), path.resolve(file))
  if (!part || path.isAbsolute(part) || part === '..' || part.startsWith('..' + path.sep)) throw Error('Path is outside the isolated audit directory')
  return path.resolve(file)
}
const filesIn = directory => fs.existsSync(directory) ? fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name)
  return entry.isDirectory() ? filesIn(file) : entry.isFile() ? [file] : []
}) : []
const identity = files => Object.fromEntries([...new Set(files)].sort().map(file => [relative(file), hash(file)]))
const sourceIdentity = () => identity([
  ...filesIn(path.join(applicationRoot, 'src')),
  ...fs.readdirSync(path.join(root, 'packages'), { withFileTypes: true }).filter(entry => entry.isDirectory()).flatMap(entry => [
    ...filesIn(path.join(root, 'packages', entry.name, 'src')),
    path.join(root, 'packages', entry.name, 'package.json'),
  ]),
  ...['package.json', 'pnpm-lock.yaml', 'apps/video-tool/package.json', 'apps/video-tool/electron.vite.config.ts', 'apps/video-tool/electron-builder.yml'].map(name => path.join(root, name)),
].filter(file => fs.existsSync(file)))
const git = args => cp.spawnSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).stdout.trim()

async function coldReadback(driver, prior, report) {
  const priorReadback = prior.coldExpected
  if (!priorReadback) throw Error('The earlier run did not save a concrete cold-reopen expectation')
  const current = await driver.evaluate(async expected => {
    const api = window.videoTool, books = {}, canvases = {}, audio = {}, preferences = {}
    for (const id of Object.keys(expected.books || {})) books[id] = await api.getStoryboardBook(id)
    for (const id of Object.keys(expected.canvases || {})) canvases[id] = await api.getWorkflowForCanvasItem(id)
    for (const id of Object.keys(expected.audio || {})) audio[id] = await api.getChatAudioDraft(id)
    for (const [key, value] of Object.entries(expected.preferences || {})) preferences[key] = { request: value.request, value: await api.getStoryboardViewPreferences(value.request) }
    return { books, canvases, audio, preferences }
  }, priorReadback)
  assert.deepEqual(current, priorReadback, 'Stable book/row/cell/draft/layout and Canvas/audio data must survive a new process')
  report.coldExpected = current
  report.observations.push({ id: 'cold-reopen-data', ux: ['UX-50'], status: 'Passed',
    reason: 'New isolated process returned the exact acknowledged documents, Canvas graphs and Chat audio drafts from the earlier run.',
    priorReport: prior.output, evidenceClass: 'Actual isolated App + production Main/SQLite' })
  await driver.capture('cold-reopen-current-app')
}

async function captureColdExpected(driver, report) {
  return driver.evaluate(async requests => {
    const api = window.videoTool, books = {}, canvases = {}, audio = {}, preferences = {}
    const page = await api.listStoryboardBooks({ limit: 100 })
    const items = page.items || page.books || []
    for (const book of items) books[book.bookId] = await api.getStoryboardBook(book.bookId)
    const session = await api.getSessionState()
    for (const item of session.workspaceItems) {
      if (item.kind === 'canvas') canvases[item.id] = await api.getWorkflowForCanvasItem(item.id)
      if (item.kind === 'chat') audio[item.id] = await api.getChatAudioDraft(item.id)
    }
    for (const request of requests) preferences[request.bookId + ':' + request.hostId] = { request, value: await api.getStoryboardViewPreferences(request) }
    return { books, canvases, audio, preferences }
  }, [report.table, report.extended, report.keyboard, report.text_media, report.large_table, report.interaction_edges, report.ui_boundaries, report.dual_host].flatMap(value => value?.coldPreferenceRequests || []))
}

async function run() {
  const option = name => process.argv.find(value => value.startsWith('--' + name + '='))?.slice(name.length + 3)
  const phase = option('phase') || 'all'
  if (!['all', 'table', 'audio', 'video', 'extended', 'keyboard', 'text_media', 'large_table', 'interaction_edges', 'ui_boundaries', 'dual_host', 'audio_boundaries', 'source_barrier', 'source_barrier_conflict', 'seedance_seed', 'seedance', 'cold'].includes(phase)) throw Error('Unknown phase')
  const temporaryRoot = path.join(root, 'tmp/sb-app')
  const evidenceRoot = path.join(root, 'output/storyboard-ui-implementation-20261017/actual-app')
  fs.mkdirSync(temporaryRoot, { recursive: true }); fs.mkdirSync(evidenceRoot, { recursive: true })
  const priorFile = option('prior') ? contained(evidenceRoot, path.resolve(root, option('prior'))) : undefined
  const prior = priorFile ? JSON.parse(fs.readFileSync(priorFile, 'utf8')) : undefined
  if (['cold', 'seedance'].includes(phase) && !prior) throw Error('Cold reopen and historical migration require --prior=<this runner report>')
  const temporary = prior ? contained(temporaryRoot, path.dirname(prior.profile)) : fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const profile = path.join(temporary, 'profile')
  if (prior && path.resolve(prior.profile).toLowerCase() !== profile.toLowerCase()) throw Error('Prior report profile is inconsistent')
  fs.mkdirSync(profile, { recursive: true })
  const output = fs.mkdtempSync(path.join(evidenceRoot, (process.argv.includes('--packaged') ? 'packaged-' : 'development-') + phase + '-'))
  const packaged = process.argv.includes('--packaged')
  const config = { root, applicationRoot, temporary, profile, output, packaged, phase, failFast: process.argv.includes('--fail-fast'),
    retainInspectorPromises: true, bootstrapSettleMs: 2000, fixtureFile: path.join(temporary, 'provider-chain.json'), requestLog: path.join(output, 'provider-requests.ndjson') }
  const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = packaged ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe') : requireApp('electron')
  const buildFiles = packaged ? [path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')] : filesIn(path.join(applicationRoot, 'out'))
  const report = { startedAt: new Date().toISOString(), status: 'Blocked', output, profile, phase, packaged,
    evidenceClass: 'Current actual Electron App; synthetic run-local transport; production Main/SQLite',
    source: { branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']), status: git(['status', '--short']), files: sourceIdentity() },
    build: { executable, executableSha256: hash(executable), files: identity(buildFiles) },
    harness: identity([__filename, ...filesIn(__dirname), path.join(root, 'scripts/media-in-app-editing/electron-driver.cjs'), path.join(root, 'scripts/media-in-app-editing/fixtures.cjs')]),
    observations: [], inputs: [], actions: [], captures: [], readbacks: [], geometry: [],
    nativeWindowsIme: 'Unrun', nativeWindowsDpi: 'Unrun', realProviders: 'Unrun', nativeOsFilePickerKeys: 'Unrun' }
  let driver, child, timeout, processLog = ''
  const save = () => {
    report.counts = Object.fromEntries(['Passed', 'Failed', 'Blocked', 'Unrun'].map(s => [s, report.observations.filter(x => x.status === s).length]))
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
  }
  try {
    if (!buildFiles.length || buildFiles.some(file => !fs.existsSync(file))) throw Error('Current build is unavailable')
    let media
    if (prior) {
      const transport = JSON.parse(fs.readFileSync(config.fixtureFile, 'utf8'))
      transport.logPath = config.requestLog
      fs.writeFileSync(config.fixtureFile, JSON.stringify(transport))
      media = { image: fs.readFileSync(path.join(temporary, 'portrait.png')).toString('base64'), video: fs.readFileSync(path.join(temporary, 'portrait.mp4')).toString('base64') }
    } else media = await fixtures(config)
    if (!prior && ['all', 'text_media'].includes(phase)) report.textMediaPreparation = await require('./text-media.cjs').prepareTextMediaFixture(config)
    if (phase === 'seedance') report.seedancePreparation = await require('./seedance.cjs').prepareSeedanceProfile(config, prior)
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    const args = [...(packaged ? [] : [applicationRoot]), '--user-data-dir=' + profile, '--provider-chain-test', '--inspect=127.0.0.1:' + config.port, '--use-angle=d3d11-warp']
    report.launch = { args, fixture: config.fixtureFile, fixtureSha256: hash(config.fixtureFile) }; save()
    child = cp.spawn(executable, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', data => { processLog += data }); child.stderr.on('data', data => { processLog += data })
    child.once('error', error => { report.launchError = String(error) })
    timeout = setTimeout(() => { report.timeout = true; save(); child.kill() }, Math.max(30000, Number(option('timeout-ms') || 1200000)))
    driver = await connect(config, child, report)
    await driver.surface(1440, 960, 1)
    await wait(() => driver.evaluate(() => !!window.videoTool && document.readyState === 'complete'), 'current App ready')
    console.log(JSON.stringify({ event: 'connected', output, profile, executable: report.runtime.executable, isPackaged: report.runtime.isPackaged }))
    if (phase === 'cold') {
      await coldReadback(driver, prior, report)
      await require('./cold-ui.cjs').verifyColdInteractiveState({ driver, prior, report, wait, assert })
      if (prior.audioBoundaries) await require('./audio-boundaries.cjs').verifyColdAudioBoundaryState({ driver, config, report, wait, assert, prior })
      if (prior.seedance?.stage === 'verified') report.seedance = await require('./seedance.cjs').verifySeedanceColdReopen({ driver, config, report, wait, assert, prior })
    }
    else {
      if (['seedance_seed', 'seedance'].includes(phase)) {
        report.seedance = await require('./seedance.cjs').runSeedanceCases({ driver, config, report, wait, assert })
        save(); console.log(JSON.stringify({ event: 'phase-finished', phase, counts: report.counts }))
      }
      for (const [name, fn] of [['table', 'runTableCanvasCases'], ['audio', 'runAudioCases'], ['video', 'runVideoCases'], ['extended', 'runExtendedCanvasCases'], ['keyboard', 'runTableKeyboardCases'], ['text_media', 'runTextMediaCases'], ['large_table', 'runLargeTableCases'], ['interaction_edges', 'runInteractionEdges'], ['ui_boundaries', 'runUiBoundaries'], ['dual_host', 'runDualHostConflict'], ['audio_boundaries', 'runAudioBoundaryCases'], ['source_barrier', 'runSourceBarrierCases'], ['source_barrier_conflict', 'runSourceBarrierConflictCases']]) {
        if (phase !== 'all' && phase !== name) continue
        const file = path.join(__dirname, name === 'source_barrier_conflict' ? 'source-barrier-conflict.cjs' : name === 'source_barrier' ? 'source-barrier.cjs' : name === 'ui_boundaries' ? 'ui-boundaries.cjs' : name === 'dual_host' ? 'dual-host-conflict.cjs' : name === 'audio_boundaries' ? 'audio-boundaries.cjs' : name === 'interaction_edges' ? 'interaction-edges.cjs' : name === 'large_table' ? 'large-table.cjs' : name === 'text_media' ? 'text-media.cjs' : name === 'keyboard' ? 'table-keyboard.cjs' : ['table', 'extended'].includes(name) ? name + '-canvas.cjs' : name + '.cjs')
        if (!fs.existsSync(file)) throw Error('Required actual App case module missing: ' + file)
        console.log(JSON.stringify({ event: 'phase-start', phase: name }))
        report[name] = await require(file)[fn]({ driver, config, report, wait, assert, media })
        save(); console.log(JSON.stringify({ event: 'phase-finished', phase: name, counts: report.counts }))
      }
      await driver.key('Escape'); await driver.key('S', ['control']); await delay(500)
      report.coldExpected = await captureColdExpected(driver, report)
      save()
    }
    report.status = actualCaseStatus(report.observations)
    if (report.observations.length === 0) report.error = 'No actual App observations were recorded; refusing an empty Passed report.'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error?.stack || error)
    if (driver) {
      await driver.capture('runtime-failure').catch(() => {})
      const dom = await driver.evaluate(() => ({ text: document.body.innerText, html: document.body.outerHTML })).catch(() => null)
      fs.writeFileSync(path.join(output, 'runtime-failure-dom.json'), JSON.stringify(dom, null, 2))
    }
  } finally {
    clearTimeout(timeout)
    if (driver) {
      try { await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 500); return true }) }
      catch (error) { report.closeRequestError = String(error) }
      await driver.finish().catch(error => { report.cleanupError = String(error) })
    }
    if (child && child.exitCode === null) {
      await Promise.race([new Promise(resolve => child.once('close', resolve)), delay(15000)])
      if (child.exitCode === null) { report.termination = 'Owned audit child did not close gracefully'; child.kill(); report.status = 'Failed' }
      else if (child.exitCode === 0) report.termination = 'Graceful quit of this runner child'
    }
    if (child) {
      report.childExitCode = child.exitCode
      report.childSignalCode = child.signalCode
      if (child.exitCode !== 0 || child.signalCode) {
        report.status = 'Failed'
        report.termination = `Owned audit child exited abnormally (code=${child.exitCode}, signal=${child.signalCode})`
      }
    }
    if (JSON.stringify(identity(buildFiles)) !== JSON.stringify(report.build.files)) { report.status = 'Blocked'; report.buildChanged = true }
    if (JSON.stringify(sourceIdentity()) !== JSON.stringify(report.source.files)) { report.status = 'Blocked'; report.sourceChanged = true }
    if (report.network?.length) { report.status = 'Failed'; report.observations.push({ id: 'unexpected-network', status: 'Failed', reason: 'Unexpected network observed and renderer request blocked', detail: report.network }) }
    report.finishedAt = new Date().toISOString(); save()
    fs.writeFileSync(path.join(output, 'ACCEPTANCE.md'), ['# Storyboard UI and creation — actual App', '',
      `Executed subset: **${report.status}**. Packaged EXE: ${packaged}. Phase: ${phase}.`,
      `Profile: ${profile}`, `HEAD: ${report.source.head}`, '',
      'Each case uses the current actual Electron App. Provider calls use the explicit run-local synthetic transport. Native IME, native DPI, OS picker keys and real providers remain Unrun.', '',
      '| Case | Status | Evidence / reason |', '| --- | --- | --- |',
      ...report.observations.map(row => `| ${row.id} | ${row.status} | ${String(row.reason || '').replace(/\|/g, '/').replace(/\r?\n/g, ' ')} |`), '',
      report.error || '', `Process close: ${report.termination || 'No running child'}`, ''].join('\n'))
    console.log(JSON.stringify({ status: report.status, counts: report.counts, output, profile, error: report.error, termination: report.termination }))
    process.exitCode = report.status === 'Passed' ? 0 : 1
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
