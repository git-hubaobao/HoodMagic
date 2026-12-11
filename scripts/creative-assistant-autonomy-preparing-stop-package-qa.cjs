'use strict'

// The parent owns the actual packaged App. One fresh chat, one visible Send,
// at most one visible Stop. No runtime/model delay, routing override, SDK,
// provider setup, private IPC, store write, retry or replacement admission.
// The one exact Main objective gets an immediate empty tool list if it reaches
// the existing model fixture. This adds no hold or timing expansion.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const clone = value => JSON.parse(JSON.stringify(value))
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const fileHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const requestBox = t => t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true })
const terminal = phase => ['cancelled', 'completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(phase)
const pause = ms => new Promise(done => setTimeout(done, ms))

function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  for (const [base, target] of [[evidenceRoot, output], [path.join(root, 'tmp/creative-runtime'), profile]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only the task-owned output and isolated profile.')
  }
  return { output, profile, database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite'),
    checkpoint: path.join(output, 'preparing-stop-original-checkpoint.jsonl') }
}
function identity(t) {
  const value = t.identity ?? t.report.identity
  assert(value?.projectId, 'Reuse the existing task project identity.')
  return { projectId: value.projectId, anchorSessionId: value.sessionId ?? null }
}
function append(t, state, stage, extra = {}) {
  Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(clone(state)) + '\n')
  t.report.r2PreparingStop = state
  const row = t.report.checks.find(value => value.id === state.checkId)
  if (row) { row.status = state.status; row.result = state.result ?? { scope: 'one-original-preparing-stop-in-progress', stage }; if (state.finishedAt) row.finishedAt = state.finishedAt }
  t.save()
}
function sqlFacts(t, projectId, sessionId) {
  const database = locations(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1500'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const read = name => db.prepare(`SELECT * FROM creative_${name} WHERE project_id=? ORDER BY id`).all(projectId).map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const allOperations = read('operation'), sessions = read('session'), documents = read('document')
    const unknowns = allOperations.filter(row => ['unknown', 'reconciliation_required'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
    const unknownOwners = new Set(unknowns.map(row => row.value.sessionId ?? row.value.scope?.sessionId).filter(Boolean))
    const gates = allOperations.filter(row => row.value.kind === 'effect_reconciliation_gate')
    const operations = sessionId ? allOperations.filter(row => row.value.sessionId === sessionId || row.value.scope?.sessionId === sessionId) : []
    const events = db.prepare('SELECT sequence,project_id,session_id,operation_id,type,data_json,created_at FROM creative_events WHERE project_id=? ORDER BY sequence').all(projectId)
      .map(row => ({ ...row, data: JSON.parse(row.data_json) }))
    const ownedEvents = events.filter(row => sessionId && row.session_id === sessionId)
    const oldDocumentEvents = events.filter(row => row.type === 'document_saved')
    const operationIds = new Set([...operations.map(row => row.id), ...ownedEvents.map(row => row.operation_id).filter(Boolean)])
    const receipts = db.prepare('SELECT operation_id,fingerprint,result_json,created_at FROM creative_receipts ORDER BY operation_id').all()
      .filter(row => operationIds.has(row.operation_id) || [...operationIds].some(id => row.operation_id.startsWith(id + ':'))).map(row => ({ ...row, result: JSON.parse(row.result_json) }))
    db.exec('COMMIT')
    return { database, documents, unknowns, gates, protectedUnknownSessions: sessions.filter(row => unknownOwners.has(row.id)),
      sessions: sessions.map(row => ({ id: row.id, revision: row.revision, role: row.value.role, lifecycle: row.value.lifecycle ?? null })),
      owner: sessions.find(row => row.id === sessionId) ?? null, operations, events: ownedEvents, receipts, oldDocumentEvents }
  } finally { db.close() }
}
async function modelFacts(t) {
  assert(Array.isArray(t.fixture?.evidence) && Array.isArray(t.dualModel?.requests), 'Keep the existing local model ledgers; do not create a provider or fixture.')
  return { fixtureRequestCount: await t.s.modelRequestCount(), fixtureEvidenceCount: t.fixture.evidence.length,
    normalRequestCount: t.dualModel.requests.length, fixtureEvidence: clone(t.fixture.evidence), normalRequests: clone(t.dualModel.requests) }
}
async function observe(t, state) {
  const facts = sqlFacts(t, state.projectId, state.sessionId)
  const [model, gates, readiness, queue] = await Promise.all([
    modelFacts(t), t.api({ type: 'effectGates', projectId: state.projectId, includeResolved: true }).then(value => value.result),
    state.sessionId ? t.api({ type: 'readiness', sessionId: state.sessionId }).then(value => value.result) : undefined,
    state.sessionId ? t.api({ type: 'inputQueue', sessionId: state.sessionId, includeWithdrawn: true }).then(value => value.result) : undefined,
  ])
  return { observedAt: new Date().toISOString(), facts, model, gates, ...(readiness ? { readiness } : {}), ...(queue ? { queue } : {}) }
}
function assertProtected(state, observed) {
  const before = state.baseline, after = observed.facts
  assert.deepEqual(after.documents, before.facts.documents, 'Every existing native document/revision/original must remain unchanged.')
  assert.deepEqual(after.oldDocumentEvents, before.facts.oldDocumentEvents, 'No existing native save history may change.')
  assert.deepEqual(after.unknowns, before.facts.unknowns, 'All existing unknown operations keep the same complete rows and identities.')
  assert.deepEqual(after.gates, before.facts.gates, 'No existing unknown gate may change or disappear.')
  assert.deepEqual(after.protectedUnknownSessions, before.facts.protectedUnknownSessions, 'Every pre-existing unknown owner retains its full original session.')
  assert.deepEqual(observed.gates, before.gates, 'Public original effect gates must agree with the unchanged durable gates.')
  const oldSessions = new Set(before.facts.sessions.map(row => row.id))
  assert.deepEqual(after.sessions.filter(row => oldSessions.has(row.id)), before.facts.sessions, 'No pre-existing session identity, revision or lifecycle may change.')
}
function originalInput(facts, state) {
  const inputs = facts.operations.filter(row => row.value.sessionId === state.sessionId && row.value.inputId && !row.value.workItemId)
  assert(inputs.length <= 1, 'The independent chat may receive only one original input; no replacement or successor.')
  if (inputs[0]) assert.equal(inputs[0].value.text, state.inputText, 'Never substitute an old input or another objective.')
  return inputs[0]
}
function runningEvidence(facts, input) {
  return facts.events.filter(row => row.operation_id === input?.id && row.type === 'conversation_projection' && row.data.type === 'status' && row.data.state === 'running')
}
function currentObjective(body, userText) {
  const text = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('\n') : ''
  const messages = Array.isArray(body?.messages) ? body.messages : Array.isArray(body?.input) ? body.input : undefined
  const contents = messages ? [...messages].reverse().filter(row => row.role === 'user').map(row => text(row.content)) : [text(userText)]
  for (const content of contents) for (const line of content.split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const objective = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof objective, 'string', 'Only the latest Main execution objective can select this safe no-tool response.')
    return objective
  }
  return undefined
}
function existing(t) {
  const files = locations(t), bytes = fs.readFileSync(files.checkpoint)
  const lines = bytes.toString('utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(lines.length, 'An empty reserved checkpoint forbids another New chat or Send.')
  const state = JSON.parse(lines.at(-1)); assert.equal(state.profile, files.profile)
  return { state, checkpoint: files.checkpoint, checkpointSha256: fileHash(files.checkpoint) }
}
async function inspect(t) {
  const files = locations(t), source = fs.existsSync(files.checkpoint) ? existing(t) : null
  const state = source?.state ?? { ...identity(t), sessionId: null }
  const observation = await observe(t, state)
  const result = { status: 'Passed', scope: 'read-only-preparing-stop-inspection-only', scenarioStatus: source?.state.status ?? 'Unrun',
    existingAttempt: !!source, originalCheckpoint: source?.checkpoint ?? null, originalCheckpointSha256: source?.checkpointSha256 ?? null,
    configuration: { modelFixtureStatus: t.dualModel?.status ?? null, modelConfigId: t.dualModel?.configuration?.a?.modelConfigId ?? null,
      projectId: state.projectId, profile: files.profile, sessionId: state.sessionId ?? null, originalInputId: state.inputId ?? null }, observation,
    boundary: 'Only public owning-App reads and read-only isolated-profile SQLite. No navigation, New chat, Send, Stop, model routing, native writes, replay or gate release. An inspection Passed does not pass preparation Stop.' }
  if (source) assert.equal(fileHash(source.checkpoint), source.checkpointSha256)
  const file = path.join(files.output, `preparing-stop-readonly-inspection-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  return { ...result, file }
}
async function openExactProject(t, state) {
  const p = t.s.page
  await t.s.click(button(p.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u), 'open the actual assistant before the one preparing-stop attempt')
  await p.getByTestId('creative-assistant').waitFor({ state: 'visible' })
  const menu = button(p.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u)
  await menu.waitFor({ state: 'attached' })
  if (!await menu.isVisible()) await t.s.click(button(p.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'show the actual task project drawer')
  await menu.waitFor({ state: 'visible' })
  await t.s.click(p.locator(`[data-testid="creative-project-row"][data-project-id="${state.projectId}"]`), 'select the exact existing task project')
  await waitFor(async () => {
    const selected = await composer(t).getAttribute('data-session-id')
    return selected && (await t.s.snapshot()).sessions.some(row => row.id === selected && row.projectId === state.projectId)
  }, 'actual selected composer belongs to the existing task project', 15000)
}
async function chooseExistingModel(t, state) {
  const current = (await t.s.snapshot()).sessions.find(row => row.id === state.sessionId)
  assert(current && current.projectId === state.projectId && !current.value.runtimeSessionId && !current.value.runtimeBinding, 'The new real UI chat must have no prior runtime session or binding.')
  if (current.value.modelId !== state.modelConfigId) {
    await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose the already authorized ordinary V5 model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(state.modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${state.modelConfigId}"]`), 'select the existing exact model configuration without changing its provider')
    await t.s.page.keyboard.press('Escape')
  }
  await waitFor(async () => {
    const ready = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result
    return ready.effectiveModel?.modelConfigId === state.modelConfigId && ready.controls?.canStart && ready
  }, 'one fresh chat is ready with the existing proven local model', 15000)
}
async function clickStopOnce(t, state, reason) {
  assert(!state.stopPointerAttempted, 'Never retry or replace an uncertain Stop control request.')
  assert.equal(await composer(t).getAttribute('data-session-id'), state.sessionId)
  const stop = button(composer(t), /^(停止此会话|Stop this chat)$/u)
  if (!await stop.isVisible() || !await stop.isEnabled()) return false
  append(t, state, 'before-single-owned-stop-pointer', { stopPointerAttempted: true, stopReason: reason, stopPointerStartedAt: new Date().toISOString() })
  // No locator retry loop can transform an absent preparing control into a
  // later running control. The terminal proof decides which boundary won.
  await stop.click({ timeout: 4000 })
  append(t, state, 'single-owned-stop-pointer-completed', { stopPointerCompletedAt: new Date().toISOString() })
  return true
}
async function settleOrStopOwnInput(t, state) {
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    const facts = sqlFacts(t, state.projectId, state.sessionId), input = originalInput(facts, state)
    if (input?.value.phase === 'reconciliation_required') return { status: 'Blocked', scope: 'same-original-new-unknown-only', phase: input.value.phase,
      reason: 'The one new original input is unknown. Preserve its original operation/gate; no Stop retry, resume, replacement or reconciliation is permitted by this helper.' }
    if (input && terminal(input.value.phase)) return { status: 'Passed', scope: 'owned-new-input-settled-only', phase: input.value.phase }
    if (input?.value.phase === 'stopping' || facts.owner?.value.paused) { await pause(60); continue }
    if (!state.stopPointerAttempted && input && await clickStopOnce(t, state, 'missed-real-preparing-window-safe-stop-of-this-new-input-only')) { await pause(30); continue }
    await pause(60)
  }
  return { status: 'Blocked', scope: 'owned-new-input-only', reason: state.stopPointerAttempted
    ? 'The single Stop has an unconfirmed terminal outcome. Inspect its same original control/input; never retry or change its identity.'
    : 'The original new input did not expose an actionable Stop in the bounded interval. Inspect it in its owning chat; no replacement input or private control was used.' }
}
async function run(t) {
  const files = locations(t)
  if (fs.existsSync(files.checkpoint)) return inspect(t)
  assert(t.dualModel?.status === 'Passed' && t.dualModel.configuration?.a?.modelConfigId, 'Reuse only the existing proven ordinary V5 model configuration.')
  assert.equal(typeof t.ux?.selectCalls, 'function', 'Retain the existing model router unchanged.')
  const originalRouter = t.ux.selectCalls, nonce = randomUUID().replaceAll('-', '')
  fs.closeSync(fs.openSync(files.checkpoint, 'wx'))
  const state = { schemaVersion: '2026-11-17.preparing-stop.1', status: 'Unrun', checkId: 'V04-P-stop-during-real-claimed-preparation-original-once',
    ...identity(t), sessionId: null, profile: files.profile, packageIdentity: clone(t.report.packageIdentity), modelConfigId: t.dualModel.configuration.a.modelConfigId,
    marker: 'R2_PREPARING_STOP_' + nonce, inputText: 'UX_TEXT R2_PREPARING_STOP_' + nonce + ' Discuss this short text only. Do not create, save, modify, generate, upload or delegate any native work.',
    newChatAttempted: false, sendAttempted: false, stopPointerAttempted: false, samples: [],
    boundary: 'P only. One independent visible New chat, one visible Send through the actual package/Main/preload/SQLite and existing fixed official runtime/local deterministic model. Only this exact Main executionObjective receives an immediate empty tool list if dispatched; every other model request uses the prior router. Zero model holds, delay injection, SDK, new provider, real inference, paid media, OAuth, upload, private IPC/store writes, old unknown retry or gate release. A missed preparation window is Unrun even if running Stop succeeds.' }
  const router = async context => {
    if (!Array.isArray(context.body?.tools) || context.body.tools.length === 0 || currentObjective(context.body, context.userText) !== state.inputText) return originalRouter(context)
    const wireFile = path.join(files.output, `preparing-stop-only-original-wire-${context.requestIndex}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(wireFile, JSON.stringify(context.body, null, 2), { flag: 'wx' })
    ;(state.safeNoToolResponses ??= []).push({ requestIndex: context.requestIndex, requestSha256: hash(context.body), wireFile, observedAt: new Date().toISOString(), executionObjective: state.inputText, returnedTools: 0, injectedDelayMs: 0 })
    append(t, state, 'only-original-goal-immediate-no-tool-model-response')
    return []
  }
  const restoreRouterIfKnownSettled = () => {
    if (t.ux.selectCalls !== router) return { status: 'Passed', restored: t.ux.selectCalls === originalRouter, scope: 'this-helper-did-not-own-current-router' }
    const facts = state.sessionId ? sqlFacts(t, state.projectId, state.sessionId) : null
    const input = facts ? originalInput(facts, state) : null
    if (!state.sendAttempted || input && ['cancelled', 'completed', 'failed', 'failed_before_submit'].includes(input.value.phase)) {
      t.ux.selectCalls = originalRouter
      return { status: 'Passed', restored: true, originalInputId: input?.id ?? null, originalPhase: input?.value.phase ?? null }
    }
    return { status: 'Blocked', restored: false, originalInputId: input?.id ?? null, originalPhase: input?.value.phase ?? null,
      reason: 'Keep only this exact-objective no-tool route while the original admission is active, uncertain or unknown. Inspect its original identity; never resend or release its gate.' }
  }
  t.report.checks.push({ id: state.checkId, status: 'Unrun', startedAt: new Date().toISOString() })
  append(t, state, 'checkpoint-reserved-before-any-control-or-input')
  let failure
  try {
    state.baseline = await observe(t, state)
    assert(!state.baseline.model.normalRequests.some(row => row.state === 'received'), 'Do not race an existing local model request or release its response.')
    append(t, state, 'original-unknown-gates-documents-and-model-counters-frozen')
    await openExactProject(t, state)
    append(t, state, 'before-only-new-chat', { newChatAttempted: true })
    await t.s.click(button(t.s.page, /^(新会话|New chat)$/u).first(), 'create exactly one independent preparing-stop chat')
    const oldIds = new Set(state.baseline.facts.sessions.map(row => row.id))
    const created = await waitFor(async () => {
      const rows = (await t.s.snapshot()).sessions.filter(row => row.projectId === state.projectId && row.value.role === 'primary' && !oldIds.has(row.id))
      assert(rows.length <= 1, 'The helper must not create more than one chat.')
      return rows[0]
    }, 'the one new UI chat identity', 20000)
    state.sessionId = created.id
    await waitFor(async () => await composer(t).getAttribute('data-session-id') === state.sessionId, 'the actual new owning composer', 15000)
    append(t, state, 'new-ui-chat-identity-recorded')
    await chooseExistingModel(t, state)
    await requestBox(t).fill(state.inputText)
    state.beforeSend = await observe(t, state); assertProtected(state, state.beforeSend)
    assert(!state.beforeSend.facts.owner.value.runtimeSessionId && !state.beforeSend.facts.owner.value.runtimeBinding)
    assert.equal(state.beforeSend.facts.operations.filter(row => row.value.inputId).length, 0)
    assert.equal(state.beforeSend.model.fixtureRequestCount, state.baseline.model.fixtureRequestCount)
    assert.equal(state.beforeSend.model.normalRequestCount, state.baseline.model.normalRequestCount)
    t.ux.selectCalls = router
    append(t, state, 'exact-original-no-tool-route-installed-without-hold')
    append(t, state, 'before-only-visible-send', { sendAttempted: true })
    await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send the one original cold-runtime preparation goal')
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      const facts = sqlFacts(t, state.projectId, state.sessionId), input = originalInput(facts, state)
      if (input && !state.inputId) { state.inputId = input.id; state.runtimeInputId = input.value.inputId; append(t, state, 'only-original-input-identity-recorded') }
      const ready = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result
      const uiState = await composer(t).getAttribute('data-run-state')
      const stop = button(composer(t), /^(停止此会话|Stop this chat)$/u)
      const sample = { observedAt: new Date().toISOString(), input: input ? { id: input.id, revision: input.revision, phase: input.value.phase, claim: input.value.inputClaim ?? null, runtimeSessionId: input.value.runtimeSessionId ?? null, runtimeKey: input.value.runtimeKey ?? null } : null,
        readiness: ready, ui: { sessionId: await composer(t).getAttribute('data-session-id'), state: uiState, stopVisible: await stop.isVisible(), stopEnabled: await stop.isVisible() && await stop.isEnabled() } }
      state.samples.push(sample)
      const candidate = input?.value.phase === 'queued' && input.value.inputClaim?.claimId && ready.run.state === 'submitting'
        && ready.run.turnId === input.id && ready.admission?.operationId === input.id && ready.admission.state === 'claimed'
        && ready.admission.claimId === input.value.inputClaim.claimId && ready.controls?.canStop === true
        && sample.ui.sessionId === state.sessionId && uiState === 'submitting' && sample.ui.stopVisible && sample.ui.stopEnabled
      if (candidate) {
        append(t, state, 'genuine-claimed-preparing-main-and-visible-stop-observed', { preparingCandidate: { sample, operation: input, facts } })
        await clickStopOnce(t, state, 'actual-Main-claimed-queued-and-visible-preparing-Stop')
        break
      }
      if (input && input.value.phase !== 'queued') { append(t, state, 'real-preparation-window-missed', { missedWindowReason: 'The same original input left queued preparation before a matching actual control/Main observation.' }); break }
      await pause(25)
    }
    if (!state.preparingCandidate && !state.missedWindowReason) append(t, state, 'real-preparation-window-not-observed', { missedWindowReason: 'No simultaneous claimed queued/Main readiness/visible preparation Stop appeared within the bounded original observation.' })
  } catch (error) {
    failure = error
    append(t, state, 'original-attempt-error-preserved-before-owned-cleanup', { status: 'Failed', error: String(error.stack ?? error) })
  }
  try {
    if (state.sessionId && state.sendAttempted) state.safeDisposition = await settleOrStopOwnInput(t, state)
    const observed = await observe(t, state)
    assert(t.ux.selectCalls === router || t.ux.selectCalls === originalRouter, 'Never overwrite a later owner of the local model router.')
    assertProtected(state, observed)
    const input = state.sessionId ? originalInput(observed.facts, state) : null
    if (input) { state.inputId ??= input.id; state.runtimeInputId ??= input.value.inputId }
    const running = input ? runningEvidence(observed.facts, input) : []
    const runningReceipts = input ? observed.facts.receipts.filter(row => row.operation_id === input.id + ':running') : []
    const noModelDispatch = observed.model.fixtureRequestCount === state.beforeSend?.model.fixtureRequestCount
      && observed.model.fixtureEvidenceCount === state.beforeSend?.model.fixtureEvidenceCount
      && observed.model.normalRequestCount === state.beforeSend?.model.normalRequestCount
    const noDispatchIdentity = input && !input.value.runtimeSessionId && !input.value.runtimeKey && !input.value.contextEnvelope?.dispatch
    const genuineWithdrawal = input?.value.phase === 'cancelled' && input.value.withdrawnBeforeStart === true && input.value.withdrawalReason === 'session_stop'
      && typeof input.value.withdrawnByOperationId === 'string' && !!input.value.withdrawnByOperationId && observed.facts.owner?.value.paused === true
    const stopOperationId = genuineWithdrawal ? input.value.withdrawnByOperationId : null
    const withdrawalEvents = observed.facts.events.filter(row => row.operation_id === stopOperationId && row.type === 'inputs_withdrawn' && row.data.inputOperationIds?.includes(input?.id))
    const stopReceipts = observed.facts.receipts.filter(row => row.operation_id === stopOperationId && row.result?.action === 'stop' && row.result.scope === 'session' && row.result.sessionId === state.sessionId)
    const admissionEvents = observed.facts.events.filter(row => row.operation_id === input?.id && row.type === 'input_queued')
    const originalMessages = observed.facts.owner?.value.messages.filter(row => row.role === 'user' && row.turnId === input?.id && row.text === state.inputText) ?? []
    const passed = !failure && state.preparingCandidate && state.stopPointerCompletedAt && genuineWithdrawal && noModelDispatch && noDispatchIdentity
      && running.length === 0 && runningReceipts.length === 0 && withdrawalEvents.length === 1 && stopReceipts.length === 1 && admissionEvents.length === 1 && originalMessages.length === 1
    const status = failure ? 'Failed' : passed ? 'Passed' : 'Unrun'
    const reason = passed ? 'The same genuine claimed queued input was withdrawn by its actual session Stop before runtime/model submission.'
      : failure ? 'The original driver or protected-state assertion failed; original failure and cleanup observations remain preserved.'
      : 'The actual preparation boundary was not proven. This includes a running dispatch winning the race after a preparation observation. The original new input was not replayed or replaced.'
    state.result = { status, layers: ['P'], scope: 'V04 preparing Stop only; no running hold substitutes this boundary', reason,
      projectId: state.projectId, sessionId: state.sessionId, originalInputId: state.inputId ?? null, runtimeInputId: state.runtimeInputId ?? null,
      preparingCandidate: state.preparingCandidate ?? null, stopPointerAttempted: state.stopPointerAttempted, stopPointerCompletedAt: state.stopPointerCompletedAt ?? null,
      genuineWithdrawal: !!genuineWithdrawal, noModelDispatch, noDispatchIdentity: !!noDispatchIdentity, runningEvents: running, runningReceipts,
      stopOperationId, withdrawalEvents, stopReceipts, admissionEvents, originalMessages, safeNoToolResponses: state.safeNoToolResponses ?? [],
      safeDisposition: state.safeDisposition ?? { status: 'Unrun', reason: 'No new input identity was admitted or available for an owned Stop.' }, observation: observed,
      newChatAttempts: state.newChatAttempted ? 1 : 0, sendAttempts: state.sendAttempted ? 1 : 0, stopPointerAttempts: state.stopPointerAttempted ? 1 : 0,
      realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', boundary: state.boundary }
    state.result.routerDisposition = restoreRouterIfKnownSettled()
    append(t, state, 'original-preparing-stop-final-classification', { status, finishedAt: new Date().toISOString() })
    const resultFile = path.join(files.output, `preparing-stop-original-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(resultFile, JSON.stringify(clone(state.result), null, 2), { flag: 'wx' })
    append(t, state, 'original-result-file-recorded', { resultFile })
    if (state.sessionId) {
      try { await t.capture('r2-preparing-stop-original-' + status.toLowerCase()); append(t, state, 'original-final-ui-captured') }
      catch (captureError) { append(t, state, 'original-capture-error-preserved', { captureError: String(captureError.stack ?? captureError) }) }
    }
    return { ...clone(state.result), resultFile, checkpoint: files.checkpoint, checkpointSha256: fileHash(files.checkpoint) }
  } catch (error) {
    let routerDisposition
    try { routerDisposition = restoreRouterIfKnownSettled() } catch (routerError) { routerDisposition = { status: 'Blocked', restored: false, error: String(routerError.stack ?? routerError) } }
    append(t, state, 'original-final-observation-error-no-retry', { status: 'Failed', finalError: String(error.stack ?? error), routerDisposition, finishedAt: new Date().toISOString() })
    throw error
  }
}

module.exports = { run, inspect }
