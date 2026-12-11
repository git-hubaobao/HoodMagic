'use strict'

// Real packaged preparation races only. The parent supplies the sole lifecycle
// callback and owns every exact process interruption/relaunch. No private Main
// handler, process pause, runtime-file change, SQLite write, model hold, replay,
// gate release or substitute operation identity is available in this module.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const root = path.resolve(__dirname, '..')
const evidenceRoot = path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16')
const clone = value => JSON.parse(JSON.stringify(value))
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value
const hash = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
const fileHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const samePath = (a, b) => assert.equal(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase())
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const composer = t => t.s.page.getByTestId('creative-composer')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const terminal = value => ['completed', 'failed', 'failed_before_submit', 'cancelled', 'reconciliation_required'].includes(value)
function inside(base, target) {
  const relative = path.relative(base, target)
  assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Use only task-owned execution evidence and isolated profile.')
}
function locations(t, mode) {
  assert(['restart', 'failure'].includes(mode))
  const output = path.resolve(t.output), profile = path.resolve(t.media.profile)
  inside(evidenceRoot, output); inside(path.join(root, 'tmp/creative-runtime'), profile)
  return { output, profile, database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite'),
    journal: path.join(output, `preparation-${mode}-original-checkpoint.jsonl`),
    captured: path.join(output, `preparation-${mode}-captured-before-parent-action.json`),
    action: path.join(output, `preparation-${mode}-actual-parent-action.json`),
    armed: path.join(output, `preparation-${mode}-armed-original-checkpoint.json`) }
}
const writeNew = (file, value) => { fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); return file }
const rawFile = (files, stage) => path.join(files.output, `preparation-${stage}-${Date.now()}-${randomUUID().slice(0, 8)}.json`)
function append(t, state, stage, extra = {}) {
  Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
  // The immutable baseline already exists separately. Keep the critical cold
  // preparation sample append small; repeatedly serializing its old ledger
  // could itself consume the window this scenario is intended to observe.
  const { baseline: _baseline, beforeSend: _beforeSend, ...journalState } = state
  fs.appendFileSync(locations(t, state.mode).journal, JSON.stringify(clone(journalState)) + '\n', 'utf8')
  t.report.r2PreparationBoundaries ??= {}
  t.report.r2PreparationBoundaries[state.mode] = { status: state.status, stage, sessionId: state.sessionId, inputId: state.inputId, resultFile: state.resultFile }
  t.save()
}
function original(t, mode) {
  const files = locations(t, mode), bytes = fs.readFileSync(files.journal)
  const rows = bytes.toString('utf8').trim().split(/\r?\n/u).filter(Boolean); assert(rows.length)
  const state = JSON.parse(rows.at(-1)); samePath(state.profile, files.profile)
  if (!state.baseline && state.baselineEvidenceFile) state.baseline = JSON.parse(fs.readFileSync(state.baselineEvidenceFile, 'utf8')).facts
  return { files, state, journalSha256: createHash('sha256').update(bytes).digest('hex') }
}
function sqlFacts(database, projectId, sessionId) {
  const db = new DatabaseSync(database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1000'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const read = kind => db.prepare(`SELECT * FROM creative_${kind} WHERE project_id=? ORDER BY id`).all(projectId).map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const operations = read('operation'), sessions = read('session'), documents = read('document'), tasks = read('task'), links = read('link')
    const unknowns = operations.filter(row => ['unknown', 'reconciliation_required'].includes(row.value.phase) || row.value.effect === 'unknown' || row.value.state === 'unknown')
    const unknownOwners = new Set(unknowns.map(row => row.value.sessionId ?? row.value.scope?.sessionId).filter(Boolean))
    const gates = operations.filter(row => row.value.kind === 'effect_reconciliation_gate')
    const owned = operations.filter(row => sessionId && (row.value.sessionId === sessionId || row.value.scope?.sessionId === sessionId))
    const events = db.prepare('SELECT * FROM creative_events WHERE project_id=? ORDER BY sequence').all(projectId).map(row => ({ ...row, data: JSON.parse(row.data_json) }))
    const ownEvents = events.filter(row => sessionId && row.session_id === sessionId)
    const receipts = db.prepare('SELECT * FROM creative_receipts ORDER BY operation_id').all().map(row => ({ ...row, result: JSON.parse(row.result_json) }))
    const result = { database, schema: { applicationId: db.prepare('PRAGMA application_id').get().application_id, userVersion: db.prepare('PRAGMA user_version').get().user_version },
      operations, sessions, documents, tasks, links, unknowns, gates, protectedUnknownSessions: sessions.filter(row => unknownOwners.has(row.id)), owner: sessions.find(row => row.id === sessionId) ?? null,
      ownedOperations: owned, events, ownedEvents: ownEvents, receipts }
    db.exec('COMMIT'); return result
  } finally { db.close() }
}
function fastScene(files, state) {
  const db = new DatabaseSync(files.database, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=1000'); db.exec('PRAGMA query_only=ON'); db.exec('BEGIN')
    const rows = db.prepare("SELECT * FROM creative_operation WHERE project_id=? AND json_extract(value_json,'$.sessionId')=? ORDER BY id").all(state.projectId, state.sessionId).map(row => ({ ...row, value: JSON.parse(row.value_json) }))
    const inputs = rows.filter(row => row.value.inputId && !row.value.workItemId)
    assert(inputs.length <= 1, 'This independent chat receives one original input only.')
    const input = inputs[0] ?? null
    if (input) { assert.equal(input.value.text, state.inputText); if (state.inputId) assert.equal(input.id, state.inputId) }
    const ownerRow = db.prepare('SELECT * FROM creative_session WHERE id=?').get(state.sessionId)
    const owner = ownerRow ? { ...ownerRow, value: JSON.parse(ownerRow.value_json) } : null
    const running = input ? db.prepare('SELECT * FROM creative_receipts WHERE operation_id=?').get(input.id + ':running') ?? null : null
    db.exec('COMMIT'); return { observedAt: new Date().toISOString(), input, owner, runningReceipt: running }
  } finally { db.close() }
}
function isPreparing(scene) {
  const op = scene.input?.value
  return op?.phase === 'queued' && typeof op.inputClaim?.claimId === 'string' && !op.runtimeSessionId && !op.runtimeKey && !op.contextEnvelope?.dispatch && !scene.runningReceipt && !scene.owner?.value.runtimeSessionId && !scene.owner?.value.runtimeBinding
}
const modelFacts = t => ({ fixtureRequestCount: t.fixture.evidence.length, normalRequestCount: t.dualModel.requests.length, fixtureRequests: clone(t.fixture.evidence), normalRequests: clone(t.dualModel.requests) })
function requireNoNewModel(state, model) {
  assert.equal(model.fixtureRequestCount, state.beforeSendModel.fixtureRequestCount)
  assert.equal(model.normalRequestCount, state.beforeSendModel.normalRequestCount)
  assert.deepEqual(model.fixtureRequests, state.beforeSendModel.fixtureRequests); assert.deepEqual(model.normalRequests, state.beforeSendModel.normalRequests)
}
function protectedFacts(before, after, { allowNewUnknown = false } = {}) {
  const byId = rows => new Map(rows.map(row => [row.id, row]))
  for (const field of ['documents', 'tasks', 'links']) assert.deepEqual(after[field], before[field], 'Pure text preparation may neither change nor create native objects: ' + field)
  for (const field of ['unknowns', 'gates', 'protectedUnknownSessions']) {
    const latest = byId(after[field])
    for (const row of before[field]) assert.deepEqual(latest.get(row.id), row, 'Every old unknown/gate/owner remains exact: ' + row.id)
    if (!allowNewUnknown) assert.equal(after[field].length, before[field].length, 'No synthetic new unknown gate is permitted: ' + field)
  }
  for (const [field, key] of [['receipts', 'operation_id'], ['events', 'sequence']]) {
    const latest = new Map(after[field].map(row => [row[key], row]))
    for (const row of before[field]) assert.deepEqual(latest.get(row[key]), row, 'Original event/receipt rows remain append-only: ' + row[key])
  }
  return { oldUnknownOperationIds: before.unknowns.map(row => row.id), oldGateIds: before.gates.map(row => row.id), oldNativeDocumentIds: before.documents.map(row => row.id), oldNativeTaskIds: before.tasks.map(row => row.id) }
}
function cim(filter) {
  assert(/^ProcessId = \d+ OR ProcessId = \d+$|^ParentProcessId = \d+$/u.test(filter), 'Read only already-known owned PIDs or this owned Main direct children.')
  const command = `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,CreationDate | ConvertTo-Json -Depth 4 -Compress`
  const args = ['-NoProfile', '-NonInteractive', '-Command', command]
  const raw = execFileSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 5000 })
  const parsed = raw.trim() ? JSON.parse(raw) : []
  return { observedAt: new Date().toISOString(), filter, command: { executable: 'powershell.exe', args }, raw, rows: Array.isArray(parsed) ? parsed : [parsed] }
}
async function launchIdentity(t, files) {
  const launcher = t.s.app.process(); assert(launcher && Number.isSafeInteger(launcher.pid))
  const value = await t.s.app.evaluate(({ app }) => ({ pid: process.pid, executable: process.execPath, packaged: app.isPackaged, profile: app.getPath('userData'), appPath: app.getAppPath(), argv: process.argv, observedAt: new Date().toISOString() }))
  const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe'), asar = path.join(path.dirname(executable), 'resources/app.asar')
  assert.equal(value.packaged, true); samePath(value.executable, executable); samePath(value.appPath, asar); samePath(value.profile, files.profile)
  assert(value.argv.some(arg => path.resolve(String(arg).replace(/^--user-data-dir=/u, '')).toLowerCase() === files.profile.toLowerCase()))
  const packageIdentity = { executable, executableSha256: fileHash(executable), asar, asarSha256: fileHash(asar) }; assert.deepEqual(packageIdentity, t.report.packageIdentity)
  const ownership = value.pid === launcher.pid ? { mode: 'direct-main-child' } : cim(`ProcessId = ${value.pid} OR ProcessId = ${launcher.pid}`)
  if (value.pid !== launcher.pid) {
    assert.equal(ownership.rows.length, 2)
    const main = ownership.rows.find(row => Number(row.ProcessId) === value.pid), wrapper = ownership.rows.find(row => Number(row.ProcessId) === launcher.pid)
    assert(main && wrapper); assert.equal(Number(main.ParentProcessId), launcher.pid); samePath(main.ExecutablePath, executable)
    samePath(wrapper.ExecutablePath, path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/cmd.exe'))
  }
  return { ...value, packageIdentity, launcherPid: launcher.pid, ownership }
}
function latestObjective(context) {
  const contents = (context.body.messages ?? context.body.input ?? []).filter(row => row.role === 'user').reverse()
  for (const message of contents) {
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => part.text ?? '').join('\n') : ''
    for (const line of text.split(/\r?\n/u).reverse()) if (line.startsWith('{"fullManifest":')) return JSON.parse(line).context?.admission?.executionObjective?.text
  }
  return undefined
}
async function observe(t, state, live = true) {
  const files = locations(t, state.mode), facts = sqlFacts(files.database, state.projectId, state.sessionId), model = modelFacts(t)
  const result = { observedAt: new Date().toISOString(), facts, model }
  if (live) {
    result.launch = await launchIdentity(t, files)
    result.readiness = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result
    result.publicGates = (await t.api({ type: 'effectGates', projectId: state.projectId, includeResolved: true })).result
    result.queue = (await t.api({ type: 'inputQueue', sessionId: state.sessionId, includeWithdrawn: true })).result
  }
  return result
}
function checkAction(files, candidate, action) {
  assert(action && action.status === 'Passed', 'Keep the actual parent action result, not a simulated exit flag.')
  assert.equal(action.targetPid, candidate.targetPid); assert.equal(action.forced, true); assert.equal(action.gracefulCloseCalled, false)
  assert(typeof action.method === 'string' && action.method.length > 3)
  assert(Number.isFinite(Date.parse(action.recordedAt)) && Date.parse(action.recordedAt) >= Date.parse(candidate.recordedAt))
  assert(path.isAbsolute(action.rawEvidenceFile)); inside(evidenceRoot, path.resolve(action.rawEvidenceFile)); assert(fs.statSync(action.rawEvidenceFile).size > 0)
  assert.equal(action[candidate.mode === 'restart' ? 'actualMainExitConfirmed' : 'actualRuntimeExitConfirmed'], true)
  return { ...clone(action), rawEvidenceSha256: fileHash(action.rawEvidenceFile) }
}
async function attachRealDocument(t, state) {
  const choices = (await t.api({ type: 'inputReferences', projectId: state.projectId })).result
  const ref = choices.find(row => row.kind === 'object' && row.objectKind === 'document' && row.inputSupport === 'text')
  assert(ref, 'Use an existing actual local project-document reference; never seed an attachment.')
  await t.s.click(button(composer(t), /^(添加|Add)$/u), 'open actual shared Add flow for this preparation scene')
  await t.s.click(t.s.page.locator('[data-add-action="object"]'), 'browse actual native works')
  await t.s.page.getByRole('searchbox', { name: /^(搜索作品|Search work)$/u, exact: true }).fill(ref.label || ref.id)
  const item = t.s.page.locator(`[data-add-reference][data-reference-id="${ref.id}"]`); assert.equal(await item.count(), 1)
  await t.s.click(item, 'attach one real unchanged native document and exact version')
  await waitFor(async () => fastScene(locations(t, state.mode), state).owner?.value.draftContext?.some(row => row.id === ref.id && row.revision === ref.revision), 'actual Main draft reference saved', 10000)
  state.reference = clone(ref)
}
async function newColdChat(t, state) {
  await selectConversation(t, state.anchorSessionId)
  const previous = new Set((await t.s.snapshot()).sessions.map(row => row.id))
  append(t, state, 'before-the-only-visible-new-chat', { newChatAttempted: true })
  const newChat = button(t.s.page, /^(新会话|New chat)$/u)
  assert.equal(await newChat.count(), 1)
  if (!await newChat.isVisible()) await t.s.click(button(t.s.page.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u), 'open actual project drawer')
  await t.s.click(newChat, 'create the one independent cold preparation chat')
  const created = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !previous.has(row.id) && row.projectId === state.projectId && row.value.role === 'primary'), 'one new cold native chat', 20000)
  append(t, state, 'only-new-chat-identity-recorded', { sessionId: created.id })
  await waitFor(async () => await composer(t).getAttribute('data-session-id') === created.id, 'actual owning composer', 12000)
  await t.s.click(button(composer(t), /^(会话模型|Chat model)$/u), 'choose exact existing proven normal-provider model')
  const search = t.s.page.getByRole('searchbox', { name: /^(搜索模型与厂商|Search models and providers|搜索模型|Search models)$/u, exact: true })
  if (await search.count()) await search.fill(state.modelConfigId)
  await t.s.click(t.s.page.locator(`[role="option"][data-value="${state.modelConfigId}"]`), 'retain exact already-authorized V5 model identity'); await t.s.page.keyboard.press('Escape')
  await waitFor(async () => { const ready = (await t.api({ type: 'readiness', sessionId: state.sessionId })).result; return ready.effectiveModel?.modelConfigId === state.modelConfigId && ready.model.state === 'ready' && ready.runtime.state === 'ready' && ready.controls.canStart }, 'existing model and official runtime are ready', 20000)
  await attachRealDocument(t, state)
  const cold = fastScene(locations(t, state.mode), state)
  assert(!cold.input && !cold.owner.value.runtimeSessionId && !cold.owner.value.runtimeBinding)
}
function sourceHashes() {
  return ['scripts/creative-assistant-autonomy-preparation-boundaries-package-qa.cjs', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/runtime/OpenCodeRuntimeAdapter.ts', 'apps/video-tool/src/main/creative/runtime/OpenCodeRuntimeConnection.ts'].map(file => ({ file, sha256: fileHash(path.join(root, file)) }))
}
function onlyInput(facts, state) {
  const inputs = facts.ownedOperations.filter(row => row.value.inputId && !row.value.workItemId)
  assert.equal(inputs.length, 1); assert.equal(inputs[0].id, state.inputId); assert.equal(inputs[0].value.text, state.inputText)
  return inputs[0]
}
function runningEvents(facts, id) { return facts.ownedEvents.filter(row => row.operation_id === id && row.type === 'conversation_projection' && row.data.type === 'status' && row.data.state === 'running') }
function assertAdmission(facts, state) {
  const input = onlyInput(facts, state)
  assert.equal(facts.ownedEvents.filter(row => row.operation_id === input.id && row.type === 'input_queued').length, 1)
  const messages = facts.owner.value.messages.filter(row => row.role === 'user' && row.turnId === input.id)
  assert.equal(messages.length, 1); assert.equal(messages[0].text, state.inputText)
  assert.equal(input.value.context.length, 1); assert.equal(input.value.context[0].id, state.reference.id); assert.equal(input.value.context[0].revision, state.reference.revision)
  assert.equal(input.value.frozenInput.modelConfigId, state.modelConfigId)
  return input
}
async function arm(t, mode, { onCaptured, currentUiContract = false } = {}) {
  assert.equal(typeof onCaptured, 'function', 'Parent must supply an immediate exact-owned-process action callback. The helper never performs a lifecycle operation.')
  if (currentUiContract) {
    assert.equal(mode, 'restart')
    assert.equal(t.r2IndependentPreparationAttempt, 'preparation-attempt-2', 'The corrected UI predicate belongs only to the explicitly independent second scene.')
  }
  const files = locations(t, mode)
  assert(!fs.existsSync(files.journal) && !fs.existsSync(files.armed), 'An original attempt exists. Inspect/verify that original; do not issue another New chat or Send for it.')
  assert.equal(t.dualModel?.status, 'Passed'); assert(t.dualModel.configuration?.a?.modelConfigId && typeof t.ux?.selectCalls === 'function')
  const identity = t.identity ?? t.report.identity; assert(identity?.projectId && identity.sessionId)
  fs.closeSync(fs.openSync(files.journal, 'wx'))
  const state = { schemaVersion: '2026-11-17.preparation-boundaries.1', mode, status: 'Unrun', profile: files.profile, projectId: identity.projectId, anchorSessionId: identity.sessionId, sessionId: null,
    modelConfigId: t.dualModel.configuration.a.modelConfigId, marker: (currentUiContract ? 'UX_R2_PREPARATION_INDEPENDENT_RESTART_ATTEMPT_2_' : 'UX_R2_PREPARATION_' + mode.toUpperCase() + '_') + randomUUID().replaceAll('-', ''), samples: [], newChatAttempted: false, sendAttempted: false, actionCallbackAttempted: false, safeModelResponses: [],
    boundary: 'One real new cold chat, one original visible Send with a real unchanged project-document reference; existing normal V5 provider and official pinned runtime. Parent alone owns a precise real process interruption. No model hold/delay, test hook, pause, install-file change, seeded row, replay, native write, replacement ID or old unknown/gate mutation.' }
  if (currentUiContract) {
    state.independentAttempt = t.r2IndependentPreparationAttempt
    state.uiContract = 'CreativeComposer independently publishes readiness data-run-state and active admission data-submitting; accept submitting from either actual public DOM property, while authoritative SQL and the real interruption postmortem still require the original queued claim before dispatch.'
    state.originalAttemptEvidence = clone(t.r2OriginalPreparationAttemptEvidence)
    state.boundary += ' This explicitly independent second restart scene has a new goal/chat and its own evidence directory; it never retries either earlier original input. Every old unknown and gate, including the first failure scene, is frozen and retained.'
  }
  state.inputText = 'UX_TEXT ' + state.marker + ' Discuss this attached document without modifying, saving, creating, generating, uploading or delegating any native work.'
  append(t, state, 'intent-before-any-scene-control')
  const prior = t.ux.selectCalls, driver = { state, prior, mode, launcher: t.s.app.process() }
  t.r2PreparationBoundaryDrivers ??= {}; t.r2PreparationBoundaryDrivers[mode] = driver
  const router = async context => {
    if (!Array.isArray(context.body.tools) || context.body.tools.length === 0 || latestObjective(context) !== state.inputText) return prior(context)
    const file = writeNew(rawFile(files, mode + '-only-original-wire-' + context.requestIndex), context.body)
    state.safeModelResponses.push({ requestIndex: context.requestIndex, bodySha256: createHash('sha256').update(JSON.stringify(context.body)).digest('hex'), file, observedAt: new Date().toISOString(), emittedTools: 0, delayMs: 0 })
    append(t, state, 'same-original-immediate-no-tool-model-response'); return []
  }
  driver.router = router
  try {
    state.launchBefore = await launchIdentity(t, files)
    state.baseline = sqlFacts(files.database, state.projectId, null); state.baselineModel = modelFacts(t)
    assert(!state.baselineModel.normalRequests.some(row => row.state === 'received'))
    assert(!state.baseline.operations.some(row => ['preparing', 'running', 'stopping', 'executing'].includes(row.value.phase)), 'Finish other active task-owned inputs before this race.')
    state.baselineEvidenceFile = writeNew(path.join(files.output, `preparation-${mode}-protected-original-baseline.json`), { status: 'Unrun', recordedAt: new Date().toISOString(), facts: state.baseline, model: state.baselineModel })
    state.baselineEvidenceSha256 = fileHash(state.baselineEvidenceFile)
    append(t, state, 'protected-original-unknown-gates-documents-frozen')
    await newColdChat(t, state)
    const contract = fs.readFileSync(path.join(root, 'apps/video-tool/src/main/creative/runtime/contracts.ts'), 'utf8')
    const expectedRuntimeHash = contract.match(/OPENCODE_WINDOWS_EXE_SHA256\s*=\s*'([a-f0-9]{64})'/u)?.[1]
    assert(expectedRuntimeHash, 'Read the current exact official runtime pin, never an arbitrary executable name.')
    // CreativeMainComposition uses userData/video-tool/creative/environment
    // and OpenCodeInstallation appends the fixed version/executable. Read and
    // hash it before admission, outside the timing-sensitive capture loop.
    const runtimeExecutable = path.join(files.profile, 'video-tool/creative/environment/1.19.5/opencode.exe')
    assert.equal(fileHash(runtimeExecutable), expectedRuntimeHash)
    state.installedRuntime = { executable: runtimeExecutable, executableSha256: expectedRuntimeHash, version: '1.19.5', source: 'CreativeMainComposition directory + OpenCodeInstallation.executablePath; exact installed bytes read before admission.' }
    state.childBaseline = mode === 'failure' ? cim(`ParentProcessId = ${state.launchBefore.pid}`) : null
    state.beforeSend = sqlFacts(files.database, state.projectId, state.sessionId); protectedFacts(state.baseline, state.beforeSend)
    state.beforeSendModel = modelFacts(t)
    await t.s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(state.inputText)
    t.ux.selectCalls = router
    append(t, state, 'before-the-only-original-visible-send', { sendAttempted: true })
    await t.s.click(button(composer(t), /^(发送|Send)$/u), 'send the one original cold preparation input once')
    const deadline = Date.now() + 18000
    while (Date.now() < deadline) {
      let scene = fastScene(files, state)
      if (scene.input && !state.inputId) { state.inputId = scene.input.id; state.runtimeInputId = scene.input.value.inputId; append(t, state, 'only-original-admission-identity-recorded') }
      if (!scene.input) { await pause(8); continue }
      if (!isPreparing(scene)) { state.missedWindowReason = 'The same original left genuine cold claimed preparation before an eligible owned action.'; break }
      const ui = currentUiContract
        ? await composer(t).evaluate(node => ({ sessionId: node.getAttribute('data-session-id'), state: node.getAttribute('data-run-state'), submitting: node.getAttribute('data-submitting') === 'true' }))
        : { sessionId: await composer(t).getAttribute('data-session-id'), state: await composer(t).getAttribute('data-run-state') }
      let runtimeChild, processObservation
      if (mode === 'failure') {
        processObservation = cim(`ParentProcessId = ${state.launchBefore.pid}`)
        const oldIds = new Set(state.childBaseline.rows.map(row => Number(row.ProcessId)))
        const eligible = processObservation.rows.filter(row => !oldIds.has(Number(row.ProcessId)) && Number(row.ParentProcessId) === state.launchBefore.pid && typeof row.ExecutablePath === 'string' && path.basename(row.ExecutablePath).toLowerCase() === 'opencode.exe' && /(?:^|\s)serve(?:\s|$)/u.test(row.CommandLine ?? ''))
        assert(eligible.length <= 1, 'Never guess ownership when more than one new official runtime child appears.')
        runtimeChild = eligible[0]
        if (!runtimeChild) { state.samples.push({ scene, ui, processObservation }); await pause(8); continue }
        samePath(runtimeChild.ExecutablePath, state.installedRuntime.executable)
        runtimeChild = { ...runtimeChild, executableSha256: state.installedRuntime.executableSha256, executableHashEvidence: 'Exact installed path/hash frozen before this original Send; rechecked after the actual action.' }
      }
      // Repeat the read after UI/process observation. The post-action offline
      // read is still authoritative if normal preparation wins the final race.
      scene = fastScene(files, state)
      const sample = { scene, ui, ...(processObservation ? { processObservation, runtimeChild } : {}), modelCounts: { fixture: t.fixture.evidence.length, normal: t.dualModel.requests.length } }
      state.samples.push(sample)
      const actualPublicSubmitting = currentUiContract ? ui.state === 'submitting' || ui.submitting === true : ui.state === 'submitting'
      if (!isPreparing(scene) || ui.sessionId !== state.sessionId || !actualPublicSubmitting) { state.missedWindowReason = 'The captured public control/SQL state no longer simultaneously shows the original cold preparation boundary.'; break }
      requireNoNewModel(state, modelFacts(t))
      const candidate = { status: 'Unrun', mode, recordedAt: new Date().toISOString(), profile: files.profile, launch: state.launchBefore, projectId: state.projectId, sessionId: state.sessionId,
        originalInputOperationId: state.inputId, runtimeInputId: state.runtimeInputId, inputClaim: clone(scene.input.value.inputClaim), originalFrozenInput: clone(scene.input.value.frozenInput), originalReferences: clone(scene.input.value.context),
        targetPid: mode === 'restart' ? state.launchBefore.pid : Number(runtimeChild.ProcessId), target: mode === 'restart' ? { kind: 'owned-main', pid: state.launchBefore.pid } : { kind: 'new-owned-official-runtime-child', ...runtimeChild },
        observed: sample, noModelRequest: true, boundary: state.boundary }
      writeNew(files.captured, candidate); state.capturedFile = files.captured; state.capturedSha256 = fileHash(files.captured)
      state.actionCallbackAttempted = true
      // No intermediate tool boundary or slow snapshot occurs here. Parent's
      // exact process callback runs immediately within this one arm invocation.
      const action = await onCaptured({ ...candidate, capturedEvidenceFile: files.captured, capturedEvidenceSha256: state.capturedSha256 })
      state.action = checkAction(files, candidate, action); writeNew(files.action, state.action)
      if (mode === 'restart') {
        await waitFor(() => Number.isInteger(driver.launcher.exitCode) || typeof driver.launcher.signalCode === 'string', 'the retained exact owned launcher exit event', 6000)
        assert(Number.isInteger(driver.launcher.exitCode) || typeof driver.launcher.signalCode === 'string', 'The retained exact launcher must have exited after the actual Main interruption.')
        const after = fastScene(files, state)
        state.postAction = { live: false, scene: after, model: modelFacts(t), facts: sqlFacts(files.database, state.projectId, state.sessionId) }
        protectedFacts(state.baseline, state.postAction.facts)
        requireNoNewModel(state, state.postAction.model)
        state.actualPreparationWindowHit = !!isPreparing(after)
        if (state.actualPreparationWindowHit) {
          assert.deepEqual(after.input, candidate.observed.scene.input, 'The crash must happen before running; preserve the exact original durable claim and queued operation.')
          assertAdmission(state.postAction.facts, state)
        } else state.missedWindowReason = 'Actual interruption occurred after preparation advanced. Retain this same original and classify the requested preparation window Unrun.'
      } else {
        await waitFor(() => { const current = fastScene(files, state); return terminal(current.input?.value.phase) && current }, 'same original settles after the precise runtime-child transport interruption', 25000)
        state.postAction = await observe(t, state)
        assert.equal(fileHash(state.installedRuntime.executable), state.installedRuntime.executableSha256, 'The real runtime failure never replaces or modifies the installed official executable.')
        const after = fastScene(files, state)
        state.actualPreparationWindowHit = after.input?.value.phase === 'failed_before_submit' && !after.input.value.runtimeSessionId && !after.input.value.runtimeKey && !after.runningReceipt
        if (!state.actualPreparationWindowHit) state.missedWindowReason = 'The actual child interruption did not establish a pre-dispatch known failure. Keep its real same-original outcome; never reclassify a running/unknown interruption.'
      }
      break
    }
    if (!state.actionCallbackAttempted) {
      state.missedWindowReason ??= 'No eligible owned preparation boundary was captured within the original bounded attempt.'
      await waitFor(() => terminal(fastScene(files, state).input?.value.phase), 'the same non-held original input settles naturally after a missed race', 90000).catch(error => { state.naturalSettlement = { status: 'Unrun', error: String(error.message ?? error) } })
      state.postAction = await observe(t, state)
    }
    const preparationStatus = state.actualPreparationWindowHit ? 'Passed' : 'Unrun'
    state.status = 'Unrun'; state.preparationStatus = preparationStatus
    append(t, state, 'original-action-and-postmortem-preserved-before-verification')
    const armed = { status: preparationStatus, scenarioStatus: 'Unrun', recordedAt: new Date().toISOString(), mode, profile: files.profile, original: { state: clone(state), journal: files.journal, journalSha256: fileHash(files.journal) },
      capturedEvidenceFile: state.capturedFile ?? null, capturedEvidenceSha256: state.capturedSha256 ?? null, sources: sourceHashes(), boundary: state.boundary,
      nextAction: mode === 'restart' && state.actionCallbackAttempted ? 'Parent alone relaunches this exact same profile/package without Stop, reconcile, resubmit, provider reconfiguration or new input; then verifyRestart(t). A missed preparation boundary remains Unrun.' : 'Verify the existing same original; do not submit a replacement attempt.' }
    writeNew(files.armed, armed)
    if (mode === 'failure' || !state.actionCallbackAttempted) return verifyExisting(t, { mode })
    return { status: preparationStatus, scenarioStatus: 'Unrun', mode, originalInputOperationId: state.inputId, sessionId: state.sessionId, armedCheckpoint: files.armed, checkpointSha256: fileHash(files.armed), action: state.action, actualPreparationWindowHit: !!state.actualPreparationWindowHit, missedWindowReason: state.missedWindowReason ?? null, boundary: state.boundary }
  } catch (error) {
    append(t, state, 'original-attempt-failure-preserved', { status: 'Failed', error: String(error.stack ?? error) })
    writeNew(rawFile(files, mode + '-arm-failed'), { status: 'Failed', original: original(t, mode), error: String(error.stack ?? error), recordedAt: new Date().toISOString() }); throw error
  }
}
function verifyFailureFacts(state, observed) {
  protectedFacts(state.baseline, observed.facts)
  const input = assertAdmission(observed.facts, state); requireNoNewModel(state, observed.model)
  assert.equal(observed.launch.pid, state.launchBefore.pid, 'Only the owned runtime child died; actual packaged Main remains alive.')
  assert.equal(input.value.phase, 'failed_before_submit'); assert(!input.value.runtimeSessionId && !input.value.runtimeKey && !input.value.contextEnvelope?.dispatch)
  assert.equal(input.value.internalStopOperationId, undefined); assert.notEqual(input.value.stopRequested, true)
  assert.equal(runningEvents(observed.facts, input.id).length, 0)
  assert.equal(observed.facts.receipts.filter(row => row.operation_id === input.id + ':running').length, 0)
  assert.equal(state.safeModelResponses.length, 0); assert.equal(observed.facts.owner.value.draft, state.inputText)
  assert.deepEqual(observed.facts.owner.value.draftContext, input.value.context, 'Actual known preparation failure preserves every original reference and version.')
  assert.equal(observed.readiness.run.state, 'failed_before_submit')
  assert.deepEqual(input.value.inputClaim, state.postAction.facts.ownedOperations.find(row => row.id === input.id).value.inputClaim)
  return { inputOperationId: input.id, runtimeInputId: input.value.inputId, phase: input.value.phase, preservedDraft: observed.facts.owner.value.draft, preservedReferences: input.value.context,
    actualTransportError: input.value.error, modelRequests: 0, nativeWrites: 0, replacementInputs: 0, originalNeverResubmitted: true }
}
function verifyRestartFacts(state, observed) {
  assert.notEqual(observed.launch.pid, state.launchBefore.pid, 'Same old Main cannot prove an actual restart.')
  assert.deepEqual(observed.launch.packageIdentity, state.launchBefore.packageIdentity); samePath(observed.launch.profile, state.profile)
  protectedFacts(state.baseline, observed.facts)
  const input = assertAdmission(observed.facts, state), before = state.postAction.scene.input
  assert.equal(input.value.phase, 'completed'); assert.equal(input.value.inputId, before.value.inputId)
  assert.deepEqual(input.value.inputClaim, before.value.inputClaim); assert.deepEqual(input.value.frozenInput, before.value.frozenInput); assert.deepEqual(input.value.context, before.value.context)
  assert.equal(runningEvents(observed.facts, input.id).length, 1)
  assert.equal(observed.facts.receipts.filter(row => row.operation_id === input.id + ':running').length, 1)
  assert.equal(state.safeModelResponses.length, 1, 'Same retained original queued identity resumes exactly once after a true pre-dispatch crash.')
  assert.equal(observed.model.fixtureRequestCount - state.beforeSendModel.fixtureRequestCount, 1)
  assert.equal(observed.model.normalRequestCount - state.beforeSendModel.normalRequestCount, 1)
  const original = observed.model.fixtureRequests.find(row => row.requestIndex === state.safeModelResponses[0].requestIndex)
  assert(original && original.state === 'completed'); assert.deepEqual(original.emittedCallIds, [])
  assert.equal(observed.queue.length, 0); assert.notEqual(observed.facts.owner.value.paused, true)
  assert.equal(observed.facts.ownedOperations.filter(row => row.value.kind === 'runtime_known_stop' || row.value.kind === 'effect_reconciliation_gate').length, 0)
  const finals = observed.facts.ownedEvents.filter(row => row.operation_id === input.id && row.type === 'conversation_projection' && row.data.type === 'assistant_text' && row.data.final === true)
  assert.equal(finals.length, 1); assert(finals[0].data.text)
  return { inputOperationId: input.id, runtimeInputId: input.value.inputId, originalClaim: input.value.inputClaim, phase: input.value.phase,
    preservedFrozenInput: true, preservedReferences: input.value.context, modelRequests: 1, nativeWrites: 0, replacementInputs: 0, finalReply: finals[0], originalNeverResubmitted: true }
}
async function verifyExisting(t, { mode = 'restart' } = {}) {
  const files = locations(t, mode), armedSha256 = fileHash(files.armed), armed = JSON.parse(fs.readFileSync(files.armed, 'utf8')), state = armed.original.state
  samePath(state.profile, files.profile)
  const result = { status: 'Unrun', scenarioStatus: 'Unrun', layers: ['P'], recordedAt: new Date().toISOString(), armedCheckpoint: files.armed, armedCheckpointSha256: armedSha256,
    scenarios: [{ id: 'S02', subscenario: mode === 'restart' ? 'restart-durable-state' : 'preparation-failure-preserved-input', layers: ['P'] }],
    boundary: state.boundary + ' Same-original read-only verification. A missed actual preparation boundary remains Unrun even if a later ordinary text result exists.' }
  try {
    if (mode === 'restart' && state.actualPreparationWindowHit) await waitFor(() => terminal(fastScene(files, state).input?.value.phase), 'same original cold queued input resumes once after parent restart', 90000)
    const latest = original(t, mode)
    assert.equal(latest.state.inputId, state.inputId); assert.equal(latest.state.marker, state.marker)
    state.safeModelResponses = clone(latest.state.safeModelResponses)
    result.originalPostRestartModelEvidence = { journal: files.journal, journalSha256: latest.journalSha256, safeModelResponses: state.safeModelResponses }
    assert.equal(fileHash(state.baselineEvidenceFile), state.baselineEvidenceSha256)
    assert.equal(fileHash(state.installedRuntime.executable), state.installedRuntime.executableSha256)
    result.observed = await observe(t, state)
    protectedFacts(state.baseline, result.observed.facts, { allowNewUnknown: !state.actualPreparationWindowHit })
    if (!state.actualPreparationWindowHit) result.reason = state.missedWindowReason ?? 'The exact requested real preparation window was not established.'
    else {
      const candidate = JSON.parse(fs.readFileSync(files.captured, 'utf8'))
      assert.equal(fileHash(files.captured), armed.capturedEvidenceSha256)
      result.actualParentAction = checkAction(files, candidate, JSON.parse(fs.readFileSync(files.action, 'utf8')))
      result.verification = mode === 'restart' ? verifyRestartFacts(state, result.observed) : verifyFailureFacts(state, result.observed)
      result.status = 'Passed'; result.scenarioStatus = 'Passed'
    }
    assert.equal(fileHash(files.armed), armedSha256); result.finishedAt = new Date().toISOString()
    const resultFile = writeNew(rawFile(files, mode + '-same-original-verification'), result)
    const row = { id: 'S02-P-' + result.scenarios[0].subscenario + '-actual-owned-process-boundary', status: result.status, layers: ['P'], scenarios: result.scenarios, evidence: resultFile, evidenceSha256: fileHash(resultFile), reason: result.reason, finishedAt: result.finishedAt, boundary: result.boundary }
    t.report.checks.push(row); t.report.r2PreparationBoundaries ??= {}; t.report.r2PreparationBoundaries[mode] = row
    const driver = t.r2PreparationBoundaryDrivers?.[mode]
    if (driver && terminal(fastScene(files, state).input?.value.phase) && fastScene(files, state).input?.value.phase !== 'reconciliation_required' && t.ux.selectCalls === driver.router) t.ux.selectCalls = driver.prior
    t.save(); return { ...result, resultFile, evidenceSha256: row.evidenceSha256 }
  } catch (error) {
    result.status = 'Failed'; result.scenarioStatus = 'Failed'; result.error = String(error.stack ?? error); result.finishedAt = new Date().toISOString()
    const file = writeNew(rawFile(files, mode + '-same-original-verification-failed'), result)
    t.report.checks.push({ id: 'S02-P-' + result.scenarios[0].subscenario + '-actual-owned-process-boundary', status: 'Failed', evidence: file, error: result.error, finishedAt: result.finishedAt }); t.save(); throw error
  }
}
async function inspect(t, { mode = 'restart', live = true } = {}) {
  const source = original(t, mode), result = { status: 'Unrun', scope: 'same-original-read-only-inspection', original: source, observation: await observe(t, source.state, live) }
  const file = writeNew(rawFile(source.files, mode + '-readonly-inspection'), result); return { ...result, file }
}
const armRestart = (t, options) => arm(t, 'restart', options)
const armFailure = (t, options) => arm(t, 'failure', options)
const verifyRestart = t => verifyExisting(t, { mode: 'restart' })
const verifyFailure = t => verifyExisting(t, { mode: 'failure' })
function createIndependentRestartAttempt(t) {
  // Retain the old source bytes and both original outcomes before another
  // independent scene is admitted. The child context shares actual live App
  // and transport objects, but owns its output/report/driver state completely.
  const originalOutput = path.resolve(t.output), output = path.join(originalOutput, 'preparation-attempt-2')
  inside(evidenceRoot, originalOutput)
  const snapshot = path.join(originalOutput, 'preparation-boundaries-helper-original-fb4982dad3b363e186aede5030fba622e52374b41c48d7d65f4b08f01f49b6d3.cjs')
  assert.equal(fileHash(snapshot), 'fb4982dad3b363e186aede5030fba622e52374b41c48d7d65f4b08f01f49b6d3')
  const restart = original(t, 'restart'), failure = original(t, 'failure')
  assert.equal(restart.state.actualPreparationWindowHit, undefined)
  assert.equal(restart.state.preparationStatus, 'Unrun')
  assert.equal(failure.state.stage, 'original-attempt-failure-preserved')
  assert.equal(failure.state.status, 'Failed')
  assert(t.report.checks.some(row => row.id === 'S02-P-preparation-failure-preserved-input-original-missed-boundary-readonly' && row.status === 'Unrun' && row.preservationStatus === 'Passed'), 'First finish the original failure same-input read-only supplement.')
  assert(!fs.existsSync(path.join(output, 'report.json')), 'This explicitly named independent second scene already exists; inspect its own original instead of issuing another input.')
  fs.mkdirSync(output, { recursive: true })
  const scoped = Object.create(t)
  scoped.output = output
  scoped.r2IndependentPreparationAttempt = 'preparation-attempt-2'
  scoped.r2OriginalPreparationAttemptEvidence = { sourceSnapshot: snapshot, sourceSnapshotSha256: fileHash(snapshot),
    restartJournal: restart.files.journal, restartJournalSha256: restart.journalSha256, originalRestartInputOperationId: restart.state.inputId,
    failureJournal: failure.files.journal, failureJournalSha256: failure.journalSha256, originalFailureInputOperationId: failure.state.inputId,
    originalFailureSupplement: clone(t.report.r2PreparationMissedFailure) }
  scoped.r2PreparationBoundaryDrivers = {}
  scoped.report = { status: 'Unrun', startedAt: new Date().toISOString(), output, profile: t.media.profile,
    packageIdentity: clone(t.report.packageIdentity), identity: clone(t.identity ?? t.report.identity),
    independentAttempt: scoped.r2IndependentPreparationAttempt, originalAttemptEvidence: clone(scoped.r2OriginalPreparationAttemptEvidence), checks: [],
    boundary: 'One explicitly independent cold preparation/restart scene using the actual current Composer data-submitting contract. Original source, Unrun restart, Failed command/arm and five real unknown inputs/gates remain preserved.' }
  scoped.save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(scoped.report, null, 2) + '\n')
  scoped.save()
  return scoped
}
const armIndependentRestart = (t, { onCaptured } = {}) => arm(t, 'restart', { onCaptured, currentUiContract: true })
module.exports = { armRestart, armFailure, verifyRestart, verifyFailure, verifyExisting, inspect, createIndependentRestartAttempt, armIndependentRestart }
