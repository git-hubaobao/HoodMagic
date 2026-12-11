'use strict'

const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const { fixtures } = require('./media-in-app-editing/fixtures.cjs')
const { resolveOptionalAuditInput } = require('./lib/audit-reference-inputs.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const digest = file => fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
const git = args => cp.spawnSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).stdout.trim()

const help = `
Media in-app editing actual Electron acceptance (no build / no package).
  node scripts/verify-media-in-app-editing.cjs --baseline --zero-only
  node scripts/verify-media-in-app-editing.cjs --zero-only
  node scripts/verify-media-in-app-editing.cjs
  node scripts/verify-media-in-app-editing.cjs --packaged
Options:
  --baseline     Label existing build as defect baseline; does not weaken assertions.
  --zero-only    Run fresh zero-entry keyboard reproduction only.
  --quick        Skip the size/theme/language/zoom cross-product, explicitly Unrun.
  --skip-fullscreen Run other paths while separately marking fullscreen Unrun.
  --fail-fast    Stop at the first runtime assertion failure for diagnosis.
  --packaged     Launch actual release/win-unpacked/HoodMagic.exe, isPackaged=true.
  --related-evidence=PATH Attach another agent's saved report, without promoting it to App evidence.
  --component-evidence=PATH Optional separate component JSON checks; never read from an old default run.
  --main-tests-log=PATH Optional separate Main test log; not actual App coverage.
  --timeout-ms=N Overall process budget (default 900000).
Outputs: output/media-in-app-editing-2026-10-12/run-*/.
Fresh profile and media: tmp/media-audit/run-<6char>/ (short Windows paths).
Uses official run-local ProviderChainTestTransport. No real credentials/network.
Native Windows IME, native Windows DPI and real providers remain Unrun.
The Main inspector binds to 127.0.0.1 on a random port for this process only.
`

async function run() {
  if (process.argv.includes('--help')) { console.log(help); return }
  const option = key => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3)
  const componentEvidence = resolveOptionalAuditInput(root, option('component-evidence'), 'Component evidence')
  const mainTestsLog = resolveOptionalAuditInput(root, option('main-tests-log'), 'Main test log')
  const temporaryRoot = path.join(root, 'tmp/media-audit')
  const evidenceRoot = path.join(root, 'output/media-in-app-editing-2026-10-12')
  fs.mkdirSync(temporaryRoot, { recursive: true })
  fs.mkdirSync(evidenceRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const output = path.join(evidenceRoot, `run-${new Date().toISOString().replace(/[:.]/g, '-')}-${path.basename(temporary).slice(4)}`)
  fs.mkdirSync(output)
  const packaged = process.argv.includes('--packaged')
  const config = { root, applicationRoot, temporary, output, packaged, componentEvidence, mainTestsLog,
    baseline: process.argv.includes('--baseline'), zeroOnly: process.argv.includes('--zero-only'),
    quick: process.argv.includes('--quick'), skipFullscreen: process.argv.includes('--skip-fullscreen'),
    failFast: process.argv.includes('--fail-fast'), profile: path.join(temporary, 'profile'),
    fixtureFile: path.join(temporary, 'provider-chain.json'), requestLog: path.join(output, 'provider-requests.ndjson') }
  fs.mkdirSync(config.profile)
  const requireApp = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = packaged ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe') : requireApp('electron')
  const buildEntry = packaged ? path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
    : path.join(applicationRoot, 'out/main/index.js')
  const buildFiles = packaged ? [buildEntry] : [buildEntry, ...['preload', 'renderer'].flatMap(directory => {
    const base = path.join(applicationRoot, 'out', directory)
    return fs.existsSync(base) ? fs.readdirSync(base, { recursive: true, withFileTypes: true })
      .filter(x => x.isFile()).map(x => path.join(x.parentPath || x.path, x.name)) : []
  })]
  const buildHashes = Object.fromEntries(buildFiles.map(file => [path.relative(root, file), digest(file)]))
  const relatedEvidence = process.argv.filter(x => x.startsWith('--related-evidence=')).map(x => {
    const file = path.resolve(root, x.slice('--related-evidence='.length))
    const relative = path.relative(root, file)
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw Error('Related evidence must stay within repository')
    return { file, exists: fs.existsSync(file), sha256: digest(file),
      evidenceClass: 'Other agent saved report; separately attributed, never actual App coverage',
      ...(fs.existsSync(file) ? { contents: fs.readFileSync(file, 'utf8') } : { status: 'Unrun' }) }
  })
  const report = { status: 'Blocked', startedAt: new Date().toISOString(), command: process.argv,
    output, profile: config.profile, baseline: config.baseline, packaged,
    evidenceClass: packaged ? 'packaged actual EXE + synthetic provider' : 'development production build + synthetic provider',
    sourceIdentity: { branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']),
      status: git(['status', '--short']), diffStat: git(['diff', '--stat']) },
    buildIdentity: { executable, executableSha256: digest(executable), file: buildEntry, sha256: digest(buildEntry), files: buildHashes },
    relatedEvidence,
    observations: [], inputs: [], actions: [], captures: [], readbacks: [], geometry: [],
    nativeWindowsIme: 'Unrun', nativeWindowsDpi: 'Unrun', realProviders: 'Unrun',
    build: 'Unrun', packaging: 'Unrun', visualManualReview: 'Unrun' }
  let child, driver, timeout, processLog = ''
  try {
    if (!fs.existsSync(executable) || !fs.existsSync(buildEntry)) throw Error('Existing production build/EXE missing; runner never builds or packages')
    const media = await fixtures(config)
    const server = net.createServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise(resolve => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const args = [...(packaged ? [] : [applicationRoot]), `--user-data-dir=${config.profile}`,
      '--provider-chain-test', `--inspect=127.0.0.1:${config.port}`, '--use-angle=d3d11-warp']
    fs.writeFileSync(path.join(output, 'run-manifest.json'), JSON.stringify({ ...report, args,
      harnessHashes: Object.fromEntries([__filename, ...fs.readdirSync(path.join(__dirname, 'media-in-app-editing'))
        .filter(x => x.endsWith('.cjs')).map(x => path.join(__dirname, 'media-in-app-editing', x))]
        .map(file => [path.relative(root, file), digest(file)])) }, null, 2))
    child = cp.spawn(executable, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', data => { processLog += data })
    child.stderr.on('data', data => { processLog += data })
    child.once('error', error => { report.launchError = String(error) })
    const budget = Number(process.argv.find(x => x.startsWith('--timeout-ms='))?.split('=')[1] || 900000)
    timeout = setTimeout(() => {
      report.timeout = true
      fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
      child.kill()
    }, Math.max(30000, budget))
    driver = await connect(config, child, report)
    await require('./media-in-app-editing/scenario.cjs').run(config, driver, media, report)
    report.status = report.observations.some(x => x.status === 'Failed') ? 'Failed'
      : report.observations.some(x => x.status === 'Blocked') ? 'Blocked' : 'Passed'
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
  } catch (error) {
    report.error = String(error.stack || error)
    report.status = report.observations.some(x => x.status === 'Failed') ? 'Failed' : 'Blocked'
    if (driver) {
      await driver.capture('runtime-failure').catch(() => {})
      const snapshot = await driver.evaluate(() => ({ text: document.body.innerText,
        dialogs: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map(e => e.outerHTML),
        entries: [...document.querySelectorAll('.workspace-item-select')].map(e => ({
          text: e.textContent, label: e.getAttribute('aria-label'), visible: !!e.getClientRects().length })) })).catch(() => null)
      fs.writeFileSync(path.join(output, 'runtime-failure-dom.json'), JSON.stringify(snapshot, null, 2))
    }
  } finally {
    clearTimeout(timeout)
    if (driver) await driver.finish().catch(error => { report.cleanupError = String(error) })
    // Only this script's child process is stopped; no user's running App is touched.
    if (child && child.exitCode === null) {
      child.kill()
      await Promise.race([new Promise(resolve => child.once('close', resolve)), new Promise(resolve => setTimeout(resolve, 5000))])
    }
    if (buildFiles.some(file => digest(file) !== buildHashes[path.relative(root, file)])) {
      report.buildChanged = true
      report.status = 'Blocked'; report.error = 'Build changed during this run; rerun without mixing build identities'
    }
    if (report.network?.length) {
      report.status = 'Failed'
      report.observations.push({ id: 'network', status: 'Failed', reason: 'Unexpected network was blocked/observed', detail: report.network })
    }
    report.finishedAt = new Date().toISOString()
    const required = [
      ...['chat', 'canvas'].flatMap(scope => ['image', 'video'].flatMap(kind =>
        ['preview', 'edit'].map(mode => `${scope}-${kind}-${mode}-ui`))),
      'chat-zero-native-type', 'canvas-zero-native-type', 'chat-video-save-chain', 'canvas-video-save-chain',
      'canvas-saved-target-direct-reopen',
      'canvas-legacy-saved-target-direct-reopen',
      'chat-native-mask-save-synthetic-edit', 'canvas-native-mask-save-synthetic-edit',
      'chat-dirty-navigation-main-close', 'canvas-dirty-navigation-main-close',
      'history-import-source-callers', 'actual-project-imported-history-media', 'canvas-native-generation-history',
      'source-scope-trust', 'same-webcontents-playback',
      ...require('./media-in-app-editing/failure-scenario.cjs').requiredObservations,
      ...require('./media-in-app-editing/preview-controls-scenario.cjs').requiredObservations,
      ...['chat', 'canvas'].map(scope => `${scope}-input-two-frame-main-save-reopen`),
    ]
    for (const id of required) if (!report.observations.some(x => x.id === id)) {
      report.observations.push({ id, status: config.zeroOnly ? 'Unrun' : report.error ? 'Blocked' : 'Failed',
        reason: config.zeroOnly ? 'Explicit zero-only run' : report.error ? 'Runtime interrupted before this requirement' : 'Required scenario was not reached' })
    }
    if (report.buildChanged) report.status = 'Blocked'
    else if (report.observations.some(x => x.status === 'Failed')) report.status = 'Failed'
    else if (report.observations.some(x => x.status === 'Blocked')) report.status = 'Blocked'
    report.acceptanceCompleteness = required.every(id => {
      const rows = report.observations.filter(x => x.id === id)
      return rows.length > 0 && rows.every(x => x.status === 'Passed')
    }) && !report.observations.some(x => x.status === 'Failed' || x.status === 'Blocked')
      ? 'Passed automated core matrix; optional separate evidence, IME/DPI/real-provider reported separately; screenshot visual judgement is human'
      : config.zeroOnly ? 'Unrun full acceptance; zero-only subset' : 'Incomplete; inspect per-case Failed/Blocked/Unrun'
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
    report.counts = Object.fromEntries(['Passed', 'Failed', 'Blocked', 'Unrun'].map(status =>
      [status, report.observations.filter(x => x.status === status).length]))
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
    fs.writeFileSync(path.join(output, 'ACCEPTANCE.md'), [
      '# Media in-app editing actual Electron acceptance', '',
      `Automated executed subset: **${report.status}**. Baseline: ${config.baseline}. Packaged actual EXE: ${packaged}.`,
      `Build SHA256: ${report.buildIdentity.sha256}. HEAD: ${report.sourceIdentity.head}.`,
      `Isolated profile: ${config.profile}`, '',
      `Acceptance completeness: ${report.acceptanceCompleteness}`, '',
      'The executed subset status never promotes Unrun rows to Passed. No build/package is run by this script.',
      'All clicks/keys use actual Electron sendInputEvent. DOM evaluation only observes state, subscribes events or calls public fixture/readback APIs.',
      'Native Windows IME, native Windows DPI, real providers: **Unrun**. Actual screenshots await human visual judgement; geometry assertions are automated.',
      'App zoom is Electron setZoomFactor, not native OS DPI. Chinese paste is a paste test, not IME.', '',
      '| Check | Status | Evidence / limitation |', '| --- | --- | --- |',
      ...report.observations.map(x => `| ${x.id} | ${x.status} | ${x.reason.replace(/\|/g, '/').replace(/\r?\n/g, ' ')} |`),
      '', ...(report.error ? [`Runtime issue: ${report.error}`] : []),
      '', ...relatedEvidence.map(x => `Related separate evidence: ${x.file} (exists=${x.exists}, SHA256=${x.sha256})`),
    ].join('\n'))
    console.log(`MEDIA_IN_APP_EDITING_${report.status.toUpperCase()} ${output}`)
    process.exitCode = report.status === 'Passed' ? 0 : report.status === 'Failed' ? 1 : 2
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
