'use strict'

// Independent actual-package slice. The caller owns the running, isolated
// autonomyPackage; this module neither launches nor kills any process.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { DatabaseSync } = require('node:sqlite')
const native = require('./creative-native-tools-package-qa.cjs')
const ui = require('./creative-assistant-autonomy-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const rx = (zh, en) => new RegExp(`^(${zh}|${en})$`, 'u')
const button = (p, label) => p.getByRole('button', { name: label, exact: true })
const request = p => p.getByRole('textbox', { name: rx('创作需求', 'Creative request'), exact: true })

function findDatabase(profile) {
  const files = []
  const walk = (directory, depth) => {
    if (depth > 5) return
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isFile() && ['generation.sqlite', 'generation-runtime.sqlite'].includes(entry.name)) files.push(file)
      else if (entry.isDirectory()) walk(file, depth + 1)
    }
  }
  walk(profile, 0); assert.equal(files.length, 1, 'Read only this owned profile generation SQLite file.')
  return files[0]
}
function readOperations(database, projectId) {
  const db = new DatabaseSync(database, { readOnly: true })
  try { return db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=? ORDER BY id').all(projectId).map(row => ({ id: row.id, revision: row.revision, value: JSON.parse(row.value_json) })) }
  finally { db.close() }
}

async function run(t) {
  assert(t?.s?.page && t?.ux && t?.r2 && t?.check, 'Pass the current live autonomyPackage.')
  const p = t.s.page, prior = t.ux.selectCalls
  const { createAutonomyCanvasScenario, AUTONOMY_CANVAS_GOAL_TEXT } = await import(pathToFileURL(path.join(__dirname, 'creative-assistant-autonomy-canvas-scenario.mjs')).href)
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const result = { status: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', startedAt: new Date().toISOString(), calls: [] }
  const marker = 'R2_CANVAS_MANUAL_REREAD', manualText = '蓝色产品主体 · 人工保存后继续编辑，保持原生节点身份。'
  let chain, reread, pending, readStage = 0, loaded
  t.ux.selectCalls = async context => {
    if (context.userText.includes(marker)) {
      if (pending) {
        const receipt = creativeScenarioReplies(context.body).get(pending.id)
        if (!receipt) return [pending]
        assert(!receipt.error, JSON.stringify(receipt)); result.calls.push({ tool: pending.function.name, receipt })
        if (readStage === 1) loaded = receipt.result ?? receipt
        if (readStage === 2) { const schema = receipt.result ?? receipt; assert.equal(schema.hasMore, false); JSON.parse(schema.text) }
        if (readStage === 3) { reread = receipt.result ?? receipt; assert.equal(reread.nodes.find(node => node.id === result.promptNodeId).data.text, manualText) }
        pending = undefined
      }
      const steps = [
        ['native_load_modules', { modules: ['canvas'], toolNames: ['canvas_read'] }],
        ['native_schema_read', () => ({ toolName: 'canvas_read', schemaType: 'input', expectedSchemaHash: loaded.tools.find(tool => tool.name === 'canvas_read').schemaHash, offset: 0, limit: 8000 })],
        ['canvas_read', () => ({ workflowId: chain.state.workflowId })],
      ], step = steps[readStage++]
      if (!step) return []
      pending = context.call(step[0], typeof step[1] === 'function' ? step[1]() : step[1]); return [pending]
    }
    if (!context.userText.includes(AUTONOMY_CANVAS_GOAL_TEXT)) return prior(context)
    if (!chain) {
      const line = context.userText.split('\n').find(line => line.startsWith('{"fullManifest":'))
      assert(line, 'Read the actual Main context envelope; never invent the user operation ID.')
      const envelope = JSON.parse(line).context
      assert.equal(envelope.admission.goal.text, AUTONOMY_CANVAS_GOAL_TEXT)
      chain = createAutonomyCanvasScenario({ rootTurnId: envelope.admission.goal.operationId, originalText: AUTONOMY_CANVAS_GOAL_TEXT })
    }
    return chain.scenario.selectCalls(context)
  }
  const save = () => fs.writeFileSync(path.join(t.output, 'canvas-autonomy-package.json'), JSON.stringify(result, null, 2) + '\n')
  try {
    await t.s.setSize(1280, 820)
    await t.s.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html')).webContents.setZoomFactor(1))
    await ui.selectConversation(t, t.r2.sessionId || t.identity.sessionId)
    await native.policy(t, 'automatic')
    const beforeSessions = (await t.s.snapshot()).sessions.map(row => row.id)
    await t.s.click(button(p, rx('新会话', 'New chat')).first(), 'create an actual isolated conversation for the automatic native goal')
    const session = await waitFor(async () => (await t.s.snapshot()).sessions.find(row => !beforeSessions.includes(row.id) && row.value.role === 'primary'), 'new actual Canvas goal conversation')
    await ui.selectConversation(t, session.id); t.r2.sessionId = session.id; t.r2.projectId = session.projectId
    result.sessionId = session.id; result.projectId = session.projectId
    const beforeTasks = (await t.s.snapshot()).tasks.filter(row => row.projectId === session.projectId).map(row => row.id)
    await t.check('A01-A02-A06-A07-A08-actual-package-goal-only-native-canvas-and-automatic-missing-edge-repair', async () => {
      assert.equal(await p.getByTestId('creative-composer').count(), 1)
      await request(p).fill(AUTONOMY_CANVAS_GOAL_TEXT)
      await t.s.click(button(p, rx('发送', 'Send')), 'send only the full creative goal from the actual bottom input')
      await waitFor(async () => {
        const value = (await t.api({ type: 'readiness', sessionId: session.id })).result
        if (['failed', 'failed_before_submit', 'reconciliation_required'].includes(value.run.state)) throw Error(JSON.stringify(value.run))
        return chain?.state.completedRepair && value.run.state === 'completed'
      }, 'actual Main automatically dispatches its one missing-edge repair and finishes', 150000)
      const state = chain.state, graph = await p.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), state.taskId)
      assert.equal(graph.id, state.workflowId); assert.equal(graph.nodes.length, 2); assert.equal(graph.edges.length, 1)
      assert.equal(state.calls.filter(row => row.name === 'project_create_task').length, 1)
      assert.equal(state.calls.filter(row => row.name === 'canvas_apply').length, 2)
      assert.equal(state.calls.filter(row => /generate|submit/u.test(row.name)).length, 0)
      assert(state.rootReplyEnded && state.repairRequestSeen)
      const snapshot = await t.s.snapshot(), newTasks = snapshot.tasks.filter(row => row.projectId === session.projectId && !beforeTasks.includes(row.id))
      assert.equal(newTasks.length, 1); assert.equal(newTasks[0].value.workspaceItemId, state.taskId)
      assert.equal(snapshot.documents.filter(row => row.projectId === session.projectId && row.value.sessionId === session.id && row.value.kind === 'decision').length, 0)
      const database = findDatabase(t.s.profile), operations = readOperations(database, session.projectId), root = operations.find(row => row.id === state.rootTurnId), repairs = operations.filter(row => row.value.repairOf === state.rootTurnId)
      assert.equal(root.value.nativeGoal.version, 2); assert.equal(root.value.nativeGoal.admission.kind, 'policy_admitted')
      assert.equal(root.value.goalAssessment.complete, false); assert.equal(repairs.length, 1); assert.equal(repairs[0].value.goalAssessment.complete, true)
      assert.equal(repairs[0].value.frozenInput.nativeGoalText, AUTONOMY_CANVAS_GOAL_TEXT)
      const budget = operations.find(row => row.id === 'goal-progress:' + state.rootTurnId)
      assert.equal(budget.value.attempts.length, 1)
      const rootProgress = operations.find(row => row.value.kind === 'runtime_progress' && row.value.inputOperationId === root.id)
      const repairProgress = operations.find(row => row.value.kind === 'runtime_progress' && row.value.inputOperationId === repairs[0].id)
      assert(rootProgress && repairProgress, 'Both exact input progress records must exist.')
      assert.equal(budget.value.runtimeProgress.ownerOperationId, repairs[0].id)
      assert.equal(budget.value.runtimeProgress.state.inputId, repairs[0].value.inputId)
      assert.equal(budget.value.runtimeProgress.state.observations, repairProgress.value.state.observations)
      assert(repairProgress.value.state.observations > rootProgress.value.state.observations, 'A real automatic repair must inherit, then advance the root observation counter.')
      for (const schema of rootProgress.value.state.loadedSchemas ?? []) assert(repairProgress.value.state.loadedSchemas.includes(schema), 'A repair must preserve every already observed schema identity.')
      result.rootProgressBudget = { budget, rootProgress, repairProgress, originalIdentityPreserved: true, counterDidNotReset: true }
      assert.deepEqual((await t.api({ type: 'effectGates', projectId: session.projectId, sessionId: session.id })).result, [])
      result.chain = state; result.initialGraph = graph; result.database = database; result.rootAssessment = root.value.goalAssessment; result.repairAssessment = repairs[0].value.goalAssessment; result.repairOperationId = repairs[0].id
      await t.capture('r2-canvas-autonomous-goal-and-repaired-native-result'); save()
      return { rootTurnId: state.rootTurnId, taskId: state.taskId, workflowId: state.workflowId, repairs: repairs.length, manualApprovalCount: 0, schemaReads: state.schemaReads, finalGraph: graph, database, rootProgressBudget: result.rootProgressBudget, boundary: 'Actual EXE bottom input + production Main/SQLite/official OpenCode. Scripted model uses actual discovery/schema/diagnostic receipts; Main alone creates the missing-work input. No direct native writes or media submission by this driver.' }
    })
    await t.check('M02-M03-actual-package-assistant-canvas-location-human-save-and-assistant-reread-current-version', async () => {
      const state = chain.state, card = p.locator(`.creative-artifact-card[data-object-kind=workflow][data-object-id="${state.workflowId}"]`).last()
      await card.waitFor()
      await t.s.click(button(card, rx('打开编辑', 'Open to edit')), 'locate the exact assistant-created native Canvas from its actual result card')
      const prompt = result.initialGraph.nodes.find(node => node.type === 'prompt'); assert(prompt)
      result.promptNodeId = prompt.id
      const editor = p.locator(`.react-flow__node[data-id="${prompt.id}"] .prompt-mention-editor-surface`)
      await editor.waitFor(); assert.equal(await editor.getAttribute('contenteditable'), 'true')
      assert((await editor.textContent()).includes('蓝色产品主体'))
      await editor.fill(manualText)
      await t.capture('r2-canvas-actual-native-prompt-human-edit')
      await t.s.click(p.locator('.app-navigation-rail').getByRole('button', { name: rx('创作助手', 'Creative Assistant'), exact: true }), 'leave the actual Canvas editor through its production save barrier')
      await ui.selectConversation(t, session.id)
      const human = await p.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), state.taskId)
      assert.equal(human.id, state.workflowId); assert(human.revision > result.initialGraph.revision)
      assert.equal(human.nodes.find(node => node.id === prompt.id).data.text, manualText)
      assert.deepEqual(human.nodes.map(node => node.id), result.initialGraph.nodes.map(node => node.id)); assert.deepEqual(human.edges, result.initialGraph.edges)
      const users = (await t.s.snapshot()).sessions.find(row => row.id === session.id).value.messages.filter(row => row.role === 'user').map(row => row.turnId)
      await request(p).fill(marker + ' 请只读取刚才同一画板的当前保存版本，确认人工修改内容和节点连接；不要创建、改写或生成媒体。')
      await t.s.click(button(p, rx('发送', 'Send')), 'ask the actual assistant to reread the manually saved native version')
      await waitFor(async () => {
        const value = (await t.api({ type: 'readiness', sessionId: session.id })).result
        return reread && value.run.state === 'completed'
      }, 'actual runtime reads the new Main revision', 90000)
      assert.equal(reread.id, human.id); assert.equal(reread.revision, human.revision); assert.deepEqual(reread.nodes, human.nodes); assert.deepEqual(reread.edges, human.edges)
      const afterUsers = (await t.s.snapshot()).sessions.find(row => row.id === session.id).value.messages.filter(row => row.role === 'user' && !users.includes(row.turnId))
      assert.equal(afterUsers.length, 1)
      result.humanGraph = human; result.reread = reread
      await t.capture('r2-canvas-assistant-read-human-saved-revision'); save()
      return { nativeTaskId: state.taskId, workflowId: state.workflowId, nodeId: prompt.id, beforeRevision: result.initialGraph.revision, humanRevision: human.revision, assistantReadRevision: reread.revision, exactSameNodeAndEdgeIds: true, realNativeResultCard: true, editorLeaveSaved: true }
    })
    result.status = 'Passed'; result.finishedAt = new Date().toISOString(); save(); return result
  } catch (error) { result.status = 'Failed'; result.error = String(error.stack ?? error); if (chain) result.chain = chain.state; save(); throw error }
  finally { t.ux.selectCalls = prior; t.save() }
}

module.exports = { run }
