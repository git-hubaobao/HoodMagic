'use strict'

// Full current Main/Preload/Renderer with a fresh, test-owned profile. The
// production opt-in provider-chain transport forwards ONLY .invalid routes to
// our loopback HTTP receiver. This checks real serialization/parsing/runtime,
// not system/manual proxy coverage or real supplier capabilities.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const http = require('node:http')
const net = require('node:net')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')

const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const req = createRequire(path.join(applicationRoot, 'package.json'))
const host = 'text-lifecycle-fixture.invalid'
const baseUrl = `https://${host}/v1`
const syntheticKey = 'provider-chain-synthetic-text-lifecycle'
const template = 'openai-compatible-text-v1'
const ids = {
  declaredA: 'Future/Declared-A.2026',
  declaredB: 'Future/Declared-B.2026',
  idOnly: 'ID-Only/Next-2026',
  manual: 'Org/Future-Custom.v2026+beta',
}
const directory = [
  { id: ids.declaredA, type: 'text_generation', input_modalities: ['text'], output_modalities: ['text'] },
  { id: ids.declaredB, capabilities: ['text_generation'], output_modalities: ['text'] },
  { id: ids.idOnly },
  { id: 'Neutral-Embedding', type: 'embedding' },
  { id: 'Neutral-Rerank', type: 'rerank' },
  { id: 'Neutral-Image', type: 'image_generation', output_modalities: ['image'] },
  { id: 'Neutral-Video', type: 'video_generation', output_modalities: ['video'] },
  { id: 'Neutral-Audio', type: 'audio_generation', output_modalities: ['audio'] },
  { id: 'Neutral-Mixed', type: 'text_generation', output_modalities: ['text', 'image'] },
]
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2))
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const git = args => cp.execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim()
const topDialog = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
const row = label => `.media-model-row:has(strong[title=${JSON.stringify(label)}])`
const previewRow = id => `.settings-preview-row:has(input[aria-label=${JSON.stringify(`选择模型: ${id}`)}])`

async function freePort() {
  const server = net.createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}

async function controlledProvider(report, output) {
  const server = http.createServer(async (incoming, response) => {
    try {
      let bytes = 0, body = ''
      for await (const chunk of incoming) {
        bytes += chunk.length
        if (bytes > 64 * 1024) throw Error('Fixture request too large')
        body += chunk
      }
      const payload = body ? JSON.parse(body) : {}
      // Never retain Authorization, even though this is a test-owned key.
      const authorized = incoming.headers.authorization === `Bearer ${syntheticKey}`
      const request = {
        index: report.receiverRequests.length + 1,
        method: incoming.method,
        path: incoming.url,
        authorizedSynthetic: authorized,
        body: payload,
      }
      report.receiverRequests.push(request)
      fs.appendFileSync(path.join(output, 'receiver-requests.ndjson'), `${JSON.stringify(request)}\n`)
      if (!authorized) {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'Synthetic credentials required' } }))
        return
      }
      if (incoming.method === 'GET' && incoming.url === '/v1/models') {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: directory }))
        return
      }
      assert.equal(incoming.method, 'POST')
      assert.equal(payload.model, ids.manual)
      assert.equal('temperature' in payload, false)
      if (incoming.url === '/v1/chat/completions') {
        assert.equal(payload.max_completion_tokens, 97)
        assert.equal('max_tokens' in payload, false)
        assert.equal('max_output_tokens' in payload, false)
        assert.equal(payload.stream === true, false)
        response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'fixture-chat-json' })
        response.end(JSON.stringify({
          id: 'fixture-chat-result', model: ids.manual,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Canvas Chat JSON title' } }],
          usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 },
        }))
        return
      }
      if (incoming.url === '/v1/responses') {
        assert.equal(payload.max_output_tokens, 97)
        assert.equal('max_tokens' in payload, false)
        assert.equal('max_completion_tokens' in payload, false)
        assert.equal(payload.store, false)
        assert.equal(payload.stream, true)
        response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'fixture-responses-sse' })
        const event = value => `data: ${JSON.stringify(value)}\n\n`
        response.write(event({
          type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Canvas Responses ',
        }))
        // Two writes separated in time exercise actual streaming, not one JSON
        // object with a renamed URL. Main's production parser owns completion.
        await new Promise(resolve => setTimeout(resolve, 140))
        if (response.destroyed) return
        response.write(event({
          type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'SSE title',
        }))
        response.end(event({
          type: 'response.completed',
          response: {
            id: 'fixture-response-result', status: 'completed', model: ids.manual,
            output: [{
              type: 'message', role: 'assistant', status: 'completed',
              content: [{ type: 'output_text', text: 'Canvas Responses SSE title' }],
            }],
            usage: { input_tokens: 4, output_tokens: 5, total_tokens: 9 },
          },
        }))
        return
      }
      throw Error('Unexpected fixture path')
    } catch (error) {
      report.receiverErrors.push(String(error?.stack || error))
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'Controlled fixture validation failed' } }))
    }
  })
  server.requestTimeout = 5000
  server.headersTimeout = 5000
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return server
}

async function run() {
  fs.mkdirSync(path.join(root, 'tmp/provider-text-network'), { recursive: true })
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/provider-text-network/run-'))
  const output = path.join(root, 'output/provider-text-network', path.basename(temporary))
  fs.mkdirSync(output, { recursive: true })
  const isolatedApp = path.join(temporary, 'application')
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(isolatedApp)
  fs.mkdirSync(profile)
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(isolatedApp, 'node_modules'), 'junction')
  fs.symlinkSync(path.join(applicationRoot, 'node_modules'), path.join(temporary, 'node_modules'), 'junction')
  write(path.join(isolatedApp, 'package.json'), {
    name: 'hoodmagic-text-lifecycle-acceptance', version: '1.0.0', main: 'out/main/index.js', type: 'module',
  })
  const report = {
    status: 'Unrun', startedAt: new Date().toISOString(), temporary, output,
    branch: git(['branch', '--show-current']), head: git(['rev-parse', 'HEAD']),
    evidenceClass: 'full current source isolated Electron; real Main IPC; native sendInputEvent; loopback synthetic HTTP',
    sourceFiles: {}, inputs: [], actions: [], captures: [], checks: [],
    receiverRequests: [], receiverErrors: [], launches: [],
    bundle: 'Unrun', packaging: 'Unrun', realSuppliers: 'Unrun', applicationProxyCoverage: 'Unrun',
    limitations: [
      'Canvas text entry only; Chat Completions names a protocol, not a Chat text feature',
      'Explicit test transport .invalid -> loopback; does not certify all application network routes',
      'Synthetic model IDs/credentials and fresh test-owned profile; no real supplier calls',
    ],
  }
  for (const file of [
    'src/main/media/discovery/ModelSupportRegistry.ts',
    'src/main/media/discovery/CompatibleTextModelSupport.ts',
    'src/main/media/discovery/OpenAiModelDiscoveryAdapter.ts',
    'src/main/media/discovery/ProviderModelDiscoveryService.ts',
    'src/main/media/installations/ProviderInstallationManualModelAddition.ts',
    'src/main/media/mediaConfigurationV5Service.ts',
    'src/main/media/textModelCapabilities.ts',
    'src/main/features/generation/text/TextExecutionBinding.ts',
    'src/main/features/generation/text/TextExecutionEvidenceStore.ts',
    'src/main/features/generation/text/TextRequestMapper.ts',
    'src/main/features/generation/text/TextProviderGateway.ts',
    'src/renderer/src/components/settings/ProviderModelDialogs.tsx',
    'src/main/media/installations/registerProviderInstallationIpc.ts',
  ]) report.sourceFiles[file] = hash(path.join(applicationRoot, file))
  const configPath = path.join(temporary, 'electron.vite.config.mts')
  fs.writeFileSync(configPath, `
import current from ${JSON.stringify(path.join(applicationRoot, 'electron.vite.config.ts').replaceAll('\\', '/'))};
const dir=${JSON.stringify(path.join(isolatedApp, 'out').replaceAll('\\', '/'))};
export default {...current,
  main:{...current.main,build:{...current.main.build,outDir:dir+'/main',emptyOutDir:true}},
  preload:{...current.preload,build:{...current.preload.build,outDir:dir+'/preload',emptyOutDir:true}},
  renderer:{...current.renderer,build:{...current.renderer.build,outDir:dir+'/renderer',emptyOutDir:true}}
};`)
  write(path.join(output, 'run-manifest.json'), report)
  console.log(`Evidence: ${output}`)
  const cli = path.join(path.dirname(req.resolve('electron-vite/package.json')), 'bin/electron-vite.js')
  const build = cp.spawnSync(process.execPath, [cli, 'build', '--config', configPath], {
    cwd: applicationRoot, windowsHide: true, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024,
  })
  fs.writeFileSync(path.join(output, 'isolated-bundle.log'), String(build.stdout) + String(build.stderr))
  report.bundle = build.status === 0 ? 'Passed' : 'Failed'
  if (build.status !== 0) {
    report.status = 'Failed'
    report.error = 'Isolated source bundle failed; see isolated-bundle.log'
    write(path.join(output, 'report.json'), report)
    throw Error(report.error)
  }
  const files = fs.readdirSync(path.join(isolatedApp, 'out'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath || entry.path, entry.name))
  report.buildIdentity = Object.fromEntries(files.map(file => [path.relative(isolatedApp, file), hash(file)]))
  const receiver = await controlledProvider(report, output)
  const receiverPort = receiver.address().port
  const fixtureFile = path.join(temporary, 'provider.json')
  const requestLog = path.join(output, 'main-transport-requests.ndjson')
  write(fixtureFile, {
    logPath: requestLog, captureNativeRequests: true, loopbackReceiverPort: receiverPort,
    routes: [
      { host, method: 'GET', path: '/v1/models' },
      { host, method: 'POST', path: '/v1/chat/completions', model: ids.manual },
      { host, method: 'POST', path: '/v1/responses', model: ids.manual },
    ],
  })
  const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixtureFile }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  let child, driver, deadline, processLog = ''
  const finish = async () => {
    if (!driver) return
    await driver.finish()
    const network = await Promise.resolve(report.network)
    report.launches.push({
      runtime: report.runtime, network, consoleErrors: report.consoleErrors, mediaOpenErrors: report.mediaOpenErrors,
    })
    driver = undefined
    assert.deepEqual(report.consoleErrors, [])
    assert.deepEqual(report.mediaOpenErrors, [])
    assert.equal(network.every(entry => entry.kind === 'unexpected-main-network'), true)
  }
  const stop = async () => {
    if (!child || child.exitCode !== null) return
    const active = child
    // Normal shutdown runs the real Main persistence/disposal path.
    await driver.main(() => {
      setTimeout(() => globalThis.__mediaInAppAudit.electron.app.quit(), 500)
    })
    await finish()
    await new Promise(resolve => {
      if (active.exitCode !== null) { resolve(); return }
      const timer = setTimeout(() => { active.kill(); resolve() }, 10000)
      active.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }
  const launch = async () => {
    const port = await freePort()
    child = cp.spawn(req('electron'), [
      isolatedApp, `--user-data-dir=${profile}`, '--provider-chain-test',
      `--inspect=127.0.0.1:${port}`, '--use-angle=d3d11-warp',
    ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout.on('data', bytes => { processLog += bytes })
    child.stderr.on('data', bytes => { processLog += bytes })
    driver = await connect({
      root, applicationRoot, profile, output, port, packaged: false, retainInspectorPromises: true,
    }, child, report)
    await driver.surface(1440, 950)
    await driver.wait(
      () => driver.evaluate(() => Boolean(window.videoTool && document.querySelector('.topbar-settings-button'))),
      'production App ready',
    )
    // The shared driver records real Node requests as "unexpected-main-network"
    // because its other fixtures are in-memory. Record exact safe origins here
    // and reconcile every request with our independent loopback receiver.
    await driver.main(receiverPort => {
      const audit = globalThis.__mediaInAppAudit
      audit.controlledNetwork = []
      process.getBuiltinModule('diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
        audit.controlledNetwork.push({
          origin: String(request.origin), path: request.path,
          controlled: String(request.origin) === `http://127.0.0.1:${receiverPort}`,
        })
      })
    }, receiverPort)
  }
  const chooseProvider = async label => {
    const labels = await driver.wait(async () => {
      const labels = await driver.evaluate(label =>
        [...document.querySelectorAll('.settings-provider-sidebar nav button')]
          .filter(button => button.querySelector('strong')?.textContent === label)
          .map(button => button.textContent.trim()), label)
      return labels.length ? labels : null
    }, 'provider list loads')
    assert.equal(labels.length, 1)
    await driver.click('.settings-provider-sidebar nav button', labels)
    await driver.wait(() => driver.evaluate((label, baseUrl) =>
      document.querySelector('.settings-provider-detail h3')?.textContent === label &&
      document.querySelector('input[name=baseUrl]')?.value === baseUrl &&
      document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false',
    label, baseUrl), 'selected provider ready')
  }
  const models = () => driver.evaluate(() => window.videoTool.listManagedProviderModels())
  const waitModel = async (installationId, upstreamModel, predicate, label) => {
    return driver.wait(async () => {
      const found = (await models()).find(model =>
        model.providerInstallationId === installationId && model.upstreamModel === upstreamModel)
      return found && predicate(found) ? found : null
    }, label)
  }
  const awaitDialogClosed = () => driver.wait(
    () => driver.evaluate(selector => !document.querySelector(selector), `${topDialog}.settings-model-dialog, ${topDialog}:has(.media-model-manual-form)`),
    'model operation dialog closes',
  )
  const manualAdd = async (providerLabel, displayName) => {
    await chooseProvider(providerLabel)
    await driver.click('.settings-provider-detail button', ['添加模型'])
    await driver.wait(() => driver.evaluate(selector =>
      Boolean(document.querySelector(selector + ' input[name=upstream-model]')), topDialog), 'real manual dialog')
    await driver.click(topDialog + ' input[name=upstream-model]')
    await driver.type(ids.manual)
    await driver.click(topDialog + ' button[aria-label="模型协议"]')
    await driver.click('[role=option][data-value="openai-compatible-text-v1"]')
    await driver.key('Escape')
    await driver.click(topDialog + ' input:not([name])')
    await driver.type(displayName)
    const unverified = await driver.evaluate(selector => document.querySelector(selector)?.textContent.includes('文本兼容 · 未验证'), topDialog)
    assert.equal(unverified, true)
    await driver.capture(`manual-${displayName.replaceAll(' ', '-')}`)
    await driver.click(topDialog + ' footer button', ['添加模型'])
    await awaitDialogClosed()
  }
  try {
    deadline = setTimeout(() => {
      if (child) child.kill()
    }, 360000)
    await launch()
    const installations = await driver.evaluate(async ({ baseUrl, syntheticKey }) => {
      const api = window.videoTool
      const { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const saved = []
      for (const displayName of ['Text lifecycle Chat JSON', 'Text lifecycle Responses SSE']) {
        const installation = await api.upsertProviderInstallation({
          registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
          displayName, url: baseUrl, apiKey: syntheticKey,
        })
        saved.push({ id: installation.id, displayName })
      }
      // Production write-only endpoint update, independent of URL/key setup.
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: saved[1].id,
        endpointValues: { baseUrl, textProtocol: 'responses', chatTokenParameter: 'max_completion_tokens' },
      })
      return saved
    }, { baseUrl, syntheticKey })
    report.fixtureInstallations = installations
    const [chat, responses] = installations
    await driver.click('.topbar-settings-button')
    await chooseProvider(chat.displayName)
    await driver.click('.settings-provider-detail button', ['拉取模型'])
    await driver.wait(() => driver.evaluate(() => document.querySelectorAll('.settings-preview-row').length >= 9), 'synthetic directory rendered')
    const classification = await driver.evaluate(ids => {
      const rows = [...document.querySelectorAll('.settings-preview-row')]
      return Object.fromEntries(rows.filter(row => !Object.values(ids).includes(row.querySelector('strong')?.textContent))
        .map(row => [row.querySelector('strong')?.textContent, {
          disabled: row.querySelector(':scope > input').disabled,
          explicitTextChoice: Boolean(row.querySelector('label input')),
        }]))
    }, ids)
    for (const id of ['Neutral-Embedding', 'Neutral-Rerank', 'Neutral-Image', 'Neutral-Video', 'Neutral-Audio', 'Neutral-Mixed']) {
      assert.deepEqual(classification[id], { disabled: true, explicitTextChoice: false })
    }
    report.directoryNonText = classification
    await driver.click(topDialog + ' input[type=search]')
    await driver.type('Future/Declared')
    await driver.click(topDialog + ' button', ['选择当前筛选结果'])
    assert.equal(await driver.evaluate(() =>
      [...document.querySelectorAll('.settings-preview-row > input')].filter(input => input.checked).length), 2)
    await driver.capture('batch-declared-text-selected')
    await driver.click(topDialog + ' footer button', ['添加所选模型'])
    await awaitDialogClosed()
    for (const id of [ids.declaredA, ids.declaredB]) {
      const saved = await waitModel(chat.id, id, model => model.lifecycle === 'managed', 'batch add persisted')
      assert.equal(saved.textCompatibility, 'unverified')
      assert.equal(saved.mediaKind, 'text')
      assert.equal(saved.upstreamModel, id)
      assert.deepEqual(saved.surfaces, ['canvas'])
    }
    report.checks.push('native-batch-declared-text-add-main-persistence-nontext-excluded')

    await driver.click('.settings-provider-detail button', ['拉取模型'])
    await driver.wait(() => driver.evaluate(selector => Boolean(document.querySelector(selector)), previewRow(ids.idOnly)), 'ID-only preview')
    const selection = previewRow(ids.idOnly) + ' > input'
    assert.equal(await driver.evaluate(selector => document.querySelector(selector)?.disabled, selection), true)
    await driver.click(previewRow(ids.idOnly) + ' label input')
    assert.equal(await driver.evaluate(selector => document.querySelector(selector)?.disabled, selection), false)
    assert.equal(await driver.evaluate(selector => document.querySelector(selector)?.checked, selection), false)
    await driver.click(selection)
    await driver.capture('id-only-explicit-consent-and-selection')
    await driver.click(topDialog + ' footer button', ['添加所选模型'])
    await awaitDialogClosed()
    const explicit = await waitModel(chat.id, ids.idOnly, model => model.lifecycle === 'managed', 'explicit add persisted')
    assert.equal(explicit.textCompatibility, 'unverified')
    assert.equal(explicit.mediaKind, 'text')
    report.checks.push('native-id-only-explicit-text-consent-required-not-auto-selected')

    await manualAdd(chat.displayName, 'Manual future Chat')
    const chatModel = await waitModel(chat.id, ids.manual, model => model.lifecycle === 'managed', 'manual arbitrary ID persisted')
    assert.equal(chatModel.textCompatibility, 'unverified')
    assert.equal(chatModel.runtimeReadiness, 'ready')
    await manualAdd(responses.displayName, 'Manual future Responses')
    const responsesModel = await waitModel(responses.id, ids.manual, model => model.lifecycle === 'managed', 'Responses manual add persisted')
    assert.equal(responsesModel.textCompatibility, 'unverified')
    assert.equal(responsesModel.runtimeReadiness, 'ready')
    const safeEditor = await driver.evaluate(id => window.videoTool.getProviderInstallationEditorData({ providerInstallationId: id }), responses.id)
    assert.equal(safeEditor.editableValues.textProtocol, 'responses')
    assert.equal(JSON.stringify(safeEditor).includes(syntheticKey), false)
    report.checks.push('native-manual-arbitrary-literal-id-two-connections-unverified-and-protocol-inherited')

    await driver.click('.settings-nav button', ['模型管理'])
    await driver.wait(() => driver.evaluate(selector => Boolean(document.querySelector(selector)), row('Manual future Chat')), 'model management real row')
    await driver.click(row('Manual future Chat') + ' button[aria-label="设为默认模型"]')
    await waitModel(chat.id, ids.manual, model => model.isDefault, 'native default persisted')
    await driver.capture('manual-compatible-default')
    await driver.click(row('Manual future Chat') + ' button[aria-label="停用模型"]')
    const disabled = await waitModel(chat.id, ids.manual, model => !model.enabled, 'native disable persisted')
    assert.equal(disabled.isDefault, false)
    assert.equal(disabled.runtimeReadiness, 'unavailable')
    await driver.capture('default-cleared-on-disable')
    await driver.click(row('Manual future Chat') + ' button[aria-label="启用模型"]')
    const enabled = await waitModel(chat.id, ids.manual, model => model.enabled, 'native re-enable persisted')
    assert.equal(enabled.id, chatModel.id)
    assert.equal(enabled.isDefault, false)
    await driver.click(row('Manual future Chat') + ' button[aria-label="设为默认模型"]')
    await waitModel(chat.id, ids.manual, model => model.isDefault, 'default restored explicitly')
    // A removal tombstone is distinct from disabling. Restore the same literal
    // ID/opaque identity, deliberately disabled until the user enables it.
    await driver.click(row(ids.idOnly) + ` button[aria-label=${JSON.stringify(`删除模型: ${ids.idOnly}`)}]`)
    await waitModel(chat.id, ids.idOnly, model => model.lifecycle === 'removed', 'native tombstone removal persisted')
    await driver.wait(() => driver.evaluate(selector =>
      !document.querySelector(selector) &&
      document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false',
    row(ids.idOnly)), 'removed row refresh/reflow completes')
    await driver.paint()
    await driver.click('.media-model-filter-toolbar > button[aria-expanded]')
    await driver.click('.media-model-filter-advanced button[aria-label="目录状态"]')
    await driver.click('[role=option][data-value="removed"]')
    await driver.key('Escape')
    await driver.click(row(ids.idOnly) + ` button[aria-label=${JSON.stringify(`恢复模型: ${ids.idOnly}`)}]`)
    const restoredExplicit = await waitModel(chat.id, ids.idOnly, model => model.lifecycle === 'managed', 'native tombstone restore persisted')
    assert.equal(restoredExplicit.id, explicit.id)
    assert.equal(restoredExplicit.enabled, false)
    assert.equal(restoredExplicit.textCompatibility, 'unverified')
    await driver.wait(() => driver.evaluate(selector =>
      !document.querySelector(selector) &&
      document.querySelector('.media-catalog-settings')?.getAttribute('aria-busy') === 'false',
    row(ids.idOnly)), 'restored row leaves removed filter and settings refresh completes')
    await driver.paint()
    // The owned modal success notice can temporarily cover a broad Select
    // button. Dismiss its real close control; keep ordinary hit testing intact.
    if (await driver.evaluate(() => [...document.querySelectorAll('.notification-dismiss')]
      .some(button => button.getClientRects().length > 0))) {
      await driver.click('.notification-dismiss')
    }
    await driver.click('.media-model-filter-advanced button[aria-label="目录状态"]')
    await driver.click('[role=option][data-value="managed"]')
    await driver.key('Escape')
    await driver.click(row(ids.idOnly) + ' button[aria-label="启用模型"]')
    await waitModel(chat.id, ids.idOnly, model => model.enabled, 'explicitly re-enable restored tombstone')
    report.checks.push('native-tombstone-remove-restore-same-id-disabled-until-explicit-enable')
    assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, 0)
    report.checks.push('native-default-disable-clears-default-enable-same-identity-explicit-default-no-generation')
    report.lifecycleBeforeRestart = await models()
    await driver.capture('all-models-lifecycle-before-restart')
    report.networkBeforeRestart = await driver.main(() => globalThis.__mediaInAppAudit.controlledNetwork)
    await stop()
    await launch()
    const restored = await models()
    for (const expected of report.lifecycleBeforeRestart.filter(model => model.lifecycle === 'managed')) {
      const actual = restored.find(model => model.id === expected.id)
      assert.ok(actual, `restart model missing ${expected.upstreamModel}`)
      for (const field of ['upstreamModel', 'enabled', 'isDefault', 'mediaKind', 'textCompatibility']) {
        assert.equal(actual[field], expected[field], `restart changed ${field}`)
      }
    }
    assert.equal(restored.find(model => model.id === chatModel.id)?.isDefault, true)
    for (const model of restored.filter(model => model.lifecycle === 'managed' && model.mediaKind === 'text')) {
      assert.equal(model.textExecution.verification, 'unverified')
    }
    assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, 0)
    report.checks.push('cold-electron-restart-preserves-all-models-literal-ids-default-no-generation')
    await driver.click('.topbar-settings-button')
    await driver.click('.settings-nav button', ['模型管理'])
    await driver.capture('default-restored-after-cold-restart')
    await driver.key('Escape')

    const canvas = await driver.evaluate(async ({ chatModel, responsesModel, ids }) => {
      const api = window.videoTool
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Text lifecycle Canvas' })
      const state = await api.getSessionState()
      const item = state.workspaceItems.find(item => item.title === 'Text lifecycle Canvas')
      const graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({
        commandId: 'text-lifecycle-add-nodes', workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [
          { id: 'draft-text-json', type: 'text_generation', position: { x: 90, y: 100 },
            data: { label: 'Canvas Chat JSON', prompt: 'Write a local fixture title.', generationPrompt: 'Write a local fixture title.',
              modelConfigId: chatModel.id, model: ids.manual, maxTokens: 97, temperature: 0.3, documentText: '' } },
          { id: 'draft-text-sse', type: 'text_generation', position: { x: 490, y: 100 },
            data: { label: 'Canvas Responses SSE', prompt: 'Write a local fixture title.', generationPrompt: 'Write a local fixture title.',
              modelConfigId: responsesModel.id, model: ids.manual, maxTokens: 97, temperature: 0.3, documentText: '' } },
        ] }],
      })
      if (!receipt.ok) throw Error(JSON.stringify(receipt))
      const published = await api.getWorkflowForCanvasItem(item.id)
      const nodeIds = ['Canvas Chat JSON', 'Canvas Responses SSE'].map(label => published.nodes.find(node => node.data.label === label).id)
      await api.setActiveWorkspaceItem(item.id)
      return { itemId: item.id, workflowId: published.id, nodeIds }
    }, { chatModel, responsesModel, ids })
    report.canvas = canvas
    // Reload reads the authoritative Main document and runtime catalog after the
    // identity-only IPC fixture commands; no renderer store/DOM is injected.
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      audit.electron.BrowserWindow.getAllWindows().find(window => /\/renderer\/index.html/.test(window.webContents.getURL())).webContents.reload()
    })
    await driver.wait(() => driver.evaluate(() => document.querySelectorAll('.workflow-node-text-generator').length === 2), 'real Canvas nodes rendered')
    const expectedOutputs = ['Canvas Chat JSON title', 'Canvas Responses SSE title']
    for (let index = 0; index < canvas.nodeIds.length; index++) {
      const nodeId = canvas.nodeIds[index]
      const preflight = await driver.evaluate(async ({ itemId, nodeId }) => {
        const graph = await window.videoTool.getWorkflowForCanvasItem(itemId)
        return window.videoTool.preflightCanvasNodeGeneration({ workflowId: graph.id, nodeId, expectedWorkflowRevision: graph.revision })
      }, { itemId: canvas.itemId, nodeId })
      assert.equal(preflight.ok, true, JSON.stringify(preflight))
      report[`preflight${index}`] = preflight
      await driver.click(`.react-flow__node[data-id=${JSON.stringify(nodeId)}] .workflow-generator-preview`)
      await driver.wait(() => driver.evaluate(() => Boolean(document.querySelector('.canvas-node-composer[data-node-type=text_generation] textarea'))), 'real text node composer')
      await driver.click('.canvas-node-composer[data-node-type=text_generation] textarea')
      await driver.key('A', ['control'])
      await driver.type(`Write a local fixture title ${index + 1}.`)
      await driver.capture(index === 0 ? 'canvas-chat-json-before-native-submit' : 'canvas-responses-sse-before-native-submit')
      await driver.click('.canvas-node-composer[data-node-type=text_generation] button.media-composer__send')
      const view = await driver.wait(async () => {
        const view = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId })
        const run = view.runs[0]
        if (run && ['failed', 'submission_unknown', 'cancelled'].includes(run.status)) throw Error(`Canvas unsuccessful: ${JSON.stringify(view)}`)
        return run?.status === 'succeeded' ? view : null
      }, `Canvas ${index === 0 ? 'Chat JSON' : 'Responses SSE'} completes`, 30000)
      assert.equal(view.activeText, expectedOutputs[index])
      assert.equal(view.artifacts.length, 1)
      assert.equal(view.runs.length, 1)
      assert.equal(view.runs[0].configurationSnapshot.upstreamModel, ids.manual)
      const executionScope = view.runs[0].configurationSnapshot.executionScope
      assert.equal(executionScope.version, 1)
      assert.equal(executionScope.protocol, index === 0 ? 'chat-completions' : 'responses')
      for (const field of ['accountRevision', 'endpointRevision', 'evidenceScope']) {
        assert.match(executionScope[field], /^[a-f0-9]{64}$/)
      }
      assert.equal(view.artifacts[0].metadata.effectiveConfiguration.maxTokens, 97)
      assert.equal(view.artifacts[0].metadata.effectiveConfiguration.tokenParameter, index === 0 ? 'max_completion_tokens' : 'max_output_tokens')
      assert.equal(view.artifacts[0].metadata.effectiveConfiguration.temperatureApplied, false)
      assert.equal(view.artifacts[0].metadata.usageCompleteness, 'complete')
      report[`canvasResult${index}`] = view
      await driver.capture(index === 0 ? 'canvas-chat-json-success' : 'canvas-responses-sse-success')
      await driver.key('Escape')
    }
    assert.deepEqual(report.receiverRequests.filter(request => request.method === 'POST').map(request => request.path), ['/v1/chat/completions', '/v1/responses'])
    assert.deepEqual(report.receiverErrors, [])
    assert.notEqual(report.canvasResult0.runs[0].configurationSnapshot.executionScope.accountRevision,
      report.canvasResult1.runs[0].configurationSnapshot.executionScope.accountRevision)
    assert.notEqual(report.canvasResult0.runs[0].configurationSnapshot.executionScope.evidenceScope,
      report.canvasResult1.runs[0].configurationSnapshot.executionScope.evidenceScope)
    // Template admission and directory selection are not verification. The
    // separate Main-projected execution status must match this exact scope.
    const afterExecutionModels = await models()
    for (const model of [chatModel, responsesModel]) {
      const current = afterExecutionModels.find(candidate => candidate.id === model.id)
      assert.equal(current.textCompatibility, 'unverified')
      assert.equal(current.textExecution.verification, 'succeeded')
      assert.equal(current.textExecution.protocol, model.id === chatModel.id ? 'chat-completions' : 'responses')
      assert.equal(current.textExecution.lastExecution.state, 'succeeded')
    }
    for (const model of afterExecutionModels.filter(model =>
      [ids.declaredA, ids.declaredB, ids.idOnly].includes(model.upstreamModel) && model.lifecycle === 'managed')) {
      assert.equal(model.textExecution.verification, 'unverified')
    }
    const evidencePath = path.join(profile, 'video-tool/text-execution-evidence.v1.json')
    const executionEvidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
    assert.equal(executionEvidence.version, 1)
    assert.equal(Object.keys(executionEvidence.records).length, 2)
    for (const result of [report.canvasResult0, report.canvasResult1]) {
      assert.equal(executionEvidence.records[result.runs[0].configurationSnapshot.executionScope.evidenceScope]?.state, 'succeeded')
    }
    assert.equal(JSON.stringify(executionEvidence).includes(syntheticKey), false)
    report.persistedExecutionEvidence = executionEvidence
    report.verification = {
      catalogOnlyStatus: 'unverified',
      recording: 'persistent successful GenerationRun plus TextExecutionEvidenceStore indexed by immutable TextExecutionScope',
      scopes: [report.canvasResult0, report.canvasResult1].map(view => ({
        runId: view.runs[0].id, upstreamModel: view.runs[0].configurationSnapshot.upstreamModel,
        executionScope: view.runs[0].configurationSnapshot.executionScope,
      })),
      actualModelExecution: afterExecutionModels.filter(model => [chatModel.id, responsesModel.id].includes(model.id))
        .map(model => ({ id: model.id, textCompatibility: model.textCompatibility, textExecution: model.textExecution })),
    }
    report.checks.push('canvas-preflight-native-prompt-submit-chat-json-responses-sse-main-artifact-usage-single-submissions')
    report.finalControlledNetwork = await driver.main(() => globalThis.__mediaInAppAudit.controlledNetwork)
    const controlled = [...report.networkBeforeRestart, ...report.finalControlledNetwork]
    assert.equal(controlled.every(request => request.controlled), true)
    assert.equal(controlled.length, report.receiverRequests.length)
    // Every actual HTTP request is counted both before dispatch and by the
    // independently bound receiver. No extra request is excused as "fixture".
    report.transportRequests = fs.readFileSync(requestLog, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
    assert.equal(report.transportRequests.length, report.receiverRequests.length)
    assert.equal(report.transportRequests.every(request => request.matched && request.host === host), true)
    await stop()
    await launch()
    assert.equal((await models()).find(model => model.id === chatModel.id)?.isDefault, true)
    for (const model of (await models()).filter(model => [chatModel.id, responsesModel.id].includes(model.id))) {
      assert.equal(model.textExecution.verification, 'succeeded')
    }
    for (let index = 0; index < canvas.nodeIds.length; index++) {
      const view = await driver.evaluate(identity => window.videoTool.getTextGenerationNodeView(identity), { workflowId: canvas.workflowId, nodeId: canvas.nodeIds[index] })
      assert.equal(view.activeText, expectedOutputs[index])
      assert.equal(view.runs.length, 1)
      assert.equal(view.artifacts.length, 1)
      assert.equal(view.runs[0].status, 'succeeded')
    }
    assert.equal(report.receiverRequests.filter(request => request.method === 'POST').length, 2)
    report.checks.push('second-cold-restart-preserves-canvas-artifacts-default-no-resubmit')
    await driver.capture('canvas-results-after-second-cold-restart')
    await driver.click('.topbar-settings-button')
    await driver.click('.settings-nav button', ['模型管理'])
    for (const label of ['Manual future Chat', 'Manual future Responses']) {
      await driver.click(row(label) + ' summary')
      const detail = await driver.evaluate(selector => {
        const details = document.querySelector(selector + ' details')
        const content = details.querySelector('.media-model-detail-content')
        return { open: details.open, visible: content.getClientRects().length > 0, text: content.textContent }
      }, row(label))
      assert.equal(detail.open, true)
      assert.equal(detail.visible, true)
      assert.equal(detail.text.includes('当前配置最近执行: 生成成功'), true)
      assert.equal(detail.text.includes(label === 'Manual future Chat' ? 'Chat Completions' : 'Responses'), true)
      await driver.capture(label === 'Manual future Chat' ? 'scoped-chat-execution-details-visible' : 'scoped-responses-execution-details-visible')
      await driver.click(row(label) + ' summary')
    }
    await driver.key('Escape')
    report.checks.push('native-model-details-show-effective-protocol-current-scoped-success-after-restart')
    // Real Main IPC edits of test-owned connections must not reuse successful
    // evidence from another protocol, endpoint or credential binding.
    const verificationMutations = await driver.evaluate(async ({ chatId, responsesId, chatModelId, responsesModelId, baseUrl, syntheticKey }) => {
      const api = window.videoTool
      const { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const status = async id => (await api.listManagedProviderModels()).find(model => model.id === id).textExecution
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: chatId,
        endpointValues: { baseUrl, textProtocol: 'responses', chatTokenParameter: 'max_completion_tokens' },
      })
      const changedProtocol = await status(chatModelId)
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: chatId,
        endpointValues: { baseUrl, textProtocol: 'chat-completions', chatTokenParameter: 'max_completion_tokens' },
      })
      const restoredProtocol = await status(chatModelId)
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: responsesId,
        endpointValues: { baseUrl: baseUrl.replace('/v1', '/changed/v1'), textProtocol: 'responses', chatTokenParameter: 'max_completion_tokens' },
      })
      const changedEndpoint = await status(responsesModelId)
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: responsesId,
        endpointValues: { baseUrl, textProtocol: 'responses', chatTokenParameter: 'max_completion_tokens' },
      })
      const restoredEndpoint = await status(responsesModelId)
      await api.upsertProviderInstallation({
        registryFingerprint, providerInstallationId: responsesId,
        credentialUpdates: { apiKey: { action: 'replace', value: syntheticKey } },
      })
      const changedCredentialVersion = await status(responsesModelId)
      return { changedProtocol, restoredProtocol, changedEndpoint, restoredEndpoint, changedCredentialVersion }
    }, {
      chatId: chat.id, responsesId: responses.id, chatModelId: chatModel.id, responsesModelId: responsesModel.id,
      baseUrl, syntheticKey,
    })
    for (const key of ['changedProtocol', 'changedEndpoint', 'changedCredentialVersion']) {
      assert.equal(verificationMutations[key].verification, 'unverified')
      assert.equal('lastExecution' in verificationMutations[key], false)
    }
    for (const key of ['restoredProtocol', 'restoredEndpoint']) {
      assert.equal(verificationMutations[key].verification, 'succeeded')
    }
    report.verification.mutations = verificationMutations
    assert.equal(report.receiverRequests.length, 4)
    report.checks.push('real-main-verification-scope-changes-protocol-endpoint-credential-version-no-directory-or-generation-reuse')
    report.verification.finalIndex = JSON.parse(fs.readFileSync(evidencePath, 'utf8'))
    assert.deepEqual(report.verification.finalIndex, executionEvidence)
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error?.stack || error)
    process.exitCode = 1
    if (driver) {
      report.failureDom = await driver.evaluate(() => ({
        dialogs: [...document.querySelectorAll('[role=dialog]')].map(dialog => ({ className: dialog.className, text: dialog.textContent.slice(0, 5000) })),
        alerts: [...document.querySelectorAll('[role=alert]')].map(alert => alert.textContent),
        composer: document.querySelector('.canvas-node-composer')?.textContent,
      })).catch(() => null)
      if (report.canvas) report.failureCanvasViews = await driver.evaluate(async canvas =>
        Promise.all(canvas.nodeIds.map(nodeId => window.videoTool.getTextGenerationNodeView({ workflowId: canvas.workflowId, nodeId }))),
      report.canvas).catch(() => null)
      await driver.capture('failure').catch(() => {})
    }
  } finally {
    clearTimeout(deadline)
    if (driver) await stop().catch(error => {
      report.finishError = String(error)
      report.status = 'Failed'
      process.exitCode = 1
    })
    if (child?.exitCode === null) child.kill()
    receiver.closeAllConnections()
    await new Promise(resolve => receiver.close(resolve))
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
    write(path.join(output, 'report.json'), report)
    console.log(`${report.status}: ${output}`)
    if (report.error) console.error(report.error)
  }
}
run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
