'use strict'

// Opt-in real Settings lifecycle acceptance. Reuses the installed Electron and
// current verified build; never compiles, packages, calls suppliers, or uploads.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { inside, parseOptions, assertBuildEvidence } = require('./provider-workspace-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const CHECKS = Object.freeze([
  'native-manual-connection', 'native-manual-model-default', 'google-native-directory',
  'builtin-no-invented-models', 'ark-seed-independent-drafts', 'bailian-service-roots',
  'full-restart-persistence', 'request-boundary',
])
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
function aggregate(checks) {
  if (checks.some(row => row.status === 'Failed')) return 'Failed'
  if (checks.some(row => row.status === 'Blocked')) return 'Blocked'
  return CHECKS.every(id => checks.some(row => row.id === id && row.status === 'Passed')) ? 'Passed' : 'Unrun'
}
function productFingerprint() {
  const names = [...new Set(cp.execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean))].sort()
  const hash = crypto.createHash('sha256')
  for (const name of names) {
    if (!/^(?:apps\/|packages\/|scripts\/|[^/]+\.(?:json|ya?ml|cjs|mjs))/.test(name)) continue
    const file = path.join(root, name)
    hash.update(name)
    hash.update(fs.existsSync(file) && fs.lstatSync(file).isFile() ? fs.readFileSync(file) : '<absent>')
  }
  return hash.digest('hex')
}
function fileTree(directory) {
  const result = {}
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      assert.equal(entry.isSymbolicLink(), false, 'Built output must not contain links')
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) result[path.relative(directory, file)] = sha(fs.readFileSync(file))
    }
  }
  walk(directory)
  return result
}
const readRequests = file => fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
function fixtureRoutes() {
  return [{
    host: 'generativelanguage.googleapis.com', method: 'GET', path: '/v1beta/models',
    json: { models: [
      { name: 'models/gemini-3.8-flash', displayName: 'Native Google reviewed text' },
      { name: 'models/gemini-native-unreviewed', displayName: 'Native Google unreviewed' },
    ] },
  }]
}
function assertFixtureRequests(requests) {
  assert.equal(requests.length, 1, 'Only the explicit Google directory read is allowed')
  for (const request of requests) {
    assert.equal(request.host, 'generativelanguage.googleapis.com')
    assert.equal(request.method, 'GET')
    assert.equal(request.path, '/v1beta/models')
    assert.equal(request.matched, true)
    assert.equal(request.model, undefined, 'Settings must not submit a generation')
  }
}
async function run(options) {
  const fingerprint = productFingerprint()
  const evidence = JSON.parse(fs.readFileSync(options.buildEvidence, 'utf8'))
  assertBuildEvidence(evidence, fingerprint)
  const built = path.join(applicationRoot, 'out')
  const builtFiles = fileTree(built)
  assert.ok(builtFiles['main' + path.sep + 'index.js'], 'Verified built Main is required')
  const req = createRequire(path.join(applicationRoot, 'package.json'))
  const temporaryRoot = path.join(root, 'tmp/provider-settings-lifecycle')
  fs.mkdirSync(temporaryRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/provider-settings-lifecycle', path.basename(temporary))
  assert(inside(path.join(root, 'tmp'), profile) && inside(path.join(root, 'output'), output))
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  const report = {
    version: 1, status: 'Unrun', startedAt: new Date().toISOString(), output,
    productSha256: fingerprint, builtFiles, buildEvidence: path.relative(root, options.buildEvidence),
    evidenceClass: 'Actual built Main/Preload/Renderer; native Settings input; read-only IPC observations; synthetic transport',
    checks: CHECKS.map(id => ({ id, status: 'Unrun' })), phases: [], captures: [],
    realSuppliers: 'Unrun', packaging: 'Unrun', physicalWindowsIme: 'Unrun',
    limitations: ['No semantic IPC fixture writes.', 'No provider generation, upload or account authorization is tested.',
      'Bailian service/root routing is covered; no nonexistent native advanced-protocol control is asserted.',
      'The built application is supplied by separate successful build/check evidence.'],
  }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  save(); console.log('ACCEPTANCE_OUTPUT ' + output)
  try {
    for (const phase of ['current', 'restart']) {
      const requestLog = path.join(output, phase + '-requests.ndjson')
      const fixture = path.join(temporary, phase + '-transport.json')
      const config = path.join(temporary, phase + '.json')
      fs.writeFileSync(fixture, JSON.stringify({ logPath: requestLog, captureNativeRequests: true, routes: fixtureRoutes() }))
      fs.writeFileSync(config, JSON.stringify({ root, applicationRoot, profile, output, phase, requestLog }))
      const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
      delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
      const fd = fs.openSync(path.join(output, phase + '-process.log'), 'wx')
      const child = cp.spawn(req('electron'), [
        path.join(applicationRoot, 'src/test-support/providerSettingsApplicationAudit.cjs'), config,
        '--user-data-dir=' + profile, '--provider-chain-test',
      ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.on('data', bytes => fs.writeSync(fd, bytes))
      child.stderr.on('data', bytes => fs.writeSync(fd, bytes))
      const timeout = setTimeout(() => child.kill(), 480000)
      let exitCode
      try { exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }) }
      finally { clearTimeout(timeout); fs.closeSync(fd) }
      const resultPath = path.join(output, phase + '-result.json')
      const result = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8'))
        : { status: 'Failed', error: 'Electron did not produce a terminal phase report', checks: [] }
      report.phases.push({ phase, exitCode, ...result })
      for (const row of result.checks) {
        const target = report.checks.find(check => check.id === row.id)
        if (target) Object.assign(target, row)
      }
      report.captures.push(...(result.captures ?? []))
      report.status = aggregate(report.checks); save()
      assert.equal(exitCode, 0, result.error || phase + ' did not exit cleanly')
      assert.equal(result.status, 'Passed')
      if (phase === 'current') assert.equal(result.restartPrepared, true)
    }
    const requests = ['current', 'restart'].flatMap(phase => readRequests(path.join(output, phase + '-requests.ndjson')))
    assertFixtureRequests(requests)
    assert.equal(readRequests(path.join(output, 'restart-requests.ndjson')).length, 0, 'Restart must not repeat discovery')
    report.requests = requests
    Object.assign(report.checks.find(row => row.id === 'request-boundary'), { status: 'Passed', requestCount: requests.length })
    assert.deepEqual(fileTree(built), builtFiles, 'Built files changed during acceptance')
    assert.equal(productFingerprint(), fingerprint, 'Source changed during acceptance')
    report.sourceUnchanged = true
    report.status = aggregate(report.checks)
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
  }
  report.finishedAt = new Date().toISOString(); save()
  console.log('ACCEPTANCE_RESULT ' + report.status + ' ' + path.join(output, 'report.json'))
  process.exitCode = report.status === 'Passed' ? 0 : 1
}
module.exports = { CHECKS, aggregate, fixtureRoutes, assertFixtureRequests }
if (require.main === module) {
  const options = parseOptions(process.argv.slice(2))
  if (options.selfTest) {
    assert.equal(aggregate(CHECKS.map(id => ({ id, status: 'Passed' }))), 'Passed')
    assert.equal(aggregate([]), 'Unrun')
    assert.equal(aggregate([{ id: CHECKS[0], status: 'Failed' }]), 'Failed')
    assertFixtureRequests([{ host: 'generativelanguage.googleapis.com', method: 'GET', path: '/v1beta/models', matched: true }])
    assert.throws(() => assertFixtureRequests([]))
    assert.throws(() => assertFixtureRequests([{ host: 'api.minimax.cn', method: 'GET', path: '/v1/models', matched: true }]))
    assert.throws(() => assertFixtureRequests([{ host: 'generativelanguage.googleapis.com', method: 'POST', path: '/v1beta/models', matched: true }]))
    assert.equal(fixtureRoutes().length, 1)
    console.log('SETTINGS_LIFECYCLE_RUNNER_SELF_TEST_PASSED (not App acceptance)')
  } else if (options.run) run(options).catch(error => { console.error(error); process.exitCode = 1 })
  else console.log('Usage: node scripts/provider-settings-lifecycle-acceptance.cjs --run --build-evidence=output/verification/<successful-build>.json\nPure runner validation: --self-test. This runner never builds or packages.')
}
