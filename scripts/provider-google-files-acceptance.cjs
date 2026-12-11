'use strict'

// Opt-in Google Files acceptance against the actual built application.
// All provider traffic is synthetic and local. Never compiles, installs, or contacts Google.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { inside, parseOptions, assertBuildEvidence } = require('./provider-workspace-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const CHECKS = Object.freeze(['explicit-native-upload', 'processing-query-selection', 'native-image-generation', 'expired-receipt-blocked', 'deleted-receipt-blocked', 'full-restart-persistence', 'request-boundary'])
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

const HOST = 'generativelanguage.googleapis.com'
const MODEL = 'gemini-3.1-flash-lite-image'
const PROMPT = 'Create a square blue botanical illustration from the synthetic video'
function fixtureRoutes(image, phase = 'current') {
  if (phase === 'restart') return []
  return [
    { host: HOST, method: 'POST', path: '/upload/v1beta/files', googleFilesFixture: 'upload' },
    ...[1, 2, 3].map(requestIndex => ({ host: HOST, method: 'GET', path: '/v1beta/files/synthetic',
      requestIndex, googleFilesFixture: requestIndex === 3 ? 'expired' : 'active' })),
    { host: HOST, method: 'DELETE', path: '/v1beta/files/synthetic', googleFilesFixture: 'delete' },
    { host: HOST, method: 'POST', path: '/v1beta/interactions', model: MODEL,
      json: { id: 'synthetic-google-files-image', status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: image }] }] } },
  ]
}
function assertFixtureRequests(requests, source) {
  const sequence = requests.map(row => row.method + ' ' + row.path)
  assert.deepEqual(sequence, [
    'POST /upload/v1beta/files', 'POST /upload/v1beta/files',
    'GET /v1beta/files/synthetic', 'GET /v1beta/files/synthetic',
    'POST /v1beta/interactions', 'GET /v1beta/files/synthetic', 'DELETE /v1beta/files/synthetic',
  ], 'Only one upload start/finalize, one explicit query, generation revalidation, one image generation, expiry revalidation and deletion are allowed')
  for (const row of requests) {
    assert.equal(row.host, HOST)
    assert.equal(row.matched, true, 'Unexpected fixture route')
    assert.ok(['api-key-synthetic', 'none'].includes(row.authType))
  }
  const uploaded = requests[1]
  assert.equal(uploaded.binaryBytes, source.bytes, 'Upload must contain every verified source byte')
  assert.equal(uploaded.binarySha256, source.sha256, 'Upload must retain exact video byte identity')
  assert.match(requests[0].nativeBody.file.display_name, /^hoodmagic-video-[a-f0-9-]{36}$/)
  const generated = requests[4]
  assert.equal(generated.model, MODEL)
  assert.equal(generated.nativeBody.store, false)
  assert.deepEqual(generated.nativeBody.input, [
    { type: 'video', uri: 'https://' + HOST + '/v1beta/files/synthetic', mime_type: 'video/mp4' },
    { type: 'text', text: PROMPT },
  ], 'Generation must use only the exact selected remote file and current prompt, not history or image fallbacks')
  assert.equal(generated.nativeBody.response_format.type, 'image')
  assert.equal(generated.nativeBody.response_format.mime_type, 'image/png')
  assert.equal(generated.nativeBody.response_format.image_size, '1K')
}
async function run(options) {
  const fingerprint = productFingerprint()
  assertBuildEvidence(JSON.parse(fs.readFileSync(options.buildEvidence, 'utf8')), fingerprint)
  const built = path.join(applicationRoot, 'out'), builtFiles = fileTree(built)
  assert.ok(builtFiles['main' + path.sep + 'index.js'], 'Verified built Main is required')
  const req = createRequire(path.join(applicationRoot, 'package.json'))
  const temporaryRoot = path.join(root, 'tmp/provider-google-files')
  fs.mkdirSync(temporaryRoot, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(temporaryRoot, 'run-'))
  const profile = path.join(temporary, 'profile')
  const output = path.join(root, 'output/provider-google-files', path.basename(temporary))
  assert(inside(path.join(root, 'tmp'), profile) && inside(path.join(root, 'output'), output))
  fs.mkdirSync(profile); fs.mkdirSync(output, { recursive: true })
  const report = {
    version: 1, status: 'Unrun', startedAt: new Date().toISOString(), output,
    productSha256: fingerprint, builtFiles, buildEvidence: path.relative(root, options.buildEvidence),
    evidenceClass: 'Actual built Main/Preload/Renderer; native controls after synthetic File injection; bounded in-memory Google Files transport',
    checks: CHECKS.map(id => ({ id, status: 'Unrun' })), phases: [], captures: [],
    realSuppliers: 'Unrun', packaging: 'Unrun', physicalWindowsIme: 'Unrun', nativeOsFileChooser: 'Unrun',
    limitations: [
      'Provider/model setup uses synthetic fixture IPC and never real credentials.',
      'Synthetic video File is injected into the real file input; the operating-system chooser is not automated.',
      'Deletion uses the real native delete button with a labelled synthetic one-use window.confirm response, not the native OS confirmation dialog.',
      'Deleted-receipt negative coverage restores stale draft intent through fixture IPC before native generation; it does not manufacture receipt authority.',
      'No upload, generation, deletion, entitlement or output-quality claim is made about a real Google account.',
    ],
  }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  save(); console.log('ACCEPTANCE_OUTPUT ' + output)
  try {
    const videoPath = path.join(temporary, 'synthetic-video.mp4'), imagePath = path.join(temporary, 'synthetic-output.png')
    const encoded = cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'color=c=blue:s=640x360:d=2', '-pix_fmt', 'yuv420p', '-n', videoPath,
    ], { windowsHide: true, timeout: 30000 })
    assert.equal(encoded.status, 0, encoded.stderr?.toString())
    await req('sharp')({ create: { width: 1024, height: 1024, channels: 3, background: '#284f8a' } }).png().toFile(imagePath)
    const video = fs.readFileSync(videoPath), image = fs.readFileSync(imagePath)
    report.media = { video: { bytes: video.length, sha256: sha(video) }, image: { bytes: image.length, sha256: sha(image) } }
    for (const phase of ['current', 'restart']) {
      const requestLog = path.join(output, phase + '-requests.ndjson')
      const fixture = path.join(temporary, phase + '-transport.json'), config = path.join(temporary, phase + '.json')
      fs.writeFileSync(fixture, JSON.stringify({ logPath: requestLog, captureNativeRequests: true, routes: fixtureRoutes(image.toString('base64'), phase) }))
      fs.writeFileSync(config, JSON.stringify({ root, applicationRoot, profile, output, phase, requestLog,
        videoPath, expectedVideo: report.media.video, expectedImage: report.media.image, prompt: PROMPT }))
      const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixture }
      delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
      const fd = fs.openSync(path.join(output, phase + '-process.log'), 'wx')
      const child = cp.spawn(req('electron'), [
        path.join(applicationRoot, 'src/test-support/providerGoogleFilesApplicationAudit.cjs'), config,
        '--user-data-dir=' + profile, '--provider-chain-test',
      ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stdout.on('data', bytes => fs.writeSync(fd, bytes)); child.stderr.on('data', bytes => fs.writeSync(fd, bytes))
      const timeout = setTimeout(() => child.kill(), 480000)
      let exitCode
      try { exitCode = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }) }
      finally { clearTimeout(timeout); fs.closeSync(fd) }
      const resultPath = path.join(output, phase + '-result.json')
      const result = fs.existsSync(resultPath) ? JSON.parse(fs.readFileSync(resultPath, 'utf8'))
        : { status: 'Failed', error: 'Electron did not produce a terminal phase report', checks: [] }
      report.phases.push({ phase, exitCode, ...result })
      for (const row of result.checks ?? []) {
        const target = report.checks.find(check => check.id === row.id)
        if (target) Object.assign(target, row)
      }
      report.captures.push(...(result.captures ?? [])); report.status = aggregate(report.checks); save()
      assert.equal(exitCode, 0, result.error || phase + ' did not exit cleanly')
      assert.equal(result.status, 'Passed')
    }
    const requests = readRequests(path.join(output, 'current-requests.ndjson'))
    assertFixtureRequests(requests, report.media.video)
    assert.equal(readRequests(path.join(output, 'restart-requests.ndjson')).length, 0, 'Restart must not query, upload, generate or delete remotely')
    report.requests = requests
    Object.assign(report.checks.find(row => row.id === 'request-boundary'), { status: 'Passed', requestCount: requests.length, restartRequests: 0 })
    assert.deepEqual(fileTree(built), builtFiles, 'Built files changed during acceptance')
    assert.equal(productFingerprint(), fingerprint, 'Source changed during acceptance')
    report.sourceUnchanged = true; report.status = aggregate(report.checks)
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error) }
  report.finishedAt = new Date().toISOString(); save()
  console.log('ACCEPTANCE_RESULT ' + report.status + ' ' + path.join(output, 'report.json'))
  process.exitCode = report.status === 'Passed' ? 0 : 1
}
module.exports = { CHECKS, aggregate, fixtureRoutes, assertFixtureRequests }
if (require.main === module) {
  const options = parseOptions(process.argv.slice(2))
  if (options.selfTest) {
    assert.equal(aggregate(CHECKS.map(id => ({ id, status: 'Passed' }))), 'Passed')
    assert.equal(aggregate([]), 'Unrun'); assert.deepEqual(fixtureRoutes('', 'restart'), [])
    const source = { bytes: 4, sha256: sha(Buffer.from([1, 2, 3, 4])) }
    const rows = [
      { method: 'POST', path: '/upload/v1beta/files', nativeBody: { file: { display_name: 'hoodmagic-video-37f8e64e-0121-43d1-adef-427e912f02ed' } } },
      { method: 'POST', path: '/upload/v1beta/files', binaryBytes: source.bytes, binarySha256: source.sha256 },
      { method: 'GET', path: '/v1beta/files/synthetic' }, { method: 'GET', path: '/v1beta/files/synthetic' },
      { method: 'POST', path: '/v1beta/interactions', model: MODEL, nativeBody: { store: false,
        input: [{ type: 'video', uri: 'https://' + HOST + '/v1beta/files/synthetic', mime_type: 'video/mp4' }, { type: 'text', text: PROMPT }],
        response_format: { type: 'image', mime_type: 'image/png', image_size: '1K' } } },
      { method: 'GET', path: '/v1beta/files/synthetic' }, { method: 'DELETE', path: '/v1beta/files/synthetic' },
    ].map(row => ({ ...row, host: HOST, matched: true, authType: 'api-key-synthetic' }))
    assertFixtureRequests(rows, source)
    assert.throws(() => assertFixtureRequests([...rows, rows[0]], source))
    assert.throws(() => assertFixtureRequests(rows.map((row, i) => i === 1 ? { ...row, binarySha256: 'wrong' } : row), source))
    assert.throws(() => assertFixtureRequests(rows.map((row, i) => i === 4 ? { ...row, nativeBody: { ...row.nativeBody, input: [{ type: 'text', text: PROMPT }] } } : row), source))
    console.log('GOOGLE_FILES_RUNNER_SELF_TEST_PASSED (not App acceptance)')
  } else if (options.run) run(options).catch(error => { console.error(error); process.exitCode = 1 })
  else console.log('Usage: node scripts/provider-google-files-acceptance.cjs --run --build-evidence=output/verification/<successful-build>.json\nPure runner validation: --self-test. This runner never builds or packages.')
}
