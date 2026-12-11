'use strict'

// Optional actual-package scenarios. The caller supplies the already-owned t;
// this module never launches, kills, seeds storage, or contacts another service.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const native = require('./creative-native-tools-package-qa.cjs')
const primary = require('./creative-assistant-autonomy-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const input = t => t.s.page.locator('.creative-composer textarea')
const scope = async t => {
  const sessionId = await t.s.page.locator('[data-testid=creative-assistant]').getAttribute('data-session-id')
  const session = (await t.s.snapshot()).sessions.find(row => row.id === sessionId)
  assert(session, 'The currently mounted conversation must exist in the actual public Main snapshot')
  return { projectId: session.projectId, sessionId }
}
const readiness = async (t, owner) => (await t.api({ type: 'readiness', ...owner })).result
const snapshot = t => t.s.snapshot()

function record(t, id, status, detail) {
  assert(['Passed', 'Failed', 'Blocked', 'Unrun'].includes(status))
  const item = { id, status, recordedAt: new Date().toISOString(), ...detail }
  t.report.r2Recovery ??= { boundary: 'Actual packaged controls and production Main only when executed. An immutable public preload cannot be bypassed with private handler access. Existing deterministic loopback transport is separate from real-model/media evidence.', checks: [] }
  t.report.r2Recovery.checks.push(item)
  const output = path.resolve(t.output)
  const base = path.resolve(__dirname, '../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
  assert(output.startsWith(base + path.sep))
  fs.writeFileSync(path.join(output, `recovery-${id}-${Date.now()}.json`), JSON.stringify(item, null, 2))
  t.save()
  return item
}

async function inspectBoundary(t) {
  return t.s.page.evaluate(() => {
    const api = window.videoTool, descriptor = Object.getOwnPropertyDescriptor(api, 'creative')
    return { actualPublicApi: !!api && typeof api.creative === 'function', apiFrozen: Object.isFrozen(api), creativeWritable: descriptor?.writable === true, creativeConfigurable: descriptor?.configurable === true, hasPublicSetter: typeof descriptor?.set === 'function' }
  })
}

async function installBoundary(t, config) {
  const observed = await inspectBoundary(t)
  // Replacing window.videoTool would not replace the existing Workspace prop.
  // Only a writable method on that exact existing public object is meaningful.
  if (!observed.creativeWritable) return { status: 'Unrun', observed, reason: 'The actual contextBridge creative method is immutable. Replacing the global object cannot wrap the mounted Workspace API; private ipcMain handlers and production changes are outside this scenario.' }
  const key = '__hoodmagicR2OwnedRecovery_' + randomUUID().replaceAll('-', '')
  await t.s.page.evaluate(({ key, config }) => {
    const api = window.videoTool, original = api.creative
    const state = { original, trace: [], dropped: false, failRefresh: false }
    window[key] = state
    api.creative = async request => {
      if (request.type === 'snapshot' && state.failRefresh) { state.trace.push({ type: 'snapshot', deliberatelyFailed: true }); throw Error('Owned QA drops only the post-receipt read-only snapshot') }
      const watched = request.type === config.writeType && request[config.idField] === config.id
      const reread = request.type === config.readType
      if (watched || reread) state.trace.push({ type: request.type, original: structuredClone(request) })
      const response = await original(request)
      // The real Main result is captured before the local response is lost.
      if (watched && !state.dropped) {
        state.dropped = true
        state.actualReceipt = structuredClone(response)
        if (config.failRefreshAfterWrite) state.failRefresh = true
        throw Error('Owned QA discards the actual successful public Main response')
      }
      if (reread) state.trace.push({ type: request.type, actualResponse: structuredClone(response) })
      return response
    }
    if (api.creative === original) throw Error('Public API method replacement did not take effect')
  }, { key, config })
  return { status: 'Passed', observed, key }
}

async function boundaryState(t, key) {
  return t.s.page.evaluate(key => { const state = window[key]; return { trace: state.trace, dropped: state.dropped, actualReceipt: state.actualReceipt, failRefresh: state.failRefresh } }, key)
}

async function restoreBoundary(t, key) {
  if (!key) return
  await t.s.page.evaluate(key => { const state = window[key]; if (state) { window.videoTool.creative = state.original; delete window[key] } }, key)
}

async function runApprovalReceiptLoss(t) {
  const id = 'R02-R06-actual-approval-response-loss-auto-original-read', observed = await inspectBoundary(t)
  if (!observed.creativeWritable) return record(t, id, 'Unrun', { observed, reason: 'Actual public preload is immutable; no private bridge bypass or fake Main success is authorized.' })
  const owner = await scope(t), approvals = (await t.api({ type: 'toolApprovals', ...owner, includeResolved: true })).result
  const pending = approvals.filter(row => row.status === 'pending')
  if (pending.length !== 1) return record(t, id, 'Unrun', { reason: 'This scenario requires exactly one actual pending original approval in the displayed conversation.', pendingCount: pending.length })
  const original = pending[0], card = t.s.page.locator(`[data-approval-id="${original.id}"]`), draft = await input(t).inputValue()
  const hook = await installBoundary(t, { writeType: 'resolveToolApproval', readType: 'readToolApprovalResolution', idField: 'approvalId', id: original.id })
  if (!hook.key) return record(t, id, 'Unrun', hook)
  try {
    await t.s.click(button(card, rx('批准此次操作', 'Approve action')), 'approve one real original invocation, then lose only its real return value')
    const result = await waitFor(async () => { const value = await boundaryState(t, hook.key); return value.dropped && value.trace.some(row => row.actualResponse?.result?.state === 'applied') && value }, 'Renderer automatically reads its exact original Main approval receipt', 15000)
    const writes = result.trace.filter(row => row.type === 'resolveToolApproval'), reads = result.trace.filter(row => row.type === 'readToolApprovalResolution' && row.original)
    assert.equal(writes.length, 1)
    const { type, ...identity } = writes[0].original
    assert(reads.length > 0)
    reads.forEach(row => assert.deepEqual(row.original.original, identity))
    const completed = await waitFor(async () => { const all = (await t.api({ type: 'toolApprovals', ...owner, includeResolved: true })).result, value = await readiness(t, owner); return all.find(row => row.id === original.id)?.status === 'approved' && !['waiting_user', 'stopping'].includes(value.run.state) && { approval: all.find(row => row.id === original.id), readiness: value } }, 'same original call resumes without a human continue control', 60000)
    assert.equal(await input(t).inputValue(), draft)
    await t.capture('r2-recovery-actual-original-approval-auto-read')
    return record(t, id, 'Passed', { owner, original, actualMainBoundary: result, completed, sameDraft: true, oneVerdict: true, automaticReadExact: true, boundary: 'Actual public method wrapping after a real Main result, actual Approve click and exact automatic read. Completion state is recorded; native receipt/artifact proof requires this original tool result separately.' })
  } catch (error) { record(t, id, 'Failed', { error: String(error.stack ?? error) }); throw error }
  finally { await restoreBoundary(t, hook.key) }
}

async function runRecordedGateRefreshFailure(t) {
  const id = 'R05-actual-recorded-release-refresh-failure-other-gate', observed = await inspectBoundary(t)
  if (!observed.creativeWritable) return record(t, id, 'Unrun', { observed, reason: 'Actual public preload cannot be wrapped; private Main interception and fabricated unknown gates are excluded.' })
  const owner = await scope(t), gates = (await t.api({ type: 'effectGates', ...owner, includeResolved: true })).result.filter(row => row.value.active)
  if (gates.length < 2) return record(t, id, 'Unrun', { actualActiveGateCount: gates.length, reason: 'Two actual same-scope unresolved Main gates are required. This driver never seeds or invents unknown effects to satisfy the precondition.' })
  const original = gates[0], other = gates[1], card = t.s.page.locator(`[data-gate-id="${original.id}"]`)
  const hook = await installBoundary(t, { writeType: 'resolveEffectGate', readType: 'readEffectGateRelease', idField: 'gateId', id: original.id, failRefreshAfterWrite: true })
  if (!hook.key) return record(t, id, 'Unrun', hook)
  try {
    await t.s.click(button(card, rx('确认核对并解除阻塞', 'Confirm check and unblock')), 'release only one actual checked gate and fail only its following snapshot read')
    await waitFor(async () => await card.getAttribute('data-review-phase') === 'recorded', 'actual original receipt remains recorded despite view refresh failure', 20000)
    const result = await boundaryState(t, hook.key), current = (await t.api({ type: 'effectGates', ...owner, includeResolved: true })).result
    assert.equal(result.trace.filter(row => row.type === 'resolveEffectGate').length, 1)
    assert.equal(current.find(row => row.id === other.id)?.value.active, true)
    assert.equal(current.find(row => row.id === original.id)?.value.active, false)
    assert.equal((await readiness(t, owner)).canSubmit, false)
    await t.capture('r2-recovery-recorded-release-refresh-failed-other-real-gate')
    return record(t, id, 'Passed', { owner, original, other, result, gates: current, realOtherGateStillBlocks: true })
  } catch (error) { record(t, id, 'Failed', { error: String(error.stack ?? error) }); throw error }
  finally { await restoreBoundary(t, hook.key) }
}

async function newConversation(t) {
  const before = await snapshot(t)
  await t.s.click(t.s.page.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'open the existing assistant surface before creating an owned recovery conversation')
  const newChat = button(t.s.page, rx('新会话', 'New chat')).first()
  if (!await newChat.isVisible()) await t.s.click(button(t.s.page, rx('项目与会话', 'Projects and chats')), 'open the real project drawer for the owned recovery conversation')
  await t.s.click(newChat, 'create one owned local recovery conversation')
  const row = await waitFor(async () => (await snapshot(t)).sessions.find(row => !before.sessions.some(old => old.id === row.id) && row.value.role === 'primary'), 'real Main-created recovery conversation')
  await primary.selectConversation(t, row.id)
  return { projectId: row.projectId, sessionId: row.id }
}

function objective(context) {
  const line = context.userText.split('\n').find(value => value.startsWith('{"fullManifest":'))
  return line ? JSON.parse(line).context.admission.executionObjective.text : context.userText
}

async function runStopPending(t, { kind = 'approval', prepareConversation, beforeReviewDispatch, observePending } = {}) {
  assert(['approval', 'decision'].includes(kind))
  const id = `R04-actual-session-stop-pending-${kind}`, prior = t.ux?.selectCalls
  if (typeof prior !== 'function') return record(t, id, 'Unrun', { reason: 'No already-authorized deterministic local model hook exists on this owned package session.' })
  const owner = await newConversation(t), current = await readiness(t, owner)
  if (current.runtime.state !== 'ready' || current.model.state !== 'ready') return record(t, id, 'Unrun', { owner, reason: 'The existing owned profile has no ready authorized local fixture model/runtime. No install, model configuration or external call is added.' })
  const priorPolicy = (await t.api({ type: 'settings' })).result.settings.reviewPolicy
  const marker = 'UX_R2_RECOVERY_STOP_' + kind.toUpperCase() + '_' + Date.now(), title = 'R2 stop pending ' + kind + ' ' + Date.now(), trace = []
  let stage = 0, pending, loaded
  const target = kind === 'approval' ? 'project_document' : 'request_decision'
  if (prepareConversation) await prepareConversation({ t, owner })
  const { creativeScenarioReplies } = await import(require('node:url').pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  t.ux.selectCalls = async context => {
    if (!objective(context).includes(marker)) return prior(context)
    if (pending) {
      const receipt = creativeScenarioReplies(context.body).get(pending.id)
      assert(receipt, 'A missing original tool receipt cannot be replayed or replaced for QA')
      trace.push({ tool: pending.function.name, callId: pending.id, receipt })
      if (pending.function.name === 'native_load_modules') loaded = receipt.result ?? receipt
      if (pending.function.name === 'native_schema_read') { const schema = receipt.result ?? receipt; assert.equal(schema.hasMore, false); JSON.parse(schema.text) }
      pending = undefined
    }
    const actions = [
      ['native_modules', { query: kind === 'approval' ? 'document' : 'decision', limit: 50 }],
      ['native_load_modules', { modules: [], toolNames: [target] }],
      ['native_schema_read', () => ({ toolName: target, schemaType: 'input', expectedSchemaHash: loaded.tools.find(row => row.name === target).schemaHash, offset: 0, limit: 8000 })],
      [target, kind === 'approval' ? { title, text: 'This pending actual local write must never execute after Stop.', expectedRevision: 0 } : { question: title, choices: [], answerType: 'text', maxLength: 120 }],
    ]
    const next = actions[stage++]
    if (!next) return []
    if (next[0] === target && beforeReviewDispatch) await beforeReviewDispatch({ t, owner, title })
    pending = context.call(next[0], typeof next[1] === 'function' ? next[1]() : next[1])
    return [pending]
  }
  try {
    await native.policy(t, kind === 'approval' ? 'manual' : 'automatic')
    await input(t).fill(marker + ' Use only the existing local native tool. Wait for my original ' + kind + '.')
    await t.s.click(button(t.s.page, rx('发送', 'Send')), 'admit one fresh explicit local fixture input for the stop scenario')
    const selector = kind === 'approval' ? '.creative-tool-approval[data-approval-status=pending]' : '[data-decision-id]'
    const card = t.s.page.locator(selector)
    await card.waitFor({ timeout: 60000 })
    const original = await card.evaluate(node => ({ id: node.dataset.approvalId || node.dataset.decisionId, turnId: node.closest('[data-review-id]')?.dataset.turnId, sessionId: node.closest('[data-review-id]')?.dataset.sessionId }))
    assert.equal(original.sessionId, owner.sessionId)
    if (observePending) await observePending({ t, owner, original, title, card })
    const draft = 'Human continuation retained after stopping pending ' + kind + ' 中文'
    await input(t).fill(draft)
    await waitFor(async () => (await snapshot(t)).sessions.find(row => row.id === owner.sessionId)?.value.draft === draft, 'real Main autosaves exact human continuation before Stop')
    await t.s.click(button(t.s.page, rx('停止此会话', 'Stop this chat')), 'stop the exact waiting original session through its actual independent Stop control')
    const ended = await waitFor(async () => { const value = await readiness(t, owner); return !value.controls.canStop && !['running', 'waiting_tool', 'waiting_user', 'stopping'].includes(value.run.state) && value }, 'durable original session stop settles', 60000)
    const after = await snapshot(t), stored = after.sessions.find(row => row.id === owner.sessionId)
    assert.equal(stored.value.draft, draft)
    assert.equal(await input(t).inputValue(), draft)
    if (kind === 'approval') {
      const originalApproval = (await t.api({ type: 'toolApprovals', ...owner, includeResolved: true })).result.find(row => row.id === original.id)
      assert.equal(originalApproval.status, 'interrupted')
      assert.equal(after.documents.filter(row => row.value.title === title).length, 0)
    } else {
      const originalDecision = after.documents.find(row => row.id === original.id)
      assert(originalDecision && originalDecision.value.status !== 'answered', 'Stop cannot fabricate an answer')
    }
    await t.capture('r2-recovery-stop-pending-' + kind + '-draft-retained')
    return record(t, id, 'Passed', { owner, original, ended, draftPreserved: true, trace, noOriginalReviewApproval: true, actualControls: true, boundary: 'Real new explicit input through existing deterministic loopback model, official runtime and production Main. Original waiting review/decision is stopped; no approval/answer or native write is faked. Restart and real-model behavior require separate evidence.' })
  } catch (error) { record(t, id, 'Failed', { owner, error: String(error.stack ?? error), trace }); throw error }
  finally { t.ux.selectCalls = prior; if (priorPolicy) await native.policy(t, priorPolicy); t.save() }
}

async function runArchiveDraft(t, { resumeOwner } = {}) {
  const id = 'R04-actual-archive-retains-owned-draft'
  const resumed = resumeOwner ? (typeof resumeOwner === 'string' ? { sessionId: resumeOwner } : resumeOwner === true ? await scope(t) : resumeOwner) : undefined
  const owner = resumed ? { sessionId: resumed.sessionId, projectId: (await snapshot(t)).sessions.find(row => row.id === resumed.sessionId)?.projectId } : await newConversation(t)
  assert(owner.sessionId && owner.projectId, 'Archive recovery must name the existing exact Main session')
  if (resumed?.projectId) assert.equal(resumed.projectId, owner.projectId)
  try {
    await primary.selectConversation(t, owner.sessionId)
    const original = (await snapshot(t)).sessions.find(row => row.id === owner.sessionId)
    assert(original.value.lifecycle !== 'archived', 'Do not recreate or restore a previously archived session during this recovery')
    const draft = resumed ? original.value.draft : 'Archive preserves this exact local human draft 中文 ' + Date.now()
    assert(draft, 'Archive recovery retains the existing non-empty draft without replacing it')
    if (!resumed) await input(t).fill(draft)
    const stored = await waitFor(async () => { const row = (await snapshot(t)).sessions.find(row => row.id === owner.sessionId); return row?.value.draft === draft && row }, 'Main persists exact archive scenario draft')
    assert.equal(await input(t).inputValue(), draft, 'The existing exact draft must be mounted before archiving')
    const row = t.s.page.locator('.workspace-item-row').filter({ has: t.s.page.locator(`[data-testid="creative-session-row"][data-session-id="${owner.sessionId}"]`) })
    assert.equal(await row.count(), 1, 'Use the original session identity even when several titles match')
    const menu = row.locator('.action-menu-trigger')
    await t.s.click(menu, 'open the owned conversation actual menu')
    await t.s.click(t.s.page.getByRole('menuitem', { name: rx('归档会话', 'Archive chat'), exact: true }), 'archive only this new owned recovery conversation')
    const archived = await waitFor(async () => { const row = (await snapshot(t)).sessions.find(row => row.id === owner.sessionId); return row?.value.lifecycle === 'archived' && row }, 'actual Main archive receipt')
    assert.equal(archived.value.draft, draft)
    const value = await readiness(t, owner)
    assert.equal(value.canSubmit, false)
    await t.capture('r2-recovery-archived-draft-retained')
    return record(t, id, 'Passed', { owner, resumedExactExistingOwner: !!resumed, before: stored, archived, readiness: value, exactDraftPreserved: true, boundary: 'Actual Archive control scoped by exact original session identity and production Main state. Recovery reuses the existing non-empty draft without creating a replacement conversation or overwriting it. Does not delete any session or user data. No restart claim.' })
  } catch (error) { record(t, id, 'Failed', { owner, error: String(error.stack ?? error) }); throw error }
}

async function runGateReadOnly(t, { sessionId, operationTokens = [] } = {}) {
  const id = 'R04-V02-actual-unknown-gate-original-readonly-identity'
  if (sessionId) await primary.selectConversation(t, sessionId)
  const owner = await scope(t), read = async () => (await t.api({ type: 'effectGates', ...owner, includeResolved: true })).result
  const before = await read(), active = before.filter(row => row.value.active)
  if (!active.length) return record(t, id, 'Unrun', { owner, reason: 'The displayed actual Main scope has no active unknown gate. No unknown is fabricated or retried.' })
  const operations = []
  for (const operationToken of operationTokens) {
    assert(t.client && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/u.test(t.mcp?.endpoint ?? ''), 'Only the already granted local MCP client may read an explicitly supplied original token')
    const value = (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken } })).structuredContent
    assert(value?.operationId && active.some(gate => gate.value.unknownEffects.some(effect => effect.operationId === value.operationId)), 'The explicit original token must name an actual effect inside this exact active gate')
    operations.push({ operationToken, original: value })
  }
  const provenance = (await t.api({ type: 'reviewLocations', ...owner })).result
  for (const gate of active) {
    assert(provenance.items.some(row => row.id === gate.id && row.kind === 'gate' && row.pending), 'Actual public provenance must retain this original gate')
    const card = t.s.page.locator(`[data-gate-id="${gate.id}"]`)
    await card.waitFor({ timeout: 15000 })
    assert.equal(await card.count(), 1)
    assert.equal(await card.getAttribute('data-gate-revision'), String(gate.revision))
    assert.equal(await card.evaluate(node => !!node.closest('.creative-composer-dock')), false)
  }
  const value = await readiness(t, owner), after = await read()
  assert.equal(value.canSubmit, false)
  assert.deepEqual(after, before, 'Public original reads never release, advance, or replace a genuine unknown gate')
  await t.capture('r2-recovery-real-unknown-original-readonly')
  return record(t, id, 'Passed', { owner, before, after, provenance, readiness: value, operations, noGateMutation: true, oneOriginalCardEach: true, boundary: 'Actual package public Main gate/provenance/readiness reads and original card identities. Optional SDK reads use only explicit tokens on the already granted loopback client. No release, reissue, alternate ID, private state or bridge injection.' })
}

async function stopExistingPending(t, { owner, original, kind, title }) {
  assert(['approval', 'decision'].includes(kind))
  assert.equal(await t.s.page.locator('[data-testid=creative-assistant]').getAttribute('data-session-id'), owner.sessionId)
  const locations = (await t.api({ type: 'reviewLocations', ...owner })).result
  assert(locations.items.some(row => row.id === original.id && row.pending), 'Recovery must retain the exact existing original review')
  const draft = await input(t).inputValue()
  assert(draft, 'Preserve the existing unsent draft instead of making a replacement')
  await waitFor(async () => (await snapshot(t)).sessions.find(row => row.id === owner.sessionId)?.value.draft === draft, 'existing original draft is durably saved')
  await t.s.click(button(t.s.page, rx('停止此会话', 'Stop this chat')), 'stop the same original waiting session after read-only QA recovery')
  const ended = await waitFor(async () => { const value = await readiness(t, owner); return !value.controls.canStop && !['running', 'waiting_tool', 'waiting_user', 'stopping'].includes(value.run.state) && value }, 'same original session stop settles')
  const after = await snapshot(t)
  assert.equal(after.sessions.find(row => row.id === owner.sessionId).value.draft, draft)
  assert.equal(await input(t).inputValue(), draft)
  if (kind === 'approval') {
    assert.equal((await t.api({ type: 'toolApprovals', ...owner, includeResolved: true })).result.find(row => row.id === original.id).status, 'interrupted')
    assert.equal(after.documents.filter(row => row.value.title === title).length, 0)
  } else assert.notEqual(after.documents.find(row => row.id === original.id)?.value.status, 'answered')
  await t.capture('r2-recovery-existing-pending-' + kind + '-same-draft')
  return record(t, 'R04-actual-session-stop-pending-' + kind, 'Passed', { owner, original, ended, originalNeverResubmitted: true, sameExistingDraft: true, recoveredAfterDriverFailure: true, boundary: 'Actual Stop on the exact existing pending invocation after only observing the same request. No replacement conversation/input/review and no fabricated answer. The original driver failure is retained.' })
}

module.exports = { inspectBoundary, runApprovalReceiptLoss, runRecordedGateRefreshFailure, runStopPending, stopExistingPending, runArchiveDraft, runGateReadOnly }
