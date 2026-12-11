'use strict'

// Bind the original request-25 server/bridge ledger to the original package-9
// input. This is entirely offline and preserves the earlier 13-check audit.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const directory = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/actual-package-ninth-1794869985484')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function auditLedger() {
  const sources = {}, read = name => {
    const file = path.join(directory, name), bytes = fs.readFileSync(file)
    sources[name] = { file, sha256: sha(bytes), bytes: bytes.length }
    return bytes.toString('utf8')
  }
  const ledger = JSON.parse(read('final-ninth-owned-model-ledgers.json'))
  const original = JSON.parse(read('verdict-reload-original-result-1794870124636-385da7e9.json'))
  const checkpoint = read('verdict-reload-original-checkpoint.jsonl').trim().split(/\r?\n/u).map(JSON.parse).at(-1)
  const model = JSON.parse(read('verdict-reload-original-model-25.json'))
  const priorAudit = JSON.parse(read('verdict-reload-exact-original-offline-supplement-1794870507836-207a8b9d.json'))
  assert.equal(original.status, 'Failed'); assert.equal(checkpoint.status, 'Failed'); assert.equal(priorAudit.status, 'Passed')
  assert.equal(priorAudit.checks.length, 13); assert.equal(priorAudit.limits.rawServerDiagnosticCapture, 'Unrun')
  const checks = [], check = (id, execute, evidence) => { execute(); checks.push({ id, status: 'Passed', evidence }) }
  const requestHash = sha(JSON.stringify(model)), expectedWire = checkpoint.wire.find(row => row.requestIndex === 25)
  const fixtureRows = ledger.fixtureEvidence.filter(row => row.requestIndex === 25)
  const normalRows = ledger.normalRequests.filter(row => row.bodySha256 === requestHash)
  check('one-exact-request25-on-both-owned-local-http-servers', () => {
    assert.equal(fixtureRows.length, 1); assert.equal(normalRows.length, 1); assert.equal(expectedWire.sha256, requestHash)
    assert.equal(fixtureRows[0].requestSha256, requestHash); assert.equal(normalRows[0].executionObjective, checkpoint.goal)
    assert.equal(fixtureRows[0].requestBytes, normalRows[0].requestBytes)
  }, { requestHash, originalWire: expectedWire, fixtureRequest: fixtureRows[0], normalRequest: normalRows[0] })
  const fixture = fixtureRows[0], normal = normalRows[0]
  check('actual-request25-failed-with-forwarded-http400', () => {
    assert.equal(fixture.state, 'failed'); assert.equal(fixture.statusCode, 400)
    assert.equal(normal.statusCode, 400); assert.equal(normal.state, 'completed')
    assert(fixture.startedAt >= normal.startedAt); assert.equal(fixture.finishedAt, normal.finishedAt)
    assert.deepEqual(fixture.emittedCallIds, []); assert.deepEqual(fixture.emittedToolNames, [])
  }, { fixtureState: fixture.state, fixtureStatus: fixture.statusCode, normalState: normal.state, normalStatus: normal.statusCode,
    originalRequest25EmittedCallIds: fixture.emittedCallIds, originalRequest25EmittedToolNames: fixture.emittedToolNames })
  const messages = model.messages.filter(row => row.role === 'tool' && row.tool_call_id === checkpoint.nativeCall.callId)
  assert.equal(messages.length, 1)
  const receipt = JSON.parse(messages[0].content)
  check('raw-request25-diagnostic-identifies-the-fixture-noncontract-field-assertion', () => {
    assert.equal(receipt.state, 'completed'); assert.equal(receipt.operationId, checkpoint.nativeScope.operationId)
    assert(!Object.hasOwn(receipt, 'tool')); assert.equal(fixture.error.name, 'AssertionError')
    assert(fixture.error.message.includes('+ undefined')); assert(fixture.error.message.includes("- 'project_document'"))
    assert(priorAudit.reproducedFixtureAssertion.includes(fixture.error.message.trim()))
    assert.equal(checkpoint.consumed.length, 0)
  }, { actualOriginalRequestError: fixture.error, actualCompletedPublicReceipt: receipt, originalConsumedCount: checkpoint.consumed.length,
    diagnosticBoundary: 'The actual request-25 record.error is the original server diagnostic. fixtureDiagnostics.firstError records request 10 and is not attributed to request 25.' })
  const after = original.observation, saves = after.facts.events.filter(row => row.type === 'document_saved')
  const completed = after.facts.events.filter(row => row.type === 'tool_completed' && row.operation_id === checkpoint.nativeScope.operationId)
  const sessionErrors = after.facts.events.filter(row => row.type === 'runtime_activity' && row.data.eventType === 'session.error')
  const gateEvents = after.facts.events.filter(row => row.type === 'effect_reconciliation_required')
  const actualRead = original.logs.find(row => row.kind === 'automatic-original-read-result')
  check('native-completion-preceded-request25-fixture400-and-unknown-input', () => {
    assert.equal(saves.length, 1); assert.equal(completed.length, 1); assert.equal(sessionErrors.length, 1); assert.equal(gateEvents.length, 1)
    assert(saves[0].created_at < completed[0].created_at)
    assert(completed[0].created_at < normal.startedAt && normal.startedAt <= fixture.startedAt)
    assert(fixture.finishedAt < sessionErrors[0].created_at && sessionErrors[0].created_at < gateEvents[0].created_at)
    assert.equal(gateEvents[0].operation_id, checkpoint.turnId)
    assert.equal(gateEvents[0].data.reason, 'runtime_interrupted')
    assert(Date.parse(gateEvents[0].created_at) < actualRead.at)
  }, { nativeSaveAt: saves[0].created_at, nativeToolCompletedAt: completed[0].created_at,
    normalRequest25StartedAt: normal.startedAt, fixtureRequest25StartedAt: fixture.startedAt, fixture400FinishedAt: fixture.finishedAt,
    runtimeSessionErrorAt: sessionErrors[0].created_at, newOriginalInputGateAt: gateEvents[0].created_at,
    automaticOriginalVerdictReadAt: new Date(actualRead.at).toISOString(),
    timingBoundary: 'The approved same-scope native call completed from the durable Main human verdict before the new Renderer read the verdict. Automatic read confirms that original verdict; it neither starts a replacement write nor clears the new unknown input gate.' })
  check('original-failed-attempt-and-new-sixth-unknown-remain', () => {
    assert.equal(original.status, 'Failed'); assert.equal(checkpoint.status, 'Failed')
    assert.equal(after.readiness.run.state, 'reconciliation_required'); assert.equal(after.readiness.run.turnId, checkpoint.turnId)
    assert.equal(after.readiness.canSubmit, false)
    const gate = after.facts.gateRows.find(row => row.id === gateEvents[0].data.gateId)
    assert(gate.value.active); assert.equal(gate.value.unknownEffects[0].operationId, checkpoint.turnId)
    assert.equal(after.facts.unknowns.length, 6); assert.equal(after.facts.gateRows.length, 6)
  }, { originalAttemptStatus: original.status, originalInputState: after.readiness.run, unknownCount: after.facts.unknowns.length, gateCount: after.facts.gateRows.length })
  check('global-first-error-remains-owned-by-request10', () => {
    assert.equal(ledger.fixtureDiagnostics.firstError.requestIndex, 10)
    assert.notEqual(ledger.fixtureDiagnostics.firstError.requestSha256, requestHash)
  }, ledger.fixtureDiagnostics.firstError)
  for (const source of Object.values(sources)) assert.equal(sha(fs.readFileSync(source.file)), source.sha256)
  const result = { schemaVersion: 1, status: 'Passed', scope: 'R06/P/offline-addendum-original-request25-ledger-error-causality',
    recordedAt: new Date().toISOString(), projectId: checkpoint.projectId, sessionId: checkpoint.sessionId, turnId: checkpoint.turnId,
    packageIdentity: checkpoint.packageIdentity, sources, checks, rawRequest25ServerDiagnosticCapture: 'Passed',
    conclusion: 'The sealed actual request-25 fixture record contains its AssertionError for undefined versus project_document, not merely an HTTP 400. Its request SHA, model objective, public completed original native receipt, bridge 400 and times bind it to the exact original input. Native save/tool completion preceded this fixture failure; session.error and the new runtime_interrupted input gate followed. Existing 13-check offline audit and original Failed attempt remain unchanged.',
    limits: { prior13CheckAuditRawServerDiagnosticCapture: 'Unrun', originalAcceptanceAttempt: 'Failed', wholeInputCompletion: 'Failed', liveReobservation: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', humanGateRelease: 'Unrun' },
    boundary: 'Reads sealed task evidence only. No live server, App, database, profile, journal, model, UI, approval, input, reload, retry, gate release or process action. Per-request error capture is additional evidence; the older global firstError is preserved with its own original identity.' }
  const file = path.join(directory, `verdict-reload-request25-sealed-ledger-addendum-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2), { flag: 'wx' })
  return { status: result.status, scope: result.scope, file, sha256: sha(fs.readFileSync(file)), checkCount: checks.length,
    rawRequest25ServerDiagnosticCapture: result.rawRequest25ServerDiagnosticCapture, originalAcceptanceAttempt: result.limits.originalAcceptanceAttempt }
}

module.exports = { auditLedger }
if (require.main === module) console.log(JSON.stringify(auditLedger(), null, 2))
