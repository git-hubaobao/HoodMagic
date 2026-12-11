'use strict'

// The parent owns the actual packaged App and the existing normal V5 loopback
// model. Only real visible controls admit inputs. SQLite is opened read-only.
// An existing checkpoint is inspect-only; no uncertain input is sent again.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const CORRECTION = 'HOODMAGIC_MAIN_NO_PROGRESS_CORRECTION_V1'
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(value).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const requestBox = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const currentSession = async (t, id) => (await t.s.snapshot()).sessions.find(row => row.id === id)
const readiness = async (t, id) => (await t.api({ type: 'readiness', sessionId: id })).result
const queue = async (t, id) => (await t.api({ type: 'inputQueue', sessionId: id, includeWithdrawn: true })).result

function files(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  assert(output.startsWith(evidenceRoot + path.sep), 'Keep actual evidence in the authorized execution directory.')
  const relative = path.relative(path.join(root, 'tmp/creative-runtime'), profile)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Read only this task-owned isolated profile.')
  return { output, profile, checkpoint: path.join(output, 'internal-stop-original-checkpoint.jsonl'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}

function append(t, state, stage, details = {}) {
  Object.assign(state, details, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(files(t).checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report.r2InternalStop = state; t.save()
}

function facts(t, state) {
  const database = files(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000')
    const operations = db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=?').all(state.projectId)
      .map(row => ({ id: row.id, revision: row.revision, value: JSON.parse(row.value_json) }))
      .filter(row => row.value.sessionId === state.sessionId || row.value.scope?.sessionId === state.sessionId)
    const ids = new Set(operations.map(row => row.id))
    const receipts = db.prepare('SELECT operation_id,result_json FROM creative_receipts').all()
      .filter(row => ids.has(row.operation_id)).map(row => ({ operationId: row.operation_id, result: JSON.parse(row.result_json) }))
    const events = db.prepare('SELECT sequence,session_id,operation_id,type,data_json FROM creative_events WHERE project_id=? ORDER BY sequence').all(state.projectId)
      .filter(row => row.session_id === state.sessionId).map(row => ({ sequence: row.sequence, sessionId: row.session_id, operationId: row.operation_id, type: row.type, data: JSON.parse(row.data_json) }))
    return { database, operations, receipts, events }
  } finally { db.close() }
}

function objective(context) {
  const line = context.userText.split('\n').find(value => value.startsWith('{"fullManifest":'))
  if (!line) return undefined
  const text = JSON.parse(line).context?.admission?.executionObjective?.text
  assert.equal(typeof text, 'string', 'Route only the exact Main admission execution objective; history and raw userText cannot select this fixture.')
  return text
}

async function inspection(t, state) {
  assert.equal(files(t).profile, state.profile)
  if (!state.sessionId) return { status: 'Passed', originalCheckpointOnly: true, sessionCreationAttempted: state.sessionCreationAttempted, inputSubmissionAttempted: false }
  return { status: 'Passed', boundary: 'Public owning-App reads and read-only SQLite only; no send, Queue, policy, Stop, resume, write, store injection or replacement identity.',
    session: await currentSession(t, state.sessionId), readiness: await readiness(t, state.sessionId), queue: await queue(t, state.sessionId), facts: facts(t, state),
    gates: (await t.api({ type: 'effectGates', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result }
}

async function inspect(t) {
  const file = files(t).checkpoint
  assert(fs.existsSync(file), 'Inspect only an existing exact original attempt.')
  const state = JSON.parse(fs.readFileSync(file, 'utf8').trim().split(/\r?\n/u).at(-1))
  const observed = await inspection(t, state)
  append(t, state, 'read-only-original-observation', { lastReadOnlyInspection: observed })
  return observed
}

const transitions = (value, id, phase) => value.events.filter(row => row.type === 'conversation_projection' && row.operationId === id && row.data.turnId === id && row.data.type === 'status' && row.data.state === phase)
const finalTexts = (value, id) => value.events.filter(row => row.type === 'conversation_projection' && row.operationId === id && row.data.turnId === id && row.data.type === 'assistant_text' && row.data.final === true && typeof row.data.text === 'string' && row.data.text.length > 0)

// A finished text discussion can retain a historical waiting_user projection.
// Its durable input operation and current readiness independently say completed;
// never rewrite that original event or treat it as a live review/decision.
function discussionPublished(value, id) {
  const operation = value.operations.find(row => row.id === id), texts = finalTexts(value, id), ended = transitions(value, id, 'waiting_user')
  return operation?.value.phase === 'completed' && texts.length === 1 && ended.length === 1 && texts[0].sequence < ended[0].sequence
}

async function verifyExisting(t) {
  const f = files(t)
  assert(fs.existsSync(f.checkpoint), 'Verify only the existing original checkpoint; never create a replacement attempt.')
  const state = JSON.parse(fs.readFileSync(f.checkpoint, 'utf8').trim().split(/\r?\n/u).at(-1))
  assert.equal(f.profile, state.profile)
  const kinds = ['current', 'followup1', 'followup2'], ids = kinds.map(kind => state.inputs[kind]?.turnId)
  assert(ids.every(id => typeof id === 'string' && id.length > 0) && new Set(ids).size === 3, 'All three exact original identities must already be recorded.')
  const originalCheck = t.report.checks.find(row => row.id === 'S03-P-internal-stop-preserves-two-original-FIFO-followups' && row.status === 'Failed')
  const runFailed = state.runFailed ?? { status: 'Failed', error: state.error, ...(originalCheck ? { originalCheck: clone(originalCheck) } : {}) }
  assert.equal(runFailed.status, 'Failed', 'Retain the original run failure separately from this read-only verification.')
  assert(runFailed.error || runFailed.originalCheck?.error)
  return t.check('S03-P-internal-stop-same-original-readonly-postconditions', async () => {
    // Every owning-App request below is read-only. No selectors, capture, send,
    // Queue, policy, control, model/router replacement or native write occurs.
    const before = facts(t, state), observed = await inspection(t, state), snapshot = await t.s.snapshot()
    const approvals = (await t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId })).result
    const reviews = (await t.api({ type: 'reviewLocations', projectId: state.projectId, sessionId: state.sessionId })).result
    const finalFacts = facts(t, state), after = observed.session, afterGates = observed.gates
    assert.deepEqual(finalFacts, before, 'Read-only verification must not change original operations, receipts or events.')
    const current = finalFacts.operations.find(row => row.id === ids[0])
    assert.equal(current.value.phase, 'failed')
    assert.equal(current.value.sessionId, state.sessionId)
    assert.notEqual(current.value.stopRequested, true)
    const stops = finalFacts.operations.filter(row => row.value.kind === 'runtime_known_stop' && row.value.inputOperationId === current.id)
    assert.equal(stops.length, 1)
    const stop = stops[0], proof = stop.value.proof
    assert.equal(current.value.internalStopOperationId, stop.id); assert.equal(stop.value.phase, 'completed')
    assert.equal(proof.inputId, current.value.inputId); assert.equal(proof.sessionId, current.value.runtimeSessionId)
    assert.equal(proof.knownOutcomesOnly, true); assert.equal(proof.afterCorrectionCycles, 2); assert.equal(proof.code, 'runtime_no_progress_stopped')
    assert(proof.correction.requestFingerprint && proof.correction.transportedAt && proof.correction.protocol === 'chat_completions')
    assert(finalFacts.receipts.some(row => row.operationId === stop.id && row.result.operationId === stop.id && row.result.revision === stop.revision))
    assert.equal(after.id, state.sessionId); assert.equal(after.projectId, state.projectId); assert.notEqual(after.value.paused, true)
    assert.deepEqual(afterGates, state.baselineGates); assert.deepEqual(observed.queue, []); assert.deepEqual(approvals, [])
    assert(Array.isArray(reviews.items)); assert.deepEqual(reviews.items.filter(row => row.pending), [])
    assert.equal(observed.readiness.run.state, 'completed'); assert.equal(observed.readiness.run.turnId, ids[2])
    assert.equal(observed.readiness.run.synchronizing, false); assert.deepEqual(observed.readiness.run.unresolvedOperationIds, [])
    assert.deepEqual(observed.readiness.blockers, []); assert.equal(observed.readiness.controls.canStop, false)
    const pendingDecisions = snapshot.documents.filter(row => row.projectId === state.projectId && row.value.kind === 'decision' && row.value.sessionId === state.sessionId && (row.value.status === 'pending' || row.value.reviewRequired === true))
    assert.deepEqual(pendingDecisions, [])
    const document = snapshot.documents.find(row => row.id === state.documentId)
    assert.equal(document.value.title, state.documentTitle); assert.equal(document.value.text, state.documentText); assert.equal(document.revision, 6)
    assert.equal(state.emitted.filter(row => row.tool === 'project_document').length, 6)
    assert.deepEqual(state.linked.filter(row => row.tool === 'project_document').slice(1, 4).map(row => row.receipt.result.revision), [2, 3, 4])
    const currentWire = state.wire.filter(row => row.kind === 'current')
    assert.equal(currentWire.length, 9)
    for (const step of [5, 6, 7, 8]) assert.equal(currentWire.find(row => row.step === step).correction, true)
    for (const wire of state.wire) {
      const relative = path.relative(f.output, wire.file)
      assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Read only the original saved request wire in this evidence directory.')
      const body = JSON.parse(fs.readFileSync(wire.file, 'utf8'))
      assert.equal(sha(JSON.stringify(body)), wire.sha256, 'The original outgoing request is unchanged.')
      assert.equal(JSON.stringify(body).includes(CORRECTION), wire.correction)
    }
    const progressAt = step => currentWire.find(row => row.step === step).facts.operations.find(row => row.value.kind === 'runtime_progress' && row.value.inputOperationId === current.id)?.value.state
    assert(progressAt(5)?.correction?.atObservation)
    assert(progressAt(6)?.correction?.transportedAt && progressAt(6).correction.requestFingerprint)
    assert.equal(progressAt(7).correction.requestFingerprint, progressAt(6).correction.requestFingerprint)
    assert.deepEqual(progressAt(7).loadedSchemas, progressAt(5).loadedSchemas)
    const stopEvents = finalFacts.events.filter(row => row.type === 'input_internally_stopped' && row.operationId === current.id)
    assert.equal(stopEvents.length, 1); assert.equal(stopEvents[0].data.stopOperationId, stop.id)
    const failed = transitions(finalFacts, current.id, 'failed')
    assert.equal(failed.length, 1); assert(stopEvents[0].sequence < failed[0].sequence)
    const order = [stopEvents[0].sequence, failed[0].sequence], publications = []
    for (const kind of kinds) {
      const input = state.inputs[kind], operation = finalFacts.operations.find(row => row.id === input.turnId)
      const users = after.value.messages.filter(row => row.role === 'user' && row.turnId === input.turnId && row.id === input.messageId)
      assert.equal(users.length, 1); assert.equal(users[0].text, input.text)
      assert.equal(finalFacts.events.filter(row => row.type === 'input_queued' && row.operationId === input.turnId).length, 1)
      assert.equal(transitions(finalFacts, input.turnId, 'running').length, 1)
      assert(finalFacts.receipts.some(row => row.operationId === input.turnId && row.result.accepted))
      assert.equal(operation.value.withdrawnBeforeStart, undefined)
      if (kind !== 'current') {
        assert.equal(operation.value.sessionId, state.sessionId); assert(discussionPublished(finalFacts, input.turnId))
        const answers = after.value.messages.filter(row => row.role === 'assistant' && row.turnId === input.turnId), text = finalTexts(finalFacts, input.turnId)[0], ended = transitions(finalFacts, input.turnId, 'waiting_user')[0]
        assert.equal(answers.length, 1); assert.equal(answers[0].id, text.data.messageId); assert.equal(answers[0].text, text.data.text); assert.equal(answers[0].status, 'completed')
        assert.equal(state.wire.filter(row => row.kind === kind).length, 1)
        const publication = { turnId: input.turnId, durablePhase: operation.value.phase, runningSequence: transitions(finalFacts, input.turnId, 'running')[0].sequence, finalTextSequence: text.sequence, originalProjectionState: ended.data.state, projectionSequence: ended.sequence }
        publications.push(publication); order.push(publication.runningSequence, publication.finalTextSequence, publication.projectionSequence)
      }
    }
    assert(order.every((value, index) => index === 0 || value > order[index - 1]), 'The original stop and failed projection precede successor 1 final reply, then successor 2 final reply in FIFO order.')
    const idsInSession = finalFacts.operations.filter(row => row.value.inputId && row.value.sessionId === state.sessionId).map(row => row.id)
    assert.deepEqual(idsInSession.sort(), [...ids].sort(), 'No replacement input or additional repair turn may hide the original stop.')
    const result = { status: 'Passed', layers: ['P'], runFailed, originalTurnIds: ids, packageIdentity: state.packageIdentity, profile: state.profile,
      finalFacts, stop, document, sessionAfter: after, readinessAfter: observed.readiness, rawPaused: after.value.paused ?? null, normalizedPaused: after.value.paused === true,
      afterGates, approvals, reviews, pendingDecisions, fifoEventSequences: order, publications, originalNeverResubmitted: true,
      scenarios: [{ id: 'S03', subscenario: 'internal-stop-preserves-followups', layers: ['P'] }, { id: 'V04', subscenario: 'internal-versus-session-stop', layers: ['P'], scope: 'Internal-stop half only: exact input stopped, saved native document and original successors preserved; user session Stop is a separate existing actual-package proof.' }],
      boundary: 'Same-original read-only owning-App snapshots/public reads and read-only SQLite. Original failed run/Timeout remains Failed. Durable completed discussion inputs retain their original waiting_user history after exact final text; no decision/approval/gate is pending. No input, Queue, policy, Stop, resume, model request, UI mutation, native write, router change or replacement identity.',
      autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun' }
    append(t, state, 'same-original-readonly-postconditions-verified', { runFailed, sameOriginalReadOnlyVerification: result })
    return clone(result)
  })
}

async function admit(t, state, kind, text, queued) {
  assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
  assert(!state.inputs[kind], 'Each exact original is admitted only once.')
  state.inputs[kind] = { text, attempted: true, queued, attemptedAt: new Date().toISOString() }
  append(t, state, `before-visible-${kind}-admission`)
  await requestBox(t).fill(text)
  await t.s.click(button(composer(t), queued ? /^(加入队列|Queue input)$/u : /^(发送|Send)$/u), queued ? 'queue this exact original successor once' : 'send this exact original no-progress input once')
  const message = await waitFor(async () => (await currentSession(t, state.sessionId)).value.messages.find(row => row.role === 'user' && row.text === text), 'durable original user admission and identity', 20000)
  assert(message.turnId)
  Object.assign(state.inputs[kind], { turnId: message.turnId, messageId: message.id })
  append(t, state, `original-${kind}-identity-recorded`)
  return message
}

async function run(t, { modelConfigId = t.dualModel?.configuration?.a?.modelConfigId } = {}) {
  const f = files(t)
  assert(!fs.existsSync(f.checkpoint), 'This original attempt already exists. Call inspect(t); never resubmit or create a replacement marker.')
  assert(t.dualModel?.status === 'Passed' && modelConfigId, 'First finish the existing normal V5 dual-model setup and its actual tool nonce proofs.')
  assert.equal(typeof t.ux?.selectCalls, 'function')
  fs.closeSync(fs.openSync(f.checkpoint, 'wx'))
  const state = { schemaVersion: 1, status: 'Unrun', profile: f.profile, packageIdentity: clone(t.report.packageIdentity), marker: 'UX_R2_INTERNAL_STOP_' + randomUUID().replaceAll('-', ''),
    modelConfigId, inputs: {}, wire: [], linked: [], emitted: [], mainStep: 0,
    boundary: 'Actual unpacked App, production Main/preload/SQLite, official pinned OpenCode and normal V5 HTTPS loopback provider. Only model choices are deterministic. Real controls create one independent chat and admit one input plus two FIFO successors. No private Main handler, database write, injected receipt, model reconfiguration, provider, upload, physical IME or user session Stop.' }
  append(t, state, 'attempt-created-before-any-session-or-input')
  const prior = t.ux.selectCalls, originalPolicy = (await t.api({ type: 'settings' })).result.settings.reviewPolicy
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  let releaseHold
  const hold = new Promise(resolve => { releaseHold = resolve })
  const driver = { prior, released: false, pending: undefined }
  const release = () => { driver.released = true; releaseHold() }
  t.r2InternalStopDriver = driver
  const router = async context => {
    if (!Array.isArray(context.body.tools) || context.body.tools.length === 0) return prior(context)
    const goal = objective(context)
    if (goal === undefined) return prior(context)
    const markers = new Set(goal.split(/\s+/u))
    const kind = markers.has(state.marker + '_FOLLOWUP_1') ? 'followup1' : markers.has(state.marker + '_FOLLOWUP_2') ? 'followup2' : markers.has(state.marker + '_CURRENT') ? 'current' : undefined
    if (!kind) return prior(context)
    const body = JSON.stringify(context.body), file = path.join(f.output, `internal-stop-wire-${kind}-${context.requestIndex}.json`)
    fs.writeFileSync(file, JSON.stringify(context.body, null, 2), { flag: 'wx' })
    const observation = { kind, requestIndex: context.requestIndex, step: kind === 'current' ? state.mainStep : 0, model: context.body.model, sha256: sha(body), correction: body.includes(CORRECTION), file,
      observedAt: new Date().toISOString(), facts: state.sessionId ? facts(t, state) : undefined }
    state.wire.push(observation); append(t, state, 'actual-original-model-request-recorded')
    if (kind !== 'current') {
      assert.equal(state.wire.filter(row => row.kind === kind).length, 1, 'A queued text-only successor must execute exactly once.')
      return []
    }
    if (driver.pending) {
      const pending = driver.pending, receipt = creativeScenarioReplies(context.body).get(pending.callId)
      assert(receipt && !receipt.error && !receipt.isError, 'Read the actual original native result; never replay a missing or unknown tool call: ' + JSON.stringify({ pending, receipt }))
      state.linked.push({ ...pending, receipt: clone(receipt) })
      if (pending.tool === 'project_document') {
        assert(receipt.result?.documentId && Number.isSafeInteger(receipt.result.revision))
        state.documentId = receipt.result.documentId; state.documentRevision = receipt.result.revision
      }
      driver.pending = undefined; append(t, state, 'actual-original-tool-receipt-consumed')
    }
    const step = state.mainStep++
    // This is the official RuntimeDocumentNoProgress.native.test.ts stop route.
    // Already-known schema subsets/reordering cannot count as business progress.
    let tool, args
    if (step === 0) { tool = 'native_load_modules'; args = { modules: [], toolNames: ['project_document', 'project_context_read'] } }
    else if (step === 1) { tool = 'project_document'; args = { expectedRevision: 0, title: state.documentTitle, text: state.documentText } }
    else if (step >= 2 && step <= 4 || step === 7 || step === 8) {
      if (step >= 7) assert(observation.correction, 'The actual correction must survive known schema changes.')
      if (step === 2) {
        append(t, state, 'held-before-first-semantic-noop', { firstNoopHeld: true })
        await hold
        append(t, state, 'same-original-first-noop-released', { firstNoopReleased: true })
      }
      tool = 'project_document'; args = { documentId: state.documentId, expectedRevision: state.documentRevision, title: state.documentTitle, text: state.documentText }
    } else if (step === 5 || step === 6) {
      assert(observation.correction, 'Three actual native noops must put the correction into the real outgoing request.')
      tool = 'native_load_modules'; args = { modules: [], toolNames: step === 5 ? ['project_document'] : ['project_context_read', 'project_document'] }
    } else throw Error('The original no-progress input exceeded its known bounded stop route: ' + step)
    const call = context.call(tool, args); call.function.arguments = JSON.stringify({ input: args })
    driver.pending = { step, tool, args, callId: call.id }
    state.emitted.push(clone(driver.pending)); append(t, state, 'original-model-tool-call-before-return')
    return [call]
  }
  t.ux.selectCalls = router
  let terminal = false
  try {
    await t.check('S03-P-internal-stop-preserves-two-original-FIFO-followups', async () => {
      const actual = await t.s.app.evaluate(() => ({ fixtureUrl: process.env.HOODMAGIC_CREATIVE_FIXTURE_URL ?? null, providerChain: process.argv.includes('--provider-chain-test') }))
      assert.equal(actual.fixtureUrl, null); assert.equal(actual.providerChain, false)
      state.productionTransport = actual
      await selectConversation(t, t.identity?.sessionId ?? t.report.identity.sessionId)
      const before = await t.s.snapshot(), previous = new Set(before.sessions.map(row => row.id)), projectId = (t.identity ?? t.report.identity).projectId
      append(t, state, 'before-visible-independent-chat-create', { projectId, sessionCreationAttempted: true, existingSessionIds: [...previous] })
      const newChat = button(t.s.page, /^(新会话|New chat)$/u)
      assert.equal(await newChat.count(), 1, 'Use the one actual sidebar New chat control.')
      if (!await newChat.isVisible()) await t.s.click(button(t.s.page.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'open the actual narrow-window project drawer')
      await t.s.click(newChat, 'create one real independent internal-stop conversation through the sidebar control')
      const created = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !previous.has(row.id) && row.projectId === projectId && row.value.role === 'primary'), 'exact real new primary chat', 20000)
      append(t, state, 'independent-real-chat-recorded', { sessionId: created.id, created })
      await selectConversation(t, created.id)
      await native.policy(t, 'automatic')
      await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'select the already-proven existing normal V5 model')
      const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
      if (await search.count()) await search.fill(modelConfigId)
      await t.s.click(t.s.page.locator(`[role="option"][data-value="${modelConfigId}"]`), 'retain the exact normal V5 model configuration identity')
      await t.s.page.keyboard.press('Escape')
      const ready = await waitFor(async () => { const current = await readiness(t, created.id); return current.effectiveModel?.modelConfigId === modelConfigId && current.model.state === 'ready' && current.runtime.state === 'ready' && current.controls.canStart && current }, 'existing normal model/runtime are ready without a new test or install', 20000)
      const baselineGates = (await t.api({ type: 'effectGates', projectId, sessionId: created.id, includeResolved: true })).result
      assert.equal(baselineGates.filter(row => row.value.active).length, 0)
      append(t, state, 'ready-before-original-input', { readinessBefore: ready, baselineGates, documentTitle: 'Actual packaged internal-stop unchanged document ' + state.marker.slice(-10), documentText: 'Actual unchanged native document body; only this input stops, and both original FIFO followups must survive.', transportStart: t.dualModel.requests.length })
      await admit(t, state, 'current', state.marker + '_CURRENT Improve this native editable project document; preserve its source and read its result. This is an explicit bounded local deterministic no-progress exercise.', false)
      await waitFor(() => state.firstNoopHeld, 'first original semantic noop is held in actual model transport', 60000)
      assert.equal((await readiness(t, created.id)).controls.canQueue, true)
      await admit(t, state, 'followup1', 'UX_TEXT ' + state.marker + '_FOLLOWUP_1 Discuss the first already queued successor only; create no native work.', true)
      await admit(t, state, 'followup2', 'UX_TEXT ' + state.marker + '_FOLLOWUP_2 Discuss the second already queued successor only; create no native work.', true)
      const queued = await queue(t, created.id), ids = ['followup1', 'followup2'].map(kind => state.inputs[kind].turnId)
      assert.deepEqual(queued.map(row => row.operationId), ids)
      const heldFacts = facts(t, state)
      assert.equal(heldFacts.operations.find(row => row.id === state.inputs.current.turnId).value.phase, 'running')
      ids.forEach(id => assert.equal(heldFacts.operations.find(row => row.id === id).value.phase, 'queued'))
      append(t, state, 'two-original-FIFO-successors-held-before-release', { queueBeforeRelease: queued, heldFacts })
      await t.capture('r2-internal-stop-two-original-successors-queued-before-first-noop')
      append(t, state, 'before-release-of-the-existing-original-model-request')
      release()
      const finalFacts = await waitFor(() => {
        const value = facts(t, state), current = value.operations.find(row => row.id === state.inputs.current.turnId)
        if (current?.value.phase === 'reconciliation_required') throw Error('Original internal stop became a real unknown; retain it without replay.')
        const successors = ids.map(id => value.operations.find(row => row.id === id))
        for (const successor of successors) if (['failed', 'failed_before_submit', 'reconciliation_required', 'cancelled'].includes(successor?.value.phase)) throw Error('An original queued successor did not complete: ' + JSON.stringify(successor))
        const allPublished = ids.every(id => discussionPublished(value, id))
        return current?.value.phase === 'failed' && current.value.internalStopOperationId && successors.every(row => row?.value.phase === 'completed') && allPublished && value
      }, 'durable internal stop and both exact original successors complete without resume', 90000)
      terminal = true
      const current = finalFacts.operations.find(row => row.id === state.inputs.current.turnId), stops = finalFacts.operations.filter(row => row.value.kind === 'runtime_known_stop' && row.value.inputOperationId === current.id)
      assert.equal(stops.length, 1)
      const stop = stops[0], proof = stop.value.proof
      assert.equal(current.value.internalStopOperationId, stop.id); assert.equal(stop.value.phase, 'completed')
      assert.equal(proof.inputId, current.value.inputId); assert.equal(proof.sessionId, current.value.runtimeSessionId)
      assert.equal(proof.knownOutcomesOnly, true); assert.equal(proof.afterCorrectionCycles, 2); assert.equal(proof.code, 'runtime_no_progress_stopped')
      assert(proof.correction.requestFingerprint && proof.correction.transportedAt && proof.correction.protocol === 'chat_completions')
      assert.notEqual(current.value.stopRequested, true)
      assert(finalFacts.receipts.some(row => row.operationId === stop.id && row.result.operationId === stop.id && row.result.revision === stop.revision))
      const after = await currentSession(t, created.id), afterGates = (await t.api({ type: 'effectGates', projectId, sessionId: created.id, includeResolved: true })).result
      assert.notEqual(after.value.paused, true)
      assert.deepEqual(afterGates, baselineGates); assert.deepEqual(await queue(t, created.id), [])
      const document = (await t.s.snapshot()).documents.find(row => row.id === state.documentId)
      assert.equal(document.value.title, state.documentTitle); assert.equal(document.value.text, state.documentText); assert.equal(document.revision, 6)
      assert.equal(state.emitted.filter(row => row.tool === 'project_document').length, 6)
      assert.deepEqual(state.linked.filter(row => row.tool === 'project_document').slice(1, 4).map(row => row.receipt.result.revision), [2, 3, 4])
      const currentWire = state.wire.filter(row => row.kind === 'current')
      assert.equal(currentWire.length, 9)
      for (const step of [5, 6, 7, 8]) assert.equal(currentWire.find(row => row.step === step).correction, true)
      const progressAt = step => currentWire.find(row => row.step === step).facts.operations.find(row => row.value.kind === 'runtime_progress' && row.value.inputOperationId === current.id)?.value.state
      assert(progressAt(5)?.correction?.atObservation)
      assert(progressAt(6)?.correction?.transportedAt && progressAt(6).correction.requestFingerprint)
      assert.equal(progressAt(7).correction.requestFingerprint, progressAt(6).correction.requestFingerprint)
      assert.deepEqual(progressAt(7).loadedSchemas, progressAt(5).loadedSchemas)
      const stopEvents = finalFacts.events.filter(row => row.type === 'input_internally_stopped' && row.operationId === current.id)
      assert.equal(stopEvents.length, 1); assert.equal(stopEvents[0].data.stopOperationId, stop.id)
      const transition = (id, phase) => finalFacts.events.filter(row => row.type === 'conversation_projection' && row.data.turnId === id && row.data.type === 'status' && row.data.state === phase)
      const order = [stopEvents[0].sequence]
      for (const kind of ['current', 'followup1', 'followup2']) {
        const input = state.inputs[kind], operation = finalFacts.operations.find(row => row.id === input.turnId)
        assert.equal(after.value.messages.filter(row => row.role === 'user' && row.turnId === input.turnId && row.id === input.messageId).length, 1)
        assert.equal(finalFacts.events.filter(row => row.type === 'input_queued' && row.operationId === input.turnId).length, 1)
        assert.equal(transition(input.turnId, 'running').length, 1)
        assert(finalFacts.receipts.some(row => row.operationId === input.turnId && row.result.accepted))
        assert.equal(operation.value.withdrawnBeforeStart, undefined)
        if (kind !== 'current') {
          const answers = after.value.messages.filter(row => row.role === 'assistant' && row.turnId === input.turnId)
          assert.equal(answers.length, 1); assert(answers[0].text)
          assert(discussionPublished(finalFacts, input.turnId))
          assert.equal(state.wire.filter(row => row.kind === kind).length, 1)
          order.push(transition(input.turnId, 'running')[0].sequence, finalTexts(finalFacts, input.turnId)[0].sequence, transition(input.turnId, 'waiting_user')[0].sequence)
        }
      }
      assert(order.every((value, index) => index === 0 || value > order[index - 1]), 'The durable stop precedes successor 1 running/completed, then successor 2 running/completed.')
      const idsInSession = finalFacts.operations.filter(row => row.value.inputId && row.value.sessionId === created.id).map(row => row.id)
      assert.deepEqual(idsInSession.sort(), [state.inputs.current.turnId, ...ids].sort(), 'No replacement input, repair turn or duplicate user admission may hide the original stop.')
      const transport = t.dualModel.requests.slice(state.transportStart)
      append(t, state, 'original-internal-stop-and-original-FIFO-confirmed', { status: 'Passed', finalFacts, stop, document, sessionAfter: after, rawPaused: after.value.paused ?? null, normalizedPaused: after.value.paused === true, afterGates, fifoEventSequences: order, transport, originalNeverResubmitted: true,
        scenarios: [{ id: 'S03', subscenario: 'internal-stop-preserves-followups', layers: ['P'] }], autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun' })
      await t.capture('r2-internal-stop-proof-and-both-original-FIFO-completed')
      return clone(state)
    })
  } catch (error) {
    append(t, state, 'failed-originals-retained-never-resubmit', { status: 'Failed', error: String(error.stack ?? error) })
    throw error
  } finally {
    // Release only this exact existing local response wait. This is no new
    // send, Stop, resume or native request. If a driver fails while originals
    // are live, retain their marker-only router so no fallback can replace it.
    release()
    const currentFacts = state.sessionId ? facts(t, state) : undefined
    const attempted = Object.values(state.inputs)
    const settled = attempted.every(input => input.turnId && ['completed', 'failed', 'failed_before_submit', 'cancelled', 'reconciliation_required'].includes(currentFacts?.operations.find(row => row.id === input.turnId)?.value.phase))
    if (terminal || !attempted.length || settled) {
      t.ux.selectCalls = prior
      if (originalPolicy) await native.policy(t, originalPolicy)
      append(t, state, 'original-router-restored-after-terminal-observation', { markerRouterRetained: false })
    } else append(t, state, 'existing-live-originals-retain-marker-only-router', { markerRouterRetained: true, localRecovery: 'Only inspect(t). The exact original marker router remains installed for its existing invocations; unrelated inputs still delegate to the prior router. Do not send any replacement input.' })
  }
  return t
}

module.exports = { run, inspect, verifyExisting }
