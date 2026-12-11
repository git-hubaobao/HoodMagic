'use strict'

// The parent owns the existing isolated packaged App and local model. One
// genuine approval IPC is allowed to race a real Renderer reload. Original
// journal writes are preserved. Non-pausing logpoints observe the loaded
// production bundle; they never replace public APIs, arguments or responses.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const journalKey = 'creative-tool-approval-attempts-v1'
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const requestBox = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const readSession = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)
const readGates = async (t, projectId) => (await t.api({ type: 'effectGates', projectId, includeResolved: true })).result

function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  for (const [base, target] of [[evidenceRoot, output], [path.join(root, 'tmp/creative-runtime'), profile]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only the already-owned isolated profile and task evidence.')
  }
  return { output, profile, checkpoint: path.join(output, 'verdict-reload-original-checkpoint.jsonl'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}
function append(t, state, stage, extra = {}) {
  Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report.r2VerdictReload = state; t.save()
}
function load(t) {
  const f = locations(t), records = fs.readFileSync(f.checkpoint, 'utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(records.length, 'An empty reserved attempt also forbids a replacement submission.')
  const state = JSON.parse(records.at(-1)); assert.equal(state.profile, f.profile)
  return state
}
function facts(t, state) {
  const database = locations(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const rows = name => db.prepare(`SELECT * FROM creative_${name} WHERE project_id=? ORDER BY id`).all(state.projectId).map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const documents = rows('document'), allOperations = rows('operation')
    const unknowns = allOperations.filter(row => ['unknown', 'reconciliation_required'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
    const gateRows = allOperations.filter(row => row.value.kind === 'effect_reconciliation_gate')
    const events = db.prepare('SELECT sequence,session_id,operation_id,type,data_json,created_at FROM creative_events WHERE project_id=? ORDER BY sequence').all(state.projectId).map(row => ({ ...row, data: JSON.parse(row.data_json) }))
    const ownerOperations = allOperations.filter(row => state.sessionId && (row.value.sessionId === state.sessionId || row.value.scope?.sessionId === state.sessionId))
    const ids = new Set([...ownerOperations.map(row => row.id), ...events.filter(row => row.session_id === state.sessionId).map(row => row.operation_id)])
    if (state.originalResolution) ids.add(state.originalResolution.operationId)
    const receipts = db.prepare('SELECT operation_id,fingerprint,result_json,created_at FROM creative_receipts ORDER BY operation_id').all().filter(row => ids.has(row.operation_id)).map(row => ({ ...row, result: JSON.parse(row.result_json) }))
    db.exec('COMMIT')
    return { database, documents, unknowns, gateRows, ownerOperations, events: events.filter(row => row.session_id === state.sessionId), receipts }
  } finally { db.close() }
}
async function observe(t, state) {
  return { facts: facts(t, state), gates: await readGates(t, state.projectId), ...(state.sessionId ? {
    session: await readSession(t, state.sessionId), readiness: (await t.api({ type: 'readiness', sessionId: state.sessionId })).result,
    approvals: (await t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result,
  } : {}) }
}
function protectedFacts(state, after) {
  const before = state.baseline
  assert.deepEqual(after.facts.unknowns, before.facts.unknowns, 'Every existing unknown operation remains unchanged; none is replaced or cleared.')
  assert.deepEqual(after.facts.gateRows, before.facts.gateRows, 'Automatic verdict reading cannot acknowledge a real unknown gate.')
  assert.deepEqual(after.gates, before.gates, 'Public real unknown gates remain unchanged.')
  const priorIds = new Set(before.facts.documents.map(row => row.id))
  assert.deepEqual(after.facts.documents.filter(row => priorIds.has(row.id)), before.facts.documents, 'All old native documents and revisions remain unchanged.')
}
function objective(body) {
  const text = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part?.text ?? '').join('\n') : ''
  for (const message of [...(body.messages ?? body.input ?? [])].reverse()) if (message.role === 'user') {
    for (const line of text(message.content).split(/\r?\n/u).reverse()) if (line.startsWith('{"fullManifest":')) return JSON.parse(line).context?.admission?.executionObjective?.text
  }
  return undefined
}
async function inspect(t) {
  const state = load(t), result = { status: 'Passed', scope: 'read-only-same-original-verdict-reload-observation', originalStatus: state.status, originalStage: state.stage,
    checkpoint: locations(t).checkpoint, originalResolution: state.originalResolution ?? null, observation: await observe(t, state),
    boundary: 'Public owning-App reads and read-only isolated-profile SQLite only. No Send, approval, journal change, reload, model route, retry, Stop, SDK, new identity or gate acknowledgement. This observation does not upgrade the original acceptance status.' }
  const file = path.join(locations(t).output, `verdict-reload-readonly-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  return { ...result, file }
}
async function chooseModel(t, state) {
  if ((await readSession(t, state.sessionId)).value.modelId !== state.modelConfigId) {
    await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose the existing ordinary authorized local model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(state.modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${state.modelConfigId}"]`), 'select this same existing model configuration')
    await t.s.page.keyboard.press('Escape')
  }
  await waitFor(async () => (await readSession(t, state.sessionId)).value.modelId === state.modelConfigId && (await t.api({ type: 'readiness', sessionId: state.sessionId })).result.effectiveModel?.modelConfigId === state.modelConfigId, 'same existing model choice is saved')
}
async function prepare(t) {
  const f = locations(t)
  if (fs.existsSync(f.checkpoint)) return inspect(t)
  assert(t.dualModel?.status === 'Passed' && t.dualModel.configuration?.a?.modelConfigId && typeof t.ux?.selectCalls === 'function', 'Reuse the existing authorized ordinary local deterministic model.')
  assert.equal((await t.api({ type: 'settings' })).result.settings.reviewPolicy, 'manual', 'Use the existing Settings UI to choose manual review before preparation; this helper does not alter policy or other reviews.')
  const identity = t.identity ?? t.report.identity, nonce = randomUUID().replaceAll('-', '')
  const state = { schemaVersion: 1, status: 'Unrun', profile: f.profile, packageIdentity: clone(t.report.packageIdentity), scriptSha256: sha(fs.readFileSync(__filename)),
    projectId: identity.projectId, anchorSessionId: identity.sessionId, modelConfigId: t.dualModel.configuration.a.modelConfigId,
    marker: 'R2_VERDICT_RELOAD_' + nonce, documentTitle: 'Original verdict reload document ' + nonce,
    documentText: 'One actual native editable document from the original approved live call. Renderer reload must read the same immutable human verdict without approving again. ' + nonce,
    logs: [], wire: [], emitted: [], consumed: [], writeCount: 0,
    boundary: 'Actual packaged P/Main/preload/SQLite/official runtime with existing deterministic loopback model. One independent visible New chat, one original Send, one genuine Approve, real Renderer reload and automatic exact-original verdict read. Native document and unchanged old unknown gates checked separately. No API/bridge/DTO/result replacement, private handler, new provider, paid inference, media, OAuth, upload, replacement original, extra approval or gate release.' }
  state.goal = state.marker + ' Create one editable native project document named “' + state.documentTitle + '” with the provided text and verify its original result. Text: ' + state.documentText + ' Do not create any other work, delegate, generate media or upload.'
  fs.closeSync(fs.openSync(f.checkpoint, 'wx')); append(t, state, 'reserved-before-any-input-or-control')
  state.baseline = await observe(t, state); append(t, state, 'protected-native-documents-and-real-unknowns-recorded')
  const { createRuntimeDiscoveryFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-runtime-discovery-fixture.mjs')).href)
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const driver = { state, prior: t.ux.selectCalls, discovery: createRuntimeDiscoveryFixture(), pending: null, done: false }
  driver.router = async context => {
    if (!Array.isArray(context.body.tools) || !context.body.tools.length || objective(context.body) !== state.goal) return driver.prior(context)
    const file = path.join(f.output, `verdict-reload-original-model-${context.requestIndex}.json`)
    fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
    state.wire.push({ requestIndex: context.requestIndex, file, sha256: sha(context.body), model: context.body.model }); append(t, state, 'actual-original-model-request-recorded')
    if (driver.pending) {
      const receipt = creativeScenarioReplies(context.body).get(driver.pending.id)
      assert(receipt && !receipt.error && !receipt.isError && !receipt.code, 'Consume the same original native tool receipt; never repeat its write.')
      assert.equal(receipt.tool, 'project_document'); assert.equal(receipt.phase ?? receipt.state, 'completed')
      state.consumed.push({ callId: driver.pending.id, requestIndex: context.requestIndex, receipt: clone(receipt) }); driver.pending = null; driver.done = true
      append(t, state, 'same-original-native-call-receipt-consumed-after-human-verdict'); return []
    }
    if (driver.done) return []
    const discovery = driver.discovery(context.body, context.call, 'project_document')
    if (discovery) { state.emitted.push({ kind: 'read-only-discovery', callId: discovery.id, tool: discovery.function.name, arguments: discovery.function.arguments }); append(t, state, 'real-native-directory-and-schema-loading'); return [discovery] }
    const schema = context.body.tools.find(row => row.function?.name === 'project_document')?.function?.parameters, input = schema?.properties?.input
    assert(input && input.required.includes('expectedRevision') && input.required.includes('title') && input.required.includes('text') && input.additionalProperties === false)
    assert.equal(input.properties.expectedRevision.minimum, 0); assert.equal(state.writeCount, 0)
    state.completeSchema = clone(schema); state.completeSchemaSha256 = sha(schema)
    const args = { title: state.documentTitle, text: state.documentText, expectedRevision: 0 }, call = context.call('project_document', args)
    call.function.arguments = JSON.stringify({ input: args }); driver.pending = call; state.nativeCall = { callId: call.id, tool: call.function.name, arguments: clone(args) }; state.writeCount++
    state.emitted.push({ kind: 'one-original-native-write', ...state.nativeCall }); append(t, state, 'before-one-original-native-tool-call'); return [call]
  }
  t.r2VerdictReloadDriver = driver; t.ux.selectCalls = driver.router
  try {
    await ui.selectConversation(t, state.anchorSessionId)
    const ids = new Set((await t.s.snapshot()).sessions.map(row => row.id))
    append(t, state, 'before-one-visible-new-chat', { newChatAttempted: true })
    await t.s.click(button(t.s.page, /^(新会话|New chat)$/u).first(), 'create this one independent original-verdict conversation')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !ids.has(row.id) && row.projectId === state.projectId && row.value.role === 'primary'), 'one independent original-verdict conversation')
    state.sessionId = session.id; append(t, state, 'new-independent-session-identity-recorded'); await chooseModel(t, state)
    append(t, state, 'before-one-visible-original-send', { sendAttempted: true })
    await requestBox(t).fill(state.goal); await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send the one exact original-verdict goal')
    const message = await waitFor(async () => (await readSession(t, state.sessionId)).value.messages.find(row => row.role === 'user' && row.text === state.goal), 'same original user input admission', 20000)
    state.inputMessageId = message.id; state.turnId = message.turnId; append(t, state, 'original-admission-identity-recorded')
    const pending = await waitFor(async () => (await t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result.find(row => row.status === 'pending'), 'same original live native invocation awaits real review', 60000)
    assert.equal(pending.turnId, state.turnId); assert.equal(pending.toolName, 'project_document'); assert.equal(state.writeCount, 1)
    state.approval = pending; state.pendingObservation = await observe(t, state)
    const row = state.pendingObservation.facts.ownerOperations.find(row => row.id === pending.id)
    assert(row?.value.kind === 'tool_approval' && row.value.status === 'pending' && row.value.scope?.operationId)
    state.nativeScope = clone(row.value.scope); assert.equal(row.value.turnId, state.turnId)
    assert(!state.pendingObservation.facts.documents.some(row => row.value.title === state.documentTitle))
    protectedFacts(state, state.pendingObservation)
    await t.s.page.locator(`.creative-tool-approval[data-approval-id="${pending.id}"][data-approval-status="pending"]`).waitFor()
    await t.capture('r2-verdict-reload-01-same-live-original-awaiting-one-review')
    append(t, state, 'same-original-native-review-ready', { preparationStatus: 'Passed' })
    return { status: 'Passed', scope: 'actual-original-live-review-preparation-only', scenarioStatus: 'Unrun', sessionId: state.sessionId, turnId: state.turnId, approval: pending, nativeCall: state.nativeCall, next: 'verify(t) installs only passive original-call observations and reloads after the one genuine approval journal save.' }
  } catch (error) {
    append(t, state, 'original-preparation-failed-preserved', { status: 'Failed', error: String(error.stack ?? error) })
    if (t.ux.selectCalls === driver.router) t.ux.selectCalls = driver.prior
    throw error
  }
}

// This function is serialized into the actual Renderer. Every setItem invokes
// the real original first, unchanged. Only the exact newly-owned approval may
// schedule one microtask reload; the reload observer never schedules another.
function installJournalObserver({ key, marker, projectId, sessionId, approvalId, allowReload }) {
  const originalSet = Storage.prototype.setItem, originalGet = Storage.prototype.getItem
  const matching = value => {
    try { return JSON.parse(value ?? '[]').find(row => row.original?.projectId === projectId && row.original?.sessionId === sessionId && row.original?.approvalId === approvalId) ?? null } catch { return null }
  }
  const emit = (kind, value) => console.debug(marker, JSON.stringify({ kind, value, at: Date.now(), href: location.href, boot: allowReload ? 'original-renderer' : 'reloaded-renderer' }))
  const initial = matching(originalGet.call(localStorage, key)); emit('journal-observer-boot', initial)
  let scheduled = false
  const wrapper = function (storedKey, storedValue) {
    const before = this === localStorage && storedKey === key ? matching(originalGet.call(this, key)) : null
    const result = Reflect.apply(originalSet, this, arguments)
    if (this !== localStorage || storedKey !== key) return result
    const after = matching(originalGet.call(this, key))
    if (after) {
      emit('original-journal-save', after)
      if (allowReload && !scheduled && !initial && after.original.decision === 'approve') {
        scheduled = true
        queueMicrotask(() => { emit('before-real-renderer-reload', matching(originalGet.call(localStorage, key))); location.reload() })
      }
    } else if (before) {
      emit('original-journal-remove', before)
      if (Storage.prototype.setItem === wrapper) Storage.prototype.setItem = originalSet
    }
    return result
  }
  Object.defineProperties(wrapper, { verdictReloadObserver: { value: marker }, originalSetItem: { value: originalSet } })
  Storage.prototype.setItem = wrapper
  if (allowReload) addEventListener('beforeunload', () => emit('original-renderer-beforeunload', matching(originalGet.call(localStorage, key))), { once: true })
  return { originalJournalPresent: !!initial, installed: Storage.prototype.setItem === wrapper }
}

async function passiveBundleObserver(t, state) {
  const p = t.s.page, cdp = await p.context().newCDPSession(p), scripts = new Map(), breakpointIds = []
  const onScript = row => scripts.set(row.scriptId, row)
  const onConsole = event => {
    if (event.args?.[0]?.value !== state.marker || typeof event.args?.[1]?.value !== 'string') return
    const log = JSON.parse(event.args[1].value); state.logs.push({ ...log, cdpTimestamp: event.timestamp, executionContextId: event.executionContextId })
    if (log.kind === 'original-journal-save' && !state.originalResolution) state.originalResolution = clone(log.value.original)
    append(t, state, 'passive-actual-renderer-observation')
  }
  cdp.on('Debugger.scriptParsed', onScript); cdp.on('Runtime.consoleAPICalled', onConsole)
  const dispose = async () => {
    for (const breakpointId of breakpointIds) await cdp.send('Debugger.removeBreakpoint', { breakpointId }).catch(() => {})
    cdp.off('Debugger.scriptParsed', onScript); cdp.off('Runtime.consoleAPICalled', onConsole)
    await cdp.detach().catch(() => {})
    await p.evaluate(marker => {
      const candidate = Storage.prototype.setItem
      if (candidate.verdictReloadObserver === marker && typeof candidate.originalSetItem === 'function') Storage.prototype.setItem = candidate.originalSetItem
    }, state.marker).catch(() => {})
  }
  try {
    await cdp.send('Runtime.enable'); await cdp.send('Debugger.enable')
    let loaded
    for (const script of scripts.values()) {
      if (!/\/renderer\/assets\/[^/?]+\.js(?:$|\?)/u.test(script.url)) continue
      const { scriptSource } = await cdp.send('Debugger.getScriptSource', { scriptId: script.scriptId })
      const start = scriptSource.indexOf('function CreativeToolApprovalCard('), end = scriptSource.indexOf('\nfunction ', start + 1)
      if (start < 0) continue
      const component = scriptSource.slice(start, end < 0 ? undefined : end)
      if (!component.includes('readToolApprovalResolution')) continue
      loaded = { script, scriptSource, start, component }; break
    }
    if (!loaded) { await dispose(); return { status: 'Unrun', reason: 'The actual loaded production approval component could not be located without changing the bundle.' } }
    const { script, scriptSource, start, component } = loaded
    const resolve = /readCreativeToolApprovalReceipt\(await api\.creative\(([\w$]+)\),\s*\1\)/u.exec(component)
    const reread = /(?:const|let)\s+([\w$]+)\s*=\s*\(await api\.creative\(\{\s*type:\s*["']readToolApprovalResolution["'],\s*original:\s*([\w$]+)\s*\}\)\)\.result/u.exec(component)
    if (!resolve || !reread) { await dispose(); return { status: 'Unrun', reason: 'Actual compiled public resolve/read locals could not be identified for passive observation. No approval was clicked.' } }
    const resolveVar = resolve[1], resultVar = reread[1], identityVar = reread[2]
    const ackIndex = component.indexOf('journal.remove(' + resolveVar + ')', resolve.index), resultIndex = component.indexOf('if (' + resultVar + '?.state', reread.index)
    assert(ackIndex > resolve.index && resultIndex > reread.index)
    const points = [
      { kind: 'resolve-call', index: resolve.index, identity: resolveVar, value: resolveVar },
      { kind: 'old-resolve-acknowledgement', index: ackIndex, identity: resolveVar, value: resolveVar },
      { kind: 'automatic-original-read-call', index: reread.index, identity: identityVar, value: identityVar },
      { kind: 'automatic-original-read-result', index: resultIndex, identity: identityVar, value: `{original:${identityVar},result:${resultVar}}` },
    ]
    const manifest = { url: script.url, scriptId: script.scriptId, loadedScriptSha256: sha(scriptSource), actualApprovalComponentSha256: sha(component), points: [] }
    for (const point of points) {
      const absolute = start + point.index, lineNumber = scriptSource.slice(0, absolute).split('\n').length - 1
      const lineStart = scriptSource.lastIndexOf('\n', absolute - 1) + 1
      const condition = `(${point.identity}.approvalId === ${JSON.stringify(state.approval.id)}) && (console.debug(${JSON.stringify(state.marker)},JSON.stringify({kind:${JSON.stringify(point.kind)},value:${point.value},at:Date.now(),href:location.href})),false)`
      const result = await cdp.send('Debugger.setBreakpointByUrl', { url: script.url, lineNumber, columnNumber: 0, condition })
      assert(result.locations.length > 0, 'A passive logpoint must bind to the actual loaded production code before approval.')
      breakpointIds.push(result.breakpointId)
      manifest.points.push({ kind: point.kind, requestedLine: lineNumber + 1, line: scriptSource.slice(lineStart, scriptSource.indexOf('\n', absolute)), condition, actualLocations: result.locations })
    }
    const file = path.join(locations(t).output, `verdict-reload-actual-loaded-bundle-${Date.now()}.json`)
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2), { flag: 'wx' })
    state.bundleObserver = { status: 'Passed', file, ...manifest }; append(t, state, 'passive-logpoints-bound-to-actual-production-public-call-sites')
    return { status: 'Passed', dispose }
  } catch (error) { await dispose(); return { status: 'Unrun', reason: 'Passive loaded-bundle observation unavailable before approving: ' + String(error.stack ?? error) } }
}

async function verify(t) {
  const state = t.r2VerdictReloadDriver?.state ?? load(t), f = locations(t), p = t.s.page, driver = t.r2VerdictReloadDriver
  assert.equal(state.preparationStatus, 'Passed'); assert(!state.verifyAttempted, 'Preserve the one original reload race; never approve or resend a replacement.')
  assert(driver && driver.state.sessionId === state.sessionId && t.ux.selectCalls === driver.router, 'The same original live model router must still own this attempt.')
  append(t, state, 'before-one-original-reload-race', { verifyAttempted: true })
  let observer, result = { status: 'Unrun', scope: 'R06/P/automatic-exact-original-verdict-read-after-real-renderer-reload', sessionId: state.sessionId, turnId: state.turnId, approvalId: state.approval.id }
  try {
    await ui.selectConversation(t, state.sessionId)
    const pending = (await t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result
    assert.equal(pending.length, 1); assert.equal(pending[0].id, state.approval.id); assert.equal(pending[0].status, 'pending'); assert.equal(pending[0].revision, state.approval.revision)
    observer = await passiveBundleObserver(t, state)
    if (observer.status !== 'Passed') { result.reason = observer.reason; append(t, state, 'passive-observation-unavailable-no-approval-attempted', result); return result }
    const config = { key: journalKey, marker: state.marker, projectId: state.projectId, sessionId: state.sessionId, approvalId: state.approval.id }
    await p.addInitScript(installJournalObserver, { ...config, allowReload: false })
    const installed = await p.evaluate(installJournalObserver, { ...config, allowReload: true })
    assert(installed.installed && !installed.originalJournalPresent, 'The genuine original resolution must come from this real click, never journal seeding.')
    append(t, state, 'before-the-only-real-approve-click', { approveAttempted: true })
    const loaded = p.waitForEvent('domcontentloaded', { timeout: 20000 }).then(() => ({ reloaded: true }), error => ({ reloaded: false, rawError: String(error.stack ?? error) }))
    await t.s.click(button(p.locator(`.creative-tool-approval[data-approval-id="${state.approval.id}"]`), /^(批准此次操作|Approve action)$/u), 'approve this exact original live invocation once; preserve Main IPC and race the Renderer acknowledgement with real reload')
    const navigation = await loaded
    if (!navigation.reloaded) {
      result = { ...result, reason: 'The one genuine approval did not establish an actual Renderer reload within the bound. Its original identity is preserved; no second approval or reload is attempted.', rawNavigationFailure: navigation.rawError, originalResolution: state.originalResolution ?? null, observation: await observe(t, state), logs: clone(state.logs) }
      protectedFacts(state, result.observation); append(t, state, 'original-real-reload-not-established-preserved', result); return result
    }
    append(t, state, 'actual-renderer-reload-observed', { realReloadObserved: true })
    await ui.selectConversation(t, state.sessionId)
    let observed
    try {
      observed = await waitFor(async () => {
        const value = await observe(t, state), doc = value.facts.documents.find(row => row.value.title === state.documentTitle)
        const read = state.logs.find(log => log.kind === 'automatic-original-read-result' && log.value?.result?.state === 'applied')
        const removed = state.logs.find(log => log.kind === 'original-journal-remove' && log.boot === 'reloaded-renderer')
        return doc && value.readiness.run.state === 'completed' && value.readiness.run.turnId === state.turnId && read && removed && { value, doc, read, removed }
      }, 'actual automatic exact-original verdict read, same live native call and original turn complete without any second approval or Continue', 60000)
    } catch (error) {
      result = { ...result, reason: 'The one actual race did not establish every automatic recovery condition within its bound; the original is preserved and will not be retried.', rawWaitFailure: String(error.stack ?? error), observation: await observe(t, state), logs: clone(state.logs), originalResolution: state.originalResolution ?? null }
      protectedFacts(state, result.observation); append(t, state, 'original-race-unestablished-preserved-without-retry', result); return result
    }
    const original = state.originalResolution, resolves = state.logs.filter(log => log.kind === 'resolve-call'), reads = state.logs.filter(log => log.kind === 'automatic-original-read-call'), readResults = state.logs.filter(log => log.kind === 'automatic-original-read-result')
    const unload = state.logs.find(log => log.kind === 'original-renderer-beforeunload'), boot = state.logs.find(log => log.kind === 'journal-observer-boot' && log.boot === 'reloaded-renderer')
    assert(original && original.approvalId === state.approval.id && original.expectedRevision === state.approval.revision && original.decision === 'approve')
    assert.equal(resolves.length, 1, 'Only one real resolve dispatch is allowed, including across reload.')
    assert(reads.length >= 1 && unload?.value && boot?.value, 'The exact original journal must survive real old-Renderer unload and appear at new-Renderer boot.')
    const identity = value => { const { type: _type, ...rest } = value; return rest }
    assert.deepEqual(identity(resolves[0].value), original); assert.deepEqual(unload.value.original, original); assert.deepEqual(boot.value.original, original)
    for (const log of reads) assert.deepEqual(log.value, original, 'All reads use the full original operation/project/session/approval/revision/decision identity.')
    for (const log of readResults) assert.deepEqual(log.value.original, original)
    if (state.logs.some(log => log.kind === 'old-resolve-acknowledgement' || log.kind === 'original-journal-remove' && log.boot === 'original-renderer')) {
      result = { ...result, reason: 'The real old Renderer acknowledged its resolution before reload; response loss was not established. The successful original native operation is preserved.', observation: observed.value, originalResolution: original, logs: clone(state.logs) }
      protectedFacts(state, observed.value); append(t, state, 'old-renderer-ack-race-not-hit-preserved', result); return result
    }
    const receipt = observed.value.facts.receipts.find(row => row.operation_id === original.operationId), verdicts = observed.value.facts.events.filter(row => row.type === 'tool_approval_resolved')
    assert(receipt && receipt.result.id === original.approvalId && receipt.result.status === 'approved' && receipt.result.revision === original.expectedRevision + 1)
    assert.equal(verdicts.length, 1); assert.equal(verdicts[0].operation_id, original.operationId); assert.equal(verdicts[0].data.approvalId, original.approvalId)
    assert.deepEqual(observed.read.value.result.receipt, receipt.result, 'Automatic read must return the exact production immutable original verdict.')
    assert.equal(state.writeCount, 1); assert.equal(state.consumed.length, 1); assert.equal(state.consumed[0].callId, state.nativeCall.callId)
    const approval = observed.value.facts.ownerOperations.find(row => row.id === state.approval.id)
    assert.deepEqual(approval.value.scope, state.nativeScope, 'The same original live tool scope resumes without replacement identity.')
    assert.equal(observed.doc.revision, 1); assert.equal(observed.doc.value.text, state.documentText)
    const newDocuments = observed.value.facts.documents.filter(row => !state.baseline.facts.documents.some(old => old.id === row.id))
    assert.equal(newDocuments.length, 1); assert.equal(newDocuments[0].id, observed.doc.id)
    const saves = observed.value.facts.events.filter(row => row.type === 'document_saved')
    assert.equal(saves.length, 1); assert.equal(saves[0].operation_id, state.nativeScope.operationId)
    const journal = await p.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]'), journalKey)
    assert(!journal.some(row => row.original?.operationId === original.operationId))
    protectedFacts(state, observed.value)
    await t.capture('r2-verdict-reload-02-automatic-original-read-and-one-native-result')
    result = { ...result, status: 'Passed', originalResolution: original, nativeCall: state.nativeCall, nativeScope: state.nativeScope, originalHumanVerdictReceipt: receipt, verdictEvents: verdicts,
      actualResolveDispatchCount: resolves.length, actualAutomaticReadCount: reads.length, sameOriginalNativeToolReceipt: state.consumed[0], document: observed.doc,
      logs: clone(state.logs), observation: observed.value, noContinueOrReadButtonClicked: true, unknownGatesUnchanged: true, bundleObserver: state.bundleObserver,
      boundary: state.boundary + ' The logpoints are only passive Renderer call observations; actual Main commit, exact receipt identity, live scope and native save are independently verified in the owning production SQLite. Real autonomous model and media supplier remain Unrun.' }
    append(t, state, 'same-original-verdict-automatically-read-and-live-native-call-completed', { ...result, finishedAt: new Date().toISOString() }); return result
  } catch (error) {
    result = { ...result, status: 'Failed', error: String(error.stack ?? error), originalResolution: state.originalResolution ?? null, logs: clone(state.logs), observation: await observe(t, state).catch(cause => ({ readError: String(cause) })) }
    append(t, state, 'original-verdict-reload-failure-preserved', result); throw error
  } finally {
    if (observer?.dispose) await observer.dispose()
    if (t.ux.selectCalls === driver.router) t.ux.selectCalls = driver.prior
    const file = path.join(f.output, `verdict-reload-original-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  }
}
async function run(t) {
  if (fs.existsSync(locations(t).checkpoint)) return inspect(t)
  const prepared = await prepare(t)
  return prepared.status === 'Passed' && prepared.scenarioStatus === 'Unrun' ? verify(t) : prepared
}

module.exports = { prepare, verify, inspect, run }
