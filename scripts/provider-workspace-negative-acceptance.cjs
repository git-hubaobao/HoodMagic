'use strict'

// Opt-in acceptance only. No build, installation, real account, upload, or package publication.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const inside = (parent, target) => {
  const value = path.relative(path.resolve(parent), path.resolve(target))
  return value !== '' && value !== '..' && !value.startsWith('..' + path.sep) && !path.isAbsolute(value)
}
const CHECKS = Object.freeze([
  'clone-unknown-reconcile', 'face-stale-and-invalid-interval', 'companion-local-recovery',
  'downstream-undo-import', 'narrow-canvas-zoom', 'reopen-identities', 'request-evidence',
])
function aggregate(checks) {
  if (checks.some(row => row.status === 'Failed')) return 'Failed'
  if (checks.some(row => row.status === 'Blocked')) return 'Blocked'
  return CHECKS.every(id => checks.some(row => row.id === id && row.status === 'Passed')) ? 'Passed' : 'Unrun'
}
function productFingerprint() {
  const names = [...new Set(cp.execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean))].sort()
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
  const entries = []
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw Error('Built output contains a link')
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) entries.push([path.relative(directory, file), sha(fs.readFileSync(file))])
    }
  }
  walk(directory)
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)))
}
function parseOptions(argv) {
  for (const arg of argv) if (!['--run', '--self-test', '--help'].includes(arg) && !arg.startsWith('--build-evidence=')) throw Error('Unknown option: ' + arg)
  if (argv.includes('--run') && argv.includes('--self-test')) throw Error('Choose --run or --self-test, not both')
  const evidence = argv.find(arg => arg.startsWith('--build-evidence='))?.slice('--build-evidence='.length)
  const buildEvidence = evidence && path.resolve(root, evidence)
  if (buildEvidence && !inside(path.join(root, 'output'), buildEvidence)) throw Error('Build evidence must be inside output/')
  if (argv.includes('--run') && !buildEvidence) throw Error('--run requires --build-evidence=output/verification/<successful-check>.json')
  return { run: argv.includes('--run'), selfTest: argv.includes('--self-test'), buildEvidence }
}
function assertBuildEvidence(evidence, fingerprint) {
  assert.equal(evidence.exitCode, 0, 'The referenced build/check did not pass')
  assert.equal(evidence.sourceUnchanged, true, 'Source changed during the referenced check')
  assert.ok(Array.isArray(evidence.command) && evidence.command.some(value => value === 'build' || value === 'check'), 'Evidence must include build or check')
  assert.equal(evidence.productSha256After, fingerprint, 'Source no longer matches the successful build/check')
}
function readRequests(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
}
function assertFixtureRequests(requests) {
  assert.ok(requests.length, 'No provider requests were observed')
  for (const request of requests) {
    if (request.host === 'storage.provider-chain.invalid') {
      assert.equal(request.method, 'PUT', 'Unexpected local object-storage action')
      assert.equal(request.matched, true)
      assert.ok(Number.isSafeInteger(request.size) && request.size > 0)
      continue // Strict local test dependency receipt; no actual network or credential.
    }
    assert.equal(request.matched, true, 'An unexpected provider route was attempted: ' + request.path)
    assert.ok(['api.minimax.cn', 'api-beijing.klingai.com', 'provider-workspace-fixture.invalid'].includes(request.host), 'Unexpected fixture host')
    assert.ok(['none', 'bearer-synthetic', 'api-key-synthetic'].includes(request.authType), 'Unexpected authentication type')
  }
}
function fixtureRoutes(media, phase) {
  const base = require('./provider-workspace-acceptance.cjs').fixtureRoutes(media, phase)
  const routes = base.filter(row => !['/v1/voice_clone', '/v1/get_voice', '/v1/videos/identify-face'].includes(row.path))
  routes.unshift(
    { host: 'api.minimax.cn', method: 'POST', path: '/v1/voice_clone', voiceCloneFixture: 'accept_then_lose_response' },
    { host: 'api.minimax.cn', method: 'POST', path: '/v1/get_voice', voiceCloneFixture: 'list_accepted' },
    { host: 'api-beijing.klingai.com', method: 'POST', path: '/v1/videos/identify-face', requestIndex: 1, delayMs: 6000,
      json: { code: 0, data: { session_id: 'stale-session', face_data: [{ face_id: 'stale-face', start_time: 0, end_time: 5000 }] } } },
    { host: 'api-beijing.klingai.com', method: 'POST', path: '/v1/videos/identify-face',
      json: { code: 0, data: { session_id: 'current-session', face_data: [{ face_id: 'current-face-1', start_time: 0, end_time: 5000 }, { face_id: 'current-face-2', start_time: 0, end_time: 5000 }] } } },
  )
  // A non-retryable local download failure occurs only after the audio GET succeeds.
  // The next explicit recovery downloads the same companion receipt, never another POST.
  if (phase === 'current') routes.unshift({
    host: 'provider-workspace-fixture.invalid', method: 'GET', path: '/video.mp4',
    requestIndex: 1, status: 403, json: { error: 'synthetic_companion_temporarily_unavailable' },
  })
  return routes
}
async function run(options) {
  const currentFingerprint = productFingerprint()
  const buildEvidence = JSON.parse(fs.readFileSync(options.buildEvidence, 'utf8'))
  assertBuildEvidence(buildEvidence, currentFingerprint)
  const built = path.join(applicationRoot, 'out')
  const buildFiles = fileTree(built)
  assert.ok(buildFiles['main' + path.sep + 'index.js'], 'Built Main is missing')
  const req = createRequire(path.join(applicationRoot, 'package.json'))
  fs.mkdirSync(path.join(root, 'tmp/provider-workspace-negative-acceptance'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/provider-workspace-negative-acceptance/run-'))
  const output = path.join(root, 'output/provider-workspace-negative-acceptance', path.basename(temporary))
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  const report = {
    version: 1, status: 'Unrun', output, startedAt: new Date().toISOString(), productSha256: currentFingerprint,
    buildEvidence: path.relative(root, options.buildEvidence), builtFiles: buildFiles,
    checks: CHECKS.map(id => ({ id, status: 'Unrun' })), phases: [], captures: [],
    evidenceClass: 'Real built Electron, synthetic local provider transport, semantic setup with separately recorded UI actions',
    coverage: 'Additional negative flows; does not replace the default eight-flow runner', paidProviders: 'Unrun', packaging: 'Unrun', nativeDpi: 'Unrun',
    limitations: ['This runner never builds or packages.', 'Local transport validates application behavior, not provider account authorization or output quality.', 'Synthetic audio/image/video do not contain a real person.', 'OS-native file chooser is stubbed; its interaction is not covered.'],
  }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  save(); console.log('ACCEPTANCE_OUTPUT ' + output)
  try {
    const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const encode = (name, args) => {
      const destination = path.join(temporary, name)
      const encoded = cp.spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-n', destination], { windowsHide: true, timeout: 30000 })
      assert.equal(encoded.status, 0, encoded.stderr?.toString())
      return destination
    }
    const files = {
      audio: encode('audio.mp3', ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-c:a', 'libmp3lame']),
      video: encode('video.mp4', ['-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=5', '-pix_fmt', 'yuv420p']),
      outputVideo: encode('generated-video.mp4', ['-f', 'lavfi', '-i', 'color=c=green:s=1280x720:d=5', '-pix_fmt', 'yuv420p']),
      clone: encode('clone.wav', ['-f', 'lavfi', '-i', 'sine=frequency=330:duration=12', '-ar', '24000', '-ac', '1']),
      image: path.join(temporary, 'image.png'),
    }
    await req('sharp')({ create: { width: 1024, height: 1024, channels: 3, background: '#5c7a9b' } }).png().toFile(files.image)
    const media = Object.fromEntries(['audio', 'video', 'image', 'outputVideo'].map(kind => [kind, fs.readFileSync(files[kind]).toString('base64')]))
    assert.notEqual(sha(Buffer.from(media.video, 'base64')), sha(Buffer.from(media.outputVideo, 'base64')), 'Generated video must not reuse an input original; retain the production collision guard')
    report.media = Object.fromEntries(Object.entries(files).map(([kind, file]) => [kind, { sha256: sha(fs.readFileSync(file)), bytes: fs.statSync(file).size }]))
    for (const phase of ['current', 'restart']) {
      const logPath = path.join(output, phase + '-requests.ndjson')
      const fixturePath = path.join(temporary, phase + '-transport.json')
      fs.writeFileSync(fixturePath, JSON.stringify({ localObjectStorage: true, captureNativeRequests: true, logPath, routes: fixtureRoutes(media, phase) }))
      const configPath = path.join(temporary, phase + '.json')
      fs.writeFileSync(configPath, JSON.stringify({ root, applicationRoot, output, profile, phase, media, files, requestLog: logPath }))
      const environment = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath }
      delete environment.ELECTRON_RUN_AS_NODE; delete environment.ELECTRON_RENDERER_URL
      const fd = fs.openSync(path.join(output, phase + '-process.log'), 'wx')
      const child = cp.spawn(req('electron'), [path.join(applicationRoot, 'src/test-support/providerWorkspaceNegativeApplicationAudit.cjs'), configPath, '--user-data-dir=' + profile, '--provider-chain-test'], { cwd: root, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.on('data', data => fs.writeSync(fd, data)); child.stderr.on('data', data => fs.writeSync(fd, data))
      const exitCode = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve) })
      fs.closeSync(fd)
      const phasePath = path.join(output, phase + '-result.json')
      const phaseResult = fs.existsSync(phasePath) ? JSON.parse(fs.readFileSync(phasePath, 'utf8')) : { status: 'Failed', error: 'Electron did not write a phase report', checks: [] }
      report.phases.push({ phase, exitCode, ...phaseResult })
      if (exitCode !== 0 || phaseResult.status !== 'Passed') report.checks.push({ id: 'phase-' + phase, status: 'Failed', error: phaseResult.error ?? 'Electron phase did not pass' })
      for (const row of phaseResult.checks ?? []) {
        const target = report.checks.find(check => check.id === row.id)
        if (target && target.status !== 'Failed') Object.assign(target, row)
      }
      report.captures.push(...(phaseResult.captures ?? []))
      report.status = aggregate(report.checks); save()
      if (phase === 'current' && !phaseResult.restartPrepared) break
    }
    const requests = ['current', 'restart'].flatMap(phase => readRequests(path.join(output, phase + '-requests.ndjson')))
    assertFixtureRequests(requests)
    report.requests = requests
    Object.assign(report.checks.find(row => row.id === 'request-evidence'), { status: 'Passed', requestCount: requests.length })
    assert.deepEqual(fileTree(built), buildFiles, 'Built files changed during acceptance')
    assert.equal(productFingerprint(), currentFingerprint, 'Source changed during acceptance')
    report.sourceUnchanged = true
  } catch (error) {
    report.error = String(error.stack || error)
    report.status = 'Failed'
  }
  if (!report.error) report.status = aggregate(report.checks)
  report.finishedAt = new Date().toISOString(); save()
  console.log('ACCEPTANCE_RESULT ' + report.status + ' ' + path.join(output, 'report.json'))
  process.exitCode = report.status === 'Passed' ? 0 : 1
}
module.exports = { CHECKS, aggregate, inside, parseOptions, assertBuildEvidence, assertFixtureRequests, fixtureRoutes }
if (require.main === module) {
  const options = parseOptions(process.argv.slice(2))
  if (options.selfTest) {
    assert.equal(aggregate(CHECKS.map(id => ({ id, status: 'Passed' }))), 'Passed')
    assert.equal(aggregate([]), 'Unrun')
    assert.equal(aggregate([{ id: 'clone-unknown-reconcile', status: 'Blocked' }]), 'Blocked')
    assert.throws(() => parseOptions(['--run']), /build-evidence/)
    assert.throws(() => parseOptions(['--run', '--self-test']), /Choose/)
    assert.throws(() => parseOptions(['--run', '--build-evidence=tmp/outside.json']), /inside output/)
    const media = { audio: 'YQ==', video: 'dg==', image: 'aQ==', outputVideo: 'bw==' }
    const routes = fixtureRoutes(media, 'current')
    assert.equal(routes.find(row => row.path === '/v1/voice_clone').voiceCloneFixture, 'accept_then_lose_response')
    assert.equal(routes.find(row => row.path === '/v1/get_voice').voiceCloneFixture, 'list_accepted')
    assert.equal(routes.find(row => row.path === '/v1/videos/identify-face').delayMs, 6000)
    assert.equal(routes.find(row => row.path === '/video.mp4').status, 403)
    assert.equal(fixtureRoutes(media, 'restart').find(row => row.path === '/video.mp4').status, undefined)
    console.log('NEGATIVE_ACCEPTANCE_RUNNER_SELF_TEST_PASSED (not App acceptance)')
  } else if (options.run) run(options).catch(error => { console.error(error); process.exitCode = 1 })
  else console.log('Usage: node scripts/provider-workspace-negative-acceptance.cjs --run --build-evidence=output/verification/<successful-check>.json\nPure runner validation: --self-test. This runner never builds or packages.')
}
