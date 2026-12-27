'use strict'
// Run with `node scripts/verify-project-plan.cjs` against an existing app out/.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { launch, root, build, fileHash, scenarios } = require('./project-canvas-fixtures/plan-electron.cjs')
const { install } = require('./project-canvas-fixtures/provider.cjs')
const { save } = require('./project-canvas-fixtures/reopen.cjs')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const base = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'plan-')), output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'build', realAPI: 'Unrun', checks: [] }
const stage = label => { report.stage = label; console.log(label) }
const passed = label => { report.checks.push(label); console.log('Passed:', label) }
const request = (driver, input) => driver.evaluate(async input => {
  const response = await window.videoTool.creative(input)
  if (response.error) throw Error(JSON.stringify(response.error))
  return response.snapshot ?? response.result
}, input)
async function board(driver) {
  const snapshot = await request(driver, { type: 'snapshot' })
  assert.equal(snapshot.projects.length, 1); assert.equal(snapshot.sessions.length, 1)
  assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas'])
  const task = snapshot.tasks[0], parent = { projectId: snapshot.projects[0].id, sessionId: snapshot.sessions[0].id }
  assert.equal(task.value.sessionId, parent.sessionId)
  const selection = await request(driver, { type: 'canvasIntent', action: 'selection', ...parent })
  assert.deepEqual(selection.target, { boardId: task.value.workspaceItemId, taskId: task.id, taskRevision: task.revision })
  const scope = { ...parent, boardId: selection.target.boardId, selectionRevision: selection.selectionRevision }
  const graph = () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), scope.boardId)
  const plan = action => request(driver, { type: 'canvasPlan', ...scope, ...action })
  return { scope, graph, plan }
}

async function select(driver, scope, graph) {
  await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
  const selector = `[data-workspace-item-id="${scope.boardId}"]`
  const active = await wait(() => driver.evaluate((id, selector) => document.querySelector('.canvas-workbench')?.dataset.workspaceId === id ? 'ready' : document.querySelector(selector) && 'select', scope.boardId, selector), 'main board')
  if (active === 'select') await driver.click(selector)
  await wait(() => driver.evaluate((id, revision) => {
    const board = document.querySelector('.canvas-workbench')
    return board?.dataset.workflowId === id && Number(board.dataset.workflowRevision) === revision
  }, graph.id, graph.revision), 'saved graph revision')
  await driver.click('.creative-canvas-dock-toggle')
  await wait(() => driver.find('.board-agent-log'), 'board agent')
  await driver.click('.canvas-workbench .react-flow__controls-fitview')
  await driver.delay(450)
  for (const [i, { id }] of report.targets.entries()) {
    const node = `.react-flow__node[data-id="${id}"]`
    const { x, y } = (await driver.find(node)).point
    const modifiers = i ? ['control'] : []
    if (i) await driver.input([{ type: 'keyDown', keyCode: 'Control', modifiers }])
    await driver.input([{ type: 'mouseMove', x, y, modifiers }, { type: 'mouseDown', button: 'left', clickCount: 1, x, y, modifiers },
      { type: 'mouseUp', button: 'left', clickCount: 1, x, y, modifiers }])
    if (i) await driver.input([{ type: 'keyUp', keyCode: 'Control' }])
    await wait(() => driver.evaluate(count => document.querySelectorAll('.react-flow__node.selected').length === count, i+1), `selected ${i+1} targets`, 4000)
  }
  await driver.click('.canvas-workbench button', ['附加选中节点（3）', 'Attach selected nodes (3)'])
  await driver.click('.board-agent .canvas-plan-list button', ['预检所选生成节点 (3)', 'Preflight selection (3)'])
}

async function inspect(driver, trace, receipt, historical) {
  assert.equal(receipt.state, 'partial'); assert.equal(receipt.fingerprint, undefined)
  assert.deepEqual(receipt.steps.map(s => s.state), ['succeeded', 'failed', 'succeeded'])
  assert.deepEqual(receipt.steps.map(s => s.nodeId), report.targets.map(t => t.id))
  trace.originals = []
  for (const [i, step] of receipt.steps.entries()) {
    assert.equal(step.attempt, 1)
    const view = await driver.evaluate(input => window.videoTool.getImageGenerationNodeView(input), { workflowId: receipt.workflowId, nodeId: step.nodeId })
    if (!historical) {
      assert.deepEqual(view.runs.map(r => r.id), [step.runId]); assert.equal(view.runs[0].status, step.state)
    }
    if (i === 1) {
      assert.deepEqual(step.outputRefs, []); assert.equal(view.artifacts.length, 0)
      continue
    }
    assert.equal(step.outputRefs.length, 1)
    const ref = step.outputRefs[0], artifact = view.artifacts.find(a => a.id === ref.artifactId)
    assert.equal(ref.runId, step.runId); assert.equal(artifact.runId, ref.runId); assert.equal(artifact.nodeId, step.nodeId)
    assert.equal(artifact.availability, 'available'); assert.equal(artifact.locator.kind, 'controlled_local')
    const url = artifact.locator.url
    assert.match(url, /^hoodmagic-(?:image|media|workbench):\/\//)
    const proof = await driver.main(async url => {
      const response = await globalThis.__mediaInAppAudit.electron.net.fetch(url, { redirect: 'error', cache: 'no-store' })
      if (!response.ok) throw Error(`Local original unavailable: ${response.status}`)
      const bytes = new Uint8Array(await response.arrayBuffer())
      return { size: bytes.length, sha256: process.getBuiltinModule('node:crypto').createHash('sha256').update(bytes).digest('hex') }
    }, url)
    assert.equal(proof.sha256, report.targets[i].sha256)
    const dimensions = await driver.evaluate(async url => {
      const image = new Image(); image.src = url; await image.decode(); return [image.naturalWidth, image.naturalHeight]
    }, url)
    assert.deepEqual(dimensions, [2048, 1152]); trace.originals.push({ nodeId: step.nodeId, ...ref, ...proof, dimensions })
  }
}

async function exercise(driver, trace, requests) {
  stage('native setup')
  const { scope, graph, plan } = await board(driver)
  report.scope = scope
  const empty = await graph(); assert.equal(empty.nodes.length, 0)
  const model = await driver.evaluate(install, 'image', scope.projectId)
  const nodes = report.targets.map(({ id, prompt }, i) => ({ id, type: 'image_generation', position: { x: 80 + i * 500, y: 100 },
    data: { label: `Target ${i+1}`, prompt, providerProfileId: '', modelConfigId: model.modelConfigId, size: '2048x1152', quality: 'auto', outputFormat: 'png', count: 1 } }))
  const added = await driver.evaluate(input => window.videoTool.applyCanvasCommand(input), { workflowId: empty.id, expectedGraphRevision: empty.revision,
    commandId: randomUUID(), operations: [{ type: 'add_nodes', nodes }] })
  assert(added.ok, JSON.stringify(added))
  const before = await graph()
  // Canvas assigns canonical node IDs on admission. Resolve them by the unique fixture prompt.
  const targets = report.targets.map(target => {
    const node = before.nodes.find(n => n.data.prompt === target.prompt)
    assert.equal(node?.type, 'image_generation')
    target.id = node.id
    return node.id
  })
  assert.deepEqual(before.nodes.map(n => n.id), targets); assert.deepEqual((await plan({ action: 'list' })).plans, [])
  stage('select and preflight three targets via board agent')
  await select(driver, scope, before)
  const draft = trace.preflight = await wait(async () => (await plan({ action: 'list' })).plans[0], 'preflight receipt')
  assert.equal(draft.workflowId, before.id); assert.equal(draft.workflowRevision, before.revision)
  assert.deepEqual(draft.targetNodeIds, targets); assert.equal(draft.state, 'ready', JSON.stringify(draft))
  assert.deepEqual(draft.budget, { maxCalls: 3, uploadNodeIds: [] }); assert.match(draft.fingerprint, /^[a-f0-9]{64}$/)
  assert(draft.steps.every(s => s.state === 'ready' && s.attempt === 0 && s.inputFingerprint && !s.runId && !s.outputRefs.length && !s.dependsOn.length))
  const card = `.board-agent [data-plan-id="${draft.operationId}"]`
  await wait(() => driver.evaluate(card => /最多调用 3 次|Up to 3 calls/.test(document.querySelector(card)?.innerText), card), 'visible budget')
  await driver.capture('preflight'); assert.deepEqual(requests(), [])
  passed('Three selected targets, preflight and visible 3-call bound, no POST')
  stage('confirm once and wait for terminal native receipts')
  await driver.click(`${card} button`, ['确认执行本轮', 'Approve this batch'])
  const terminal = trace.terminal = await wait(async () => {
    const [current] = (await plan({ action: 'list' })).plans
    trace.latest = current
    return current.steps.every(s => !['ready','accepted','retrieving','running'].includes(s.state)) && current
  }, 'all targets terminal', 60000)
  delete trace.latest
  const replay = await plan({ action: 'confirm', operationId: draft.operationId, fingerprint: draft.fingerprint })
  assert.deepEqual(replay.plans, [terminal]); assert.equal(requests().length, 3)
  await inspect(driver, trace, terminal, false)
  passed('Repeated approval kept original attempts and outputs, target 2 failed alone; 1 and 3 decoded with exact hashes')
  await driver.click('.board-agent .canvas-plan-list button', ['核对工作流','Refresh workflow'])
  await wait(() => driver.evaluate(card => document.querySelector(card+' summary')?.innerText.includes('2/3'), card), 'two delivered in UI')
  await driver.capture('partial')
  stage('save project'); report.saved = await save(driver, scope.projectId)
}

async function reopen(driver, trace) {
  const { scope, graph, plan } = await board(driver)
  assert.deepEqual(scope, report.scope)
  const restored = await graph()
  assert.equal(restored.id, report.source.terminal.workflowId)
  assert.deepEqual(restored.nodes.map(n => n.data.prompt), report.targets.map(t => t.prompt))
  const { plans } = await plan({ action: 'list' })
  assert.equal(plans.length, 1)
  const receipt = trace.history = plans[0]
  assert.equal(receipt.historical, true); assert.equal(receipt.canResume, false); assert.equal(receipt.budget.maxCalls, 0)
  assert(!receipt.canCancel); assert.deepEqual(receipt.budget.uploadNodeIds, [])
  assert.deepEqual(receipt.targetNodeIds, report.source.terminal.targetNodeIds)
  assert.notEqual(receipt.operationId, report.source.terminal.operationId)
  for (const [i, step] of receipt.steps.entries()) {
    const prior = report.source.terminal.steps[i]
    assert.deepEqual(step.dependsOn, prior.dependsOn); assert.deepEqual(step.sourceNodeIds, prior.sourceNodeIds)
    assert.equal(step.inputFingerprint, undefined); assert.notEqual(step.runId, prior.runId)
    if (step.state === 'failed') assert.equal(step.runId, undefined)
    else assert.notEqual(step.outputRefs[0].artifactId, prior.outputRefs[0].artifactId)
  }
  await inspect(driver, trace, receipt, true)
  // Hidden buttons alone are not a read-only boundary. Neither the archived
  // handle nor the old source approval should be usable in the new runtime.
  trace.denied = []
  for (const operationId of [receipt.operationId, report.source.terminal.operationId]) {
    for (const action of ['confirm', 'resume', 'cancel']) {
      const code = await driver.evaluate(async input => {
        try { await window.videoTool.creative(input) }
        catch (error) {
          const prefix = 'hoodmagic_creative_error:'
          if (!error.message.startsWith(prefix)) throw error
          return JSON.parse(error.message.slice(prefix.length)).code
        }
        return null
      }, { type: 'canvasPlan', ...scope, action, operationId, ...(action === 'confirm' ? { fingerprint: report.source.preflight.fingerprint } : {}) })
      assert(typeof code === 'string' && code, `Expected Main to deny ${action}`)
      trace.denied.push({ operationId, action, code })
    }
  }
  assert.deepEqual((await plan({ action: 'list' })).plans, [receipt])
  passed('Historical and original handles rejected confirm/resume/cancel; receipt unchanged')
  await wait(() => driver.evaluate(() => [...document.querySelectorAll('[data-plan-id]')].some(el => /历史工作流|Archived workflow/.test(el.innerText) && el.innerText.includes('2/3') && !el.querySelector('button.primary-button, button.secondary-button'))), 'read-only history in assistant')
  await driver.capture('history')
}

async function verify() {
  assert.equal(process.argv.length, 2); report.build = build()
  const cases = await scenarios(), ctx = { run, output, report }
  report.targets = cases.map(({ route, ...target }) => target)
  const file = path.join(run, 'test.hoodcreative')
  await launch(ctx, 'source', file, cases.map(c => c.route), exercise)
  stage('reopen a single file with a fresh profile and zero provider routes')
  report.checkpoint = fileHash(file)
  const clean = path.join(run, 'copy'), moved = path.join(clean, 'moved.hoodcreative')
  fs.mkdirSync(clean); fs.copyFileSync(file, moved, fs.constants.COPYFILE_EXCL)
  assert.deepEqual(fs.readdirSync(clean), ['moved.hoodcreative'])
  await launch(ctx, 'reopen', moved, [], reopen)
  assert.equal(fileHash(file), report.checkpoint); assert.equal(fileHash(moved), report.checkpoint)
  passed('Cold open restored read-only 2/3 history and both originals, no resubmission or checkpoint change')
  report.status = 'Passed'; report.stage = 'complete'
}
verify().catch(error => { report.error = String(error.stack ?? error); process.exitCode = 1 }).finally(() => {
  fs.writeFileSync(path.join(output, 'plan.json'), JSON.stringify(report, null, 2))
  console.log(output, report.status, report.stage, report.error ?? '')
})
