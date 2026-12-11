'use strict'

// This module observes an existing durable stop only. The parent owns the
// packaged App, explicit interruption and same-profile relaunch. Nothing here
// closes, launches, signals, reconciles, resumes or submits an input.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
const fingerprint = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
const fileHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))
const normalized = value => path.resolve(value).toLowerCase()
const samePath = (actual, expected, message) => assert.equal(normalized(actual), normalized(expected), message)
function inside(base, target) {
  const relative = path.relative(base, target)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only the task-owned execution evidence and isolated profile.')
}
function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  inside(evidenceRoot, output); inside(path.join(root, 'tmp/creative-runtime'), profile)
  return { output, profile, database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite'),
    source: path.join(output, 'internal-stop-original-checkpoint.jsonl'), checkpoint: path.join(output, 'postproof-crash-prepared-checkpoint.json'),
    crashEvidence: path.join(output, 'postproof-crash-action.json') }
}
const writeNew = (file, value) => { fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); return file }
const rawFile = (files, stage) => path.join(files.output, `postproof-crash-${stage}-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
async function bounded(value, label) {
  let timer
  try { return await Promise.race([value, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Read-only observation timeout: ' + label)), 6000) })]) }
  finally { clearTimeout(timer) }
}
function readOriginal(files) {
  assert(fs.existsSync(files.source), 'The actual original internal-stop checkpoint must already exist; never replace it with a new scenario.')
  const bytes = fs.readFileSync(files.source), lines = bytes.toString('utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(lines.length, 'The original checkpoint cannot be empty.')
  const state = JSON.parse(lines.at(-1))
  samePath(state.profile, files.profile, 'The stop proof must belong to the same isolated profile.')
  assert(state.projectId && state.sessionId && state.documentId && state.inputs?.current?.turnId)
  return { state, file: files.source, sha256: createHash('sha256').update(bytes).digest('hex') }
}
function sqlFacts(database) {
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1500'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'creative_%' ORDER BY name").all().map(row => row.name)
    assert(names.includes('creative_operation') && names.includes('creative_receipts') && names.includes('creative_events'))
    const tables = {}
    for (const name of names) {
      assert(/^creative_[a-z_]+$/u.test(name), 'Only known creative table identifiers may be read.')
      const order = name === 'creative_events' ? 'sequence' : name === 'creative_receipts' ? 'operation_id' : 'id'
      tables[name] = db.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all().map(clone)
    }
    const result = { database, schema: { applicationId: db.prepare('PRAGMA application_id').get().application_id, userVersion: db.prepare('PRAGMA user_version').get().user_version }, tables }
    result.logicalSha256 = fingerprint({ schema: result.schema, tables })
    db.exec('COMMIT'); return result
  } finally { db.close() }
}
function records(facts, kind) {
  return (facts.tables['creative_' + kind] ?? []).map(row => ({ id: row.id, projectId: row.project_id, revision: row.revision,
    value: JSON.parse(row.value_json), createdAt: row.created_at, updatedAt: row.updated_at }))
}
function stopFacts(facts, state) {
  const operations = records(facts, 'operation'), input = operations.find(row => row.id === state.inputs.current.turnId)
  assert(input && input.projectId === state.projectId && input.value.sessionId === state.sessionId)
  assert.equal(input.value.phase, 'failed'); assert.notEqual(input.value.stopRequested, true)
  const stops = operations.filter(row => row.value.kind === 'runtime_known_stop' && row.value.inputOperationId === input.id)
  assert.equal(stops.length, 1, 'Exactly one durable original known-stop proof must already exist.')
  const stop = stops[0], proof = stop.value.proof
  assert.equal(input.value.internalStopOperationId, stop.id); assert.equal(stop.value.phase, 'completed')
  assert.equal(proof.code, 'runtime_no_progress_stopped'); assert.equal(proof.knownOutcomesOnly, true)
  assert.equal(proof.inputId, input.value.inputId); assert.equal(proof.sessionId, input.value.runtimeSessionId)
  assert.equal(stop.value.runtimeKey, input.value.runtimeKey); assert.equal(stop.value.stateHash, proof.stateHash)
  assert(proof.correction?.transportedAt && proof.correction.requestFingerprint)
  const progressId = 'runtime-progress:' + fingerprint({ runtimeKey: input.value.runtimeKey, sessionId: input.value.runtimeSessionId, inputId: input.value.inputId })
  const progress = operations.find(row => row.id === progressId)
  assert(progress && progress.value.kind === 'runtime_progress' && progress.value.inputOperationId === input.id)
  // AgentModelGateway.settleStop commits the stopping snapshot, then
  // RuntimeToolLoopGuard.stopped() increments sequence once and persists its
  // terminal projection. The proof hash therefore certifies that preceding
  // stopping snapshot, not the later stopped projection.
  assert.equal(progress.value.state.phase, 'stopped')
  assert(Number.isSafeInteger(progress.value.state.sequence) && progress.value.state.sequence > 0)
  const certifiedStoppingState = { ...progress.value.state, sequence: progress.value.state.sequence - 1, phase: 'stopping' }
  assert.equal(fingerprint(certifiedStoppingState), proof.stateHash, 'The proof certifies the exact preceding durable stopping state; the final projection advances only phase and sequence.')
  // CreativeRuntimeProgressStore.rootProgress owns this exact primary lane.
  // The shared budget is not stored in runtime_progress or a guessed field.
  const rootTurnId = input.value.frozenInput?.nativeGoalTurnId
  assert.equal(rootTurnId, input.id, 'This scene reuses the original primary input, not a repair or worker budget.')
  const rootBudget = operations.find(row => row.id === 'goal-progress:' + rootTurnId)
  assert(rootBudget && rootBudget.value.kind === 'goal_progress_budget')
  assert.equal(rootBudget.value.rootTurnId, rootTurnId)
  assert.equal(rootBudget.value.runtimeProgress?.ownerOperationId, input.id)
  assert.equal(rootBudget.value.runtimeProgress?.runtimeKey, input.value.runtimeKey)
  assert.deepEqual(rootBudget.value.runtimeProgress.state, progress.value.state, 'Root and input budget must retain exactly the same durable observations/correction/phase.')
  const receipt = facts.tables.creative_receipts.find(row => row.operation_id === stop.id)
  assert(receipt); assert.deepEqual(JSON.parse(receipt.result_json), { operationId: stop.id, revision: stop.revision })
  const document = records(facts, 'document').find(row => row.id === state.documentId)
  assert(document && document.projectId === state.projectId); assert.equal(document.revision, 6)
  assert.equal(document.value.title, state.documentTitle); assert.equal(document.value.text, state.documentText)
  const oldUnknowns = operations.filter(row => row.value.phase === 'reconciliation_required' || row.value.phase === 'unknown' || row.value.effect === 'unknown' || row.value.state === 'unknown')
  const gates = operations.filter(row => row.value.kind === 'effect_reconciliation_gate')
  assert(oldUnknowns.some(row => row.id === '73d2d31b-3fc9-436e-b364-127d7bee6be2'), 'Preserve the new real original unknown from the earlier driver failure.')
  for (const id of ['73d2d31b-3fc9-436e-b364-127d7bee6be2', ...oldUnknowns.map(row => row.id)]) {
    const unknown = operations.find(row => row.id === id)
    if (unknown?.value.phase === 'reconciliation_required') assert(gates.some(gate => gate.value.active === true && gate.value.unknownEffects?.some(effect => effect.operationId === id)), 'Every unresolved original keeps its real active gate: ' + id)
  }
  return { input, stop, proof, progress, certifiedStoppingState, rootTurnId, rootBudget, stopReceipt: receipt, document, oldUnknowns, gates,
    originalInputIds: operations.filter(row => row.value.inputId && row.value.sessionId === state.sessionId).map(row => row.id).sort() }
}
function requireSettled(facts, model) {
  const active = records(facts, 'operation').filter(row => ['preparing', 'running', 'stopping', 'executing'].includes(row.value.phase))
  assert.deepEqual(active.map(row => ({ id: row.id, phase: row.value.phase })), [], 'Finish the independent Stop scenarios before freezing an after-proof crash; genuine unknowns stay intact.')
  const liveWork = records(facts, 'work').filter(row => ['queued', 'running', 'dispatching', 'stopping', 'waiting_media'].includes(row.value.state))
  assert.deepEqual(liveWork.map(row => ({ id: row.id, state: row.value.state })), [], 'Do not interrupt active task-owned worker/media execution in this after-proof scene.')
  const liveContinuations = records(facts, 'continuation').filter(row => ['queued', 'dispatching', 'running', 'waiting_media'].includes(row.value.state))
  assert.deepEqual(liveContinuations.map(row => ({ id: row.id, state: row.value.state })), [])
  assert.deepEqual(model.normalRequests.filter(row => row.state === 'received'), [], 'Wait for existing task-local model requests to settle; never release or retry them here.')
  assert.deepEqual(records(facts, 'lease').filter(row => row.value.active === true).map(row => row.id), [], 'Release task-owned native editor leases normally before this pure after-proof crash.')
  const sessions = records(facts, 'session'), gates = records(facts, 'operation').filter(row => row.value.kind === 'effect_reconciliation_gate' && row.value.active === true)
  for (const row of records(facts, 'operation').filter(item => item.value.phase === 'queued' && item.value.frozenInput)) {
    const owner = sessions.find(item => item.id === row.value.sessionId)
    assert(owner?.value.paused === true || gates.some(gate => gate.projectId === row.projectId && (gate.value.level === 'project' || gate.value.level === 'session' && gate.value.targetId === owner?.id)), 'An unclaimed FIFO input must already be paused or blocked by its real original gate: ' + row.id)
  }
}
function validateWindowsOwnership(rows, mainPid, launcherPid, expectedExe) {
  assert.equal(rows.length, 2, 'Both exact known PIDs must exist at the ownership checkpoint.')
  const main = rows.find(row => Number(row.ProcessId) === mainPid), wrapper = rows.find(row => Number(row.ProcessId) === launcherPid)
  assert(main && wrapper); assert.equal(Number(main.ParentProcessId), launcherPid, 'Actual packaged Main must be a direct child of this exact launcher wrapper.')
  samePath(main.ExecutablePath, expectedExe, 'CIM Main executable must match the actual evaluated packaged Main.')
  samePath(wrapper.ExecutablePath, path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/cmd.exe'), 'The only supported mismatched launcher is the exact Windows system cmd.exe wrapper.')
}
async function launchIdentity(t, files) {
  assert(t.s.app && typeof t.s.app.process === 'function')
  const child = t.s.app.process()
  assert(child && Number.isSafeInteger(child.pid) && child.pid > 0)
  const value = await bounded(t.s.app.evaluate(({ app }) => ({ pid: process.pid, executable: process.execPath,
    profile: app.getPath('userData'), appPath: app.getAppPath(), packaged: app.isPackaged,
    argv: process.argv, uptimeSeconds: process.uptime(), observedAt: new Date().toISOString() })), 'actual Main launch identity')
  assert(Number.isSafeInteger(value.pid) && value.pid > 0); assert(value.packaged)
  samePath(value.profile, files.profile, 'The actual Main must own this isolated profile.')
  const expectedExe = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe'), expectedAsar = path.join(path.dirname(expectedExe), 'resources/app.asar')
  samePath(value.executable, expectedExe, 'Only the actual unpacked task App is eligible.')
  samePath(value.appPath, expectedAsar, 'Actual Main must load this packaged app.asar.')
  assert(value.argv.some(arg => normalized(String(arg).replace(/^--user-data-dir=/u, '')) === normalized(files.profile)), 'Actual Main argv must name this task-owned profile.')
  const packageIdentity = { executable: expectedExe, executableSha256: fileHash(expectedExe), asar: expectedAsar, asarSha256: fileHash(expectedAsar) }
  assert.deepEqual(packageIdentity, t.report.packageIdentity, 'Disk hashes and the parent actual-run package identity must agree.')
  let ownership = { mode: 'direct-main-child', mainPid: value.pid, launcherPid: child.pid }
  if (value.pid !== child.pid) {
    assert.equal(process.platform, 'win32', 'Only the observed Windows cmd wrapper relationship is supported.')
    // Query only the already observed launcher and Main, never process names
    // or the whole process list. This is read-only ownership evidence.
    const filter = `ProcessId = ${value.pid} OR ProcessId = ${child.pid}`
    const script = `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate | ConvertTo-Json -Depth 4 -Compress`
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
    const rawFilePath = writeNew(rawFile(files, 'exact-two-pid-ownership'), { status: 'Unrun', recordedAt: new Date().toISOString(), filter,
      command: { executable: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script] }, raw,
      observedMain: value, launcherChild: { pid: child.pid, spawnfile: child.spawnfile, spawnargs: child.spawnargs },
      boundary: 'Only the two already-known task launcher/Main PIDs were queried. No process lifecycle operation.' })
    const decoded = JSON.parse(raw), rows = Array.isArray(decoded) ? decoded : [decoded]
    validateWindowsOwnership(rows, value.pid, child.pid, expectedExe)
    ownership = { mode: 'verified-windows-cmd-parent', mainPid: value.pid, launcherPid: child.pid, rows, rawEvidenceFile: rawFilePath, rawEvidenceSha256: fileHash(rawFilePath) }
  }
  return { ...value, packageIdentity, ownership, child: { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode, killed: child.killed } }
}
async function modelFacts(t) {
  assert(t.fixture && Array.isArray(t.fixture.evidence), 'Retain the original task-local model ledger across App restart.')
  const fixtureRequests = clone(t.fixture.evidence), normalRequests = clone(t.dualModel?.requests ?? [])
  const count = await bounded(t.s.modelRequestCount(), 'existing local model health count')
  assert(Number.isSafeInteger(count) && count >= 0)
  return { fixtureOrigin: t.fixture.origin, fixtureRequestCount: count, fixtureEvidenceCount: fixtureRequests.length,
    fixtureEvidenceSha256: fingerprint(fixtureRequests), fixtureRequests, normalOrigin: t.dualModel?.origin ?? null,
    normalRequestCount: normalRequests.length, normalRequestsSha256: fingerprint(normalRequests), normalRequests }
}
async function observation(t, files, state) {
  const before = sqlFacts(files.database)
  const [launch, model, snapshot, gates] = await Promise.all([
    launchIdentity(t, files), modelFacts(t), bounded(t.s.snapshot(), 'public creative snapshot'),
    bounded(t.api({ type: 'effectGates', projectId: state.projectId, includeResolved: true }), 'public original gates').then(response => response.result),
  ])
  const after = sqlFacts(files.database)
  const publicFacts = {
    originalSession: snapshot.sessions.find(row => row.id === state.sessionId),
    originalDocument: snapshot.documents.find(row => row.id === state.documentId), gates,
    identities: Object.fromEntries(['projects', 'sessions', 'documents', 'tasks', 'workspaces', 'work'].map(key => [key, (snapshot[key] ?? []).map(row => row.id).sort()])) }
  const rawObservationFile = writeNew(rawFile(files, 'raw-read'), { status: 'Unrun', recordedAt: new Date().toISOString(),
    launch, model, sql: after, beforeLogicalSha256: before.logicalSha256, ...(before.logicalSha256 === after.logicalSha256 ? {} : { beforeSql: before }), public: publicFacts,
    boundary: 'Raw read only; persistence of this file does not mean its subsequent behavioral assertions passed.' })
  assert.equal(after.logicalSha256, before.logicalSha256, 'Read-only observation must not race a new durable business mutation.')
  return { rawObservationFile, launch, model, sql: after, stop: stopFacts(after, state), public: publicFacts }
}
function sourceHashes() {
  return ['scripts/creative-assistant-autonomy-postproof-crash-package-qa.cjs', 'apps/video-tool/src/main/creative/CreativeRuntimeProgressStore.ts', 'apps/video-tool/src/main/creative/CreativeStore.ts',
    'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/RuntimeToolLoopGuard.ts',
    'apps/video-tool/src/main/creative/CreativeExternalNativeScheduler.ts', 'apps/video-tool/src/main/creative/runtime/HarnessScheduler.ts'].map(file => ({ file, sha256: fileHash(path.join(root, file)) }))
}
async function prepare(t) {
  const files = locations(t)
  assert(!fs.existsSync(files.checkpoint), 'A frozen original checkpoint already exists. Do not replace it; proceed with the exact original or inspect its evidence.')
  const original = readOriginal(files), attempt = { status: 'Unrun', scenarioStatus: 'Unrun', stage: 'read-only-prepare-intent', recordedAt: new Date().toISOString(), profile: files.profile, originalCheckpoint: { file: original.file, sha256: original.sha256 }, boundary: 'Preparation only; no crash/restart has occurred.' }
  const intentFile = writeNew(rawFile(files, 'prepare-intent'), attempt)
  try {
    const observed = await observation(t, files, original.state)
    requireSettled(observed.sql, observed.model)
    assert.equal(fileHash(files.source), original.sha256, 'Original stop evidence must not change while freezing it.')
    const prepared = { schemaVersion: '2026-11-17.postproof-crash.1', status: 'Passed', scenarioStatus: 'Unrun', stage: 'durable-original-stop-frozen-before-owned-crash',
      recordedAt: new Date().toISOString(), intentFile, profile: files.profile, original: { file: original.file, sha256: original.sha256,
        projectId: original.state.projectId, sessionId: original.state.sessionId, documentId: original.state.documentId,
        documentTitle: original.state.documentTitle, documentText: original.state.documentText, inputs: clone(original.state.inputs) },
      observation: observed, sources: sourceHashes(),
      requiredParentInterruptionRecord: { status: 'Passed', targetPid: observed.launch.pid, method: 'Replace with the actual explicit forced interruption method after it runs.',
        forced: true, gracefulCloseCalled: false, actualMainExitConfirmed: true, recordedAt: 'Replace with actual action timestamp.', rawEvidenceFile: 'Absolute path inside this execution evidence root containing the real command/action and result, including actual Main exit confirmation.' },
      nextAction: 'Parent alone explicitly interrupts this verified owned Main PID, preserves real raw command/output, sets t.r2PostproofCrashInterruption to that record, then uses the existing same-profile t.s.launch() and calls verify(t). Do not run close(), Stop, resume, reconcile, send, model reconfiguration, or native edit as part of this scene.',
      boundary: 'Only G06/crash-after-stop-proof P can be established later. The durable stop already exists; this is not any correction boundary, before-stop window, real-model autonomy or real supplier proof.' }
    writeNew(files.checkpoint, prepared)
    t.r2PostproofCrashOwnedLauncherChild = t.s.app.process()
    t.report.r2PostproofCrashPreparation = { status: 'Passed', scenarioStatus: 'Unrun', checkpoint: files.checkpoint, checkpointSha256: fileHash(files.checkpoint), mainPid: observed.launch.pid, proofOperationId: observed.stop.stop.id, rootBudgetId: observed.stop.rootBudget.id, modelRequestCount: observed.model.fixtureRequestCount }
    t.save()
    return { ...t.report.r2PostproofCrashPreparation, requiredParentInterruptionRecord: prepared.requiredParentInterruptionRecord, boundary: prepared.boundary }
  } catch (error) {
    writeNew(rawFile(files, 'prepare-failed'), { ...attempt, status: 'Failed', intentFile, error: String(error.stack ?? error), failedAt: new Date().toISOString() })
    throw error
  }
}
function interruptionRecord(t, files, prepared, supplied) {
  const record = supplied ?? t.r2PostproofCrashInterruption ?? (fs.existsSync(files.crashEvidence) ? JSON.parse(fs.readFileSync(files.crashEvidence, 'utf8')) : undefined)
  assert(record, 'Actual parent interruption evidence is required; changed PID alone does not prove a crash.')
  assert.equal(record.status, 'Passed'); assert.equal(record.targetPid, prepared.observation.launch.pid)
  assert.equal(record.forced, true); assert.equal(record.gracefulCloseCalled, false)
  assert(typeof record.method === 'string' && record.method.length > 3 && !record.method.startsWith('Replace'))
  assert(Number.isFinite(Date.parse(record.recordedAt)) && Date.parse(record.recordedAt) >= Date.parse(prepared.recordedAt))
  assert(path.isAbsolute(record.rawEvidenceFile)); inside(evidenceRoot, path.resolve(record.rawEvidenceFile))
  assert(fs.statSync(record.rawEvidenceFile).size > 0, 'Keep the actual interruption command/action output, not a synthetic success flag.')
  const child = t.r2PostproofCrashOwnedLauncherChild ?? t.r2PostproofCrashOwnedChild
  const childExit = child ? { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode, killed: child.killed } : null
  if (child) {
    assert.equal(child.pid, prepared.observation.launch.child.pid, 'The retained launcher child must match the frozen exact launcher, which can be a verified cmd wrapper.')
    assert(Number.isInteger(child.exitCode) || typeof child.signalCode === 'string', 'The retained owning launcher child must actually have exited.')
  }
  if (prepared.observation.launch.pid !== prepared.observation.launch.child.pid || !child)
    assert.equal(record.actualMainExitConfirmed, true, 'For a launcher wrapper, the parent real command evidence must separately confirm the exact actual Main exited.')
  return { record: clone(record), rawEvidenceSha256: fileHash(record.rawEvidenceFile), childExit }
}
function comparePersistentFacts(before, after) {
  assert.deepEqual(after.schema, before.schema)
  assert.deepEqual(Object.keys(after.tables), Object.keys(before.tables))
  // Startup may refresh session/connection metadata. Freeze all raw tables for
  // review, but enforce exact durable operations, original receipts, documents
  // and business identities rather than comparing an entire database image.
  const oldOperations = new Map(before.tables.creative_operation.map(row => [row.id, row]))
  const afterOperations = new Map(after.tables.creative_operation.map(row => [row.id, row]))
  assert.deepEqual([...afterOperations.keys()], [...oldOperations.keys()], 'No new operation or replacement identity is permitted after the original crash.')
  const schedulerBookkeeping = [], schedulerReceipts = new Map()
  for (const [id, old] of oldOperations) {
    const current = afterOperations.get(id)
    if (fingerprint(current) === fingerprint(old)) continue
    const oldValue = JSON.parse(old.value_json), value = JSON.parse(current.value_json)
    assert.equal(oldValue.kind, 'native_scheduler', 'Every non-scheduler original operation/proof/budget/unknown/gate/FIFO remains exact: ' + id)
    assert.equal(id, 'native-scheduler-' + old.project_id)
    assert.equal(value.kind, 'native_scheduler'); assert.equal(current.revision, old.revision + 1)
    assert.equal(oldValue.snapshot.revision, old.revision); assert.equal(value.snapshot.revision, current.revision)
    assert.equal(oldValue.snapshot.projectId, old.project_id); assert.equal(value.snapshot.projectId, old.project_id)
    assert.deepEqual({ ...current, revision: old.revision, updated_at: old.updated_at, value_json: old.value_json }, old, 'Only scheduler row revision/update time may change.')
    assert.deepEqual({ ...value, snapshot: { ...value.snapshot, revision: oldValue.snapshot.revision } }, oldValue, 'Native scheduler initialization may advance only snapshot revision; all reservations/completions/limits/works/targets remain exact.')
    assert(Number.isFinite(Date.parse(current.updated_at)) && Date.parse(current.updated_at) > Date.parse(old.updated_at))
    const receiptId = id + ':' + current.revision
    schedulerReceipts.set(receiptId, { revision: current.revision, fingerprint: fingerprint({ snapshot: value.snapshot }), createdAt: current.updated_at })
    schedulerBookkeeping.push({ id, beforeRevision: old.revision, afterRevision: current.revision, beforeUpdatedAt: old.updated_at, afterUpdatedAt: current.updated_at,
      receiptId, unchangedBusinessSnapshotSha256: fingerprint({ ...value.snapshot, revision: oldValue.snapshot.revision }),
      source: 'CreativeExternalNativeScheduler.recover -> HarnessScheduler.initialize -> mutate(s=>s) saves exactly one increment; it does not start a model runtime.' })
  }
  assert.deepEqual(after.tables.creative_document, before.tables.creative_document, 'Native documents and existing decision results retain their exact versions and contents.')
  const oldReceipts = new Map(before.tables.creative_receipts.map(row => [row.operation_id, row]))
  const afterReceipts = new Map(after.tables.creative_receipts.map(row => [row.operation_id, row]))
  for (const [id, receipt] of oldReceipts) assert.deepEqual(afterReceipts.get(id), receipt, 'Original receipt must remain exact: ' + id)
  const oldEvents = new Map(before.tables.creative_events.map(row => [row.sequence, row]))
  const afterEvents = new Map(after.tables.creative_events.map(row => [row.sequence, row]))
  for (const [sequence, event] of oldEvents) assert.deepEqual(afterEvents.get(sequence), event, 'Original append-only event must remain exact: ' + sequence)
  const addedEvents = after.tables.creative_events.filter(row => !oldEvents.has(row.sequence)), allowedReadReceipts = new Set()
  for (const event of addedEvents) {
    const data = JSON.parse(event.data_json)
    assert(event.type === 'runtime_activity' || event.type === 'conversation_projection' && data.type === 'tool_summary' && data.tool === 'runtime_connection', 'A restart may append connection observations, not new business execution: ' + event.type)
    if (event.type === 'runtime_activity') allowedReadReceipts.add(event.operation_id)
    else allowedReadReceipts.add(`conversation:${event.session_id}:${event.operation_id}:${fingerprint(data)}`)
  }
  const addedReceipts = after.tables.creative_receipts.filter(row => !oldReceipts.has(row.operation_id))
  for (const receipt of addedReceipts) {
    const scheduler = schedulerReceipts.get(receipt.operation_id)
    if (scheduler) {
      assert.equal(receipt.fingerprint, scheduler.fingerprint, 'Scheduler receipt fingerprint must certify the exact unchanged snapshot with its new revision.')
      assert.deepEqual(JSON.parse(receipt.result_json), { revision: scheduler.revision })
      assert.equal(receipt.created_at, scheduler.createdAt); schedulerReceipts.delete(receipt.operation_id); continue
    }
    assert(allowedReadReceipts.has(receipt.operation_id), 'A new receipt must belong only to an actual appended read-only connection observation: ' + receipt.operation_id)
    assert.equal(JSON.parse(receipt.result_json), null)
  }
  assert.equal(schedulerReceipts.size, 0, 'Every allowed scheduler +1 has exactly its own new durable commit receipt.')
  const metadataChanges = Object.keys(before.tables).filter(name => !['creative_operation', 'creative_document', 'creative_receipts', 'creative_events'].includes(name) && fingerprint(before.tables[name]) !== fingerprint(after.tables[name]))
    .map(name => ({ table: name, beforeSha256: fingerprint(before.tables[name]), afterSha256: fingerprint(after.tables[name]),
      beforeIds: before.tables[name].map(row => row.id), afterIds: (after.tables[name] ?? []).map(row => row.id) }))
  for (const change of metadataChanges) assert.deepEqual(change.afterIds, change.beforeIds, 'Startup metadata must not create or replace business identities: ' + change.table)
  return { allOriginalReceiptsUnchanged: true, allOriginalEventsUnchanged: true, schedulerBookkeeping, addedReadOnlyConnectionEvents: addedEvents,
    addedReadOnlyConnectionReceipts: addedReceipts.filter(row => allowedReadReceipts.has(row.operation_id)), metadataChanges,
    boundary: 'Raw before/after rows are retained. Only a native_scheduler +1 with otherwise byte-equivalent logical snapshot and matching exact new commit receipt is allowed. All other operations/proofs/budgets/unknowns/gates/FIFO, every old receipt/event and documents remain exact. Startup project/session/lease metadata is listed separately.' }
}
function comparePublicFacts(before, after) {
  assert.deepEqual(after.identities, before.identities, 'All original public business identities remain available with no new object.')
  assert.deepEqual(after.gates, before.gates, 'Public original unknown gates remain exact.')
  assert.deepEqual(after.originalDocument, before.originalDocument)
  for (const key of ['id', 'projectId', 'kind']) assert.equal(after.originalSession?.[key], before.originalSession?.[key])
  for (const key of ['messages', 'draft', 'draftContext', 'paused', 'modelId', 'lifecycle', 'queueStopPending'])
    assert.deepEqual(after.originalSession?.value[key], before.originalSession?.value[key], 'Original session business state is preserved: ' + key)
}
async function verify(t, options = {}) {
  const files = locations(t)
  assert(fs.existsSync(files.checkpoint), 'Prepare and freeze the actual original before any crash; do not create a retroactive checkpoint.')
  const checkpointSha256 = fileHash(files.checkpoint), prepared = JSON.parse(fs.readFileSync(files.checkpoint, 'utf8'))
  samePath(prepared.profile, files.profile); assert.equal(prepared.status, 'Passed'); assert.equal(prepared.scenarioStatus, 'Unrun')
  const resultFile = rawFile(files, 'verification'), original = readOriginal(files)
  const result = { status: 'Unrun', scenarioStatus: 'Unrun', stage: 'post-relaunch-read-only-verification-intent', recordedAt: new Date().toISOString(),
    checkpoint: files.checkpoint, checkpointSha256, intentFile: writeNew(rawFile(files, 'verify-intent'), { status: 'Unrun', recordedAt: new Date().toISOString(), checkpoint: files.checkpoint, checkpointSha256 }),
    layers: ['P'], scenarios: [{ id: 'G06', subscenario: 'crash-after-stop-proof', layers: ['P'] }],
    boundary: 'Only the actual owned-App interruption after an already committed original stop proof and same-profile restart. Read-only checks; no model/tool/SDK/native write, gate release, retry, replacement identity or graceful close in this helper. Other G06 crash points, A and real media remain Unrun.' }
  const previous = options.originalFailedVerification
  if (previous) {
    assert.equal(previous.value.status, 'Failed'); assert.equal(previous.value.checkpointSha256, checkpointSha256)
    result.originalFailedVerification = { file: previous.file, sha256: previous.sha256, status: 'Failed', error: previous.value.error,
      originalAfterMainPid: previous.value.after.launch.pid, originalFinishedAt: previous.value.finishedAt }
    result.boundary += ' This is a read-only re-verification of that same original crash/restart; the earlier Failed raw file and report check remain intact.'
  }
  return t.check(previous ? 'G06-P-crash-after-original-stop-proof-same-original-readonly-recovery' : 'G06-P-crash-after-original-stop-proof-same-budget-no-replay', async () => {
    try {
      assert.equal(original.sha256, prepared.original.sha256, 'The earlier raw internal-stop failure/proof evidence remains unchanged.')
      assert.equal(original.state.inputs.current.turnId, prepared.original.inputs.current.turnId)
      result.interruption = interruptionRecord(t, files, prepared, options.crashEvidence)
      result.after = await observation(t, files, original.state)
      const before = prepared.observation, after = result.after
      if (previous) {
        assert.equal(after.launch.pid, previous.value.after.launch.pid, 'Read-only recovery must observe the same original restarted Main; no extra crash/restart is accepted.')
        assert.equal(result.interruption.rawEvidenceSha256, previous.value.interruption.rawEvidenceSha256, 'Reuse the exact original interruption action, not a replacement crash.')
        assert.equal(fileHash(previous.file), previous.sha256, 'The original Failed verification raw bytes must be preserved.')
      }
      assert.notEqual(after.launch.pid, before.launch.pid, 'The same old Main cannot prove a restart.')
      assert(Date.parse(after.launch.observedAt) >= Date.parse(result.interruption.record.recordedAt))
      samePath(after.launch.profile, before.launch.profile); samePath(after.launch.executable, before.launch.executable)
      samePath(after.launch.appPath, before.launch.appPath)
      assert.deepEqual(after.launch.packageIdentity, before.launch.packageIdentity, 'Same dirty-source package bytes must run on both sides.')
      result.persistenceComparison = comparePersistentFacts(before.sql, after.sql)
      assert.deepEqual(after.stop, before.stop, 'Same durable stop proof, original input, root/input budget, revision6 document and all old unknown/gates survive.')
      comparePublicFacts(before.public, after.public)
      assert.deepEqual(after.model, before.model, 'No extra deterministic model, compaction, normal-provider or fixture request may occur during crash/restart.')
      requireSettled(after.sql, after.model)
      assert.equal(fileHash(files.checkpoint), checkpointSha256, 'The immutable before-crash checkpoint is never rewritten.')
      result.status = 'Passed'; result.scenarioStatus = 'Passed'; result.stage = 'same-original-after-stop-proof-crash-verified'
      result.finishedAt = new Date().toISOString(); result.originalNeverResubmitted = true
      result.proofOperationId = after.stop.stop.id; result.rootBudgetId = after.stop.rootBudget.id
      result.unknownOperationIds = after.stop.oldUnknowns.map(row => row.id)
      result.activeGateIds = after.stop.gates.filter(row => row.value.active === true).map(row => row.id)
      writeNew(resultFile, result)
      t.report.r2PostproofCrashVerification = { status: 'Passed', file: resultFile, sha256: fileHash(resultFile), checkpoint: files.checkpoint, checkpointSha256,
        proofOperationId: result.proofOperationId, rootBudgetId: result.rootBudgetId, unknownOperationIds: result.unknownOperationIds }
      t.save(); return { status: 'Passed', layers: ['P'], scenarios: result.scenarios, proofOperationId: result.proofOperationId, rootBudgetId: result.rootBudgetId,
        beforeMainPid: before.launch.pid, afterMainPid: after.launch.pid, originalNeverResubmitted: true, evidence: resultFile, evidenceSha256: fileHash(resultFile), boundary: result.boundary }
    } catch (error) {
      result.status = 'Failed'; result.scenarioStatus = 'Failed'; result.error = String(error.stack ?? error); result.finishedAt = new Date().toISOString()
      writeNew(fs.existsSync(resultFile) ? rawFile(files, 'verification-after-save-failed') : resultFile, result); throw error
    }
  })
}

async function verifyExisting(t, options = {}) {
  const files = locations(t)
  let file = options.originalVerificationFile
  if (file === undefined) {
    const candidates = fs.readdirSync(files.output).filter(name => /^postproof-crash-verification-\d+-[a-f0-9]+\.json$/u.test(name)).sort().reverse()
      .map(name => path.join(files.output, name)).map(file => ({ file, value: JSON.parse(fs.readFileSync(file, 'utf8')) }))
    file = candidates.find(row => row.value.status === 'Failed' && row.value.after?.launch?.pid && row.value.interruption?.rawEvidenceSha256)?.file
  }
  assert(file, 'An existing Failed original actual crash/restart verification is required; this entry does not perform a new crash.')
  file = path.resolve(file); inside(files.output, file)
  const value = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(value.status, 'Failed'); assert(value.after?.launch?.pid && value.interruption?.rawEvidenceSha256)
  assert(t.report.checks.some(row => row.id === 'G06-P-crash-after-original-stop-proof-same-budget-no-replay' && row.status === 'Failed'), 'Keep the original report check Failed.')
  return verify(t, { ...options, originalFailedVerification: { file, sha256: fileHash(file), value } })
}

module.exports = { prepare, verify, verifyExisting }
