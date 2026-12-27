'use strict'

// Uses the caller's one packaged App and same isolated profile. Business writes
// are actual UI edits or native agent tool calls. The public bridge below is
// read-only. The held local model response is latency injection, not a mock Agent.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const digest = value => createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const jsonData = value => JSON.parse(JSON.stringify(value))
const paint = s => s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const canonical = value => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' : '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
const reads = new Set(['getStoryboardBook', 'listStoryboardBooks', 'getSessionState', 'getWorkflowRuntimeSnapshot', 'listChatTextGenerations'])
async function read(s, name, ...args) { assert(reads.has(name)); return s.page.evaluate(({ name, args }) => window.videoTool[name](...args), { name, args }) }
async function creativeRead(s, request) { assert(['snapshot', 'effectGates'].includes(request.type)); return s.page.evaluate(request => window.videoTool.creative(request), request) }
async function snapshot(s, projectId) { return (await creativeRead(s, { type: 'snapshot', projectId })).snapshot }
async function click(s, locator, label) { if (s.click) return s.click(locator, label); await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click() }
async function openAssistant(s, projectId) {
  const project = (await snapshot(s, projectId)).projects.find(item => item.id === projectId); assert(project)
  if (!await s.page.getByTestId('creative-assistant').isVisible()) await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'case4 open assistant')
  await s.page.waitForFunction(() => { const stage = document.querySelector('.view-stage'); return !!stage && !stage.inert })
  const row = s.page.locator('.creative-project-row').filter({ hasText: project.value.title })
  await row.waitFor({ state: 'attached' })
  if (!await row.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'case4 open project tree')
  if (await row.getAttribute('aria-pressed') !== 'true') await click(s, row, 'case4 select parent project')
  await waitFor(() => row.getAttribute('aria-pressed').then(value => value === 'true'), 'case4 selected parent project')
  await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const context = s.page.locator('.creative-context')
  if (await context.isVisible()) await click(s, context.getByRole('button', { name: /^(关闭|Close)$/u, exact: true }), 'case4 close context panel')
  await s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).waitFor()
}
function lostPosts(media) {
  if (!fs.existsSync(media.requestLog)) return []
  return fs.readFileSync(media.requestLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line)).filter(row => row.host === 'creative-harness-lost-response.invalid' && row.method === 'POST' && row.path === '/v1/responses')
}
/** Call before launch: Main reads an immutable test-transport fixture once. */
function configureCase4ProviderLatency(media) {
  const fixture = JSON.parse(fs.readFileSync(media.fixtureFile, 'utf8'))
  const route = fixture.routes.find(item => item.host === 'creative-harness-lost-response.invalid' && item.method === 'POST' && item.path === '/v1/responses')
  assert(route); route.delayMs = 10000
  fs.writeFileSync(media.fixtureFile, JSON.stringify(fixture))
  return { host: route.host, path: route.path, delayMs: route.delayMs }
}
function partialCheckpoint(profile, run) {
  const file = path.join(profile, 'video-tool', 'generation-v2', 'text-output-checkpoints', digest(run.workflowId + '\0' + run.id + ':partial') + '.json')
  const raw = fs.readFileSync(file), record = JSON.parse(raw.toString('utf8'))
  assert.equal(record.schema, 1)
  assert.deepEqual(JSON.parse(record.identity), { runId: run.id + ':partial', workflowId: run.workflowId, nodeId: run.nodeId, commandFingerprint: run.commandFingerprint, mediaKind: 'text' })
  assert.equal(record.sha256, digest(canonical(record.output)))
  assert.equal(record.output.text, 'RETAINED_LOCAL_PARTIAL_TEXT'); assert.equal(record.output.metadata.completeness, 'incomplete')
  return { file, fileSha256: digest(raw), outputSha256: record.sha256, text: record.output.text, completeness: record.output.metadata.completeness }
}
async function showReconciliation(s, projectId) {
  await openAssistant(s, projectId)
  const context = s.page.locator('.creative-context')
  if (!await context.isVisible()) await click(s, s.page.getByRole('button', { name: /^(项目上下文|Project context)$/u, exact: true }), 'case4 show existing reconciliation context')
  await s.page.locator('.creative-reconciliation').waitFor({ state: 'visible' })
  for (const input of await s.page.locator('.creative-reconciliation input').all()) assert.equal(await input.inputValue(), '', 'No human reconciliation reason is supplied or submitted.')
  await paint(s)
}
async function editFormalCell(s, document, target, humanText, assertActive) {
  await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(分镜本|Storyboard|Storyboards)$/u, exact: true }), 'case4 open formal Storyboards')
  await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  let cell = s.page.locator(`[data-grid-address="${target.cellId}"]`)
  if (!await cell.isVisible()) {
    const back = s.page.getByRole('button', { name: /^(返回分镜列表|Back to storyboards)$/u, exact: true })
    if (await back.isVisible()) await click(s, back, 'case4 return to storyboard catalog')
    // Repeated acceptance runs intentionally retain identically titled books.
    // Match the actual catalog order/identity instead of selecting by title.
    const catalog = await read(s, 'listStoryboardBooks', { search: '', trash: false, limit: 100, offset: 0 })
    const index = catalog.items.findIndex(book => book.bookId === document.book.bookId)
    assert(index >= 0, 'The exact formal book must be in the current catalog page.')
    const cards = s.page.locator('.storyboard-book')
    assert.equal(await cards.count(), catalog.items.length)
    assert.equal(await cards.nth(index).getByRole('heading').innerText(), document.book.title)
    await click(s, cards.nth(index).locator('.storyboard-book-open'), 'case4 open exact native formal book identity')
    await cell.waitFor({ state: 'visible' })
  }
  await cell.scrollIntoViewIfNeeded()
  const intervals = await assertActive()
  await cell.locator('textarea').dblclick()
  await waitFor(async () => !await cell.locator('textarea').getAttribute('readonly').then(value => value !== null), 'native text cell edit mode')
  await cell.locator('textarea').fill(humanText)
  await assertActive()
  await s.page.locator('.storyboard-title').click()
  await s.page.locator('.storyboard-save-state[data-save-state="saved"]').waitFor()
  return intervals
}

async function runCase4PackagedAcceptance({ s, media, scenarios, cfg, case1 }) {
  assert(s?.app && s?.page && s?.close && s?.launch && scenarios?.e2e && cfg?.lostResponseTextModelId && media?.requestLog)
  const projectId = cfg.projectId ?? s.report?.identity?.projectId
  assert(projectId)
  const output = s.output; fs.mkdirSync(output, { recursive: true })
  const reportFile = path.join(output, 'case4-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), projectId, publicBusinessWriteApiCalls: 0, paidRequests: 0, evidenceClass: 'Unique packaged App + production Main/SQLite + native agent independent workers + local model/media fixture; native formal cell UI edit; same-profile restart', checks: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const check = async (id, action) => { const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save(); try { Object.assign(row, await action()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack ?? error); throw error } finally { row.finishedAt = new Date().toISOString(); save() } }
  const capture = async label => { const file = path.join(output, label + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const timeout = cfg.acceptanceTimeoutMs ?? 180000
  let release, held = false, released = false, releaseGate = new Promise(resolve => { release = () => { released = true; resolve() } })
  let before, target, initialCell, human, original, beforeRestartGates, deliveredBeforeRestart
  const contextsBefore = new Set(scenarios.e2e.snapshot().contexts.map(item => item.key))
  const healthy = () => { const current = scenarios.e2e.snapshot(); const failure = current.contexts.find(item => !contextsBefore.has(item.key) && item.failure); if (failure) throw Error(failure.failure); return current }
  try {
    save()
    const runtime = await s.app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert(runtime.packaged); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase()); assert.match(runtime.executable.replaceAll('\\', '/'), /\/apps\/video-tool\/release\/win-unpacked\/HoodMagic\.exe$/iu)
    report.runtime = runtime; before = await snapshot(s, projectId)
    let bookId = case1?.bookId ?? cfg.case4Target?.bookId
    if (!bookId) bookId = before.links.find(link => link.value.objectKind === 'storyboard_book')?.value.objectId
    assert(bookId, 'Pass actual case1.bookId or cfg.case4Target.bookId; no synthetic book identity is permitted.')
    const document = await read(s, 'getStoryboardBook', bookId), row = document.rows.filter(item => !item.deletedAt).sort((a, b) => a.orderKey - b.orderKey)[0]
    const column = document.columns.find(item => !item.deletedAt && item.kind === 'text' && item.binding.kind === 'prompt' && item.binding.role === 'visual') ?? document.columns.find(item => !item.deletedAt && item.kind === 'text')
    initialCell = cfg.case4Target?.cellId ? document.cells.find(item => item.cellId === cfg.case4Target.cellId) : document.cells.find(item => item.rowId === row?.rowId && item.columnId === column?.columnId)
    assert(initialCell?.value.kind === 'text'); target = { bookId, rowId: initialCell.rowId, columnId: initialCell.columnId, cellId: initialCell.cellId }
    human = '人工接管保留：产品轮廓与真实材质，以侧向柔光完成当前镜头。 ' + randomUUID().slice(0, 8)
    const workBefore = new Set(before.work.map(item => item.id)), taskBefore = new Set(before.tasks.map(item => item.id)), postsBefore = lostPosts(media)
    assert.equal(postsBefore.length, 0, 'Use a fresh isolated local fixture for the one original loss request.')
    scenarios.configure({ ...cfg, case4Target: target, case4ExpectedValueRevision: initialCell.valueRevision, case4AfterOriginalSubmit: async () => { held = true; await releaseGate } })
    await openAssistant(s, projectId)
    await s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill('CREATIVE_CASE4 ' + randomUUID().slice(0, 8))
    await click(s, s.page.locator('.creative-composer').getByRole('button', { name: /^(发送|Send)$/u, exact: true }), 'case4 start two actual runtime workers')
    await check('two-real-workers-execute-during-formal-human-edit', async () => {
      await waitFor(async () => { healthy(); const state = await snapshot(s, projectId), works = state.work.filter(item => !workBefore.has(item.id)); return held && works.length === 2 && works.every(item => item.value.state === 'running') && lostPosts(media).length === 1 && state }, 'two native workers and one accepted original provider request', timeout)
      const active = async () => { const state = await snapshot(s, projectId), works = state.work.filter(item => !workBefore.has(item.id)); assert.equal(works.length, 2); assert(works.every(item => item.value.state === 'running')); assert.equal(new Set(works.map(item => item.value.runtimeSessionId)).size, 2); return works.map(item => ({ workItemId: item.id, runtimeSessionId: item.value.runtimeSessionId, stateAtHumanEdit: item.value.state, startedAt: item.value.startedAt })) }
      const intervals = await editFormalCell(s, document, target, human, active)
      const saved = await waitFor(async () => { const book = await read(s, 'getStoryboardBook', bookId), cell = book.cells.find(item => item.cellId === target.cellId); return cell.valueRevision > initialCell.valueRevision && cell.value.text === human && cell }, 'native formal human version saved', timeout)
      report.human = { ...target, beforeRevision: initialCell.valueRevision, revision: saved.valueRevision, text: human }
      await capture('case4-human-formal-shot-during-two-runtime-workers'); release()
      return { intervals, human: report.human, latencyInjection: 'Local Agent model response held only after original chat_text_generate returned; actual native workers and provider request persisted.' }
    })
    await check('unknown-original-keeps-partial-and-reconciliation-without-delivery', async () => {
      const state = await waitFor(async () => { healthy(); const state = await snapshot(s, projectId); return state.documents.some(item => !before.documents.some(prior => prior.id === item.id) && item.value.title === '人工接管后的镜头观察记录') && state.work.filter(item => !workBefore.has(item.id)).every(item => ['succeeded', 'reconciliation_required'].includes(item.value.state)) && state }, 'observer delivery and unknown loss worker', timeout)
      const task = state.tasks.find(item => !taskBefore.has(item.id) && item.value.title === '响应丢失与重启恢复'); assert(task)
      const runs = await read(s, 'listChatTextGenerations', { workspaceItemId: task.value.workspaceItemId }); assert.equal(runs.length, 1)
      const view = runs[0]; assert.equal(view.run.status, 'submission_unknown'); assert.equal(view.run.owner.kind, 'chat'); assert.equal(view.run.owner.workspaceItemId, task.value.workspaceItemId); assert.deepEqual(view.artifacts, []); assert.deepEqual(view.outputs, [])
      const posts = lostPosts(media); assert.equal(posts.length, 1); assert(posts[0].matched)
      const partial = partialCheckpoint(s.profile, view.run)
      beforeRestartGates = (await creativeRead(s, { type: 'effectGates', projectId })).result; assert(beforeRestartGates.some(gate => gate.value.active && gate.value.unknownEffects.length))
      original = { workspaceItemId: task.value.workspaceItemId, runId: view.run.id, commandId: view.run.commandId, commandFingerprint: view.run.commandFingerprint, partial, providerRequestSha256: digest(canonical(posts[0])) }
      report.original = original; deliveredBeforeRestart = state
      await waitFor(() => { const fixture = healthy(); const contexts = fixture.contexts.filter(item => !contextsBefore.has(item.key)); return contexts.length >= 3 && contexts.every(item => item.done) }, 'both workers and primary model turn finished without a replacement submission', timeout)
      await showReconciliation(s, projectId); await capture('case4-unknown-original-and-human-reconciliation-gate')
      return { ...original, originalProviderPosts: posts.length, gates: beforeRestartGates.map(gate => ({ id: gate.id, revision: gate.revision, value: gate.value })), noPartialDeliveryCredit: true }
    })
    await check('same-profile-restart-retains-human-original-results-and-no-resubmission', async () => {
      const count = await s.modelRequestCount(), posts = lostPosts(media)
      await s.close(); await s.launch(); await openAssistant(s, projectId)
      const state = await snapshot(s, projectId), book = await read(s, 'getStoryboardBook', target.bookId), cell = book.cells.find(item => item.cellId === target.cellId)
      assert.equal(cell.valueRevision, report.human.revision); assert.equal(cell.value.text, human)
      for (const document of deliveredBeforeRestart.documents) { const restored = state.documents.find(item => item.id === document.id); assert(restored); assert.deepEqual(restored.value, document.value) }
      for (const task of deliveredBeforeRestart.tasks) assert(state.tasks.some(item => item.id === task.id && item.value.workspaceItemId === task.value.workspaceItemId))
      const views = await read(s, 'listChatTextGenerations', { workspaceItemId: original.workspaceItemId }); assert.equal(views.length, 1); assert.equal(views[0].run.id, original.runId); assert.equal(views[0].run.commandId, original.commandId); assert.equal(views[0].run.commandFingerprint, original.commandFingerprint); assert.equal(views[0].run.status, 'submission_unknown'); assert.deepEqual(views[0].outputs, []); assert.deepEqual(views[0].artifacts, [])
      assert.deepEqual(partialCheckpoint(s.profile, views[0].run), original.partial)
      const gates = (await creativeRead(s, { type: 'effectGates', projectId })).result
      for (const gate of beforeRestartGates) { const restored = gates.find(item => item.id === gate.id); assert(restored?.value.active); for (const effect of gate.value.unknownEffects) assert(restored.value.unknownEffects.some(item => item.operationId === effect.operationId)) }
      await showReconciliation(s, projectId); await capture('case4-restart-retained-formal-human-and-unknown-original')
      await delay(2500); assert.equal(await s.modelRequestCount(), count); assert.equal(lostPosts(media).length, 1); assert.deepEqual(lostPosts(media), posts)
      return { humanRetained: true, existingDocuments: deliveredBeforeRestart.documents.length, existingTasks: deliveredBeforeRestart.tasks.length, originalRunId: original.runId, partialByteIdentityRetained: true, activeGateIds: gates.map(item => item.id), modelRequestsBeforeRestart: count, modelRequestsAfterRestart: await s.modelRequestCount(), originalProviderPostsBefore: 1, originalProviderPostsAfter: 1, reconciliationReleased: false }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack ?? error); try { report.finalSnapshot = await snapshot(s, projectId); report.fixture = scenarios.e2e.snapshot(); await capture('case4-failed-state') } catch {} throw error }
  finally { if (!released) release(); scenarios.configure({ case4AfterOriginalSubmit: undefined }); report.finishedAt = new Date().toISOString(); save() }
  return report
}

async function assertUnknownChatMembershipProtection({ s, projectId, task, capture }) {
  await openAssistant(s, projectId)
  const state = await snapshot(s, projectId), native = await read(s, 'getSessionState')
  const membership = state.tasks.find(item => item.id === task.id)
  assert.deepEqual(jsonData(membership), jsonData(task))
  const originalNativeItem = native.workspaceItems.find(item => item.id === task.value.workspaceItemId)
  assert(originalNativeItem?.kind === 'chat')
  const ordered = state.tasks.filter(item => item.projectId === projectId)
  const index = ordered.findIndex(item => item.id === task.id); assert(index >= 0)
  const tree = s.page.locator('.creative-children')
  if (!await tree.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'case4 open child tree')
  const children = tree.locator('button:has(> small)')
  while (await children.count() <= index) {
    const more = tree.getByRole('button', { name: /^(加载更多任务|Load more tasks)$/u, exact: true })
    await more.waitFor({ state: 'visible' }); await click(s, more, 'case4 load exact unknown Chat child')
  }
  const rows = await children.evaluateAll(elements => elements.map(element => ({ title: element.querySelector(':scope > span')?.textContent, kind: element.querySelector(':scope > small')?.textContent })))
  assert.equal(rows.length, Math.min(ordered.length, rows.length))
  rows.forEach((row, position) => {
    const relation = ordered[position], item = native.workspaceItems.find(item => item.id === relation.value.workspaceItemId)
    assert(item); assert([item.title, relation.value.title, item.id].includes(row.title), 'The row must show this exact native title or its identity fallback.'); assert.equal(row.kind, relation.value.taskKind)
  })
  await click(s, children.nth(index), 'case4 open exact submission-unknown Chat')
  await waitFor(async () => (await read(s, 'getSessionState')).activeWorkspaceItem?.id === originalNativeItem.id, 'case4 native unknown Chat selection')
  const picker = s.page.getByRole('button', { name: /^(项目归属|Project membership)$/u, exact: true })
  await picker.waitFor({ state: 'visible' }); await paint(s)
  const selectedNativeItem = (await read(s, 'getSessionState')).workspaceItems.find(item => item.id === originalNativeItem.id)
  assert(selectedNativeItem?.kind === originalNativeItem.kind)
  assert.equal(selectedNativeItem.title, originalNativeItem.title)
  assert.equal(await picker.getAttribute('data-value'), projectId)
  if (await picker.getAttribute('aria-expanded') === 'false') await click(s, picker, 'case4 open membership for protected task')
  await waitFor(() => picker.getAttribute('aria-expanded').then(value => value === 'true'), 'case4 membership options expanded')
  const controls = await picker.getAttribute('aria-controls'); assert(controls)
  const list = s.page.locator('[id=' + JSON.stringify(controls) + ']')
  await list.waitFor({ state: 'visible' })
  const independent = list.getByRole('option', { name: /^(独立任务|Independent task)$/u, exact: true })
  assert.equal(await independent.getAttribute('data-value'), 'independent')
  await click(s, independent, 'case4 attempt protected task detach through UI')
  const notice = s.page.locator('.notification-card[data-notification-kind="error"]').filter({ hasText: 'Wait for active generation before moving this task.' })
  await notice.waitFor({ state: 'visible' })
  const error = await notice.innerText()
  const after = (await snapshot(s, projectId)).tasks.find(item => item.id === task.id)
  assert.deepEqual(jsonData(after), jsonData(task), 'Rejected move must retain the exact membership identity, parent, version and fields.')
  const afterNative = (await read(s, 'getSessionState')).workspaceItems.find(item => item.id === originalNativeItem.id)
  assert.deepEqual(jsonData(afterNative), jsonData(selectedNativeItem), 'Rejected move cannot replace or edit the native Chat after ordinary selection initializes its composer draft.')
  assert.equal(await picker.getAttribute('data-value'), projectId)
  if (capture) await capture('case4-submission-unknown-chat-membership-rejected')
  if (await picker.getAttribute('aria-expanded') === 'true') await click(s, picker, 'case4 close protected membership picker')
  await waitFor(() => picker.getAttribute('aria-expanded').then(value => value === 'false'), 'case4 protected membership picker closed')
  await list.waitFor({ state: 'hidden' }); await paint(s)
  return { workspaceItemId: task.value.workspaceItemId, relationId: task.id, projectId, revisionBefore: task.revision, revisionAfter: after.revision, attemptedDestination: 'independent', visibleError: error, unchangedMembership: true, evidenceScope: 'Existing native Chat submission_unknown protection; this does not claim a new two-running-worker Canvas move test.' }
}

/** Resume the preserved first Case4 after its checkpoint-path helper failure.
 * No composer, send, resume-work or generation action is invoked. The original
 * model turn may finish its already submitted read before the restart baseline.
 */
async function resumeCase4PackagedAcceptance({ s, media, scenarios, cfg = {}, failedReport, output = path.join(s.output, 'case4-resume-' + randomUUID().slice(0, 8)) }) {
  assert(s?.app && s?.page && s?.close && s?.launch && scenarios?.e2e && media?.requestLog && failedReport)
  const previous = typeof failedReport === 'string' ? JSON.parse(fs.readFileSync(failedReport, 'utf8')) : jsonData(failedReport)
  const reportFile = path.join(output, 'case4-report.json')
  if (typeof failedReport === 'string') assert.notEqual(path.resolve(reportFile).toLowerCase(), path.resolve(failedReport).toLowerCase(), 'The original Failed report must remain untouched.')
  assert.equal(previous.status, 'Failed')
  const first = previous.checks.find(item => item.id === 'two-real-workers-execute-during-formal-human-edit')
  assert.equal(first?.status, 'Passed'); assert.equal(first.intervals.length, 2)
  assert(previous.checks.some(item => item.id === 'unknown-original-keeps-partial-and-reconciliation-without-delivery' && item.status === 'Failed' && item.error.includes('ENOENT') && item.error.includes('text-output-checkpoints')), 'Only the known checkpoint-path failure is resumed.')
  assert.equal(new Set(first.intervals.map(item => item.workItemId)).size, 2)
  assert.equal(new Set(first.intervals.map(item => item.runtimeSessionId)).size, 2)
  assert(first.intervals.every(item => item.stateAtHumanEdit === 'running'))
  assert.deepEqual(previous.human, first.human)
  const projectId = previous.projectId, human = previous.human, timeout = cfg.acceptanceTimeoutMs ?? 180000
  if (cfg.projectId) assert.equal(cfg.projectId, projectId)
  const savedWorks = first.intervals.map(interval => {
    const work = previous.finalSnapshot.work.find(item => item.id === interval.workItemId)
    assert(work); assert.equal(work.projectId, projectId); assert.equal(work.value.runtimeSessionId, interval.runtimeSessionId)
    assert.equal(work.value.startedAt, interval.startedAt); return work
  })
  const savedObserver = savedWorks.find(item => item.value.role === 'shot_observer'), savedLost = savedWorks.find(item => item.value.role === 'lost_response')
  assert(savedObserver && savedLost)
  const created = savedLost.value.deliveries.filter(item => item.tool === 'project_create_task')
  assert.equal(created.length, 1)
  const task = previous.finalSnapshot.tasks.find(item => item.id === created[0].result.taskId)
  assert(task); assert.equal(task.projectId, projectId); assert.equal(task.value.workspaceItemId, created[0].result.workspaceItemId); assert.equal(task.value.taskKind, 'chat')
  const observerDocument = previous.finalSnapshot.documents.find(item => item.value.sourceWorkItemId === savedObserver.id && item.value.title === '人工接管后的镜头观察记录')
  assert(observerDocument); assert(observerDocument.value.text.includes(human.text))
  assert(savedObserver.value.deliveries.some(receipt => receipt.state === 'completed' && receipt.targetRefs.some(ref => ref.kind === 'document' && ref.id === observerDocument.id)))
  const lostContext = 'lost:' + savedLost.id, observerContext = 'shot_observer:' + savedObserver.id
  const primaryContexts = previous.fixture.contexts.filter(item => item.key.startsWith('parallel_loss:'))
  assert.equal(primaryContexts.length, 1)
  const contextKeys = new Set([lostContext, observerContext, primaryContexts[0].key])
  const generationTrace = previous.fixture.trace.filter(item => item.context === lostContext && item.tool === 'chat_text_generate')
  assert.equal(generationTrace.length, 1); assert(generationTrace[0].operationId)
  const originalPosts = lostPosts(media); assert.equal(originalPosts.length, 1); assert(originalPosts[0].matched)
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), projectId, reportFile, publicBusinessWriteApiCalls: 0, paidRequests: 0, resumedWithoutNewInput: true, evidenceClass: 'Existing unique packaged App + production Main + actual previously submitted native agent workers and local fixtures; preserves the first Passed human-edit check and resumes readbacks/restart only.', sourceFailedReport: typeof failedReport === 'string' ? path.resolve(failedReport) : 'caller-supplied JSON report', sourceFailedReportSha256: digest(canonical(previous)), originalHumanCheck: first, human, checks: [], captures: [] }
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const check = async (id, action) => { const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save(); try { Object.assign(row, await action()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack ?? error); throw error } finally { row.finishedAt = new Date().toISOString(); save() } }
  const capture = async label => { const file = path.join(output, label + '.png'); await s.page.screenshot({ path: file }); report.captures.push(file); save() }
  const assertHuman = async () => { const book = await read(s, 'getStoryboardBook', human.bookId), cell = book.cells.find(item => item.cellId === human.cellId); assert(cell); assert.equal(cell.rowId, human.rowId); assert.equal(cell.columnId, human.columnId); assert.equal(cell.valueRevision, human.revision); assert.equal(cell.value.kind, 'text'); assert.equal(cell.value.text, human.text); return cell }
  const assertOriginal = async () => { const views = await read(s, 'listChatTextGenerations', { workspaceItemId: task.value.workspaceItemId }); assert.equal(views.length, 1); const view = views[0]; assert.equal(view.run.status, 'submission_unknown'); assert.equal(view.run.owner.kind, 'chat'); assert.equal(view.run.owner.workspaceItemId, task.value.workspaceItemId); assert.deepEqual(view.artifacts, []); assert.deepEqual(view.outputs, []); assert.deepEqual(lostPosts(media), originalPosts); return { view, partial: partialCheckpoint(s.profile, view.run) } }
  let beforeRestart, original, gatesBefore, requestCount
  try {
    save()
    const runtime = await s.app.evaluate(({ app }) => ({ packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData') }))
    assert(runtime.packaged); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
    for (const field of ['profile', 'executable']) assert.equal(path.resolve(runtime[field]).toLowerCase(), path.resolve(previous.runtime[field]).toLowerCase())
    assert.match(runtime.executable.replaceAll('\\', '/'), /\/apps\/video-tool\/release\/win-unpacked\/HoodMagic\.exe$/iu)
    report.runtime = runtime; report.modelRequestsAtResumeEntry = await s.modelRequestCount()
    await check('reuse-exact-two-workers-human-version-and-existing-native-unknown-original', async () => {
      await assertHuman()
      const fixture = await waitFor(async () => {
        const fixture = scenarios.e2e.snapshot(), contexts = fixture.contexts.filter(item => contextKeys.has(item.key))
        const failure = contexts.find(item => item.failure); assert(!failure, failure?.failure)
        const state = await snapshot(s, projectId), works = savedWorks.map(saved => state.work.find(item => item.id === saved.id))
        for (let index = 0; index < works.length; index++) {
          const work = works[index], saved = savedWorks[index]; assert(work); assert.equal(work.value.runtimeSessionId, saved.value.runtimeSessionId); assert.equal(work.value.inputId, saved.value.inputId); assert.equal(work.value.attempt, saved.value.attempt); assert.equal(work.value.startedAt, saved.value.startedAt)
        }
        return contexts.length === contextKeys.size && contexts.every(item => item.done) && works.find(item => item.id === savedObserver.id).value.state === 'succeeded' && works.find(item => item.id === savedLost.id).value.state === 'reconciliation_required' && fixture
      }, 'existing original runtime contexts finish without a new model input', timeout)
      beforeRestart = await snapshot(s, projectId)
      assert.deepEqual(jsonData(beforeRestart.tasks.find(item => item.id === task.id)), task)
      assert.deepEqual(jsonData(beforeRestart.documents.find(item => item.id === observerDocument.id)), observerDocument)
      const { view, partial } = await assertOriginal()
      const lost = beforeRestart.work.find(item => item.id === savedLost.id)
      assert(!lost.value.deliveries.some(receipt => receipt.operationId === generationTrace[0].operationId || (receipt.targetRefs ?? []).some(ref => ref.kind === 'generation_run' && ref.id === view.run.id)), 'Unknown/partial output cannot receive completed generation delivery credit.')
      gatesBefore = (await creativeRead(s, { type: 'effectGates', projectId })).result
      assert(gatesBefore.some(gate => gate.value.active && gate.value.unknownEffects.some(effect => effect.operationId === generationTrace[0].operationId && effect.tool === 'chat_text_generate')), 'The original generate operation must retain its explicit unknown-effect gate.')
      original = report.original = { workspaceItemId: task.value.workspaceItemId, taskRelationId: task.id, runId: view.run.id, commandId: view.run.commandId, commandFingerprint: view.run.commandFingerprint, generateOperationId: generationTrace[0].operationId, partial, providerRequestSha256: digest(canonical(originalPosts[0])) }
      const traces = [...previous.fixture.trace, ...fixture.trace].filter(item => contextKeys.has(item.context))
      report.toolReceipts = [...new Map(traces.map(item => [JSON.stringify([item.context, item.callId, item.tool]), item])).values()]
      assert.equal(report.toolReceipts.filter(item => item.context === lostContext && item.tool === 'chat_text_generate').length, 1)
      assert(report.toolReceipts.some(item => item.context === lostContext && item.tool === 'chat_text_generation_read' && item.operationId))
      report.fixture = fixture; requestCount = await s.modelRequestCount()
      await showReconciliation(s, projectId); await capture('case4-resumed-existing-human-and-unknown-original')
      return { ...original, workerIdentities: savedWorks.map(item => ({ workItemId: item.id, runtimeSessionId: item.value.runtimeSessionId, inputId: item.value.inputId })), observerDocumentId: observerDocument.id, originalProviderPosts: 1, modelRequestsAfterExistingRuntimeFinished: requestCount, activeGateIds: gatesBefore.filter(gate => gate.value.active).map(gate => gate.id), noPartialDeliveryCredit: true, newCreativeInputSubmitted: false }
    })
    if (cfg.verifyActiveTaskProtection !== false) await check('submission-unknown-native-chat-move-is-explicitly-refused', async () => {
      const receipt = await assertUnknownChatMembershipProtection({ s, projectId, task, capture })
      assert.equal(await s.modelRequestCount(), requestCount); await assertOriginal(); return receipt
    })
    else report.checks.push({ id: 'submission-unknown-native-chat-move-is-explicitly-refused', status: 'Unrun', reason: 'Caller disabled this optional visible membership rejection check.' })
    await check('same-profile-restart-retains-human-original-results-and-no-resubmission', async () => {
      assert.equal(await s.modelRequestCount(), requestCount)
      await s.close(); await s.launch(); await openAssistant(s, projectId)
      const state = await snapshot(s, projectId); await assertHuman()
      for (const document of beforeRestart.documents) assert.deepEqual(jsonData(state.documents.find(item => item.id === document.id)), jsonData(document))
      for (const saved of beforeRestart.tasks) assert.deepEqual(jsonData(state.tasks.find(item => item.id === saved.id)), jsonData(saved))
      const { view, partial } = await assertOriginal()
      assert.equal(view.run.id, original.runId); assert.equal(view.run.commandId, original.commandId); assert.equal(view.run.commandFingerprint, original.commandFingerprint); assert.deepEqual(partial, original.partial)
      const gates = (await creativeRead(s, { type: 'effectGates', projectId })).result
      for (const saved of gatesBefore.filter(gate => gate.value.active)) { const restored = gates.find(gate => gate.id === saved.id); assert(restored?.value.active); for (const effect of saved.value.unknownEffects) assert(restored.value.unknownEffects.some(current => current.operationId === effect.operationId && current.tool === effect.tool)) }
      for (const saved of savedWorks) { const restored = state.work.find(work => work.id === saved.id); assert(restored); assert.equal(restored.value.runtimeSessionId, saved.value.runtimeSessionId); assert.equal(restored.value.inputId, saved.value.inputId); assert.equal(restored.value.attempt, saved.value.attempt) }
      await showReconciliation(s, projectId); await capture('case4-resumed-restart-retained-human-and-unknown-original')
      await delay(2500); assert.equal(await s.modelRequestCount(), requestCount); assert.deepEqual(lostPosts(media), originalPosts)
      report.finalSnapshot = state
      return { humanRetained: true, existingDocuments: beforeRestart.documents.length, existingTasks: beforeRestart.tasks.length, originalRunId: original.runId, partialByteIdentityRetained: true, activeGateIds: gates.filter(gate => gate.value.active).map(gate => gate.id), modelRequestsBeforeRestart: requestCount, modelRequestsAfterRestart: await s.modelRequestCount(), originalProviderPostsBefore: 1, originalProviderPostsAfter: 1, reconciliationReleased: false, newCreativeInputSubmitted: false }
    })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack ?? error); try { report.finalSnapshot = await snapshot(s, projectId); report.fixture = scenarios.e2e.snapshot(); await capture('case4-resume-failed-state') } catch {} throw error }
  finally { report.finishedAt = new Date().toISOString(); save() }
  return report
}

module.exports = { runCase4PackagedAcceptance, resumeCase4PackagedAcceptance, assertUnknownChatMembershipProtection, configureCase4ProviderLatency, partialCheckpoint, lostPosts }
