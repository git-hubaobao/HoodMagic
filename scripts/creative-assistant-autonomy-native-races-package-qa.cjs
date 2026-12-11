'use strict'

// Only the caller's already-owned packaged App and explicit loopback grant are
// used. No launch, database mutation, private bridge, replacement tool call or
// model/media request is performed here. A saved attempt may only be inspected.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const native = require('./creative-native-tools-package-qa.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const evidenceRoot = path.resolve(__dirname, '../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const knownKinds = ['stale-revision', 'lease-conflict', 'revocation']
const clone = value => JSON.parse(JSON.stringify(value))

function checkpointFile(t, kind) {
  assert(knownKinds.includes(kind), 'Choose an exact native race scenario.')
  const output = path.resolve(t.output)
  assert(output.startsWith(evidenceRoot + path.sep), 'Keep evidence in the caller-owned execution directory.')
  return path.join(output, `native-races-${kind}-checkpoint.jsonl`)
}

function append(t, state, stage, detail = {}) {
  state.stage = stage
  state.recordedAt = new Date().toISOString()
  Object.assign(state, detail)
  fs.appendFileSync(checkpointFile(t, state.kind), JSON.stringify(clone(state)) + '\n', 'utf8')
  t.save()
}

async function owner(t) {
  assert(t.client && t.mcp?.binding, 'Use the existing explicit SDK client and grant.')
  assert(/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/u.test(t.mcp.endpoint), 'Only the authorized loopback endpoint is permitted.')
  const binding = clone(t.mcp.binding), status = (await t.api({ type: 'localMcpStatus' })).result
  const grant = status.clients.find(item => item.clientId === binding.clientId)
  assert(grant && !grant.revoked && grant.projectId === binding.projectId && grant.sessionId === binding.sessionId)
  assert.equal(grant.revision, binding.revision)
  return { projectId: binding.projectId, sessionId: binding.sessionId, clientId: binding.clientId, revision: binding.revision }
}

const approvals = async (t, state) => (await t.api({ type: 'toolApprovals', projectId: state.owner.projectId, sessionId: state.owner.sessionId, includeResolved: true })).result
const gates = async (t, state) => (await t.api({ type: 'effectGates', projectId: state.owner.projectId, sessionId: state.owner.sessionId, includeResolved: true })).result
const readOriginal = async (t, token) => (await t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })).structuredContent
const readNative = async (t, animationId) => t.s.page.evaluate(async id => ({ document: await window.videoTool.animation.get(id), versions: await window.videoTool.animation.versions(id), impact: await window.videoTool.animation.deletionImpact(id) }), animationId)

async function projectEventsAfter(t, state, afterSequence = 0) {
  const events = []
  let cursor = afterSequence
  for (;;) {
    const page = (await t.api({ type: 'snapshot', projectId: state.owner.projectId, afterSequence: cursor })).snapshot
    events.push(...page.events)
    if (page.events.length < 1000 || page.lastSequence <= cursor) return events
    cursor = page.lastSequence
  }
}

function begin(t, kind, boundOwner) {
  const file = checkpointFile(t, kind)
  assert(!fs.existsSync(file), `This exact ${kind} attempt already has a checkpoint. Call inspect(t, '${kind}') only; never create a replacement token or reissue its write.`)
  fs.closeSync(fs.openSync(file, 'wx'))
  const state = { schemaVersion: 1, kind, status: 'Unrun', owner: boundOwner,
    profile: t.s.profile ?? t.media?.profile, packageIdentity: clone(t.report.packageIdentity),
    createToken: `r2-eighth-native-races-${kind}-create-01`, originalToken: `r2-eighth-native-races-${kind}-write-01`,
    editorId: `r2-eighth-native-races-human-${kind}`, submitCount: 0,
    boundary: 'Actual unpacked EXE, production Main/preload/native SQLite, official MCP SDK and unique owning review card. Human native changes use the public animation API; Approve uses the actual control. No private handler, fake review, database insertion, model, provider, upload or physical IME claim.' }
  t.report.r2NativeRaces ??= { checks: [] }
  t.report.r2NativeRaces.checks.push(state)
  append(t, state, 'attempt-created-before-any-business-write')
  return state
}

async function publicLease(t, state, action) {
  const input = { animationId: state.before.document.id, editorId: state.editorId, action }
  append(t, state, `human-lease-${action}-before-public-request`, { lastLeaseRequest: input })
  await t.s.page.evaluate(input => window.videoTool.animation.editorLease(input), input)
  append(t, state, `human-lease-${action}-confirmed`, { leaseHeld: action === 'acquire' })
}

async function prepareAnimation(t, state) {
  await native.policy(t, 'automatic')
  const request = { name: 'animation_create', arguments: { title: `Eighth package independent ${state.kind} source`, template: 'title' }, _meta: { 'hoodmagic/operationToken': state.createToken } }
  const original = await readOriginal(t, state.createToken)
  assert.equal(original.state, 'not_recorded', 'A setup identity is never reused or replaced.')
  append(t, state, 'native-creation-before-original-sdk-call', { createRequest: request, createOriginal: original })
  const response = await t.client.callTool(request), receipt = response.structuredContent
  append(t, state, 'native-creation-sdk-result', { createResponse: response })
  assert.notEqual(response.isError, true, JSON.stringify(response))
  assert.equal(receipt.effect, 'committed'); assert.equal(receipt.execution, 'succeeded')
  const before = await readNative(t, receipt.result.id)
  assert.equal(before.document.revision, receipt.result.revision)
  append(t, state, 'native-source-read-before-review', { before })
}

async function pendingWrite(t, state) {
  await native.policy(t, 'manual')
  await ui.selectConversation(t, state.owner.sessionId)
  assert.equal((await approvals(t, state)).filter(item => item.status === 'pending').length, 0, 'Do not mix this independent scenario with another pending review.')
  const beforeGates = await gates(t, state)
  assert.equal(beforeGates.filter(item => item.value.active).length, 0, 'Do not write through an existing genuine unknown gate.')
  const original = await readOriginal(t, state.originalToken)
  assert.equal(original.state, 'not_recorded', 'Do not resubmit a recorded write identity, including an unknown one.')
  const request = { name: 'animation_save', arguments: { animationId: state.before.document.id, expectedRevision: state.before.document.revision, content: { ...state.before.document.content, title: `This stale ${state.kind} client content must not publish` } }, _meta: { 'hoodmagic/operationToken': state.originalToken } }
  append(t, state, 'allowed-native-write-before-original-sdk-call', { request, original, beforeGates, modelRequestsBefore: await t.s.modelRequestCount(), submitCount: 1 })
  // Attach both handlers immediately. A driver failure never resubmits this
  // promise; the checkpoint's exact token is the only recovery handle.
  const settled = t.client.callTool(request).then(response => { append(t, state, 'original-sdk-call-settled', { response }); return response }, error => { append(t, state, 'original-sdk-transport-ended', { transportError: String(error.stack ?? error) }); return null })
  const expectedId = 'tool-approval-' + createHash('sha256').update(JSON.stringify([state.owner.projectId, state.owner.sessionId, original.operationId])).digest('hex')
  const approval = await waitFor(async () => (await approvals(t, state)).find(item => item.id === expectedId && item.status === 'pending'), 'the exact allowed original native save awaits its human review', 30000)
  assert.equal(approval.toolName, 'animation_save')
  const card = t.s.page.locator(`[data-approval-id="${approval.id}"][data-approval-status=pending]`)
  await card.waitFor(); assert.equal(await card.count(), 1)
  assert.equal(await card.getAttribute('data-session-id'), state.owner.sessionId)
  assert.equal(await t.s.page.locator(`[data-approval-id="${approval.id}"]`).count(), 1)
  assert.deepEqual((await readNative(t, state.before.document.id)).document, state.before.document)
  append(t, state, 'unique-original-review-pending-before-human-invalidation', { approval, originalOperationId: original.operationId })
  await t.capture(`r2-eighth-native-${state.kind}-original-pending`)
  return { settled, card }
}

async function approveAndVerify(t, state, pending, code, expected) {
  assert.equal((await approvals(t, state)).find(item => item.id === state.approval.id)?.status, 'pending')
  append(t, state, 'before-human-approve-original-card', { expectedKnownRejection: code, expectedNative: expected })
  await t.s.click(button(pending.card, rx('批准此次操作', 'Approve action')), 'approve only this exact original write after real native authority changed')
  const original = await waitFor(async () => {
    const result = await readOriginal(t, state.originalToken)
    if (['executing', 'not_recorded'].includes(result.state)) return false
    assert.equal(result.state, 'rejected', 'A genuine unknown must remain inspect-only; do not submit another token.')
    return result
  }, 'the same original SDK token has a durable known-no-effect rejection', 30000)
  await waitFor(() => state.response || state.transportError, 'original SDK request settles without a replacement call', 30000)
  const response = await pending.settled
  assert(response, 'Preserve transport loss and inspect the original token; do not call the original write again.')
  assert.equal(response.isError, true); assert.equal(response.structuredContent.effect, 'none'); assert.equal(response.structuredContent.execution, 'rejected')
  assert.equal(response.structuredContent.operationId, state.originalOperationId)
  assert(response.structuredContent.diagnostics.some(item => item.code === code && item.effect === 'none'))
  assert.equal(original.operationId, state.originalOperationId); assert.equal(original.rejectionCode, code); assert.equal(original.receipt, null)
  const after = await readNative(t, state.before.document.id), afterGates = await gates(t, state), finalApprovals = await approvals(t, state)
  assert.deepEqual(after.document, expected.document); assert.deepEqual(after.versions, expected.versions)
  assert.deepEqual(afterGates, state.beforeGates, 'Actual stale authority never fabricates or clears an unknown gate.')
  const sameApproval = finalApprovals.find(item => item.id === state.approval.id)
  assert.equal(sameApproval.status, 'approved'); assert.equal(sameApproval.revision, state.approval.revision + 1)
  assert.equal(finalApprovals.filter(item => item.id === state.approval.id).length, 1)
  assert.equal(await t.s.modelRequestCount(), state.modelRequestsBefore)
  append(t, state, 'known-no-effect-original-confirmed', { originalAfter: original, after, afterGates, finalApprovals, originalNeverResubmitted: true, status: 'Passed' })
  await t.capture(`r2-eighth-native-${state.kind}-known-none-preserved`)
  return clone(state)
}

async function runNativeRace(t, kind) {
  assert(['stale-revision', 'lease-conflict'].includes(kind))
  const boundOwner = await owner(t), state = begin(t, kind, boundOwner)
  await t.check(`M03-eighth-actual-native-${kind}-after-original-review`, async () => {
    try {
      await prepareAnimation(t, state)
      const pending = await pendingWrite(t, state)
      await publicLease(t, state, 'acquire')
      let expected
      if (kind === 'stale-revision') {
        const input = { operationId: `r2-eighth-human-save-${kind}-01`, animationId: state.before.document.id, expectedRevision: state.before.document.revision, editorId: state.editorId, content: { ...state.before.document.content, title: 'Human native revision retained while the exact client review waited' } }
        append(t, state, 'human-revision-before-public-save', { humanSaveRequest: input })
        const human = await t.s.page.evaluate(input => window.videoTool.animation.save(input), input)
        assert.equal(human.revision, state.before.document.revision + 1)
        append(t, state, 'human-revision-public-save-confirmed', { human })
        // Isolate CAS invalidation from the separate lease scenario.
        await publicLease(t, state, 'release')
        expected = await readNative(t, human.id)
      } else {
        expected = await readNative(t, state.before.document.id)
        assert(expected.impact.blockers.some(item => item.code === 'animation_manual_lease_active'), 'The production native lease, not a fixture DTO, must be held before Approve.')
        assert.deepEqual(expected.document, state.before.document); assert.deepEqual(expected.versions, state.before.versions)
        append(t, state, 'real-native-lease-confirmed-before-approve', { heldImpact: expected.impact })
      }
      return await approveAndVerify(t, state, pending, kind === 'stale-revision' ? 'animation_revision_conflict' : 'animation_manual_lease_active', expected)
    } catch (error) {
      append(t, state, 'failed-original-retained-inspect-only', { status: 'Failed', error: String(error.stack ?? error) })
      throw error
    } finally {
      // Release only this helper's exact local editor, never another editor or
      // a pending review. Unknown writes and all native results stay retained.
      if (state.leaseHeld) {
        try { await publicLease(t, state, 'release') }
        catch (error) { append(t, state, 'owned-lease-release-unconfirmed', { leaseReleaseError: String(error.stack ?? error) }) }
      }
      t.save()
    }
  })
  return t
}

async function inspect(t, kind) {
  const file = checkpointFile(t, kind)
  assert(fs.existsSync(file), 'Inspect only an existing original checkpoint.')
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/u).filter(Boolean), saved = JSON.parse(lines.at(-1))
  const currentOwner = { projectId: t.mcp.binding.projectId, sessionId: t.mcp.binding.sessionId, clientId: t.mcp.binding.clientId, revision: t.mcp.binding.revision }
  assert.deepEqual(currentOwner, saved.owner, 'Recovery retains the exact original client, project, conversation and grant revision.')
  const status = (await t.api({ type: 'localMcpStatus' })).result, grant = status.clients.find(item => item.clientId === saved.owner.clientId)
  assert(grant && grant.projectId === saved.owner.projectId && grant.sessionId === saved.owner.sessionId)
  const original = grant.revoked
    ? { operationId: saved.originalOperationId, status: 'Unrun', reason: 'The exact original client is revoked. Its SDK original-operation read cannot be authorized by another client. Only public owning-App events/native state are read.' }
    : await readOriginal(t, saved.originalToken)
  const observation = { status: 'Passed', boundary: 'Only actual public reads of the saved original token when still authorized, native source/history, approvals, gates, client status and exact App audit events. No write, review verdict, policy mutation, lease request or replacement identity.', original, grant, events: await projectEventsAfter(t, saved, saved.preRevocationSequence ?? 0), ...(saved.before?.document?.id ? { native: await readNative(t, saved.before.document.id) } : {}), approvals: await approvals(t, saved), gates: await gates(t, saved) }
  append(t, saved, 'read-only-original-inspection', { lastReadOnlyInspection: observation })
  return observation
}

async function runRevision(t) { return runNativeRace(t, 'stale-revision') }
async function runLease(t) { return runNativeRace(t, 'lease-conflict') }
async function runRevisionLease(t) { await runRevision(t); await runLease(t); return t }

async function runRevocation(t, { final = false } = {}) {
  assert.equal(final, true, 'Call revocation explicitly last with { final: true }; it revokes the exact client still owned by the caller, without creating a replacement grant.')
  const state = begin(t, 'revocation', await owner(t))
  await t.check('M03-eighth-actual-native-revocation-after-original-review', async () => {
    try {
      await prepareAnimation(t, state)
      const pending = await pendingWrite(t, state)
      const status = (await t.api({ type: 'localMcpStatus' })).result, grant = status.clients.find(item => item.clientId === state.owner.clientId)
      const snapshot = (await t.api({ type: 'snapshot', projectId: state.owner.projectId })).snapshot
      append(t, state, 'before-real-client-revocation', { grantBeforeRevocation: grant, preRevocationSequence: snapshot.lastSequence })
      await native.openSettings(t, 'extensions')
      const region = t.s.page.locator('.creative-local-native-mcp')
      const row = region.locator('article').filter({ hasText: state.owner.sessionId }).filter({ has: t.s.page.getByText(grant.name, { exact: true }) })
      if (!await row.isVisible()) await t.s.click(region.locator('summary').filter({ hasText: rx('客户端授权', 'Client grants') }), 'open explicit local client grants')
      assert.equal(await row.count(), 1, 'Revoke only the exact existing name/session grant; do not choose another client or create a substitute.')
      await t.s.click(button(row, rx('撤销客户端', 'Revoke client')), 'revoke the original caller-owned client after its actual write entered review')
      const revoked = await waitFor(async () => (await t.api({ type: 'localMcpStatus' })).result.clients.find(item => item.clientId === state.owner.clientId && item.revoked), 'actual persistent grant revocation', 15000)
      assert.equal(revoked.revision, grant.revision + 1)
      append(t, state, 'original-grant-revocation-confirmed', { revokedGrant: revoked })
      await t.capture('r2-eighth-native-revocation-actual-grant')
      await native.closeSettings(t)
      await ui.selectConversation(t, state.owner.sessionId)
      assert.equal((await approvals(t, state)).find(item => item.id === state.approval.id)?.status, 'pending')
      const card = t.s.page.locator(`[data-approval-id="${state.approval.id}"][data-approval-status=pending]`)
      await card.waitFor(); assert.equal(await card.count(), 1)
      append(t, state, 'before-human-approve-revoked-original-card')
      await t.s.click(button(card, rx('批准此次操作', 'Approve action')), 'approve this exact waiting invocation after its client was truly revoked')
      // Revoke closes that client's SDK transport. A second client's read must
      // never impersonate it. The owning App exposes the actual original Main
      // refusal event, including its exact operationId and not_executed outcome.
      const rejectionEvent = await waitFor(async () => (await projectEventsAfter(t, state, state.preRevocationSequence)).find(item => item.type === 'tool_rejected_before_admission' && item.operationId === state.originalOperationId), 'same original Main audit proves rejection after actual grant revocation', 30000)
      assert.equal(rejectionEvent.data.tool, 'animation_save'); assert.equal(rejectionEvent.data.code, 'mcp_scope_invalid'); assert.equal(rejectionEvent.data.outcome, 'not_executed')
      const after = await readNative(t, state.before.document.id), afterGates = await gates(t, state), finalApprovals = await approvals(t, state)
      assert.deepEqual(after.document, state.before.document); assert.deepEqual(after.versions, state.before.versions)
      assert.deepEqual(afterGates, state.beforeGates)
      const sameApproval = finalApprovals.find(item => item.id === state.approval.id)
      assert.equal(sameApproval.status, 'approved'); assert.equal(sameApproval.revision, state.approval.revision + 1)
      assert.equal(finalApprovals.filter(item => item.id === state.approval.id).length, 1)
      await assert.rejects(() => t.client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: state.originalToken } }), 'The revoked original credential cannot authorize a read; never use a new grant to access it.')
      assert.equal(await t.s.modelRequestCount(), state.modelRequestsBefore)
      append(t, state, 'revoked-original-known-no-effect-confirmed-by-owning-app', { status: 'Passed', rejectionEvent, after, afterGates, finalApprovals, sdkOriginalReadAfterRevocation: { status: 'Blocked', reason: 'Actual original grant is revoked. The same original is proven by the owning App audit event; no replacement client/read identity was created.' }, originalNeverResubmitted: true })
      await t.capture('r2-eighth-native-revocation-original-known-none-preserved')
      void pending.settled
      return clone(state)
    } catch (error) {
      append(t, state, 'failed-revoked-original-retained-public-inspect-only', { status: 'Failed', error: String(error.stack ?? error) })
      throw error
    } finally { t.save() }
  })
  return t
}

module.exports = { runRevision, runLease, runRevisionLease, runRevocation, inspect }
