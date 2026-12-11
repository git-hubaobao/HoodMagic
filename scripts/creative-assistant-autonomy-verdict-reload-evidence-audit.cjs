'use strict'

// Offline audit of the one immutable package-9 race. No App, live profile,
// provider, bridge, journal, approval, input, reload or process is contacted.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const directory = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/actual-package-ninth-1794869985484')
const sha = value => createHash('sha256').update(value).digest('hex')
const jsonSha = value => sha(JSON.stringify(value))
const clone = value => JSON.parse(JSON.stringify(value))

function audit() {
  const sources = {}, read = name => {
    const file = path.join(directory, name), bytes = fs.readFileSync(file)
    sources[name] = { file, sha256: sha(bytes), bytes: bytes.length }
    return bytes.toString('utf8')
  }
  const original = JSON.parse(read('verdict-reload-original-result-1794870124636-385da7e9.json'))
  const checkpoint = read('verdict-reload-original-checkpoint.jsonl').trim().split(/\r?\n/u).map(JSON.parse).at(-1)
  const model = JSON.parse(read('verdict-reload-original-model-25.json'))
  const bundle = JSON.parse(read('verdict-reload-actual-loaded-bundle-1794870063346.json'))
  const helperFile = path.join(root, 'scripts/creative-assistant-autonomy-verdict-reload-package-qa.cjs')
  const helperBytes = fs.readFileSync(helperFile), helper = helperBytes.toString('utf8')
  const helperSha256 = sha(helperBytes)
  assert.equal(helperSha256, checkpoint.scriptSha256, 'Audit the unchanged exact helper used by the original attempt.')
  assert.equal(original.status, 'Failed'); assert.equal(checkpoint.status, 'Failed')
  assert.equal(checkpoint.sessionId, original.sessionId); assert.equal(checkpoint.turnId, original.turnId)
  assert(original.error.includes('Every existing unknown operation remains unchanged'))
  const before = checkpoint.baseline, after = original.observation, logs = original.logs
  const checks = [], check = (id, execute, evidence) => { execute(); checks.push({ id, status: 'Passed', evidence }) }
  const exact = checkpoint.originalResolution, nativeScope = checkpoint.nativeScope
  const logsOf = kind => logs.filter(log => log.kind === kind)
  const identity = value => { const { type: _type, ...rest } = value; return rest }
  const resolve = logsOf('resolve-call'), oldAck = logsOf('old-resolve-acknowledgement'), reads = logsOf('automatic-original-read-call'), results = logsOf('automatic-original-read-result')
  const unload = logsOf('original-renderer-beforeunload'), boot = logsOf('journal-observer-boot').filter(row => row.boot === 'reloaded-renderer')
  const removed = logsOf('original-journal-remove').filter(row => row.boot === 'reloaded-renderer')
  check('one-original-resolve-with-full-exact-identity', () => {
    assert.equal(resolve.length, 1); assert.deepEqual(identity(resolve[0].value), exact)
    assert.equal(exact.decision, 'approve'); assert.equal(exact.approvalId, original.approvalId)
    assert.equal(exact.expectedRevision, checkpoint.approval.revision)
  }, resolve)
  check('old-renderer-did-not-acknowledge-before-real-reload', () => {
    assert.equal(oldAck.length, 0); assert(!logs.some(row => row.kind === 'original-journal-remove' && row.boot === 'original-renderer'))
    assert.equal(checkpoint.realReloadObserved, true)
  }, { oldAckCount: oldAck.length, realReloadObserved: checkpoint.realReloadObserved })
  check('same-original-journal-survived-old-unload-and-new-boot', () => {
    assert.equal(unload.length, 1); assert.equal(boot.length, 1)
    assert.deepEqual(unload[0].value.original, exact); assert.deepEqual(boot[0].value.original, exact)
    assert(unload[0].executionContextId !== boot[0].executionContextId)
  }, { unload, boot })
  const verdict = after.facts.receipts.find(row => row.operation_id === exact.operationId)
  const verdictEvents = after.facts.events.filter(row => row.type === 'tool_approval_resolved')
  check('one-production-immutable-original-verdict', () => {
    assert(verdict); assert.equal(verdict.result.id, exact.approvalId); assert.equal(verdict.result.revision, exact.expectedRevision + 1)
    assert.equal(verdict.result.status, 'approved'); assert.equal(verdictEvents.length, 1)
    assert.equal(verdictEvents[0].operation_id, exact.operationId); assert.equal(verdictEvents[0].data.approvalId, exact.approvalId)
  }, { verdict, verdictEvents })
  check('automatic-exact-original-read-returned-production-applied-receipt', () => {
    assert(reads.length >= 1 && results.length >= 1)
    for (const row of reads) assert.deepEqual(row.value, exact)
    for (const row of results) {
      assert.deepEqual(row.value.original, exact); assert.equal(row.value.result.state, 'applied')
      assert.deepEqual(row.value.result.receipt, verdict.result)
    }
    assert.equal(removed.length, 1); assert.deepEqual(removed[0].value.original, exact)
    assert(removed[0].at >= results.at(-1).at)
  }, { reads, results, removed })
  const approval = after.facts.ownerOperations.find(row => row.id === exact.approvalId)
  const operation = after.facts.ownerOperations.find(row => row.id === nativeScope.operationId)
  check('same-original-approved-live-native-scope-completed', () => {
    assert.deepEqual(approval.value.scope, nativeScope); assert.equal(approval.value.status, 'approved')
    assert.deepEqual(operation.value.scope, nativeScope); assert.equal(operation.value.phase, 'completed')
    assert.equal(operation.value.tool, 'project_document'); assert.equal(operation.value.receipt.operationId, nativeScope.operationId)
    assert.equal(operation.value.receipt.phase, 'completed'); assert.equal(checkpoint.writeCount, 1)
    assert.equal(checkpoint.emitted.filter(row => row.kind === 'one-original-native-write').length, 1)
  }, { approval, operation, nativeCall: checkpoint.nativeCall })
  const newDocuments = after.facts.documents.filter(row => !before.facts.documents.some(prior => prior.id === row.id))
  const saved = after.facts.events.filter(row => row.type === 'document_saved')
  const completed = after.facts.events.filter(row => row.type === 'tool_completed' && row.operation_id === nativeScope.operationId)
  check('one-original-native-r1-document-and-save', () => {
    assert.equal(newDocuments.length, 1); assert.equal(newDocuments[0].revision, 1)
    assert.equal(newDocuments[0].value.title, checkpoint.documentTitle); assert.equal(newDocuments[0].value.text, checkpoint.documentText)
    assert.equal(newDocuments[0].value.sourceSessionId, checkpoint.sessionId)
    assert.equal(saved.length, 1); assert.equal(saved[0].operation_id, nativeScope.operationId); assert.equal(saved[0].data.documentId, newDocuments[0].id)
    assert.equal(completed.length, 1); assert.equal(completed[0].data.phase, 'completed')
    assert.equal(operation.value.receipt.result.documentId, newDocuments[0].id); assert.equal(operation.value.receipt.result.revision, 1)
  }, { newDocuments, saved, completed })
  const compare = (prior, current) => prior.map(row => ({ id: row.id, priorSha256: jsonSha(row), currentSha256: jsonSha(current.find(item => item.id === row.id)), equal: JSON.stringify(row) === JSON.stringify(current.find(item => item.id === row.id)) }))
  const oldUnknowns = compare(before.facts.unknowns, after.facts.unknowns), oldGates = compare(before.facts.gateRows, after.facts.gateRows), oldDocuments = compare(before.facts.documents, after.facts.documents)
  check('all-five-preexisting-unknowns-and-gates-and-four-documents-exactly-preserved', () => {
    assert.equal(oldUnknowns.length, 5); assert.equal(oldGates.length, 5); assert.equal(oldDocuments.length, 4)
    assert(oldUnknowns.every(row => row.equal)); assert(oldGates.every(row => row.equal)); assert(oldDocuments.every(row => row.equal))
    for (const row of before.gates) assert.deepEqual(after.gates.find(item => item.id === row.id), row)
  }, { oldUnknowns, oldGates, oldDocuments })
  const addedUnknowns = after.facts.unknowns.filter(row => !before.facts.unknowns.some(prior => prior.id === row.id))
  const addedGates = after.facts.gateRows.filter(row => !before.facts.gateRows.some(prior => prior.id === row.id))
  check('new-sixth-input-unknown-and-gate-remain-active-with-original-id', () => {
    assert.equal(addedUnknowns.length, 1); assert.equal(addedUnknowns[0].id, checkpoint.turnId); assert.equal(addedUnknowns[0].value.phase, 'reconciliation_required')
    assert.equal(addedGates.length, 1); assert.equal(addedGates[0].value.active, true); assert.equal(addedGates[0].value.targetId, checkpoint.sessionId)
    assert.equal(addedGates[0].value.unknownEffects.length, 1); assert.equal(addedGates[0].value.unknownEffects[0].operationId, checkpoint.turnId)
    assert.equal(addedGates[0].value.unknownEffects[0].reason, 'runtime_interrupted')
    assert.equal(after.readiness.run.state, 'reconciliation_required'); assert.equal(after.readiness.canSubmit, false)
  }, { addedUnknowns: addedUnknowns.map(row => ({ id: row.id, revision: row.revision, updatedAt: row.updated_at, phase: row.value.phase })), addedGates, readiness: after.readiness.run })
  const toolMessages = model.messages.filter(row => row.role === 'tool' && row.tool_call_id === checkpoint.nativeCall.callId)
  const assistantCalls = model.messages.flatMap(row => row.tool_calls ?? []).filter(row => row.id === checkpoint.nativeCall.callId)
  let reproducedError
  const modelReceipt = JSON.parse(toolMessages[0].content)
  check('actual-model25-consumed-original-completed-native-receipt', () => {
    assert.equal(toolMessages.length, 1); assert.equal(assistantCalls.length, 1); assert.equal(assistantCalls[0].function.name, 'project_document')
    assert.equal(modelReceipt.operationId, nativeScope.operationId); assert.equal(modelReceipt.state, 'completed')
    assert.equal(modelReceipt.result.documentId, newDocuments[0].id); assert.equal(modelReceipt.result.revision, 1)
    assert(!modelReceipt.error && !modelReceipt.isError && !modelReceipt.code)
  }, { requestIndex: 25, originalCall: assistantCalls[0], modelReceipt })
  check('deterministic-fixture-rejected-absent-noncontract-tool-field', () => {
    assert(helper.includes("assert.equal(receipt.tool, 'project_document')")); assert.equal(checkpoint.consumed.length, 0)
    assert(!Object.hasOwn(modelReceipt, 'tool'))
    try { assert.equal(modelReceipt.tool, 'project_document') } catch (error) { reproducedError = String(error.stack ?? error) }
    assert(reproducedError?.includes('undefined')); assert(reproducedError.includes('project_document'))
  }, { originalHelper: { file: helperFile, sha256: helperSha256 }, absentField: 'tool', actualPublicReceipt: modelReceipt,
    evidenceKind: 'Offline reproduction of the exact fixture assertion using the immutable actual model-25 receipt. This is not a raw server diagnostic.' })
  const sessionErrors = after.facts.events.filter(row => row.type === 'runtime_activity' && row.data.eventType === 'session.error')
  const gateEvents = after.facts.events.filter(row => row.type === 'effect_reconciliation_required')
  check('native-save-preceded-runtime-session-error-and-new-unknown-gate', () => {
    assert.equal(sessionErrors.length, 1); assert.equal(gateEvents.length, 1)
    assert(saved[0].created_at < completed[0].created_at && completed[0].created_at < sessionErrors[0].created_at)
    assert(sessionErrors[0].created_at < gateEvents[0].created_at)
    assert.equal(gateEvents[0].operation_id, checkpoint.turnId)
  }, { savedAt: saved[0].created_at, nativeCompletedAt: completed[0].created_at, sessionError: sessionErrors[0], gateEvent: gateEvents[0] })
  check('passive-points-bound-to-actual-loaded-production-bundle', () => {
    assert.equal(checkpoint.bundleObserver.loadedScriptSha256, bundle.loadedScriptSha256)
    assert.equal(bundle.points.length, 4); assert(bundle.points.every(row => row.actualLocations.length > 0))
    assert(bundle.url.includes('app.asar/out/renderer/assets/'))
  }, { url: bundle.url, loadedScriptSha256: bundle.loadedScriptSha256, actualApprovalComponentSha256: bundle.actualApprovalComponentSha256 })
  for (const evidence of Object.values(sources)) assert.equal(sha(fs.readFileSync(evidence.file)), evidence.sha256, 'No original evidence byte may change.')
  const result = { schemaVersion: 1, status: 'Passed', scope: 'R06/P/offline-supplement-exact-automatic-verdict-read-and-same-live-native-call-only',
    recordedAt: new Date().toISOString(), originalAttemptStatus: original.status, originalStage: checkpoint.stage,
    packageIdentity: checkpoint.packageIdentity, projectId: checkpoint.projectId, sessionId: checkpoint.sessionId, turnId: checkpoint.turnId,
    originalResolution: exact, nativeScope, checks, sources, reproducedFixtureAssertion: reproducedError,
    conclusion: 'The original human verdict survived a real Renderer reload and was automatically read with the complete original identity; one same-scope native tool had completed and saved exactly one r1 document. All five preexisting unknowns/gates remained exact. A subsequent deterministic-fixture assertion rejected an absent tool field in the actual valid completed public tool receipt; a runtime session.error and a new original-input runtime_interrupted gate followed. The new sixth unknown remains real and active. The original driver Failed is preserved.',
    limits: { originalAcceptanceAttempt: 'Failed', wholeInputCompletion: 'Failed', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', humanGateRelease: 'Unrun', livePublicReobservation: 'Unrun', rawServerDiagnosticCapture: 'Unrun' },
    boundary: 'Only immutable raw JSON/checkpoint/model-request/bundle-manifest files and the unchanged original helper source were read. No live App/profile/provider/DB/journal/API/IPC or UI was operated. Storage wrapper in the original attempt preserved setItem and then injected one genuine Renderer reload; that original explicit fault injection remains disclosed. This supplement neither replays nor upgrades the original Failed whole-input attempt.' }
  const file = path.join(directory, `verdict-reload-exact-original-offline-supplement-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  return { status: result.status, scope: result.scope, file, sha256: sha(fs.readFileSync(file)), checkCount: checks.length, originalAttemptStatus: result.originalAttemptStatus, limits: result.limits }
}

module.exports = { audit }
if (require.main === module) console.log(JSON.stringify(audit(), null, 2))
