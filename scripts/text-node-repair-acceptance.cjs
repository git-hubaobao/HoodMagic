'use strict'

// Focused production Electron acceptance. This runner never builds/packages.
// --run means the caller has frozen/approved out/. All generation dispatches
// use the opt-in Main fixture transport and an independent loopback receiver.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const net = require('node:net')
const cp = require('node:child_process')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { connect, delay } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const hostname = 'text-node-repair-fixture.invalid'
const syntheticKey = 'provider-chain-synthetic-text-node-repair'
const gptModel = 'gpt-6-astra'
const seedModel = 'doubao-seed-2-1-pro-260628'
const checks = [
  ['isolation', 'Frozen built Main/Preload/Renderer; fresh profile; synthetic credentials; loopback only'],
  ['fixture-setup', 'Semantic production setup of exact GPT/Seed models, text node and original PNG source'],
  ['pure-text', 'Native composer edit/submit sends text and selects the actual returned artifact'],
  ['composer-picking', 'Native composer + enters node picking directly, without a source menu; actual PNG source clicked'],
  ['png-reference', 'Receiver verifies original PNG bytes; run contains its fixed graph/input identity; result visible'],
  ['old-gpt-failure', 'Known GPT Chat rejection produces one failed run and no artifact or automatic protocol retry'],
  ['current-responses', 'Same GPT configuration now uses formal Responses; native regenerate uses current catalog, preserves old snapshots'],
  ['gpt-to-seed', 'Known GPT Responses failure -> native Seed model choice -> native regenerate with new Seed connection'],
  ['unknown-blocks', 'Truncated SSE produces submission_unknown; native pointer/keyboard duplicate attempts produce zero new requests/runs'],
  ['cancel-then-start', 'Explicit native stop local waiting -> cancelled; later native new start succeeds, preserving prior snapshots'],
  ['network-and-history', 'All historical snapshots stable; selection correct; only matched fixture routes and loopback dispatches'],
]
const sha = value => crypto.createHash('sha256').update(value).digest('hex')
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))
const inside = (parent, target) => {
  const relative = path.relative(path.resolve(parent), path.resolve(target))
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}
const tree = directory => Object.fromEntries(fs.readdirSync(directory, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => {
    const file = path.join(entry.parentPath || entry.path, entry.name)
    return [path.relative(directory, file), sha(fs.readFileSync(file))]
  }).sort(([a], [b]) => a.localeCompare(b)))

function options(argv) {
  for (const arg of argv) if (!['--run', '--self-test', '--help'].includes(arg) &&
    !arg.startsWith('--out-dir=') && !arg.startsWith('--build-log=')) throw Error(`Unknown option: ${arg}`)
  assert.ok(!(argv.includes('--run') && argv.includes('--self-test')), '--run and --self-test are mutually exclusive')
  const get = name => argv.find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1)
  const out = path.resolve(root, get('--out-dir') || 'apps/video-tool/out')
  assert.ok(inside(root, out), 'Built App must be inside this repository')
  const buildLog = get('--build-log') && path.resolve(root, get('--build-log'))
  if (buildLog) assert.ok(inside(path.join(root, 'output'), buildLog), 'Build log must be inside output/')
  return { run: argv.includes('--run'), selfTest: argv.includes('--self-test'), help: argv.includes('--help'), out, buildLog }
}

function prepareReport(opts) {
  fs.mkdirSync(path.join(root, 'output'), { recursive: true })
  const output = fs.mkdtempSync(path.join(root, 'output/text-node-repair-'))
  return {
    version: 1, status: 'Unrun', preparedAt: new Date().toISOString(), output, buildDirectory: opts.out,
    script: { path: __filename, sha256: sha(fs.readFileSync(__filename)) },
    evidenceClass: 'Built production Electron App; native input; real Preload IPC; local supplier fixture',
    checks: checks.map(([id, description]) => ({ id, description, status: 'Unrun' })),
    inputs: [], actions: [], captures: [], receiverRequests: [], receiverErrors: [], snapshots: {},
    build: 'Unrun', package: 'Unrun', paidProviders: 'Unrun', rootCheck: 'Unrun', nativeDpiMatrix: 'Unrun',
    limits: [
      'Caller must approve a finished frozen build before --run. This runner never invokes build/check/package.',
      'Initial models/assets/graph and the deliberate connection protocol change use production semantic IPC.',
      'Composer editing, source picking, model choice, submission and cancellation use native Electron input only.',
      'Only fixture credentials and .invalid provider URLs are configured. No provider/account availability claim.',
      'Actual OS file chooser, paid suppliers, layout/DPI matrix and full repository tests are outside this runner.',
    ],
  }
}

function save(report) {
  json(path.join(report.output, 'report.json'), report)
  fs.writeFileSync(path.join(report.output, 'report.md'), [
    '# Text node repair: built Electron acceptance', '', `Overall: **${report.status}**`, '',
    'This is a local fixture run in the real production App. Paid providers, build/package and root check are Unrun.', '',
    '| Check | Status | Evidence / error |', '| --- | --- | --- |',
    ...report.checks.map(row => `| ${row.id} | ${row.status} | ${(row.error || row.reason || row.description).split('\n')[0].replaceAll('|', '\\|')} |`),
    '', `Requests: ${report.receiverRequests.length}; captures: ${report.captures.length}.`,
    `Profile: ${report.profile || 'Unrun'}`, `Detailed requests, hashes, snapshots and native actions: report.json`,
    ...(report.error ? ['', report.error] : []), '', ...report.limits.map(limit => `- ${limit}`),
  ].join('\n'))
}

function payloadFacts(payload) {
  const serialized = JSON.stringify(payload)
  const images = [...serialized.matchAll(/data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)/gu)]
    .map(match => ({ mimeType: match[1], bytes: Buffer.from(match[2], 'base64').length, sha256: sha(Buffer.from(match[2], 'base64')) }))
  const safe = JSON.parse(JSON.stringify(payload, (_key, value) => typeof value === 'string' && value.startsWith('data:image/')
    ? `[image-content ${sha(value)}; ${value.length} characters]` : value))
  return { serialized, images, safe }
}

function validateRequest(incoming, payload, expected, pngHash) {
  assert.ok(expected, 'Unarmed/duplicate supplier request')
  assert.equal(incoming.method, 'POST')
  assert.equal(incoming.url, expected.path)
  assert.equal(incoming.headers.authorization, `Bearer ${syntheticKey}`, 'Synthetic credential required')
  assert.equal(payload.model, expected.model)
  assert.equal(payload.stream, true, 'Production text execution must request streaming')
  const responses = expected.path.endsWith('/responses')
  const tokenKey = responses ? 'max_output_tokens' : expected.model === seedModel ? 'max_tokens' : 'max_completion_tokens'
  assert.equal(payload[tokenKey], 128)
  for (const field of ['max_tokens', 'max_output_tokens', 'max_completion_tokens'])
    if (field !== tokenKey) assert.equal(Object.hasOwn(payload, field), false, `Unexpected token field ${field}`)
  assert.equal(Object.hasOwn(payload, 'temperature'), false, 'Exact model rejects temperature')
  assert.ok(Array.isArray(payload[responses ? 'input' : 'messages']), 'Missing protocol-specific content')
  const facts = payloadFacts(payload)
  assert.ok(facts.serialized.includes(expected.prompt), 'Actual edited prompt missing from provider body')
  assert.equal(/[A-Za-z]:\\|file:\/\//u.test(facts.serialized), false, 'Local path leaked into provider body')
  assert.equal(facts.images.length, expected.image ? 1 : 0, 'Unexpected image count')
  if (expected.image) {
    assert.equal(facts.images[0].mimeType, 'image/png')
    assert.equal(facts.images[0].sha256, pngHash, 'Provider did not receive the original PNG')
    assert.ok(facts.serialized.includes(responses ? 'input_image' : 'image_url'), 'Wrong image protocol mapping')
  }
  return facts
}

async function receiver(report, pngHash) {
  const state = { expectation: null }
  const sockets = new Set()
  const server = http.createServer(async (incoming, response) => {
    const chunks = []
    let record
    try {
      let length = 0
      for await (const chunk of incoming) {
        length += chunk.length
        assert.ok(length < 4 * 1024 * 1024, 'Fixture body budget exceeded')
        chunks.push(chunk)
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const expected = state.expectation
      state.expectation = null // Each explicit native submission allows exactly one dispatch.
      const facts = payloadFacts(payload)
      record = { sequence: report.receiverRequests.length + 1, at: new Date().toISOString(), path: incoming.url,
        model: payload.model, scenario: expected?.id, images: facts.images, payload: facts.safe, validated: false }
      report.receiverRequests.push(record)
      validateRequest(incoming, payload, expected, pngHash)
      record.validated = true
      record.outcome = expected.outcome
      if (expected.outcome === 'failed') {
        response.writeHead(400, { 'content-type': 'application/json', 'x-request-id': `fixture-${expected.id}` })
        response.end(JSON.stringify({ error: { code: 'unsupported_parameter', param: 'stream', message: 'Controlled known rejection' } }))
        return
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const event = value => `data: ${JSON.stringify(value)}\r\n\r\n`
      const text = expected.outcome === 'submission_unknown' ? 'PARTIAL MUST NOT BECOME AN ARTIFACT' : expected.text
      const responses = expected.path.endsWith('/responses')
      response.write(event(responses
        ? { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text }
        : { model: payload.model, choices: [{ index: 0, delta: { content: text } }] }))
      await delay(60)
      if (expected.outcome === 'submission_unknown') {
        // EOF after a partial delta, without a terminal event: actual transport uncertainty.
        response.end()
      } else if (responses) {
        response.end(event({ type: 'response.completed', response: { id: `fixture-${expected.id}`, model: payload.model,
          status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
            content: [{ type: 'output_text', text }] }], usage: { input_tokens: 9, output_tokens: 7, total_tokens: 16 } } }))
      } else {
        response.write(event({ model: payload.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 9, completion_tokens: 7, total_tokens: 16 } }))
        response.end('data: [DONE]\r\n\r\n')
      }
    } catch (error) {
      report.receiverErrors.push({ sequence: record?.sequence, error: String(error.stack || error) })
      if (!response.headersSent) response.writeHead(422, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Local receiver validation failed' } }))
    }
  })
  server.requestTimeout = 10_000
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)) })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { state, port: server.address().port, close: () => new Promise(resolve => {
    server.close(resolve)
    for (const socket of sockets) socket.destroy()
  }) }
}

async function freePort() {
  const server = net.createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}

function snapshots(run) {
  return { inputSnapshot: run.inputSnapshot, configurationSnapshot: run.configurationSnapshot, graphSnapshot: run.graphSnapshot }
}

async function run(opts, report) {
  let child, driver, fixture, processLog = '', current
  const check = async (id, action) => {
    current = report.checks.find(row => row.id === id)
    console.log(`QA ${id}`)
    current.evidence = await action()
    current.status = 'Passed'
    save(report)
  }
  try {
    await check('isolation', async () => {
      for (const file of ['main/index.js', 'preload/index.cjs', 'renderer/index.html'])
        assert.ok(fs.existsSync(path.join(opts.out, file)), `Frozen build missing ${file}; runner never builds`)
      const before = tree(opts.out)
      fs.mkdirSync(path.join(root, 'tmp/text-node-repair'), { recursive: true })
      const temporary = fs.mkdtempSync(path.join(root, 'tmp/text-node-repair/run-'))
      const isolatedApp = path.join(temporary, 'application')
      report.temporary = temporary
      report.profile = path.join(temporary, 'profile')
      fs.mkdirSync(isolatedApp)
      fs.mkdirSync(report.profile)
      fs.cpSync(opts.out, path.join(isolatedApp, 'out'), { recursive: true, force: false, errorOnExist: true })
      assert.deepEqual(tree(path.join(isolatedApp, 'out')), before, 'Build changed while copying')
      assert.deepEqual(tree(opts.out), before, 'Source build changed; caller must finish building first')
      report.buildIdentity = before
      if (opts.buildLog) {
        assert.ok(fs.existsSync(opts.buildLog), 'Caller build log missing')
        report.callerBuildLog = { path: opts.buildLog, sha256: sha(fs.readFileSync(opts.buildLog)) }
      }
      for (const directory of [isolatedApp, temporary])
        fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(directory, 'node_modules'), 'junction')
      json(path.join(isolatedApp, 'package.json'), { name: 'hoodmagic-text-node-repair-qa', version: '1.0.0', type: 'module', main: 'out/main/index.js' })
      const png = await req('sharp')({ create: { width: 96, height: 72, channels: 3, background: '#ee271b' } }).png().toBuffer()
      fs.writeFileSync(path.join(temporary, 'original.png'), png)
      report.png = { sha256: sha(png), bytes: png.length, width: 96, height: 72 }
      fixture = await receiver(report, report.png.sha256)
      const fixtureFile = path.join(temporary, 'provider-fixture.json')
      report.transportLog = path.join(report.output, 'main-transport-requests.ndjson')
      json(fixtureFile, { logPath: report.transportLog, captureNativeRequests: false, loopbackReceiverPort: fixture.port,
        routes: [
          ...['/v1/chat/completions', '/v1/responses'].map(route => ({ host: hostname, method: 'POST', path: route, model: gptModel })),
          { host: hostname, method: 'POST', path: '/api/v3/chat/completions', model: seedModel },
        ] })
      const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }
      delete env.ELECTRON_RUN_AS_NODE
      delete env.ELECTRON_RENDERER_URL
      const port = await freePort()
      child = cp.spawn(req('electron'), [isolatedApp, `--user-data-dir=${report.profile}`, '--provider-chain-test',
        `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.on('error', error => { report.launchError = String(error); processLog += `${error}\n` })
      child.stdout.on('data', bytes => { processLog += bytes.toString('utf8') })
      child.stderr.on('data', bytes => { processLog += bytes.toString('utf8') })
      driver = await connect({ root, applicationRoot, profile: report.profile, output: report.output, port,
        packaged: false, retainInspectorPromises: true }, child, report)
      await driver.main(receiverPort => {
        const audit = globalThis.__mediaInAppAudit
        audit.textNodeNetwork = []
        process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
          audit.textNodeNetwork.push({ origin: String(request.origin), path: request.path,
            loopback: String(request.origin) === `http://127.0.0.1:${receiverPort}` })
        })
      }, fixture.port)
      await driver.surface(1440, 900)
      await driver.wait(() => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.app-settings-button'))), 'real App ready', 45_000)
      return { profile: report.profile, buildCopiedAndHashVerified: true, window: report.runtime }
    })

    let canvas
    const reload = async () => {
      await driver.main(async id => {
        const contents = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents
        await new Promise((resolve, reject) => {
          const finished = () => { clearTimeout(timer); resolve() }
          const timer = setTimeout(() => { contents.removeListener('did-finish-load', finished); reject(Error('App reload timed out')) }, 25_000)
          contents.once('did-finish-load', finished)
          contents.reload()
        })
      }, driver.getWindowId())
      await driver.wait(() => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.canvas-workbench .react-flow__node'))), 'Canvas after reload', 30_000)
      await driver.paint()
    }
    await check('fixture-setup', async () => {
      canvas = await driver.evaluate(async ({ hostname, syntheticKey, gptModel, seedModel, image }) => {
        const api = window.videoTool
        const { registryFingerprint } = await api.listProviderInstallationDefinitions()
        const gpt = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible',
          connectionKind: 'custom', displayName: 'QA GPT controlled', url: `https://${hostname}/v1`, apiKey: syntheticKey,
          endpointValues: { textProtocol: 'chat-completions', chatTokenParameter: 'max_completion_tokens' } })
        const seed = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine',
          connectionKind: 'custom', connectionScope: 'volcengine.ark-language-image-video', displayName: 'QA Seed controlled',
          url: `https://${hostname}/api/v3`, apiKey: syntheticKey })
        const models = []
        for (const [installation, upstreamModel] of [[gpt, gptModel], [seed, seedModel]]) {
          const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
          await api.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: model.id, enabled: true })
          models.push(model)
        }
        await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'text', modelConfigId: models[0].id })
        const managed = await api.listManagedProviderModels()
        for (const model of models) {
          const ready = managed.find(value => value.id === model.id)
          if (ready?.mediaKind !== 'text' || ready.runtimeReadiness !== 'ready' || !ready.enabled) throw Error(`Model not runnable: ${JSON.stringify(ready)}`)
        }
        await api.createWorkspaceItem({ kind: 'canvas', title: 'Focused text node repair QA' })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.title === 'Focused text node repair QA')
        const workflow = await api.getWorkflowForCanvasItem(item.id)
        const uploaded = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', name: 'QA original red PNG',
          fileName: 'original-red.png', mimeType: 'image/png', bytes: Uint8Array.from(atob(image), value => value.charCodeAt(0)).buffer })
        if (!uploaded.asset) throw Error('Production PNG import failed')
        const asset = uploaded.asset
        const receipt = await api.applyCanvasCommand({ commandId: 'text-repair-add-fixture', workflowId: workflow.id,
          expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [
            { id: 'draft-writer', type: 'text_generation', position: { x: 100, y: 100 }, data: {
              label: 'QA text writer', prompt: '', generationPrompt: '', modelConfigId: models[0].id,
              model: gptModel, maxTokens: 128, temperature: 0.3 } },
            { id: 'draft-png', type: 'image_asset', position: { x: 640, y: 100 }, data: {
              assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' } },
          ] }] })
        if (!receipt.ok) throw Error(`Canvas setup rejected: ${JSON.stringify(receipt)}`)
        const published = await api.getWorkflowForCanvasItem(item.id)
        await api.setActiveWorkspaceItem(item.id)
        return { itemId: item.id, workflowId: published.id, nodeId: published.nodes.find(node => node.data.label === 'QA text writer').id,
          sourceId: published.nodes.find(node => node.data.assetId === asset.id).id, assetId: asset.id,
          registryFingerprint, gptInstallationId: gpt.id, seedInstallationId: seed.id, models: managed.filter(value => models.some(model => value.id === model.id)) }
      }, { hostname, syntheticKey, gptModel, seedModel, image: fs.readFileSync(path.join(report.temporary, 'original.png')).toString('base64') })
      report.canvas = canvas
      await reload()
      await driver.capture('fixture-real-app')
      return canvas
    })

    const node = `.react-flow__node[data-id=${JSON.stringify(canvas.nodeId)}]`
    const composer = `.canvas-node-composer[data-node-id=${JSON.stringify(canvas.nodeId)}]`
    const identity = { workflowId: canvas.workflowId, nodeId: canvas.nodeId }
    const view = () => driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), identity)
    const workflow = () => driver.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), canvas.itemId)
    const openComposer = async () => {
      if (!await driver.evaluate(selector => Boolean(document.querySelector(selector)), composer))
        await driver.click(`${node} .workflow-generator-preview`)
      await driver.wait(() => driver.evaluate(selector => Boolean(document.querySelector(selector)), composer), 'native text composer open')
      await driver.paint()
    }
    const editPrompt = async prompt => {
      await openComposer()
      await driver.click(`${composer} textarea.media-composer__textarea`)
      await driver.key('A', ['control'])
      await driver.paste(prompt)
      await driver.wait(() => driver.evaluate((selector, expected) => document.querySelector(`${selector} textarea`)?.value === expected,
        composer, prompt), 'native prompt edit applied')
    }
    const remember = run => { report.snapshots[run.id] = snapshots(run) }
    const preserved = currentView => {
      for (const [id, snapshot] of Object.entries(report.snapshots)) {
        const run = currentView.runs.find(run => run.id === id)
        assert.ok(run, `Historical run lost: ${id}`)
        assert.deepEqual(snapshots(run), snapshot, `Historical snapshot mutated: ${id}`)
      }
    }
    const execute = async expected => {
      await editPrompt(expected.prompt)
      const before = await view()
      const oldIds = new Set(before.runs.map(run => run.id))
      const requestCount = report.receiverRequests.length
      assert.equal(fixture.state.expectation, null, 'Previous fixture expectation not consumed')
      fixture.state.expectation = expected
      await driver.capture(`${expected.id}-before`)
      await driver.click(`${composer} button.media-composer__send`)
      const after = await driver.wait(async () => {
        const value = await view()
        const fresh = value.runs.filter(run => !oldIds.has(run.id))
        assert.ok(fresh.length <= 1, 'A native submit created multiple runs')
        const run = fresh[0]
        if (!run || !['failed', 'succeeded', 'cancelled', 'submission_unknown', 'interrupted', 'expired'].includes(run.status)) return null
        assert.equal(run.status, expected.outcome, `Unexpected run outcome: ${JSON.stringify(run)}`)
        return { view: value, run }
      }, `actual supplier outcome ${expected.id}`, 60_000)
      await driver.wait(() => driver.evaluate(selector => {
        const button = document.querySelector(`${selector} button.media-composer__send`)
        return button && button.dataset.action !== 'cancel'
      }, composer), 'composer terminal state')
      assert.equal(report.receiverRequests.length, requestCount + 1, 'One native submit must dispatch exactly once')
      assert.equal(fixture.state.expectation, null)
      assert.equal(report.receiverErrors.length, 0, JSON.stringify(report.receiverErrors))
      const request = report.receiverRequests.at(-1)
      assert.equal(request.validated, true)
      assert.equal(request.scenario, expected.id)
      assert.equal(after.run.configurationSnapshot.upstreamModel, expected.model)
      assert.equal(after.run.configurationSnapshot.executionScope.protocol, expected.path.endsWith('/responses') ? 'responses' : 'chat-completions')
      assert.ok(JSON.stringify(after.run.inputSnapshot).includes(expected.prompt), 'Run snapshot lost current prompt')
      preserved(after.view)
      if (expected.image) {
        assert.equal(after.run.graphSnapshot?.references?.length, 1, 'PNG reference absent from frozen graph')
        const frozen = JSON.stringify(snapshots(after.run))
        assert.ok(frozen.includes(canvas.sourceId), 'Source node identity absent from snapshots')
        assert.ok(frozen.includes(canvas.assetId), 'Original asset identity absent from snapshots')
        assert.ok(frozen.includes(report.png.sha256), 'Original PNG content hash absent from snapshots')
      }
      const artifacts = after.view.artifacts.filter(artifact => artifact.runId === after.run.id)
      if (expected.outcome === 'succeeded') {
        assert.equal(after.view.activeText, expected.text)
        assert.equal(after.view.selection?.runId, after.run.id)
        assert.ok(artifacts.some(artifact => artifact.locator?.kind === 'inline_text' && artifact.locator.text === expected.text), 'Actual text artifact missing')
        await driver.wait(() => driver.evaluate((selector, text) => document.querySelector(selector)?.textContent.includes(text), node, expected.text), 'actual node result visible')
      } else {
        assert.equal(artifacts.length, 0, 'Incomplete/failed output published as an artifact')
        assert.equal(after.view.activeText, before.activeText, 'Failure/uncertainty replaced successful selection')
      }
      remember(after.run)
      await driver.capture(`${expected.id}-${expected.outcome}`)
      return { run: after.run, view: after.view, requestSequence: request.sequence }
    }
    const expectation = (id, model, route, outcome = 'succeeded', image = true) => ({ id, model, path: route, outcome, image,
      prompt: `QA ${id}: analyze the controlled input and return a concise answer.`, text: `QA result ${id}: original input processed.` })

    await check('pure-text', () => execute(expectation('pure-text', gptModel, '/v1/chat/completions', 'succeeded', false)))
    await check('composer-picking', async () => {
      await openComposer()
      assert.equal((await workflow()).edges.length, 0)
      await driver.click(`${composer} button`, ['添加素材', 'Add material'])
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('[data-canvas-node-picking=true]'))), 'composer + directly starts picking')
      assert.equal(await driver.evaluate(() => Boolean(document.querySelector('.node-upload-menu'))), false, 'Composer + opened a source menu')
      await driver.capture('composer-plus-direct-picking')
      await driver.click(`.react-flow__node[data-id=${JSON.stringify(canvas.sourceId)}]`)
      const graph = await driver.wait(async () => {
        const graph = await workflow()
        return graph.edges.some(edge => edge.sourceNodeId === canvas.sourceId && edge.targetNodeId === canvas.nodeId) ? graph : null
      }, 'native source pick persisted a semantic edge', 30_000)
      assert.equal(graph.edges.length, 1)
      assert.ok(graph.nodes.some(value => value.id === canvas.sourceId && value.data.assetId === canvas.assetId))
      if (await driver.evaluate(() => Boolean(document.querySelector('[data-canvas-node-picking=true]'))))
        await driver.click('[data-canvas-node-picking=true] button', ['退出素材点选', 'Exit material selection'])
      await driver.wait(() => driver.evaluate(() => !document.querySelector('[data-canvas-node-picking=true]')), 'picking exit')
      await driver.capture('native-png-picked')
      return { edges: graph.edges, sourceId: canvas.sourceId, originalAssetId: canvas.assetId }
    })
    await check('png-reference', () => execute(expectation('png-reference', gptModel, '/v1/chat/completions')))
    await check('old-gpt-failure', () => execute(expectation('old-gpt-chat-failed', gptModel, '/v1/chat/completions', 'failed')))
    await check('current-responses', async () => {
      const before = await view()
      const failed = before.runs.find(run => run.status === 'failed')
      assert.equal(failed.configurationSnapshot.executionScope.protocol, 'chat-completions')
      await driver.evaluate(async ({ registryFingerprint, gptInstallationId, hostname }) => {
        await window.videoTool.upsertProviderInstallation({ registryFingerprint, providerInstallationId: gptInstallationId,
          endpointValues: { baseUrl: `https://${hostname}/v1`, textProtocol: 'responses', chatTokenParameter: 'max_completion_tokens' } })
      }, { ...canvas, hostname })
      await reload()
      preserved(await view())
      await openComposer()
      assert.equal(await driver.evaluate(selector => document.querySelector(`${selector} button.media-composer__send`)?.dataset.action, composer), 'retry', 'Expected native regenerate action')
      const result = await execute(expectation('current-formal-responses', gptModel, '/v1/responses'))
      assert.equal(result.run.configurationSnapshot.modelConfigId, failed.configurationSnapshot.modelConfigId)
      assert.equal(result.run.configurationSnapshot.providerConnectionId, failed.configurationSnapshot.providerConnectionId)
      assert.notEqual(result.run.configurationSnapshot.executionScope.evidenceScope, failed.configurationSnapshot.executionScope.evidenceScope)
      assert.notEqual(result.run.id, failed.id)
      return { oldFailedId: failed.id, ...result }
    })
    await check('gpt-to-seed', async () => {
      const failed = await execute(expectation('gpt-responses-failed', gptModel, '/v1/responses', 'failed'))
      const seed = canvas.models.find(model => model.upstreamModel === seedModel)
      await driver.click(`${composer} .media-composer__model button`)
      await driver.click(`[role=option][data-value=${JSON.stringify(seed.id)}]`)
      await driver.wait(async () => (await workflow()).nodes.find(value => value.id === canvas.nodeId)?.data.modelConfigId === seed.id, 'native Seed selection persisted')
      assert.equal(await driver.evaluate(selector => document.querySelector(`${selector} button.media-composer__send`)?.dataset.action, composer), 'retry')
      const result = await execute(expectation('seed-fresh-regenerate', seedModel, '/api/v3/chat/completions'))
      assert.equal(result.run.configurationSnapshot.modelConfigId, seed.id)
      assert.notEqual(result.run.configurationSnapshot.providerConnectionId, failed.run.configurationSnapshot.providerConnectionId)
      assert.notEqual(result.run.configurationSnapshot.providerProfileId, failed.run.configurationSnapshot.providerProfileId)
      assert.equal(result.run.configurationSnapshot.adapterId, 'volcengine.ark-chat-completions')
      return { failedGptRunId: failed.run.id, ...result }
    })
    let unknown
    await check('unknown-blocks', async () => {
      unknown = await execute(expectation('unknown-truncated-stream', seedModel, '/api/v3/chat/completions', 'submission_unknown'))
      await driver.wait(() => driver.evaluate(selector => document.querySelector(`${selector} button.media-composer__send`)?.disabled === true, composer), 'unknown blocks submit')
      const requestCount = report.receiverRequests.length, runIds = (await view()).runs.map(run => run.id)
      const geometry = await driver.evaluate(selector => {
        const button = document.querySelector(`${selector} button.media-composer__send`)
        const rect = button.getBoundingClientRect()
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
        if (!button.contains(document.elementFromPoint(x, y))) throw Error('Disabled send is occluded')
        return { x, y, disabled: button.disabled, label: button.getAttribute('aria-label') }
      }, composer)
      await driver.point(geometry.x, geometry.y)
      await driver.click(`${composer} textarea.media-composer__textarea`)
      await driver.key('Enter', ['control'])
      await driver.key('Enter', ['control'])
      await delay(1200) // Observe that an attempted resubmit cannot dispatch asynchronously.
      assert.equal(report.receiverRequests.length, requestCount)
      assert.deepEqual((await view()).runs.map(run => run.id), runIds)
      assert.equal(await driver.evaluate(selector => Boolean(document.querySelector(`${selector} .workflow-text-preview__loading-surface`)), node), false)
      preserved(await view())
      await driver.capture('unknown-native-duplicates-blocked')
      return { unknownRunId: unknown.run.id, nativeDisabledSend: geometry, requestCount, runIds }
    })
    await check('cancel-then-start', async () => {
      await driver.click(`${composer} textarea.media-composer__textarea`)
      await driver.key('Escape')
      await driver.wait(() => driver.evaluate(selector => !document.querySelector(selector), composer), 'composer closed for explicit stop')
      const before = report.receiverRequests.length
      await driver.click(`${node} button`, ['停止本地等待', 'Stop local waiting'])
      await driver.wait(async () => (await view()).runs.find(run => run.id === unknown.run.id)?.status === 'cancelled', 'explicit stop records cancelled', 30_000)
      assert.equal(report.receiverRequests.length, before, 'Local stop submitted a network request')
      preserved(await view())
      const result = await execute(expectation('seed-after-explicit-cancel', seedModel, '/api/v3/chat/completions'))
      assert.notEqual(result.run.id, unknown.run.id)
      assert.equal(result.view.runs.find(run => run.id === unknown.run.id).status, 'cancelled')
      return { cancelledRunId: unknown.run.id, explicitStopDispatched: false, ...result }
    })
    await check('network-and-history', async () => {
      const final = await view()
      preserved(final)
      report.finalView = final
      const dispatches = await driver.main(() => globalThis.__mediaInAppAudit.textNodeNetwork)
      report.mainNetwork = dispatches
      assert.ok(dispatches.length > 0, 'No real loopback dispatches observed')
      assert.ok(dispatches.every(request => request.loopback), 'Non-fixture Main network detected')
      const routes = fs.readFileSync(report.transportLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
      assert.equal(routes.length, report.receiverRequests.length)
      assert.ok(routes.every(route => route.matched && route.host === hostname && route.authType === 'bearer-synthetic'))
      assert.equal(report.receiverErrors.length, 0)
      assert.equal(report.receiverRequests.length, 8, 'Unexpected automatic retry or missing dispatch')
      assert.equal(final.runs.length, 8)
      assert.equal(final.artifacts.length, 5)
      const diagnostics = await driver.main(() => ({ network: globalThis.__mediaInAppAudit.network, errors: globalThis.__mediaInAppAudit.errors }))
      assert.ok(diagnostics.network.every(request => request.kind === 'unexpected-main-network'), 'Renderer attempted external HTTP traffic')
      assert.deepEqual(diagnostics.errors, [], 'Production Renderer emitted console errors')
      return { runIds: final.runs.map(run => run.id), artifactIds: final.artifacts.map(artifact => artifact.id), routes, dispatches, diagnostics }
    })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error.stack || error)
    if (current?.status === 'Unrun') Object.assign(current, { status: 'Failed', error: report.error })
    for (const row of report.checks) if (row.status === 'Unrun') Object.assign(row, { status: 'Blocked', reason: `Prerequisite failed: ${current?.id || 'startup'}` })
    if (driver) await driver.capture(`failure-${current?.id || 'startup'}`).catch(() => {})
    process.exitCode = 1
  } finally {
    if (driver) {
      report.mainNetwork = await driver.main(() => globalThis.__mediaInAppAudit.textNodeNetwork).catch(() => [])
      await driver.main(() => { setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 400) }).catch(() => {})
      await driver.finish().catch(error => { report.shutdownError = String(error) })
    }
    if (child && child.exitCode === null) await new Promise(resolve => {
      const timer = setTimeout(() => { child.kill(); resolve() }, 10_000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
    if (fixture) await fixture.close()
    fs.writeFileSync(path.join(report.output, 'electron-process.log'), processLog)
    report.finishedAt = new Date().toISOString()
    save(report)
  }
}

async function selfTest() {
  assert.throws(() => options(['--surprise']))
  assert.throws(() => options(['--run', '--self-test']))
  assert.throws(() => options(['--out-dir=../outside']))
  assert.throws(() => options(['--build-log=README.md']))
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1X8AAAAASUVORK5CYII=', 'base64')
  const report = { receiverRequests: [], receiverErrors: [] }
  const fixture = await receiver(report, sha(png))
  try {
    const samples = [
      { id: 'text', model: gptModel, path: '/v1/chat/completions', image: false, outcome: 'succeeded' },
      { id: 'png-responses', model: gptModel, path: '/v1/responses', image: true, outcome: 'succeeded' },
      { id: 'known-failure', model: gptModel, path: '/v1/chat/completions', image: false, outcome: 'failed' },
      { id: 'unknown', model: seedModel, path: '/api/v3/chat/completions', image: true, outcome: 'submission_unknown' },
    ]
    for (const sample of samples) {
      const expected = { ...sample, prompt: `Self test ${sample.id}`, text: `Result ${sample.id}` }
      const responses = sample.path.endsWith('/responses')
      const text = responses ? { type: 'input_text', text: expected.prompt } : { type: 'text', text: expected.prompt }
      const url = `data:image/png;base64,${png.toString('base64')}`
      const image = responses ? { type: 'input_image', image_url: url } : { type: 'image_url', image_url: { url } }
      const token = responses ? 'max_output_tokens' : sample.model === seedModel ? 'max_tokens' : 'max_completion_tokens'
      const payload = { model: sample.model, stream: true, [token]: 128,
        [responses ? 'input' : 'messages']: [{ role: 'user', content: sample.image ? [text, image] : expected.prompt }] }
      const request = { method: 'POST', url: sample.path, headers: { authorization: `Bearer ${syntheticKey}` } }
      assert.throws(() => validateRequest({ ...request, headers: { authorization: 'Bearer real-key-forbidden' } }, payload, expected, sha(png)))
      assert.throws(() => validateRequest({ ...request, url: '/wrong-protocol' }, payload, expected, sha(png)))
      assert.throws(() => validateRequest(request, { ...payload, model: 'unapproved-model' }, expected, sha(png)))
      if (sample.image) assert.throws(() => validateRequest(request, payload, expected, '0'.repeat(64)), 'A filename/other image cannot satisfy original hash')
      fixture.state.expectation = expected
      const response = await fetch(`http://127.0.0.1:${fixture.port}${sample.path}`, {
        method: 'POST', headers: { authorization: `Bearer ${syntheticKey}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) })
      const body = await response.text()
      assert.equal(response.status, sample.outcome === 'failed' ? 400 : 200)
      if (sample.outcome === 'submission_unknown') {
        assert.ok(body.includes('PARTIAL MUST NOT'))
        assert.equal(body.includes('[DONE]'), false)
        assert.equal(body.includes('finish_reason'), false)
      } else if (sample.outcome === 'succeeded') assert.ok(body.includes(expected.text))
      assert.equal(report.receiverRequests.at(-1).validated, true)
      assert.equal(JSON.stringify(report.receiverRequests.at(-1)).includes('base64,'), false, 'Evidence must redact binary')
      assert.equal(fixture.state.expectation, null)
    }
    assert.equal(report.receiverErrors.length, 0)
    const unexpected = await fetch(`http://127.0.0.1:${fixture.port}/v1/chat/completions`, { method: 'POST', body: '{}' })
    assert.equal(unexpected.status, 422, 'Unarmed duplicate request must fail closed')
    await unexpected.text()
    assert.equal(report.receiverErrors.length, 1)
    const wrong = { model: gptModel, messages: [{ role: 'user', content: 'x' }], stream: true, max_tokens: 128 }
    assert.throws(() => validateRequest({ method: 'POST', url: '/v1/chat/completions', headers: { authorization: `Bearer ${syntheticKey}` } },
      wrong, { path: '/v1/chat/completions', model: gptModel, prompt: 'x', image: false }, sha(png)))
    console.log('Passed: CLI boundaries, pure text, exact PNG hash/redaction, Responses SSE, known rejection, truncated SSE, unarmed duplicate, token contract; rejects wrong credential/path/model/PNG. No Electron/build/provider call.')
  } finally { await fixture.close() }
}

async function main() {
  const opts = options(process.argv.slice(2))
  if (opts.help) {
    console.log('node scripts/text-node-repair-acceptance.cjs [--self-test | --run] [--out-dir=apps/video-tool/out] [--build-log=output/approved-build.log]\nDefault: writes Unrun checklist only. --run: caller-approved frozen build, fixture network, fresh tmp profile, output evidence. Never builds/packages.')
    return
  }
  if (opts.selfTest) return selfTest()
  const report = prepareReport(opts)
  save(report)
  console.log(`Evidence: ${report.output}`)
  if (opts.run) await run(opts, report)
  else console.log('Unrun: waiting for caller-approved frozen build. Use --self-test without launching Electron.')
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = { options, payloadFacts, validateRequest, receiver, snapshots }
