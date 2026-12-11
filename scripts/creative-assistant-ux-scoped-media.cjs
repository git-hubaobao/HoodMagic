'use strict'

// The caller owns the sole packaged App and every launch/restart. Model choices
// and provider responses are local fixtures; Main owns all business mutations.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const { DatabaseSync } = require('node:sqlite')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { stored } = require('./creative-assistant-ux-session-controls.cjs')
const { read, probeOriginal, proveArtifact } = require('./creative-assistant-ux-native-hosts.cjs')
const root = path.resolve(__dirname, '..')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const value = receipt => receipt.result ?? receipt
const inside = (parent, child) => { const relative = path.relative(path.resolve(parent), path.resolve(child)); return relative && !relative.startsWith('..') && !path.isAbsolute(relative) }
const activeMedia = new Set(['queued', 'validating', 'preparing', 'submitting', 'submitted', 'running', 'polling', 'downloading', 'saving'])
function leases(t, projectId) {
  const db = new DatabaseSync(stored(t, projectId).database, { readOnly: true })
  try { return db.prepare('SELECT id,value_json FROM creative_lease WHERE project_id=?').all(projectId).map(row => ({ id: row.id, value: JSON.parse(row.value_json) })) }
  finally { db.close() }
}

function waitForRequest(pending, signal) {
  if (!signal) return pending
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason) }
    signal.addEventListener('abort', aborted, { once: true })
    pending.then(value => { signal.removeEventListener('abort', aborted); resolve(value) }, error => { signal.removeEventListener('abort', aborted); reject(error) })
  })
}
function gate(name) {
  let resolve
  const pending = new Promise(done => { resolve = done })
  const result = { name, entered: 0, requests: [], cancelledRequests: [], released: false, release: () => { result.released = true; resolve() }, wait: async (requestIndex, signal) => {
    signal?.throwIfAborted(); result.entered++; result.requests.push(requestIndex)
    try { await waitForRequest(pending, signal); signal?.throwIfAborted() }
    catch (error) { if (signal?.aborted) result.cancelledRequests.push(requestIndex); throw error }
  } }
  return result
}

/** Only a live request with the exact pending receipts may advance its kind. */
function createScopedModelRouter({ markers, gates, createIterator, readReplies, onReceipt, save, fallback }) {
  const states = new Map()
  return async request => {
    request.signal?.throwIfAborted()
    let kind = Object.keys(markers).find(key => request.userText.includes(markers[key]))
    if (!kind) return fallback(request)
    // The primary history also mentions the delegated worker objective.
    if (kind === 'B' && /^Work item /u.test(request.userText)) kind = 'worker'
    if (kind === 'A' || kind === 'C') { await gates[kind].wait(request.requestIndex, request.signal); return [] }
    if (kind === 'worker') await gates.worker.wait(request.requestIndex, request.signal)
    request.signal?.throwIfAborted()
    let state = states.get(kind)
    if (!state) { state = { iterator: createIterator(kind), tail: Promise.resolve() }; states.set(kind, state) }
    // Awaiting iterator.next allows another HTTP handler to enter. Keep the
    // pending-receipt check and generator step together, including sync workers.
    const step = state.tail.then(async () => {
      request.signal?.throwIfAborted()
      if (state.failure) throw state.failure
      if (state.done) return { calls: [], done: true }
      let replies
      if (state.pending) {
        const available = readReplies(request.body)
        if (!state.pending.every(item => available.has(item.id))) return { calls: state.pending, done: false }
        replies = state.pending.map(item => available.get(item.id))
        state.pending.forEach((item, index) => onReceipt?.(kind, item, replies[index]))
      }
      const next = await state.iterator.next(replies)
      // If cancellation races an already-started async step, retain its yielded
      // calls for the next live request; no tool is executed by this fixture.
      state.done = !!next.done
      state.pending = next.done ? undefined : next.value.map(item => request.call(item.name, item.args))
      save?.(); request.signal?.throwIfAborted()
      return { calls: state.pending ?? [], done: state.done }
    })
    state.tail = step.catch(error => { if (!request.signal?.aborted) state.failure = error })
    const result = await waitForRequest(step, request.signal)
    if (result.done && kind === 'B') await gates.B.wait(request.requestIndex, request.signal)
    request.signal?.throwIfAborted()
    return result.calls
  }
}

/** Run only after caller has closed its App, before restoring fixture mode. */
async function prepare(t) {
  assert(inside(path.join(root, 'tmp/creative-runtime'), t.media.fixtureFile))
  const token = randomUUID().slice(0, 8), file = t.media.fixtureFile, original = fs.readFileSync(file), fixture = JSON.parse(original)
  const backup = path.join(t.media.temporary, 'scoped-media-original-' + token + '.json')
  fs.writeFileSync(backup, original, { flag: 'wx' })
  const taskPath = '/api/v3/contents/generations/tasks', host = 'ark.cn-beijing.volces.com'
  // The existing transport accepts a maximum 10s delay per request. Explicit
  // running snapshots keep one real native video in flight without intercepting
  // application state or increasing transport timeouts.
  const submissions = fixture.routes.filter(route => route.host === host && route.method === 'POST' && route.path === taskPath)
  assert(submissions.some(route => route.requestIndex === 1) && submissions.some(route => route.requestIndex === 2))
  // Transport counters restart with the App, while the preserved SQLite profile
  // keeps provider binding ownership. Every preparation therefore gives every
  // synthetic acceptance a new identity and a matching observation route.
  const observations = submissions.map(route => {
    assert(Number.isSafeInteger(route.requestIndex) && route.requestIndex > 0 && typeof route.json?.id === 'string')
    const source = fixture.routes.find(candidate => candidate.host === host && candidate.method === 'GET' && candidate.path === taskPath + '/' + route.json.id && candidate.requestIndex === undefined)
    assert(source?.json && (source.json.status === 'succeeded' || route.requestIndex === 2 && source.json.status === 'failed'))
    const id = 'creative-ux-' + token + '-video-' + route.requestIndex
    route.json = { ...route.json, id }
    return { ...source, path: taskPath + '/' + id, json: { ...source.json, id } }
  })
  const first = observations.find(route => route.json.id.endsWith('-video-1'))
  const second = observations.find(route => route.json.id.endsWith('-video-2'))
  assert(first?.json?.status === 'succeeded' && second)
  // A third, separately requested input deliberately exercises durable binding
  // conflict handling after controls succeeded and outcomes explicitly failed.
  // This repeats only this preparation's successful task identity; old tokens
  // and the preserved original unknown submission are never replayed.
  const conflictingSubmission = submissions.find(route => route.requestIndex === 3)
  assert(conflictingSubmission, 'The explicit packaged conflict case needs a third synthetic video acceptance')
  conflictingSubmission.json = { ...conflictingSubmission.json, id: first.json.id }
  const delayed = Array.from({ length: 12 }, (_, i) => ({ host, method: 'GET', path: first.path, requestIndex: i + 1, delayMs: 500, json: { id: first.json.id, status: 'running', model: first.json.model } }))
  const outcomeRunning = Array.from({ length: 6 }, (_, i) => ({ host, method: 'GET', path: second.path, requestIndex: i + 1, delayMs: 2000, json: { id: second.json.id, status: 'running', model: second.json.model } }))
  Object.assign(second, { delayMs: 1000, json: { id: second.json.id, status: 'failed', model: second.json.model, error: { code: 'LOCAL_ACCEPTANCE_FAILED', message: 'Synthetic local provider failure for scoped media acceptance.' } } })
  const lostText = fixture.routes.find(route => route.host === 'creative-harness-lost-response.invalid' && route.method === 'POST' && route.path === '/v1/responses')
  assert(lostText, 'The mounted unknown text case needs its existing synthetic response-loss route')
  lostText.delayMs = 10000
  const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json')), sharp = appRequire('sharp')
  const uniqueImage = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#735b83' } }).composite([{ input: Buffer.from(`<svg width="1024" height="1024"><text x="60" y="540" font-size="68" fill="#ffffff">Scoped ${token}</text></svg>`) }]).png().toBuffer()
  const imagePrompt = 'UX_OUTCOME_SUCCESS_' + token, lostTextPrompt = 'UX missing final response; retain one real original run only. ' + token
  // A unique original avoids touching shared prior media when testing a missing
  // file. The original is moved into task tmp and restored in finally.
  fixture.routes.unshift(...delayed, ...outcomeRunning, ...observations, { host: 'creative-harness-media.invalid', method: 'POST', path: '/v1/images/generations', bodyMatch: { prompt: imagePrompt }, json: { data: [{ b64_json: uniqueImage.toString('base64') }] } })
  fs.writeFileSync(file, JSON.stringify(fixture, null, 2))
  const prepared = { status: 'Passed', token, file, backup, imagePrompt, lostTextPrompt, uniqueImageSha256: hash(uniqueImage), delayedTaskId: first.json.id, failedTaskId: second.json.id, runningPolls: delayed.length,
    outcomeRunningPolls: outcomeRunning.length, outcomeMinimumRunningDelayMs: outcomeRunning.reduce((total, route) => total + route.delayMs, 0), lostTextDelayMs: lostText.delayMs,
    bindingConflict: { requestIndex: 3, providerTaskId: first.json.id, intentional: true, requires: 'Run controls success, then outcomes explicit failure, then a new explicit conflict input in a new session.' },
    boundary: 'Task-owned provider-chain JSON only; actual App execution remains Unrun until caller relaunches the existing isolated profile. Restore fixture-mode flags; no production changes.' }
  t.scopedMedia = prepared
  fs.writeFileSync(path.join(t.output, 'scoped-media-prepared.json'), JSON.stringify(prepared, null, 2))
  return prepared
}

/** Compatibility upgrade for an already-prepared task fixture, while App is
 * closed. It preserves the original token, exact backup and all task identities. */
function ensureOutcomeDelay(t) {
  assert(t.scopedMedia && t.scopedMedia.file === t.media.fixtureFile)
  assert(inside(path.join(root, 'tmp/creative-runtime'), t.scopedMedia.file))
  const fixture = JSON.parse(fs.readFileSync(t.scopedMedia.file, 'utf8'))
  const route = fixture.routes.find(route => route.host === 'ark.cn-beijing.volces.com' && route.method === 'GET' && route.path === '/api/v3/contents/generations/tasks/' + t.scopedMedia.failedTaskId && route.requestIndex === undefined)
  assert(route?.json?.status === 'failed' && route.json.id === t.scopedMedia.failedTaskId)
  route.delayMs = 10000
  fs.writeFileSync(t.scopedMedia.file, JSON.stringify(fixture, null, 2))
  t.scopedMedia.mountedFailureDelayMs = route.delayMs
  fs.writeFileSync(path.join(t.output, 'scoped-media-prepared.json'), JSON.stringify(t.scopedMedia, null, 2))
  return { status: 'Passed', token: t.scopedMedia.token, backup: t.scopedMedia.backup, failedTaskId: t.scopedMedia.failedTaskId, delayMs: route.delayMs, actualAppExecution: 'Unrun' }
}

function* action(name, args = {}) {
  const receipt = (yield [{ name, args }])?.[0]
  assert(receipt && !receipt.error && !receipt.isError && !receipt.result?.error, 'Actual native tool rejected: ' + name + ':' + JSON.stringify(receipt))
  return receipt
}
function* nativeRead(name, args = {}) { return value(yield* action(name, args)) }
function runIdentity(receipt) { const result = value(receipt); return result.run?.id ?? result.runId ?? result.id ?? receipt.artifacts?.find(ref => ref.kind === 'generation_run')?.id }

async function* makeCanvas(t, facts, kinds, title, overrides = {}, options = {}) {
  const task = yield* nativeRead('project_create_task', { kind: 'canvas', title })
  let graph = yield* nativeRead('canvas_read', { workflowId: task.workflowId })
  const nodes = kinds.map((kind, i) => ({ id: 'scoped-' + kind, type: kind + '_generation', position: { x: 60 + i * 420, y: 80 }, data: { ...t.configuration.canvasNodeData[kind], label: title + ' ' + kind, ...overrides[kind] } }))
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes }] })
  graph = yield* nativeRead('canvas_read', { workflowId: graph.id })
  Object.assign(facts, { workspaceItemId: task.workspaceItemId, workflowId: graph.id, nodeIds: Object.fromEntries(kinds.map(kind => [kind, graph.nodes.find(node => node.data.label === title + ' ' + kind)?.id])), runs: {} })
  assert(kinds.every(kind => facts.nodeIds[kind]))
  for (const kind of kinds) {
    graph = yield* nativeRead('canvas_read', { workflowId: graph.id })
    const input = { workflowId: graph.id, nodeId: facts.nodeIds[kind], expectedWorkflowRevision: graph.revision }
    const preflight = yield* nativeRead('canvas_preflight', input); assert(preflight.ok, JSON.stringify(preflight.diagnostics))
    const receipt = yield* action('canvas_generate', input), runId = runIdentity(receipt)
    assert(runId, 'Native media admission needs a real run identity')
    facts.runs[kind] = { runId, operationId: receipt.operationId, admissionPhase: receipt.phase ?? receipt.state }
    if (options.completeBeforeNext?.includes(kind)) {
      const completed = await waitFor(async () => {
        const native = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.workflowId }), run = native.runs.find(item => item.id === runId)
        assert(run && !['failed', 'cancelled', 'interrupted', 'submission_unknown'].includes(run.status), 'The prerequisite media must actually succeed before the next admission')
        return run.status === 'succeeded' && run
      }, 'production prerequisite ' + kind + ' completes before later media admission', 60000)
      const deadline = Date.now() + 15000
      let budget
      do {
        const status = yield* nativeRead('harness_work')
        budget = status.snapshot?.budgets?.media
        assert(budget && Array.isArray(budget.reservations), 'Read the actual runtime scheduler reservation budget')
        assert.equal(budget.reservationCount, budget.reservations.length, 'The admission barrier needs the complete active reservation list')
        if (!budget.reservations.includes(receipt.operationId)) break
        assert(Date.now() < deadline, 'The completed prerequisite must settle its actual scheduler reservation')
        await new Promise(resolve => setTimeout(resolve, 100))
      } while (true)
      ;(facts.admissionBarriers ??= []).push({ kind, runId, operationId: receipt.operationId, nativeStatus: completed.status, reservationSettled: true, budget })
    }
  }
}
async function* primary(t, facts, workerMarker) {
  yield* makeCanvas(t, facts, ['video', 'text'], 'UX 范围隔离 ' + t.scopedMedia.token)
  const delegated = yield* action('harness_delegate', { role: 'scope_observer', objective: workerMarker + ' Read the real Canvas and update its editable text after explicit human continuation. Never submit media.', dependsOn: [], targetRefs: [facts.workflowId] })
  facts.workItemId = delegated.workItemId ?? value(delegated).workItemId; assert(facts.workItemId)
}
function* worker(facts, token) {
  const graph = yield* nativeRead('canvas_read', { workflowId: facts.workflowId })
  const node = graph.nodes.find(node => node.id === facts.nodeIds.text); assert(node)
  yield* action('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'edit_text_document', nodeId: node.id, documentText: '人工明确继续后的范围内交付 ' + token }] })
  const current = yield* nativeRead('canvas_read', { workflowId: graph.id })
  assert.equal(current.nodes.find(item => item.id === node.id)?.data.documentText, '人工明确继续后的范围内交付 ' + token)
  facts.workerFinalRevision = current.revision
}
async function* outcomes(t, facts) {
  yield* makeCanvas(t, facts, ['image', 'video', 'text'], 'UX 异常成果 ' + t.scopedMedia.token, {
    image: { prompt: t.scopedMedia.imagePrompt },
    text: { modelConfigId: t.configuration.lostResponseTextModelId, prompt: t.scopedMedia.lostTextPrompt, generationPrompt: t.scopedMedia.lostTextPrompt },
  }, { completeBeforeNext: ['image'] })
}
async function* bindingConflict(t, facts) {
  yield* makeCanvas(t, facts, ['video'], 'UX 绑定冲突 ' + t.scopedMedia.token, {
    video: { prompt: 'UX_BINDING_CONFLICT_' + t.scopedMedia.token },
  })
}

async function context(t) {
  const p = t.s.page, priorIdentity = { ...t.report.identity }, suffix = t.scopedMedia.token
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  if (t.report.scopedMedia && t.report.scopedMedia.token !== suffix) {
    const prior = t.report.scopedMedia, bytes = JSON.stringify(prior, null, 2), evidence = path.join(t.output, 'scoped-media-token-' + prior.token + '-' + hash(bytes).slice(0, 12) + '.json')
    if (fs.existsSync(evidence)) assert.equal(fs.readFileSync(evidence, 'utf8'), bytes)
    else fs.writeFileSync(evidence, bytes, { flag: 'wx' })
    ;(t.report.scopedMediaHistory ??= []).push({ token: prior.token, status: prior.status, evidence })
    delete t.report.scopedMedia
  }
  const facts = t.report.scopedMedia ??= { status: 'Unrun', token: suffix, controls: {}, outcomes: {}, trace: [], boundary: 'Actual packaged App + official OpenCode + production Main/preload/SQLite. Local scripted model choices and deny-by-default synthetic media transport; no paid provider or OAuth. Public API controls are explicitly distinguished from UI actions.' }
  const originalSelector = t.ux.selectCalls, gates = { A: gate('A'), B: gate('B'), C: gate('C'), worker: gate('worker') }
  facts.bindingConflict ??= {}
  const markers = Object.fromEntries(['A', 'B', 'C', 'worker', 'outcomes', 'conflict'].map(key => [key, 'UX_SCOPED_' + key.toUpperCase() + '_' + suffix]))
  const snapshot = () => t.s.snapshot(), session = async id => (await snapshot()).sessions.find(item => item.id === id), work = async () => (await snapshot()).work.find(item => item.id === facts.controls.workItemId)
  const ready = id => t.api({ type: 'readiness', sessionId: id }).then(response => response.result)
  const showSidebar = async () => {
    const menu = button(p.locator('.creative-sidebar-heading'), /^(项目栏菜单|Projects menu)$/u); await menu.waitFor({ state: 'attached' })
    if (!await menu.isVisible()) { const toggle = button(p.locator('.creative-header'), /^(项目与会话|Projects and chats)$/u); if (await toggle.isVisible()) await t.s.click(toggle, 'open actual project drawer') }
    await menu.waitFor({ state: 'visible' }); return p.locator('.creative-tree')
  }
  const assistant = async () => { await t.s.click(button(p.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u), 'open assistant for scoped media acceptance'); await p.getByTestId('creative-assistant').waitFor(); await p.waitForFunction(() => !document.querySelector('.view-stage')?.inert) }
  const select = async id => {
    await p.keyboard.press('Escape'); await assistant(); const current = await session(id); assert(current)
    const panel = await showSidebar(), project = panel.locator(`[data-testid="creative-project-row"][data-project-id="${current.projectId}"]`)
    await panel.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true }).fill('')
    await project.waitFor(); if (await project.getAttribute('aria-pressed') !== 'true') await t.s.click(project, 'expand exact scoped project')
    await t.s.click(panel.locator(`[data-session-id="${id}"]`), 'select exact scoped chat')
    await waitFor(() => p.getByTestId('creative-composer').getAttribute('data-session-id').then(value => value === id), 'selected scoped chat')
  }
  const choose = async id => {
    await t.s.click(button(p.getByTestId('creative-composer'), /^(会话模型|Chat model)$/u), 'choose fixture-agent only for this acceptance chat')
    await t.s.click(p.locator('[role="option"][data-value="fixture-agent"]'), 'select actual local fixture model identity'); await p.keyboard.press('Escape')
    await waitFor(async () => (await session(id)).value.modelId === 'fixture-agent', 'exact local model durably selected')
    const r = await ready(id); assert.equal(r.effectiveModel.modelConfigId, 'fixture-agent'); assert(r.canSubmit, 'Run the already-authorized actual fixture-agent probe first if its evidence is missing')
  }
  const newSession = async () => {
    const before = new Set((await snapshot()).sessions.map(item => item.id))
    await t.s.click(button(p.locator('.creative-header'), /^(新会话|New chat)$/u), 'create another independent scoped chat')
    const made = await waitFor(async () => (await snapshot()).sessions.find(item => !before.has(item.id) && item.projectId === facts.projectId && item.value.role === 'primary'), 'created independent scoped chat')
    await select(made.id); await choose(made.id); return made
  }
  const send = async (id, text) => {
    await select(id); await p.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(text)
    await t.s.click(button(p.getByTestId('creative-composer'), /^(发送|Send)$/u), 'send scoped input through official runtime')
    return waitFor(async () => (await session(id)).value.messages.find(message => message.role === 'user' && message.text === text)?.turnId, 'durable scoped input operation')
  }
  const project = async () => {
    if (facts.projectId) { const existing = (await snapshot()).projects.find(item => item.id === facts.projectId); assert(existing); return existing }
    await assistant(); const panel = await showSidebar(); await t.s.click(button(panel, /^(新建项目|New project)$/u), 'create isolated project for pause-all scope')
    const title = 'UX 范围和成果验收 ' + suffix; await panel.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(title)
    await t.s.click(button(panel, /^(建立项目|Create project)$/u), 'save real isolated scope project')
    const made = await waitFor(async () => (await snapshot()).projects.find(item => item.value.title === title), 'new scope project')
    facts.projectId = made.id; facts.title = title; t.save(); return made
  }
  t.ux.selectCalls = createScopedModelRouter({ markers, gates,
    createIterator: kind => kind === 'B' ? primary(t, facts.controls, markers.worker) : kind === 'worker' ? worker(facts.controls, suffix) : kind === 'conflict' ? bindingConflict(t, facts.bindingConflict) : outcomes(t, facts.outcomes),
    readReplies: creativeScenarioReplies,
    onReceipt: (kind, item, receipt) => facts.trace.push({ kind, tool: item.function.name, callId: item.id, operationId: receipt.operationId, phase: receipt.phase ?? receipt.state, result: value(receipt) }),
    save: () => t.save(), fallback: request => originalSelector.call(t.ux, request),
  })
  return { p, facts, gates, markers, snapshot, session, work, ready, select, choose, newSession, send, project,
    close: async () => { Object.values(gates).forEach(g => g.release()); t.ux.selectCalls = originalSelector; t.report.identity = priorIdentity; await select(priorIdentity.sessionId).catch(error => { facts.restoreError = String(error) }); t.save(); fs.writeFileSync(path.join(t.output, 'scoped-media-production-state.json'), JSON.stringify(facts, null, 2)) } }
}

async function runControls(t) {
  assert(t.scopedMedia, 'Call prepare(t) while App is closed; caller relaunches fixture mode first')
  const c = await context(t), { p, facts, gates, markers } = c
  try {
    await c.project(); const first = (await c.snapshot()).sessions.find(item => item.projectId === facts.projectId && item.value.role === 'primary'); assert(first)
    await c.select(first.id); await c.choose(first.id); facts.controls.sessionA = first.id
    await t.check('C04-real-UI-stop-A-B-worker-and-native-media-remain-in-flight', async () => {
      facts.controls.turnA = await c.send(first.id, markers.A + ' Hold A independently.'); await waitFor(() => gates.A.entered, 'A actual local model request held')
      const b = await c.newSession(); facts.controls.sessionB = b.id
      facts.controls.turnB = await c.send(b.id, markers.B + ' Create one media task and one scoped worker; keep both independent of A.')
      await waitFor(() => facts.controls.workItemId && gates.worker.entered && gates.B.entered, 'B primary plus native worker and media admitted', 90000)
      const generation = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId }), media = generation.runs.find(run => run.id === facts.controls.runs.video.runId)
      assert(media && activeMedia.has(media.status), 'B video must actually remain in flight at A stop: ' + media?.status)
      const bBefore = stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnB), workerBefore = await c.work(); assert.equal(bBefore.phase, 'running'); assert.equal(workerBefore.value.state, 'running')
      await c.select(first.id); await t.s.click(button(p.getByTestId('creative-composer'), /^(停止此会话|Stop this chat)$/u), 'stop only A with actual UI control')
      await waitFor(() => stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnA)?.phase === 'cancelled', 'A cancellation receipt'); gates.A.release()
      const bAfter = stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnB), workerAfter = await c.work(), after = (await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId })).runs.find(run => run.id === media.id)
      assert.equal(bAfter.phase, 'running'); assert.equal(bAfter.runtimeSessionId, bBefore.runtimeSessionId); assert.equal(bAfter.modelConfigId, bBefore.modelConfigId)
      assert.equal(workerAfter.value.state, 'running'); assert.equal(workerAfter.value.runtimeSessionId, workerBefore.value.runtimeSessionId); assert(activeMedia.has(after.status)); assert.equal(after.id, media.id)
      assert.notEqual((await c.session(b.id)).value.paused, true); assert.equal((await c.ready(first.id)).run.state, 'paused')
      facts.controls.stopIsolation = { before: { b: bBefore, worker: workerBefore, media }, after: { b: bAfter, worker: workerAfter, media: after }, stoppedAOnly: true }
      await c.select(b.id); await t.capture('scoped-01-A-stopped-B-worker-media-survive'); return facts.controls.stopIsolation
    })
    await t.check('C05-real-object-takeover-and-project-pause-all-durable-scope', async () => {
      const bId = facts.controls.sessionB, beforeB = stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnB)
      await c.select(bId); const card = p.locator('.creative-work-item').filter({ hasText: markers.worker }); await card.waitFor()
      await t.s.click(button(card, /^(人工接管|Take over)$/u), 'take over the actual worker target with UI')
      await waitFor(async () => (await c.work()).value.state === 'waiting_user', 'target worker stops for human takeover')
      let state = await c.snapshot(); assert(leases(t, facts.projectId).some(lease => lease.value.targetId === facts.controls.workflowId && lease.value.active))
      assert.equal(stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnB).phase, 'running', 'Object takeover cannot stop the primary chat')
      const release = await t.api({ type: 'control', operationId: randomUUID(), projectId: facts.projectId, sessionId: bId, workItemId: facts.controls.workItemId, scope: 'object', targetId: facts.controls.workflowId, action: 'release' })
      await waitFor(async () => (await c.work()).value.state === 'running', 'explicit Main object release resumes matching worker only')
      const extra = await c.newSession(); facts.controls.sessionC = extra.id; facts.controls.turnC = await c.send(extra.id, markers.C + ' Hold second active chat for pause-all.'); await waitFor(() => gates.C.entered, 'C active model request')
      await c.select(bId); const tree = p.locator('.creative-tree'); const row = tree.locator(`[data-project-id="${facts.projectId}"]`).locator('..')
      await t.s.click(row.getByRole('button', { name: new RegExp('^' + facts.title + ' · (项目菜单|Project menu)$', 'u'), exact: true }), 'open exact project menu')
      await t.s.click(p.getByRole('menuitem', { name: /^(暂停项目全部工作|Pause all project work)$/u, exact: true }), 'pause every primary and worker in this isolated project')
      await waitFor(async () => { const all = await c.snapshot(); return [facts.controls.sessionA, bId, extra.id].every(id => all.sessions.find(s => s.id === id)?.value.paused === true) && all.work.find(w => w.id === facts.controls.workItemId)?.value.state === 'paused' }, 'project pause persisted for A/B/C and B worker')
      state = await c.snapshot(); const paused = { sessions: state.sessions.filter(s => s.projectId === facts.projectId && s.value.role === 'primary'), worker: await c.work(), operations: stored(t, facts.projectId).operations }
      for (const id of [bId, extra.id]) { await c.select(id); await waitFor(async () => await p.getByTestId('creative-composer').getAttribute('data-run-state') === 'paused', 'actual paused composer for ' + id); assert(await button(p.getByTestId('creative-composer'), /^(继续此会话|Continue chat)$/u).isVisible()) }
      gates.B.release(); gates.C.release(); gates.worker.release()
      const resumed = await t.api({ type: 'control', operationId: randomUUID(), projectId: facts.projectId, scope: 'project', action: 'resume' })
      await waitFor(async () => (await c.work()).value.state === 'succeeded', 'worker delivers real Canvas content after explicit project resume', 90000)
      state = await c.snapshot(); assert(state.sessions.filter(s => s.projectId === facts.projectId && s.value.role === 'primary').every(s => !s.value.paused))
      assert.equal((await c.work()).value.runtimeSessionId, paused.worker.value.runtimeSessionId, 'Continuation uses the original worker runtime session')
      assert((await c.work()).value.deliveries.length > 0)
      assert.equal(stored(t, facts.projectId).operations.find(op => op.id === facts.controls.turnB).runtimeSessionId, beforeB.runtimeSessionId)
      const complete = await waitFor(async () => { const native = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId }); const run = native.runs.find(run => run.id === facts.controls.runs.video.runId); return run?.status === 'succeeded' && { native, run } }, 'native media finishes independently after scoped model pauses', 150000)
      const originals = []; for (const artifact of complete.native.artifacts.filter(a => complete.run.artifactIds.includes(a.id))) originals.push(await proveArtifact(t, artifact, complete.run)); assert(originals.length)
      facts.controls.pauseScope = { objectTakeoverViaUI: true, objectReleaseViaPublicMain: release.result, projectPauseViaUI: true, paused, projectResumeViaPublicMain: resumed.result, workerAfter: await c.work(), originals }
      await c.select(bId); await t.capture('scoped-02-project-pause-and-worker-continued'); return facts.controls.pauseScope
    })
    facts.controls.status = 'Passed'; t.save(); return facts.controls
  } catch (error) { facts.controls.status = 'Failed'; facts.controls.error = String(error.stack || error); throw error }
  finally { await c.close() }
}

async function runOutcomes(t) {
  assert(t.scopedMedia, 'Prepare fixture routes before caller fixture-mode restart')
  assert(t.report.scopedMedia?.controls?.runs?.video?.runId, 'First admit the controls video so the next actual native video owns the explicit failure route')
  const c = await context(t), { p, facts, markers } = c; let moved
  try {
    await c.project(); await c.select(facts.controls.sessionB ?? (await c.snapshot()).sessions.find(s => s.projectId === facts.projectId && s.value.role === 'primary').id)
    const own = await c.newSession(); facts.outcomes.sessionId = own.id
    await t.check('E10-actual-native-partial-failure-unknown-and-card-presentation', async () => {
      facts.outcomes.turnId = await c.send(own.id, markers.outcomes + ' Accept local image/video/text and report only authoritative states.')
      await waitFor(() => Object.keys(facts.outcomes.runs ?? {}).length === 3, 'all three actual media admissions', 90000)
      const handles = {}, mounted = []
      // Observe real, still-processing cards before native terminal states. No
      // session switch or React key change is allowed during this transition.
      for (const kind of ['video', 'text']) {
        const runId = facts.outcomes.runs[kind].runId, card = p.locator(`.creative-artifact-card[data-object-id="${runId}"]`).first()
        await card.waitFor(); await card.scrollIntoViewIfNeeded()
        await waitFor(async () => await card.getAttribute('data-artifact-state') === 'processing', 'same-mounted ' + kind + ' starts processing', 6000)
        handles[kind] = await card.elementHandle(); assert(handles[kind]); mounted.push({ kind, runId, initialState: 'processing' })
      }
      await p.locator(`.creative-artifact-card[data-object-id="${facts.outcomes.runs.video.runId}"]`).first().scrollIntoViewIfNeeded()
      facts.outcomes.mountedCards = mounted; await t.capture('scoped-03a-same-mounted-cards-processing')
      const final = await waitFor(async () => {
        const native = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.outcomes.workflowId }), selected = Object.fromEntries(Object.entries(facts.outcomes.runs).map(([kind, item]) => [kind, native.runs.find(r => r.id === item.runId)]))
        return selected.image?.status === 'succeeded' && selected.video?.status === 'failed' && ['submission_unknown', 'interrupted'].includes(selected.text?.status) && { native, selected }
      }, 'success/failure/unknown are independent production run states', 90000)
      assert(final.selected.image.artifactIds.length > 0); assert.equal(final.selected.video.artifactIds.length, 0); assert.equal(final.selected.text.artifactIds.length, 0)
      const refs = Object.values(facts.outcomes.runs).map(item => ({ kind: 'generation_run', id: item.runId })), cards = (await t.api({ type: 'artifactPresentation', projectId: facts.projectId, refs })).result
      const expected = { image: 'available', video: 'unavailable', text: 'outcome_unknown' }
      for (const [kind, item] of Object.entries(facts.outcomes.runs)) assert.equal(cards.find(card => card.ref.id === item.runId)?.state, expected[kind])
      for (const [kind, item] of Object.entries(facts.outcomes.runs)) {
        const card = p.locator(`.creative-artifact-card[data-object-id="${item.runId}"]`).first(); await card.waitFor(); await card.scrollIntoViewIfNeeded()
        await waitFor(async () => await card.getAttribute('data-artifact-state') === expected[kind], 'same-mounted ' + kind + ' terminal result card state', 10000)
        assert.equal(await card.locator('video,img,audio').count(), kind === 'image' ? 1 : 0)
        if (handles[kind]) { assert(await handles[kind].evaluate((element, id) => element.isConnected && element === document.querySelector(`.creative-artifact-card[data-object-id="${id}"]`), item.runId), 'The native terminal transition cannot be claimed after card remount'); mounted.find(row => row.kind === kind).finalState = expected[kind]; mounted.find(row => row.kind === kind).sameNode = true; await handles[kind].dispose() }
      }
      const artifact = final.native.artifacts.find(a => final.selected.image.artifactIds.includes(a.id)); assert(artifact)
      facts.outcomes.original = await proveArtifact(t, artifact, final.selected.image); facts.outcomes.originalArtifact = artifact
      facts.outcomes.states = final.selected; facts.outcomes.cards = cards
      const requests = fs.readFileSync(t.media.requestLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line)), lost = requests.filter(r => r.host === 'creative-harness-lost-response.invalid' && r.method === 'POST')
      // The original fixture may have earlier response-loss evidence; bind this
      // unique prompt rather than assuming a fresh log or resetting counters.
      const submitted = lost.filter(r => JSON.stringify(r.nativeBody).includes(t.scopedMedia.lostTextPrompt))
      assert.equal(submitted.length, 1, 'Unknown native input is submitted exactly once')
      facts.outcomes.unknownSubmissions = submitted; await t.capture('scoped-03-partial-failure-and-unknown-original-cards')
      return { states: final.selected, cards, original: facts.outcomes.original, nativeUnknownSubmittedOnce: submitted.length, toolAdmissionDidNotBecomeFalseCompletion: true, sameMountedTransitions: mounted }
    })
    await t.check('E10-missing-new-unshared-original-card-remains-locatable-and-restores', async () => {
      const artifact = facts.outcomes.originalArtifact; assert.equal(artifact.locator.kind, 'controlled_local')
      const content = /^hoodmagic-image:\/\/generation-content\/([a-f0-9]{64})$/u.exec(artifact.locator.url)?.[1]; assert(content, 'Only newly generated controlled image input is moved')
      assert.equal(content, t.scopedMedia.uniqueImageSha256)
      const directory = path.join(t.media.profile, 'video-tool/generation-v2/image-inputs'), candidates = fs.readdirSync(directory).filter(name => name === content + '.png'); assert.equal(candidates.length, 1)
      const original = path.join(directory, candidates[0]), temporary = path.join(t.media.temporary, 'temporarily-missing-' + t.scopedMedia.token + '.png')
      assert(inside(t.media.profile, original) && inside(path.join(root, 'tmp/creative-runtime'), temporary)); assert.equal(hash(fs.readFileSync(original)), content); assert(!fs.existsSync(temporary))
      const snapshot = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.outcomes.workflowId })
      assert.equal(snapshot.artifacts.filter(a => a.contentIdentity === artifact.contentIdentity).length, 1, 'This scenario owns one unique original, not a shared fixture image')
      const runId = facts.outcomes.runs.image.runId, ui = p.locator(`.creative-artifact-card[data-object-id="${runId}"]`).first()
      await ui.scrollIntoViewIfNeeded(); await waitFor(async () => await ui.getAttribute('data-artifact-state') === 'available', 'same-mounted original before file move')
      const mounted = await ui.elementHandle(); assert(mounted)
      fs.renameSync(original, temporary); moved = { original, temporary, sha256: content }
      const ref = { kind: 'generation_run', id: runId }, card = (await t.api({ type: 'artifactPresentation', projectId: facts.projectId, refs: [ref] })).result[0]
      assert.equal(card.state, 'unavailable'); assert.equal(card.reasonCode, 'original_missing'); assert.equal(card.openable, true)
      await p.evaluate(() => window.dispatchEvent(new Event('focus')))
      await waitFor(async () => await ui.getAttribute('data-artifact-state') === 'unavailable', 'same-mounted missing-original card revalidates on browser focus')
      assert(await mounted.evaluate(element => element.isConnected), 'Missing-original update remounted its card')
      assert.equal(await ui.locator('img,video,audio').count(), 0); assert(await button(ui, /^(打开编辑|Open to edit)$/u).isEnabled())
      await ui.locator('summary').filter({ hasText: /查看原因|View reason/u }).click(); assert.match(await ui.innerText(), /原件缺失|original is missing/u)
      await t.capture('scoped-04-missing-original-real-card')
      fs.renameSync(temporary, original); moved = undefined; assert.equal(hash(fs.readFileSync(original)), content)
      const restored = await probeOriginal(t, artifact.locator.url); assert.equal(restored.sha256, content)
      const projected = (await t.api({ type: 'artifactPresentation', projectId: facts.projectId, refs: [ref] })).result[0]; assert.equal(projected.state, 'available')
      await p.evaluate(() => window.dispatchEvent(new Event('focus')))
      await waitFor(async () => await ui.getAttribute('data-artifact-state') === 'available', 'same-mounted restored original revalidates on browser focus')
      assert(await mounted.evaluate(element => element.isConnected), 'Restored-original update remounted its card'); await mounted.dispose()
      // Check unavailable-source location separately from original readability.
      fs.renameSync(original, temporary); moved = { original, temporary, sha256: content }
      await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await waitFor(async () => await ui.getAttribute('data-artifact-state') === 'unavailable', 'source-location check still has a genuinely missing original')
      await t.s.click(button(ui, /^(打开编辑|Open to edit)$/u), 'locate the actual native source despite unavailable original')
      await p.locator(`.react-flow__node[data-id="${facts.outcomes.nodeIds.image}"]`).waitFor(); await t.capture('scoped-05-missing-original-native-source-located')
      fs.renameSync(temporary, original); moved = undefined; assert.equal(hash(fs.readFileSync(original)), content)
      facts.outcomes.missingOriginal = { beforeSha256: content, card, originalMovedToTaskTmpOnly: true, nativeSourceLocated: true, restored, restoredCard: projected, sameMountedMissingAndRestored: true, revalidationTrigger: 'Browser focus event dispatched to existing actual App; production Main rereads the real original' }
      return facts.outcomes.missingOriginal
    })
    facts.outcomes.status = 'Passed'; facts.status = facts.controls.status === 'Failed' ? 'Failed' : facts.controls.status === 'Passed' ? 'Passed' : 'Unrun'; return facts.outcomes
  } catch (error) { facts.outcomes.status = 'Failed'; facts.outcomes.error = String(error.stack || error); throw error }
  finally { try { if (moved) { assert(!fs.existsSync(moved.original), 'Do not overwrite a concurrently restored original'); fs.renameSync(moved.temporary, moved.original); assert.equal(hash(fs.readFileSync(moved.original)), moved.sha256) } } finally { await c.close() } }
}

const isVideoPost = row => row.host === 'ark.cn-beijing.volces.com' && row.method === 'POST' && row.path === '/api/v3/contents/generations/tasks'
function observeConflictRequestLog(rows, token) {
  const prompt = 'UX_BINDING_CONFLICT_' + token
  const matches = rows.flatMap((row, index) => isVideoPost(row) && row.nativeBody?.content?.some(item => item.type === 'text' && item.text === prompt) ? [index] : [])
  assert.equal(matches.length, 1, 'The exact conflict prompt must have one original POST in the retained log')
  const submissionIndex = matches[0], submission = rows[submissionIndex]
  assert.equal(submission.requestIndex, 3, 'Observe the existing third POST; never submit a replacement fourth request')
  const bootStart = rows.slice(0, submissionIndex).findLastIndex(row => isVideoPost(row) && row.requestIndex === 1)
  assert(bootStart >= 0, 'Retain the first video request of the original fixture-mode launch')
  assert.deepEqual(rows.slice(bootStart, submissionIndex).filter(isVideoPost).map(row => row.requestIndex), [1, 2], 'The original launch must contain both preceding video requests')
  const delta = rows.slice(submissionIndex), posts = delta.filter(isVideoPost)
  assert.equal(posts.length, 1, 'No video POST may follow the original conflict submission')
  const taskGets = delta.filter(row => row.host === 'ark.cn-beijing.volces.com' && row.method === 'GET' && row.path.startsWith('/api/v3/contents/generations/tasks/'))
  assert.equal(taskGets.length, 0, 'The conflicting run cannot poll or inherit the original task')
  return { prompt, submissionIndex, bootStart, prefixSha256: hash(JSON.stringify(rows.slice(0, submissionIndex))), submissionSha256: hash(JSON.stringify(submission)), newPostCount: posts.length, newTaskGetCount: taskGets.length }
}
function bindingState(t, facts, runId) {
  const db = new DatabaseSync(stored(t, facts.projectId).database, { readOnly: true })
  try {
    const row = db.prepare('SELECT id,status,error_json FROM generation_runs WHERE id=?').get(runId)
    return JSON.parse(JSON.stringify({ run: row && { id: row.id, status: row.status, ...(row.error_json ? { error: JSON.parse(row.error_json) } : {}) }, binding: db.prepare('SELECT * FROM provider_bindings WHERE run_id=?').get(runId), routing: db.prepare('SELECT run_id FROM provider_task_routing_snapshots WHERE run_id=?').get(runId), owners: db.prepare('SELECT * FROM provider_bindings WHERE provider_task_id=?').all(t.scopedMedia.delayedTaskId) }))
  } finally { db.close() }
}

async function runBindingConflict(t) {
  assert(t.scopedMedia?.bindingConflict?.intentional, 'Call the updated prepare while App is closed, then relaunch before any scoped execution')
  assert(t.report.scopedMedia?.controls?.runs?.video?.runId && t.report.scopedMedia?.controls?.workflowId, 'First admit the original controls video; its actual success, binding ownership and originals are verified before this new input')
  assert.equal(t.report.scopedMedia?.outcomes?.status, 'Passed', 'Then finish the second video as an explicit provider failure')
  const c = await context(t), { p, facts, markers } = c
  const requestLog = () => fs.readFileSync(t.media.requestLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
  const durable = runId => bindingState(t, facts, runId)
  try {
    await t.check('E10-packaged-accepted-provider-binding-conflict-becomes-unknown-without-replay', async () => {
      const originalId = facts.controls.runs.video.runId
      const before = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId }), originalRun = before.runs.find(run => run.id === originalId)
      assert.equal(originalRun?.status, 'succeeded')
      const originalArtifacts = before.artifacts.filter(artifact => originalRun.artifactIds.includes(artifact.id)), originalsBefore = []
      for (const artifact of originalArtifacts) originalsBefore.push(await proveArtifact(t, artifact, originalRun))
      assert(originalsBefore.length)
      const ownerBefore = durable(originalId); assert.equal(ownerBefore.binding?.provider_task_id, t.scopedMedia.delayedTaskId); assert.equal(ownerBefore.owners.length, 1)
      assert.equal(ownerBefore.run?.status, 'succeeded'); assert.equal(ownerBefore.owners[0].run_id, originalId)
      facts.bindingConflict.prerequisites = { status: 'Passed', controlsStatus: facts.controls.status ?? 'Unrun', originalRunId: originalId, originalStatus: originalRun.status, bindingOwner: ownerBefore, originals: originalsBefore, boundary: 'Independent media prerequisite; a failed worker/control case is retained and is not promoted to Passed.' }; t.save()
      const logsBefore = requestLog(), postsBefore = logsBefore.filter(isVideoPost), currentBoot = postsBefore.slice(postsBefore.findLastIndex(row => row.requestIndex === 1))
      assert.deepEqual(currentBoot.map(row => row.requestIndex), [1, 2], 'This new explicit input must be the third video request of this fixture-mode launch')
      facts.bindingConflict.submissionBaseline = { logLength: logsBefore.length, prefixSha256: hash(JSON.stringify(logsBefore)) }; t.save()
      await c.select(facts.controls.sessionB); const own = await c.newSession(); facts.bindingConflict.sessionId = own.id
      facts.bindingConflict.turnId = await c.send(own.id, markers.conflict + ' Submit one new local video in a new Canvas; retain an unknown binding result without retrying.')
      await waitFor(() => facts.bindingConflict.runs?.video?.runId, 'new conflict native video admitted once', 90000)
      const runId = facts.bindingConflict.runs.video.runId; assert.notEqual(runId, originalId)
      const unknown = await waitFor(async () => {
        const native = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.bindingConflict.workflowId }), run = native.runs.find(item => item.id === runId)
        return run?.status === 'submission_unknown' && { native, run }
      }, 'production accepted binding conflict reaches durable unknown', 30000)
      assert.equal(unknown.run.error?.code, 'provider_binding_conflict'); assert.equal(unknown.run.error?.retryable, false)
      assert.equal(unknown.run.providerBinding, undefined); assert.equal(unknown.run.artifactIds.length, 0)
      const saved = durable(runId); assert.equal(saved.run.status, 'submission_unknown'); assert.equal(saved.run.error?.retryable, false)
      assert.equal(saved.binding, undefined); assert.equal(saved.routing, undefined); assert.deepEqual(saved.owners, ownerBefore.owners)
      const projected = (await t.api({ type: 'artifactPresentation', projectId: facts.projectId, refs: [{ kind: 'generation_run', id: runId }] })).result[0]
      assert.equal(projected.state, 'outcome_unknown')
      const card = p.locator(`.creative-artifact-card[data-object-id="${runId}"]`).first(); await card.waitFor(); await card.scrollIntoViewIfNeeded()
      await waitFor(async () => await card.getAttribute('data-artifact-state') === 'outcome_unknown', 'actual conflict result card is outcome unknown', 10000)
      assert.equal(await card.locator('img,video,audio').count(), 0)
      await waitFor(() => stored(t, facts.projectId).operations.find(operation => operation.id === facts.bindingConflict.turnId)?.phase === 'completed', 'official runtime completes the new conflict input without resubmission', 60000)
      const observationStarted = Date.now(), observationWindowMs = 3500
      await waitFor(async () => {
        const fresh = durable(runId); assert.equal(fresh.run.status, 'submission_unknown'); assert.equal(fresh.run.error?.retryable, false); assert.deepEqual(fresh.owners, ownerBefore.owners)
        const delta = requestLog().slice(logsBefore.length), posts = delta.filter(isVideoPost)
        assert.equal(posts.length, 1, 'No automatic POST replay after accepted binding conflict')
        assert.equal(posts[0].requestIndex, 3); assert(JSON.stringify(posts[0].nativeBody).includes('UX_BINDING_CONFLICT_' + t.scopedMedia.token))
        assert.equal(delta.filter(row => row.host === 'ark.cn-beijing.volces.com' && row.method === 'GET' && row.path.startsWith('/api/v3/contents/generations/tasks/')).length, 0, 'The conflicting run must not poll or inherit the original task')
        return Date.now() - observationStarted >= observationWindowMs
      }, 'unknown remains stable with no automatic polling or submission', 12000)
      const after = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId }), originalAfter = after.runs.find(run => run.id === originalId)
      assert.deepEqual(originalAfter, originalRun)
      const originalsAfter = []; for (const artifact of originalArtifacts) originalsAfter.push(await proveArtifact(t, artifact, originalAfter))
      assert.deepEqual(originalsAfter, originalsBefore); assert.deepEqual(durable(originalId), ownerBefore)
      Object.assign(facts.bindingConflict, { status: 'Passed', originalRunId: originalId, originalBefore: ownerBefore, originalAfter: durable(originalId), originalsBefore, originalsAfter, unknown: unknown.run, durableUnknown: durable(runId), card: projected, noAutomaticReplay: { observationWindowMs, newPostCount: 1, newTaskGetCount: 0 }, independentNewInput: true })
      await t.capture('scoped-06-accepted-binding-conflict-unknown-original-preserved')
      t.save(); return facts.bindingConflict
    })
    return facts.bindingConflict
  } catch (error) { facts.bindingConflict.status = 'Failed'; facts.bindingConflict.error = String(error.stack || error); throw error }
  finally { await c.close() }
}

/** Read-only recovery of the exact already-submitted conflict; never calls context or sends input. */
async function verifyExistingBindingConflict(t) {
  const facts = t.report.scopedMedia, prior = facts?.bindingConflict
  assert(facts?.token === t.scopedMedia?.token && t.scopedMedia?.bindingConflict?.intentional, 'Use the same retained scoped token and fixture')
  assert(prior?.sessionId && prior.turnId && prior.workflowId && prior.runs?.video?.runId && prior.prerequisites?.status === 'Passed', 'The existing submission and original-owner prerequisites must already be saved')
  const preserved = JSON.stringify(prior), runId = prior.runs.video.runId, originalId = facts.controls.runs.video.runId
  const verification = { status: 'Unrun', token: facts.token, startedAt: new Date().toISOString(), sessionId: prior.sessionId, turnId: prior.turnId, workflowId: prior.workflowId, runId, preservedPriorStatus: prior.status ?? 'Unrun', boundary: 'Read-only existing identities, Main projections, SQLite and original bytes; no UI navigation, selector replacement, input/control request, provider submission or gate mutation.' }
  ;(facts.bindingConflictVerifications ??= []).push(verification); t.save()
  const requestLog = () => fs.readFileSync(t.media.requestLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
  const gates = () => {
    const db = new DatabaseSync(stored(t, facts.projectId).database, { readOnly: true })
    try { return db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=?').all(facts.projectId).map(row => ({ id: row.id, revision: row.revision, value: JSON.parse(row.value_json) })).filter(row => row.value.kind === 'effect_reconciliation_gate' && row.value.active && (row.value.level === 'project' || row.value.level === 'session' && row.value.targetId === prior.sessionId)) }
    finally { db.close() }
  }
  try {
    await t.check('E10-existing-provider-binding-conflict-readonly-no-replay-' + facts.token, async () => {
      const requestsBefore = await t.s.modelRequestCount(), logBefore = observeConflictRequestLog(requestLog(), facts.token)
      if (prior.submissionBaseline) assert.equal(logBefore.prefixSha256, prior.submissionBaseline.prefixSha256)
      const snapshot = await t.s.snapshot(), session = snapshot.sessions.find(row => row.id === prior.sessionId)
      assert.equal(session?.projectId, facts.projectId)
      const messages = session.value.messages.filter(message => message.role === 'user' && message.turnId === prior.turnId)
      assert.equal(messages.length, 1); assert(messages[0].text.includes('UX_SCOPED_CONFLICT_' + facts.token))
      const turn = stored(t, facts.projectId).operations.find(operation => operation.id === prior.turnId)
      assert.equal(turn?.sessionId, prior.sessionId); assert.equal(turn.phase, 'completed')
      const native = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: prior.workflowId }), unknown = native.runs.find(run => run.id === runId)
      assert.equal(unknown?.workflowId ?? unknown?.owner?.workflowId, prior.workflowId)
      assert.equal(unknown?.status, 'submission_unknown'); assert.equal(unknown.error?.code, 'provider_binding_conflict'); assert.equal(unknown.error?.retryable, false)
      assert.equal(unknown.providerBinding, undefined); assert.equal(unknown.artifactIds.length, 0)
      const durable = bindingState(t, facts, runId), owner = bindingState(t, facts, originalId)
      assert.equal(durable.run?.status, 'submission_unknown'); assert.equal(durable.run.error?.retryable, false); assert.equal(durable.binding, undefined); assert.equal(durable.routing, undefined)
      assert.deepEqual(owner, JSON.parse(JSON.stringify(prior.prerequisites.bindingOwner))); assert.deepEqual(durable.owners, owner.owners)
      assert.equal(owner.owners.length, 1); assert.equal(owner.owners[0].run_id, originalId)
      const originalNative = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: facts.controls.workflowId }), original = originalNative.runs.find(run => run.id === originalId)
      assert.equal(original?.status, 'succeeded')
      const originals = []; for (const artifact of originalNative.artifacts.filter(artifact => original.artifactIds.includes(artifact.id))) originals.push(await proveArtifact(t, artifact, original))
      assert.deepEqual(originals, prior.prerequisites.originals)
      const projected = (await t.api({ type: 'artifactPresentation', projectId: facts.projectId, refs: [{ kind: 'generation_run', id: runId }] })).result[0]
      assert.equal(projected.state, 'outcome_unknown')
      const readinessBefore = (await t.api({ type: 'readiness', sessionId: prior.sessionId })).result, gatesBefore = gates()
      assert.equal(readinessBefore.run.state, 'reconciliation_required'); assert.equal(readinessBefore.canSubmit, false); assert(gatesBefore.length > 0)
      const card = t.s.page.locator(`.creative-artifact-card[data-object-id="${runId}"]`).first()
      let actualMountedCard = { status: 'Unrun', reason: 'This exact session card is not currently mounted; read-only verification does not navigate.' }
      if (await card.count()) { assert.equal(await card.getAttribute('data-artifact-state'), 'outcome_unknown'); assert.equal(await card.locator('img,video,audio').count(), 0); actualMountedCard = { status: 'Passed', state: 'outcome_unknown' } }
      const observationStarted = Date.now(), observationWindowMs = 3500
      await waitFor(async () => {
        assert.deepEqual(observeConflictRequestLog(requestLog(), facts.token), logBefore)
        assert.deepEqual(bindingState(t, facts, runId), durable); assert.deepEqual(bindingState(t, facts, originalId), owner); assert.deepEqual(gates(), gatesBefore)
        return Date.now() - observationStarted >= observationWindowMs
      }, 'existing unknown and gate stay stable without a new provider request', 12000)
      const readinessAfter = (await t.api({ type: 'readiness', sessionId: prior.sessionId })).result
      assert.deepEqual(readinessAfter.run, readinessBefore.run); assert.equal(readinessAfter.canSubmit, false)
      assert.equal(await t.s.modelRequestCount(), requestsBefore); assert.equal(JSON.stringify(prior), preserved)
      Object.assign(verification, { status: 'Passed', turnPhase: turn.phase, unknown, durableUnknown: durable, originalOwner: owner, originals, card: projected, actualMountedCard, readinessBefore, readinessAfter, gatesBefore, gatesAfter: gates(), noAutomaticReplay: { ...logBefore, observationWindowMs }, modelRequests: 0, newInputs: 0, oldFailurePreserved: true })
      t.save(); return verification
    })
    return verification
  } catch (error) { verification.status = 'Failed'; verification.error = String(error.stack || error); throw error }
  finally { verification.finishedAt = new Date().toISOString(); assert.equal(JSON.stringify(prior), preserved); t.save(); fs.writeFileSync(path.join(t.output, 'scoped-media-binding-conflict-verification-' + facts.token + '-' + facts.bindingConflictVerifications.length + '.json'), JSON.stringify(verification, null, 2)) }
}

module.exports = { prepare, ensureOutcomeDelay, runControls, runOutcomes, runBindingConflict, verifyExistingBindingConflict, observeConflictRequestLog, createOutcomeScenario: outcomes, createScopedModelRouter, createScopedGate: gate }
