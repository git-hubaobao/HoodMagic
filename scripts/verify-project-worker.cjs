'use strict'
// Usage: node scripts/verify-project-worker.cjs (existing out/, no build or downloads).
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const { root, build, fileHash, runtime, launch } = require('./project-canvas-fixtures/worker-electron.cjs')
const { verifyJournal, verifyHistory } = require('./project-canvas-fixtures/worker-journal.cjs')
const { provider, objective, original, revised, untouched, answer } = require('./project-canvas-fixtures/worker-model.cjs')
fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
const run = fs.mkdtempSync(path.join(root, 'tmp/project-worker-'))
const output = path.join(root, 'output', path.basename(run)); fs.mkdirSync(output, { recursive: true })
const report = { status: 'Blocked', checks: [], scope: 'Existing out; isolated Electron, real Main and built-in agent; loopback scripted text only. No paid models, external media or packaging.' }
const ctx = { run, output, report }
const file = path.join(run, 'worker.hoodcreative')
const undoLabels = ['撤销本次更改', 'Undo this change']
const stage = name => { report.stage = name; console.log(name) }
const passed = name => { report.checks.push(name); console.log('OK:', name) }
const request = (driver, input) => driver.evaluate(async input => {
  const response = await window.videoTool.creative(input)
  if (response.error) throw Error(JSON.stringify(response.error))
  return response.snapshot ?? response.result
}, input)
async function board(driver) {
  const snapshot = await request(driver, { type: 'snapshot' })
  assert.equal(snapshot.projects.length, 1); assert.equal(snapshot.sessions.length, 1)
  assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas'])
  const projectId = snapshot.projects[0].id, sessionId = snapshot.sessions[0].id, boardId = snapshot.tasks[0].value.workspaceItemId
  assert.equal(snapshot.tasks[0].value.sessionId, sessionId)
  const scope = { projectId, sessionId, boardId, selectionRevision: 0 }
  return { scope, snapshot, graph: () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), boardId),
    list: () => request(driver, { type: 'canvasWorker', action: 'list', ...scope }) }
}
async function save(driver, scope, phase) {
  const saved = await request(driver, { type: 'saveProjectFile', projectId: scope.projectId, operationId: randomUUID() })
  assert.equal(saved.projectId, scope.projectId); assert.equal(saved.taskCount, 1)
  const copy = path.join(run, `${phase}.hoodcreative`)
  fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL)
  report[`${phase}File`] = { sha256: fileHash(copy), bytes: fs.statSync(copy).size }
  passed(`save ${phase}`)
  return copy
}
async function visibleGraph(driver, workflow) {
  await wait(() => driver.evaluate(graph => {
    const board = document.querySelector('.canvas-workbench')
    return board?.dataset.workflowId === graph.id && Number(board.dataset.workflowRevision) === graph.revision &&
      graph.nodes.every(node => board.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"] .prompt-mention-editor-surface`)?.innerText === node.data.text)
  }, workflow), 'two visible prompt editors at the saved graph revision')
}
async function openBoard(driver, scope, workflow) {
  await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
  const selector = `[data-workspace-item-id="${scope.boardId}"]`
  const active = await wait(() => driver.evaluate((id, selector) => document.querySelector('.canvas-workbench')?.dataset.workspaceId === id ? 'ready' : document.querySelector(selector) && 'select', scope.boardId, selector), 'main board navigation')
  if (active === 'select') await driver.click(selector)
  await visibleGraph(driver, workflow)
  await driver.click('.creative-canvas-dock-toggle')
  await wait(() => driver.find('.board-agent-composer textarea'), 'right rail')
}
async function exercise(driver, trace) {
  stage('Seed synthetic prompts via public native Canvas IPC')
  const { scope, graph, list } = await board(driver)
  trace.scope = scope
  const settings = await request(driver, { type: 'settings' })
  await request(driver, { type: 'saveSettings', operationId: randomUUID(), expectedRevision: settings.revision,
    settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } })
  const empty = await graph(); assert.equal(empty.nodes.length, 0)
  const seed = { workflowId: empty.id, expectedGraphRevision: empty.revision, commandId: randomUUID(), operations: [{ type: 'add_nodes',
    nodes: [original, untouched].map((text, i) => ({ id: `seed-${i}`, type: 'prompt', position: { x: 80 + i * 400, y: 80 }, data: { label: `Prompt ${i}`, text } })) }] }
  await driver.evaluate(input => window.videoTool.applyCanvasCommand(input), seed)
  const before = await graph(), target = before.nodes[0].id
  assert.equal(before.nodes.length, 2); assert.deepEqual((await list()).workers, [])
  stage('Open board, attach first node to right rail')
  await openBoard(driver, scope, before)
  await driver.click(`.react-flow__node[data-id="${target}"]`)
  await driver.click('.canvas-workbench button', ['附加选中节点', 'Attach selected node'])
  await wait(() => driver.evaluate(() => /仅可修改所选的 1|Only selected nodes can be edited \(1\)/.test(document.querySelector('.board-agent')?.innerText)), 'one attached node')
  await driver.click('.board-agent-composer textarea'); await driver.type(objective)
  await driver.capture('attached')
  stage('Delegate from right rail')
  await driver.click('.board-agent-composer .primary-button')
  const worker = await wait(async () => {
    if (ctx.fixture.diagnostics.firstError) throw Error(JSON.stringify(ctx.fixture.diagnostics.firstError))
    const result = await list(), work = result.workers[0]
    trace.lastList = result
    if (!work) {
      const alert = await driver.evaluate(() => document.querySelector('.board-agent [role=alert]')?.textContent)
      if (alert) throw Error(alert)
      return false
    }
    assert.equal(result.workers.length, 1)
    if (!['queued','running','ready','succeeded'].includes(work.state)) throw Error(`Unexpected worker state ${work.state}`)
    return work.state === 'succeeded' && work
  }, 'verified worker result', 60000)
  assert.notEqual(worker.historical, true)
  assert.equal(worker.objective, objective); assert.equal(worker.answer, answer)
  const after = await graph()
  assert.equal(after.revision, before.revision + 1)
  assert.deepEqual(after.nodes, [{ ...before.nodes[0], data: { ...before.nodes[0].data, text: revised } }, before.nodes[1]])
  assert.equal(report.applied.revision, after.revision)
  assert.deepEqual(worker.batch, { operationId: report.applied.operationId, workflowRevision: after.revision, changedNodeIds: [target], canRollback: true, rolledBack: false })
  assert.equal(after.appliedCanvasCommands.at(-1).commandId, worker.batch.operationId)
  assert.deepEqual(report.model.map(t => t.emit).filter(Boolean), ['canvas_read', 'canvas_apply'])
  passed('UI worker, restricted tools, linked native receipt, only selected prompt changed')
  await wait(() => driver.find('.board-agent-log article button', undoLabels), 'undo available')
  await visibleGraph(driver, after)
  await driver.capture('published')
  stage('Save after publication')
  report.publishedPath = await save(driver, scope, 'published')
  stage('Manual takeover and release')
  await driver.click('.board-agent header button', ['停止并接管', 'Stop and take over'])
  await wait(async () => (await list()).takenOver, 'takeover')
  assert.equal((await list()).workers[0].batch.canRollback, false)
  await driver.click('.board-agent header button', ['解除接管', 'Release'])
  await wait(async () => (await list()).workers[0].batch.canRollback, 'release')
  assert.deepEqual(await graph(), after); assert.equal(report.model.length, 3)
  passed('Takeover disables rollback; release does not replay the worker')
  stage('Right rail rollback with lost acknowledgement')
  await driver.main(()=>{
    const audit=globalThis.__mediaInAppAudit
    audit.rollbacks=[]
    for(const [channel,handler] of audit.electron.ipcMain._invokeHandlers){
      if(!channel.includes('creative')) continue
      audit.electron.ipcMain._invokeHandlers.set(channel,async(event,...args)=>{
        const value=await handler(event,...args)
        if(args[0]?.type==='canvasWorker' && args[0].action==='rollback'){
          audit.rollbacks.push(args[0].operationId)
          if(audit.rollbacks.length===1)throw Error('Fixture dropped committed rollback acknowledgement')
        }
        return value
      })
    }
  })
  await driver.click('.board-agent-log article button', undoLabels)
  await wait(async () => {
    const result = await list(); trace.rollback = result
    return result.workers[0]?.batch?.rolledBack
  }, 'rollback receipt')
  await wait(()=>driver.evaluate(()=>/未确认撤销|unconfirmed|could not confirm/i.test(document.querySelector('.board-agent')?.innerText)),'uncertain rollback surfaced')
  await driver.capture('unconfirmed')
  await driver.click('.board-agent-refresh')
  await wait(()=>driver.evaluate(()=>/已撤销|Undone/.test(document.querySelector('.board-agent-log')?.innerText)),'refresh committed rollback')
  trace.rollbackSubmissions=await driver.main(()=>globalThis.__mediaInAppAudit.rollbacks)
  assert.equal(trace.rollbackSubmissions.length,1)
  passed('Lost rollback acknowledgement, refresh by original identity, no repeated write')
  const restored = await graph()
  assert.equal(restored.revision, after.revision + 1); assert.deepEqual(restored.nodes, before.nodes)
  assert.equal(trace.rollback.workers[0].batch.canRollback, false)
  assert.equal(trace.rollback.workers[0].workItemId, worker.workItemId)
  await wait(() => driver.evaluate(() => /已撤销|Undone/.test(document.querySelector('.board-agent-log')?.innerText)), 'rollback in UI')
  await visibleGraph(driver, restored)
  await driver.capture('undone')
  passed('Right rail CAS rollback restored original nodes')
  stage('Save after rollback')
  const previous = fileHash(file)
  try {
    report.undonePath = await save(driver, scope, 'undone')
    stage('Protect a human edit after receipt recovery')
    await driver.click('.board-agent header button',['停止并接管','Stop and take over'])
    await wait(async()=>(await list()).takenOver,'human owns board')
    const human='Manual edit after recovery'
    const node=restored.nodes[0]
    await driver.evaluate(input=>window.videoTool.applyCanvasCommand(input),{
      workflowId:restored.id,expectedGraphRevision:restored.revision,commandId:randomUUID(),
      operations:[{type:'replace_nodes',nodes:[{...node,data:{...node.data,text:human}}]}]
    })
    const manual=await graph()
    assert.equal(manual.nodes[0].data.text,human)
    await driver.click('.board-agent header button',['解除接管','Release'])
    await wait(async()=>!(await list()).takenOver,'release board')
    await driver.click('.board-agent-refresh')
    assert.deepEqual(await graph(),manual)
    assert.equal(report.model.length,3)
    passed('Human command survived takeover, release and read-only refresh')
  }
  catch (error) {
    trace.previousCheckpointPreserved = fileHash(file) === previous
    trace.rollbackStillPresent = JSON.stringify(await graph()) === JSON.stringify(restored)
    throw error
  }
}
async function reopen(phase, source, text) {
  stage(`Fresh profile from ${phase} file only`)
  await launch(ctx, phase, source, async (driver, trace) => {
    const { scope, graph, list, snapshot } = await board(driver)
    trace.scope = scope
    const restored = await graph()
    assert.deepEqual(restored.nodes.map(n => n.data.text), [text, untouched])
    assert.deepEqual(scope, report.create.scope)
    assert.equal(snapshot.work.length, 0)
    trace.history = snapshot.documents.filter(row => row.value.documentKind === 'canvas_worker_history').map(row => row.value)
    const rolledBack = phase === 'undone'
    const expected = verifyHistory(report.create, trace.history, restored, rolledBack)
    passed(`${phase}: graph and archived publication${rolledBack ? ' + inverse receipt' : ''}`)
    const result = trace.list = await list()
    assert.equal(result.takenOver, false)
    assert.equal(result.workflowRevision, restored.revision)
    await openBoard(driver, scope, restored)
    await wait(() => driver.find('.board-agent-log'), 'reopened worker list')
    assert.deepEqual(result.workers, [expected])
    trace.rail = await wait(() => driver.evaluate(() => {
      const history = document.querySelector('.board-agent-log .board-agent-history[open]')
      const items = document.querySelectorAll('.board-agent-log article')
      if (items.length !== 1 || !history?.contains(items[0]) || !items[0].getClientRects().length) return false
      return { title: history.querySelector('summary')?.innerText, text: items[0].innerText, buttons: items[0].querySelectorAll('button').length }
    }), 'one visible historical worker')
    assert.match(trace.rail.title, /只读|read-only/i)
    assert(trace.rail.text.includes(objective) && trace.rail.text.includes(answer))
    assert.equal(/已撤销|Undone/i.test(trace.rail.text), rolledBack)
    assert.equal(trace.rail.buttons, 0)
    await driver.capture(`${phase}-reopened`)
    // A well-formed IPC request with a file receipt alone is never authority.
    trace.rejectedActions = []
    for (const control of [{ action: 'rollback', sourceOperationId: expected.batch.operationId,
      expectedWorkflowRevision: expected.batch.workflowRevision }, { action: 'stop' }]) {
      await assert.rejects(request(driver, { type: 'canvasWorker', ...scope, operationId: randomUUID(), workItemId: expected.workItemId, ...control }),
        /hoodmagic_creative_error:.*"code":"(?:assistant_operation_failed|canvas_worker_scope_invalid)"/)
      assert.deepEqual(await graph(), restored)
      assert.deepEqual(await list(), result)
      assert.deepEqual((await request(driver, { type: 'snapshot' })).work, [])
      trace.rejectedActions.push(control.action)
    }
  })
  passed(`Cold reopen ${phase}, read-only right rail, rollback and stop denied, no live work`)
}
async function main() {
  stage('Existing out and embedded engines')
  report.build = build(); report.runtime = await runtime(run)
  ctx.fixture = await provider(report)
  report.status = 'Failed'
  const failures = []
  try { await launch(ctx, 'create', file, exercise) } catch (error) { failures.push(`${report.stage}: ${error.stack}`) }
  if (report.create?.rollback?.workers[0]?.batch?.rolledBack) {
    try {
      verifyJournal(run, report.create)
      passed('SQLite delegation, native built-in agent parent/child and exact published inverse verified')
    } catch (error) { failures.push(`Journal: ${error.stack}`) }
  }
  for (const [phase, source, text] of [['published',report.publishedPath,revised], ['undone',report.undonePath,original]]) {
    if (source) try { await reopen(phase, source, text) } catch (error) { failures.push(`${report.stage}: ${error.stack}`) }
  }
  if (report.applied && report.model.length !== 3) failures.push('Unexpected model invocation or replay')
  if (failures.length) throw Error(failures.join('\n'))
  report.status = 'Passed'
}
console.log(output)
main().catch(error => { report.error = error.stack; process.exitCode = 1 }).finally(async () => {
  if (ctx.fixture) await ctx.fixture.close()
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(report.status, report.error ?? '')
})
