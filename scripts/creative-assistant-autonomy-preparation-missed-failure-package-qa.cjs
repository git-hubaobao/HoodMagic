'use strict'

// A read-only supplement for the one already-interrupted preparation attempt.
// It preserves the failed taskkill and arm artifacts. It never sends, retries,
// reconciles, stops, starts, kills, changes a router or writes the database.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const preparation = require('./creative-assistant-autonomy-preparation-boundaries-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))
function fingerprint(value) {
  const canonical = input => Array.isArray(input) ? input.map(canonical) : input && typeof input === 'object'
    ? Object.fromEntries(Object.entries(input).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : input
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
}
function inside(base, file) {
  const relative = path.relative(base, file)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only this task-owned execution evidence.')
}
function preserved(before, after, field, key = 'id') {
  const latest = new Map(after[field].map(row => [row[key], row]))
  for (const row of before[field]) assert.deepEqual(latest.get(row[key]), row, 'Original ' + field + ' remains exact: ' + row[key])
  return before[field].length
}
function readImmutable(file) {
  const absolute = path.resolve(file); inside(evidenceRoot, absolute)
  return { file: absolute, sha256: hash(absolute), value: JSON.parse(fs.readFileSync(absolute, 'utf8')) }
}

async function finalizeMissedFailure(t, { targetGoneEvidenceFile } = {}) {
  assert.equal(typeof targetGoneEvidenceFile, 'string', 'Parent supplies independent read-only proof that the exact original target is gone.')
  const output = path.resolve(t.output); inside(evidenceRoot, output)
  const journal = path.join(output, 'preparation-failure-original-checkpoint.jsonl')
  const journalSha256 = hash(journal)
  const originalRows = fs.readFileSync(journal, 'utf8').trim().split(/\r?\n/u).map(row => JSON.parse(row))
  const original = originalRows.at(-1)
  const candidate = readImmutable(path.join(output, 'preparation-failure-captured-before-parent-action.json'))
  const action = readImmutable(path.join(output, 'preparation-failure-root-owned-process-action-raw.json'))
  const gone = readImmutable(targetGoneEvidenceFile)
  const laterSceneJournal = path.join(output, 'late-media-original-checkpoint.jsonl')
  const laterSceneJournalSha256 = hash(laterSceneJournal)
  const laterSceneRows = fs.readFileSync(laterSceneJournal, 'utf8').trim().split(/\r?\n/u).map(row => JSON.parse(row))
  const laterScene = laterSceneRows.at(-1)
  assert(typeof laterScene.goal === 'string' && /^R2_LATE_MEDIA_[a-f0-9]+ /u.test(laterScene.goal))
  const failures = fs.readdirSync(output).filter(name => /^preparation-failure-arm-failed-\d+-[a-f0-9]+\.json$/u.test(name)).map(name => readImmutable(path.join(output, name)))
  assert.equal(failures.length, 1, 'Retain the one original arm failure; do not select among substitute attempts.')
  const failed = failures[0]
  const protectedFiles = [candidate, action, gone, failed, readImmutable(original.baselineEvidenceFile)]
  const modelBefore = { fixture: t.fixture.evidence.length, normal: t.dualModel.requests.length }
  const result = {
    status: 'Unrun', scenarioStatus: 'Unrun', preservationStatus: 'Unrun', layers: ['P'], recordedAt: new Date().toISOString(),
    scenarios: [{ id: 'S02', subscenario: 'preparation-failure-preserved-input', layers: ['P'] }],
    boundary: 'Read-only same-original postmortem after a genuine owned official runtime-child interruption. The original failed command and helper failure remain Failed. A later dispatched unknown input cannot prove preparation failure or restored draft.',
    helper: { file: __filename, sha256: hash(__filename) },
    originalEvidence: { journal, journalSha256, candidate: { file: candidate.file, sha256: candidate.sha256 }, failedAction: { file: action.file, sha256: action.sha256, status: action.value.status },
      armFailure: { file: failed.file, sha256: failed.sha256, status: failed.value.status }, targetGone: { file: gone.file, sha256: gone.sha256 }, baseline: { file: original.baselineEvidenceFile, sha256: original.baselineEvidenceSha256 } },
    laterIndependentSceneEvidence: { journal: laterSceneJournal, journalSha256: laterSceneJournalSha256, goal: laterScene.goal, sessionId: laterScene.sessionId },
  }
  try {
    assert.equal(original.mode, 'failure'); assert.equal(original.stage, 'original-attempt-failure-preserved'); assert.equal(original.status, 'Failed')
    assert.equal(original.actionCallbackAttempted, true); assert.equal(original.capturedSha256, candidate.sha256)
    assert.equal(failed.value.status, 'Failed'); assert.match(original.error, /128 !== 0/u)
    assert.equal(action.value.status, 'Failed'); assert.equal(action.value.action.exitCode, 128)
    assert.equal(action.value.action.executable.toLowerCase(), 'taskkill.exe')
    assert.deepEqual(action.value.action.args, ['/PID', String(candidate.value.targetPid), '/T', '/F'])
    assert.equal(action.value.targetPid, candidate.value.targetPid)
    assert.equal(action.value.candidateEvidenceSha256, candidate.sha256)
    assert.equal(candidate.value.originalInputOperationId, original.inputId)
    assert.equal(candidate.value.runtimeInputId, original.runtimeInputId)
    assert.equal(candidate.value.target.kind, 'new-owned-official-runtime-child')
    assert.equal(Number(candidate.value.target.ParentProcessId), original.launchBefore.pid)
    assert.equal(Number(candidate.value.target.ProcessId), candidate.value.targetPid)
    assert.equal(candidate.value.target.executableSha256, original.installedRuntime.executableSha256)
    assert.equal(path.resolve(candidate.value.target.ExecutablePath).toLowerCase(), path.resolve(original.installedRuntime.executable).toLowerCase())
    assert.equal(candidate.value.observed.scene.input.value.phase, 'queued')
    assert.equal(candidate.value.observed.scene.input.value.runtimeSessionId, undefined)
    assert.equal(candidate.value.observed.scene.input.value.runtimeKey, undefined)
    assert.equal(candidate.value.observed.scene.runningReceipt, null)
    // Parent records this narrow read-only follow-up independently of taskkill's
    // aggregate exit status. We do not reinterpret that original command.
    assert.equal(gone.value.targetPid, candidate.value.targetPid)
    assert.equal(gone.value.originalMainPid, original.launchBefore.pid)
    assert(Number.isFinite(Date.parse(gone.value.recordedAt)) && Date.parse(gone.value.recordedAt) >= Date.parse(action.value.finishedAt))
    assert.equal(gone.value.command, `Get-CimInstance Win32_Process -Filter 'ProcessId = ${candidate.value.targetPid} OR ProcessId = ${original.launchBefore.pid}' | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate`)
    assert(Array.isArray(gone.value.rows))
    assert.equal(gone.value.rows.filter(row => Number(row.ProcessId) === candidate.value.targetPid).length, 0)
    const retainedMains = gone.value.rows.filter(row => Number(row.ProcessId) === original.launchBefore.pid)
    assert.equal(retainedMains.length, 1)
    assert.equal(path.resolve(retainedMains[0].ExecutablePath).toLowerCase(), path.resolve(original.launchBefore.executable).toLowerCase())

    const observation = await preparation.inspect(t, { mode: 'failure', live: true })
    const state = observation.original.state, after = observation.observation, before = state.baseline
    result.observationEvidence = { file: observation.file, sha256: hash(observation.file) }
    assert.equal(state.inputId, original.inputId); assert.equal(state.marker, original.marker)
    assert.equal(after.launch.pid, original.launchBefore.pid, 'The actual packaged Main remains the same; only its owned child was interrupted.')
    assert.deepEqual(after.launch.packageIdentity, original.launchBefore.packageIdentity)
    assert(after.model.fixtureRequestCount >= original.beforeSendModel.fixtureRequestCount)
    assert(after.model.normalRequestCount >= original.beforeSendModel.normalRequestCount)
    assert.deepEqual(after.model.fixtureRequests.slice(0, original.beforeSendModel.fixtureRequestCount), original.beforeSendModel.fixtureRequests)
    assert.deepEqual(after.model.normalRequests.slice(0, original.beforeSendModel.normalRequestCount), original.beforeSendModel.normalRequests)
    const subsequentNormalRequests = after.model.normalRequests.slice(original.beforeSendModel.normalRequestCount)
    const subsequentFixtureRequests = after.model.fixtureRequests.slice(original.beforeSendModel.fixtureRequestCount)
    assert.equal(subsequentNormalRequests.length, subsequentFixtureRequests.length)
    assert(subsequentNormalRequests.every(row => row.executionObjective === laterScene.goal), 'Only the explicitly recorded later independent local-media goal may account for subsequent requests.')
    assert(subsequentNormalRequests.every(row => row.executionObjective !== original.inputText), 'The interrupted original failure objective is never replayed.')
    const laterInputOperations = after.facts.operations.filter(row => row.value.text === laterScene.goal && row.value.sessionId === laterScene.sessionId && row.value.inputId && !row.value.workItemId)
    assert.equal(laterInputOperations.length, 1); assert.notEqual(laterInputOperations[0].id, original.inputId)
    const subsequentNormalHashes = subsequentNormalRequests.map(row => row.bodySha256)
    assert.deepEqual(subsequentFixtureRequests.map(row => row.requestSha256), subsequentNormalHashes, 'Actual fixture requests correspond byte-for-byte to the exact independent ordinary-provider objectives.')
    assert.deepEqual({ fixture: t.fixture.evidence.length, normal: t.dualModel.requests.length }, modelBefore)
    assert.equal(hash(original.installedRuntime.executable), original.installedRuntime.executableSha256)
    assert.equal(hash(original.baselineEvidenceFile), original.baselineEvidenceSha256)
    const checked = {}
    for (const field of ['unknowns', 'gates', 'protectedUnknownSessions']) checked[field] = preserved(before, after.facts, field)
    for (const field of ['documents', 'tasks']) { assert.deepEqual(after.facts[field], before[field]); checked[field] = before[field].length }
    checked.links = preserved(before, after.facts, 'links')
    // The sole subsequent independent media input legitimately linked its
    // actual prepared asset. Permit only that exact completed-operation link,
    // not arbitrary additions or updates to any pre-existing permission row.
    const { state: _projectedState, targetRefs: _projectedTargets, ...completedReceipt } = laterScene.nativeReceipt ?? {}
    assert.equal(completedReceipt.tool, 'library_prepare_asset'); assert.equal(completedReceipt.phase, 'completed')
    assert.equal(completedReceipt.projectId, original.projectId); assert.equal(completedReceipt.sessionId, laterScene.sessionId)
    assert.equal(completedReceipt.effect, 'committed'); assert.equal(completedReceipt.execution, 'succeeded'); assert.equal(completedReceipt.delivery, 'ready')
    assert.deepEqual(completedReceipt.artifacts, [laterScene.target]); assert.equal(laterScene.target.kind, 'asset')
    assert.equal(completedReceipt.result?.id, laterScene.target.id)
    const completedOperation = after.facts.operations.find(row => row.id === completedReceipt.operationId)
    assert(completedOperation); assert.equal(completedOperation.value.phase, 'completed'); assert.equal(completedOperation.value.tool, 'library_prepare_asset')
    assert.deepEqual(completedOperation.value.scope, { projectId: original.projectId, sessionId: laterScene.sessionId, operationId: completedReceipt.operationId })
    assert.deepEqual(completedOperation.value.receipt, completedReceipt)
    const durableReceipt = after.facts.receipts.find(row => row.operation_id === completedReceipt.operationId + ':receipt')
    assert(durableReceipt); assert.deepEqual(durableReceipt.result, completedReceipt)
    const expectedLinkId = 'link-' + fingerprint({ projectId: original.projectId, kind: 'asset', id: laterScene.target.id })
    const oldLinkIds = new Set(before.links.map(row => row.id)), newLinks = after.facts.links.filter(row => !oldLinkIds.has(row.id))
    assert.equal(newLinks.length, 1); const laterLink = newLinks[0]
    assert.equal(laterLink.id, expectedLinkId); assert.equal(laterLink.project_id, original.projectId); assert.equal(laterLink.revision, 1)
    assert.deepEqual(laterLink.value, { objectKind: 'asset', objectId: laterScene.target.id, relation: 'owned', access: 'write', createdBySessionId: laterScene.sessionId })
    assert.equal(laterLink.created_at, laterLink.updated_at)
    assert(Date.parse(laterLink.created_at) >= Date.parse(completedOperation.created_at) && Date.parse(laterLink.created_at) <= Date.parse(completedOperation.updated_at))
    const linkReceiptId = completedReceipt.operationId + ':link:' + fingerprint({ kind: 'asset', id: laterScene.target.id })
    const linkReceipt = after.facts.receipts.find(row => row.operation_id === linkReceiptId)
    assert(linkReceipt); assert.deepEqual(linkReceipt.result, { linkId: expectedLinkId })
    result.laterIndependentSceneEvidence.completedNativeOperationId = completedReceipt.operationId
    result.laterIndependentSceneEvidence.durableReceiptOperationId = durableReceipt.operation_id
    result.laterIndependentSceneEvidence.exactAllowedNewLink = clone(laterLink)
    result.laterIndependentSceneEvidence.durableLinkReceiptOperationId = linkReceiptId
    checked.receipts = preserved(before, after.facts, 'receipts', 'operation_id')
    checked.events = preserved(before, after.facts, 'events', 'sequence')
    const inputs = after.facts.ownedOperations.filter(row => row.value.inputId && !row.value.workItemId)
    assert.equal(inputs.length, 1); const input = inputs[0]
    assert.equal(input.id, original.inputId); assert.equal(input.value.inputId, original.runtimeInputId)
    assert.equal(input.value.text, original.inputText)
    assert.deepEqual(input.value.inputClaim, candidate.value.inputClaim)
    assert.deepEqual(input.value.frozenInput, candidate.value.originalFrozenInput)
    assert.deepEqual(input.value.context, candidate.value.originalReferences)
    assert.equal(input.value.phase, 'reconciliation_required')
    assert.equal(typeof input.value.runtimeSessionId, 'string'); assert.equal(typeof input.value.runtimeKey, 'string')
    assert(input.value.contextEnvelope?.dispatch, 'Actual Main committed dispatch before the child interruption was observed.')
    assert.equal(after.facts.ownedEvents.filter(row => row.type === 'input_queued' && row.operation_id === input.id).length, 1)
    assert.equal(after.facts.ownedEvents.filter(row => row.type === 'conversation_projection' && row.operation_id === input.id && row.data.type === 'status' && row.data.state === 'running').length, 1)
    assert.equal(after.facts.receipts.filter(row => row.operation_id === input.id + ':running').length, 1)
    assert.equal(after.facts.owner.value.messages.filter(row => row.role === 'user' && row.turnId === input.id && row.text === original.inputText).length, 1)
    const oldUnknownIds = new Set(before.unknowns.map(row => row.id)), oldGateIds = new Set(before.gates.map(row => row.id))
    assert.deepEqual(after.facts.unknowns.filter(row => !oldUnknownIds.has(row.id)).map(row => row.id), [input.id])
    const newGates = after.facts.gates.filter(row => !oldGateIds.has(row.id))
    assert.equal(newGates.length, 1); const gate = newGates[0]
    assert.equal(gate.value.active, true); assert.equal(gate.value.level, 'session'); assert.equal(gate.value.targetId, original.sessionId)
    assert.equal(gate.value.unknownEffects.length, 1); assert.equal(gate.value.unknownEffects[0].operationId, input.id)
    assert.equal(gate.value.unknownEffects[0].tool, 'primary_input')
    assert.equal(after.readiness.run.state, 'reconciliation_required'); assert(after.readiness.run.unresolvedOperationIds.includes(input.id))
    assert(after.publicGates.some(row => row.id === gate.id && row.value.active))
    assert.equal(after.facts.ownedOperations.filter(row => row.value.kind === 'runtime_known_stop').length, 0)
    assert.equal(after.queue.length, 0)
    result.reason = 'The exact owned official runtime child was interrupted, but the same original input had already committed runtimeSessionId, runtimeKey, dispatch and one running receipt. It correctly remains reconciliation_required behind its own real gate. This misses failed_before_submit and draft/reference restoration; the preparation-failure P subscenario remains Unrun. No replacement input, reconciliation, retry or model request was issued.'
    result.verification = { originalInputOperationId: input.id, runtimeInputId: input.value.inputId, sessionId: original.sessionId, actualMainPid: after.launch.pid,
      actualRuntimeTargetPid: candidate.value.targetPid, originalCommandStatus: 'Failed', originalCommandExitCode: 128, independentlyConfirmedTargetGone: true,
      actualPhase: input.value.phase, runtimeSessionId: input.value.runtimeSessionId, runtimeKey: input.value.runtimeKey, newGateId: gate.id,
      exactOldRowsPreserved: checked, unknownCount: after.facts.unknowns.length, gateCount: after.facts.gates.length,
      fixtureRequests: after.model.fixtureRequestCount, normalRequests: after.model.normalRequestCount, newModelRequests: 0, nativeWrites: 0, replacementInputs: 0,
      originalDraft: after.facts.owner.value.draft, originalDraftContext: after.facts.owner.value.draftContext ?? null, claimAndFrozenInputAndReferencesPreserved: true }
    assert.equal(hash(journal), journalSha256)
    assert.equal(hash(laterSceneJournal), laterSceneJournalSha256)
    for (const file of protectedFiles) assert.equal(hash(file.file), file.sha256)
    result.laterIndependentSceneEvidence.inputOperationId = laterInputOperations[0].id
    result.laterIndependentSceneEvidence.subsequentRequestCount = subsequentNormalRequests.length
    result.laterIndependentSceneEvidence.exactRequestBodyHashes = subsequentNormalHashes
    result.preservationStatus = 'Passed'
  } catch (error) { result.status = 'Failed'; result.preservationStatus = 'Failed'; result.error = String(error.stack ?? error) }
  result.finishedAt = new Date().toISOString()
  const file = path.join(output, 'preparation-failure-missed-boundary-readonly-supplement-' + Date.now() + '-' + randomUUID().slice(0, 8) + '.json')
  fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  const row = { id: 'S02-P-preparation-failure-preserved-input-original-missed-boundary-readonly', status: result.status, layers: ['P'], scenarios: result.scenarios,
    preservationStatus: result.preservationStatus, evidence: file, evidenceSha256: hash(file), originalCommandStatus: 'Failed', originalCommandExitCode: 128,
    reason: result.reason, error: result.error, finishedAt: result.finishedAt, boundary: result.boundary }
  t.report.checks.push(clone(row)); t.report.r2PreparationMissedFailure = clone(row); t.save()
  return { ...result, resultFile: file, evidenceSha256: row.evidenceSha256 }
}

module.exports = { finalizeMissedFailure }
