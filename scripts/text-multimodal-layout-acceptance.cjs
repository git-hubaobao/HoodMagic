'use strict'

// Full built HoodMagic Main + Preload + Renderer. This script NEVER builds.
// Default: write an Unrun QA checklist. --run: use the build approved by the
// calling human/main agent. All provider URLs are .invalid and dispatched by
// the opt-in production fixture transport to an independent loopback receiver.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const http = require('node:http')
const net = require('node:net')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { connect, delay } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const hostname = 'text-multimodal-layout-fixture.invalid'
const baseUrl = `https://${hostname}/v1`
const syntheticKey = 'provider-chain-synthetic-text-multimodal-layout'
const textModels = ['gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-5.5']
const imageModels = ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']
const directory = [
  ...textModels.map(id => ({
    id, type: 'text_generation', input_modalities: ['text', 'image'], output_modalities: ['text'],
  })),
  ...imageModels.map(id => ({ id, type: 'image_generation', output_modalities: ['image'] })),
]
const topDialog = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
const panelKey = 'hoodmagic.workbench.panel.v1'
const statuses = ['Passed', 'Failed', 'Blocked', 'Unrun']
const qa = [
  ['isolation', 'Fresh test-owned profile; full built App; fixture routes .invalid only; independent HTTP receiver'],
  ['navigation', 'Four icon entries in order; 56px rail / 40px targets; accessible names and Tab; bottom settings'],
  ['panel', 'Workbench-only task tree; new task; resize / collapse / re-open; state retained across pages'],
  ['general', 'Normal settings opens General; two public compact selectors; immediate theme / language persistence'],
  ['preference-retry', 'Recorded one-shot Main IPC failure; choices retained; owned notification; explicit retry saves'],
  ['model-sync', 'Native settings directory sync and checked addition: four GPT text + GPT-5.5 + two Image 2.5'],
  ['model-default', 'Native text/image defaults; exact kind separation; defaults and literal IDs restored after restart'],
  ['image-model-options', 'Actual Chat image composer and Canvas image node offer enabled Flare/Sunburst options; native selection preserves exact configuration ID'],
  ['canvas-input-setup', 'Production import of PNG / MP4 / WAV originals and local asset nodes; real add_nodes command and persisted semantic identities'],
  ['canvas-reference-save', 'Real connect_edges command with Renderer factory asset bindings; Main original identity and target capability validation'],
  ['image-upload', 'Production Preload import of real PNG; native Canvas generate; receiver verifies exact bytes'],
  ['image-graph', 'Production local asset upload and graph edge; receiver verifies original PNG, not preview/name'],
  ['video-upload', 'Production import of encoded MP4; native Canvas submit; receiver verifies JPEG frames / timestamps'],
  ['video-graph', 'Production local asset upload and referenceVideos edge; Responses receiver sees frame analysis'],
  ['audio-blocked-ui', 'Production real WAV import retained; text run disabled with accurate missing-service explanation; native provider-settings action; zero supplier submissions'],
  ['main-notification', 'Known failed HTTP response through real Canvas submit; window upper-right notice dismissible'],
  ['settings-notification', 'Preference failure in actual settings; correct owner; no background unlock or focus theft'],
  ['nested-notification', 'Actual manual-model nested modal; recorded Main add failure; notification stays in top root'],
  ['modal-notification', 'Actual new-task modal; recorded create failure; draft / Tab / dismissal / session lifetime'],
  ['media-modal-notification', 'Actual image asset preview -> native edit -> one-shot save acknowledgement rejection; owned shared notification / draft / Tab / no generation'],
  ['matrix', '1280x820 / 1440x900; Chinese / English; dark / light; actual four-page geometry'],
  ['app-zoom', 'Application zoom 100% / 125% / 150% recorded separately from native Windows DPI'],
  ['native-dpi', 'Electron screen display scaleFactor / window bounds / zoom / devicePixelRatio; unobserved DPI Unrun'],
  ['restart', 'Cold restart same profile: preferences, panel, model defaults, graph, run/artifact identities; no resubmit'],
]
const extensions = [
  ['audio-input', 'Blocked', 'No implemented native audio-understanding / configurable transcription execution service for the target connection'],
  ['video-audio', 'Blocked', 'Only frame analysis is implemented on this target connection; audio-understanding / transcription service is missing'],
  ['native-file-dialog', 'Unrun', 'Semantic production import IPC is covered; OS file chooser automation remains Unrun'],
  ['library-picker', 'Unrun', 'Native text composer library picker remains Unrun in this full App runner; the separate graph check uses real library originals'],
  ['undo-redo', 'Unrun', 'Undo/redo and incompatible model retained inputs remain Unrun in this full App runner; component evidence is separate'],
  ['image-chat-generation', 'Unrun', 'Image 2.5 directory/default/options are separate checks; no Chat image provider generation or image response is submitted by this runner'],
  ['image-canvas-generation', 'Unrun', 'Image 2.5 directory/default/options are separate checks; no Canvas image provider generation or image response is submitted by this runner'],
]
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'w' })
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const hash = file => sha(fs.readFileSync(file))
const inside = (parent, target) => {
  const relative = path.relative(path.resolve(parent), path.resolve(target))
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
const git = args => cp.execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim()
const readTree = directory => fs.readdirSync(directory, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath || entry.path, entry.name)).sort()

function options(argv) {
  const allowed = new Set(['--run', '--plan', '--help', '--diagnostic'])
  for (const arg of argv) if (!allowed.has(arg) && !arg.startsWith('--out-dir=') && !arg.startsWith('--build-log=')) {
    throw Error(`Unknown argument: ${arg}`)
  }
  if (argv.includes('--run') && argv.includes('--plan')) throw Error('--run and --plan are mutually exclusive')
  const option = name => argv.find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1)
  const out = path.resolve(root, option('--out-dir') || 'apps/video-tool/out')
  if (!inside(root, out)) throw Error('Built App must be inside this repository')
  const buildLog = option('--build-log')
  if (buildLog && !inside(path.join(root, 'output'), path.resolve(root, buildLog))) throw Error('Build log must be under output/')
  return { run: argv.includes('--run'), diagnostic: argv.includes('--diagnostic'), help: argv.includes('--help'), out, buildLog }
}

function writeSummary(report) {
  const statusLine = row => `| ${row.id} | ${row.status} | ${(row.error?.split('\n')[0] || row.reason || row.description || '').replaceAll('|', '\\|')} |`
  fs.writeFileSync(path.join(report.output, 'report.md'), [
    '# HoodMagic 完整 built App 验收结果',
    '',
    `整体：**${report.status}**。运行用途：${report.runPurpose || '准备'}。`,
    '',
    '本报告区分真实 Main/Preload/Renderer 的本地执行、fixture 供应商网络与真实供应商调用。',
    '本轮真实供应商、打包、安装和发布均 Unrun。',
    `repositoryCheck：${report.repositoryCheck}。${report.repositoryCheckNote}`,
    '',
    '| 检查 | 状态 | 说明 |', '| --- | --- | --- |',
    ...report.checks.map(statusLine),
    ...report.extensions.map(statusLine),
    '',
    `截图：${report.captures.length}；独立接收端请求：${report.receiverRequests.length}。`,
    ...(report.error ? ['', `运行错误：${report.error.split('\n')[0]}`] : []),
    '',
    'Native DPI 实测（不将 App zoom 作为 Windows DPI）：',
    ...(report.nativeDpiCoverage?.map(item => `- scaleFactor ${item.scaleFactor}: ${item.status}`) || ['- Unrun']),
    '',
    '详细哈希、语义 IPC 身份、运行/产物身份、原始模型 ID、收件端媒体哈希与几何数据见 report.json。',
  ].join('\n'))
}

function prepareReport(out) {
  fs.mkdirSync(path.join(root, 'output'), { recursive: true })
  const output = fs.mkdtempSync(path.join(root, 'output', 'text-multimodal-app-'))
  const report = {
    version: 1, status: 'Unrun', preparedAt: new Date().toISOString(), output, buildDirectory: out,
    evidenceClass: 'full built production App; isolated profile; native Electron input; production Preload IPC; loopback HTTP',
    branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']),
    checks: qa.map(([id, description]) => ({ id, description, status: 'Unrun' })),
    extensions: extensions.map(([id, status, reason]) => ({ id, status, reason })),
    inputs: [], actions: [], captures: [], launches: [], receiverRequests: [], receiverErrors: [],
    controlledFailures: [], nativeDpi: [], applicationZoom: [], sourceIdentity: {}, buildIdentity: {},
    build: 'Unrun', repositoryCheck: 'Unrun', packaged: 'Unrun', realSuppliers: 'Unrun',
    repositoryCheckNote: 'This runner does not execute root check. Current implementation limits and historical verification gaps are summarized in docs/CURRENT_STATE.md; this run must report its own checks.',
    limitations: [
      'No build/check is performed by this script. --run requires the calling main thread to approve its finished build.',
      'Only synthetic test-owned models/connections/credentials and .invalid routes; no real supplier requests.',
      'Catalog synchronization, client serialization, account availability and real generation are separate evidence.',
      'Semantic imported originals and graph commands go through the actual Preload API; no Renderer store or DOM injected.',
      'Main one-shot failure controls replace only the named IPC acknowledgement, never generation/network serialization.',
      'Native display DPI is read from Electron screen; application zoom is never presented as Windows display DPI.',
    ],
  }
  for (const file of [
    'app/AppSidebar.tsx', 'app/AppWorkspace.tsx', 'app/AppOverlays.tsx', 'app/NotificationHost.tsx',
    'app/NotificationLayout.ts', 'app/notifications.css', 'views/SettingsView.tsx',
    'components/settings/GeneralSettings.tsx', 'components/workflow/TextGenerationAttachmentControls.tsx',
  ]) {
    const source = path.join(applicationRoot, 'src/renderer/src', file)
    if (fs.existsSync(source)) report.sourceIdentity[`renderer/${file}`] = hash(source)
  }
  fs.writeFileSync(path.join(output, 'qa-checklist.md'), [
    '# HoodMagic 完整 App 文本多模态与布局验收',
    '',
    '默认模式只准备清单；下面全部 Unrun，直到主线程确认 check/build 后显式运行。',
    '',
    '| ID | 验证 | 状态 |', '| --- | --- | --- |',
    ...report.checks.map(item => `| ${item.id} | ${item.description} | Unrun |`),
    '', '未覆盖扩展项：', '',
    ...report.extensions.map(item => `- ${item.id}: ${item.status} — ${item.reason}`),
    '',
    '执行：`node scripts/text-multimodal-layout-acceptance.cjs --run --build-log=output/text-multimodal-check.log`',
    '',
    '脚本不构建、不打包、不清理旧文件；复制已批准 out 到 tmp 并使用新 profile。报告、截图和接收端证据位于本目录。',
  ].join('\n'))
  write(path.join(output, 'report.json'), report)
  writeSummary(report)
  return report
}

async function freePort() {
  const server = net.createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}

function mediaFacts(payload) {
  const serialized = JSON.stringify(payload)
  const media = [...serialized.matchAll(/data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)/gu)]
    .map(match => ({ mimeType: match[1], bytes: Buffer.from(match[2], 'base64'), sha256: sha(Buffer.from(match[2], 'base64')) }))
  return { serialized, media, timestampCount: (serialized.match(/Video timestamp/gu) || []).length }
}

async function receiver(report, media) {
  const state = { expectation: null }
  const server = http.createServer(async (incoming, response) => {
    try {
      let size = 0
      const chunks = []
      for await (const chunk of incoming) {
        size += chunk.length
        if (size > 24 * 1024 * 1024) throw Error('Fixture request exceeds local budget')
        chunks.push(chunk)
      }
      const payload = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
      const authorized = incoming.headers.authorization === `Bearer ${syntheticKey}`
      assert.equal(authorized, true, 'Receiver only accepts the synthetic run credential')
      const facts = mediaFacts(payload)
      const record = {
        index: report.receiverRequests.length, method: incoming.method, path: incoming.url,
        authorizedSynthetic: authorized, model: payload.model, stream: payload.stream,
        imageContent: facts.media.map(({ mimeType, bytes, sha256 }) => ({ mimeType, sizeBytes: bytes.length, sha256 })),
        timestampCount: facts.timestampCount,
        sanitizedBody: JSON.parse(facts.serialized.replace(/data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+/gu, '[fixture-media-redacted]')),
      }
      report.receiverRequests.push(record)
      fs.appendFileSync(path.join(report.output, 'receiver-requests.ndjson'), `${JSON.stringify(record)}\n`)
      if (incoming.method === 'GET' && incoming.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: directory }))
        return
      }
      assert.equal(incoming.method, 'POST')
      assert.ok(['/v1/chat/completions', '/v1/responses'].includes(incoming.url))
      const expected = state.expectation
      assert.ok(expected, 'No explicit native submit expectation; rejecting an accidental request')
      assert.equal(payload.model, expected.model)
      const isResponses = incoming.url === '/v1/responses'
      assert.equal(isResponses, expected.protocol === 'responses')
      assert.equal(facts.serialized.includes(isResponses ? 'input_image' : 'image_url'), true)
      assert.equal(facts.serialized.includes('C:\\'), false, 'Local paths must not enter provider payload')
      if (expected.kind === 'image') assert.ok(facts.media.some(item => item.sha256 === media.imageHash), 'Actual original PNG bytes missing')
      if (expected.kind === 'video') {
        assert.ok(facts.media.length >= 1 && facts.media.length <= 8)
        assert.ok(facts.media.every(item => item.mimeType === 'image/jpeg'))
        assert.equal(facts.timestampCount, facts.media.length)
        assert.ok(facts.serialized.includes('Audio and events between samples are not analyzed.'))
        for (const frame of facts.media) assert.equal((await req('sharp')(frame.bytes).metadata()).format, 'jpeg')
      }
      record.validatedMedia = true
      record.expectedOutcome = expected.outcome
      if (expected.outcome === 'error') {
        response.writeHead(422, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'QA known rejected request; no uncertain acceptance', code: 'fixture_rejected' } }))
        return
      }
      const text = `QA ${expected.id}: ${expected.kind === 'video' ? 'sampled video frames; audio excluded' : 'original red fixture image'}`
      if (isResponses) {
        const result = {
          id: `fixture-${expected.id}`, status: 'completed', model: payload.model,
          output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }],
          usage: { input_tokens: 9, output_tokens: 7, total_tokens: 16 },
        }
        if (payload.stream) {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text })}\n\n`)
          await delay(80)
          response.end(`data: ${JSON.stringify({ type: 'response.completed', response: result })}\n\n`)
        } else {
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end(JSON.stringify(result))
        }
      } else {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ id: `fixture-${expected.id}`, model: payload.model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
          usage: { prompt_tokens: 9, completion_tokens: 7, total_tokens: 16 } }))
      }
    } catch (error) {
      report.receiverErrors.push(String(error.stack || error))
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Controlled receiver validation failed' } }))
    }
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, state, port: server.address().port }
}

async function createMedia(temporary) {
  const image = await req('sharp')({ create: { width: 96, height: 72, channels: 3, background: '#ee271b' } }).png().toBuffer()
  const videoFile = path.join(temporary, 'qa-original-video.mp4')
  const ffmpeg = req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  cp.execFileSync(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=8:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-n', videoFile,
  ], { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 })
  fs.writeFileSync(path.join(temporary, 'qa-original-image.png'), image, { flag: 'wx' })
  const video = fs.readFileSync(videoFile)
  const audioFile = path.join(temporary, 'qa-original-audio.wav')
  cp.execFileSync(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000:duration=1',
    '-c:a', 'pcm_s16le', '-n', audioFile,
  ], { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 })
  const audio = fs.readFileSync(audioFile)
  return { image: image.toString('base64'), video: video.toString('base64'), audio: audio.toString('base64'),
    imageHash: sha(image), videoHash: sha(video), audioHash: sha(audio) }
}

async function run(opts, report) {
  report.runPurpose = opts.diagnostic ? 'diagnostic; previous approved build, not final acceptance' : 'acceptance of caller-approved build'
  for (const file of ['main/index.js', 'preload/index.cjs', 'renderer/index.html'])
    if (!fs.existsSync(path.join(opts.out, file))) throw Error(`Approved build missing ${file}; this script will not build`)
  const buildBefore = Object.fromEntries(readTree(opts.out).map(file => [path.relative(opts.out, file), hash(file)]))
  report.buildIdentity = buildBefore
  report.build = 'Prebuilt input; caller confirmation required'
  if (opts.buildLog) {
    const log = path.resolve(root, opts.buildLog)
    assert.ok(fs.existsSync(log), 'The supplied check/build log is missing')
    report.checkBuildLog = { file: log, sha256: hash(log) }
    // Merely possessing the log never labels its unparsed checks as Passed.
  }
  fs.mkdirSync(path.join(root, 'tmp/text-multimodal-app'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/text-multimodal-app/run-'))
  const isolatedApp = path.join(temporary, 'application')
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(isolatedApp)
  fs.mkdirSync(profile)
  fs.cpSync(opts.out, path.join(isolatedApp, 'out'), { recursive: true, force: false, errorOnExist: true })
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(isolatedApp, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(temporary, 'node_modules'), 'junction')
  write(path.join(isolatedApp, 'package.json'), { name: 'hoodmagic-text-multimodal-layout-qa', version: '1.0.0', type: 'module', main: 'out/main/index.js' })
  report.temporary = temporary
  report.profile = profile
  const copied = Object.fromEntries(readTree(path.join(isolatedApp, 'out')).map(file => [path.relative(path.join(isolatedApp, 'out'), file), hash(file)]))
  assert.deepEqual(copied, buildBefore, 'Build changed while copying; wait until parallel build has finished')
  const media = await createMedia(temporary)
  report.fixtureMedia = { imageSha256: media.imageHash, videoSha256: media.videoHash, audioSha256: media.audioHash, videoHasAudio: false }
  const fixture = await receiver(report, media)
  const requestLog = path.join(report.output, 'main-transport-requests.ndjson')
  const fixtureFile = path.join(temporary, 'provider-fixture.json')
  write(fixtureFile, { logPath: requestLog, captureNativeRequests: false, loopbackReceiverPort: fixture.port,
    routes: [
      { host: hostname, method: 'GET', path: '/v1/models' },
      ...textModels.flatMap(model => [
        { host: hostname, method: 'POST', path: '/v1/chat/completions', model },
        { host: hostname, method: 'POST', path: '/v1/responses', model },
      ]),
    ] })
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  let child, driver, log = '', timeout
  const save = () => {
    write(path.join(report.output, 'report.json'), report)
    writeSummary(report)
  }
  const check = async (id, work) => {
    const row = report.checks.find(item => item.id === id)
    assert.ok(row, `Unknown QA check ${id}`)
    console.log(`QA ${id}`)
    try { row.evidence = await work(); row.status = 'Passed' }
    catch (error) {
      row.status = 'Failed'
      row.error = String(error.stack || error)
      if (driver) await driver.capture(`failure-${id}`).catch(() => {})
    }
    save()
    return row.status === 'Passed'
  }
  const blocked = (ids, reason) => {
    for (const id of ids) {
      const row = report.checks.find(item => item.id === id)
      if (row?.status === 'Unrun') Object.assign(row, { status: 'Blocked', reason })
    }
    save()
  }
  const launch = async () => {
    const port = await freePort()
    child = cp.spawn(req('electron'), [
      isolatedApp, `--user-data-dir=${profile}`, '--provider-chain-test', `--inspect=127.0.0.1:${port}`,
      '--use-angle=d3d11-warp',
    ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', bytes => { log += bytes.toString('utf8') })
    child.stderr.on('data', bytes => { log += bytes.toString('utf8') })
    driver = await connect({ root, applicationRoot, profile, output: report.output, port, packaged: false, retainInspectorPromises: true }, child, report)
    await driver.main(receiverPort => {
      const audit = globalThis.__mediaInAppAudit
      audit.controlledNetwork = []
      audit.failures = []
      audit.receipts = []
      audit.restoreHandlers = new Map()
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        audit.controlledNetwork.push({ origin: String(request.origin), path: request.path,
          controlled: String(request.origin) === `http://127.0.0.1:${receiverPort}` })
      })
    }, fixture.port)
    await driver.surface(1440, 900)
    await driver.wait(() => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.app-settings-button') && document.querySelector('.nav-list button[aria-controls]'))), 'full production App ready', 45_000)
  }
  const stop = async () => {
    if (!driver) return
    const observed = await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      for (const [channel, handler] of audit.restoreHandlers) audit.electron.ipcMain._invokeHandlers.set(channel, handler)
      audit.restoreHandlers.clear()
      return { network: audit.controlledNetwork, failures: audit.failures, receipts: audit.receipts }
    })
    report.controlledFailures.push(...observed.failures)
    await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 400) })
    await driver.finish()
    report.launches.push({ runtime: report.runtime, network: report.network, controlledNetwork: observed.network,
      consoleErrors: report.consoleErrors, mediaOpenErrors: report.mediaOpenErrors, delegatedReceipts: observed.receipts })
    driver = undefined
    const active = child
    await new Promise(resolve => {
      if (active.exitCode !== null) return resolve()
      const timer = setTimeout(() => { active.kill(); resolve() }, 10_000)
      active.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
  const reload = async () => {
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await driver.wait(() => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.app-settings-button'))), 'App reload ready')
    await driver.paint()
  }
  const failOnce = async (channel, marker) => driver.main((channel, marker) => {
    const audit = globalThis.__mediaInAppAudit
    const handlers = audit.electron.ipcMain._invokeHandlers
    const original = handlers.get(channel)
    if (typeof original !== 'function' || audit.restoreHandlers.has(channel)) throw Error('Cannot safely install one-shot QA failure')
    audit.restoreHandlers.set(channel, original)
    handlers.set(channel, async (event, ...args) => {
      // Inspector JSON serializes an omitted positional argument as null.
      const match = marker == null || JSON.stringify(args).includes(marker)
      if (!match) return original(event, ...args)
      handlers.set(channel, original)
      audit.restoreHandlers.delete(channel)
      audit.failures.push({ channel, marker, sender: event.sender.id, kind: 'explicit one-shot Main acknowledgement rejection' })
      throw Error('QA controlled operation failure; original handler restored')
    })
  }, channel, marker)
  const traceOnce = async (channel, marker) => driver.main((channel, marker) => {
    const audit = globalThis.__mediaInAppAudit
    const handlers = audit.electron.ipcMain._invokeHandlers
    const original = handlers.get(channel)
    if (typeof original !== 'function' || audit.restoreHandlers.has(channel)) throw Error('Cannot safely install one-shot receipt observation')
    audit.restoreHandlers.set(channel, original)
    handlers.set(channel, async (event, ...args) => {
      handlers.set(channel, original)
      audit.restoreHandlers.delete(channel)
      // Delegate the real command unchanged. Only its semantic request and
      // receipt are observed; Renderer still opens through its real coordinator.
      const receipt = await original(event, ...args)
      audit.receipts.push({ channel, marker, sender: event.sender.id, args, receipt })
      return receipt
    })
  }, channel, marker)
  const closeMedia = async () => {
    for (let index = 0; index < 7; index++) {
      if (!await driver.evaluate(() => Boolean(document.querySelector('.media-workspace-dialog')))) return
      const discard = await driver.find('.media-window__leave button', ['放弃未保存更改', 'Discard unsaved edits'])
      if (discard) await driver.click('.media-window__leave button', ['放弃未保存更改', 'Discard unsaved edits'])
      else if (await driver.find('.media-workspace-dialog button[aria-label]', ['关闭媒体', 'Close media']))
        await driver.click('.media-workspace-dialog button[aria-label]', ['关闭媒体', 'Close media'])
      else await driver.key('Escape')
      await driver.paint()
    }
    await driver.wait(() => driver.evaluate(() => !document.querySelector('.media-workspace-dialog')), 'native media leave/discard closed test-owned session')
  }
  const closeDialogs = async () => {
    for (let i = 0; i < 5; i++) {
      const found = await driver.evaluate(selector => Boolean(document.querySelector(selector)), topDialog)
      if (!found) return
      const discard = await driver.find(topDialog + ' button', ['Discard unsaved changes', '放弃未保存修改'])
      if (discard) await driver.click(topDialog + ' button', ['Discard unsaved changes', '放弃未保存修改'])
      else await driver.key('Escape')
    }
    assert.equal(await driver.evaluate(selector => Boolean(document.querySelector(selector)), topDialog), false, 'Modal did not close')
  }
  const openGeneral = async () => {
    await closeDialogs()
    await driver.click('.app-settings-button')
    await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.general-settings-panel'))), 'ordinary settings opens General')
  }
  const choose = async (selector, value) => {
    await driver.click(selector)
    await driver.wait(() => driver.evaluate(value => Boolean(document.querySelector(`[role=option][data-value="${value}"]`)), value), 'Select option')
    const geometry = await driver.evaluate(() => {
      const popover = [...document.querySelectorAll('.select-menu-popover')].find(element => element.getClientRects().length)
      return { compact: popover?.classList.contains('select-menu-popover--compact'), width: popover?.getBoundingClientRect().width }
    })
    await driver.click(`[role=option][data-value="${value}"]`)
    // The shared SelectMenu intentionally keeps a selected option open. Close
    // that live popover with a native Escape before addressing its dialog.
    await driver.key('Escape')
    await driver.wait(() => driver.evaluate(() => ![...document.querySelectorAll('.select-menu-popover')]
      .some(element => element.getClientRects().length)), 'selection committed and popover closed')
    return geometry
  }
  const preferences = async (theme, language) => {
    await openGeneral()
    const themeGeometry = await choose('.general-settings-field:nth-child(1) button[aria-haspopup=listbox]', theme)
    const languageGeometry = await choose('.general-settings-field:nth-child(2) button[aria-haspopup=listbox]', language)
    assert.equal(themeGeometry.compact, true)
    assert.equal(languageGeometry.compact, true)
    await driver.wait(() => driver.evaluate(async ({ theme, language }) => {
      const settings = await window.videoTool.getSettings()
      return settings.appearanceTheme === theme && settings.interfaceLanguage === language &&
        document.documentElement.dataset.theme === theme
    }, { theme, language }), 'immediate independent preference persistence')
    await closeDialogs()
    return { themeGeometry, languageGeometry }
  }
  const page = async index => {
    await driver.click('.app-navigation-rail nav button', undefined, index)
    const key = ['workspace', 'director', 'assets', 'templates'][index]
    await driver.wait(() => driver.evaluate(key => document.querySelector('.app-workspace')?.dataset.view === key, key), `native navigation ${key}`)
    return key
  }
  const noticeGeometry = async (label, requireModal) => {
    await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.notification-host .notification-card'))), label)
    await driver.paint()
    const facts = await driver.evaluate(requireModal => {
      const hosts = [...document.querySelectorAll('.notification-host')].filter(host => host.querySelector('.notification-card'))
      const owner = document.querySelector('.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]')
      const bars = [...document.querySelectorAll('.desktop-window-titlebar,.topbar,.canvas-toolbar,.library-topbar,.templates-header,.director-catalog-header,.director-editor-header,[data-notification-topbar]')].filter(bar => bar.getBoundingClientRect().height)
      const minTop = Math.max(bars.length ? 0 : 28, ...bars.map(bar => bar.getBoundingClientRect().bottom)) + 12
      const cards = hosts.map(host => {
        const box = host.getBoundingClientRect()
        const button = host.querySelector('.notification-dismiss')
        const target = button?.getBoundingClientRect()
        const hit = target && document.elementFromPoint(target.x + target.width / 2, target.y + target.height / 2)
        return { box: box.toJSON(), rightOffset: innerWidth - box.right, minTop, topLayer: host.matches(':popover-open'),
          interactive: !host.closest('[inert]'), owned: !requireModal || Boolean(owner?.contains(host)),
          closeHit: Boolean(button && target && button.contains(hit)), size: target ? [target.width, target.height] : [],
          source: host.dataset.notificationSource, bottomInline: host.style.bottom }
      })
      const controls = owner ? [...owner.querySelectorAll('header button')].filter(button => button.getClientRects().length).map(button => {
        const box = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }) : []
      return { cards, requireModal, owner: Boolean(owner), backgroundLocked: Boolean(document.querySelector('.app-navigation-rail')?.closest('[inert]')), modalCloseClear: controls.every(Boolean) }
    }, requireModal)
    for (const card of facts.cards) {
      assert.ok(Math.abs(card.rightOffset - 16) <= 1)
      assert.ok(card.box.top >= card.minTop - 1)
      assert.equal(card.interactive && card.owned && card.topLayer && card.closeHit, true, JSON.stringify(facts))
      assert.ok(card.size.every(size => size >= 32))
      assert.equal(card.bottomInline, '')
    }
    const boxes = facts.cards.map(card => card.box).sort((a, b) => a.top - b.top)
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].top >= boxes[i - 1].bottom + 7)
    if (requireModal) assert.ok(facts.owner && facts.backgroundLocked && facts.modalCloseClear)
    await driver.capture(label)
    return facts
  }
  const nativeMeasurement = async (label, requested) => {
    const value = await driver.main(id => {
      const { BrowserWindow, screen } = globalThis.__mediaInAppAudit.electron
      const window = BrowserWindow.fromId(id)
      const display = screen.getDisplayMatching(window.getBounds())
      return { windowBounds: window.getBounds(), contentBounds: window.getContentBounds(),
        displayId: display.id, scaleFactor: display.scaleFactor, displayBounds: display.bounds, workArea: display.workArea,
        applicationZoom: window.webContents.getZoomFactor(),
        allDisplays: screen.getAllDisplays().map(item => ({ id: item.id, scaleFactor: item.scaleFactor, bounds: item.bounds })) }
    }, driver.getWindowId())
    value.renderer = await driver.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio }))
    value.label = label
    value.requested = requested
    report.nativeDpi.push(value)
    if (requested.zoom !== 1) report.applicationZoom.push(value)
    return value
  }
  let installations, managed, canvas, runViews = {}
  try {
    timeout = setTimeout(() => child?.kill(), 12 * 60_000)
    await launch()
    await check('isolation', async () => {
      assert.equal(report.runtime.isPackaged, false)
      assert.equal(path.resolve(report.runtime.profile), path.resolve(profile))
      return { runtime: report.runtime, copiedBuildMatches: true, routes: JSON.parse(fs.readFileSync(fixtureFile)).routes }
    })
    await check('navigation', async () => {
      const facts = await driver.evaluate(() => {
        const rail = document.querySelector('.app-navigation-rail'), settings = document.querySelector('.app-settings-button')
        const buttons = [...rail.querySelectorAll('nav button')].map(button => ({
          label: button.getAttribute('aria-label'), title: button.title, box: button.getBoundingClientRect().toJSON(),
        }))
        return { buttons, width: rail.getBoundingClientRect().width, settings: settings.getBoundingClientRect().toJSON(),
          viewportHeight: innerHeight, oldTopbarControls: Boolean(document.querySelector('.topbar-settings-button,.topbar-select')) }
      })
      assert.deepEqual(facts.buttons.map(button => button.label), ['工作台', '导演台', '素材库', '模板库'])
      assert.ok(Math.abs(facts.width - 56) <= 1)
      assert.ok(facts.buttons.every(button => button.title && button.box.width >= 40 && button.box.height >= 40))
      assert.equal(facts.oldTopbarControls, false)
      assert.ok(facts.settings.bottom >= facts.viewportHeight - 32)
      await driver.click('.app-navigation-rail nav button', undefined, 0)
      await driver.key('Tab')
      assert.equal(await driver.evaluate(() => document.activeElement?.matches('.app-navigation-rail nav button')), true)
      return facts
    })
    await check('panel', async () => {
      await page(0)
      const defaultWidth = await driver.evaluate(() => document.querySelector('.workbench-task-panel').getBoundingClientRect().width)
      assert.ok(Math.abs(defaultWidth - 240) <= 1)
      await driver.click('.workbench-task-panel-resize')
      await driver.key('Right')
      await driver.wait(() => driver.evaluate(key => JSON.parse(localStorage.getItem(key)).width === 248, panelKey), 'panel keyboard width save')
      for (let index = 1; index < 4; index++) {
        await page(index)
        assert.equal(await driver.evaluate(() => [...document.querySelectorAll('.workbench-task-panel,.workspace-tree')].some(element => element.getClientRects().length && !element.closest('[hidden]'))), false)
      }
      await page(0)
      assert.ok(Math.abs(await driver.evaluate(() => document.querySelector('.workbench-task-panel').getBoundingClientRect().width) - 248) <= 1)
      await driver.click('.workbench-task-panel-collapse')
      assert.equal(await driver.evaluate(() => document.querySelector('.nav-list button[aria-controls]').getAttribute('aria-expanded')), 'false')
      await driver.click('.nav-list button[data-task-panel-reopen]')
      await driver.click('.new-task-button')
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.new-task-dialog'))), 'native new-task entrance')
      await driver.key('Escape')
      return { defaultWidth, savedWidth: 248, pageIsolation: true, collapsedAndRestored: true }
    })
    await check('general', () => preferences('light', 'en'))
    const retryPassed = await check('preference-retry', async () => {
      await openGeneral()
      await failOnce('video-tool:patch-user-preferences')
      await choose('.general-settings-field:nth-child(1) button[aria-haspopup=listbox]', 'dark')
      const geometry = await noticeGeometry('general-unsaved-preference', true)
      assert.equal(await driver.evaluate(() => document.documentElement.dataset.theme), 'dark')
      assert.equal((await driver.evaluate(() => window.videoTool.getSettings())).appearanceTheme, 'light')
      await driver.click('.notification-card__actions button.secondary-button', ['Retry saving', '重试保存'])
      await driver.wait(() => driver.evaluate(async () => (await window.videoTool.getSettings()).appearanceTheme === 'dark'), 'explicit preference retry saves')
      await closeDialogs()
      return geometry
    })
    await check('settings-notification', async () => {
      assert.ok(retryPassed, 'Preference failure feedback prerequisite did not pass')
      return { productionOperation: 'UserPreferenceController patch -> Main reject once -> owned feedback -> retry', linkedCheck: 'preference-retry' }
    })
    await preferences('dark', 'zh')
    await closeDialogs()
    installations = await driver.evaluate(async ({ baseUrl, syntheticKey }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const result = []
      for (const protocol of ['chat-completions', 'responses']) {
        const value = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible',
          connectionKind: 'custom', displayName: `QA ${protocol}`, url: baseUrl, apiKey: syntheticKey })
        await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: value.id,
          endpointValues: { baseUrl, textProtocol: protocol, chatTokenParameter: 'max_completion_tokens' } })
        result.push({ id: value.id, protocol, label: `QA ${protocol}` })
      }
      return result
    }, { baseUrl, syntheticKey })
    report.installations = installations
    const chooseProvider = async installation => {
      await driver.click('.settings-nav button', ['供应商', 'Providers'])
      await driver.wait(() => driver.evaluate(label => [...document.querySelectorAll('.settings-provider-sidebar nav button')]
        .some(button => button.querySelector('strong')?.textContent === label), installation.label), 'fixture installation visible')
      const labels = await driver.evaluate(label => [...document.querySelectorAll('.settings-provider-sidebar nav button')]
        .filter(button => button.querySelector('strong')?.textContent === label).map(button => button.textContent.trim()), installation.label)
      await driver.click('.settings-provider-sidebar nav button', labels)
      await driver.wait(() => driver.evaluate(baseUrl => document.querySelector('input[name=baseUrl]')?.value === baseUrl &&
        document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false', baseUrl), 'fixture provider selected')
    }
    const syncPassed = await check('model-sync', async () => {
      await openGeneral()
      const result = []
      for (const installation of installations) {
        await chooseProvider(installation)
        await driver.click('.settings-provider-detail button', ['拉取模型', 'Fetch models'])
        await driver.wait(() => driver.evaluate(() => document.querySelectorAll('.settings-preview-row').length >= 7), 'exact fixture directory preview')
        const rows = await driver.evaluate(() => [...document.querySelectorAll('.settings-preview-row')].map(row => {
          const input = row.querySelector(':scope > input')
          return { model: row.querySelector('small')?.textContent, text: row.textContent,
            label: input?.getAttribute('aria-label'), disabled: input?.disabled }
        }))
        for (const model of [...textModels, ...imageModels]) {
          const found = rows.find(row => row.model === model)
          assert.ok(found && !found.disabled, `Target ${model} cannot be checked in actual settings`)
          await driver.click(topDialog + ' input[type=checkbox]', [found.label])
        }
        await driver.capture(`model-sync-checked-${installation.protocol}`)
        await driver.click(topDialog + ' footer button', ['添加所选模型', 'Add selected models'])
        await driver.wait(() => driver.evaluate(selector => !document.querySelector(selector + ' .settings-preview-row'), topDialog), 'checked models added')
        const stored = await driver.evaluate(() => window.videoTool.listManagedProviderModels())
        for (const id of [...textModels, ...imageModels]) {
          const model = stored.find(model => model.providerInstallationId === installation.id && model.upstreamModel === id)
          assert.ok(model, `Missing persisted model ${id}`)
          assert.equal(model.mediaKind, textModels.includes(id) ? 'text' : 'image')
        }
        assert.equal(stored.some(model => ['gpt-image-1', 'gpt-image-1.5'].includes(model.upstreamModel)), false)
        result.push({ installation, rows })
      }
      managed = await driver.evaluate(() => window.videoTool.listManagedProviderModels())
      await closeDialogs()
      return result
    })
    if (syncPassed) await check('model-default', async () => {
      await openGeneral()
      await driver.click('.settings-nav button', ['模型管理', 'Model management'])
      const defaults = []
      for (const upstreamModel of ['gpt-6-astra', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']) {
        // Two connections have the same exact upstream ID; choose the first visible row
        // and assert its returned installation identity rather than matching by ID alone.
        const selector = `.media-model-row:has(strong[title=${JSON.stringify(upstreamModel)}]) button[aria-label="设为默认模型"]`
        await driver.click(selector)
        const value = await driver.wait(async () => (await driver.evaluate(() => window.videoTool.listManagedProviderModels()))
          .find(model => model.upstreamModel === upstreamModel && model.isDefault), `default ${upstreamModel} persisted`)
        defaults.push({ id: value.id, upstreamModel, mediaKind: value.mediaKind })
        await driver.capture(`native-default-${upstreamModel.replaceAll('.', '-')}`)
      }
      report.defaults = defaults
      await closeDialogs()
      return defaults
    })
    else blocked(['model-default', 'image-model-options', 'image-upload', 'image-graph', 'video-upload', 'video-graph', 'audio-blocked-ui', 'main-notification', 'media-modal-notification'], 'Target model addition failed')
    if (syncPassed) await check('image-model-options', async () => {
      await closeDialogs()
      const fixture = await driver.evaluate(async installationId => {
        const api = window.videoTool
        const models = (await api.listManagedProviderModels()).filter(model => model.providerInstallationId === installationId &&
          model.mediaKind === 'image' && ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'].includes(model.upstreamModel))
        if (models.length !== 2) throw Error('Exact two Image 2.5 models are required for actual UI selection')
        await api.createWorkspaceItem({ kind: 'chat', title: 'Image 2.5 App QA Chat' })
        await api.createWorkspaceItem({ kind: 'canvas', title: 'Image 2.5 App QA Canvas' })
        const session = await api.getSessionState()
        const chat = session.workspaceItems.find(item => item.title === 'Image 2.5 App QA Chat')
        const canvas = session.workspaceItems.find(item => item.title === 'Image 2.5 App QA Canvas')
        const workflow = await api.getWorkflowForCanvasItem(canvas.id)
        const receipt = await api.applyCanvasCommand({ commandId: 'qa-image25-selectable-node', workflowId: workflow.id,
          expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{
            id: 'draft-image25-selectable', type: 'image_generation', position: { x: 160, y: 100 },
            data: { label: 'QA Image 2.5 selection', functionMode: 'generate', prompt: '',
              modelConfigId: models[0].id, providerProfileId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
          }] }] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        const published = await api.getWorkflowForCanvasItem(canvas.id)
        return { models, chatItemId: chat.id, canvasItemId: canvas.id,
          nodeId: published.nodes.find(node => node.data.label === 'QA Image 2.5 selection').id }
      }, installations[0].id)
      report.imageModelSurfaces = fixture
      const posts = report.receiverRequests.filter(request => request.method === 'POST').length
      const inspectOptions = async (scope, selector) => {
        const observations = []
        for (const model of fixture.models) {
          await driver.click(selector)
          const options = await driver.wait(() => driver.evaluate(() => {
            const menu = [...document.querySelectorAll('.select-menu-popover')].find(element => element.getClientRects().length)
            return menu ? [...menu.querySelectorAll('[role=option]')].map(option => ({
              value: option.dataset.value, label: option.textContent, disabled: option.disabled,
              disabledReason: option.dataset.disabledReason,
            })) : null
          }), `${scope} actual image model options`)
          for (const target of fixture.models) assert.ok(options.some(option => option.value === target.id && !option.disabled),
            `${scope} excludes selectable ${target.upstreamModel}`)
          await driver.capture(`image25-${scope}-${model.upstreamModel}-options`)
          await driver.click(`[role=option][data-value=${JSON.stringify(model.id)}]`)
          await driver.wait(() => driver.evaluate(({ selector, modelId }) =>
            document.querySelector(selector)?.dataset.value === modelId, { selector, modelId: model.id }),
          `${scope} selected original model identity`)
          await driver.key('Escape')
          if (scope === 'canvas') await driver.wait(() => driver.evaluate(async ({ itemId, nodeId, modelId }) =>
            (await window.videoTool.getWorkflowForCanvasItem(itemId)).nodes.find(node => node.id === nodeId)?.data.modelConfigId === modelId,
          { itemId: fixture.canvasItemId, nodeId: fixture.nodeId, modelId: model.id }), 'Canvas image model choice persisted')
          observations.push({ modelConfigId: model.id, upstreamModel: model.upstreamModel, options })
        }
        return observations
      }
      await driver.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), fixture.chatItemId)
      await reload()
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.dream-composer-card'))), 'actual Chat composer')
      const chatMode = '.dream-composer-card button[aria-label="生成模式"],.dream-composer-card button[aria-label="Generation mode"]'
      await driver.click(chatMode)
      await driver.click('[role=option][data-value=image]')
      await driver.key('Escape')
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.dream-composer-card[data-media-kind=image]'))), 'actual Chat image mode')
      const chat = await inspectOptions('chat', '.dream-composer-card[data-media-kind=image] .media-composer__model button')
      await driver.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), fixture.canvasItemId)
      await reload()
      await driver.click(`.react-flow__node[data-id=${JSON.stringify(fixture.nodeId)}] .workflow-generator-preview`)
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.canvas-node-composer[data-node-type=image_generation]'))), 'actual Canvas image composer')
      const canvas = await inspectOptions('canvas', '.canvas-node-composer[data-node-type=image_generation] .media-composer__model button')
      await driver.key('Escape')
      assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, posts, 'Model selection generated an unauthorized image request')
      return { chat, canvas, generation: 'Unrun; actual selectable UI only' }
    })
    await check('nested-notification', async () => {
      await openGeneral()
      await chooseProvider(installations[0])
      await driver.click('.settings-provider-detail button', ['添加模型', 'Add model'])
      await driver.wait(() => driver.evaluate(selector => Boolean(document.querySelector(selector + ' input[name=upstream-model]')), topDialog), 'actual nested manual model modal')
      await driver.click(topDialog + ' input[name=upstream-model]')
      await driver.type('QA/Nested-Explicit-Failure')
      await driver.click(topDialog + ' button[aria-label="模型协议"]')
      await driver.click('[role=option][data-value="openai-compatible-text-v1"]')
      await driver.key('Escape')
      await driver.wait(() => driver.evaluate(() => !document.querySelector('.select-menu-popover')), 'manual protocol menu closed')
      await failOnce('video-tool:add-managed-provider-model', 'QA/Nested-Explicit-Failure')
      await driver.click(topDialog + ' button[type=submit]')
      const geometry = await noticeGeometry('nested-manual-model-failure', true)
      assert.equal(await driver.evaluate(selector => document.querySelector(selector + ' input[name=upstream-model]')?.value, topDialog), 'QA/Nested-Explicit-Failure')
      await driver.click('.notification-dismiss')
      await closeDialogs()
      return geometry
    })
    await closeDialogs()
    await page(0)
    await check('modal-notification', async () => {
      await driver.click('.new-task-button')
      await driver.click('.new-task-dialog input:not([type])')
      await driver.key('A', ['control'])
      await driver.type('QA modal task draft')
      await failOnce('video-tool:create-workspace-item', 'QA modal task draft')
      await driver.click('.new-task-dialog button[type=submit]')
      const geometry = await noticeGeometry('new-task-owned-failure', true)
      assert.equal(await driver.evaluate(() => document.querySelector('.new-task-dialog input:not([type])')?.value), 'QA modal task draft')
      await driver.click('.notification-dismiss')
      assert.equal(await driver.evaluate(() => Boolean(document.querySelector('.app-navigation-rail').closest('[inert]'))), true)
      await driver.key('Escape')
      await driver.click('.new-task-button')
      assert.equal(await driver.evaluate(() => Boolean(document.querySelector('.notification-card'))), false, 'Closed modal error revived in a fresh modal')
      await driver.key('Escape')
      return geometry
    })
    await closeDialogs()
    if (syncPassed) {
      const setupPassed = await check('canvas-input-setup', async () => {
        canvas = await driver.evaluate(async ({ media, installations }) => {
        const api = window.videoTool
        const models = await api.listManagedProviderModels()
        const chatModel = models.find(model => model.providerInstallationId === installations[0].id && model.upstreamModel === 'gpt-6-astra')
        const responsesModel = models.find(model => model.providerInstallationId === installations[1].id && model.upstreamModel === 'gpt-6.1-sol')
        await api.createWorkspaceItem({ kind: 'canvas', title: 'Text multimodal App QA Canvas' })
        const item = (await api.getSessionState()).workspaceItems.find(item => item.title === 'Text multimodal App QA Canvas')
        const workflow = await api.getWorkflowForCanvasItem(item.id)
        const fromBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0))
        const image = await api.importTextGenerationInput({ kind: 'image', bytes: fromBase64(media.image), name: 'QA real PNG original.png', mimeType: 'image/png' })
        const video = await api.importTextGenerationInput({ kind: 'video', bytes: fromBase64(media.video), name: 'QA real MP4 original.mp4', mimeType: 'video/mp4' })
        const audio = await api.importTextGenerationInput({ kind: 'audio', bytes: fromBase64(media.audio), name: 'QA real WAV original.wav', mimeType: 'audio/wav' })
        const assets = {}
        for (const kind of ['image', 'video']) {
          const result = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: kind === 'image' ? 'Image' : 'Video',
            name: `QA library ${kind} original`, fileName: `QA-original.${kind === 'image' ? 'png' : 'mp4'}`,
            mimeType: kind === 'image' ? 'image/png' : 'video/mp4', bytes: fromBase64(media[kind]).buffer })
          if (!result.asset) throw Error(`Production local upload failed for ${kind}`)
          assets[kind] = result.asset
        }
        const entries = [
          { key: 'image-upload', kind: 'image', model: chatModel, attachments: [image], position: { x: 80, y: 100 } },
          { key: 'image-graph', kind: 'image', model: chatModel, position: { x: 450, y: 100 } },
          { key: 'video-upload', kind: 'video', model: chatModel, attachments: [video], position: { x: 80, y: 400 } },
          { key: 'video-graph', kind: 'video', model: responsesModel, position: { x: 450, y: 400 } },
          { key: 'audio-blocked', kind: 'audio', model: chatModel, attachments: [audio], position: { x: 80, y: 700 } },
        ]
        const receipt = await api.applyCanvasCommand({ commandId: 'qa-add-original-media-nodes', workflowId: workflow.id, expectedGraphRevision: workflow.revision,
          operations: [{ type: 'add_nodes', nodes: [
            ...entries.map(entry => ({ id: `draft-${entry.key}`, type: 'text_generation', position: entry.position,
              data: { label: `QA ${entry.key}`, prompt: 'Analyze the controlled visual content. Identify frame-analysis limitations.',
                generationPrompt: 'Analyze the controlled visual content. Identify frame-analysis limitations.',
                modelConfigId: entry.model.id, model: entry.model.upstreamModel, maxTokens: 128, temperature: 0.3,
                ...(entry.attachments ? { attachments: entry.attachments } : {}) } })),
            ...['image', 'video'].map((kind, index) => ({ id: `draft-source-${kind}`, type: `${kind}_asset`, position: { x: 800, y: 100 + index * 300 },
              data: { assetId: assets[kind].id, assetUrl: assets[kind].assetUrl, name: assets[kind].name, status: assets[kind].status, namespace: 'hoodmagic' } })),
          ] }] })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        const next = await api.getWorkflowForCanvasItem(item.id)
        const ids = Object.fromEntries(entries.map(entry => [entry.key, next.nodes.find(node => node.data.label === `QA ${entry.key}`).id]))
        await api.setActiveWorkspaceItem(item.id)
        return { itemId: item.id, workflowId: next.id, nodeIds: ids, attachments: { image, video, audio }, assetIds: { image: assets.image.id, video: assets.video.id },
          sourceNodeIds: Object.fromEntries(['image', 'video'].map(kind => [kind, next.nodes.find(node => node.data.assetId === assets[kind].id).id])),
          models: { chat: chatModel.upstreamModel, responses: responsesModel.upstreamModel } }
        }, { media, installations })
        return canvas
      })
      if (setupPassed) {
        report.canvas = canvas
        assert.equal(canvas.attachments.image.contentHash, media.imageHash)
        assert.equal(canvas.attachments.video.contentHash, media.videoHash)
        assert.equal(canvas.attachments.audio.contentHash, media.audioHash)
        await check('canvas-reference-save', async () => {
          const receipt = await driver.evaluate(async canvas => {
            const api = window.videoTool
            const workflow = await api.getWorkflowForCanvasItem(canvas.itemId)
            const edges = ['image', 'video'].map(kind => {
              const source = workflow.nodes.find(node => node.id === canvas.sourceNodeIds[kind])
              if (!source?.data?.assetId) throw Error(`Missing persisted ${kind} asset source node`)
              // This is the exact Renderer factory binding emitted by
              // canvasModelOperations.toCandidateEdge for text targets.
              return {
                id: `qa-${kind}-context-edge`,
                sourceNodeId: source.id,
                sourceHandle: kind,
                targetNodeId: canvas.nodeIds[`${kind}-graph`],
                targetHandle: kind === 'image' ? 'referenceImages' : 'referenceVideos',
                order: 0,
                binding: { mode: 'asset', sourceNodeId: source.id, assetId: source.data.assetId },
              }
            })
            const command = await api.applyCanvasCommand({
              commandId: 'qa-connect-original-library-media',
              workflowId: workflow.id,
              expectedGraphRevision: workflow.revision,
              operations: [{ type: 'connect_edges', edges }],
            })
            if (!command.ok) throw Error(JSON.stringify(command))
            return { command, edges, graphRevision: workflow.revision }
          }, canvas)
          return receipt
        })
      } else {
        blocked(['canvas-reference-save', 'image-graph', 'video-graph'], 'Canvas input setup failed before a real asset edge could be attempted')
      }
      if (setupPassed) {
      await reload()
      await driver.wait(() => driver.evaluate(() => document.querySelectorAll('.workflow-node-text-generator').length === 5), 'five production text nodes, including retained blocked audio')
      if (await driver.find('.react-flow__controls-fitview')) {
        await driver.click('.react-flow__controls-fitview')
        await driver.paint()
      }
      const closeComposer = async () => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (!await driver.evaluate(() => Boolean(document.querySelector('.canvas-node-composer')))) return
          await driver.evaluate(() => {
            const target = document.querySelector('.canvas-node-composer textarea,[contenteditable="true"],.canvas-node-composer button')
            if (target instanceof HTMLElement) target.focus()
          })
          await driver.key('Escape')
        }
        await driver.wait(() => driver.evaluate(() => !document.querySelector('.canvas-node-composer')), 'Canvas text composer closed')
      }
      const submit = async (id, outcome = 'success') => {
        const nodeId = canvas.nodeIds[id], kind = id.startsWith('video') ? 'video' : 'image'
        const protocol = id === 'video-graph' ? 'responses' : 'chat-completions'
        const before = report.receiverRequests.filter(request => request.method === 'POST').length
        fixture.state.expectation = { id, kind, protocol, model: protocol === 'responses' ? canvas.models.responses : canvas.models.chat, outcome }
        await driver.click(`.react-flow__node[data-id=${JSON.stringify(nodeId)}] .workflow-generator-preview`)
        await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.canvas-node-composer[data-node-type=text_generation]'))), 'actual text composer')
        await driver.paint()
        const materialGeometry = await driver.evaluate(() => {
          const composer = document.querySelector('.canvas-node-composer[data-node-type=text_generation]')
          const toolbar = composer?.querySelector('.media-composer__toolbar')
          const material = composer?.querySelector('.composer-material-single')
          if (!toolbar || !material) return null
          const toolbarRect = toolbar.getBoundingClientRect(), materialRect = material.getBoundingClientRect()
          return {
            toolbarTop: toolbarRect.top,
            materialTop: materialRect.top,
            materialBottom: materialRect.bottom,
            captions: [...material.querySelectorAll('.composer-material__name,.composer-material__role')].map(caption => ({
              text: caption.textContent,
              top: caption.getBoundingClientRect().top,
              bottom: caption.getBoundingClientRect().bottom,
            })),
          }
        })
        assert.ok(materialGeometry?.captions.length >= 2, 'Text material lost its name or source/method caption')
        for (const caption of materialGeometry.captions) {
          assert.ok(caption.bottom <= materialGeometry.materialBottom + 1, 'Text material caption escaped its card height')
          assert.ok(caption.bottom <= materialGeometry.toolbarTop + 1, 'Text material caption overlaps the model toolbar')
        }
        ;(report.textMaterialGeometry ||= []).push({ id, outcome, ...materialGeometry })
        await driver.capture(`canvas-${id}-before-${outcome}`)
        const previous = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId })
        const previousIds = new Set(previous.runs.map(run => run.id))
        await driver.click('.canvas-node-composer[data-node-type=text_generation] button.media-composer__send')
        const view = await driver.wait(async () => {
          const view = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId })
          const newRuns = view.runs.filter(run => !previousIds.has(run.id))
          assert.ok(newRuns.length <= 1, 'One native submit created multiple runs')
          const latest = newRuns[0]
          if (!latest) return null
          if (['submission_unknown', 'cancelled', 'interrupted', 'rejected'].includes(latest.status))
            throw Error(`Unexpected new execution status ${JSON.stringify(latest)}`)
          if (['failed', 'succeeded'].includes(latest.status)) {
            assert.equal(latest.status, outcome === 'error' ? 'failed' : 'succeeded', JSON.stringify(latest))
            return view
          }
          return null
        }, `actual HTTP ${id} ${outcome}`, 60_000)
        assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, before + 1, 'Native submit must produce exactly one HTTP request')
        assert.equal(report.receiverErrors.length, 0)
        if (outcome === 'success') {
          assert.ok(view.activeText?.includes(`QA ${id}`))
          const succeeded = view.runs.find(run => !previousIds.has(run.id) && run.status === 'succeeded')
          assert.equal(succeeded.configurationSnapshot.upstreamModel, fixture.state.expectation.model)
          if (id.endsWith('graph')) assert.equal(succeeded.graphSnapshot.references.length, 1)
          runViews[id] = { runId: succeeded.id, artifactIds: view.artifacts.map(artifact => artifact.id), activeText: view.activeText,
            inputSnapshot: succeeded.inputSnapshot, graphSnapshot: succeeded.graphSnapshot }
          await driver.capture(`canvas-${id}-actual-http-success`)
          await closeComposer()
        }
        fixture.state.expectation = null
        return { receiver: report.receiverRequests.at(-1), view }
      }
      await check('main-notification', async () => {
        await submit('image-upload', 'error')
        const facts = await noticeGeometry('main-canvas-known-rejection', false)
        await driver.click('.notification-dismiss')
        await closeComposer()
        return facts
      })
      for (const id of ['image-upload', 'video-upload']) await check(id, () => submit(id))
      if (report.checks.find(item => item.id === 'canvas-reference-save').status === 'Passed') {
        for (const id of ['image-graph', 'video-graph']) await check(id, () => submit(id))
      } else {
        blocked(['image-graph', 'video-graph'], 'Real asset binding connect_edges was rejected by Main validation; retained as a production failure')
      }
      report.runViews = runViews
      await check('audio-blocked-ui', async () => {
        const posts = report.receiverRequests.filter(request => request.method === 'POST').length
        await driver.key('Escape')
        await driver.click(`.react-flow__node[data-id=${JSON.stringify(canvas.nodeIds['audio-blocked'])}] .workflow-generator-preview`)
        await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.canvas-node-composer[data-node-type=text_generation]'))), 'actual blocked audio text composer')
        const facts = await driver.evaluate(() => {
          const composer = document.querySelector('.canvas-node-composer[data-node-type=text_generation]')
          const run = composer.querySelector('button.media-composer__send')
          return { disabled: run.disabled, explanation: composer.textContent,
            settingsButtons: [...composer.querySelectorAll('button')].filter(button => /查看供应商设置|View provider settings/u.test(button.textContent))
              .map(button => ({ label: button.textContent, disabled: button.disabled })) }
        })
        assert.equal(facts.disabled, true, 'Audio input must be blocked before any supplier submission')
        assert.match(facts.explanation, /音频理解|audio understanding|transcription/iu)
        assert.ok(facts.settingsButtons.some(button => !button.disabled), 'Missing executable provider settings configuration entrance')
        const retained = await driver.evaluate(async ({ itemId, nodeId }) =>
          (await window.videoTool.getWorkflowForCanvasItem(itemId)).nodes.find(node => node.id === nodeId).data.attachments,
        { itemId: canvas.itemId, nodeId: canvas.nodeIds['audio-blocked'] })
        assert.ok(retained.some(input => input.kind === 'audio' && input.contentHash === media.audioHash))
        await driver.capture('audio-actual-original-retained-disabled-run')
        await driver.click('.canvas-node-composer[data-node-type=text_generation] button', ['查看供应商设置', 'View provider settings'])
        await driver.wait(() => driver.evaluate(() => [...document.querySelectorAll('.settings-nav button[aria-pressed=true]')]
          .some(button => ['供应商', 'Providers'].includes(button.textContent.trim()))), 'native blocked-audio provider settings deep link')
        await driver.capture('audio-blocked-native-provider-settings-configuration')
        await closeDialogs()
        assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, posts)
        const view = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId: canvas.nodeIds['audio-blocked'] })
        assert.equal(view.runs.length, 0, 'Blocked audio UI created a generation run')
        await driver.key('Escape')
        return { facts, originalSha256: media.audioHash, retained, nativeSettingsDeepLink: true, zeroSubmissions: true,
          audioAnalysis: 'Blocked; missing executable audio-understanding/transcription service' }
      })
      await check('media-modal-notification', async () => {
        const posts = report.receiverRequests.filter(request => request.method === 'POST').length
        const graphBefore = await driver.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), canvas.itemId)
        // Only semantic identities cross the actual Preload. Main resolves the
        // persisted asset original and opens the production media workspace.
        const openMarker = `qa-media-open-${Date.now()}`
        await traceOnce('hoodmagic:canvas-media:open', openMarker)
        await driver.click(`.react-flow__node[data-id=${JSON.stringify(canvas.sourceNodeIds.image)}] [data-media-viewer-trigger="image"]`)
        await driver.wait(() => driver.main(marker => globalThis.__mediaInAppAudit.receipts
          .some(receipt => receipt.channel === 'hoodmagic:canvas-media:open' && receipt.marker === marker), openMarker),
        'native Canvas media open receipt')
        const openReceipt = await driver.main(marker => globalThis.__mediaInAppAudit.receipts
          .find(receipt => receipt.channel === 'hoodmagic:canvas-media:open' && receipt.marker === marker), openMarker)
        const opened = openReceipt?.receipt
        if (!opened?.sessionId) throw Error(`Canvas media open did not return a session: ${JSON.stringify(openReceipt)}`)
        let evidence
        try {
          await driver.wait(() => driver.evaluate(() => {
            const image = document.querySelector('.media-workspace-dialog .media-preview__image')
            return image?.complete && image.naturalWidth === 96
          }), 'actual original image asset preview')
          await driver.capture('media-actual-asset-original-preview')
          const editAction = await driver.find(
            '.media-preview__actions button',
            ['编辑图片', 'Edit image', '蒙版编辑', 'Masked edit'],
          )
          if (!editAction) {
            await closeMedia()
            return {
              opened,
              previewOnly: true,
              editUnavailableForLocalAsset: true,
              editorSaveScenario: 'Unrun; local asset previews intentionally do not expose generated-result editing',
              noGeneration: true,
            }
          }
          await driver.click('.media-preview__actions button', ['编辑图片', 'Edit image', '蒙版编辑', 'Masked edit'])
          await driver.wait(() => driver.evaluate(() => {
            const image = document.querySelector('.media-workspace-dialog .image-mask-editor__source')
            return image?.naturalWidth === 96 && Boolean(document.querySelector('.image-mask-editor__save'))
          }), 'native preview-to-image-editor')
          const selector = '.media-workspace-dialog .image-mask-editor__prompt-field textarea'
          await driver.click(selector)
          await driver.key('A', ['control'])
          await driver.type('QA media save-only draft retained')
          const sessionBefore = await driver.evaluate(sessionId => window.videoTool.canvasMediaSessions.readSession(sessionId), opened.sessionId)
          await failOnce('hoodmagic:canvas-media:save', opened.sessionId)
          await driver.click('.media-workspace-dialog .image-mask-editor__save')
          // Detect inline-only production feedback promptly and preserve its
          // evidence, while keeping the public-layout expectation unchanged.
          await driver.wait(() => driver.evaluate(() =>
            Boolean(document.querySelector('.notification-host .notification-card,.media-window__local-feedback [role=alert],.image-mask-editor [role=alert]'))),
          'actual save-only acknowledgement rejection feedback')
          const feedback = await driver.evaluate(() => ({
            sharedHost: Boolean(document.querySelector('.notification-host .notification-card')),
            inline: [...document.querySelectorAll('.media-window__local-feedback')].map(item => ({ text: item.textContent, box: item.getBoundingClientRect().toJSON() })),
            draft: document.querySelector('.image-mask-editor__prompt-field textarea')?.value,
            focusInEditor: Boolean(document.activeElement?.closest('.media-workspace-dialog')),
            backgroundLocked: Boolean(document.querySelector('.app-navigation-rail')?.closest('[inert]')),
          }))
          report.mediaSaveFeedback = feedback
          await driver.capture('media-actual-save-rejection-feedback')
          assert.equal(feedback.draft, 'QA media save-only draft retained')
          assert.equal(feedback.backgroundLocked && feedback.focusInEditor, true)
          const sessionAfter = await driver.evaluate(sessionId => window.videoTool.canvasMediaSessions.readSession(sessionId), opened.sessionId)
          assert.equal(sessionAfter.draftRevision, sessionBefore.draftRevision, 'Rejected save acknowledgement advanced the durable draft')
          assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, posts, 'Save-only operation submitted generation')
          assert.equal((await driver.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), canvas.itemId)).nodes.length,
            graphBefore.nodes.length, 'Rejected draft save created a derived node')
          assert.equal(feedback.sharedHost, true,
            'Actual media draft-save rejection uses inline feedback and has not reached the public upper-right NotificationHost')
          const geometry = await noticeGeometry('media-actual-owned-save-rejection', true)
          const dismissed = await driver.find('.notification-dismiss')
          let tabReached = false
          await driver.click(selector)
          for (let index = 0; index < 45; index++) {
            await driver.key('Tab')
            const focus = await driver.evaluate(() => ({
              dismiss: document.activeElement?.matches('.notification-dismiss'),
              modal: Boolean(document.activeElement?.closest('.media-workspace-dialog')),
            }))
            assert.equal(focus.modal, true, 'Native Tab escaped the media modal after rejection')
            if (focus.dismiss) { tabReached = true; break }
          }
          assert.equal(tabReached, true, 'Native Tab could not reach media notification dismissal')
          await driver.key('Enter')
          await driver.wait(() => driver.evaluate(() => !document.querySelector('.notification-card')), 'native media notification dismissed')
          assert.equal(await driver.evaluate(selector => document.querySelector(selector)?.value, selector), 'QA media save-only draft retained')
          evidence = { opened, sessionBeforeRevision: sessionBefore.draftRevision, rejectedSaveDidNotCommit: true,
            feedback, geometry, dismissed, nativeTab: true, noGeneration: true }
        } finally {
          await closeMedia().catch(() => {})
        }
        return evidence
      })
      } else {
        blocked(['image-upload', 'video-upload', 'audio-blocked-ui', 'main-notification', 'media-modal-notification'],
          'Canvas input setup failed before native text execution and media-modal scenarios could start')
      }
    }
    await check('matrix', async () => {
      const measurements = []
      for (const [width, height] of [[1280, 820], [1440, 900]]) for (const language of ['zh', 'en']) for (const theme of ['dark', 'light']) {
        await preferences(theme, language)
        await driver.surface(width, height, 1)
        for (let index = 0; index < 4; index++) {
          const key = await page(index)
          await driver.paint()
          const facts = await driver.evaluate(({ language, theme, key }) => {
            const rail = document.querySelector('.app-navigation-rail'), workspace = document.querySelector('.app-workspace')
            const panel = document.querySelector('.workbench-task-panel')
            return { language, theme, key, names: [...rail.querySelectorAll('nav button')].map(button => button.getAttribute('aria-label')),
              themeApplied: document.documentElement.dataset.theme, rail: rail.getBoundingClientRect().toJSON(),
              workspace: workspace.getBoundingClientRect().toJSON(), viewport: [innerWidth, innerHeight],
              content: document.querySelector('.workspace-content').getBoundingClientRect().toJSON(),
              redundantBanner: Boolean(workspace.querySelector(':scope > .topbar')),
              captionEmpty: !document.querySelector('.desktop-window-titlebar')?.textContent,
              captionBackground: getComputedStyle(document.querySelector('.desktop-window-titlebar')).backgroundColor,
              navigationBackground: getComputedStyle(rail).backgroundColor,
              treeVisible: Boolean(panel?.getClientRects().length && !panel.closest('[hidden]')),
              horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1 }
          }, { language, theme, key })
          assert.equal(facts.themeApplied, theme)
          assert.equal(facts.treeVisible, index === 0)
          assert.equal(facts.horizontalOverflow, false)
          assert.equal(facts.redundantBanner, false)
          assert.equal(facts.captionEmpty, true)
          assert.equal(facts.captionBackground, facts.navigationBackground)
          assert.ok(Math.abs(facts.content.top - facts.workspace.top) <= 1 && Math.abs(facts.content.bottom - facts.workspace.bottom) <= 1)
          assert.equal(facts.names[0], language === 'zh' ? '工作台' : 'Workbench')
          assert.ok(facts.workspace.right <= facts.viewport[0] + 1)
          await driver.capture(`app-${width}-${height}-${language}-${theme}-${key}`)
          measurements.push(facts)
        }
        await nativeMeasurement(`native-${width}-${language}-${theme}`, { width, height, zoom: 1 })
      }
      return measurements
    })
    await check('app-zoom', async () => {
      for (const [theme, language] of [['dark', 'zh'], ['light', 'en']]) {
        await preferences(theme, language)
        for (const zoom of [1, 1.25, 1.5]) {
          await driver.surface(1280, 820, zoom)
          for (let index = 0; index < 4; index++) {
            const key = await page(index)
            const facts = await nativeMeasurement(`${key}-${theme}-appzoom-${zoom}`, { width: 1280, height: 820, zoom })
            assert.equal(facts.applicationZoom, zoom)
            assert.equal(await driver.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
            await driver.capture(`appzoom-${Math.round(zoom * 100)}-${language}-${theme}-${key}`)
          }
          await openGeneral()
          await driver.capture(`general-compact-appzoom-${Math.round(zoom * 100)}-${language}-${theme}`)
          await closeDialogs()
        }
      }
      return { measurements: report.applicationZoom, evidence: 'Electron setZoomFactor; separate from native scaleFactor' }
    })
    await check('native-dpi', async () => {
      await driver.surface(1440, 900, 1)
      const facts = await nativeMeasurement('actual-current-display', { width: 1440, height: 900, zoom: 1 })
      const coverage = [1, 1.25, 1.5].map(scaleFactor => ({
        scaleFactor, status: report.nativeDpi.some(item => item.applicationZoom === 1 && item.scaleFactor === scaleFactor) ? 'Passed' : 'Unrun',
        evidence: 'Only windows actually measured on this display count; no forced device scale factor',
      }))
      report.nativeDpiCoverage = coverage
      return { facts, coverage }
    })
    await check('restart', async () => {
      await preferences('light', 'en')
      await page(0)
      await driver.click('.workbench-task-panel-collapse')
      const before = await driver.evaluate(async key => ({
        preferences: await window.videoTool.getSettings(), panel: JSON.parse(localStorage.getItem(key)),
        models: await window.videoTool.listManagedProviderModels(),
      }), panelKey)
      const posts = report.receiverRequests.filter(request => request.method === 'POST').length
      await stop()
      await launch()
      const after = await driver.evaluate(async key => ({
        preferences: await window.videoTool.getSettings(), panel: JSON.parse(localStorage.getItem(key)),
        models: await window.videoTool.listManagedProviderModels(),
      }), panelKey)
      for (const field of ['appearanceTheme', 'interfaceLanguage']) assert.equal(after.preferences[field], before.preferences[field])
      assert.deepEqual(after.panel, before.panel)
      assert.equal(await driver.evaluate(() => document.documentElement.dataset.theme), 'light')
      assert.equal(await driver.evaluate(() => document.querySelector('.app-navigation-rail nav button')?.getAttribute('aria-label')), 'Workbench')
      assert.deepEqual(after.models.filter(model => model.isDefault).map(model => model.id).sort(), before.models.filter(model => model.isDefault).map(model => model.id).sort())
      if (canvas) for (const [id, expected] of Object.entries(runViews)) {
        const restored = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId: canvas.nodeIds[id] })
        assert.equal(restored.activeText, expected.activeText)
        assert.ok(restored.runs.some(run => run.id === expected.runId && run.status === 'succeeded'))
        assert.deepEqual(restored.artifacts.map(artifact => artifact.id), expected.artifactIds)
      }
      assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, posts, 'Cold restart resubmitted a provider request')
      await driver.capture('full-app-cold-restart-preferences-defaults-panel')
      return { before: { theme: before.preferences.appearanceTheme, language: before.preferences.interfaceLanguage, panel: before.panel },
        defaults: after.models.filter(model => model.isDefault).map(model => ({ id: model.id, upstreamModel: model.upstreamModel })),
        restoredRuns: Object.keys(runViews), noResubmission: true }
    })
    await stop()
    const transport = fs.existsSync(requestLog) ? fs.readFileSync(requestLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
    report.transportRequests = transport
    const observedNetwork = report.launches.flatMap(launch => launch.controlledNetwork)
    assert.ok(observedNetwork.every(request => request.controlled), 'Actual Main HTTP contacted an origin outside the independent receiver')
    assert.equal(observedNetwork.length, report.receiverRequests.length, 'HTTP dispatch/receiver counts disagree')
    assert.equal(transport.length, report.receiverRequests.length)
    assert.ok(transport.every(request => request.matched && request.host === hostname))
    assert.equal(report.receiverErrors.length, 0)
    report.consoleErrors = report.launches.flatMap(launch => launch.consoleErrors)
    assert.deepEqual(report.consoleErrors, [])
    report.status = report.checks.some(check => check.status === 'Failed') ? 'Failed' :
      report.checks.some(check => check.status === 'Blocked') ? 'Blocked' : 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error.stack || error)
    if (driver) await driver.capture('full-app-failure').catch(() => {})
  } finally {
    if (timeout) clearTimeout(timeout)
    if (driver) await stop().catch(error => { report.shutdownError = String(error.stack || error) })
    if (child?.exitCode === null) child.kill()
    await new Promise(resolve => fixture.server.close(resolve))
    fs.writeFileSync(path.join(report.output, 'electron-process.log'), log)
    report.finishedAt = new Date().toISOString()
    assert.ok(report.checks.every(check => statuses.includes(check.status)))
    save()
  }
  return report
}

async function main(argv) {
  const opts = options(argv)
  if (opts.help) {
    console.log([
      'Prepare QA only: node scripts/text-multimodal-layout-acceptance.cjs',
      'After main-thread check/build approval: node scripts/text-multimodal-layout-acceptance.cjs --run --build-log=output/text-multimodal-check.log',
      'Optional: --out-dir=apps/video-tool/out (existing complete App output inside the repository)',
      'Optional: --diagnostic (explicitly label a caller-authorized previous-build diagnosis, not final acceptance)',
      'No build, package, real supplier, existing-profile access, or cleanup is performed.',
    ].join('\n'))
    return
  }
  const report = prepareReport(opts.out)
  console.log(`QA evidence: ${report.output}`)
  if (!opts.run) { console.log('Prepared; all App checks Unrun. Waiting for explicit build approval and --run.'); return }
  try { await run(opts, report) }
  catch (error) {
    report.status = 'Blocked'
    report.error = String(error.stack || error)
    write(path.join(report.output, 'report.json'), report)
  }
  console.log(`Full App acceptance: ${report.status}`)
  if (report.status !== 'Passed') process.exitCode = 1
}

module.exports = { options, mediaFacts, inside, qa, directory }
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error)
  process.exitCode = 1
})
