'use strict'
// Bundles only the test fixture. Uses the existing application build unchanged.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const { createRequire, isBuiltin } = require('node:module')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const args = process.argv.slice(2)
const option = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const inside = (parent, target) => {
  const relative = path.relative(path.resolve(parent), path.resolve(target))
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
}
function buildIdentity() {
  const files = []
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(absolute)
      else files.push({ path: path.relative(applicationRoot, absolute).replaceAll('\\', '/'),
        sha256: createHash('sha256').update(fs.readFileSync(absolute)).digest('hex'), size: fs.statSync(absolute).size })
    }
  }
  visit(path.join(applicationRoot, 'out'))
  files.sort((a, b) => a.path.localeCompare(b.path))
  return { sha256: createHash('sha256').update(JSON.stringify(files)).digest('hex'), files }
}
async function main() {
  let temporary = option('run-dir'), state
  if (temporary) {
    temporary = path.resolve(temporary)
    if (!inside(path.join(root, 'tmp/functional-ui-repair'), temporary)) throw Error('Unsafe run directory')
    state = JSON.parse(fs.readFileSync(path.join(temporary, 'run.json'), 'utf8'))
  } else {
    fs.mkdirSync(path.join(root, 'tmp/functional-ui-repair'), { recursive: true })
    temporary = fs.mkdtempSync(path.join(root, 'tmp/functional-ui-repair/run-'))
    const output = path.join(root, 'output/functional-ui-repair', path.basename(temporary))
    fs.mkdirSync(output, { recursive: true })
    const moduleDirectory = path.join(temporary, 'fixture-module')
    fs.mkdirSync(moduleDirectory)
    fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(moduleDirectory, 'node_modules'), 'junction')
    const { build } = await import(pathToFileURL(req.resolve('vite')).href)
    await build({ configFile: false, root: applicationRoot, publicDir: false, logLevel: 'error',
      build: { target: 'node24', minify: false, outDir: moduleDirectory, emptyOutDir: false,
        lib: { entry: path.join(applicationRoot, 'src/test-support/functionalUiRepairApplicationFixture.ts'),
          formats: ['es'], fileName: () => 'fixture.mjs' },
        rollupOptions: { external: id => isBuiltin(id) || ['sharp', 'music-metadata', 'yauzl', 'yazl'].includes(id) } } })
    const { createFunctionalUiRepairApplicationFixture } = await import(pathToFileURL(path.join(moduleDirectory, 'fixture.mjs')).href)
    const sourceRoot = path.join(temporary, 'originals')
    const fixture = await createFunctionalUiRepairApplicationFixture(sourceRoot)
    const packagePath = path.join(temporary, 'handoff.hoodproject')
    fs.copyFileSync(fixture.packagePath, packagePath)
    // Rename only this run's owned fixture originals. Imports cannot reach them.
    const offlineRoot = sourceRoot + '-unavailable'
    if (!inside(temporary, sourceRoot) || !inside(temporary, offlineRoot)) throw Error('Unsafe source isolation')
    fs.renameSync(sourceRoot, offlineRoot)
    const transportPath = path.join(temporary, 'transport.json')
    fs.writeFileSync(transportPath, JSON.stringify({ captureNativeRequests: true, localObjectStorage: true,
      logPath: path.join(output, 'provider-requests.ndjson'), routes: [
        ...['functional-ui-plain-edit-task', 'functional-ui-annotated-edit-task'].flatMap((id, index) => [
          { host: 'ark.cn-beijing.volces.com', method: 'POST', path: '/api/v3/contents/generations/tasks',
            requestIndex: index + 1, json: { id } },
          { host: 'ark.cn-beijing.volces.com', method: 'GET', path: '/api/v3/contents/generations/tasks/' + id,
            json: { id, status: 'succeeded',
              content: { video_url: 'https://functional-fixture.invalid/result.mp4' }, usage: { total_tokens: 23 } } },
        ]),
        { host: 'functional-fixture.invalid', method: 'GET', path: '/result.mp4',
          base64: fixture.providerResultVideo, contentType: 'video/mp4' },
      ] }))
    state = { root, applicationRoot, temporary, output, packagePath, fixture, transportPath }
    fs.writeFileSync(path.join(temporary, 'run.json'), JSON.stringify(state))
    fs.writeFileSync(path.join(output, 'fixture-selfcheck.json'), JSON.stringify(fixture.selfcheck, null, 2))
  }
  console.log(`Run directory: ${temporary}\nEvidence: ${state.output}`)
  if (args.includes('--prepare-only')) return
  if (!state.fixture.providerResultVideo ||
      state.fixture.providerResultVideo === state.fixture.media.video) throw Error('Prepared provider fixture requires distinct result video')
  const identity = buildIdentity()
  fs.writeFileSync(path.join(state.output, 'build-identity.json'), JSON.stringify(identity, null, 2))
  const phases = option('phases')?.split(',') || ['project', 'native', 'restart', 'ui', 'provider', 'reimport']
  const allowed = ['project', 'native', 'restart', 'reimport', 'ui', 'provider']
  if (phases.some(phase => !allowed.includes(phase))) throw Error('Unknown audit phase')
  const summaryPath = path.join(state.output, 'summary.json')
  const previous = fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath, 'utf8')) : undefined
  const summary = { kind: 'actual-electron-production-main-offline-fixture', build: identity.sha256,
    startedAt: previous?.build === identity.sha256 ? previous.startedAt : new Date().toISOString(),
    runDirectory: temporary,
    phases: previous?.build === identity.sha256 ? previous.phases.filter(phase => !phases.includes(phase.phase)) : [], limitations: [
      'No packaged EXE, real suppliers, physical Windows DPI, IME device or screen reader run.',
      'History is a synthetic portable fixture; generation requests use the production local test transport.',
    ] }
  for (const phase of phases) {
    if (buildIdentity().sha256 !== identity.sha256) {
      summary.phases.push({ phase, status: 'Blocked', reason: 'Application build changed during audit. Rerun on completed build.' })
      break
    }
    if (phase === 'reimport') {
      const sourceProfile = path.join(temporary, 'profile-project')
      const isolatedSource = sourceProfile + '-unavailable'
      if (!inside(temporary, sourceProfile) || !inside(temporary, isolatedSource)) throw Error('Unsafe profile isolation')
      if (fs.existsSync(sourceProfile) && !fs.existsSync(isolatedSource)) fs.renameSync(sourceProfile, isolatedSource)
    }
    const profile = path.join(temporary, ['native', 'restart', 'ui'].includes(phase) ? 'profile-project' : `profile-${phase}`)
    fs.mkdirSync(profile, { recursive: true })
    const configPath = path.join(temporary, `${phase}.json`)
    fs.writeFileSync(configPath, JSON.stringify({ ...state, phase, profile, build: identity.sha256 }))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: state.transportPath }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    const log = fs.openSync(path.join(state.output, `${phase}-process.log`), 'w')
    let exitCode
    try {
      const child = cp.spawn(req('electron'), [path.join(applicationRoot, 'src/test-support/functionalUiRepairApplicationAudit.cjs'),
        configPath, '--user-data-dir=' + profile, '--provider-chain-test'],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.on('data', bytes => { fs.writeSync(log, bytes); process.stdout.write(bytes) })
      child.stderr.on('data', bytes => fs.writeSync(log, bytes))
      const deadline = setTimeout(() => child.kill(), 420000)
      exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
      clearTimeout(deadline)
    } finally { fs.closeSync(log) }
    const resultPath = path.join(state.output, `${phase}-result.json`)
    const result = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8'))
      : { status: 'Failed', error: `Audit process exited ${exitCode} without result` }
    summary.phases.push({ phase, status: result.status, checks: result.checks, error: result.error })
    fs.writeFileSync(path.join(state.output, 'summary.json'), JSON.stringify(summary, null, 2))
    if (phase === 'project' && result.status !== 'Passed') {
      summary.stoppedAfterProjectFailure = true
      break
    }
    if (phase === 'project' && result.nativeSeedWorkflow) {
      const { seedFunctionalUiRepairNativeHistory } = await import(pathToFileURL(path.join(temporary, 'fixture-module/fixture.mjs')).href)
      if (!state.fixture.nativeMedia) throw Error('Prepare a fresh fixture with native generation media distinct from imported inputs')
      const native = await seedFunctionalUiRepairNativeHistory(profile, result.nativeSeedWorkflow, state.fixture.nativeMedia, result.nativeNodeIds)
      fs.writeFileSync(path.join(state.output, 'native-fixture-seeded.json'), JSON.stringify(native, null, 2))
    }
  }
  summary.finishedAt = new Date().toISOString()
  summary.buildUnchanged = buildIdentity().sha256 === identity.sha256
  summary.status = summary.buildUnchanged && summary.phases.every(phase => phase.status === 'Passed') ? 'Passed' : 'Failed'
  fs.writeFileSync(path.join(state.output, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`${summary.status}: ${state.output}`)
  if (summary.status !== 'Passed') process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
