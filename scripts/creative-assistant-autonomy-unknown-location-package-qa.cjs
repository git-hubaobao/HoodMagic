'use strict'

// Root alone owns the App/profile. This helper never creates a scenario: it
// reads the existing G06 interruption, expands that original turn's real UI and
// follows its original r4 document card. No edit, takeover, save, Send, Stop,
// reconcile, journal injection, model route or replacement identity is used.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const sourceCheckpoint = path.join(evidenceRoot, 'implementation-2026-11-17/validation/actual-package-postcorrection-1794867606563/postcorrection-crash-original-checkpoint.jsonl')
const original = Object.freeze({
  projectId: 'creative-project-da5c7271-685e-4493-a566-c618c16e903f',
  sessionId: 'harness-session-d9f4b058-7bf8-4125-96bf-7a11c9f476bd',
  inputOperationId: '0c680387-adcc-4393-adba-6dbdc4f052f9',
  documentId: 'document-tool-9243b6989b3a42c8833f886126ea44b4cd2a774a5d1073933ee7bef38e35de51',
  documentRevision: 4,
  gateId: 'effect-gate-df6129d456d846ff49b33eeaeff60dc70bca1f7a02c93399d213b2b88190d2df',
  gateRevision: 1,
  nativePartId: 'tool-50af1e55d06bd817c1df4d89a8a76bcef42ac5a93d64fd3a02625cf91d7cf34f',
})
const clone = value => JSON.parse(JSON.stringify(value))
const sha = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const boundary = 'R06/P true-unknown scope and native locator only. Existing G06 original input/gate and successful original r4 document; actual packaged Main/preload/SQLite/Renderer. Only public reads, original conversation selection, native disclosure clicks and one original-card locator click. No new work, model request, edit/takeover/save, Send, Stop, resume, reconciliation, approval, original readback decision, replacement ID, fake bridge/DTO/store/geometry, paid API, media supplier, OAuth, upload or process action. This does not establish automatic verdict readback, human unblock or real-model autonomy.'

function inside(base, candidate) {
  const relative = path.relative(path.resolve(base), path.resolve(candidate))
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Stay inside the task evidence/profile.')
}
function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  inside(evidenceRoot, output); inside(path.join(root, 'tmp/creative-runtime'), profile)
  return { output, profile, checkpoint: path.join(output, 'unknown-location-original-checkpoint.jsonl'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}
function source(t) {
  const bytes = fs.readFileSync(sourceCheckpoint), records = bytes.toString('utf8').trim().split(/\r?\n/u).filter(Boolean), state = JSON.parse(records.at(-1))
  assert.equal(path.resolve(state.profile), locations(t).profile)
  for (const key of ['projectId', 'sessionId', 'documentId']) assert.equal(state[key], original[key])
  assert.equal(state.input.turnId, original.inputOperationId); assert.equal(state.documentRevision, original.documentRevision)
  return { file: sourceCheckpoint, sha256: sha(bytes), state }
}
function append(t, state, stage, extra = {}) {
  Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report.r2UnknownLocation = state; t.save()
}
function sqlFacts(t) {
  const database = locations(t).database, db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=2000'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const tables = {}
    for (const name of ['session', 'document', 'operation', 'lease', 'work', 'link', 'continuation', 'observation']) tables[name] = db.prepare(`SELECT * FROM creative_${name} WHERE project_id=? ORDER BY id`).all(original.projectId).map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const eventRows = db.prepare('SELECT * FROM creative_events WHERE project_id=? ORDER BY sequence').all(original.projectId)
    const receiptRows = db.prepare('SELECT operation_id,fingerprint,result_json,created_at FROM creative_receipts ORDER BY operation_id').all()
    const events = eventRows.filter(row => row.session_id === original.sessionId).map(row => ({ ...row, data: JSON.parse(row.data_json) }))
    const operationIds = new Set([...tables.operation.map(row => row.id), ...events.map(row => row.operation_id)])
    const receipts = receiptRows.filter(row => operationIds.has(row.operation_id)).map(row => ({ ...row, result: JSON.parse(row.result_json) }))
    const unknowns = tables.operation.filter(row => ['unknown', 'reconciliation_required'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
    const gates = tables.operation.filter(row => row.value.kind === 'effect_reconciliation_gate')
    db.exec('COMMIT')
    return { database, logicalSha256: sha({ tables, eventRows, receiptRows }), tables, events, receipts, unknowns, gates,
      allProjectEvents: { count: eventRows.length, sha256: sha(eventRows), lastSequence: eventRows.at(-1)?.sequence ?? 0 },
      allCreativeReceipts: { count: receiptRows.length, sha256: sha(receiptRows) } }
  } finally { db.close() }
}
async function modelFacts(t) {
  assert(Array.isArray(t.fixture?.evidence) && Array.isArray(t.dualModel?.requests), 'Reuse existing local model observation ledgers without creating a provider.')
  return { fixtureRequestCount: await t.s.modelRequestCount(), fixtureEvidenceCount: t.fixture.evidence.length, fixtureEvidenceSha256: sha(t.fixture.evidence), normalRequestCount: t.dualModel.requests.length, normalRequestsSha256: sha(t.dualModel.requests) }
}
async function events(t) {
  const values = [], seen = new Set(); let cursor = 0
  for (let pageIndex = 0; pageIndex < 30; pageIndex++) {
    const page = (await t.api({ type: 'conversationEvents', sessionId: original.sessionId, afterSequence: cursor, limit: 200 })).result
    assert(Array.isArray(page?.events), 'Use the real public conversation projection.')
    for (const event of page.events) {
      assert.equal(event.sessionId, original.sessionId); assert.equal(event.projectId, original.projectId)
      assert(event.sequence > cursor && !seen.has(event.sequence)); seen.add(event.sequence); values.push(event)
    }
    if (page.events.length < 200) return values
    cursor = Math.max(cursor, ...page.events.map(row => row.sequence))
  }
  throw Error('Original public event paging exceeded its evidence bound; do not synthesize a projection.')
}
async function observe(t) {
  const sql = sqlFacts(t), model = await modelFacts(t), snapshot = await t.s.snapshot()
  return { sql, model,
    public: { session: snapshot.sessions.find(row => row.id === original.sessionId), document: snapshot.documents.find(row => row.id === original.documentId),
      readiness: (await t.api({ type: 'readiness', sessionId: original.sessionId })).result,
      gates: (await t.api({ type: 'effectGates', projectId: original.projectId, sessionId: original.sessionId, includeResolved: true })).result,
      reviewLocations: (await t.api({ type: 'reviewLocations', projectId: original.projectId, sessionId: original.sessionId })).result,
      queue: (await t.api({ type: 'inputQueue', sessionId: original.sessionId, includeWithdrawn: true })).result,
      conversationEvents: await events(t) } }
}
function assertOriginal(f, originalSource) {
  const input = f.sql.tables.operation.find(row => row.id === original.inputOperationId), document = f.sql.tables.document.find(row => row.id === original.documentId), gate = f.sql.gates.find(row => row.id === original.gateId)
  assert(input && input.value.phase === 'reconciliation_required' && input.value.sessionId === original.sessionId)
  assert(document && document.revision === 4 && document.value.sourceSessionId === original.sessionId)
  assert.equal(document.value.title, originalSource.state.documentTitle); assert.equal(document.value.text, originalSource.state.documentText)
  assert(gate && gate.revision === original.gateRevision && gate.value.active === true && gate.value.level === 'session' && gate.value.targetId === original.sessionId)
  assert.equal(gate.value.unknownEffects.length, 1); assert.equal(gate.value.unknownEffects[0].operationId, original.inputOperationId); assert.equal(gate.value.unknownEffects[0].tool, 'primary_input')
  assert.equal(gate.value.unknownEffects[0].reason, 'runtime_interrupted')
  assert.equal(f.public.session?.id, original.sessionId); assert.equal(f.public.readiness.run.state, 'reconciliation_required'); assert.equal(f.public.readiness.run.turnId, original.inputOperationId); assert.equal(f.public.readiness.canSubmit, false)
  assert.equal(f.public.document?.revision, 4); assert.deepEqual(f.public.document.value, document.value)
  const admitted = f.public.session.value.messages.filter(row => row.role === 'user' && row.turnId === original.inputOperationId)
  assert.equal(admitted.length, 1); assert.equal(admitted[0].id, originalSource.state.input.messageId); assert.equal(admitted[0].text, originalSource.state.input.text)
  const location = f.public.reviewLocations?.items?.find(row => row.id === original.gateId)
  assert(location && location.kind === 'gate' && location.pending === true && location.turnId === original.inputOperationId, 'The real unknown belongs to its exact original turn.')
  const candidates = f.public.conversationEvents.filter(row => row.turnId === original.inputOperationId && row.type === 'tool_summary' && row.tool === 'project_document' && row.state === 'completed' && row.partId === original.nativePartId && row.targetRefs?.some(ref => ref.kind === 'document' && ref.id === original.documentId && ref.revision === 4))
  assert.equal(candidates.length, 1, 'Only the exact original r4 native receipt may supply the locator.')
  return { input, document, gate, admitted: admitted[0], nativeEvent: candidates[0], target: candidates[0].targetRefs.find(ref => ref.kind === 'document' && ref.id === original.documentId && ref.revision === 4) }
}
function unchanged(before, after) {
  assert.equal(after.sql.logicalSha256, before.sql.logicalSha256, 'No native object, operation, gate, lease, session, continuation, observation, event or creative receipt may change during this read-only locator scenario.')
  assert.deepEqual(after.sql.unknowns, before.sql.unknowns); assert.deepEqual(after.sql.gates, before.sql.gates)
  assert.deepEqual(after.model, before.model, 'No new model/compaction request or scripted response is allowed.')
  for (const key of ['session', 'document', 'gates', 'reviewLocations', 'queue', 'conversationEvents']) assert.deepEqual(after.public[key], before.public[key], 'The exact original public facts remain unchanged: ' + key)
  assert.equal(after.public.readiness.run.state, 'reconciliation_required'); assert.equal(after.public.readiness.run.turnId, original.inputOperationId); assert.equal(after.public.readiness.canSubmit, false)
}
async function inspect(t) {
  const originalSource = source(t), observation = await observe(t), established = assertOriginal(observation, originalSource)
  const result = { status: 'Passed', scenarioStatus: 'Unrun', scope: 'read-only-original-unknown-location-feasibility', original, source: { file: originalSource.file, sha256: originalSource.sha256 }, established, observation, boundary: boundary + ' No controls clicked by this inspection.' }
  const file = path.join(locations(t).output, `unknown-location-readonly-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' }); return { ...result, file }
}
async function disclose(t, locator, description) {
  if (!await locator.getAttribute('open').then(value => value !== null)) await t.s.click(locator.locator(':scope > summary'), description)
  await waitFor(async () => await locator.getAttribute('open') !== null, description + ' is really expanded')
}
async function run(t) {
  const f = locations(t)
  if (fs.existsSync(f.checkpoint)) return inspect(t)
  const originalSource = source(t), state = { schemaVersion: 1, status: 'Unrun', original, profile: f.profile, packageIdentity: clone(t.report.packageIdentity), currentHelperSha256: sha(fs.readFileSync(__filename)),
    source: { file: originalSource.file, sha256: originalSource.sha256 }, boundary, actions: [] }
  fs.closeSync(fs.openSync(f.checkpoint, 'wx')); append(t, state, 'reserved-before-any-original-ui-control')
  let result = { status: 'Unrun', scope: 'R06/P/true-unknown-scope-native-location-no-resend', original, boundary }
  try {
    state.before = await observe(t); state.established = assertOriginal(state.before, originalSource)
    assert.equal(await t.s.page.locator('.creative-document-editor').count(), 0, 'Do not navigate away from an active manual document edit.')
    const visibleComposer = t.s.page.getByTestId('creative-composer')
    if (await visibleComposer.count()) {
      const sessionId = await visibleComposer.getAttribute('data-session-id'), displayed = await visibleComposer.locator('textarea').inputValue()
      const selected = (await t.s.snapshot()).sessions.find(row => row.id === sessionId)
      assert(selected && displayed === selected.value.draft, 'Do not cause an unrelated unsaved composer draft to persist during this read-only scenario.')
    }
    append(t, state, 'exact-original-unknown-and-successful-r4-receipt-confirmed-read-only')
    await ui.selectConversation(t, original.sessionId); state.actions.push('selected-only-original-conversation')
    const p = t.s.page, activity = p.locator(`.creative-turn-activity[data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"]`)
    await activity.waitFor(); assert.equal(await activity.count(), 1)
    await waitFor(async () => await activity.getAttribute('data-activity-state') === 'reconciliation_required', 'original turn activity remains unknown despite its successful native r4 write')
    const review = p.locator(`.creative-turn-review[data-review-id="${original.gateId}"][data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"]`), gateCard = review.locator(`.creative-reconciliation-item[data-gate-id="${original.gateId}"]`)
    await gateCard.waitFor(); assert.equal(await p.locator(`[data-gate-id="${original.gateId}"]`).count(), 1); assert.equal(await gateCard.getAttribute('data-gate-revision'), String(original.gateRevision))
    const heading = await gateCard.locator('.creative-review-heading').innerText(), text = await gateCard.innerText()
    assert(/本会话|This chat/u.test(heading) && /执行结果待核对|Check execution outcome/u.test(heading), 'Show the actual unknown scope and outcome without claiming a successful whole turn.')
    assert(/原请求不会重发|original request will not be resent/u.test(text))
    assert.equal(await gateCard.getAttribute('data-review-phase'), 'pending')
    state.actualUnknownCard = { heading, text, scope: await review.evaluate(node => ({ reviewId: node.dataset.reviewId, sessionId: node.dataset.sessionId, turnId: node.dataset.turnId })), singleCardCount: 1 }
    await disclose(t, activity, 'expand the exact original unknown turn activity'); state.actions.push('expanded-only-original-turn-activity')
    const earlier = activity.locator('.creative-execution-earlier')
    if (await earlier.count()) { await disclose(t, earlier, 'expand only this original turn earlier operation steps'); state.actions.push('expanded-original-earlier-steps') }
    const receipts = activity.locator('.creative-execution-receipts')
    assert(await receipts.count() > 0 && await receipts.count() <= 64, 'Use only actual bounded original receipt disclosures.')
    for (let index = 0; index < await receipts.count(); index++) await disclose(t, receipts.nth(index), 'expand actual original operation receipt ' + (index + 1))
    state.actions.push('expanded-existing-original-operation-receipts')
    const exactReceipt = activity.locator(`.creative-activity[data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"][data-part-id="${original.nativePartId}"]`)
    if (await exactReceipt.count() !== 1) {
      state.after = await observe(t); unchanged(state.before, state.after)
      result = { ...result, reason: 'The exact real original r4 receipt was not present after its actual activity disclosures. No material-panel or public locate API fallback was used.', receiptCount: await exactReceipt.count(), activityText: await activity.innerText(), before: state.before, after: state.after }
      append(t, state, 'original-receipt-locator-unavailable-no-bypass', result); return result
    }
    await disclose(t, exactReceipt, 'expand only the original successful r4 native write receipt')
    const card = exactReceipt.locator(`[data-object-kind="document"][data-object-id="${original.documentId}"][data-object-revision="4"]`)
    await card.waitFor(); assert.equal(await card.count(), 1)
    await waitFor(async () => await card.getAttribute('data-artifact-state') === 'available', 'the same original r4 native document card is genuinely available')
    state.actualOriginalCard = await card.evaluate(node => ({ className: node.className, objectKind: node.dataset.objectKind, objectId: node.dataset.objectId, revision: node.dataset.objectRevision, artifactState: node.dataset.artifactState, text: node.innerText }))
    assert(state.actualOriginalCard.text.includes(state.established.document.value.title))
    state.captures = [await t.capture('r2-unknown-location-01-original-gate-and-native-r4-receipt')]
    append(t, state, 'real-original-unknown-scope-and-successful-native-card-visible')
    const open = button(card, /^(打开编辑|Open to edit)(?: ·.*)?$/u)
    assert.equal(await open.count(), 1); assert(await open.isEnabled())
    state.actions.push('clicked-original-r4-card-native-locator-only'); append(t, state, 'before-one-original-card-native-locator-click')
    await t.s.click(open, 'locate the exact original document from its real r4 receipt card without taking over or editing it')
    const native = p.locator(`.creative-context[data-context-kind="materials"] .creative-document[data-document-id="${original.documentId}"]`)
    await native.waitFor(); assert.equal(await native.count(), 1)
    await waitFor(async () => native.evaluate(node => document.activeElement === node), 'the exact original native document receives the real locator focus')
    state.actualNativeDocument = await native.evaluate(node => {
      const rect = node.getBoundingClientRect(), container = node.closest('.creative-context-body'), body = container?.getBoundingClientRect()
      return { id: node.dataset.documentId, title: node.querySelector('h3')?.textContent, revision: node.querySelector('.creative-project-panel-meta')?.textContent, text: node.querySelector('.creative-document-text')?.textContent,
        activeElementIsExactDocument: document.activeElement === node, activeEditorCount: node.querySelectorAll('.creative-document-editor').length,
        geometry: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, container: body ? { x: body.x, y: body.y, right: body.right, bottom: body.bottom } : null,
          visible: !!body && rect.bottom > body.top && rect.top < body.bottom && rect.right > body.left && rect.left < body.right } }
    })
    assert.equal(state.actualNativeDocument.id, original.documentId); assert.equal(state.actualNativeDocument.revision, 'r4')
    assert.equal(state.actualNativeDocument.title, state.established.document.value.title); assert.equal(state.actualNativeDocument.text, state.established.document.value.text)
    assert(state.actualNativeDocument.activeElementIsExactDocument && state.actualNativeDocument.activeEditorCount === 0 && state.actualNativeDocument.geometry.visible, 'Locate the same native document, preserving its manual-edit boundary.')
    assert.equal(await button(native, /^(人工编辑|Edit manually)$/u).count(), 1)
    state.captures.push(await t.capture('r2-unknown-location-02-exact-original-document-r4-focused-unedited'))
    state.after = await observe(t); assertOriginal(state.after, originalSource); unchanged(state.before, state.after)
    assert.equal(sha(fs.readFileSync(sourceCheckpoint)), state.source.sha256, 'All original G06 raw evidence remains unchanged.')
    result = { ...result, status: 'Passed', source: state.source, packageIdentity: state.packageIdentity, actualUnknownCard: state.actualUnknownCard, nativeEvent: state.established.nativeEvent,
      actualOriginalCard: state.actualOriginalCard, actualNativeDocument: state.actualNativeDocument, captures: state.captures, actions: state.actions,
      before: state.before, after: state.after, noModelRequestOrOriginalReplay: true, unknownGateStillActive: true, exactOriginalDocumentUnchanged: true,
      scenarioLimits: { automaticVerdictReadback: 'Unrun', humanGateRelease: 'Unrun', detailsModal: 'Unrun', editOrTakeover: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun' } }
    append(t, state, 'original-true-unknown-scope-and-native-r4-location-verified-without-mutation', result); return result
  } catch (error) {
    result = { ...result, status: 'Failed', error: String(error.stack ?? error), actions: state.actions, before: state.before ?? null, after: await observe(t).catch(cause => ({ readError: String(cause) })) }
    append(t, state, 'original-unknown-location-failure-preserved', result); throw error
  } finally {
    const file = path.join(f.output, `unknown-location-original-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  }
}

// A separate, append-only continuation of the already selected/open original
// turn after the first driver observed React's native <details open> attribute
// before onToggle mounted its real children. It does not rerun run(), navigate,
// reconstruct a receipt or alter the original Failed checkpoint/result.
async function continueSameOriginal(t) {
  const f = locations(t), originalBytes = fs.readFileSync(f.checkpoint)
  const prior = JSON.parse(originalBytes.toString('utf8').trim().split(/\r?\n/u).at(-1))
  const checkpoint = path.join(f.output, 'unknown-location-same-original-continuation-checkpoint.jsonl')
  if (fs.existsSync(checkpoint)) return inspect(t)
  assert.equal(prior.status, 'Failed'); assert.equal(prior.profile, f.profile)
  assert(prior.error?.includes('Use only actual bounded original receipt disclosures.'))
  assert.deepEqual(prior.actions, ['selected-only-original-conversation', 'expanded-only-original-turn-activity'])
  assert.equal(prior.before.sql.logicalSha256, prior.after.sql.logicalSha256)
  const originalSource = source(t), p = t.s.page
  const state = { schemaVersion: 1, status: 'Unrun', original, profile: f.profile,
    currentPackageIdentity: clone(t.report.packageIdentity), currentHelperSha256: sha(fs.readFileSync(__filename)),
    originalAttempt: { status: prior.status, checkpoint: f.checkpoint, checkpointSha256: sha(originalBytes), helperSha256: prior.currentHelperSha256,
      packageIdentity: prior.packageIdentity, failure: prior.error, actions: prior.actions },
    source: { file: originalSource.file, sha256: originalSource.sha256 }, boundary, actions: [] }
  const record = (stage, extra = {}) => {
    Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
    fs.appendFileSync(checkpoint, JSON.stringify(clone(state)) + '\n', 'utf8')
    t.report.r2UnknownLocationContinuation = state; t.save()
  }
  fs.closeSync(fs.openSync(checkpoint, 'wx')); record('continuation-reserved-before-original-ui-disclosures')
  let result = { status: 'Unrun', scope: 'R06/P/same-original-unknown-scope-native-location-continuation', original, boundary, originalAttempt: state.originalAttempt }
  const unavailable = async (reason, activity) => {
    state.after = await observe(t); unchanged(state.before, state.after)
    state.captures ??= []
    state.captures.push(await t.capture('r2-unknown-location-continuation-original-disclosure-unavailable'))
    result = { ...result, reason, actions: state.actions, activityText: await activity.innerText(), captures: state.captures, before: state.before, after: state.after }
    record('original-native-receipt-unavailable-no-substitute', result); return result
  }
  const actualDisclosure = async (locator, description, childSelector) => {
    assert.equal(await locator.count(), 1)
    const wasOpen = await locator.getAttribute('open') !== null
    if (!wasOpen) { await t.s.click(locator.locator(':scope > summary'), description); state.actions.push(description) }
    await waitFor(async () => await locator.getAttribute('open') !== null, description + ': real details open')
    if (childSelector) await waitFor(async () => await locator.locator(childSelector).count() > 0, description + ': real React children mounted', 5000)
    return { wasOpen, clicked: !wasOpen }
  }
  try {
    state.before = await observe(t); state.established = assertOriginal(state.before, originalSource)
    unchanged(prior.before, state.before)
    assert.equal(await p.locator('.creative-document-editor').count(), 0)
    const currentComposer = p.getByTestId('creative-composer')
    assert.equal(await currentComposer.getAttribute('data-session-id'), original.sessionId, 'Continue the already selected original chat; do not navigate or recreate a scenario.')
    assert.equal(await currentComposer.locator('textarea').inputValue(), state.before.public.session.value.draft)
    const activity = p.locator(`.creative-turn-activity[data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"]`)
    assert.equal(await activity.count(), 1); assert(await activity.getAttribute('open') !== null, 'The original driver already expanded this exact turn.')
    assert.equal(await activity.getAttribute('data-activity-state'), 'reconciliation_required')
    const review = p.locator(`.creative-turn-review[data-review-id="${original.gateId}"][data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"]`)
    const gate = review.locator(`.creative-reconciliation-item[data-gate-id="${original.gateId}"]`)
    assert.equal(await gate.count(), 1); assert.equal(await p.locator(`[data-gate-id="${original.gateId}"]`).count(), 1)
    assert.equal(await gate.getAttribute('data-gate-revision'), String(original.gateRevision)); assert.equal(await gate.getAttribute('data-review-phase'), 'pending')
    const heading = await gate.locator('.creative-review-heading').innerText(), text = await gate.innerText()
    assert(/本会话|This chat/u.test(heading) && /执行结果待核对|Check execution outcome/u.test(heading))
    assert(/原请求不会重发|original request will not be resent/u.test(text))
    state.actualUnknownCard = { heading, text, scope: await review.evaluate(node => ({ reviewId: node.dataset.reviewId, sessionId: node.dataset.sessionId, turnId: node.dataset.turnId })), singleCardCount: 1 }
    try { await waitFor(async () => await activity.locator('.creative-turn-activity-details').count() === 1, 'the original native details children mounted', 5000) }
    catch { return await unavailable('The real original expanded activity did not mount children within the bounded observation; no replacement or fallback was used.', activity) }
    const earlier = activity.locator('.creative-execution-earlier')
    if (await earlier.count()) {
      assert.equal(await earlier.count(), 1)
      try { await actualDisclosure(earlier, 'expand existing original earlier steps', '.creative-execution-step') }
      catch { return await unavailable('The actual original earlier-step disclosure did not mount real receipt children; no replacement or fallback was used.', activity) }
    }
    const receipts = activity.locator('.creative-execution-receipts')
    let receiptCount
    try { receiptCount = await waitFor(async () => { const count = await receipts.count(); return count > 0 && count }, 'wait for original React operation receipt disclosures', 5000) }
    catch { return await unavailable('The original activity contained no real receipt disclosure after waiting for React; no receipt was synthesized.', activity) }
    assert(receiptCount <= 64)
    state.originalUiMounted = { activityOpen: true, earlierCount: await earlier.count(), receiptDisclosureCount: receiptCount,
      beforeOpenedReceiptCount: await activity.locator('.creative-activity').count() }
    record('real-original-react-receipt-disclosures-observed-after-prior-driver-race')
    for (let index = 0; index < receiptCount; index++) {
      try { await actualDisclosure(receipts.nth(index), 'expand existing original operation receipt ' + (index + 1), '.creative-activity') }
      catch { return await unavailable('A real original receipt disclosure did not mount its original tool summary; no replacement or fallback was used.', activity) }
    }
    const exact = activity.locator(`.creative-activity[data-session-id="${original.sessionId}"][data-turn-id="${original.inputOperationId}"][data-part-id="${original.nativePartId}"]`)
    if (await exact.count() !== 1) return await unavailable('The exact original r4 native receipt was absent after real original disclosures. No materials-panel shortcut or locate API fallback was used.', activity)
    await actualDisclosure(exact, 'expand existing original successful r4 native receipt')
    const card = exact.locator(`[data-object-kind="document"][data-object-id="${original.documentId}"][data-object-revision="4"]`)
    try { await waitFor(async () => await card.count() === 1, 'same real original native r4 card mounted', 5000) }
    catch { return await unavailable('The original successful r4 receipt has no real native card after bounded React mounting; no card was fabricated.', activity) }
    await waitFor(async () => await card.getAttribute('data-artifact-state') === 'available', 'the same original r4 card is actually available')
    state.actualOriginalCard = await card.evaluate(node => ({ objectKind: node.dataset.objectKind, objectId: node.dataset.objectId, revision: node.dataset.objectRevision, artifactState: node.dataset.artifactState, text: node.innerText }))
    assert(state.actualOriginalCard.text.includes(state.established.document.value.title))
    state.captures = [await t.capture('r2-unknown-location-continuation-01-same-original-gate-and-native-r4-card')]
    const open = button(card, /^(打开编辑|Open to edit)(?: ·.*)?$/u)
    assert.equal(await open.count(), 1); assert(await open.isEnabled())
    record('before-only-original-r4-card-locator-click')
    await t.s.click(open, 'locate the existing original r4 native document without editing or taking over')
    state.actions.push('clicked-original-r4-card-native-locator-only')
    const native = p.locator(`.creative-context[data-context-kind="materials"] .creative-document[data-document-id="${original.documentId}"]`)
    await native.waitFor(); assert.equal(await native.count(), 1)
    await waitFor(async () => native.evaluate(node => document.activeElement === node), 'original native r4 document really receives locator focus')
    state.actualNativeDocument = await native.evaluate(node => {
      const rect = node.getBoundingClientRect(), container = node.closest('.creative-context-body')?.getBoundingClientRect()
      return { id: node.dataset.documentId, title: node.querySelector('h3')?.textContent, revision: node.querySelector('.creative-project-panel-meta')?.textContent,
        text: node.querySelector('.creative-document-text')?.textContent, activeElementIsExactDocument: document.activeElement === node,
        activeEditorCount: node.querySelectorAll('.creative-document-editor').length,
        geometry: { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
          visible: !!container && rect.bottom > container.top && rect.top < container.bottom && rect.right > container.left && rect.left < container.right } }
    })
    assert.equal(state.actualNativeDocument.id, original.documentId); assert.equal(state.actualNativeDocument.revision, 'r4')
    assert.equal(state.actualNativeDocument.title, state.established.document.value.title); assert.equal(state.actualNativeDocument.text, state.established.document.value.text)
    assert(state.actualNativeDocument.activeElementIsExactDocument && state.actualNativeDocument.activeEditorCount === 0 && state.actualNativeDocument.geometry.visible)
    assert.equal(await button(native, /^(人工编辑|Edit manually)$/u).count(), 1)
    state.captures.push(await t.capture('r2-unknown-location-continuation-02-original-r4-focused-unedited'))
    state.after = await observe(t); assertOriginal(state.after, originalSource); unchanged(state.before, state.after); unchanged(prior.before, state.after)
    assert.equal(sha(fs.readFileSync(f.checkpoint)), state.originalAttempt.checkpointSha256, 'Preserve every byte of the original Failed attempt.')
    assert.equal(sha(fs.readFileSync(sourceCheckpoint)), state.source.sha256)
    result = { ...result, status: 'Passed', originalAttempt: state.originalAttempt, originalUiMounted: state.originalUiMounted, actualUnknownCard: state.actualUnknownCard,
      actualOriginalCard: state.actualOriginalCard, actualNativeDocument: state.actualNativeDocument, captures: state.captures, actions: state.actions,
      currentPackageIdentity: state.currentPackageIdentity, source: state.source, before: state.before, after: state.after,
      unknownGateStillActive: true, noOriginalReplayOrModelRequest: true, exactOriginalDocumentUnchanged: true,
      scenarioLimits: { originalAttempt: 'Failed', automaticVerdictReadback: 'Unrun', humanGateRelease: 'Unrun', detailsModal: 'Unrun', editOrTakeover: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun' } }
    record('same-original-true-unknown-scope-and-r4-native-location-verified', result); return result
  } catch (error) {
    result = { ...result, status: 'Failed', error: String(error.stack ?? error), actions: state.actions,
      before: state.before ?? null, after: await observe(t).catch(cause => ({ readError: String(cause) })) }
    record('same-original-continuation-failure-preserved', result); throw error
  } finally {
    const file = path.join(f.output, `unknown-location-same-original-continuation-result-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
    fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  }
}

module.exports = { inspect, run, continueSameOriginal }
