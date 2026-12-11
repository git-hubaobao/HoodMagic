'use strict'

// The caller owns the existing packaged App, official runtime and loopback model.
// Only visible user controls mutate sessions/queues; SQLite reads are read-only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u, request: /^(创作需求|Creative request)$/u,
  send: /^(发送|Send)$/u, queue: /^(加入队列|Queue input)$/u,
  stop: /^(停止此会话|Stop this chat)$/u, resume: /^(继续此会话|Continue chat)$/u,
}
const button = (p, name) => p.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const session = async (t, id) => (await t.s.snapshot()).sessions.find(value => value.id === id)
const readiness = async (t, id) => (await t.api({ type: 'readiness', sessionId: id })).result
const queue = async (t, id) => (await t.api({ type: 'inputQueue', sessionId: id })).result
function stored(t, projectId) {
  const profile = path.resolve(t.media.profile), relative = path.relative(path.join(root, 'tmp/creative-runtime'), profile)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Read only this task-owned isolated profile')
  const database = path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite')
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000')
    const operations = db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=?').all(projectId).map(row => {
      const value = JSON.parse(row.value_json)
      return { id: row.id, revision: row.revision, phase: value.phase, sessionId: value.sessionId, inputId: value.inputId,
        text: value.text, queueOrder: value.queueOrder, runtimeSessionId: value.runtimeSessionId, runtimeKey: value.runtimeKey,
        stopRequested: value.stopRequested, withdrawnBeforeStart: value.withdrawnBeforeStart, withdrawalReason: value.withdrawalReason,
        context: value.context, lastDraftRecoveredAt: value.lastDraftRecoveredAt, modelConfigId: value.frozenInput?.modelConfigId,
        configurationFingerprint: value.frozenInput?.configurationFingerprint }
    }).filter(value => value.inputId)
    const ids = new Set(operations.map(value => value.id))
    const receipts = db.prepare('SELECT operation_id,result_json FROM creative_receipts').all().filter(row => ids.has(row.operation_id)).map(row => ({ operationId: row.operation_id, result: JSON.parse(row.result_json) }))
    const events = db.prepare('SELECT sequence,session_id,operation_id,type,data_json FROM creative_events WHERE project_id=? ORDER BY sequence').all(projectId).map(row => {
      const data = JSON.parse(row.data_json)
      return { sequence: row.sequence, sessionId: row.session_id, operationId: row.operation_id, type: row.type,
        turnId: data.turnId, publicType: row.type === 'conversation_projection' ? data.type : undefined,
        state: row.type === 'conversation_projection' ? data.state : undefined }
    })
    return { database, operations, receipts, events }
  } finally { db.close() }
}
function holds(t) {
  const entries = new Map(), observed = []
  const add = token => {
    let release
    const promise = new Promise(resolve => { release = resolve })
    const value = { token, entered: false, requests: [], released: false, release: () => { value.released = true; release() } }
    entries.set(token, { value, promise }); return value
  }
  t.configure({ controlHold: async ({ userText, requestIndex }) => {
    const item = [...entries.values()].find(item => userText.includes('UX_CONTROL_HOLD ' + item.value.token))
    assert(item, 'Every held model request must belong to an explicit test gate')
    item.value.entered = true; item.value.requests.push(requestIndex); observed.push({ token: item.value.token, requestIndex, at: new Date().toISOString() })
    await item.promise
  } })
  return { add, observed, release: () => { for (const { value } of entries.values()) value.release(); t.configure({ controlHold: undefined }) } }
}
async function assistant(t) {
  await t.s.click(t.s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'return to actual Creative Assistant')
  const context = t.s.page.locator('.creative-context')
  if (await context.count()) await t.s.click(context.getByRole('button', { name: /^(关闭|Close)$/u, exact: true }).first(), 'close context panel before session controls')
}
async function select(t, id) {
  const p = t.s.page, row = p.locator(`[data-testid="creative-session-row"][data-session-id="${id}"]`)
  const target = await session(t, id)
  assert(target?.projectId, 'Select a real persisted session with its exact parent project')
  await p.getByTestId('creative-assistant').waitFor()
  const parent = p.locator(`[data-testid="creative-project-row"][data-project-id="${target.projectId}"]`)
  await parent.waitFor({ state: 'attached', timeout: 20000 })
  if (!await p.locator('.creative-tree').isVisible()) await t.s.click(p.locator('.creative-tree-toggle'), 'open project and session navigation')
  if (!await row.isVisible()) await t.s.click(parent, 'select the exact persisted parent project')
  await row.waitFor({ state: 'visible', timeout: 20000 })
  await t.s.click(row, 'select exact session ' + id)
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === id, 'exact selected session')
}
async function newSession(t) {
  const old = new Set((await t.s.snapshot()).sessions.map(value => value.id))
  await t.s.click(t.s.page.getByRole('button', { name: /^(新会话|New chat)$/u, exact: true }), 'create a separate primary chat through the current project sidebar')
  return waitFor(async () => {
    const created = (await t.s.snapshot()).sessions.find(value => !old.has(value.id) && value.projectId === (t.identity ?? t.report.identity).projectId && value.value.role === 'primary')
    return created && await composer(t).getAttribute('data-session-id') === created.id ? created : false
  }, 'new independent primary chat')
}
async function send(t, id, text, queued = false) {
  assert.equal(await composer(t).getAttribute('data-session-id'), id)
  const previousTurns = new Set((await session(t, id)).value.messages.map(message => message.turnId))
  await t.s.page.getByRole('textbox', { name: labels.request, exact: true }).fill(text)
  await t.s.click(button(composer(t), queued ? labels.queue : labels.send), queued ? 'queue input in the current conversation' : 'send input to the real official runtime')
  return waitFor(async () => {
    const current = await session(t, id), message = current.value.messages.find(value => value.role === 'user' && value.text === text && !previousTurns.has(value.turnId))
    return message?.turnId || false
  }, 'durable input receipt and user transcript')
}
async function chooseModel(t, id, useDefault) {
  await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose the model for this exact chat')
  await t.s.click(t.s.page.getByRole('option', { name: useDefault ? /^(继承默认|Use default)/u : /^Local acceptance model · (可用|Ready)(: (可用|Ready))?$/u }).first(), useDefault ? 'inherit actual configured default' : 'select exact fixture model')
  await t.s.page.keyboard.press('Escape')
  await waitFor(async () => (await session(t, id)).value.modelId === (useDefault ? '' : 'fixture-agent'), 'persistent session model selection')
  const ready = await readiness(t, id)
  assert.equal(ready.effectiveModel.modelConfigId, 'fixture-agent')
  return ready.effectiveModel
}
async function publicEvents(t, id) {
  let afterSequence = 0; const events = []
  for (;;) {
    const page = (await t.api({ type: 'conversationEvents', sessionId: id, afterSequence, limit: 200 })).result
    assert(page.events.every(event => event.sessionId === id), 'Main must filter session ownership before pagination')
    events.push(...page.events)
    if (page.events.length < 200 || page.lastSequence <= afterSequence) break
    afterSequence = page.lastSequence
  }
  return events
}
async function run(t) {
  const h = holds(t), suffix = randomUUID().slice(0, 8), aGate = h.add('A_' + suffix), bGate = h.add('B_' + suffix), qGate = h.add('Q_' + suffix)
  const result = { boundary: 'Actual packaged App + official OpenCode + production Main/preload/SQLite; local scripted single fixture-agent model, zero paid provider requests', modelSwitchToDifferentModel: 'Unrun' }
  let a, b, aTurn, bTurn, kept, withdrawn
  try {
    await assistant(t)
    await t.check('C01-D03-official-runtime-independent-primary-chat-admission', async () => {
      a = await newSession(t); const modelA = await chooseModel(t, a.id, false)
      aTurn = await send(t, a.id, `UX_CONTROL_HOLD ${aGate.token} Hold A until stopped.`)
      await waitFor(() => aGate.entered, 'official runtime A reached the model endpoint')
      b = await newSession(t); const modelB = await chooseModel(t, b.id, true)
      bTurn = await send(t, b.id, `UX_CONTROL_HOLD ${bGate.token} B must survive stopping A.`)
      await waitFor(() => bGate.entered, 'official runtime B reached the model while A is still held')
      const fact = stored(t, (t.identity ?? t.report.identity).projectId), opA = fact.operations.find(op => op.id === aTurn), opB = fact.operations.find(op => op.id === bTurn)
      assert.equal(opA.phase, 'running'); assert.equal(opB.phase, 'running')
      assert.notEqual(opA.runtimeSessionId, opB.runtimeSessionId); assert.notEqual(opA.runtimeKey, opB.runtimeKey)
      assert.equal(opA.modelConfigId, 'fixture-agent'); assert.equal(opB.modelConfigId, 'fixture-agent')
      assert.notEqual(opA.configurationFingerprint, undefined); assert.equal(aGate.released, false); assert.equal(bGate.released, false)
      assert(fact.receipts.some(receipt => receipt.operationId === aTurn && receipt.result.accepted)); assert(fact.receipts.some(receipt => receipt.operationId === bTurn && receipt.result.accepted))
      await t.capture('controls-01-real-concurrent-sessions')
      Object.assign(result, { projectId: (t.identity ?? t.report.identity).projectId, sessionA: a.id, sessionB: b.id, turnA: aTurn, turnB: bTurn, modelA, modelB })
      return { ...result, observed: h.observed, operations: [opA, opB], modelChoicesBoundary: 'Default inheritance and explicit fixture-agent proved; two distinct model bindings remain Unrun because the model fixture exposes one actual model.' }
    })
    await t.check('D03-persistent-queue-edit-withdraw-and-history', async () => {
      await select(t, a.id)
      await waitFor(async () => await composer(t).getAttribute('data-run-state') === 'running', 'queue control in running A')
      const original = `UX_CONTROL_HOLD Q_OLD_${suffix} This queued text must be edited.`
      kept = await send(t, a.id, original, true)
      withdrawn = await send(t, a.id, `UX_CONTROL_HOLD REMOVED_${suffix} This queued input must never execute.`, true)
      let pending = await queue(t, a.id); assert.deepEqual(pending.map(input => input.operationId), [kept, withdrawn])
      const card = t.s.page.locator(`[data-input-operation="${kept}"]`), edited = `UX_CONTROL_HOLD ${qGate.token} Edited queued input.`
      await t.s.click(button(card, /^(编辑|Edit)$/u), 'edit a durable queued input')
      await card.getByRole('textbox', { name: /^(编辑排队输入|Edit queued input)$/u, exact: true }).fill(edited)
      await t.s.click(button(card, /^(保存排队输入|Save queued input)$/u), 'save edited queued input with Main CAS')
      await t.s.click(button(t.s.page.locator(`[data-input-operation="${withdrawn}"]`), /^(撤回|Withdraw)$/u), 'withdraw the never-started queued input')
      await waitFor(async () => { const values = await queue(t, a.id); return values.length === 1 && values[0].text === edited })
      const state = stored(t, result.projectId), current = await session(t, a.id), editedMessage = current.value.messages.find(message => message.turnId === kept)
      assert.equal(editedMessage.text, edited); assert.equal(editedMessage.parts[0].text, edited)
      assert(!current.value.messages.some(message => message.turnId === withdrawn))
      assert.equal(state.operations.find(op => op.id === kept).phase, 'queued'); assert.equal(state.operations.find(op => op.id === withdrawn).phase, 'cancelled')
      assert.equal(qGate.entered, false); assert.equal(h.observed.length, 2)
      await t.capture('controls-02-edited-persistent-queue')
      return { keptOperationId: kept, withdrawnOperationId: withdrawn, persistedQueue: await queue(t, a.id), editedHistory: editedMessage, neverSubmitted: true }
    })
    await t.check('D03-stop-A-withdraws-pending-B-survives-recover-draft-new-admission', async () => {
      await t.s.click(button(composer(t), labels.stop), 'stop only A through the actual composer')
      await waitFor(() => stored(t, result.projectId).operations.find(op => op.id === aTurn)?.phase === 'cancelled', 'A cancellation receipt')
      aGate.release()
      assert.equal(stored(t, result.projectId).operations.find(op => op.id === bTurn).phase, 'running')
      assert.notEqual((await session(t, b.id)).value.paused, true)
      const stopped = await readiness(t, a.id)
      assert.equal(stopped.run.state, 'paused'); assert.deepEqual(await queue(t, a.id), [])
      assert(stopped.withdrawnInputs.some(input => input.operationId === kept && input.state === 'withdrawn' && input.withdrawalReason === 'session_stop'))
      assert(stopped.withdrawnInputs.some(input => input.operationId === withdrawn && input.withdrawalReason === 'user'))
      const original = stored(t, result.projectId).operations.find(op => op.id === kept)
      assert.equal(original.phase, 'cancelled'); assert.equal(original.withdrawnBeforeStart, true); assert.equal(original.runtimeSessionId, undefined)
      await select(t, b.id); await waitFor(async () => await composer(t).getAttribute('data-run-state') === 'running', 'B composer observes its own running Main state')
      bGate.release()
      await waitFor(() => stored(t, result.projectId).operations.find(op => op.id === bTurn)?.phase === 'completed', 'B completes despite A stop', 90000)
      const bAnswer = (await session(t, b.id)).value.messages.find(message => message.role === 'assistant' && message.turnId === bTurn)
      assert(bAnswer?.text.trim()); assert.equal(qGate.entered, false)
      await select(t, a.id)
      await t.s.click(button(composer(t), labels.resume), 'explicitly continue A while withdrawn inputs stay cancelled')
      await waitFor(async () => !(await session(t, a.id)).value.paused, 'A resumed without restarting withdrawn work')
      await t.s.page.waitForTimeout(1000)
      assert.equal(qGate.entered, false); assert.deepEqual(await queue(t, a.id), [])
      const withdrawnList = t.s.page.locator('.creative-withdrawn-inputs')
      await withdrawnList.waitFor({ state: 'visible' })
      if (await withdrawnList.getAttribute('open') === null) await t.s.click(withdrawnList.locator('summary'), 'open persisted withdrawn input history')
      const recover = t.s.page.locator(`[data-testid="creative-withdrawn-recover"][data-operation-id="${kept}"]`)
      const submissionsBeforeRecovery = await t.s.modelRequestCount()
      await t.s.click(recover, 'recover exactly the never-started edited input as a new draft')
      const recoveredText = `UX_CONTROL_HOLD ${qGate.token} Edited queued input.`
      await waitFor(async () => await t.s.page.getByRole('textbox', { name: labels.request, exact: true }).inputValue() === recoveredText && (await session(t, a.id)).value.draft === recoveredText, 'recovered draft is editable and durably stored')
      assert.equal(await t.s.modelRequestCount(), submissionsBeforeRecovery); assert.equal(qGate.entered, false)
      assert.equal(stored(t, result.projectId).operations.find(op => op.id === kept).phase, 'cancelled')
      const recoveredTurn = await send(t, a.id, recoveredText)
      assert.notEqual(recoveredTurn, kept)
      await waitFor(() => qGate.entered, 'new explicit input enters the official runtime after draft recovery')
      qGate.release()
      await waitFor(() => stored(t, result.projectId).operations.find(op => op.id === recoveredTurn)?.phase === 'completed', 'newly admitted recovered input completes', 90000)
      const aEvents = await publicEvents(t, a.id), bEvents = await publicEvents(t, b.id), fact = stored(t, result.projectId)
      assert(aEvents.some(event => event.turnId === aTurn && event.state === 'paused')); assert(aEvents.some(event => event.turnId === recoveredTurn && event.state === 'completed'))
      assert(bEvents.some(event => event.turnId === bTurn && event.state === 'completed'))
      assert(!aEvents.some(event => event.turnId === bTurn)); assert(!bEvents.some(event => [aTurn, kept, withdrawn, recoveredTurn].includes(event.turnId)))
      assert.equal(fact.operations.find(op => op.id === withdrawn).runtimeSessionId, undefined)
      assert.equal(fact.operations.find(op => op.id === kept).phase, 'cancelled')
      assert.equal(fact.operations.find(op => op.id === kept).inputId, original.inputId)
      assert.notEqual(fact.operations.find(op => op.id === recoveredTurn).inputId, original.inputId)
      assert.deepEqual((await queue(t, a.id)), [])
      fs.writeFileSync(path.join(t.output, 'session-controls-production-state.json'), JSON.stringify({ ...result, packageIdentity: t.report.packageIdentity, recoveredTurn, originalWithdrawnInput: original, recoverySubmittedNoModelRequest: true, operations: fact.operations.filter(op => [aTurn, bTurn, kept, withdrawn, recoveredTurn].includes(op.id)), receipts: fact.receipts.filter(receipt => [aTurn, bTurn, kept, withdrawn, recoveredTurn].includes(receipt.operationId)), aEvents, bEvents, observedModelRequests: h.observed }, null, 2))
      await t.capture('controls-03-unrelated-B-survives-A-stop')
      return { packageIdentity: t.report.packageIdentity, aTurn, bTurn, recoveredTurn, stoppedQueuedTurn: kept, withdrawnTurn: withdrawn, eventsA: aEvents, eventsB: bEvents, observedModelRequests: h.observed, originalOperationIdsRetained: true, recoverySubmittedNoModelRequest: true, oldInputWasNotResubmitted: true, paidRequests: 0 }
    })
    t.report.sessionControls = result; t.save(); return result
  } finally {
    h.release()
    if (a) await t.api({ type: 'control', operationId: randomUUID(), projectId: (t.identity ?? t.report.identity).projectId, sessionId: a.id, scope: 'session', action: 'stop' }).catch(() => {})
    if (b) await t.api({ type: 'control', operationId: randomUUID(), projectId: (t.identity ?? t.report.identity).projectId, sessionId: b.id, scope: 'session', action: 'stop' }).catch(() => {})
    if (t.s.page && (t.identity ?? t.report.identity).sessionId) await select(t, (t.identity ?? t.report.identity).sessionId).catch(() => {})
  }
}

// Root must close/relaunch its own App between these calls. Always call the
// returned release() in its finally block, including when the App fails to launch.
async function prepareRestart(t, { sessionId } = {}) {
  const h = holds(t), token = 'RESTART_' + randomUUID().slice(0, 8), gate = h.add(token)
  try {
    await assistant(t)
    const created = sessionId ? await session(t, sessionId) : await newSession(t)
    assert(created && created.projectId === (t.identity ?? t.report.identity).projectId)
    if (sessionId) {
      assert.equal(created.value.messages.length, 0, 'Only resume the exact still-empty preparation session; never replay an existing input.')
      await select(t, sessionId)
    }
    const turnId = await send(t, created.id, `UX_CONTROL_HOLD ${token} Preserve this unknown original turn.`)
    await waitFor(() => gate.entered, 'official runtime request held before profile restart')
    await waitFor(async () => await composer(t).getAttribute('data-run-state') === 'running', 'restart queue button')
    const queueText = 'UX_TEXT Restart must preserve this next input without automatic execution.'
    const queuedId = await send(t, created.id, queueText, true)
    const checkpoint = { projectId: created.projectId, sessionId: created.id, turnId, queuedId, queueText, requestsBefore: await t.s.modelRequestCount(), profile: t.media.profile, operation: stored(t, created.projectId).operations.find(op => op.id === turnId), queue: await queue(t, created.id) }
    assert.equal(checkpoint.operation.phase, 'running'); assert.equal(checkpoint.queue[0].operationId, queuedId)
    t.report.sessionControlsRestart = checkpoint; t.save(); await t.capture('controls-04-before-owned-profile-restart')
    return { ...checkpoint, release: h.release }
  } catch (error) { h.release(); throw error }
}
async function verifyRestart(t, checkpoint, { requestsAfterRestartBaseline = checkpoint.requestsBefore } = {}) {
  try {
    return await t.check('D03-restart-preserves-queue-and-never-replays-unknown-input', async () => {
      assert.equal(t.media.profile, checkpoint.profile)
      checkpoint.release?.()
      await assistant(t); await select(t, checkpoint.sessionId)
      await waitFor(() => stored(t, checkpoint.projectId).operations.find(op => op.id === checkpoint.turnId)?.phase === 'reconciliation_required', 'startup retains unknown original identity')
      const ready = await readiness(t, checkpoint.sessionId), pending = await queue(t, checkpoint.sessionId), current = await session(t, checkpoint.sessionId)
      assert.equal(ready.run.state, 'reconciliation_required'); assert.equal(ready.canSubmit, false)
      assert.equal(pending.length, 1); assert.equal(pending[0].operationId, checkpoint.queuedId); assert.equal(pending[0].text, checkpoint.queueText)
      assert.equal(stored(t, checkpoint.projectId).operations.find(op => op.id === checkpoint.queuedId).phase, 'queued')
      assert.equal(current.value.messages.filter(message => message.turnId === checkpoint.turnId && message.role === 'user').length, 1)
      await t.s.page.waitForTimeout(1500)
      assert.equal(await t.s.modelRequestCount(), requestsAfterRestartBaseline, 'Restart and readiness cannot automatically replay the unknown turn or queued input')
      const gates = (await t.api({ type: 'effectGates', projectId: checkpoint.projectId })).result
      assert(gates.some(gate => gate.value.targetId === checkpoint.sessionId && !gate.value.releasedAt))
      assert.equal(await button(composer(t), labels.send).count(), 0)
      await t.capture('controls-05-after-restart-unknown-gate')
      return { ...checkpoint, release: undefined, readiness: ready, retainedQueue: pending, gates, requestsAfter: await t.s.modelRequestCount(), requestsAfterRestartBaseline, counterBoundary: requestsAfterRestartBaseline === checkpoint.requestsBefore ? 'Same live local fixture counter before and after restart.' : 'Original counter is preserved in requestsBefore. Its driver process ended; the explicitly supplied new-fixture baseline is independent and cannot be added to or substituted for that original counter.', sameOriginalInputIdentity: true, automaticResubmissions: 0 }
    })
  } finally { checkpoint.release?.(); t.configure({ controlHold: undefined }) }
}
module.exports = { run, prepareRestart, verifyRestart, stored }
