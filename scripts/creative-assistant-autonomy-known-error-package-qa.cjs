'use strict'

// The parent owns the running App and model fixture. Preparation holds the
// original model response after complete schema loading; verification releases
// it once, after the real composer draft is durably saved. Existing checkpoints
// are read-only observations, never replacement admissions or tool retries.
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
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const requestBox = t => t.s.page.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true })
const session = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)

function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  for (const [base, target] of [[evidenceRoot, output], [path.join(root, 'tmp/creative-runtime'), profile]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only this task-owned isolated profile and evidence directory.')
  }
  return { output, profile, checkpoint: path.join(output, 'known-error-original-checkpoint.jsonl'), result: path.join(output, 'known-error-original-result.json'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}

function append(t, state, stage, details = {}) {
  Object.assign(state, details, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report.r2KnownError = state; t.save()
}

function facts(t, state) {
  const database = locations(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000')
    const operations = db.prepare('SELECT id,project_id,revision,value_json FROM creative_operation WHERE project_id=? ORDER BY id').all(state.projectId)
      .map(row => ({ id: row.id, projectId: row.project_id, revision: row.revision, sha256: sha(row.value_json), value: JSON.parse(row.value_json) }))
    const unknownOperations = operations.filter(row => ['reconciliation_required', 'unknown'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
    const documents = db.prepare('SELECT * FROM creative_document WHERE project_id=? ORDER BY id').all(state.projectId)
      .map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const events = db.prepare('SELECT sequence,session_id,operation_id,type,data_json FROM creative_events WHERE project_id=? ORDER BY sequence').all(state.projectId)
      .map(row => ({ sequence: row.sequence, sessionId: row.session_id, operationId: row.operation_id, type: row.type, data: JSON.parse(row.data_json) }))
    const docEventIds = new Set(events.filter(row => row.type === 'document_saved').map(row => row.operationId))
    const receipts = db.prepare('SELECT operation_id,fingerprint,result_json,created_at FROM creative_receipts ORDER BY operation_id').all()
      .filter(row => docEventIds.has(row.operation_id) || state.sessionId && operations.some(operation => operation.id === row.operation_id && (operation.value.sessionId === state.sessionId || operation.value.scope?.sessionId === state.sessionId)))
      .map(row => ({ operationId: row.operation_id, fingerprint: row.fingerprint, result: JSON.parse(row.result_json), createdAt: row.created_at }))
    return { database, operations, unknownOperations, documents, events, receipts }
  } finally { db.close() }
}

async function observe(t, state) {
  return { facts: facts(t, state), gates: (await t.api({ type: 'effectGates', projectId: state.projectId, includeResolved: true })).result,
    ...(state.sessionId ? { session: await session(t, state.sessionId), readiness: (await t.api({ type: 'readiness', sessionId: state.sessionId })).result,
      queue: (await t.api({ type: 'inputQueue', sessionId: state.sessionId, includeWithdrawn: true })).result,
      approvals: (await t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result } : {}) }
}

function assertProtected(state, after) {
  const before = state.baseline
  assert.deepEqual(after.facts.documents, before.facts.documents, 'No native document, title, text, revision, source or timestamp changes.')
  assert.deepEqual(after.facts.events.filter(row => row.type === 'document_saved'), before.facts.events.filter(row => row.type === 'document_saved'), 'All native document save history remains unchanged.')
  const savedReceipts = new Set(before.facts.receipts.map(row => row.operationId))
  assert.deepEqual(after.facts.receipts.filter(row => savedReceipts.has(row.operationId)), before.facts.receipts, 'Existing native save receipts and their exact original identities remain unchanged.')
  assert.deepEqual(after.facts.unknownOperations, before.facts.unknownOperations, 'Every old unknown row, full value and revision remains unchanged; no new unknown is admitted.')
  assert.deepEqual(after.gates, before.gates, 'The stale known rejection cannot clear, replace or add an unknown gate.')
  const document = after.facts.documents.find(row => row.id === state.documentId)
  assert(document && document.revision === 6)
  assert.equal(document.value.title, state.documentTitle); assert.equal(document.value.text, state.documentText)
}

// Select only the latest real Main fullManifest admission objective. A marker
// occurring in an old user message or a compaction request does not own a turn.
function objective(body) {
  const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part?.text ?? '').join('\n') : ''
  const messages = body.messages ?? body.input ?? []
  for (const message of [...messages].reverse().filter(row => row.role === 'user')) for (const line of text(message.content).split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const value = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof value, 'string', 'Route only the current Main execution objective.')
    return value
  }
  return undefined
}

async function inspect(t) {
  const f = locations(t)
  assert(fs.existsSync(f.checkpoint), 'Inspect only an existing original attempt.')
  const records = fs.readFileSync(f.checkpoint, 'utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(records.length, 'An empty reserved checkpoint also forbids a replacement attempt.')
  const state = JSON.parse(records.at(-1)); assert.equal(state.profile, f.profile)
  const result = { status: 'Passed', scope: 'read-only-original-known-tool-error-observation', originalAttemptStatus: state.status,
    originalTurnId: state.turnId ?? null, staleCall: state.staleCall ?? null, observation: await observe(t, state),
    boundary: 'Public owning-App reads and read-only task-profile SQLite only. No model hold release, send, Queue, Stop, resume, SDK, approval, gate release or native write. An observation does not upgrade an unfinished acceptance scenario.' }
  append(t, state, 'read-only-original-known-error-observation', { lastReadOnlyObservation: result })
  return result
}

async function chooseExistingModel(t, state) {
  assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
  if ((await session(t, state.sessionId)).value.modelId !== state.modelConfigId) {
    await t.s.click(button(composer(t), rx('会话模型', 'Chat model')), 'select the already authorized ordinary V5 model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(state.modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${state.modelConfigId}"]`), 'choose this existing exact model configuration')
    await t.s.page.keyboard.press('Escape')
  }
  await waitFor(async () => (await session(t, state.sessionId)).value.modelId === state.modelConfigId && (await t.api({ type: 'readiness', sessionId: state.sessionId })).result.effectiveModel?.modelConfigId === state.modelConfigId, 'saved ordinary V5 choice')
}

async function prepare(t) {
  const f = locations(t)
  if (fs.existsSync(f.checkpoint)) return inspect(t)
  const priorStop = t.report.r2InternalStop
  assert.equal(priorStop?.sameOriginalReadOnlyVerification?.status, 'Passed', 'Reuse the verified original project document r6; never seed a substitute.')
  assert(t.dualModel?.status === 'Passed' && t.dualModel.configuration?.a?.modelConfigId, 'Reuse only the existing authorized ordinary V5 fixture.')
  assert.equal(typeof t.ux?.selectCalls, 'function')
  assert.equal((await t.api({ type: 'settings' })).result.settings.reviewPolicy, 'automatic', 'Use the existing UI to choose automatic review before this helper; it never switches policy or resolves pending reviews itself.')
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const { createRuntimeDiscoveryFixture } = await import(pathToFileURL(path.join(__dirname, 'creative-runtime-discovery-fixture.mjs')).href)
  fs.closeSync(fs.openSync(f.checkpoint, 'wx'))
  const nonce = randomUUID().replaceAll('-', '')
  const state = { schemaVersion: 1, status: 'Unrun', profile: f.profile, packageIdentity: clone(t.report.packageIdentity), projectId: priorStop.projectId,
    documentId: priorStop.documentId, documentTitle: priorStop.documentTitle, documentText: priorStop.documentText,
    modelConfigId: t.dualModel.configuration.a.modelConfigId, marker: 'R2_KNOWN_TOOL_ERROR_' + nonce,
    inputText: 'R2_KNOWN_TOOL_ERROR_' + nonce + ' Check the existing saved work, report the known stale-version refusal, and preserve my unsent draft. Do not retry or create a replacement.',
    draft: '未发送的已知错误保留草稿 / Unsent known-error draft ' + nonce, wire: [], emitted: [], consumed: [], submitCount: 0, staleWriteCount: 0,
    scope: 'tool-known-error only; input_failed is not claimed',
    boundary: 'Actual packaged P/Main/preload/SQLite/official runtime with existing ordinary V5 deterministic local model. One independent visible New chat and one visible Send. One stale project_document attempt expectedRevision0 against the existing r6 native document must return known not_executed. No successful native write, real model inference, paid call, media, SDK, new provider, OAuth, upload, old unknown retry or gate resolution.' }
  append(t, state, 'checkpoint-reserved-before-any-control-or-input')
  let release
  const hold = new Promise(resolve => { release = resolve })
  const driver = { state, prior: t.ux.selectCalls, discovery: createRuntimeDiscoveryFixture(), released: false, held: false, phase: 'schema', verifyAttempted: false }
  driver.releaseExisting = () => {
    assert(driver.held && !driver.released, 'Release only this existing original held response once.')
    driver.released = true; append(t, state, 'before-release-of-the-existing-original-stale-write-response', { releasedExisting: true }); release()
  }
  const router = async context => {
    if (!Array.isArray(context.body.tools) || context.body.tools.length === 0 || objective(context.body) !== state.inputText) return driver.prior(context)
    const file = path.join(f.output, `known-error-wire-${context.requestIndex}.json`)
    fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
    state.wire.push({ requestIndex: context.requestIndex, file, sha256: sha(context.body), model: context.body.model, phase: driver.phase })
    append(t, state, 'actual-original-model-request-recorded')
    if (driver.phase === 'receipt') {
      const receipt = creativeScenarioReplies(context.body).get(state.staleCall.callId)
      assert(receipt, 'The same original error must be visible in the actual next model request; never repeat its write.')
      state.consumed.push({ callId: state.staleCall.callId, receipt: clone(receipt), requestIndex: context.requestIndex })
      append(t, state, 'actual-original-known-error-consumed-by-model')
      assert.equal(receipt.code, 'document_revision_changed'); assert.equal(receipt.effect, 'none')
      assert.equal(typeof receipt.error, 'string'); assert(receipt.error.length > 0)
      assert.notEqual(receipt.recovery, 'inspect_original')
      driver.phase = 'done'; append(t, state, 'known-original-error-consumed-no-retry-or-write')
      return []
    }
    if (driver.phase === 'done') return []
    assert.equal(driver.phase, 'schema')
    const discovery = driver.discovery(context.body, context.call, 'project_document')
    if (discovery) {
      state.emitted.push({ callId: discovery.id, tool: discovery.function.name, arguments: discovery.function.arguments, kind: 'read-only-discovery' })
      append(t, state, 'model-selected-original-discovery-call')
      return [discovery]
    }
    const schema = context.body.tools.find(row => row.function?.name === 'project_document')?.function?.parameters
    const input = schema?.properties?.input
    assert(input && input.required.includes('expectedRevision') && input.required.includes('title') && input.required.includes('text'))
    assert.equal(input.properties.documentId.minLength, 1); assert.equal(input.properties.expectedRevision.minimum, 0); assert.equal(input.properties.text.maxLength, 200000)
    assert.equal(input.additionalProperties, false)
    state.completeSchema = clone(schema); state.completeSchemaSha256 = sha(schema); state.schemaRequestIndex = context.requestIndex
    driver.held = true; append(t, state, 'full-schema-loaded-original-response-held-before-any-business-call', { heldBeforeStaleWrite: true })
    await hold
    context.signal?.throwIfAborted()
    assert.equal(state.draftSaved, true, 'The real unsent draft must be durable before the one stale write is emitted.')
    assert.equal(state.staleWriteCount, 0)
    const args = { documentId: state.documentId, expectedRevision: 0, title: state.documentTitle, text: state.documentText }
    const call = context.call('project_document', args); call.function.arguments = JSON.stringify({ input: args })
    state.staleWriteCount = 1; state.staleCall = { callId: call.id, tool: 'project_document', args }
    state.emitted.push({ ...clone(state.staleCall), kind: 'one-original-stale-business-attempt' })
    driver.phase = 'receipt'; append(t, state, 'before-one-original-stale-project-document-call')
    return [call]
  }
  driver.router = router; t.r2KnownErrorDriver = driver; t.ux.selectCalls = router
  try {
    await t.check('V04-P-known-tool-error-original-input-and-draft-prepared-only', async () => {
      state.baseline = await observe(t, state)
      assertProtected(state, state.baseline)
      await ui.selectConversation(t, (t.identity ?? t.report.identity).sessionId)
      const ids = (await t.s.snapshot()).sessions.map(row => row.id)
      append(t, state, 'before-one-visible-New-chat', { sessionIdsBefore: ids, createAttempted: true })
      const newChat = button(t.s.page, rx('新会话', 'New chat'))
      if (!await newChat.isVisible()) await t.s.click(button(t.s.page.locator('.creative-header'), rx('项目与会话', 'Projects and chats')), 'open actual project drawer')
      await t.s.click(newChat, 'create exactly one independent known-error conversation')
      const created = await waitFor(async () => {
        const added = (await t.s.snapshot()).sessions.filter(row => !ids.includes(row.id))
        assert(added.length <= 1, 'No substitute conversation may be created.')
        return added[0]?.projectId === state.projectId && added[0].value.role === 'primary' && await composer(t).getAttribute('data-session-id') === added[0].id ? added[0] : false
      }, 'exact new visible conversation persisted')
      state.sessionId = created.id; append(t, state, 'original-independent-session-recorded')
      await chooseExistingModel(t, state)
      assert(!(await session(t, state.sessionId)).value.draft?.trim())
      state.submitCount = 1; append(t, state, 'before-one-visible-original-Send')
      await requestBox(t).fill(state.inputText)
      await t.s.click(button(composer(t), rx('发送', 'Send')), 'send this one original known-tool-error input')
      const user = await waitFor(async () => (await session(t, state.sessionId)).value.messages.find(row => row.role === 'user' && row.text === state.inputText), 'exact original user message and turn')
      assert(user.turnId); state.turnId = user.turnId; state.messageId = user.id; append(t, state, 'original-admitted-input-identity-recorded')
      await waitFor(() => driver.held, 'complete project_document schema reaches the original held model response', 45000)
      const beforeDraft = await observe(t, state), operation = beforeDraft.facts.operations.find(row => row.id === state.turnId)
      assert.equal(operation.value.phase, 'running'); assert.equal(operation.value.frozenInput.modelConfigId, state.modelConfigId)
      assert.equal(operation.value.contextEnvelope.admission.model.modelConfigId, state.modelConfigId)
      assert.equal(operation.value.contextEnvelope.admission.model.configurationFingerprint, operation.value.frozenInput.configurationFingerprint)
      assert.equal(state.staleWriteCount, 0); assertProtected(state, beforeDraft)
      await requestBox(t).fill(state.draft)
      await waitFor(async () => (await session(t, state.sessionId)).value.draft === state.draft, 'actual unsent composer draft durably saved')
      assert.equal(await requestBox(t).inputValue(), state.draft)
      state.draftSaved = true; driver.prepared = true
      append(t, state, 'original-schema-response-held-and-real-unsent-draft-saved', { beforeRelease: await observe(t, state) })
      await t.capture('r2-known-error-01-original-schema-held-real-unsent-draft')
      return { scope: 'preparation-only', toolErrorVerification: 'Unrun', originalTurnId: state.turnId, sessionId: state.sessionId, staleWriteCount: 0, schemaSha256: state.completeSchemaSha256, draftSaved: true,
        boundary: 'Complete native schema loaded and one original input held. No stale business call, user Stop, approval or gate release has occurred. Call verify(t) in a separate parent REPL invocation.' }
    })
    return { status: 'Passed', scope: 'preparation-only', toolErrorVerification: 'Unrun', sessionId: state.sessionId, turnId: state.turnId }
  } catch (error) {
    append(t, state, 'original-preparation-failed-held-identity-retained', { status: 'Failed', error: String(error.stack ?? error), routerRetained: true })
    throw error
  }
}

async function resumePreparedOriginal(t) {
  const driver = t.r2KnownErrorDriver, f = locations(t)
  assert(driver && driver.state, 'Only the same in-memory original held driver can recover preparation.')
  const state = driver.state
  assert.equal(state.profile, f.profile); assert.equal(state.turnId, '91841ff2-647f-43c5-b1c1-14a1e934a9f0')
  assert(state.sessionId && state.projectId); assert.equal(t.ux.selectCalls, driver.router)
  assert.equal(driver.held, true); assert.equal(driver.released, false); assert.equal(driver.verifyAttempted, false)
  assert.equal(driver.phase, 'schema'); assert.equal(state.staleWriteCount, 0); assert.equal(state.submitCount, 1)
  assert.equal(state.status, 'Failed'); assert.equal(driver.prepared, undefined)
  assert(!state.originalPreparationFailure, 'Recover this original preparation only once.')
  state.originalPreparationFailure = { status: state.status, error: state.error, stage: state.stage, recordedAt: state.recordedAt,
    boundary: 'Original Failed check and checkpoint remain unchanged. This separately scoped recovery does not admit or replay an input or release the existing held response.' }
  append(t, state, 'same-original-preparation-recovery-started-with-original-failure-preserved')
  try {
    await t.check('V04-P-known-tool-error-same-original-preparation-recovery-only', async () => {
      const beforeDraft = await observe(t, state), operation = beforeDraft.facts.operations.find(row => row.id === state.turnId)
      assert(operation, 'The exact original input must still exist.')
      assert.equal(operation.value.phase, 'running')
      assert.equal(operation.value.frozenInput.modelConfigId, state.modelConfigId)
      assert.equal(operation.value.contextEnvelope.admission.model.modelConfigId, state.modelConfigId)
      assert.equal(operation.value.contextEnvelope.admission.model.configurationFingerprint, operation.value.frozenInput.configurationFingerprint)
      assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
      const storedDraft = beforeDraft.session.value.draft ?? '', visibleDraft = await requestBox(t).inputValue()
      assert(!storedDraft.trim() || storedDraft === state.draft, 'Preserve any nonmatching existing stored draft.')
      assert(!visibleDraft.trim() || visibleDraft === state.draft, 'Preserve any nonmatching existing composer draft.')
      assertProtected(state, beforeDraft)
      await requestBox(t).fill(state.draft)
      await waitFor(async () => (await session(t, state.sessionId)).value.draft === state.draft, 'same original actual unsent composer draft durably saved')
      assert.equal(await requestBox(t).inputValue(), state.draft)
      const afterDraft = await observe(t, state), sameOriginal = afterDraft.facts.operations.find(row => row.id === state.turnId)
      assert.equal(sameOriginal.value.phase, 'running'); assert.equal(state.staleWriteCount, 0); assertProtected(state, afterDraft)
      state.draftSaved = true; driver.prepared = true
      append(t, state, 'same-original-preparation-recovered-response-still-held', { beforeRelease: afterDraft,
        preparationRecovery: { status: 'Passed', scope: 'same-original-preparation-only', turnId: state.turnId, sessionId: state.sessionId, held: true, released: false, staleWriteCount: 0 } })
      await t.capture('r2-known-error-01-same-original-preparation-recovered-real-unsent-draft')
      return { status: 'Passed', scope: 'same-original-preparation-only', toolErrorVerification: 'Unrun', originalTurnId: state.turnId, sessionId: state.sessionId, draftSaved: true }
    })
    return { status: 'Passed', scope: 'same-original-preparation-only', toolErrorVerification: 'Unrun', originalTurnId: state.turnId, sessionId: state.sessionId, held: true, released: false }
  } catch (error) {
    append(t, state, 'same-original-preparation-recovery-failed-without-release-or-retry', { status: 'Failed', preparationRecoveryError: String(error.stack ?? error) })
    throw error
  }
}

async function verify(t) {
  const driver = t.r2KnownErrorDriver
  if (!driver || !driver.prepared || driver.verifyAttempted || driver.released) return inspect(t)
  const state = driver.state, f = locations(t)
  assert.equal(f.profile, state.profile)
  driver.verifyAttempted = true
  try {
    await t.check('V04-P-known-tool-error-preserves-original-native-results-and-unsent-draft', async () => {
      assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
      assert.equal(await requestBox(t).inputValue(), state.draft)
      const before = await observe(t, state)
      assert.equal(before.session.value.draft, state.draft); assert.equal(state.staleWriteCount, 0); assertProtected(state, before)
      driver.releaseExisting()
      await waitFor(() => driver.phase === 'done', 'actual next model request consumes the one original known-not-executed error', 45000)
      const after = await waitFor(async () => {
        const observed = await observe(t, state), operation = observed.facts.operations.find(row => row.id === state.turnId)
        if (['reconciliation_required', 'failed', 'failed_before_submit'].includes(operation?.value.phase)) throw Error('Original input is not a completed discussion after the expected tool error: ' + JSON.stringify(operation))
        return operation?.value.phase === 'completed' && observed.readiness.run.turnId === state.turnId && observed.readiness.run.state === 'completed' && observed
      }, 'same original input completes after consuming its known tool error', 45000)
      assertProtected(state, after)
      assert.equal(after.session.value.draft, state.draft); assert.equal(await requestBox(t).inputValue(), state.draft)
      assert.equal(state.submitCount, 1); assert.equal(state.staleWriteCount, 1); assert.equal(state.consumed.length, 1)
      const rejected = after.facts.operations.filter(row => row.value.tool === 'project_document' && row.value.scope?.sessionId === state.sessionId)
      assert.equal(rejected.length, 1)
      const operation = rejected[0]
      assert.equal(operation.value.phase, 'rejected'); assert.equal(operation.value.rejectionCode, 'document_revision_changed'); assert.equal(operation.value.outcome, 'not_executed')
      const rejectionEvents = after.facts.events.filter(row => row.type === 'tool_rejected_before_admission' && row.operationId === operation.id)
      assert.equal(rejectionEvents.length, 1); assert.equal(rejectionEvents[0].data.code, 'document_revision_changed'); assert.equal(rejectionEvents[0].data.outcome, 'not_executed')
      const provenance = after.facts.operations.find(row => row.id === 'tool-turn:' + operation.id)
      assert.equal(provenance.value.turnId, state.turnId); assert.equal(provenance.value.operationId, operation.id)
      const inputs = after.facts.operations.filter(row => row.value.sessionId === state.sessionId && row.value.inputId)
      assert.equal(inputs.length, 1); assert.equal(inputs[0].id, state.turnId)
      assert.equal(after.session.value.messages.filter(row => row.role === 'user' && row.turnId === state.turnId && row.id === state.messageId).length, 1)
      assert.equal(after.session.value.messages.filter(row => row.role === 'assistant' && row.turnId === state.turnId && row.status === 'completed').length, 1)
      assert.deepEqual(after.queue, []); assert(!after.approvals.some(row => row.status === 'pending'))
      const activity = t.s.page.locator(`.creative-turn-activity[data-session-id="${state.sessionId}"][data-turn-id="${state.turnId}"]`)
      await activity.waitFor()
      if (await activity.getAttribute('open') === null) await t.s.click(activity.locator(':scope > summary'), 'open the original turn with its known failed tool receipt')
      const step = activity.locator('.creative-execution-step[data-step-state="failed_before_submit"]')
      await step.waitFor(); assert.equal(await step.count(), 1)
      const group = step.locator('.creative-execution-receipts')
      if (await group.getAttribute('open') === null) await t.s.click(group.locator(':scope > summary'), 'show this original known-not-executed operation receipt')
      const row = group.locator(`.creative-activity[data-tool-id="project_document"][data-part-id="${operation.id}"]`)
      await row.waitFor(); assert.equal(await row.count(), 1); assert(await row.isVisible())
      const uiReceipt = { partId: await row.getAttribute('data-part-id'), tool: await row.getAttribute('data-tool-id'), text: await row.innerText(), activityText: await activity.innerText() }
      assert.match(await step.locator('.creative-execution-step-state').innerText(), /未提交|未执行|not submitted|not executed/iu)
      await t.capture('r2-known-error-02-original-visible-refused-receipt-native-result-and-draft-retained')
      const result = { status: 'Passed', layers: ['P'], scope: 'tool-known-error only; completed input after one known stale native tool refusal, not input_failed',
        scenarios: [{ id: 'V04', subscenario: 'error-draft-result-preservation', layers: ['P'], scope: 'Known tool error boundary only. One stale revision attempt is refused with not_executed, model consumes it and completes. Existing editable native work/save history/original receipts/unknowns/gates and unsent draft are retained. This does not exercise an input_failed terminal state.' }],
        projectId: state.projectId, sessionId: state.sessionId, turnId: state.turnId, documentId: state.documentId, nativeRevision: 6, originalNeverResubmitted: true,
        submitCount: 1, staleWriteAttempts: 1, successfulNativeWrites: 0, originalRejectedOperation: operation, originalRejectionEvents: rejectionEvents, modelConsumedError: state.consumed[0], uiReceipt,
        draft: state.draft, before: state.beforeRelease, after, completeSchema: state.completeSchema, completeSchemaSha256: state.completeSchemaSha256, wire: state.wire,
        packageIdentity: state.packageIdentity, paidRequests: 0, sdkCalls: 0, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', boundary: state.boundary }
      state.status = 'Passed'; append(t, state, 'original-known-tool-error-and-draft-result-preservation-verified', { result })
      fs.writeFileSync(f.result, JSON.stringify(clone(result), null, 2), { flag: 'wx' })
      return clone(result)
    })
    return clone(state.result)
  } catch (error) {
    let observation
    try { observation = await observe(t, state) } catch (readError) { observation = { error: String(readError.stack ?? readError) } }
    append(t, state, 'original-known-error-verification-failed-no-retry', { status: 'Failed', error: String(error.stack ?? error), failedObservation: observation })
    throw error
  } finally {
    try {
      const observed = facts(t, state), original = observed.operations.find(row => row.id === state.turnId)
      if (original && ['completed', 'failed', 'failed_before_submit', 'cancelled'].includes(original.value.phase) && t.ux.selectCalls === driver.router) {
        t.ux.selectCalls = driver.prior; append(t, state, 'terminal-original-observed-prior-router-restored', { routerRetained: false })
      } else append(t, state, 'original-router-retained-inspect-only', { routerRetained: true, recovery: 'Read the existing original checkpoint/operation only. Do not resend, release another response, correct/retry the stale tool, change identity or clear an unknown gate.' })
    } catch (error) { append(t, state, 'cleanup-read-failed-original-router-retained', { routerRetained: true, cleanupReadError: String(error.stack ?? error) }) }
  }
}

async function verifyOriginalPostconditions(t) {
  const driver = t.r2KnownErrorDriver, f = locations(t)
  assert(driver && driver.state, 'Read only the same in-memory original terminal driver.')
  const state = driver.state
  assert.equal(state.profile, f.profile); assert.equal(state.turnId, '91841ff2-647f-43c5-b1c1-14a1e934a9f0')
  assert.equal(driver.released, true); assert.equal(driver.verifyAttempted, true); assert.equal(driver.phase, 'done')
  assert.equal(t.ux.selectCalls, driver.prior, 'The completed original already restored its prior router.')
  assert.equal(state.submitCount, 1); assert.equal(state.staleWriteCount, 1); assert.equal(state.status, 'Failed')
  assert(!driver.readOnlyPostconditionsAttempted, 'A separately named read-only postcondition audit runs once.')
  driver.readOnlyPostconditionsAttempted = true
  state.originalVerificationFailure = { status: state.status, error: state.error, stage: state.stage, recordedAt: state.recordedAt,
    boundary: 'Original verification Failed and its checkpoint remain unchanged. Only terminal original reads and disclosure controls are used below.' }
  append(t, state, 'same-terminal-original-readonly-postconditions-started-failures-preserved')
  try {
    await t.check('V04-P-known-tool-error-same-original-readonly-postconditions', async () => {
      const after = await observe(t, state), input = after.facts.operations.find(row => row.id === state.turnId)
      assert.equal(input.value.phase, 'completed'); assert.equal(after.readiness.run.turnId, state.turnId); assert.equal(after.readiness.run.state, 'completed')
      assert.equal(input.value.frozenInput.modelConfigId, state.modelConfigId)
      assert.equal(input.value.contextEnvelope.admission.model.modelConfigId, state.modelConfigId)
      assert.equal(input.value.contextEnvelope.admission.model.configurationFingerprint, input.value.frozenInput.configurationFingerprint)
      assertProtected(state, after)
      assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
      assert.equal(after.session.value.draft, state.draft); assert.equal(await requestBox(t).inputValue(), state.draft)
      assert.equal(state.consumed.length, 1)
      const receipt = state.consumed[0].receipt
      assert.equal(receipt.code, 'document_revision_changed'); assert.equal(receipt.effect, 'none'); assert.equal(receipt.recovery, 'after_correction')
      const rejected = after.facts.operations.filter(row => row.value.tool === 'project_document' && row.value.scope?.sessionId === state.sessionId)
      assert.equal(rejected.length, 1)
      const operation = rejected[0]
      assert.equal(operation.value.phase, 'rejected'); assert.equal(operation.value.rejectionCode, 'document_revision_changed'); assert.equal(operation.value.outcome, 'not_executed')
      const rejectionEvents = after.facts.events.filter(row => row.type === 'tool_rejected_before_admission' && row.operationId === operation.id)
      assert.equal(rejectionEvents.length, 1); assert.equal(rejectionEvents[0].data.code, 'document_revision_changed'); assert.equal(rejectionEvents[0].data.outcome, 'not_executed')
      const provenance = after.facts.operations.find(row => row.id === 'tool-turn:' + operation.id)
      assert.equal(provenance.value.turnId, state.turnId); assert.equal(provenance.value.operationId, operation.id)
      const inputs = after.facts.operations.filter(row => row.value.sessionId === state.sessionId && row.value.inputId)
      assert.equal(inputs.length, 1); assert.equal(inputs[0].id, state.turnId)
      assert.equal(after.session.value.messages.filter(row => row.role === 'user' && row.turnId === state.turnId && row.id === state.messageId).length, 1)
      assert.equal(after.session.value.messages.filter(row => row.role === 'assistant' && row.turnId === state.turnId && row.status === 'completed').length, 1)
      assert.deepEqual(after.queue, []); assert(!after.approvals.some(row => row.status === 'pending'))
      const activity = t.s.page.locator(`.creative-turn-activity[data-session-id="${state.sessionId}"][data-turn-id="${state.turnId}"]`)
      await activity.waitFor()
      if (await activity.getAttribute('open') === null) await t.s.click(activity.locator(':scope > summary'), 'read the exact terminal original activity')
      const step = activity.locator('.creative-execution-step[data-step-state="failed_before_submit"]')
      await step.waitFor(); assert.equal(await step.count(), 1)
      const stepState = await step.locator('.creative-execution-step-state').innerText()
      assert.match(stepState, /未提交|未执行|not submitted|not executed/iu)
      const group = step.locator('.creative-execution-receipts')
      if (await group.getAttribute('open') === null) await t.s.click(group.locator(':scope > summary'), 'read the exact existing rejected operation receipt')
      const row = group.locator(`.creative-activity[data-tool-id="project_document"][data-part-id="${operation.id}"]`)
      await row.waitFor(); assert.equal(await row.count(), 1)
      if (await row.getAttribute('open') === null) await t.s.click(row.locator(':scope > summary'), 'show this original receipt status line')
      const rowStatus = row.locator(':scope > small')
      assert(await rowStatus.isVisible()); const rowStatusText = await rowStatus.innerText()
      assert.match(rowStatusText, /未提交|未执行|not submitted|not executed/iu)
      const uiReceipt = { partId: await row.getAttribute('data-part-id'), tool: await row.getAttribute('data-tool-id'), text: await row.innerText(), rowStatus: rowStatusText, stepState, activityText: await activity.innerText() }
      await t.capture('r2-known-error-03-same-terminal-original-visible-status-native-result-draft-retained')
      const result = { status: 'Passed', layers: ['P'], scope: 'same-original read-only postconditions; tool-known-error only, completed input after known stale tool refusal, not input_failed',
        scenarios: [{ id: 'V04', subscenario: 'error-draft-result-preservation', layers: ['P'], scope: 'Known tool error only. Same original stale tool attempt rejected not_executed, error consumed once, input completed. Exact prior native work/history/receipts/unknowns/gates and saved unsent draft unchanged. Original preparation and incorrect closed-details text assertion remain Failed.' }],
        projectId: state.projectId, sessionId: state.sessionId, turnId: state.turnId, documentId: state.documentId, nativeRevision: 6, originalNeverResubmitted: true,
        submitCount: state.submitCount, staleWriteAttempts: state.staleWriteCount, successfulNativeWrites: 0, originalRejectedOperation: operation, originalRejectionEvents: rejectionEvents, modelConsumedError: state.consumed[0], uiReceipt,
        draft: state.draft, baseline: state.baseline, before: state.beforeRelease, after, completeSchema: state.completeSchema, completeSchemaSha256: state.completeSchemaSha256, wire: state.wire,
        originalPreparationFailure: state.originalPreparationFailure, originalVerificationFailure: state.originalVerificationFailure,
        packageIdentity: state.packageIdentity, paidRequests: 0, sdkCalls: 0, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', boundary: state.boundary }
      append(t, state, 'same-terminal-original-readonly-postconditions-verified-original-failures-retained', { readOnlyPostconditions: result })
      fs.writeFileSync(path.join(f.output, 'known-error-original-readonly-result.json'), JSON.stringify(clone(result), null, 2), { flag: 'wx' })
      return clone(result)
    })
    return clone(state.readOnlyPostconditions)
  } catch (error) {
    append(t, state, 'same-terminal-original-readonly-postconditions-failed-no-action', { readOnlyPostconditionsError: String(error.stack ?? error) })
    throw error
  }
}

module.exports = { prepare, run: prepare, resumePreparedOriginal, verify, verifyOriginalPostconditions, inspect }
