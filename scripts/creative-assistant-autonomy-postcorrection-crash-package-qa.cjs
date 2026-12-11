'use strict'

// The parent exclusively owns App launch, forced interruption and relaunch.
// This module admits one independent scene through the real visible controls,
// holds its first real corrected model response, and reads SQLite read-only.
// Every retry entry observes the same originals; it never repeats an input,
// clears a gate, replaces an operation identity or installs a private handler.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { pathToFileURL } = require('node:url')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const native = require('./creative-native-tools-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const CORRECTION = 'HOODMAGIC_MAIN_NO_PROGRESS_CORRECTION_V1'
const clone = value => JSON.parse(JSON.stringify(value))
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
const fingerprint = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
const sha = value => createHash('sha256').update(value).digest('hex')
const fileHash = file => sha(fs.readFileSync(file))
const normalized = value => path.resolve(value).toLowerCase()
const samePath = (actual, expected, message) => assert.equal(normalized(actual), normalized(expected), message)
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
function inside(base, target) {
  const relative = path.relative(base, target)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only task-owned execution evidence and the isolated profile.')
}
function locations(t) {
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  inside(evidenceRoot, output); inside(path.join(root, 'tmp/creative-runtime'), profile)
  return { output, profile, database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite'),
    journal: path.join(output, 'postcorrection-crash-original-checkpoint.jsonl'),
    checkpoint: path.join(output, 'postcorrection-crash-prepared-checkpoint.json'),
    action: path.join(output, 'postcorrection-crash-action.json') }
}
const writeNew = (file, value) => { fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); return file }
const rawFile = (files, stage) => path.join(files.output, `postcorrection-crash-${stage}-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
function append(t, state, stage, details = {}) {
  Object.assign(state, details, { stage, recordedAt: new Date().toISOString() })
  fs.appendFileSync(locations(t).journal, JSON.stringify(clone(state)) + '\n', 'utf8')
  t.report.r2PostcorrectionCrashOriginal = { status: state.status, stage, marker: state.marker, sessionId: state.sessionId, turnId: state.input?.turnId }
  t.save()
}
function readOriginal(files) {
  assert(fs.existsSync(files.journal), 'An existing exact original is required; never manufacture a replacement scene.')
  const bytes = fs.readFileSync(files.journal), lines = bytes.toString('utf8').trim().split(/\r?\n/u).filter(Boolean)
  assert(lines.length)
  const state = JSON.parse(lines.at(-1)); samePath(state.profile, files.profile)
  return { state, file: files.journal, sha256: sha(bytes) }
}
function sqlFacts(database) {
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1500'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'creative_%' ORDER BY name").all().map(row => row.name)
    const tables = {}
    for (const name of names) {
      assert(/^creative_[a-z_]+$/u.test(name))
      const order = name === 'creative_events' ? 'sequence' : name === 'creative_receipts' ? 'operation_id' : 'id'
      tables[name] = db.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all().map(clone)
    }
    const result = { database, schema: { applicationId: db.prepare('PRAGMA application_id').get().application_id, userVersion: db.prepare('PRAGMA user_version').get().user_version }, tables }
    result.logicalSha256 = fingerprint({ schema: result.schema, tables }); db.exec('COMMIT'); return result
  } finally { db.close() }
}
const records = (facts, kind) => (facts.tables['creative_' + kind] ?? []).map(row => ({ id: row.id, projectId: row.project_id, revision: row.revision, value: JSON.parse(row.value_json), createdAt: row.created_at, updatedAt: row.updated_at }))
const unknown = row => row.value.phase === 'reconciliation_required' || row.value.phase === 'unknown' || row.value.effect === 'unknown' || row.value.state === 'unknown'
function preserveOld(baseline, after) {
  const old = records(baseline, 'operation').filter(row => unknown(row) || row.value.kind === 'effect_reconciliation_gate')
  const current = new Map(records(after, 'operation').map(row => [row.id, row]))
  for (const row of old) assert.deepEqual(current.get(row.id), row, 'Every pre-existing original unknown and gate must remain exact: ' + row.id)
  const documents = new Map((after.tables.creative_document ?? []).map(row => [row.id, row]))
  for (const row of baseline.tables.creative_document ?? []) assert.deepEqual(documents.get(row.id), row, 'Every pre-existing native document/decision remains exact: ' + row.id)
  for (const [table, key] of [['creative_receipts', 'operation_id'], ['creative_events', 'sequence']]) {
    const latest = new Map((after.tables[table] ?? []).map(row => [row[key], row]))
    for (const row of baseline.tables[table] ?? []) assert.deepEqual(latest.get(row[key]), row, 'Every old receipt/event is append-only: ' + row[key])
  }
  return { originalUnknownIds: old.filter(unknown).map(row => row.id), originalGateIds: old.filter(row => row.value.kind === 'effect_reconciliation_gate').map(row => row.id), originalDocumentIds: [...documents.keys()].filter(id => (baseline.tables.creative_document ?? []).some(row => row.id === id)) }
}
function requireSettled(facts) {
  const active = records(facts, 'operation').filter(row => ['preparing', 'running', 'stopping', 'executing'].includes(row.value.phase))
  assert.deepEqual(active.map(row => ({ id: row.id, phase: row.value.phase })), [], 'Finish other task-owned active work before starting an independent forced-crash scene.')
  for (const kind of ['work', 'continuation']) assert.deepEqual(records(facts, kind).filter(row => ['queued', 'running', 'dispatching', 'stopping', 'waiting_media'].includes(row.value.state)).map(row => row.id), [])
  assert.deepEqual(records(facts, 'lease').filter(row => row.value.active === true).map(row => row.id), [], 'Release task-owned native editor leases normally before this scene.')
}
async function launchIdentity(t, files) {
  const child = t.s.app.process(); assert(child && Number.isSafeInteger(child.pid))
  const value = await t.s.app.evaluate(({ app }) => ({ pid: process.pid, executable: process.execPath, profile: app.getPath('userData'), appPath: app.getAppPath(), packaged: app.isPackaged, argv: process.argv, observedAt: new Date().toISOString() }))
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe'), asar = path.join(path.dirname(executable), 'resources/app.asar')
  assert.equal(value.packaged, true); samePath(value.executable, executable); samePath(value.appPath, asar); samePath(value.profile, files.profile)
  assert(value.argv.some(arg => normalized(String(arg).replace(/^--user-data-dir=/u, '')) === normalized(files.profile)))
  const packageIdentity = { executable, executableSha256: fileHash(executable), asar, asarSha256: fileHash(asar) }
  assert.deepEqual(packageIdentity, t.report.packageIdentity)
  let ownership = { mode: 'direct-main-child', mainPid: value.pid, launcherPid: child.pid }
  if (value.pid !== child.pid) {
    assert.equal(process.platform, 'win32')
    const filter = `ProcessId = ${value.pid} OR ProcessId = ${child.pid}`
    const command = `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate | ConvertTo-Json -Depth 4 -Compress`
    const args = ['-NoProfile', '-NonInteractive', '-Command', command]
    const raw = execFileSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 5000 })
    const file = writeNew(rawFile(files, 'exact-two-pid-ownership'), { status: 'Unrun', observedMain: value, launcher: { pid: child.pid, spawnfile: child.spawnfile, spawnargs: child.spawnargs }, filter, command: { executable: 'powershell.exe', args }, raw, boundary: 'Read only the two already-observed owned PIDs. No process lifecycle operation.' })
    const parsed = JSON.parse(raw), rows = Array.isArray(parsed) ? parsed : [parsed]
    assert.equal(rows.length, 2)
    const main = rows.find(row => Number(row.ProcessId) === value.pid), wrapper = rows.find(row => Number(row.ProcessId) === child.pid)
    assert(main && wrapper); assert.equal(Number(main.ParentProcessId), child.pid); samePath(main.ExecutablePath, executable)
    samePath(wrapper.ExecutablePath, path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/cmd.exe'))
    ownership = { mode: 'verified-windows-cmd-parent', mainPid: value.pid, launcherPid: child.pid, rows, rawEvidenceFile: file, rawEvidenceSha256: fileHash(file) }
  }
  return { ...value, packageIdentity, ownership, child: { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode, killed: child.killed } }
}
async function modelFacts(t) {
  assert(Array.isArray(t.fixture?.evidence) && Array.isArray(t.dualModel?.requests))
  return { fixtureOrigin: t.fixture.origin, fixtureRequestCount: await t.s.modelRequestCount(), fixtureRequests: clone(t.fixture.evidence), normalOrigin: t.dualModel.origin, normalRequests: clone(t.dualModel.requests) }
}
function sceneFacts(facts, state, requireCorrected) {
  const operations = records(facts, 'operation'), input = operations.find(row => row.id === state.input?.turnId)
  assert(input && input.projectId === state.projectId && input.value.sessionId === state.sessionId)
  assert.equal(input.value.frozenInput?.nativeGoalTurnId, input.id)
  assert.notEqual(input.value.stopRequested, true); assert.equal(input.value.internalStopOperationId, undefined)
  const progressId = 'runtime-progress:' + fingerprint({ runtimeKey: input.value.runtimeKey, sessionId: input.value.runtimeSessionId, inputId: input.value.inputId })
  const progress = operations.find(row => row.id === progressId), rootBudget = operations.find(row => row.id === 'goal-progress:' + input.id)
  assert(progress && progress.value.kind === 'runtime_progress' && progress.value.inputOperationId === input.id)
  assert(rootBudget && rootBudget.value.kind === 'goal_progress_budget' && rootBudget.value.rootTurnId === input.id)
  assert.equal(rootBudget.value.runtimeProgress?.ownerOperationId, input.id); assert.equal(rootBudget.value.runtimeProgress?.runtimeKey, input.value.runtimeKey)
  assert.deepEqual(rootBudget.value.runtimeProgress.state, progress.value.state, 'Root and original input retain the same budget, counters, schema set and correction identity.')
  assert.equal(progress.value.state.sessionId, input.value.runtimeSessionId); assert.equal(progress.value.state.inputId, input.value.inputId)
  const proofs = operations.filter(row => row.value.kind === 'runtime_known_stop' && row.value.inputOperationId === input.id)
  assert.deepEqual(proofs, [], 'This boundary must precede every known-stop proof; an after-stop crash cannot fill it.')
  const document = records(facts, 'document').find(row => row.id === state.documentId)
  assert(document && document.projectId === state.projectId); assert.equal(document.revision, 4)
  assert.equal(document.value.title, state.documentTitle); assert.equal(document.value.text, state.documentText)
  assert.equal(operations.filter(row => row.value.inputId && row.value.sessionId === state.sessionId).length, 1, 'Never create a repair/replacement input for this scene.')
  if (requireCorrected) {
    assert.equal(input.value.phase, 'running'); assert.equal(progress.value.state.phase, 'active')
    assert(progress.value.state.correction?.transportedAt && progress.value.state.correction.requestFingerprint)
    assert.equal(progress.value.state.correction.protocol, 'chat_completions'); assert.deepEqual(progress.value.state.afterCorrection, [])
    const corrected = state.wire.filter(row => row.correction)
    assert.equal(corrected.length, 1); assert.equal(corrected[0].step, 5)
    const body = JSON.parse(fs.readFileSync(corrected[0].file, 'utf8'))
    assert.equal(sha(JSON.stringify(body)), corrected[0].bodySha256); assert(JSON.stringify(body).includes(CORRECTION))
    const binding = input.value.frozenInput.nativeModelBinding
    const actualRequestFingerprint = sha(JSON.stringify({ session: input.value.runtimeSessionId, provider: binding.providerId, protocol: binding.protocol, body }))
    assert.equal(progress.value.state.correction.requestFingerprint, actualRequestFingerprint, 'The durable correction certifies this exact real normal-provider request body, runtime session and provider.')
  }
  return { input, progress, rootBudget, proofs, document,
    gates: operations.filter(row => row.value.kind === 'effect_reconciliation_gate' && row.value.level === 'session' && row.value.targetId === state.sessionId) }
}
async function observation(t, files, state, requireCorrected = false) {
  const launch = await launchIdentity(t, files), model = await modelFacts(t)
  const [snapshot, readiness, gates, approvals] = await Promise.all([t.s.snapshot(), t.api({ type: 'readiness', sessionId: state.sessionId }).then(value => value.result), t.api({ type: 'effectGates', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true }).then(value => value.result), t.api({ type: 'toolApprovals', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true }).then(value => value.result)])
  const sql = sqlFacts(files.database), result = { recordedAt: new Date().toISOString(), launch, model, sql,
    public: { session: snapshot.sessions.find(row => row.id === state.sessionId), document: snapshot.documents.find(row => row.id === state.documentId), readiness, gates, approvals,
      identities: Object.fromEntries(['projects', 'sessions', 'documents', 'tasks', 'workspaces', 'work'].map(key => [key, (snapshot[key] ?? []).map(row => row.id).sort()])) } }
  result.rawObservationFile = writeNew(rawFile(files, 'raw-read'), { status: 'Unrun', ...result, boundary: 'Raw read-only observations. Saving them does not mean subsequent assertions passed.' })
  result.scene = sceneFacts(sql, state, requireCorrected)
  return result
}
function objective(context) {
  const messages = context.body.messages ?? context.body.input ?? []
  const content = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(part => part.text ?? '').join('\n') : ''
  for (const message of [...messages].reverse().filter(row => row.role === 'user')) for (const line of content(message.content).split(/\r?\n/u).reverse()) {
    if (!line.startsWith('{"fullManifest":')) continue
    const text = JSON.parse(line).context?.admission?.executionObjective?.text
    assert.equal(typeof text, 'string'); return text
  }
  return undefined
}
function sourceHashes() {
  return ['scripts/creative-assistant-autonomy-postcorrection-crash-package-qa.cjs', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeRuntimeProgressStore.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/RuntimeToolLoopGuard.ts'].map(file => ({ file, sha256: fileHash(path.join(root, file)) }))
}
async function prepare(t, { modelConfigId = t.dualModel?.configuration?.a?.modelConfigId } = {}) {
  const files = locations(t)
  assert(!fs.existsSync(files.journal) && !fs.existsSync(files.checkpoint), 'An original attempt exists. Call inspect(t) or verifyExisting(t); never submit this scene again.')
  assert.equal(t.dualModel?.status, 'Passed'); assert(modelConfigId && typeof t.ux?.selectCalls === 'function')
  const identity = t.identity ?? t.report.identity; assert(identity?.projectId && identity.sessionId)
  const baseline = sqlFacts(files.database); requireSettled(baseline)
  assert.deepEqual(t.dualModel.requests.filter(row => row.state === 'received'), [], 'Other actual normal model responses must be settled before this isolated crash.')
  fs.closeSync(fs.openSync(files.journal, 'wx'))
  const state = { schemaVersion: '2026-11-17.postcorrection-crash.1', status: 'Unrun', profile: files.profile, projectId: identity.projectId, modelConfigId,
    marker: 'UX_R2_POSTCORRECTION_' + randomUUID().replaceAll('-', ''), wire: [], linked: [], emitted: [], nextStep: 0,
    boundary: 'Actual packaged production Main/SQLite/preload, pinned official OpenCode and existing normal V5 HTTPS loopback provider. Model choices alone are deterministic. One new independent UI chat and one original input; no old input, unknown gate, native document or operation identity is replayed or released. Parent alone performs forced interruption and same-profile restart.' }
  append(t, state, 'intent-before-independent-chat-or-input')
  const prior = t.ux.selectCalls, originalPolicy = (await t.api({ type: 'settings' })).result.settings.reviewPolicy
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  let rejectHeld
  const heldResponse = new Promise((_, reject) => { rejectHeld = reject }); void heldResponse.catch(() => undefined)
  const driver = { prior, state, held: false, retired: false, pending: null, rejectHeld, originalPolicy }
  t.r2PostcorrectionCrashDriver = driver
  t.ux.selectCalls = async context => {
    if (typeof state.goalText !== 'string' || !Array.isArray(context.body.tools) || context.body.tools.length === 0 || objective(context) !== state.goalText) return prior(context)
    const step = state.nextStep++, body = JSON.stringify(context.body)
    const wire = { step, requestIndex: context.requestIndex, model: context.body.model, correction: body.includes(CORRECTION), bodySha256: sha(body), observedAt: new Date().toISOString(), file: path.join(files.output, `postcorrection-crash-wire-${step}-${context.requestIndex}.json`) }
    writeNew(wire.file, context.body); state.wire.push(wire); append(t, state, 'real-original-model-request-recorded')
    if (driver.pending) {
      const receipt = creativeScenarioReplies(context.body).get(driver.pending.callId)
      assert(receipt && !receipt.error && !receipt.isError && !['unknown', 'outcome_unknown', 'reconciliation_required'].includes(receipt.phase ?? receipt.state), 'Only consume actual original known native tool receipts; never replay a missing/unknown result.')
      state.linked.push({ ...driver.pending, receipt: clone(receipt) })
      if (driver.pending.tool === 'project_document') { state.documentId = receipt.result.documentId; state.documentRevision = receipt.result.revision }
      driver.pending = null; append(t, state, 'actual-original-tool-receipt-consumed')
    }
    if (step === 5) {
      assert.equal(wire.correction, true, 'Three actual native document noops must produce a correction in the true outgoing request.')
      assert.equal(state.documentRevision, 4)
      driver.held = true; driver.heldRequestIndex = context.requestIndex
      append(t, state, 'first-real-corrected-model-response-held', { correctedRequestHeld: true, correctedRequestIndex: context.requestIndex })
      await heldResponse
      throw Error('A held original response must never be released as a new business result.')
    }
    assert(step < 5 && !wire.correction, 'The controlled scene may advance only to its first corrected request, once.')
    const tool = step === 0 ? 'native_load_modules' : 'project_document'
    const args = step === 0 ? { modules: [], toolNames: ['project_document', 'project_context_read'] } : { ...(step > 1 ? { documentId: state.documentId } : {}), expectedRevision: step === 1 ? 0 : state.documentRevision, title: state.documentTitle, text: state.documentText }
    const call = context.call(tool, args); call.function.arguments = JSON.stringify({ input: args })
    driver.pending = { step, tool, args, callId: call.id }; state.emitted.push(clone(driver.pending)); append(t, state, 'real-original-tool-call-before-return')
    return [call]
  }
  try {
    const actualTransport = await t.s.app.evaluate(() => ({ fixtureUrl: process.env.HOODMAGIC_CREATIVE_FIXTURE_URL ?? null, providerChain: process.argv.includes('--provider-chain-test') }))
    assert.equal(actualTransport.fixtureUrl, null); assert.equal(actualTransport.providerChain, false)
    await selectConversation(t, identity.sessionId)
    const before = await t.s.snapshot(), previousIds = new Set(before.sessions.map(row => row.id))
    append(t, state, 'before-visible-independent-chat-create', { sessionCreationAttempted: true, existingSessionIds: [...previousIds], actualTransport })
    const newChat = button(t.s.page, /^(新会话|New chat)$/u)
    assert.equal(await newChat.count(), 1)
    if (!await newChat.isVisible()) await t.s.click(button(t.s.page.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'open actual project drawer')
    await t.s.click(newChat, 'create the one independent correction-crash conversation')
    const created = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !previousIds.has(row.id) && row.projectId === identity.projectId && row.value.role === 'primary'), 'one actual new independent correction-crash chat', 20000)
    append(t, state, 'original-independent-chat-recorded', { sessionId: created.id })
    await selectConversation(t, created.id); await native.policy(t, 'automatic')
    await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose the already-proven ordinary V5 model')
    const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
    if (await search.count()) await search.fill(modelConfigId)
    await t.s.click(t.s.page.locator(`[role="option"][data-value="${modelConfigId}"]`), 'retain exact existing normal-provider model identity'); await t.s.page.keyboard.press('Escape')
    await waitFor(async () => { const value = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result; return value.effectiveModel?.modelConfigId === modelConfigId && value.model.state === 'ready' && value.runtime.state === 'ready' && value.controls.canStart }, 'original ordinary model and official runtime ready', 20000)
    const gates = (await t.api({ type: 'effectGates', projectId: state.projectId, sessionId: state.sessionId, includeResolved: true })).result
    assert.equal(gates.filter(row => row.value.active).length, 0)
    state.documentTitle = 'Actual correction-crash unchanged native document ' + state.marker.slice(-10)
    state.documentText = 'Retain this actual editable native document after the original correction was transported and durably recorded. No unknown request may be resent.'
    state.goalText = state.marker + ' Improve this native editable project document and read its saved result. This is an explicit bounded local deterministic no-progress crash exercise.'
    state.transportStart = t.dualModel.requests.length
    append(t, state, 'before-one-visible-original-send', { input: { attempted: true, text: state.goalText } })
    await t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(state.goalText)
    await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send the single original correction-crash input once')
    const message = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => row.id === state.sessionId)?.value.messages.find(row => row.role === 'user' && row.text === state.goalText), 'same original durable user message identity', 20000)
    assert(message.turnId); Object.assign(state.input, { turnId: message.turnId, messageId: message.id }); append(t, state, 'only-original-input-identity-recorded')
    await waitFor(() => driver.held, 'first real corrected request is held at the actual local model response', 65000)
    await waitFor(() => {
      const sql = sqlFacts(files.database), row = records(sql, 'operation').find(value => value.value.kind === 'runtime_progress' && value.value.inputOperationId === state.input.turnId)
      return row?.value.state?.correction?.transportedAt && row.value.state.correction.requestFingerprint && sql
    }, 'first actual correction durable commit in production SQLite', 15000)
    // Return the temporary review policy before freezing. The held response
    // cannot execute another tool while this ordinary settings action runs.
    if (originalPolicy !== 'automatic') await native.policy(t, originalPolicy)
    preserveOld(baseline, sqlFacts(files.database))
    await t.capture('r2-postcorrection-original-held-after-real-durable-commit')
    append(t, state, 'durable-correction-held-before-parent-crash', { status: 'Passed', scenarioStatus: 'Unrun', noModelResponseReleased: true })
    const original = readOriginal(files), observed = await observation(t, files, state, true)
    assert.equal(observed.model.normalRequests.length - state.transportStart, 6)
    assert.equal(state.wire.length, 6); assert.equal(state.emitted.length, 5); assert.equal(state.linked.length, 5)
    assert.equal(observed.model.fixtureRequests.find(row => row.requestIndex === state.correctedRequestIndex)?.state, 'received')
    assert.equal(observed.model.fixtureRequests.find(row => row.requestIndex === state.correctedRequestIndex)?.emittedCallIds.length, 0)
    assert.equal(observed.model.normalRequests.at(-1).state, 'received')
    assert.equal(observed.model.normalRequests.at(-1).bodySha256, state.wire.at(-1).bodySha256)
    const prepared = { schemaVersion: state.schemaVersion, status: 'Passed', scenarioStatus: 'Unrun', recordedAt: new Date().toISOString(), profile: files.profile, original, baseline, observation: observed, preserved: preserveOld(baseline, observed.sql), sources: sourceHashes(),
      requiredParentInterruptionRecord: { status: 'Passed', targetPid: observed.launch.pid, forced: true, gracefulCloseCalled: false, actualMainExitConfirmed: true, method: 'Replace with the actual forced interruption method after it runs.', recordedAt: 'Replace with actual action timestamp.', rawEvidenceFile: 'Absolute original command/action/output file under execution evidence root.' },
      boundary: 'Correction durable commit AFTER the real corrected model request was submitted and BEFORE any model response, later tool or stop proof. This does not claim the micro-window before correction commit or before stop-proof commit.',
      nextAction: 'Parent alone force-interrupts this exact owned Main, records original command/exit evidence, sets t.r2PostcorrectionCrashInterruption, calls retireHeldResponse(t) only after actual exit, then t.s.launch() on the same profile and verify(t). Never call Stop, reconcile, resume, send, native edit, configuration changes or graceful close in this scene.' }
    writeNew(files.checkpoint, prepared)
    t.r2PostcorrectionCrashOwnedLauncherChild = t.s.app.process()
    t.report.r2PostcorrectionCrashPreparation = { status: 'Passed', scenarioStatus: 'Unrun', checkpoint: files.checkpoint, checkpointSha256: fileHash(files.checkpoint), originalTurnId: state.input.turnId, sessionId: state.sessionId, documentId: state.documentId, mainPid: observed.launch.pid, launcherPid: observed.launch.child.pid, correction: observed.scene.progress.value.state.correction, rootBudgetId: observed.scene.rootBudget.id, modelRequestCount: observed.model.fixtureRequestCount }
    t.save(); return { ...t.report.r2PostcorrectionCrashPreparation, requiredParentInterruptionRecord: prepared.requiredParentInterruptionRecord, boundary: prepared.boundary }
  } catch (error) {
    append(t, state, 'original-preparation-failed-retain-exact-identities', { status: 'Failed', error: String(error.stack ?? error) })
    writeNew(rawFile(files, 'prepare-failed'), { status: 'Failed', original: readOriginal(files), error: String(error.stack ?? error), recordedAt: new Date().toISOString() })
    throw error
  }
}
function interruptionRecord(t, files, prepared, supplied) {
  const record = supplied ?? t.r2PostcorrectionCrashInterruption ?? (fs.existsSync(files.action) ? JSON.parse(fs.readFileSync(files.action, 'utf8')) : undefined)
  assert(record, 'Keep actual parent forced interruption and exact Main exit evidence.')
  assert.equal(record.status, 'Passed'); assert.equal(record.targetPid, prepared.observation.launch.pid)
  assert.equal(record.forced, true); assert.equal(record.gracefulCloseCalled, false); assert.equal(record.actualMainExitConfirmed, true)
  assert(typeof record.method === 'string' && record.method.length > 3 && !record.method.startsWith('Replace'))
  assert(Number.isFinite(Date.parse(record.recordedAt)) && Date.parse(record.recordedAt) >= Date.parse(prepared.recordedAt))
  assert(path.isAbsolute(record.rawEvidenceFile)); inside(evidenceRoot, path.resolve(record.rawEvidenceFile)); assert(fs.statSync(record.rawEvidenceFile).size > 0)
  const child = t.r2PostcorrectionCrashOwnedLauncherChild
  assert(child, 'Retain the original owned launcher child until its actual exit is observed.')
  assert.equal(child.pid, prepared.observation.launch.child.pid)
  assert(Number.isInteger(child.exitCode) || typeof child.signalCode === 'string', 'The exact original launcher must actually have exited.')
  return { record: clone(record), rawEvidenceSha256: fileHash(record.rawEvidenceFile), childExit: { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode, killed: child.killed } }
}
async function retireHeldResponse(t, options = {}) {
  const files = locations(t), prepared = JSON.parse(fs.readFileSync(files.checkpoint, 'utf8'))
  const interruption = interruptionRecord(t, files, prepared, options.crashEvidence), driver = t.r2PostcorrectionCrashDriver
  assert(driver?.held && !driver.retired, 'Retire exactly the first real held response once, only after its owned Main is gone.')
  const beforeCount = t.fixture.evidence.length
  driver.retired = true; driver.retiredAt = new Date().toISOString()
  driver.rejectHeld(new Error('postcorrection_original_model_response_retired_after_parent_confirmed_owned_Main_exit'))
  await waitFor(() => t.fixture.evidence.find(row => row.requestIndex === prepared.original.state.correctedRequestIndex)?.finishedAt, 'the single old fixture response records its post-exit terminal transport result', 6000)
  await waitFor(() => t.dualModel.requests.at(-1)?.finishedAt, 'the existing normal bridge retires the same old response', 6000)
  assert.equal(t.fixture.evidence.length, beforeCount)
  const result = { status: 'Passed', recordedAt: driver.retiredAt, interruption, originalRequestIndex: driver.heldRequestIndex,
    originalFixtureRequest: clone(t.fixture.evidence.find(row => row.requestIndex === driver.heldRequestIndex)), originalBridgeRequest: clone(t.dualModel.requests.at(-1)), newRequests: 0, emittedTools: 0,
    boundary: 'Only retire the already held original model HTTP response AFTER the parent observed the owned Main exit. A fixture error is delivered to a dead original client, with no tool result, new input, replacement identity or new transport request. This is cleanup of the interrupted response, not a successful business result.' }
  const file = writeNew(rawFile(files, 'old-response-retired-after-exit'), result)
  t.report.r2PostcorrectionHeldResponseRetired = { status: 'Passed', file, sha256: fileHash(file) }; t.save(); return result
}
function compareRestart(prepared, after) {
  const before = prepared.observation, state = prepared.original.state
  assert.deepEqual(after.launch.packageIdentity, before.launch.packageIdentity); samePath(after.launch.profile, before.launch.profile)
  assert.notEqual(after.launch.pid, before.launch.pid)
  assert.deepEqual(after.sql.schema, before.sql.schema); preserveOld(before.sql, after.sql)
  assert.deepEqual(after.scene.progress, before.scene.progress, 'The exact original durable correction, sequence, observations, loaded schemas and input budget survive unchanged.')
  assert.deepEqual(after.scene.rootBudget, before.scene.rootBudget, 'Restart must not reset or reassign the original root progress budget.')
  assert.deepEqual(after.scene.document, before.scene.document); assert.equal(after.scene.document.revision, 4)
  const prior = before.scene.input, current = after.scene.input
  assert.equal(current.id, prior.id); assert.equal(current.revision, prior.revision + 1); assert.equal(current.value.phase, 'reconciliation_required')
  assert.equal(current.value.reason, 'Restarted; inspect existing runtime messages before continuing. No automatic resubmission.')
  assert.deepEqual({ ...current.value, phase: prior.value.phase, ...('reason' in prior.value ? { reason: prior.value.reason } : { reason: undefined }) }, { ...prior.value, ...('reason' in prior.value ? {} : { reason: undefined }) }, 'Only the existing original phase/reason may become uncertain after interruption.')
  assert.equal(after.scene.gates.length, 1)
  const gate = after.scene.gates[0]
  assert.equal(gate.value.active, true); assert.equal(gate.value.targetId, state.sessionId)
  assert.equal(gate.value.unknownEffects.length, 1); assert.equal(gate.value.unknownEffects[0].operationId, prior.id)
  assert.equal(after.public.readiness.run.state, 'reconciliation_required'); assert.equal(after.public.readiness.run.turnId, prior.id)
  assert.equal(after.public.readiness.canSubmit, false); assert.equal(after.public.session.value.paused, before.public.session.value.paused)
  assert.deepEqual(after.public.approvals, before.public.approvals)
  assert.deepEqual(after.public.identities, before.public.identities)
  for (const key of ['messages', 'draft', 'draftContext', 'modelId', 'lifecycle']) assert.deepEqual(after.public.session.value[key], before.public.session.value[key], 'Original input/session business data remain exact: ' + key)
  const oldOperations = new Map(records(before.sql, 'operation').map(row => [row.id, row]))
  const currentOperations = records(after.sql, 'operation'), schedulerChanges = []
  for (const row of currentOperations) {
    const old = oldOperations.get(row.id)
    if (!old) { assert.equal(row.id, gate.id, 'Only this original interrupted input may acquire its one recovery gate.'); continue }
    if (row.id === prior.id || fingerprint(row) === fingerprint(old)) continue
    assert.equal(old.value.kind, 'native_scheduler', 'Every other existing operation remains exact: ' + row.id)
    assert.equal(row.id, 'native-scheduler-' + old.projectId); assert.equal(row.revision, old.revision + 1)
    assert.deepEqual({ ...row.value, snapshot: { ...row.value.snapshot, revision: old.value.snapshot.revision } }, old.value, 'Only scheduler revision may advance during startup.')
    schedulerChanges.push({ id: row.id, beforeRevision: old.revision, afterRevision: row.revision })
  }
  assert(oldOperations.size + 1 === currentOperations.length, 'Keep all old operation IDs plus exactly the new original recovery gate.')
  assert.equal(after.model.fixtureRequestCount, before.model.fixtureRequestCount)
  assert.equal(after.model.fixtureRequests.length, before.model.fixtureRequests.length)
  assert.equal(after.model.normalRequests.length, before.model.normalRequests.length)
  samePath(after.launch.executable, before.launch.executable); samePath(after.launch.appPath, before.launch.appPath)
  for (const [key, rows, later, indexKey] of [['fixture', before.model.fixtureRequests, after.model.fixtureRequests, 'requestIndex'], ['bridge', before.model.normalRequests, after.model.normalRequests, null]]) for (const [index, row] of rows.entries()) {
    const currentRow = later[index]
    if (key === 'fixture' && row[indexKey] === state.correctedRequestIndex || key === 'bridge' && index === rows.length - 1) {
      const names = key === 'fixture' ? ['finishedAt', 'state', 'statusCode', 'error', 'clientAbort'] : ['finishedAt', 'state', 'statusCode', 'error']
      const omit = value => Object.fromEntries(Object.entries(value).filter(([name]) => !names.includes(name)))
      assert.deepEqual(omit(currentRow), omit(row), 'The interrupted response can acquire only terminal transport fields; request identity/body/tool choices remain exact.')
      if (key === 'fixture') assert.deepEqual(currentRow.emittedCallIds, [])
    } else assert.deepEqual(currentRow, row, 'Every other original model/compaction/bridge request remains exact.')
  }
  return { originalInputOperationId: prior.id, progressOperationId: after.scene.progress.id, rootBudgetOperationId: after.scene.rootBudget.id, newOriginalGateId: gate.id, schedulerChanges, originalNeverResubmitted: true, noBudgetReset: true, noNativeDocumentDuplication: true, noStopProofInvented: true }
}
async function inspect(t) {
  const files = locations(t), original = readOriginal(files)
  const result = { status: 'Unrun', original, sql: sqlFacts(files.database), model: await modelFacts(t), boundary: 'Read-only inspection of the same original attempt. No App lifecycle, input, gate, policy, native write or replacement ID.' }
  if (original.state.input?.turnId && original.state.documentId) result.observation = await observation(t, files, original.state)
  const file = writeNew(rawFile(files, 'original-readonly-inspect'), result); return { ...result, file }
}
async function verify(t, options = {}) {
  const files = locations(t), checkpointSha256 = fileHash(files.checkpoint), prepared = JSON.parse(fs.readFileSync(files.checkpoint, 'utf8'))
  assert.equal(prepared.status, 'Passed'); assert.equal(prepared.scenarioStatus, 'Unrun'); samePath(prepared.profile, files.profile)
  const original = readOriginal(files); assert.equal(original.sha256, prepared.original.sha256)
  const result = { status: 'Unrun', scenarioStatus: 'Unrun', recordedAt: new Date().toISOString(), checkpoint: files.checkpoint, checkpointSha256,
    layers: ['P'], scenarios: [{ id: 'G06', subscenario: 'crash-after-correction-commit', layers: ['P'] }], boundary: prepared.boundary + ' Read-only post-restart verification. The interrupted original stays unknown behind its real original gate, with no retry, new input, auto-release, false stop proof or replacement ID.' }
  const previous = options.originalFailedVerification
  if (previous) result.originalFailedVerification = { file: previous.file, sha256: previous.sha256, status: 'Failed', error: previous.value.error }
  const file = rawFile(files, 'verification')
  return t.check(previous ? 'G06-P-after-correction-crash-same-original-readonly-recovery' : 'G06-P-after-correction-durable-commit-owned-crash-no-budget-reset', async () => {
    try {
      result.interruption = interruptionRecord(t, files, prepared, options.crashEvidence)
      result.after = await observation(t, files, original.state)
      if (previous) {
        assert.equal(fileHash(previous.file), previous.sha256)
        assert.equal(result.after.launch.pid, previous.value.after.launch.pid, 'An audit must observe the same restarted Main, not perform another crash.')
        assert.equal(result.interruption.rawEvidenceSha256, previous.value.interruption.rawEvidenceSha256)
      }
      result.comparison = compareRestart(prepared, result.after)
      assert.equal(fileHash(files.checkpoint), checkpointSha256); assert.equal(fileHash(files.journal), original.sha256)
      result.status = 'Passed'; result.scenarioStatus = 'Passed'; result.finishedAt = new Date().toISOString()
      writeNew(file, result)
      t.report.r2PostcorrectionCrashVerification = { status: 'Passed', file, sha256: fileHash(file), checkpoint: files.checkpoint, checkpointSha256, ...result.comparison }; t.save()
      return { status: 'Passed', layers: ['P'], scenarios: result.scenarios, evidence: file, evidenceSha256: fileHash(file), beforeMainPid: prepared.observation.launch.pid, afterMainPid: result.after.launch.pid, ...result.comparison, boundary: result.boundary }
    } catch (error) { result.status = 'Failed'; result.scenarioStatus = 'Failed'; result.error = String(error.stack ?? error); result.finishedAt = new Date().toISOString(); writeNew(fs.existsSync(file) ? rawFile(files, 'verification-save-failed') : file, result); throw error }
  })
}
async function verifyExisting(t, options = {}) {
  const files = locations(t)
  const file = options.originalVerificationFile ?? fs.readdirSync(files.output).filter(name => /^postcorrection-crash-verification-\d+-[a-f0-9]+\.json$/u.test(name)).sort().reverse().map(name => path.join(files.output, name)).find(file => { const value = JSON.parse(fs.readFileSync(file, 'utf8')); return value.status === 'Failed' && value.after?.launch?.pid && value.interruption?.rawEvidenceSha256 })
  assert(file, 'Retain an actual Failed same-original verification. This function performs no new crash or input.')
  inside(files.output, path.resolve(file)); const value = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(value.status, 'Failed'); assert(value.after?.launch?.pid && value.interruption?.rawEvidenceSha256)
  return verify(t, { ...options, originalFailedVerification: { file, sha256: fileHash(file), value } })
}
module.exports = { prepare, retireHeldResponse, inspect, verify, verifyExisting }
