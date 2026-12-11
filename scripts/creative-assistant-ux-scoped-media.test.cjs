'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const test = require('node:test')
const { prepare, ensureOutcomeDelay, createOutcomeScenario, observeConflictRequestLog, verifyExistingBindingConflict } = require('./creative-assistant-ux-scoped-media.cjs')
const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')

test('each preparation isolates task identities and reserves one explicit third-request binding conflict while retaining exact prior evidence', async () => {
  const root = path.resolve(__dirname, '..'), temporaryRoot = path.join(root, 'tmp/creative-runtime')
  await fs.mkdir(temporaryRoot, { recursive: true })
  const temporary = await fs.mkdtemp(path.join(temporaryRoot, 'scoped-identity-test-'))
  const fixtureFile = path.join(temporary, 'provider-chain.json'), output = path.join(temporary, 'evidence')
  await fs.mkdir(output)
  const taskPath = '/api/v3/contents/generations/tasks', host = 'ark.cn-beijing.volces.com'
  const routes = [1, 2, 3].flatMap(index => [
    { host, method: 'POST', path: taskPath, requestIndex: index, json: { id: 'prior-task-' + index } },
    { host, method: 'GET', path: taskPath + '/prior-task-' + index, json: { id: 'prior-task-' + index, status: 'succeeded', model: 'local-video', content: { video_url: 'https://fixture.invalid/original.mp4' } } },
  ])
  routes.push({ host: 'creative-harness-lost-response.invalid', method: 'POST', path: '/v1/responses', delayMs: 10, base64: 'ZGF0YToge31cblxu' })
  const original = JSON.stringify({ localObjectStorage: true, routes })
  await fs.writeFile(fixtureFile, original)
  const state = { media: { fixtureFile, temporary }, output }
  try {
    const first = await prepare(state), firstBytes = await fs.readFile(fixtureFile, 'utf8')
    const second = await prepare(state), current = JSON.parse(await fs.readFile(fixtureFile, 'utf8'))
    assert.notEqual(first.token, second.token)
    assert.notEqual(first.delayedTaskId, second.delayedTaskId)
    assert.notEqual(first.failedTaskId, second.failedTaskId)
    assert.equal(await fs.readFile(first.backup, 'utf8'), original)
    assert.equal(await fs.readFile(second.backup, 'utf8'), firstBytes)
    const posts = current.routes.filter(route => route.method === 'POST' && route.path === taskPath)
    assert.equal(posts.length, 3)
    for (const post of posts) {
      assert.equal(post.json.id, 'creative-ux-' + second.token + '-video-' + (post.requestIndex === 3 ? 1 : post.requestIndex))
      const observation = current.routes.find(route => route.method === 'GET' && route.path === taskPath + '/' + post.json.id && route.requestIndex === undefined)
      assert.equal(observation.json.id, post.json.id)
      assert.equal(observation.json.status, post.requestIndex === 2 ? 'failed' : 'succeeded')
    }
    assert.equal(current.routes.filter(route => route.path === taskPath + '/' + second.delayedTaskId && route.json?.status === 'running').length, 12)
    const outcomeRunning = current.routes.filter(route => route.path === taskPath + '/' + second.failedTaskId && route.json?.status === 'running')
    assert.equal(outcomeRunning.length, 6)
    assert.equal(outcomeRunning.reduce((total, route) => total + route.delayMs, 0), 12000)
    assert.equal(current.routes.find(route => route.host === 'creative-harness-lost-response.invalid').delayMs, 10000)
    assert.notEqual(first.lostTextPrompt, second.lostTextPrompt)
    assert(current.routes.every(route => route.delayMs === undefined || route.delayMs <= 10000))
    assert.deepEqual(second.bindingConflict, { requestIndex: 3, providerTaskId: second.delayedTaskId, intentional: true, requires: 'Run controls success, then outcomes explicit failure, then a new explicit conflict input in a new session.' })
    assert(current.routes.some(route => route.path === taskPath + '/' + first.delayedTaskId && route.json?.status === 'succeeded'))
    const upgrade = ensureOutcomeDelay(state)
    assert.equal(upgrade.token, second.token)
    assert.equal(upgrade.delayMs, 10000)
    assert.equal(await fs.readFile(first.backup, 'utf8'), original)
  } finally {
    assert.equal(path.dirname(temporary), temporaryRoot)
    await fs.rm(temporary, { recursive: true, force: true })
  }
})

test('outcomes wait for actual image completion and scheduler settlement before admitting the video and unknown text', async () => {
  const facts = {}, token = 'admission-order', seen = [], title = 'UX 异常成果 ' + token
  let nativeReads = 0, budgetReads = 0
  const graph = { id: 'real-workflow', revision: 1, nodes: ['image', 'video', 'text'].map(kind => ({ id: 'native-' + kind, data: { label: title + ' ' + kind } })) }
  const t = {
    scopedMedia: { token, imagePrompt: 'unique-image', lostTextPrompt: 'unique-lost-text' },
    configuration: { canvasNodeData: { image: {}, video: {}, text: {} }, lostResponseTextModelId: 'local-lost-model' },
    s: { page: { evaluate: async (_read, request) => {
      assert.equal(request.name, 'getWorkflowRuntimeSnapshot')
      nativeReads++
      const status = nativeReads === 1 ? 'running' : 'succeeded'; seen.push('image-' + status)
      return { runs: [{ id: 'run-image', status }] }
    } } },
  }
  const iterator = createOutcomeScenario(t, facts)
  let replies, result
  while (!(result = await iterator.next(replies)).done) {
    replies = result.value.map(call => {
      if (call.name === 'project_create_task') return { result: { workspaceItemId: 'native-canvas', workflowId: graph.id } }
      if (call.name === 'canvas_read') return { result: graph }
      if (call.name === 'canvas_apply') return { result: {} }
      if (call.name === 'canvas_preflight') return { result: { ok: true } }
      if (call.name === 'canvas_generate') {
        const kind = call.args.nodeId.replace('native-', ''); seen.push('submit-' + kind)
        return { operationId: 'operation-' + kind, phase: 'accepted', result: { runId: 'run-' + kind } }
      }
      if (call.name === 'harness_work') {
        const reservations = ++budgetReads === 1 ? ['operation-image'] : []; seen.push(reservations.length ? 'image-reserved' : 'image-settled')
        return { snapshot: { budgets: { media: { reservations, reservationCount: reservations.length, completed: reservations.length ? [] : ['operation-image'] } } } }
      }
      throw new Error('Unexpected scenario action: ' + call.name)
    })
  }
  assert.deepEqual(seen, ['submit-image', 'image-running', 'image-succeeded', 'image-reserved', 'image-settled', 'submit-video', 'submit-text'])
  assert.deepEqual(Object.keys(facts.runs), ['image', 'video', 'text'])
  assert.equal(facts.admissionBarriers[0].nativeStatus, 'succeeded')
  assert.equal(facts.admissionBarriers[0].reservationSettled, true)
})

const videoPost = (requestIndex, prompt = 'normal prompt') => ({ host: 'ark.cn-beijing.volces.com', method: 'POST', path: '/api/v3/contents/generations/tasks', requestIndex, nativeBody: { content: [{ type: 'text', text: prompt }] } })
test('existing conflict observation recovers its unique original third POST across retained launches and rejects any replay or inherited polling', () => {
  const rows = [videoPost(1), videoPost(2), { method: 'GET', host: 'fixture.invalid', path: '/old' }, videoPost(1), videoPost(2), videoPost(3, 'UX_BINDING_CONFLICT_current')]
  const result = observeConflictRequestLog(rows, 'current')
  assert.equal(result.bootStart, 3); assert.equal(result.submissionIndex, 5); assert.equal(result.newPostCount, 1); assert.equal(result.newTaskGetCount, 0)
  assert.throws(() => observeConflictRequestLog([...rows, videoPost(4, 'UX_BINDING_CONFLICT_current')], 'current'), /one original POST/)
  assert.throws(() => observeConflictRequestLog([...rows, videoPost(4, 'unrelated new video')], 'current'), /No video POST/)
  assert.throws(() => observeConflictRequestLog([...rows, { method: 'GET', host: 'ark.cn-beijing.volces.com', path: '/api/v3/contents/generations/tasks/original' }], 'current'), /cannot poll/)
  assert.throws(() => observeConflictRequestLog(rows, 'other'), /one original POST/)
})

test('read-only existing-conflict verification accepts completed input, retains the failed case and rejects changed original bytes without sending input', async () => {
  const temporaryRoot = path.resolve(__dirname, '../tmp/creative-runtime'), temporary = await fs.mkdtemp(path.join(temporaryRoot, 'existing-conflict-test-'))
  const profile = path.join(temporary, 'profile'), databaseDirectory = path.join(profile, 'video-tool/generation-storage'), output = path.join(temporary, 'evidence'), requestLog = path.join(temporary, 'requests.ndjson')
  await fs.mkdir(databaseDirectory, { recursive: true }); await fs.mkdir(output)
  const token = 'existing-conflict', projectId = 'project-exact', sessionId = 'session-exact', turnId = 'turn-exact', runId = 'run-unknown', originalId = 'run-original', taskId = 'provider-original'
  const owner = { run_id: originalId, workflow_id: 'workflow-original', provider: 'volcengine', account_scope: 'local-account', provider_task_id: taskId, bound_at: '2026-11-09T00:00:00.000Z' }
  const error = { code: 'provider_binding_conflict', retryable: false }, originalBytes = Buffer.from('retained exact original'), sha256 = createHash('sha256').update(originalBytes).digest('hex')
  const original = { id: originalId, status: 'succeeded', mediaKind: 'video', artifactIds: ['artifact-original'], owner: { kind: 'canvas', workflowId: 'workflow-original', nodeId: 'video-original' } }
  const artifact = { id: 'artifact-original', runId: originalId, availability: 'available', contentIdentity: 'sha256:' + sha256, locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-original' } }
  const baseline = { artifactId: artifact.id, runId: originalId, mediaKind: 'video', owner: original.owner, url: artifact.locator.url, sizeBytes: originalBytes.length, sha256, mimeType: 'video/mp4' }
  const conflict = { status: 'Failed', error: 'Original phase=succeeded timeout retained', sessionId, turnId, workflowId: 'workflow-unknown', runs: { video: { runId } }, prerequisites: { status: 'Passed', bindingOwner: { run: { id: originalId, status: 'succeeded' }, binding: owner, routing: { run_id: originalId }, owners: [owner] }, originals: [baseline] } }
  const preserved = JSON.stringify(conflict), requests = [], checks = [], report = { scopedMedia: { token, projectId, controls: { status: 'Failed', workflowId: 'workflow-original', runs: { video: { runId: originalId } } }, bindingConflict: conflict } }
  const db = new DatabaseSync(path.join(databaseDirectory, 'generation-runtime.sqlite'))
  try {
    db.exec('CREATE TABLE creative_operation(id TEXT,revision INTEGER,project_id TEXT,value_json TEXT); CREATE TABLE creative_receipts(operation_id TEXT,result_json TEXT); CREATE TABLE creative_events(sequence INTEGER,session_id TEXT,operation_id TEXT,type TEXT,data_json TEXT,project_id TEXT); CREATE TABLE generation_runs(id TEXT,status TEXT,error_json TEXT); CREATE TABLE provider_bindings(run_id TEXT,workflow_id TEXT,provider TEXT,account_scope TEXT,provider_task_id TEXT,bound_at TEXT); CREATE TABLE provider_task_routing_snapshots(run_id TEXT)')
    db.prepare('INSERT INTO creative_operation VALUES(?,?,?,?)').run(turnId, 1, projectId, JSON.stringify({ inputId: turnId, sessionId, phase: 'completed' }))
    db.prepare('INSERT INTO creative_operation VALUES(?,?,?,?)').run('gate-exact', 1, projectId, JSON.stringify({ kind: 'effect_reconciliation_gate', active: true, level: 'session', targetId: sessionId, unknownEffects: [{ operationId: 'tool-unknown' }] }))
    db.prepare('INSERT INTO generation_runs VALUES(?,?,?)').run(originalId, 'succeeded', null)
    db.prepare('INSERT INTO generation_runs VALUES(?,?,?)').run(runId, 'submission_unknown', JSON.stringify(error))
    db.prepare('INSERT INTO provider_bindings VALUES(?,?,?,?,?,?)').run(...Object.values(owner))
    db.prepare('INSERT INTO provider_task_routing_snapshots VALUES(?)').run(originalId)
  } finally { db.close() }
  await fs.writeFile(requestLog, [videoPost(1), videoPost(2), videoPost(3, 'UX_BINDING_CONFLICT_' + token)].map(row => JSON.stringify(row)).join('\n'))
  let changedOriginal = false
  const t = { report, scopedMedia: { token, delayedTaskId: taskId, bindingConflict: { intentional: true } }, media: { profile, requestLog }, output, save: () => {},
    check: async (id, execute) => { checks.push(id); return execute() },
    api: async request => { requests.push(request.type); assert(['artifactPresentation', 'readiness'].includes(request.type), 'This verification cannot write through Main'); return { result: request.type === 'artifactPresentation' ? [{ state: 'outcome_unknown' }] : { run: { state: 'reconciliation_required' }, canSubmit: false } } },
    s: { modelRequestCount: async () => 42,
      snapshot: async () => ({ sessions: [{ id: sessionId, projectId, value: { messages: [{ role: 'user', turnId, text: 'UX_SCOPED_CONFLICT_' + token }] } }] }),
      app: { evaluate: async (_fn, url) => { assert.equal(url, artifact.locator.url); return { sizeBytes: originalBytes.length, sha256: changedOriginal ? '0'.repeat(64) : sha256, mimeType: 'video/mp4' } } },
      page: { evaluate: async (_fn, request) => { assert.equal(request.name, 'getWorkflowRuntimeSnapshot'); return request.args[0].workflowId === 'workflow-original' ? { runs: [original], artifacts: [artifact] } : { runs: [{ id: runId, workflowId: 'workflow-unknown', status: 'submission_unknown', error, artifactIds: [] }], artifacts: [] } }, locator: () => ({ first: () => ({ count: async () => 0 }) }) },
    },
  }
  try {
    const verified = await verifyExistingBindingConflict(t)
    assert.equal(verified.status, 'Passed'); assert.equal(verified.turnPhase, 'completed'); assert.equal(verified.newInputs, 0); assert.equal(verified.modelRequests, 0)
    assert.equal(verified.actualMountedCard.status, 'Unrun'); assert.equal(verified.noAutomaticReplay.newPostCount, 1)
    assert.equal(JSON.stringify(conflict), preserved); assert.equal(report.scopedMedia.controls.status, 'Failed'); assert.equal(report.scopedMedia.bindingConflict.status, 'Failed')
    assert(checks[0].startsWith('E10-existing-provider-binding-conflict-readonly-no-replay-')); assert(requests.every(type => ['artifactPresentation', 'readiness'].includes(type)))
    changedOriginal = true
    await assert.rejects(verifyExistingBindingConflict(t), /Expected values to be strictly equal/)
    assert.equal(report.scopedMedia.bindingConflictVerifications[1].status, 'Failed'); assert.equal(JSON.stringify(conflict), preserved)
  } finally { assert.equal(path.dirname(temporary), temporaryRoot); await fs.rm(temporary, { recursive: true, force: true }) }
})
