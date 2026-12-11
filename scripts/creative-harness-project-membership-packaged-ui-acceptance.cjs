'use strict'

// Reuses the caller's unique packaged App. All project and membership writes
// use visible controls; the public preload bridge is restricted to readbacks.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')

const labels = {
  assistant: /^(创作助手|Creative Assistant)$/u,
  context: /^(项目上下文|Project context)$/u,
  close: /^(关闭|Close)$/u,
  membership: /^(项目归属|Project membership)$/u,
  independent: /^(独立任务|Independent task)$/u,
}
const readMethods = new Set(['getSessionState', 'getWorkflowForCanvasItem', 'getWorkflowRuntimeSnapshot', 'listChatTextMessages', 'listChatTextVersions', 'listChatTextGenerations', 'listChatAudioMessages', 'listImageTasks', 'listImageArtifacts', 'listVideoTasks'])
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const jsonData = value => JSON.parse(JSON.stringify(value))
const evidenceData = value => typeof value === 'string' ? JSON.parse(fs.readFileSync(value, 'utf8')) : jsonData(value)
const paint = s => s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
async function read(s, name, ...args) {
  assert(readMethods.has(name), 'Membership acceptance bridge only permits public reads: ' + name)
  return s.page.evaluate(({ name, args }) => window.videoTool[name](...args), { name, args })
}
const click = (s, locator, label) => s.click(locator, 'project membership: ' + label)
const button = (s, name) => s.page.getByRole('button', { name, exact: true })
const relation = (state, workspaceItemId) => state.tasks.find(item => item.value.workspaceItemId === workspaceItemId)
async function closeContext(s) {
  const context = s.page.locator('.creative-context')
  if (await context.isVisible()) await click(s, context.getByRole('button', { name: labels.close, exact: true }), 'close project context')
}
async function openProject(s, projectId) {
  const project = (await s.snapshot()).projects.find(item => item.id === projectId)
  assert(project, 'Parent project must exist: ' + projectId)
  if (!await s.page.getByTestId('creative-assistant').isVisible()) await click(s, s.page.locator('.app-navigation-rail').getByRole('button', { name: labels.assistant, exact: true }), 'open assistant')
  await s.page.waitForFunction(() => { const stage = document.querySelector('.view-stage'); return !!stage && !stage.inert })
  await closeContext(s)
  const search = s.page.getByRole('textbox', { name: /^(搜索项目|Search projects)$/u, exact: true })
  if (await search.isVisible()) await search.fill('')
  const row = s.page.locator('.creative-project-row').filter({ hasText: project.value.title })
  if (!await row.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'open parent tree')
  assert.equal(await row.count(), 1, 'The destination title must identify exactly one visible parent.')
  if (await row.getAttribute('aria-pressed') !== 'true') await click(s, row, 'select parent ' + project.value.title)
  await waitFor(() => row.getAttribute('aria-pressed').then(value => value === 'true'), 'selected parent')
  await paint(s)
  return project
}
async function openTask(s, projectId, task) {
  await openProject(s, projectId)
  const tree = s.page.locator('.creative-tree')
  if (!await tree.isVisible()) await click(s, s.page.locator('.creative-tree-toggle'), 'open native task tree')
  const item = tree.locator('.creative-children button').filter({ hasText: task.title }).filter({ hasText: task.kind })
  assert.equal(await item.count(), 1, 'The supplied native task must have a unique child control.')
  await click(s, item, 'open original ' + task.kind + ' child')
  await waitFor(async () => (await read(s, 'getSessionState')).activeWorkspaceItem?.id === task.id, 'native task selection')
  await button(s, labels.membership).waitFor({ state: 'visible' })
}
async function moveActiveTask(s, task, project) {
  const initial = await s.snapshot(), before = relation(initial, task.id)
  assert(before, 'Native child must have a durable membership identity before moving.')
  assert.equal(initial.tasks.filter(item => item.value.workspaceItemId === task.id).length, 1)
  assert.equal((await read(s, 'getSessionState')).activeWorkspaceItem?.id, task.id, 'Membership edits must target the exact active native task.')
  const picker = button(s, labels.membership)
  await picker.waitFor({ state: 'visible' })
  const expectedValue = project?.id ?? 'independent'
  assert.equal(await picker.getAttribute('data-value'), before.projectId ?? 'independent')
  const expanded = await picker.getAttribute('aria-expanded')
  assert(['true', 'false'].includes(expanded), 'The membership picker must expose its real expansion state.')
  if (expanded === 'false') await click(s, picker, 'open membership picker for ' + task.kind)
  await waitFor(() => picker.getAttribute('aria-expanded').then(value => value === 'true'), 'membership picker expanded')
  const controls = await picker.getAttribute('aria-controls')
  assert(controls, 'The membership picker must identify its own listbox.')
  const list = s.page.locator('[id=' + JSON.stringify(controls) + ']')
  await list.waitFor({ state: 'visible' })
  const option = list.getByRole('option', { name: project ? project.value.title : labels.independent, exact: true })
  await option.waitFor({ state: 'visible' }); assert.equal(await option.count(), 1)
  assert.equal(await option.getAttribute('data-value'), expectedValue)
  await paint(s)
  await click(s, option, project ? 'move to ' + project.value.title : 'detach to independent task')
  const after = await waitFor(async () => {
    const state = await s.snapshot(), current = relation(state, task.id)
    return current?.revision > before.revision && (current.projectId ?? null) === (project?.id ?? null) && current
  }, 'durable membership transition')
  assert.equal(after.id, before.id, 'Moving cannot replace the membership identity.')
  assert.equal(after.value.workspaceItemId, task.id)
  assert.equal(after.value.taskKind, task.kind)
  await waitFor(() => picker.getAttribute('data-value').then(value => value === expectedValue), 'visible membership readback')
  await paint(s)
  // The shared SelectMenu deliberately remains open after selecting an option.
  // Close only an actually expanded picker, rather than toggling it blindly.
  if (await picker.getAttribute('aria-expanded') === 'true') await click(s, picker, 'close settled membership picker')
  await waitFor(() => picker.getAttribute('aria-expanded').then(value => value === 'false'), 'membership picker closed')
  await list.waitFor({ state: 'hidden' }); await paint(s)
  assert.equal(await picker.getAttribute('data-value'), expectedValue)
  const settled = relation(await s.snapshot(), task.id)
  assert.equal(settled.id, after.id); assert.equal(settled.revision, after.revision)
  assert.equal(settled.projectId ?? null, project?.id ?? null)
  return { relationId: after.id, workspaceItemId: task.id, kind: task.kind, fromProjectId: before.projectId ?? null, toProjectId: after.projectId ?? null, fromRevision: before.revision, toRevision: after.revision }
}

async function collectChatText(s, workspaceItemId) {
  const messages = [], seen = new Set()
  let cursor
  do {
    const page = await read(s, 'listChatTextMessages', { workspaceItemId, limit: 100, includeDeleted: true, ...(cursor ? { cursor } : {}) })
    messages.push(...page.items)
    cursor = page.nextCursor
    if (cursor) { assert(!seen.has(cursor), 'Chat pagination cannot repeat a cursor.'); seen.add(cursor) }
  } while (cursor)
  const versions = []
  for (const message of messages) versions.push({ messageId: message.id, versions: await read(s, 'listChatTextVersions', { workspaceItemId, messageId: message.id }) })
  return { messages, versions }
}
async function collectNativeContent(s, tasks) {
  const native = await read(s, 'getSessionState')
  const canvas = tasks.find(item => item.kind === 'canvas'), chat = tasks.find(item => item.kind === 'chat')
  const graph = await read(s, 'getWorkflowForCanvasItem', canvas.id)
  const graphRuntime = await read(s, 'getWorkflowRuntimeSnapshot', { workflowId: graph.id })
  const text = await collectChatText(s, chat.id)
  const textGenerations = await read(s, 'listChatTextGenerations', { workspaceItemId: chat.id })
  const audio = await read(s, 'listChatAudioMessages', { workspaceItemId: chat.id, limit: 100 })
  assert(!audio.nextCursor, 'Supply a representative Chat with at most 100 audio messages for complete readback.')
  const images = (await read(s, 'listImageTasks')).filter(item => item.request.origin.kind === 'chat' && item.request.origin.workspaceItemId === chat.id)
  const imageArtifacts = []
  for (const item of images) imageArtifacts.push({ taskId: item.id, artifacts: await read(s, 'listImageArtifacts', { taskId: item.id }) })
  const videos = (await read(s, 'listVideoTasks')).filter(item => item.conversationId === chat.id)
  return { folders: native.folders, nativeItems: native.workspaceItems, graph, graphRuntime, chat: { ...text, textGenerations, audio, images, imageArtifacts, videos } }
}
function assertContentPreserved(before, after) {
  // Persisted reports are JSON data. Normalize both sides into this module's
  // realm while retaining every JSON field and the full deep comparisons.
  before = jsonData(before); after = jsonData(after)
  assert.deepEqual(after.folders, before.folders, 'Harness membership cannot change legacy folders.')
  assert.deepEqual(after.nativeItems, before.nativeItems, 'Harness membership cannot replace, regroup or rename native tasks.')
  assert.deepEqual(after.graph, before.graph, 'Canvas identity, graph, legacy projectId and editing state must remain intact.')
  assert.deepEqual(after.graphRuntime, before.graphRuntime, 'Canvas generation history must remain intact.')
  assert.deepEqual(after.chat, before.chat, 'Native four-media Chat content, immutable text versions and generation histories must remain intact.')
}
async function verifyMembershipCheckpoint({ s, checkpoint, output }) {
  checkpoint = jsonData(checkpoint)
  const state = await s.snapshot()
  for (const saved of checkpoint.memberships) {
    const current = relation(state, saved.workspaceItemId)
    assert(current); assert.equal(current.id, saved.relationId); assert.equal(current.revision, saved.revision)
    assert.equal(current.projectId ?? null, saved.projectId)
  }
  assert.deepEqual(state.projects.map(item => item.id), checkpoint.projectOrder)
  const actualTitles = await s.page.locator('.creative-project-row span').allTextContents()
  assert.deepEqual(actualTitles, state.projects.map(item => item.value.title), 'Visible parent order must match persisted order.')
  const after = await collectNativeContent(s, checkpoint.tasks)
  assertContentPreserved(checkpoint.nativeContent, after)
  assert.equal(await s.modelRequestCount(), checkpoint.modelRequests, 'Membership restoration cannot submit a model request.')
  if (output) fs.writeFileSync(path.join(output, 'restart-content.json'), JSON.stringify(after, null, 2))
  return { projectOrder: checkpoint.projectOrder, memberships: checkpoint.memberships, contentSha256: digest(after), modelRequests: checkpoint.modelRequests }
}

/** P06 real UI coverage. The caller supplies its running isolated App and two
 * completed native tasks. restart=true explicitly permits one close/relaunch of
 * that same App/profile; no second App or profile is created here. Activity
 * admission and blocked-lease cases belong to the production integration tests.
 */
async function runCreativeHarnessProjectMembershipPackagedAcceptance({ s, sourceProjectId, canvasWorkspaceItemId, chatWorkspaceItemId, output = path.join(s.output, 'project-membership'), restart = false, resumeEvidence }) {
  assert(s?.app && s?.page && sourceProjectId && canvasWorkspaceItemId && chatWorkspaceItemId)
  if (resumeEvidence !== undefined) resumeEvidence = jsonData(resumeEvidence)
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Unique packaged Windows App / production Main / isolated profile. Parent creation, move, detach, join and parent ordering use visible UI. Public preload is read-only.', checks: [], screenshots: [], activeWorkProtection: 'Unrun in this UI helper; verify using production integration tests.', realPaidRequests: 0 }
  if (resumeEvidence) report.resumeEvidence = { ...resumeEvidence, beforeContent: undefined }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const step = async (id, run) => { const row = { id, status: 'Running' }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { save() } }
  const capture = async label => { const file = path.join(output, label + '.png'); await s.page.screenshot({ path: file }); report.screenshots.push(file); save() }
  let checkpoint
  try {
    await s.setSize(1400, 1000)
    const initial = await s.snapshot(), source = initial.projects.find(item => item.id === sourceProjectId)
    assert(source?.value.lifecycle === 'active', 'The source parent must be active.')
    const native = await read(s, 'getSessionState')
    const tasks = [canvasWorkspaceItemId, chatWorkspaceItemId].map(id => native.workspaceItems.find(item => item.id === id))
    assert(tasks.every(Boolean)); assert.equal(tasks[0].kind, 'canvas'); assert.equal(tasks[1].kind, 'chat')
    let destination
    if (resumeEvidence) {
      const previous = resumeEvidence.failedReport
      assert.equal(previous.status, 'Failed', 'Resume requires the preserved Failed original report.')
      const created = previous.checks.find(item => item.id === 'create-destination-parent-through-ui' && item.status === 'Passed')
      assert(created); assert.equal(created.sourceProjectId, sourceProjectId)
      assert(previous.checks.some(item => item.id === 'canvas-move-detach-join-through-visible-membership-picker' && item.status === 'Failed'), 'This resume is restricted to the interrupted Canvas sequence.')
      assert(!previous.checks.some(item => item.id === 'chat-move-detach-join-through-visible-membership-picker'), 'Chat membership must not have started in the original attempt.')
      destination = initial.projects.find(item => item.id === created.destinationProjectId)
      assert(destination?.value.lifecycle === 'active', 'Reuse the exact already created active destination; never create another.')
      assert.equal(relation(initial, tasks[0].id)?.projectId, destination.id, 'The existing Canvas move must still be at the saved destination.')
      assert.equal(relation(initial, tasks[1].id)?.projectId, sourceProjectId, 'The untouched native Chat must still belong to the source.')
      for (const task of tasks) assert.equal(initial.tasks.filter(item => item.value.workspaceItemId === task.id).length, 1)
      const current = await read(s, 'getSessionState')
      if (current.activeWorkspaceItem?.id !== tasks[0].id) await openTask(s, destination.id, tasks[0])
      await button(s, labels.membership).waitFor({ state: 'visible' }); await paint(s)
    } else {
      assert(tasks.every(task => relation(initial, task.id)?.projectId === sourceProjectId))
      await openTask(s, sourceProjectId, tasks[0])
    }
    let baseline = resumeEvidence ? resumeEvidence.beforeContent : await collectNativeContent(s, tasks)
    const modelRequests = await s.modelRequestCount()
    if (resumeEvidence) {
      const currentContent = await collectNativeContent(s, tasks)
      const originalIds = new Set(baseline.nativeItems.map(item => item.id))
      assert.equal(originalIds.size, baseline.nativeItems.length, 'The original native task evidence must have unique identities.')
      assert.equal(new Set(currentContent.nativeItems.map(item => item.id)).size, currentContent.nativeItems.length, 'Current native tasks must have unique identities.')
      const retainedOriginalItems = baseline.nativeItems.map(saved => {
        const current = currentContent.nativeItems.find(item => item.id === saved.id)
        assert(current, 'Every original native task must still exist: ' + saved.id)
        return current
      })
      assertContentPreserved(baseline, { ...currentContent, nativeItems: retainedOriginalItems })
      report.originalBeforeContentSha256 = digest(baseline)
      report.resumeAdditionalNativeWorkspaceItemIds = currentContent.nativeItems.filter(item => !originalIds.has(item.id)).map(item => item.id)
      // Other completed acceptance cases may have added native tasks while the
      // first membership attempt was paused. Include them in the strict full
      // baseline for every subsequent membership and restart comparison.
      baseline = currentContent
      report.modelRequestBaselineScope = 'Resume entry; the original failed report did not persist an earlier model request count.'
      await step('reuse-existing-destination-and-completed-canvas-move', async () => ({ sourceProjectId, destinationProjectId: destination.id, canvasMembership: relation(initial, tasks[0].id), chatMembership: relation(initial, tasks[1].id), originalBeforeContentSha256: report.originalBeforeContentSha256, additionalNativeWorkspaceItemIds: report.resumeAdditionalNativeWorkspaceItemIds, baselineContentSha256: digest(baseline), modelRequests, newParentCreated: false, repeatedCanvasMove: false, originalMovedCanvasScreenshot: resumeEvidence.failedReport.screenshots.find(file => path.basename(file) === 'canvas-moved-to-destination.png') }))
    }
    assert(baseline.graph.nodes.length, 'Use the completed representative Canvas, not an empty manufactured task.')
    assert(baseline.chat.messages.length && baseline.chat.versions.some(item => item.versions.length), 'Use native persisted Chat content and version history.')
    fs.writeFileSync(path.join(output, 'before-content.json'), JSON.stringify(baseline, null, 2))
    if (!resumeEvidence) await step('create-destination-parent-through-ui', async () => {
      await openProject(s, sourceProjectId)
      await click(s, button(s, /^(新建项目|New project)$/u).first(), 'new destination parent')
      const title = 'Membership ' + randomUUID().slice(0, 8)
      await s.page.getByRole('textbox', { name: /^(项目名称|Project name)$/u, exact: true }).fill(title)
      await click(s, button(s, /^(建立项目|Create project)$/u), 'create destination parent')
      destination = await waitFor(async () => (await s.snapshot()).projects.find(item => item.value.title === title), 'destination parent')
      return { sourceProjectId, destinationProjectId: destination.id }
    })
    for (const task of tasks) await step(task.kind + '-move-detach-join-through-visible-membership-picker', async () => {
      const resumingMovedCanvas = !!resumeEvidence && task.kind === 'canvas'
      if (!resumingMovedCanvas) await openTask(s, sourceProjectId, task)
      else assert.equal((await read(s, 'getSessionState')).activeWorkspaceItem?.id, task.id)
      const transitions = []
      if (!resumingMovedCanvas) {
        transitions.push(await moveActiveTask(s, task, destination))
        await capture(task.kind + '-moved-to-destination')
      }
      transitions.push(await moveActiveTask(s, task, undefined))
      await capture(task.kind + '-independent-task')
      transitions.push(await moveActiveTask(s, task, source))
      assert.equal((await s.snapshot()).tasks.filter(item => item.value.workspaceItemId === task.id).length, 1, 'A native task has one membership identity.')
      return { workspaceItemId: task.id, resumedAfterExistingDestinationMove: resumingMovedCanvas, transitions }
    })
    await step('parent-order-and-native-content-retention', async () => {
      await openProject(s, destination.id)
      await click(s, button(s, labels.context), 'open destination metadata')
      const before = await s.snapshot(), index = before.projects.findIndex(item => item.id === destination.id)
      assert(index > 0, 'A newly created parent must have an earlier neighbor for the visible move-up operation.')
      const beforeOrder = before.projects.map(item => item.id), expected = [...beforeOrder]
      ;[expected[index - 1], expected[index]] = [expected[index], expected[index - 1]]
      await click(s, button(s, /^(上移项目|Move project up)$/u), 'move destination parent up')
      const state = await waitFor(async () => { const state = await s.snapshot(); return JSON.stringify(state.projects.map(item => item.id)) === JSON.stringify(expected) && state }, 'persisted parent order')
      await capture('project-order-and-membership')
      const after = await collectNativeContent(s, tasks); assertContentPreserved(baseline, after)
      assert.equal(await s.modelRequestCount(), modelRequests)
      checkpoint = { tasks, nativeContent: after, modelRequests, projectOrder: state.projects.map(item => item.id), memberships: tasks.map(task => { const current = relation(state, task.id); return { relationId: current.id, workspaceItemId: task.id, projectId: current.projectId ?? null, revision: current.revision } }) }
      fs.writeFileSync(path.join(output, 'checkpoint.json'), JSON.stringify(checkpoint, null, 2))
      return { projectOrderBefore: beforeOrder, projectOrderAfter: checkpoint.projectOrder, contentSha256: digest(after), retainedLegacyFolders: baseline.folders.map(item => item.id), retainedNativeTasks: baseline.nativeItems.map(item => item.id), modelRequests }
    })
    await closeContext(s)
    if (restart) await step('same-profile-restart-preserves-order-content-and-membership', async () => {
      await s.close(); await s.launch(); await openProject(s, sourceProjectId)
      const receipt = await verifyMembershipCheckpoint({ s, checkpoint, output })
      await capture('same-profile-restart-preserved')
      return receipt
    })
    else report.checks.push({ id: 'same-profile-restart-preserves-order-content-and-membership', status: 'Unrun', reason: 'Caller owns App restart sequencing. checkpoint.json is ready for verifyMembershipCheckpoint after the caller restarts this same profile.' })
    report.status = restart ? 'Passed' : 'Unrun'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(() => {}); throw error }
  finally { report.finishedAt = new Date().toISOString(); save() }
  return { report, checkpoint }
}

/** Continue the known first-attempt picker failure without repeating the parent
 * creation or the already persisted Canvas move. Evidence accepts JSON file
 * paths or report objects; objects are normalized into this CommonJS realm.
 * A separate output directory preserves the original Failed report unchanged.
 */
async function resumeCreativeHarnessProjectMembershipPackagedAcceptance({ s, failedReport, beforeContent, sourceProjectId, canvasWorkspaceItemId, chatWorkspaceItemId, output = path.join(s.output, 'project-membership-resume-' + randomUUID().slice(0, 8)), restart = false }) {
  assert(failedReport && beforeContent, 'Pass the preserved Failed report and its before-content.json evidence.')
  const previous = evidenceData(failedReport), baseline = evidenceData(beforeContent)
  assert.equal(previous.status, 'Failed')
  if (typeof failedReport === 'string') assert.notEqual(path.resolve(output, 'report.json').toLowerCase(), path.resolve(failedReport).toLowerCase(), 'Resume output cannot overwrite the original Failed report.')
  if (typeof beforeContent === 'string') assert.notEqual(path.resolve(output, 'before-content.json').toLowerCase(), path.resolve(beforeContent).toLowerCase(), 'Resume output cannot overwrite the original native-content evidence.')
  return runCreativeHarnessProjectMembershipPackagedAcceptance({ s, sourceProjectId, canvasWorkspaceItemId, chatWorkspaceItemId, output, restart, resumeEvidence: { failedReport: previous, beforeContent: baseline, ...(typeof failedReport === 'string' ? { failedReportFile: path.resolve(failedReport) } : {}), ...(typeof beforeContent === 'string' ? { beforeContentFile: path.resolve(beforeContent) } : {}) } })
}

module.exports = { runCreativeHarnessProjectMembershipPackagedAcceptance, resumeCreativeHarnessProjectMembershipPackagedAcceptance, verifyMembershipCheckpoint }
