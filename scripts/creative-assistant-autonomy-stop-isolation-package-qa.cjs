'use strict'

// The parent owns the running packaged App and persistent browser/Node session.
// Admit each input once through visible controls. An existing checkpoint is
// inspect-only; releasing a hold returns its existing response, never a retry.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const requestBox = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const session = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)
const readiness = async (t, id) => (await t.api({ type: 'readiness', sessionId: id })).result
const queue = async (t, id) => (await t.api({ type: 'inputQueue', sessionId: id, includeWithdrawn: true })).result

function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  for (const [base, target] of [[evidenceRoot, output], [path.join(root, 'tmp/creative-runtime'), profile]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only this task-owned profile and execution evidence directory.')
  }
  return { output, profile, checkpoint: path.join(output, 'stop-isolation-original-checkpoint.jsonl'), secondCheckpoint: path.join(output, 'stop-isolation-second-original-checkpoint.jsonl'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}

const checkpointFor = (t, state) => state.independentSecond ? locations(t).secondCheckpoint : locations(t).checkpoint

function append(t, state, stage, details = {}) {
  Object.assign(state, details, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(checkpointFor(t, state), JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report[state.independentSecond ? 'r2StopIsolationSecond' : 'r2StopIsolation'] = state; t.save()
}

function facts(t, state) {
  const database = locations(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000')
    const owners = new Set([state.sessionA, state.sessionB].filter(Boolean))
    const projectOperations = db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=? ORDER BY id').all(state.projectId)
      .map(row => ({ id: row.id, revision: row.revision, value: JSON.parse(row.value_json) }))
    const operations = projectOperations.filter(row => owners.has(row.value.sessionId) || owners.has(row.value.scope?.sessionId))
    const unknownOperations = projectOperations.filter(row => ['reconciliation_required', 'unknown'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
      .map(row => ({ id: row.id, revision: row.revision, sha256: sha(row.value) }))
    const unknownOwners = new Set(projectOperations.filter(row => unknownOperations.some(unknown => unknown.id === row.id)).map(row => row.value.sessionId ?? row.value.scope?.sessionId).filter(Boolean))
    const protectedUnknownSessions = db.prepare('SELECT id,revision,value_json FROM creative_session WHERE project_id=? ORDER BY id').all(state.projectId)
      .filter(row => unknownOwners.has(row.id) && !owners.has(row.id)).map(row => ({ id: row.id, revision: row.revision, valueSha256: sha(JSON.parse(row.value_json)) }))
    const events = db.prepare('SELECT sequence,session_id,operation_id,type,data_json FROM creative_events WHERE project_id=? ORDER BY sequence').all(state.projectId)
      .map(row => ({ sequence: row.sequence, sessionId: row.session_id, operationId: row.operation_id, type: row.type, data: JSON.parse(row.data_json) }))
      .filter(row => owners.has(row.sessionId) || row.type === 'document_saved' && row.data.documentId === state.documentId)
    const ids = new Set([...operations.map(row => row.id), ...events.filter(row => row.type === 'document_saved' && row.data.documentId === state.documentId).map(row => row.operationId)])
    const receipts = db.prepare('SELECT operation_id,fingerprint,result_json,created_at FROM creative_receipts ORDER BY operation_id').all()
      .filter(row => ids.has(row.operation_id)).map(row => ({ operationId: row.operation_id, fingerprint: row.fingerprint, result: JSON.parse(row.result_json), createdAt: row.created_at }))
    const document = db.prepare('SELECT * FROM creative_document WHERE id=?').get(state.documentId)
    return { database, operations, receipts, events, document: document ? { ...document, value: JSON.parse(document.value_json) } : null, unknownOperations, protectedUnknownSessions }
  } finally { db.close() }
}

// Historical markers inside the context cannot route a new admission. Use only
// the latest Main fullManifest executionObjective, and never hold compaction.
function objective(body, userText) {
  const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('\n') : ''
  const messages = Array.isArray(body?.messages) ? body.messages : Array.isArray(body?.input) ? body.input : undefined
  const contents = messages ? [...messages].reverse().filter(row => row.role === 'user').map(row => text(row.content)) : [text(userText)]
  for (const content of contents) for (const line of content.split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const result = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof result, 'string', 'Route only the current Main execution objective.')
    return result
  }
  return undefined
}

const inputOperation = (value, id) => value.operations.find(row => row.id === id)
const statuses = (value, id, phase) => value.events.filter(row => row.type === 'conversation_projection' && row.operationId === id && row.data.turnId === id && row.data.type === 'status' && row.data.state === phase)
const finalTexts = (value, id) => value.events.filter(row => row.type === 'conversation_projection' && row.operationId === id && row.data.turnId === id && row.data.type === 'assistant_text' && row.data.final === true && typeof row.data.text === 'string' && row.data.text.trim())
function persistedModel(operation) {
  const value = operation?.value ?? {}, frozen = value.frozenInput ?? {}, envelope = value.contextEnvelope ?? {}
  return { modelConfigId: frozen.modelConfigId ?? null, configurationFingerprint: frozen.configurationFingerprint ?? null,
    settingsModelId: frozen.settings?.modelId ?? null, nativeModelBinding: frozen.nativeModelBinding ?? null,
    admission: envelope.admission?.model ?? null, dispatch: envelope.dispatch ? {
      runtimeKey: envelope.dispatch.runtimeKey, runtimeSessionId: envelope.dispatch.runtimeSessionId,
      revalidatedModelFingerprint: envelope.dispatch.revalidatedModelFingerprint } : null }
}
const identity = operation => ({ ...Object.fromEntries(['sessionId', 'inputId', 'runtimeSessionId', 'runtimeKey'].map(key => [key, operation.value[key] ?? null])),
  modelConfigId: persistedModel(operation).modelConfigId, configurationFingerprint: persistedModel(operation).configurationFingerprint })

async function observe(t, state) {
  const transportRequests = (t.dualModel?.requests ?? []).filter(row => Object.values(state.tokens).includes(row.userMarker)).map(clone)
  const requestHashes = new Set(transportRequests.map(row => row.bodySha256))
  return { facts: facts(t, state),
    sessionA: await session(t, state.sessionA), readinessA: await readiness(t, state.sessionA), queueA: await queue(t, state.sessionA),
    ...(state.sessionB ? { sessionB: await session(t, state.sessionB), readinessB: await readiness(t, state.sessionB), queueB: await queue(t, state.sessionB) } : {}),
    gates: (await t.api({ type: 'effectGates', projectId: state.projectId, includeResolved: true })).result,
    fixtureRequests: t.fixture.evidence.filter(row => state.wire.some(wire => wire.requestIndex === row.requestIndex) || requestHashes.has(row.requestSha256)).map(clone), transportRequests }
}

function existing(t, { second = false } = {}) {
  const files = locations(t), checkpoint = second ? files.secondCheckpoint : files.checkpoint, { profile } = files
  assert(fs.existsSync(checkpoint), 'Inspect only the existing original attempt.')
  const lines = fs.readFileSync(checkpoint, 'utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(lines.length, 'An empty reserved checkpoint also forbids any replacement submission.')
  const state = JSON.parse(lines.at(-1)); assert.equal(state.profile, profile)
  return { state, checkpoint, checkpointSha256: createHash('sha256').update(fs.readFileSync(checkpoint)).digest('hex') }
}

function saveReadOnly(t, source, label, result) {
  assert.equal(createHash('sha256').update(fs.readFileSync(source.checkpoint)).digest('hex'), source.checkpointSha256, 'Read-only audit must not rewrite the original checkpoint.')
  const file = path.join(locations(t).output, `stop-isolation-${label}-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify({ ...result, originalCheckpoint: source.checkpoint, originalCheckpointSha256: source.checkpointSha256 }, null, 2), { flag: 'wx' })
  return { ...result, file, originalCheckpoint: source.checkpoint, originalCheckpointSha256: source.checkpointSha256 }
}

function summarizeOriginals(state, observed) {
  return ['a', 'b', 'queued'].map(kind => {
    const input = state.inputs[kind], operation = input && inputOperation(observed.facts, input.turnId), owner = kind === 'b' ? observed.sessionB : observed.sessionA
    return { kind, input: input ?? null, operation: operation ?? null, phase: operation?.value.phase ?? null, model: persistedModel(operation),
      userMessages: owner?.value.messages.filter(row => row.role === 'user' && row.turnId === input?.turnId) ?? [],
      assistantMessages: owner?.value.messages.filter(row => row.role === 'assistant' && row.turnId === input?.turnId) ?? [],
      admissionEvents: observed.facts.events.filter(row => row.type === 'input_queued' && row.operationId === input?.turnId),
      runningEvents: operation ? statuses(observed.facts, input.turnId, 'running') : [], finalTexts: operation ? finalTexts(observed.facts, input.turnId) : [],
      fixtureRequests: observed.transportRequests.filter(row => row.userMarker === state.tokens[kind]),
      unknown: operation?.value.phase === 'reconciliation_required' || observed.facts.unknownOperations.some(row => row.id === input?.turnId) }
  })
}

async function inspect(t, { second = false } = {}) {
  const source = existing(t, { second }), { state } = source, observation = await observe(t, state)
  const result = { status: 'Passed', scope: 'read-only-original-stop-isolation-observation', originalAttemptStatus: state.status,
    originalError: state.error ?? null, originalInputs: clone(state.inputs), originals: summarizeOriginals(state, observation), observation,
    actualStopAttempted: state.stopAttempted === true, stopScenario: state.result?.status ?? 'Unrun',
    boundary: 'Owning-App public reads and read-only task-profile SQLite only. No visible control, model request, hold release, SDK, Stop, resume, queue, new identity or replacement input. Observation status does not mark an incomplete scenario Passed.' }
  return saveReadOnly(t, source, second ? 'second-read-only-inspection' : 'read-only-inspection', result)
}

const inspectSecond = t => inspect(t, { second: true })

async function verifyExisting(t) {
  const source = existing(t), { state } = source
  assert.equal(state.status, 'Failed', 'This entry audits the existing failed original attempt; it never turns that attempt Passed.')
  assert(state.error, 'Retain the original driver failure.')
  const before = facts(t, state), observed = await observe(t, state), after = facts(t, state), originals = summarizeOriginals(state, observed)
  const checks = [], check = (id, execute) => {
    try { execute(); checks.push({ id, status: 'Passed' }) } catch (error) { checks.push({ id, status: 'Failed', error: String(error.stack ?? error) }) }
  }
  check('original-failed-attempt-retained', () => {
    assert.equal(state.status, 'Failed'); assert(state.error)
    assert(t.report.checks.some(row => row.id === 'V04-P-stop-isolation-two-original-requests-prepared-only' && row.status === 'Failed'))
  })
  check('three-original-identities-and-admissions-only', () => {
    assert.equal(new Set(originals.map(row => row.input.turnId)).size, 3)
    for (const row of originals) {
      assert(row.operation); assert.equal(row.operation.value.sessionId, row.input.sessionId)
      assert.equal(row.operation.value.text, row.input.text); assert.equal(row.userMessages.length, 1)
      assert.equal(row.userMessages[0].id, row.input.messageId); assert.equal(row.admissionEvents.length, 1)
      assert(observed.facts.receipts.some(receipt => receipt.operationId === row.input.turnId && receipt.result.accepted))
    }
  })
  check('production-frozen-model-and-dispatch-identity', () => {
    for (const row of originals) {
      const expected = row.kind === 'b' ? state.models.b : state.models.a, model = row.model
      assert.equal(model.modelConfigId, expected); assert.equal(model.settingsModelId, expected)
      assert.equal(model.admission.modelConfigId, expected)
      assert.equal(model.admission.configurationFingerprint, model.configurationFingerprint)
      for (const key of ['providerId', 'modelId', 'protocol', 'toolCallingVerified', 'supportsImages', 'contextTokens', 'maxOutputTokens'])
        assert.deepEqual(model.admission[key], model.nativeModelBinding[key], 'Compare the actual flattened native-context model field: ' + key)
      assert.deepEqual(model.admission.observationCapabilities, {
        imageInput: model.nativeModelBinding.supportsImages === true ? 'adapted_image_parts' : 'not_supported',
        videoInput: model.nativeModelBinding.supportsImages === true ? 'bounded_sampled_image_frames' : 'not_supported', audioInput: 'not_adapted' })
      if (row.runningEvents.length) {
        assert(model.dispatch); assert.equal(model.dispatch.runtimeKey, row.operation.value.runtimeKey)
        assert.equal(model.dispatch.runtimeSessionId, row.operation.value.runtimeSessionId)
        assert.equal(model.dispatch.revalidatedModelFingerprint, model.configurationFingerprint)
      }
    }
  })
  check('prior-results-document-and-old-unknowns-preserved', () => {
    const baseline = state.baseline, oldOperations = new Set(baseline.facts.operations.map(row => row.id)), oldReceipts = new Set(baseline.facts.receipts.map(row => row.operationId)), oldEvents = new Set(baseline.facts.events.map(row => row.sequence)), oldUnknowns = new Set(baseline.facts.unknownOperations.map(row => row.id)), oldGates = new Set(baseline.gates.map(row => row.id))
    assert.deepEqual(after.document, baseline.facts.document); assert.equal(after.document.revision, 6)
    assert.deepEqual(after.operations.filter(row => oldOperations.has(row.id)), baseline.facts.operations)
    assert.deepEqual(after.receipts.filter(row => oldReceipts.has(row.operationId)), baseline.facts.receipts)
    assert.deepEqual(after.events.filter(row => oldEvents.has(row.sequence)), baseline.facts.events)
    assert.deepEqual(after.unknownOperations.filter(row => oldUnknowns.has(row.id)), baseline.facts.unknownOperations)
    assert.deepEqual(observed.gates.filter(row => oldGates.has(row.id)), baseline.gates)
    const oldMessages = new Set(baseline.sessionA.value.messages.map(row => row.id))
    assert.deepEqual(observed.sessionA.value.messages.filter(row => oldMessages.has(row.id)), baseline.sessionA.value.messages)
    assert.equal(observed.sessionA.value.draft, state.draft)
  })
  check('completed-original-A-and-B-published-once', () => {
    for (const row of originals.filter(row => row.kind !== 'queued')) {
      assert.equal(row.phase, 'completed'); assert.equal(row.runningEvents.length, 1); assert.equal(row.finalTexts.length, 1)
      assert.equal(row.assistantMessages.length, 1); assert.equal(row.assistantMessages[0].status, 'completed')
      assert.equal(row.fixtureRequests.length, 1)
      assert.notEqual(row.operation.value.stopRequested, true)
    }
  })
  const originalUnknown = originals.filter(row => row.unknown), stopAttempted = state.stopAttempted === true
  const sameScenarioCanStillStop = originals.find(row => row.kind === 'a')?.phase === 'running' && originals.find(row => row.kind === 'b')?.phase === 'running' && originals.find(row => row.kind === 'queued')?.phase === 'queued' && !stopAttempted
  const stable = sha(before) === sha(after)
  const result = { status: checks.some(row => row.status === 'Failed') ? 'Failed' : stable ? 'Passed' : 'Blocked', scope: 'same-original-readonly-postconditions-only',
    originalAttemptStatus: 'Failed', originalError: state.error, originalStage: state.stage, checks, stableRead: stable, originals, observation: observed,
    actualStopAttempted: stopAttempted, sameOriginalScenarioCanStillStop: sameScenarioCanStillStop,
    originalUnknownOutcomes: originalUnknown, stopScenario: 'Unrun',
    stopUnrunReason: sameScenarioCanStillStop ? 'The exact original A/B are still running and original successor queued; this audit performs no Stop or continuation.' : 'The original concurrent A/B interval has ended. No original input may be replayed or replaced to recreate it. The actual user Stop/isolation checks were not reached.',
    unknownGateRecovery: originalUnknown.length ? 'Blocked' : 'Unrun',
    boundary: 'Public owning-App reads and read-only SQLite only. The original Failed and checkpoint bytes are preserved. New real unknown outcomes are reported explicitly and never cleared, retried, read through another MCP client or rewritten. Passed describes this audit only; it does not pass V04 Stop.' }
  return saveReadOnly(t, source, 'same-original-readonly-verification', result)
}

async function verify(t) {
  const driver = t.r2StopIsolationDriver
  if (!driver?.verify || driver.state.stopAttempted) return inspect(t)
  assert.equal(driver.state.profile, locations(t).profile)
  return driver.verify()
}

async function verifySecond(t) {
  const driver = t.r2StopIsolationSecondDriver
  if (!driver?.verify || driver.state.stopAttempted) return inspectSecond(t)
  assert.equal(driver.state.profile, locations(t).profile)
  return driver.verify()
}

async function showSidebar(t) {
  const p = t.s.page, menu = button(p.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u)
  await menu.waitFor({ state: 'attached' })
  if (!await menu.isVisible()) await t.s.click(button(p.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'open the actual narrow-window project drawer')
  await menu.waitFor({ state: 'visible' })
}

async function select(t, state, id) {
  const p = t.s.page
  await t.s.click(button(p.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u), 'open the actual assistant for stop-isolation proof')
  await p.getByTestId('creative-assistant').waitFor({ state: 'visible' })
  await showSidebar(t)
  const project = p.locator(`[data-testid="creative-project-row"][data-project-id="${state.projectId}"]`)
  if (await project.getAttribute('aria-pressed') !== 'true') await t.s.click(project, 'expand the exact existing task project')
  const row = p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`)
  await row.waitFor({ state: 'visible' }); await t.s.click(row, 'select original stop-isolation chat ' + id)
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === id, 'exact owning composer selected')
}

async function choose(t, id, modelConfigId) {
  assert.equal(await composer(t).getAttribute('data-session-id'), id)
  if ((await session(t, id)).value.modelId !== modelConfigId) {
    await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'select the already proven ordinary V5 model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${modelConfigId}"]`), 'choose existing exact model configuration ' + modelConfigId)
    await t.s.page.keyboard.press('Escape')
  }
  await waitFor(async () => (await session(t, id)).value.modelId === modelConfigId && (await readiness(t, id)).effectiveModel?.modelConfigId === modelConfigId, 'saved original ordinary V5 model choice')
}

async function admit(t, state, kind, owner, text, queued = false) {
  assert.equal(await composer(t).getAttribute('data-session-id'), owner)
  assert(!state.inputs[kind], 'Each visible admission is attempted once only.')
  state.inputs[kind] = { sessionId: owner, text, queued, attemptedAt: new Date().toISOString(), attempted: true }
  append(t, state, 'before-visible-' + kind + '-admission')
  await requestBox(t).fill(text)
  await t.s.click(button(composer(t), queued ? /^(加入队列|Queue input)$/u : /^(发送|Send)$/u), queued ? 'queue exactly one original successor for A' : 'send exactly one original held input for ' + kind)
  const message = await waitFor(async () => (await session(t, owner)).value.messages.find(row => row.role === 'user' && row.text === text), 'durable original ' + kind + ' admission identity', 20000)
  assert(message.turnId)
  Object.assign(state.inputs[kind], { turnId: message.turnId, messageId: message.id })
  append(t, state, 'original-' + kind + '-identity-recorded')
  return message.turnId
}

function assertProtected(state, observed) {
  const before = state.baseline, after = observed.facts
  assert.deepEqual(after.document, before.facts.document, 'The original editable document, revision and complete native value remain unchanged.')
  assert.equal(after.document.revision, 6)
  assert.deepEqual(after.events.filter(row => row.type === 'document_saved' && row.data.documentId === state.documentId), before.facts.events.filter(row => row.type === 'document_saved' && row.data.documentId === state.documentId), 'All existing native save revision events remain unchanged; no new document version is saved.')
  const oldOperations = new Set(before.facts.operations.map(row => row.id)), oldReceipts = new Set(before.facts.receipts.map(row => row.operationId)), oldEvents = new Set(before.facts.events.map(row => row.sequence))
  assert.deepEqual(after.operations.filter(row => oldOperations.has(row.id)), before.facts.operations)
  assert.deepEqual(after.receipts.filter(row => oldReceipts.has(row.operationId)), before.facts.receipts)
  assert.deepEqual(after.events.filter(row => oldEvents.has(row.sequence)), before.facts.events)
  const originalMessages = new Set(before.sessionA.value.messages.map(row => row.id))
  assert.deepEqual(observed.sessionA.value.messages.filter(row => originalMessages.has(row.id)), before.sessionA.value.messages, 'Prior completed results and their messages are retained exactly.')
  assert.deepEqual(after.unknownOperations, before.facts.unknownOperations, 'All real unknown outcomes retain their original rows and complete value hashes.')
  if (before.facts.protectedUnknownSessions) assert.deepEqual(after.protectedUnknownSessions, before.facts.protectedUnknownSessions, 'Every other conversation owning an existing unknown outcome remains unchanged.')
  assert.deepEqual(observed.gates, before.gates, 'Session Stop cannot clear any original unknown effect gate.')
  if (state.sourceFailedAttempt) assert.equal(createHash('sha256').update(fs.readFileSync(state.sourceFailedAttempt.checkpoint)).digest('hex'), state.sourceFailedAttempt.checkpointSha256, 'The independent test must preserve every byte of the first failed original checkpoint.')
}

async function run(t, { independentSecond = false } = {}) {
  const f = locations(t)
  const checkpoint = independentSecond ? f.secondCheckpoint : f.checkpoint
  if (fs.existsSync(checkpoint)) return inspect(t, { second: independentSecond })
  const priorStop = t.report.r2InternalStop, verified = priorStop?.sameOriginalReadOnlyVerification
  assert.equal(verified?.status, 'Passed', 'First verify the exact original internal-stop/FIFO result read-only; do not rerun it.')
  assert(t.dualModel?.status === 'Passed' && t.dualModel.configuration?.a?.modelConfigId && t.dualModel.configuration?.b?.modelConfigId, 'Reuse only the already proven ordinary V5 pair.')
  assert.notEqual(t.dualModel.configuration.a.modelConfigId, t.dualModel.configuration.b.modelConfigId)
  assert.equal(typeof t.ux?.selectCalls, 'function')
  // This explicitly authorized second test starts a different goal in the
  // already-completed original B chat. The first A/queued unknown identities,
  // requests, texts, session and gates are never reused, retried or replaced.
  const source = independentSecond ? existing(t) : null
  if (source) {
    assert.equal(source.state.status, 'Failed')
    assert.equal(source.state.projectId, priorStop.projectId)
    const originalFacts = facts(t, source.state)
    assert.equal(inputOperation(originalFacts, source.state.inputs.b.turnId)?.value.phase, 'completed', 'Only the completed original B can host the independent new Stop goal.')
    assert.equal(inputOperation(originalFacts, source.state.inputs.queued.turnId)?.value.phase, 'reconciliation_required', 'Retain the first original queued unknown without touching its identity.')
  }
  fs.closeSync(fs.openSync(checkpoint, 'wx'))
  const nonce = randomUUID().replaceAll('-', '')
  const label = independentSecond ? 'stop-isolation-second' : 'stop-isolation', capturePrefix = independentSecond ? 'r2-second-stop-isolation' : 'r2-stop-isolation', driverKey = independentSecond ? 'r2StopIsolationSecondDriver' : 'r2StopIsolationDriver'
  const state = { schemaVersion: 1, status: 'Unrun', independentSecond, profile: f.profile, packageIdentity: clone(t.report.packageIdentity), projectId: priorStop.projectId, sessionA: source?.state.sessionB ?? priorStop.sessionId,
    documentId: priorStop.documentId, documentTitle: priorStop.documentTitle, documentText: priorStop.documentText, inputs: {}, wire: [],
    tokens: { a: (independentSecond ? 'R2_SECOND_STOP_A_' : 'R2_STOP_A_') + nonce, b: (independentSecond ? 'R2_SECOND_STOP_D_' : 'R2_STOP_B_') + nonce, queued: (independentSecond ? 'R2_SECOND_STOP_Q_' : 'R2_STOP_Q_') + nonce },
    models: { a: t.dualModel.configuration.a.modelConfigId, b: t.dualModel.configuration.b.modelConfigId },
    internalStopEvidence: { status: 'Passed', sourceCheck: 'S03-P-internal-stop-same-original-readonly-postconditions', originalInputs: clone(priorStop.inputs), stop: clone(verified.stop), documentRevision: 6, boundary: 'Existing exact original internal-stop/FIFO proof, reused without resubmission; this new helper adds the independent user session Stop half.' },
    ...(source ? { sourceFailedAttempt: { checkpoint: source.checkpoint, checkpointSha256: source.checkpointSha256, status: 'Failed', originalSessionA: source.state.sessionA, completedOriginalSessionB: source.state.sessionB,
      originalInputs: clone(source.state.inputs), retainedUnknownInputId: source.state.inputs.queued.turnId,
      distinction: 'This is a separate explicit new Stop test goal in a completed chat plus one new D chat. It does not repair, replace, repeat or claim success for the first queued unknown request, text, inputId or session.' } } : {}),
    boundary: independentSecond ? 'P only, explicitly independent second Stop goal: the first completed B becomes this test A; one visible New chat creates D (represented as sessionB in the common verifier). New text and new admissions belong only to this Stop test. The failed original A/queued unknown, all prior unknown owners and full gates are frozen. Actual UI/Main/preload/SQLite/official runtime and existing ordinary V5 deterministic loopback models; zero SDK, paid model/media, setup, unknown recovery or replay.' : 'P only: actual unpacked UI, production Main/preload/SQLite and official runtime with already authorized ordinary V5 HTTPS loopback deterministic models. A is the original internal-stop chat and its existing editable document; B is one new visible New chat. No real inference, media supplier, SDK, paid call, provider setup, private configuration, store write, receipt injection, resume or replacement original input.' }
  append(t, state, 'checkpoint-reserved-before-controls-or-inputs')
  const priorRouter = t.ux.selectCalls, gates = new Map()
  for (const kind of ['a', 'b']) {
    let resolve
    const pending = new Promise(done => { resolve = done })
    gates.set(kind, { pending, resolve, entered: false, released: false, requests: [] })
  }
  const releaseExisting = kind => {
    const gate = gates.get(kind)
    if (!gate.entered || gate.released) return false
    gate.released = true; append(t, state, 'before-release-existing-' + kind + '-response', { releasedResponses: [...gates].filter(([, value]) => value.released).map(([key]) => key) })
    gate.resolve(); return true
  }
  const router = async context => {
    if (!Array.isArray(context.body.tools) || context.body.tools.length === 0) return priorRouter(context)
    const goal = objective(context.body, context.userText), token = goal?.match(/^UX_CONTROL_HOLD\s+(\S+)(?:\s|$)/u)?.[1]
    const kind = Object.keys(state.tokens).find(key => state.tokens[key] === token)
    if (!kind) return priorRouter(context)
    assert.notEqual(kind, 'queued', 'The original withdrawn A successor must never reach the model.')
    const gate = gates.get(kind)
    assert.equal(gate.requests.length, 0, 'Do not replay an existing original held model invocation.')
    assert.equal(goal, state.inputs[kind]?.text, 'Only the exact admitted objective owns this hold.')
    const file = path.join(f.output, `${label}-wire-${kind}-${context.requestIndex}.json`)
    fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
    const record = { kind, token, requestIndex: context.requestIndex, file, sha256: sha(context.body), executionObjective: goal, model: context.body.model, enteredAt: new Date().toISOString(), signalAborted: !!context.signal?.aborted }
    gate.entered = true; gate.requests.push(record); state.wire.push(record)
    append(t, state, 'existing-' + kind + '-request-entered-exact-hold')
    const aborted = () => { Object.assign(record, { signalAborted: true, abortedAt: new Date().toISOString() }); append(t, state, 'existing-' + kind + '-request-abort-observed') }
    context.signal?.addEventListener('abort', aborted, { once: true })
    try {
      await gate.pending
      context.signal?.throwIfAborted()
      record.responseReleasedAt = new Date().toISOString(); append(t, state, 'existing-' + kind + '-response-returned-without-tools')
      return []
    } finally { context.signal?.removeEventListener('abort', aborted) }
  }
  t[driverKey] = { releaseExisting, gates, router, priorRouter, state }
  t.ux.selectCalls = router
  const finalize = () => {
    // Only responses which already reached the fixture can be released. Never
    // Stop/resume, resend, create a replacement, or release an unknown gate.
    let value
    try { value = facts(t, state) } catch (error) {
      append(t, state, 'cleanup-read-failed-original-router-retained', { markerRouterRetained: true, cleanupReadError: String(error.stack ?? error) })
      return
    }
    const queued = state.inputs.queued, queuedOperation = queued && (inputOperation(value, queued.turnId) ?? value.operations.find(row => row.value.sessionId === state.sessionA && row.value.inputId && row.value.text === queued.text))
    if (queued?.attempted && (!queuedOperation || queuedOperation.value.phase === 'queued')) {
      append(t, state, 'failed-original-queue-still-protected-existing-holds-retained', { markerRouterRetained: true,
        cleanupHeldResponsesReleased: false, retainedQueueIdentity: queuedOperation?.id ?? queued.turnId ?? null,
        recovery: 'Inspect only. Keep the already entered A response held so its original queued successor cannot start because of driver cleanup. No automatic Stop, resume, replacement input or gate release.' })
      return
    }
    releaseExisting('a'); releaseExisting('b')
    const unsettled = Object.values(state.inputs).filter(input => input.attempted && (!input.turnId || !['completed', 'failed', 'cancelled'].includes(inputOperation(value, input.turnId)?.value.phase)))
    if (!unsettled.length && t.ux.selectCalls === router) {
      t.ux.selectCalls = priorRouter; append(t, state, 'originals-settled-prior-router-restored', { markerRouterRetained: false })
    } else append(t, state, 'original-identities-retained-inspect-only', { markerRouterRetained: true, unsettledOriginals: unsettled.map(clone), recovery: 'Call inspect(t) only. The exact marker router remains for its existing originals; no input is replayed. The in-memory driver can release only an already entered response.' })
  }
  let prepared = false
  try {
    await t.check(independentSecond ? 'V04-P-second-independent-stop-two-original-requests-prepared-only' : 'V04-P-stop-isolation-two-original-requests-prepared-only', async () => {
      const a = await session(t, state.sessionA), aReady = await readiness(t, state.sessionA)
      assert.equal(a.projectId, state.projectId); assert.notEqual(a.value.paused, true)
      assert(!a.value.draft?.trim(), 'Preserve any existing unsent draft instead of overwriting it.')
      assert.equal(aReady.run.state, 'completed'); assert.equal(aReady.controls.canStop, false); assert.deepEqual(await queue(t, state.sessionA), [])
      state.baseline = await observe(t, state)
      assert.equal(state.baseline.facts.document.revision, 6)
      assert.equal(state.baseline.facts.document.value.title, state.documentTitle); assert.equal(state.baseline.facts.document.value.text, state.documentText)
      if (source) {
        assert.equal(inputOperation(state.baseline.facts, source.state.inputs.b.turnId)?.value.phase, 'completed')
        assert(state.baseline.facts.unknownOperations.some(row => row.id === source.state.inputs.queued.turnId))
        assert(state.baseline.facts.protectedUnknownSessions.some(row => row.id === source.state.sessionA))
      } else {
        const originals = ['current', 'followup1', 'followup2'].map(kind => inputOperation(state.baseline.facts, priorStop.inputs[kind].turnId))
        assert.deepEqual(originals.map(row => row.value.phase), ['failed', 'completed', 'completed'])
      }
      assert.equal(state.internalStopEvidence.stop.value.proof.knownOutcomesOnly, true)
      append(t, state, 'original-internal-stop-results-and-native-revision-frozen')
      await select(t, state, state.sessionA); await choose(t, state.sessionA, state.models.a)
      const aGoal = independentSecond ? 'Exercise a separately authorized user Stop in this completed chat; preserve the earlier completed reply and project results.' : 'Preserve all prior results and hold this new A input until user Stop.'
      const aTurn = await admit(t, state, 'a', state.sessionA, `UX_CONTROL_HOLD ${state.tokens.a} UX_TEXT ${aGoal}`)
      await waitFor(() => gates.get('a').entered && inputOperation(facts(t, state), aTurn)?.value.phase === 'running', 'A exact original held model request running')
      const idsBefore = (await t.s.snapshot()).sessions.map(row => row.id)
      append(t, state, 'before-one-visible-New-chat-for-independent-B', { sessionIdsBeforeB: idsBefore, bCreationAttempted: true })
      await showSidebar(t)
      await t.s.click(button(t.s.page, /^(新会话|New chat)$/u), 'create exactly one independent B through visible New chat')
      const b = await waitFor(async () => {
        const added = (await t.s.snapshot()).sessions.filter(row => !idsBefore.includes(row.id))
        assert(added.length <= 1, 'Only one new independent conversation is permitted.')
        return added[0]?.projectId === state.projectId && added[0].value.role === 'primary' && await composer(t).getAttribute('data-session-id') === added[0].id ? added[0] : false
      }, 'durable exact independent B identity')
      state.sessionB = b.id; assert.notEqual(state.sessionB, state.sessionA)
      append(t, state, 'original-new-B-identity-recorded')
      await choose(t, state.sessionB, state.models.b)
      const bGoal = independentSecond ? 'Independent new D goal: finish this new text discussion once after the other new Stop-test input is stopped.' : 'Finish this original B input once after A has been stopped.'
      const bTurn = await admit(t, state, 'b', state.sessionB, `UX_CONTROL_HOLD ${state.tokens.b} UX_TEXT ${bGoal}`)
      await waitFor(() => gates.get('b').entered && inputOperation(facts(t, state), bTurn)?.value.phase === 'running', 'B exact original held model request concurrently running')
      await select(t, state, state.sessionA)
      const queuedTurn = await admit(t, state, 'queued', state.sessionA, `UX_CONTROL_HOLD ${state.tokens.queued} UX_TEXT This original A successor must be withdrawn by session Stop.`, true)
      await waitFor(async () => (await queue(t, state.sessionA)).some(row => row.operationId === queuedTurn && row.state === 'queued'), 'one durable original A successor remains queued')
      state.draft = '尚未发送的停止隔离草稿 / Unsent stop-isolation draft ' + nonce
      append(t, state, 'before-visible-unsent-A-draft')
      await requestBox(t).fill(state.draft)
      await waitFor(async () => (await session(t, state.sessionA)).value.draft === state.draft, 'unsent A draft durably saved before Stop')
      state.beforeStop = await observe(t, state)
      const opA = inputOperation(state.beforeStop.facts, aTurn), opB = inputOperation(state.beforeStop.facts, bTurn)
      assert.equal(opA.value.phase, 'running'); assert.equal(opB.value.phase, 'running')
      assert.notEqual(opA.value.runtimeSessionId, opB.value.runtimeSessionId); assert.notEqual(opA.value.runtimeKey, opB.value.runtimeKey)
      assert.equal(persistedModel(opA).modelConfigId, state.models.a); assert.equal(persistedModel(opB).modelConfigId, state.models.b)
      assertProtected(state, state.beforeStop)
      const bWire = state.wire.find(row => row.kind === 'b'), bFixture = state.beforeStop.fixtureRequests.find(row => row.requestIndex === bWire.requestIndex)
      assert.equal(bFixture.state, 'received'); assert.equal(bFixture.clientAbort, undefined); assert.equal(bWire.signalAborted, false)
      assert.equal(state.beforeStop.transportRequests.filter(row => row.userMarker === state.tokens.b).length, 1)
      await t.capture(capturePrefix + '-01-existing-native-result-two-running-originals-and-draft')
      append(t, state, 'two-existing-originals-and-draft-prepared-awaiting-one-Stop')
      // Keep the two UI action phases in separate parent REPL calls. This
      // preparation result never claims that session Stop has been verified.
      t[driverKey].verify = async () => {
        try {
          await t.check(independentSecond ? 'V04-P-second-independent-stop-preserves-results-draft-and-D-original' : 'V04-P-stop-preserves-existing-results-draft-and-unrelated-original-session', async () => {
      append(t, state, 'before-one-actual-user-session-Stop-A', { stopAttempted: true, bOriginalIdentity: identity(opB), bRequestIndex: bWire.requestIndex })
      const stop = button(composer(t), /^(停止此会话|Stop this chat)$/u)
      assert(await stop.isVisible() && await stop.isEnabled())
      await t.s.click(stop, 'stop only original A through the actual composer')
      await waitFor(async () => {
        const observed = await observe(t, state)
        return observed.sessionA.value.paused === true && observed.readinessA.run.state === 'paused' && inputOperation(observed.facts, aTurn)?.value.phase === 'cancelled' && observed
      }, 'A user Stop durably cancels current original and pauses its own session', 20000)
      state.afterStop = await observe(t, state)
      const stoppedA = inputOperation(state.afterStop.facts, aTurn), stoppedQueue = inputOperation(state.afterStop.facts, queuedTurn), stillB = inputOperation(state.afterStop.facts, bTurn)
      assert.equal(stoppedA.value.stopRequested, true)
      assert.equal(stoppedQueue.value.phase, 'cancelled'); assert.equal(stoppedQueue.value.withdrawnBeforeStart, true); assert.equal(stoppedQueue.value.withdrawalReason, 'session_stop')
      assert.equal(stoppedQueue.value.runtimeSessionId, undefined); assert.equal(stoppedQueue.value.runtimeKey, undefined)
      assert(state.afterStop.queueA.some(row => row.operationId === queuedTurn && row.state === 'withdrawn' && row.withdrawalReason === 'session_stop'))
      assert(!state.afterStop.queueA.some(row => row.state === 'queued'))
      assert.equal(state.afterStop.sessionA.value.draft, state.draft); assert.equal(await requestBox(t).inputValue(), state.draft)
      assert.equal(state.afterStop.readinessA.controls.canStop, false)
      assert.equal(stillB.value.phase, 'running'); assert.deepEqual(identity(stillB), state.bOriginalIdentity)
      assert.notEqual(stillB.value.stopRequested, true); assert.notEqual(state.afterStop.sessionB.value.paused, true); assert.equal(state.afterStop.readinessB.run.state, 'running')
      const sameB = state.afterStop.fixtureRequests.find(row => row.requestIndex === state.bRequestIndex)
      assert.equal(sameB.requestSha256, bFixture.requestSha256); assert.equal(sameB.startedAt, bFixture.startedAt); assert.equal(sameB.state, 'received'); assert.equal(sameB.clientAbort, undefined)
      assert.equal(bWire.signalAborted, false); assert.equal(gates.get('b').released, false); assert.equal(gates.get('b').requests.length, 1)
      assert.equal(state.afterStop.transportRequests.filter(row => row.userMarker === state.tokens.b).length, 1)
      assert(!state.afterStop.facts.operations.some(row => row.value.kind === 'runtime_known_stop' && row.value.inputOperationId === aTurn), 'User session Stop is distinct from the earlier durable internal known-stop proof.')
      assertProtected(state, state.afterStop)
      append(t, state, 'A-stopped-original-results-preserved-B-same-request-still-running')
      await t.capture(capturePrefix + '-02-A-paused-original-queue-withdrawn-and-draft-retained')
      // A's cancelled request may still be waiting behind the local HTTPS
      // bridge. Release only its already existing response, never a new input.
      assert.equal(releaseExisting('a'), true)
      await select(t, state, state.sessionB)
      await waitFor(async () => await composer(t).getAttribute('data-run-state') === 'running', 'B actual composer still running after A stop')
      assert.equal(releaseExisting('b'), true)
      await waitFor(() => inputOperation(facts(t, state), bTurn)?.value.phase === 'completed', 'same original B completes once despite A Stop', 30000)
      await waitFor(() => t.fixture.evidence.find(row => row.requestIndex === state.bRequestIndex)?.state === 'completed', 'same original B HTTP completes successfully', 5000)
      const after = await observe(t, state), doneB = inputOperation(after.facts, bTurn)
      assert.deepEqual(identity(doneB), state.bOriginalIdentity); assert.notEqual(doneB.value.stopRequested, true)
      assert.equal(inputOperation(after.facts, aTurn).value.phase, 'cancelled'); assert.equal(inputOperation(after.facts, queuedTurn).value.phase, 'cancelled')
      assert.equal(after.sessionA.value.paused, true); assert.equal(after.sessionA.value.draft, state.draft); assert.notEqual(after.sessionB.value.paused, true)
      assert.equal(finalTexts(after.facts, bTurn).length, 1); assert.equal(statuses(after.facts, bTurn, 'running').length, 1)
      assert.equal(after.sessionB.value.messages.filter(row => row.role === 'user' && row.turnId === bTurn).length, 1)
      const answers = after.sessionB.value.messages.filter(row => row.role === 'assistant' && row.turnId === bTurn)
      assert.equal(answers.length, 1); assert.equal(answers[0].status, 'completed'); assert(answers[0].text.trim())
      const completedBRequest = after.fixtureRequests.find(row => row.requestIndex === state.bRequestIndex)
      assert.equal(completedBRequest.state, 'completed'); assert.equal(completedBRequest.statusCode, 200); assert.equal(completedBRequest.clientAbort, undefined)
      assert.equal(completedBRequest.requestSha256, bFixture.requestSha256); assert.equal(completedBRequest.startedAt, bFixture.startedAt)
      assert.equal(bWire.signalAborted, false)
      assert.equal(statuses(after.facts, queuedTurn, 'running').length, 0); assert.equal(finalTexts(after.facts, aTurn).length, 0)
      for (const kind of ['a', 'b']) {
        assert.equal(state.wire.filter(row => row.kind === kind).length, 1)
        assert.equal(after.transportRequests.filter(row => row.userMarker === state.tokens[kind]).length, 1)
        const input = state.inputs[kind]
        assert.equal(after.facts.events.filter(row => row.type === 'input_queued' && row.operationId === input.turnId).length, 1)
        assert.equal((kind === 'a' ? after.sessionA : after.sessionB).value.messages.filter(row => row.role === 'user' && row.turnId === input.turnId && row.id === input.messageId).length, 1)
      }
      const oldAIds = state.baseline.facts.operations.filter(row => row.value.sessionId === state.sessionA && row.value.inputId).map(row => row.id)
      assert.deepEqual(after.facts.operations.filter(row => row.value.sessionId === state.sessionA && row.value.inputId).map(row => row.id).sort(), [...oldAIds, aTurn, queuedTurn].sort())
      assert.deepEqual(after.facts.operations.filter(row => row.value.sessionId === state.sessionB && row.value.inputId).map(row => row.id), [bTurn])
      assertProtected(state, after)
      await select(t, state, state.sessionA)
      assert.equal(await requestBox(t).inputValue(), state.draft)
      await t.capture(capturePrefix + '-03-D-original-completed-once-A-native-result-and-unsent-draft-retained')
      const result = { status: 'Passed', layers: ['P'], sessionA: state.sessionA, sessionB: state.sessionB, originalInputs: clone(state.inputs), after,
        reusedInternalStopEvidence: state.internalStopEvidence, ...(state.sourceFailedAttempt ? { sourceFailedAttempt: state.sourceFailedAttempt } : {}), modelInvocations: { a: 1, b: 1, withdrawnA: 0 },
        scenarios: [{ id: 'V04', subscenario: 'stop-preserves-results', layers: ['P'] }, { id: 'V04', subscenario: 'session-isolation', layers: ['P'] },
          { id: 'V04', subscenario: 'internal-versus-session-stop', layers: ['P'], scope: 'Combines the separately retained same-original internal-stop/FIFO proof with this actual visible user Stop: internal Stop preserved successors, session Stop withdrew only its own queued successor.' }],
        nativeRevisionHistory: { documentId: state.documentId, revision: 6, unchangedRecord: true, unchangedDocumentSavedEvents: true, unchangedOriginalReceipts: true, boundary: 'project_document persists a current revision with native document_saved events and receipts. This check preserves that actual history; it does not invent a separate document version-list API.' },
        paidRequests: 0, sdkCalls: 0, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', boundary: state.boundary }
      append(t, state, 'original-user-stop-isolation-verified', { status: 'Passed', result })
      fs.writeFileSync(path.join(f.output, label + '-original-result.json'), JSON.stringify(clone(result), null, 2), { flag: 'wx' })
      return clone(result)
          })
          return clone(state.result)
        } catch (error) {
          let observation
          try { observation = await observe(t, state) } catch (readError) { observation = { error: String(readError.stack ?? readError) } }
          append(t, state, 'original-Stop-attempt-failed-no-input-replayed', { status: 'Failed', error: String(error.stack ?? error), failedObservation: observation })
          throw error
        } finally { finalize() }
      }
      prepared = true
      return { status: 'Passed', scope: 'preparation-only', stopVerification: 'Unrun', originalInputs: clone(state.inputs), sessionA: state.sessionA, sessionB: state.sessionB,
        boundary: 'Prepared the two original held requests, one original queued successor and saved unsent draft. No user Stop yet. Call ' + (independentSecond ? 'verifySecond(t)' : 'verify(t)') + ' once in a separate parent REPL call; an existing checkpoint passed to run is inspect-only.' }
    })
    return { status: 'Passed', scope: 'preparation-only', stopVerification: 'Unrun', originalInputs: clone(state.inputs), sessionA: state.sessionA, sessionB: state.sessionB }
  } catch (error) {
    const rawError = String(error.stack ?? error)
    let observation
    try { observation = await observe(t, state) } catch (readError) { observation = { error: String(readError.stack ?? readError) } }
    append(t, state, 'original-attempt-failed-no-input-replayed', { status: 'Failed', error: rawError, failedObservation: observation })
    throw error
  } finally { if (!prepared) finalize() }
}

const runSecond = t => run(t, { independentSecond: true })
module.exports = { run, verify, inspect, verifyExisting, runSecond, verifySecond, inspectSecond }
