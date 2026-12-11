'use strict'

// The parent owns App close/launch. prepare() creates only task-local HTTPS
// transport and public V5 configurations; run() requires the parent's restart.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')
const http = require('node:http')
const cp = require('node:child_process')
const { randomUUID, createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { stored } = require('./creative-assistant-ux-session-controls.cjs')
const root = path.resolve(__dirname, '..')
const models = { a: 'gpt-6.1-sol', b: 'gpt-6-astra' }
const button = (p, name) => p.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const session = async (t, id) => (await t.s.snapshot()).sessions.find(value => value.id === id)
const ready = async (t, id) => (await t.api({ type: 'readiness', sessionId: id })).result
const operation = (t, id) => stored(t, (t.identity ?? t.report.identity).projectId).operations.find(value => value.id === id)
const textContent = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('\n') : ''

// Historical goals occur inside the native envelope too. Only the latest Main
// admission objective owns this request; a quoted earlier token is not a hold.
function executionObjectiveText(body, userText) {
  const messages = Array.isArray(body?.messages) ? body.messages : Array.isArray(body?.input) ? body.input : undefined
  const contents = messages ? [...messages].reverse().filter(message => message.role === 'user').map(message => textContent(message.content)) : [textContent(userText)]
  for (const content of contents) for (const line of content.split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const objective = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof objective, 'string', 'The latest Main fullManifest must contain its exact admission execution objective')
    return objective
  }
  return undefined
}
const holdToken = objective => objective?.match(/^UX_CONTROL_HOLD\s+(\S+)(?:\s|$)/u)?.[1] ?? null

function assertTemporary(directory) {
  const relative = path.relative(path.join(root, 'tmp/creative-runtime'), path.resolve(directory))
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use this task-owned isolated creative-runtime directory only')
}

async function prepare(t, { reuseConfiguration = t.dualModelReuse } = {}) {
  assertTemporary(t.media.profile)
  const target = new URL(t.fixture.origin)
  assert.equal(target.protocol, 'http:'); assert.equal(target.hostname, '127.0.0.1')
  const temporary = path.join(t.media.temporary, 'normal-provider-tls-' + randomUUID().slice(0, 8))
  fs.mkdirSync(temporary, { recursive: true })
  const certificate = path.join(temporary, 'loopback.crt'), privateKey = path.join(temporary, 'loopback.key')
  const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl'
  cp.execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', privateKey, '-out', certificate, '-days', '2', '-subj', '/CN=HoodMagic-local-model-acceptance', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore', windowsHide: true, timeout: 20000 })
  const requests = []
  const server = https.createServer({ cert: fs.readFileSync(certificate), key: fs.readFileSync(privateKey) }, async (request, response) => {
    const match = /^\/(a|b)\/v1\/(chat\/completions|models)$/u.exec(request.url ?? '')
    if (!match || !['POST', 'GET'].includes(request.method)) { response.writeHead(404); response.end(); return }
    const side = match[1]
    if (request.method === 'GET' && match[2] === 'models') { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ object: 'list', data: [{ id: models[side], object: 'model', owned_by: 'task-local-fixture' }] })); return }
    if (request.method !== 'POST' || match[2] !== 'chat/completions') { response.writeHead(405); response.end(); return }
    const record = { side, upstreamModel: null, startedAt: new Date().toISOString(), finishedAt: null, statusCode: null, state: 'received', userMarker: null }
    requests.push(record)
    try {
      const chunks = []; for await (const chunk of request) chunks.push(chunk)
      const body = Buffer.concat(chunks), parsed = JSON.parse(body.toString('utf8'))
      assert.equal(parsed.model, models[side], 'The actual upstream model must match the normal provider configuration')
      record.upstreamModel = parsed.model
      record.requestBytes = body.length
      record.toolSchemaBytes = Buffer.byteLength(JSON.stringify(parsed.tools ?? []), 'utf8')
      record.toolCount = Array.isArray(parsed.tools) ? parsed.tools.length : 0
      record.requestPurpose = record.toolCount === 0 && (parsed.messages ?? []).some(message => message.role === 'system' && textContent(message.content).includes('You are a context summarization agent.')) ? 'compaction' : 'model'
      record.outputTokenParameters = Object.fromEntries(['max_tokens', 'max_completion_tokens', 'max_output_tokens'].filter(key => parsed[key] !== undefined).map(key => [key, parsed[key]]))
      record.executionObjective = record.requestPurpose === 'model' ? executionObjectiveText(parsed) : undefined
      record.userMarker = holdToken(record.executionObjective)
      record.bodySha256 = createHash('sha256').update(body).digest('hex')
      record.bearerHeaderPresent = /^Bearer test-local-/u.test(request.headers.authorization ?? '')
      assert(record.bearerHeaderPresent, 'Main must resolve the task-local encrypted provider credential')
      await new Promise((resolve, reject) => {
        const upstream = http.request(new URL('/v1/chat/completions', target), { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': body.length } }, reply => {
          record.statusCode = reply.statusCode
          response.writeHead(reply.statusCode, { 'content-type': reply.headers['content-type'] ?? 'application/json' })
          reply.on('error', reject); reply.pipe(response); reply.on('end', resolve)
        })
        upstream.on('error', reject); upstream.end(body)
      })
      record.state = 'completed'
    } catch (error) {
      record.state = 'failed'; record.error = String(error.message ?? error)
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'task_local_bridge_failed' }))
    } finally { record.finishedAt = new Date().toISOString() }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const origin = `https://127.0.0.1:${server.address().port}`
  let configuration
  try {
    configuration = await t.s.page.evaluate(async ({ origin, models, reuseConfiguration }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions(), result = {}
      const existingModels = reuseConfiguration ? await api.listManagedProviderModels() : []
      const existingInstallations = reuseConfiguration ? await api.listProviderInstallations() : []
      for (const side of ['a', 'b']) {
        const reuse = reuseConfiguration?.[side]
        const prior = reuse && existingModels.find(item => item.id === reuse.modelConfigId && item.providerInstallationId === reuse.installationId && item.upstreamModel === models[side])
        if (reuse && (!prior || !existingInstallations.some(item => item.id === reuse.installationId))) throw Error('Exact reusable task-local model/installation is unavailable')
        const installation = await api.upsertProviderInstallation({ registryFingerprint, ...(reuse ? { providerInstallationId: reuse.installationId } : { providerDefinitionId: 'openai-compatible', connectionKind: 'custom' }), displayName: `UX normal local provider ${side.toUpperCase()}`, url: `${origin}/${side}/v1`, apiKey: `test-local-dual-model-${side}` })
        await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { textProtocol: 'chat-completions' } })
        const model = reuse ? (await api.listManagedProviderModels()).find(item => item.id === reuse.modelConfigId) : await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: models[side], displayName: `UX normal model ${side.toUpperCase()} · ${models[side]}` })
        if (!model) throw Error('Reused task-local model disappeared after configuration update')
        if (model.runtimeReadiness !== 'ready' || model.supportState !== 'supported') throw Error('Normal local model admission failed: ' + JSON.stringify(model))
        result[side] = { installationId: installation.id, modelConfigId: model.id, upstreamModel: models[side] }
      }
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'text', modelConfigId: result.a.modelConfigId })
      const network = await api.getNetworkConfiguration()
      if (network.mode !== 'direct') await api.saveNetworkConfiguration({ mode: 'direct', expectedRevision: network.revision })
      return { registryFingerprint, ...result, savedNetworkMode: 'direct' }
    }, { origin, models, reuseConfiguration })
    assert.notEqual(configuration.a.modelConfigId, configuration.b.modelConfigId)
    assert.notEqual(configuration.a.installationId, configuration.b.installationId)
    t.s.options.providerChainTest = false
    delete t.s.env.HOODMAGIC_CREATIVE_FIXTURE_URL
    delete t.s.env.HOODMAGIC_OPENCODE_EXE
    delete t.s.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
    t.s.env.B15_PACKAGED_E2E = '1'
    t.s.env.NODE_EXTRA_CA_CERTS = certificate
    const prepared = { configuration, reusedConfiguration: !!reuseConfiguration, origin, certificate, requests, preparedAt: new Date().toISOString(), status: 'Unrun',
      boundary: 'Normal V5 bindings and encrypted synthetic credentials through public API; normal production transport with existing isolated loopback opt-in and task-local CA. HTTPS bridge forwards only two allowed model routes to the existing local scripted model. No provider-chain replacement, paid provider, media or external configuration.',
      close: async () => { server.closeAllConnections(); if (server.listening) await new Promise(resolve => server.close(resolve)) } }
    t.dualModel = prepared
    fs.writeFileSync(path.join(t.output, 'normal-dual-model-prepared.json'), JSON.stringify({ ...prepared, close: undefined }, null, 2))
    return prepared
  } catch (error) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); throw error }
}

async function select(t, id) {
  const p = t.s.page
  await p.getByTestId('creative-assistant').waitFor()
  const target = await session(t, id); assert(target?.projectId, 'Select only a real persisted task-owned session')
  const parent = p.locator(`[data-testid="creative-project-row"][data-project-id="${target.projectId}"]`)
  await parent.waitFor({ state: 'attached' })
  await showSidebar(t)
  if (await parent.getAttribute('aria-pressed') !== 'true') await t.s.click(parent, 'expand the exact parent project before selecting its chat')
  const row = p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`)
  await row.waitFor({ state: 'visible' })
  await t.s.click(row, 'select exact normal-model chat ' + id)
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === id, 'exact selected normal-model chat')
}
async function showSidebar(t) {
  const p = t.s.page, menu = button(p.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u)
  await menu.waitFor({ state: 'attached' })
  if (!await menu.isVisible()) {
    const toggle = button(p.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u)
    if (await toggle.isVisible()) await t.s.click(toggle, 'open the actual narrow-window project drawer')
  }
  await menu.waitFor({ state: 'visible' })
  return menu
}
async function openAssistantSettings(t) {
  await t.s.click(t.s.page.locator('.app-settings-button'), 'open ordinary Settings through its current app control')
  await t.s.page.locator('.settings-modal').waitFor()
  await t.s.click(t.s.page.locator('.settings-nav button[data-settings-section="assistant"]'), 'open the existing assistant settings section')
  assert.equal(await t.s.page.locator('.settings-nav button[aria-pressed="true"]').getAttribute('data-settings-section'), 'assistant')
}
async function createSession(t) {
  const ids = new Set((await t.s.snapshot()).sessions.map(item => item.id))
  await showSidebar(t)
  await t.s.click(t.s.page.getByRole('button', { name: /^(新会话|New chat)$/u, exact: true }), 'create an independent normal-model chat through the current project sidebar')
  return waitFor(async () => {
    const current = (await t.s.snapshot()).sessions.find(item => !ids.has(item.id) && item.projectId === (t.identity ?? t.report.identity).projectId && item.value.role === 'primary')
    return current && await composer(t).getAttribute('data-session-id') === current.id ? current : false
  }, 'new independent normal-model chat')
}
async function choose(t, id, modelConfigId) {
  assert.equal(await composer(t).getAttribute('data-session-id'), id)
  await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose exact normal V5 model for this chat')
  const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
  if (modelConfigId && await search.count()) await search.fill(modelConfigId)
  await t.s.click(t.s.page.locator(`[role="option"][data-value="${modelConfigId}"]`), 'select persisted model configuration identity ' + modelConfigId)
  await t.s.page.keyboard.press('Escape')
  await waitFor(async () => ((await session(t, id)).value.modelId ?? '') === modelConfigId, 'persistent normal model choice')
  return waitFor(async () => { const state = await ready(t, id); return state.effectiveModel?.modelConfigId === (modelConfigId || t.dualModel.configuration.a.modelConfigId) && state }, 'readiness shows the actual selected normal model')
}
async function send(t, id, text, queued = false) {
  assert.equal(await composer(t).getAttribute('data-session-id'), id)
  await t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(text)
  await t.s.click(button(composer(t), queued ? /^(加入队列|Queue input)$/u : /^(发送|Send)$/u), queued ? 'queue the next input with a different actual model' : 'send through normal V5 model and actual official runtime')
  return waitFor(async () => (await session(t, id)).value.messages.find(item => item.role === 'user' && item.text === text)?.turnId || false, 'durable normal-model input receipt')
}
function probes(t, ids) {
  const database = stored(t, (t.identity ?? t.report.identity).projectId).database, db = new DatabaseSync(database, { readOnly: true })
  try { return ids.map(id => { const row = db.prepare('SELECT value_json FROM creative_settings WHERE id=?').get('agent-tool-test-' + id); return row ? JSON.parse(row.value_json).evidence : undefined }) } finally { db.close() }
}
async function events(t, id) {
  const result = []; let afterSequence = 0
  for (;;) {
    const value = (await t.api({ type: 'conversationEvents', sessionId: id, afterSequence, limit: 200 })).result
    assert(value.events.every(event => event.sessionId === id))
    result.push(...value.events)
    if (value.events.length < 200 || value.lastSequence <= afterSequence) return result
    afterSequence = value.lastSequence
  }
}

async function verifyPriorProofInvalidation(t, { modelIds } = {}) {
  const actual = await t.s.app.evaluate(() => ({ fixtureUrl: process.env.HOODMAGIC_CREATIVE_FIXTURE_URL ?? null, providerChain: process.argv.includes('--provider-chain-test') }))
  assert.equal(actual.fixtureUrl, null, 'Historical normal-provider proofs must be checked after restarting with the ordinary V5 transport')
  assert.equal(actual.providerChain, false, 'A provider-chain fixture cannot verify ordinary V5 proof invalidation')
  const prior = [...t.report.checks].reverse().find(check => check.id === 'A03-C03-normal-V5-two-distinct-models-actual-nonce-tools-and-default-label' && check.status === 'Passed')
  assert(modelIds || prior?.configuration?.a?.modelConfigId && prior.configuration.b?.modelConfigId, 'Read the exact prior successful normal-provider model identities; do not create replacement proof records')
  const ids = modelIds ?? [prior.configuration.a.modelConfigId, prior.configuration.b.modelConfigId]
  assert.equal(ids.length, 2); assert(ids.every(id => typeof id === 'string' && id.startsWith('model_'))); assert.notEqual(ids[0], ids[1])
  const before = probes(t, ids), requestCount = await t.s.modelRequestCount()
  assert(before.every(proof => proof?.status === 'passed'), 'The historical proof records must remain readable')
  await t.check('A07-final5-prior-normal-model-proofs-invalidated-without-retest-or-replay', async () => {
    const readiness = []
    for (const modelId of ids) {
      const value = (await t.api({ type: 'readiness', projectId: (t.identity ?? t.report.identity).projectId, modelId })).result
      assert.equal(value.effectiveModel.modelConfigId, modelId)
      assert.equal(value.model.state, 'retest_required')
      assert.equal(value.canSubmit, false)
      assert(value.blockers.some(blocker => blocker.code === 'model_retest_required'))
      readiness.push(value)
    }
    assert.deepEqual(probes(t, ids), before, 'A read-only readiness check must preserve both old nonce receipts')
    assert.equal(await t.s.modelRequestCount(), requestCount, 'Opening readiness cannot silently retest either model')
    return { modelIds: ids, previousProofs: before, readiness, automaticModelRequests: 0, configurationChangeSetup: t.report.priorProofInvalidationSetup, boundary: 'Exact old V5 model identities and durable nonce proofs read through production Main after an explicit configuration difference; no provider call, input replay or historical gate release. An unchanged valid connection is allowed to keep its proof.' }
  })
  return { modelIds: ids, readiness: 'retest_required', historicalProofsPreserved: true, automaticModelRequests: 0 }
}

async function run(t, { proofsOnly = false } = {}) {
  assert.equal(typeof proofsOnly, 'boolean')
  const prepared = t.dualModel
  assert(prepared, 'Call prepare(t), then let the parent close and relaunch the same profile before run(t)')
  const { configuration: cfg } = prepared, identity = { ...(t.identity ?? t.report.identity) }, p = t.s.page
  const actual = await t.s.app.evaluate(() => ({ fixtureUrl: process.env.HOODMAGIC_CREATIVE_FIXTURE_URL ?? null, providerChain: process.argv.includes('--provider-chain-test'), loopbackOptIn: process.env.B15_PACKAGED_E2E, certificate: process.env.NODE_EXTRA_CA_CERTS }))
  assert.equal(actual.fixtureUrl, null); assert.equal(actual.providerChain, false); assert.equal(actual.loopbackOptIn, '1'); assert.equal(actual.certificate, prepared.certificate)
  const scope = proofsOnly ? 'two-model-nonce-tools-only' : 'two-model-nonce-tools-and-concurrent-inputs'
  prepared.status = 'Unrun'; prepared.scope = scope; prepared.proofsOnly = proofsOnly
  prepared.proofs = { status: 'Unrun' }
  prepared.concurrentInputs = { status: 'Unrun', reason: proofsOnly ? 'Explicit proofsOnly scope does not send, queue or rerun any concurrent input.' : 'Awaiting the separately named concurrent-input check.' }
  const held = new Map(), suffix = randomUUID().slice(0, 8), add = side => {
    let release; const pending = new Promise(resolve => { release = resolve })
    const item = { token: `NORMAL_${side}_${suffix}`, entered: false, requests: [], release }
    held.set(item.token, { item, pending }); return item
  }
  const aHold = add('A'), bHold = add('B'), nextHold = add('NEXT'); let a, b, aTurn, bTurn, nextTurn
  if (!proofsOnly) t.configure({ controlHold: async ({ userText, requestIndex }) => {
    const objective = executionObjectiveText(undefined, userText), token = holdToken(objective), gate = held.get(token)
    assert(gate, 'Only the exact latest Main admission objective can enter its original normal-provider hold')
    gate.item.entered = true; gate.item.requests.push({ requestIndex, executionObjective: objective }); await gate.pending
  } })
  try {
    await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open actual assistant after normal-provider restart')
    await p.getByTestId('creative-assistant').waitFor({ state: 'visible', timeout: 30000 })
    await select(t, identity.sessionId)
    await t.check('A03-C03-normal-V5-two-distinct-models-actual-nonce-tools-and-default-label', async () => {
      await openAssistantSettings(t)
      const settings = p.locator('.settings-modal'); await settings.waitFor()
      await t.s.click(button(settings, /^(默认文本模型|Default text model)$/u), 'choose the real normal-provider default model')
      await p.getByRole('searchbox', { name: /^(搜索模型|Search models)$/u, exact: true }).fill(cfg.a.modelConfigId)
      await t.s.click(p.locator(`[role="option"][data-value="${cfg.a.modelConfigId}"]`), 'select actual model A configuration')
      await p.keyboard.press('Escape')
      const saveDefault = p.locator('.creative-settings').getByRole('button', { name: /^(保存|Save)$/u, exact: true })
      if (await saveDefault.isEnabled()) await t.s.click(saveDefault, 'save actual creative default model A')
      else assert.equal((await t.api({ type: 'settings' })).result.settings.modelId, cfg.a.modelConfigId, 'An unchanged default is already durably saved')
      await waitFor(async () => (await t.api({ type: 'settings' })).result.settings.modelId === cfg.a.modelConfigId, 'actual creative default saved')
      const probeButton = button(settings, /^(测试模型工具能力|Test model tools)$/u)
      await waitFor(() => probeButton.isEnabled(), 'model save and readiness refresh have released the actual UI barrier', 60000)
      let priorNonce
      try { priorNonce = probes(t, [cfg.a.modelConfigId])[0].nonceHash } catch {}
      await t.s.click(probeButton, 'run official-runtime nonce tool test on normal model A')
      await waitFor(async () => {
        const proof = probes(t, [cfg.a.modelConfigId])[0]
        return proof?.status === 'passed' && proof.nonceHash !== priorNonce && await probeButton.isEnabled() && (await t.api({ type: 'settings' })).result.agentModelProbe.state === 'passed'
      }, 'fresh normal model A nonce receipt and completed UI save barrier', 60000)
      await t.s.click(settings.getByRole('button', { name: /^(关闭|Close)$/u, exact: true }).first(), 'return to actual conversation')
      await settings.waitFor({ state: 'hidden' })
      a = await createSession(t)
      const inherited = await choose(t, a.id, '')
      assert.equal(inherited.effectiveModel.source, 'settings'); assert.match(inherited.effectiveModel.label, /UX normal model A/u)
      const defaultLabelStarted = Date.now(), defaultLabelBefore = await button(composer(t), /^(会话模型|Chat model)$/u).innerText()
      await waitFor(async () => /UX normal model A/u.test(await button(composer(t), /^(会话模型|Chat model)$/u).innerText()), 'actual rendered inherited normal model A label', 12000)
      const defaultLabelReadiness = { before: defaultLabelBefore, after: await button(composer(t), /^(会话模型|Chat model)$/u).innerText(), elapsedMs: Date.now() - defaultLabelStarted, deadlineMs: 12000 }
      assert.match(await button(composer(t), /^(会话模型|Chat model)$/u).innerText(), /UX normal model A/u)
      b = await createSession(t); await choose(t, b.id, cfg.b.modelConfigId)
      const priorBNonce = probes(t, [cfg.b.modelConfigId])[0]?.nonceHash
      await t.s.click(button(p, /^(测试此模型工具能力|Test this model’s tools)$/u), 'run exact chat-selected normal model B nonce tool test')
      await waitFor(async () => {
        const proof = probes(t, [cfg.b.modelConfigId])[0]
        return proof?.status === 'passed' && proof.nonceHash !== priorBNonce && (await ready(t, b.id)).model.state === 'ready'
      }, 'fresh normal model B actual nonce/tool receipt', 60000)
      const proof = probes(t, [cfg.a.modelConfigId, cfg.b.modelConfigId])
      proof.forEach((value, index) => { assert.equal(value.status, 'passed'); assert.equal(value.modelId, index === 0 ? cfg.a.upstreamModel : cfg.b.upstreamModel); assert.equal(value.toolCallCount, 1); assert.equal(value.returnedNonceVerified, true); assert.notEqual(value.nonceHash, value.returnNonceHash) })
      assert.notEqual(proof[0].providerId, proof[1].providerId); assert.notEqual(proof[0].configurationFingerprint, proof[1].configurationFingerprint)
      const fixtureProof = t.fixture.evidence.filter(request => Object.values(models).includes(request.model) && request.capabilityReplySource === 'tool_receipt')
      for (const upstream of Object.values(models)) assert(fixtureProof.some(request => request.model === upstream && request.capabilityToolReceipts.length === 1 && request.emittedReturnNonceHash === request.capabilityToolReceipts[0].returnNonceHash))
      await t.capture('normal-models-two-actual-nonce-probes')
      prepared.proofs = { status: 'Passed', configuration: cfg, probes: proof, actualMain: actual, actualDefault: inherited.effectiveModel, defaultLabelReadiness, fixtureProbeRequests: fixtureProof }
      return { ...prepared.proofs, scope: 'two-model-nonce-tools-only', concurrentInputs: 'Unrun', boundary: prepared.boundary }
    })
    assert.equal(prepared.proofs.status, 'Passed', 'Both actual nonce/tool proofs must execute in this run')
    if (proofsOnly) {
      prepared.status = 'Passed'
      const result = { status: 'Passed', scope, proofsOnly: true, configuration: cfg, proofs: prepared.proofs, concurrentInputs: prepared.concurrentInputs, requests: prepared.requests,
        originalInputSubmissions: 0, queuedInputSubmissions: 0, unknownOriginalInputsReplayed: 0, boundary: prepared.boundary }
      fs.writeFileSync(path.join(t.output, `normal-dual-model-proofs-only-${suffix}.json`), JSON.stringify(result, null, 2), { flag: 'wx' })
      return result
    }
    await t.check('C04-D03-normal-two-models-concurrent-chats-next-input-freeze-and-isolation', async () => {
      const before = await t.s.snapshot(), start = prepared.requests.length
      await select(t, a.id); aTurn = await send(t, a.id, `UX_CONTROL_HOLD ${aHold.token} Keep the accepted A input on model A.`)
      await waitFor(() => aHold.entered, 'model A accepted through its normal provider transport')
      await select(t, b.id); bTurn = await send(t, b.id, `UX_CONTROL_HOLD ${bHold.token} Keep B running on model B during the A change.`)
      await waitFor(() => bHold.entered, 'model B runs concurrently through its separate normal provider transport')
      const originalA = operation(t, aTurn), originalB = operation(t, bTurn)
      assert.equal(originalA.phase, 'running'); assert.equal(originalB.phase, 'running')
      assert.equal(originalA.modelConfigId, cfg.a.modelConfigId); assert.equal(originalB.modelConfigId, cfg.b.modelConfigId)
      assert.notEqual(originalA.runtimeSessionId, originalB.runtimeSessionId); assert.notEqual(originalA.runtimeKey, originalB.runtimeKey)
      await select(t, a.id); await choose(t, a.id, cfg.b.modelConfigId)
      assert.equal(operation(t, aTurn).modelConfigId, cfg.a.modelConfigId)
      assert.equal(operation(t, aTurn).configurationFingerprint, originalA.configurationFingerprint)
      assert.equal(operation(t, bTurn).phase, 'running'); assert.equal((await session(t, b.id)).value.modelId, cfg.b.modelConfigId)
      assert.equal(bHold.requests.length, 1)
      nextTurn = await send(t, a.id, `UX_CONTROL_HOLD ${nextHold.token} The next A input must use model B.`, true)
      const queued = operation(t, nextTurn)
      assert.equal(queued.phase, 'queued'); assert.equal(queued.modelConfigId, cfg.b.modelConfigId); assert.equal(queued.configurationFingerprint, originalB.configurationFingerprint)
      await t.capture('normal-models-a-next-input-b-still-running')
      aHold.release(); await waitFor(() => operation(t, aTurn).phase === 'completed', 'the original model A input completes once', 60000)
      await waitFor(() => nextHold.entered, 'the queued next A input reaches model B', 60000)
      assert.equal(operation(t, bTurn).phase, 'running'); assert.equal(bHold.requests.length, 1)
      nextHold.release(); await waitFor(() => operation(t, nextTurn).phase === 'completed', 'the next A input completes on model B', 60000)
      assert.equal(operation(t, bTurn).phase, 'running')
      bHold.release(); await waitFor(() => operation(t, bTurn).phase === 'completed', 'B completes its untouched original input', 60000)
      const transport = prepared.requests.slice(start)
      for (const [hold, side] of [[aHold, 'a'], [bHold, 'b'], [nextHold, 'b']]) { const matching = transport.filter(request => request.userMarker === hold.token); assert.equal(matching.length, 1); assert.equal(matching[0].side, side); assert.equal(matching[0].upstreamModel, models[side]); assert.equal(matching[0].statusCode, 200); assert.equal(hold.requests.length, 1) }
      const aEvents = await events(t, a.id), bEvents = await events(t, b.id)
      assert(aEvents.every(event => event.turnId !== bTurn)); assert(bEvents.every(event => ![aTurn, nextTurn].includes(event.turnId)))
      const after = await t.s.snapshot()
      for (const [id, turns, currentEvents] of [[a.id, [aTurn, nextTurn], aEvents], [b.id, [bTurn], bEvents]]) for (const turn of turns) {
        const messages = after.sessions.find(item => item.id === id).value.messages
        assert.equal(messages.filter(message => message.role === 'user' && message.turnId === turn).length, 1)
        const answers = messages.filter(message => message.role === 'assistant' && message.turnId === turn)
        assert.equal(answers.length, 1); assert(answers[0].text)
        assert.equal(currentEvents.filter(event => event.type === 'assistant_text' && event.messageId === answers[0].id && event.final).length, 1)
      }
      assert.equal(after.tasks.length, before.tasks.length); assert.equal(after.work.length, before.work.length)
      const fact = stored(t, identity.projectId), ids = [aTurn, bTurn, nextTurn]
      for (const id of ids) assert(fact.receipts.some(receipt => receipt.operationId === id && receipt.result.accepted))
      const result = { boundary: prepared.boundary, configuration: cfg, sessionA: a.id, sessionB: b.id, originalATurn: aTurn, originalBTurn: bTurn, nextATurn: nextTurn, originalA, originalB, queued, operations: fact.operations.filter(value => ids.includes(value.id)), receipts: fact.receipts.filter(value => ids.includes(value.operationId)), transport, aEvents, bEvents, paidProviderRequests: 0, mediaRequests: 0 }
      prepared.status = 'Passed'; prepared.concurrentInputs = { status: 'Passed', sessionA: a.id, sessionB: b.id, originalATurn: aTurn, originalBTurn: bTurn, nextATurn: nextTurn }
      fs.writeFileSync(path.join(t.output, 'normal-dual-model-production-state.json'), JSON.stringify({ ...result, scope, proofsOnly: false }, null, 2)); return { ...result, scope, proofsOnly: false }
    })
    return { status: 'Passed', scope, proofsOnly: false, configuration: cfg, proofs: prepared.proofs, concurrentInputs: prepared.concurrentInputs, requests: prepared.requests, boundary: prepared.boundary }
  } catch (error) {
    prepared.status = 'Failed'; prepared.error = String(error.stack ?? error); throw error
  } finally {
    for (const { item } of held.values()) item.release()
    if (!proofsOnly) t.configure({ controlHold: undefined })
    await select(t, identity.sessionId).catch(() => undefined); t.save()
    const transportFile = proofsOnly ? `normal-dual-model-proofs-only-transport-${suffix}.json` : 'normal-dual-model-transport.json'
    fs.writeFileSync(path.join(t.output, transportFile), JSON.stringify({ status: prepared.status, scope, proofsOnly, proofs: prepared.proofs, concurrentInputs: prepared.concurrentInputs, configuration: cfg, requests: prepared.requests, boundary: prepared.boundary }, null, 2), proofsOnly ? { flag: 'wx' } : undefined)
  }
}

module.exports = { prepare, run, verifyPriorProofInvalidation }
