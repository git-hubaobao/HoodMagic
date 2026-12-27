'use strict'
// Existing out/ only. Default exercises assembly, undo, short gap rejection, fill and migration.
// --timeout runs a separate second-POST 408 scenario through ShotComposer. --selection-only stops before writes to the edit.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { launch, root, build } = require('./project-canvas-fixtures/plan-electron.cjs')
const { videoRoutes, proof, director, title, model, prompts } = require('./project-canvas-fixtures/plan-shots.cjs')
const { save } = require('./project-canvas-fixtures/reopen.cjs')
const { exportEdit, migrate } = require('./project-canvas-fixtures/plan-export.cjs')
const { composeGap } = require('./project-canvas-fixtures/plan-composer.cjs')
const { assembly } = require('./project-canvas-fixtures/plan-assembly.cjs')
const { install } = require('./project-canvas-fixtures/provider.cjs')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const base = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'shots-')), output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'build', realAPI: 'Unrun', checks: [], assembly: 'Unrun' }
const stage = label => { report.stage = label; console.log(label) }
const passed = label => { report.checks.push(label); console.log('Passed:', label) }

const ctx = { run, output, report, stage, passed }
async function exercise(driver, trace, requests) {
  const creative = input => driver.evaluate(async input => {
    const response = await window.videoTool.creative(input)
    if (response.error) throw Error(JSON.stringify(response.error))
    return response.snapshot ?? response.result
  }, input)
  const snapshot = await creative({ type: 'snapshot' })
  assert.equal(snapshot.projects.length, 1); assert.equal(snapshot.sessions.length, 1)
  assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas'])
  const task = snapshot.tasks[0], parent = { projectId: snapshot.projects[0].id, sessionId: snapshot.sessions[0].id }
  const selection = await creative({ type: 'canvasIntent', action: 'selection', ...parent })
  assert.deepEqual(selection.target, { boardId: task.value.workspaceItemId, taskId: task.id, taskRevision: task.revision })
  const scope = trace.scope = { ...parent, boardId: selection.target.boardId, selectionRevision: selection.selectionRevision }
  const graph = () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), scope.boardId)
  const plan = input => creative({ type: 'canvasPlan', ...scope, ...input })
  assert.equal((await graph()).nodes.length, 0)
  stage('local Director render and Canvas adoption: still, rehearsal MP4, still')
  // Adopt while working in Toolbox, not from a hidden Canvas with a stale renderer asset list.
  await driver.click('.nav-button', ['工具箱', 'Toolbox'])
  await wait(() => driver.find('.toolbox-tools'), 'toolbox')
  if(report.storyboard){stage('import three PNGs and write native storyboard rows'); await require('./project-canvas-fixtures/plan-book.cjs').prepareBook(driver,creative,graph,scope,trace,report.agent?async()=>{
    await driver.click('.nav-button',['创作助手','Creative Assistant'])
    await wait(()=>driver.find('.creative-intent-tools'),'assistant')
    await driver.click('.creative-intent-tools button',['三镜计划','Three-shot plan'])
    const labels=await wait(()=>driver.evaluate(()=>{
      const rows=[...document.querySelectorAll('.assistant-shot-plan ol li')]
      return rows.length===3 && rows.map(r=>r.innerText)
    }),'local three-shot plan')
    labels.forEach((text,i)=>assert(text.includes(`Uploaded shot ${i+1}`)))
    assert(labels[1].includes('3D'));assert.deepEqual(requests(),[]);assert.deepEqual(report.agentTurns,[])
    assert.equal((await graph()).nodes.length,3)
    await driver.capture('assistant-plan')
    passed('Local assistant plan before creating a storyboard or making any text or video request')
    await driver.click('.nav-button',['工具箱','Toolbox'])
    await wait(()=>driver.find('.toolbox-tools'),'return to toolbox')
  }:undefined)}
  await director(driver, scope, graph, trace)
  passed('Three adopted Director originals decoded and hashed')
  stage('local Remotion title and Canvas adoption')
  await title(driver, scope, graph, trace)
  passed('Title MP4 adopted as a separate native video asset')
  // Direct IPC has no React onAdopted callback. Refresh the renderer's asset
  // catalog as a real user can; never patch the asset status in the document.
  if (trace.title.statusOnAdopt === 'Unknown') {
    stage('verify Unknown title against active immutable placement before refresh')
    const probe = await creative({ type: 'shotAssembly', ...scope, action: 'list' })
    trace.title.beforeRefresh = probe.titles
    assert.equal(probe.titles.length, 1)
    for (const key of ['nodeId', 'contentId']) assert.equal(probe.titles[0][key], trace.title[key])
    assert.equal(probe.titles[0].adoptionId, trace.title.operationId)
    passed('Unknown title listed before renderer refresh with exact adoption and content')
    stage('reload renderer to refresh native asset availability')
    const start = await driver.evaluate(() => { setTimeout(() => location.reload(), 100); return performance.timeOrigin })
    await wait(() => driver.evaluate(start => performance.timeOrigin !== start && !!window.videoTool?.projectFileWindow && !!document.querySelector('.nav-button'), start).catch(() => false), 'fresh renderer')
    await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
    await wait(async () => {
      trace.title.statusAfterRefresh = (await graph()).nodes.find(n => n.id === trace.title.nodeId)?.data.status
      return trace.title.statusAfterRefresh === 'Active'
    }, 'adopted title available after asset refresh', 5000)
  }
  stage('attach empty edit project to this board')
  const plugin = input => creative({ type: 'canvasPlugin', pluginId: 'editing', operationId: randomUUID(), ...input })
  const edit = await plugin({ action: 'create', title: 'Three shot cut' })
  await plugin({ action: 'attach', id: edit.id, expectedRevision: edit.revision, boardId: scope.boardId, expectedGraphRevision: (await graph()).revision })
  const readEdit = () => driver.evaluate(id => window.videoTool.getEditProject(id), edit.id)
  const empty = await readEdit(), before = await graph()
  assert(empty.sequence.tracks.every(t => !t.clips.length)); assert.equal(empty.canvas.workflowId, before.id)
  assert(before.nodes.some(n => n.type === 'edit_sequence' && n.data.editProjectId === edit.id && n.id === empty.canvas.nodeId))
  trace.edit = { editProjectId: edit.id, nodeId: empty.canvas.nodeId, revision: empty.revision }
  stage('connect native Omni-reference video targets')
  const installed = await driver.evaluate(install, 'video', scope.projectId)
  assert.equal(installed.upstreamModel, model)
  let targets,current
  if(report.storyboard){
    stage('bind three native rows, uploads and adopted rehearsal')
    targets=trace.targets=await require('./project-canvas-fixtures/plan-book.cjs').connectBook(creative,scope,trace,installed.modelConfigId,report.agent)
    current=await graph()
    if(report.agent){
      assert(!before.nodes.some(n=>n.type==='storyboard_source'))
      const source=current.nodes.find(n=>n.type==='storyboard_source')
      assert.equal(source.data.bookId,trace.book.id)
      assert.deepEqual(source.data.rowScope,{kind:'selected',rowIds:trace.book.rows})
      trace.book.sourceNodeId=source.id
      assert.deepEqual(trace.workers[0].batch.changedNodeIds,[source.id,...targets])
    }
    for(const [i,target] of targets.entries())assert(current.edges.some(e=>e.sourceNodeId===trace.book.sourceNodeId && e.targetNodeId===target && e.binding?.rowId===trace.book.rows[i]))
  }else{
  const nodes = prompts.map((prompt, i) => ({ id: `shot-${i+1}`, type: 'video_generation', position: { x: 80 + i * 500, y: 550 },
    data: { label: `Shot ${i+1}`, prompt, modelConfigId: installed.modelConfigId, functionMode: 'generate', generationMode: 'reference',
      resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }))
  const edges = trace.references.map(({ kind, nodeId, reference }, i) => ({ id: `edge-${i+1}`, sourceNodeId: nodeId, sourceHandle: kind,
    targetNodeId: nodes[i].id, targetHandle: kind === 'image' ? 'referenceImages' : 'referenceVideos', order: 0,
    binding: { mode: 'imported', sourceNodeId: nodeId, ...reference } }))
  const added = await driver.evaluate(input => window.videoTool.applyCanvasCommand(input), { workflowId: before.id, expectedGraphRevision: before.revision,
    commandId: randomUUID(), operations: [{ type: 'add_nodes', nodes }, { type: 'connect_edges', edges }] })
  assert(added.ok, JSON.stringify(added))
  current = await graph()
  trace.title.statusBeforePlan = current.nodes.find(n => n.id === trace.title.nodeId)?.data.status
  targets = trace.targets = prompts.map((prompt, i) => {
    const node = current.nodes.find(n => n.data.prompt === prompt)
    assert.equal(node?.type, 'video_generation'); assert.equal(node.data.generationMode, 'reference')
    const edge = current.edges.find(e => e.targetNodeId === node.id)
    assert.equal(edge?.targetHandle, edges[i].targetHandle); assert.deepEqual(edge.binding, edges[i].binding)
    return node.id
  })
  }
  if(report.undo){
    stage('undo the exact three-shot worker batch before any submission')
    const [worker]=trace.workers
    const rollback={type:'canvasWorker',...scope,action:'rollback',operationId:randomUUID(),workItemId:worker.workItemId,
      sourceOperationId:worker.batch.operationId,expectedWorkflowRevision:current.revision}
    const result=await creative(rollback)
    assert(result.workers[0].batch.rolledBack);assert.deepEqual(await creative(rollback),result)
    const restored=await graph()
    assert.deepEqual(restored.nodes,before.nodes);assert.deepEqual(restored.edges,before.edges)
    assert.equal(restored.revision,current.revision+1)
    assert.deepEqual(requests(),[])
    report.saved=await save(driver,scope.projectId)
    passed('One local inverse, one storyboard source, three new video nodes and seven edges removed; no provider submission')
    return
  }
  assert.deepEqual((await plan({ action: 'list' })).plans, [])
  stage('three-target preflight')
  const operationId = report.agent ? `storyboard-${trace.bound.operationId}` : randomUUID()
  if(report.agent){
    await driver.click('.nav-button',['创作助手','Creative Assistant'])
    await wait(()=>driver.find('.creative-intent-tools'),'assistant')
    await driver.click('.creative-intent-tools button',['三镜计划','Three-shot plan'])
    await wait(()=>driver.find('.canvas-plan-list .canvas-plan-row button'),'group review')
    await driver.click('.canvas-plan-list .canvas-plan-row button',['预检刚创建的三镜','Review the three new shots'])
    await wait(async()=>(await plan({action:'list'})).plans[0]?.operationId===operationId,'group preflight')
    passed('Assistant picked up the verified worker group and preflighted its exact three targets')
  }
  const draft = trace.preflight = (await plan(report.agent?{action:'list'}:{ action: 'prepare', operationId, expectedWorkflowRevision: current.revision, targetNodeIds: targets })).plans[0]
  assert.deepEqual(requests(), [])
  assert.equal(draft.state, 'ready', JSON.stringify(draft)); assert.equal(draft.workflowId, current.id)
  assert.deepEqual(draft.targetNodeIds, targets); assert.match(draft.fingerprint, /^[a-f0-9]{64}$/)
  if(report.storyboard){
    const inputs=trace.shotInputs.map(row=>[trace.book.sourceNodeId,...row.map(r=>r.nodeId)])
    assert.equal(draft.budget.maxCalls,3)
    // Native admission includes each consumer as the scope for embedded row media.
    assert.deepEqual(new Set(draft.budget.uploadNodeIds),new Set([...inputs.flat(),...targets]))
    draft.steps.forEach((step,i)=>assert.deepEqual(new Set(step.sourceNodeIds),new Set(inputs[i])))
  }else{
  assert.deepEqual(draft.budget, { maxCalls: 3, uploadNodeIds: trace.references.map(r => r.nodeId) })
  assert.deepEqual(draft.steps.map(s => s.sourceNodeIds), trace.references.map(r => [r.nodeId]))
  }
  assert(draft.steps.every(s => s.state === 'ready' && s.kind === 'video' && !s.dependsOn.length && s.attempt === 0 && !s.runId))
  passed('3 approved inputs, no title upload, no request before confirmation')
  stage('confirm, poll and repeat confirmation')
  const confirm = { action: 'confirm', operationId, fingerprint: draft.fingerprint }
  await plan(confirm)
  const terminal = await wait(async () => {
    const [receipt] = (await plan({ action: 'list' })).plans
    trace.terminal = receipt
    return receipt.steps.every(s => !['ready','accepted','retrieving','running'].includes(s.state)) && receipt
  }, 'video plan terminal', 120000)
  const timeout = report.mode === 'timeout'
  if (timeout) {
    assert.equal(terminal.state, 'unknown', JSON.stringify(terminal))
    assert.deepEqual(terminal.steps.map(s => s.state), ['succeeded', 'unknown', 'succeeded'])
    assert.equal(terminal.canResume, false); assert.equal(terminal.fingerprint, undefined)
    assert.deepEqual((await plan({ action: 'resume', operationId })).plans, [terminal])
  } else assert.equal(terminal.state, 'succeeded', JSON.stringify(terminal))
  assert.deepEqual((await plan(confirm)).plans, [terminal])
  const posts = requests().filter(r => r.method === 'POST')
  assert.equal(posts.length, 3)
  stage('verify exact uploaded inputs and pin selected video artifacts')
  trace.selections = []
  for (const [i, nodeId] of targets.entries()) {
    const ref = trace.references[i], step = terminal.steps.find(s => s.nodeId === nodeId)
    assert.equal(step.attempt, 1)
    const post = posts.find(r => r.nativeBody.content.some(c => c.type === 'text' && c.text === prompts[i]))
    assert.equal(post?.model, model)
    const media = post.nativeBody.content.filter(c => c.type !== 'text')
    const expected=report.storyboard?trace.shotInputs[i]:[ref]
    assert.equal(media.length,expected.length)
    for(const input of expected){
      const part=media.find(m=>m.role===`reference_${input.kind}`); assert(part)
      const url=new URL(part[`${input.kind}_url`].url)
      assert.equal(url.hostname,'storage.provider-chain.invalid');assert(url.pathname.includes(input.original.sha256),url.pathname)
    }
    const read = () => driver.evaluate(input => window.videoTool.getVideoGenerationNodeView(input), { workflowId: current.id, nodeId })
    const view = await read()
    if (timeout && i === 1) {
      assert.equal(post.requestIndex, 2); assert.deepEqual(step.outputRefs, [])
      assert.deepEqual(view.runs.map(r => r.id), [step.runId]); assert(!view.selection && !view.activeArtifact)
      trace.timeout = { status: 408, nodeId, runId: step.runId, requestIndex: post.requestIndex }
      continue
    }
    assert.equal(step.outputRefs.length, 1)
    const { runId, artifactId } = step.outputRefs[0]
    assert.deepEqual(view.runs.map(r => r.id), [runId]); assert.equal(runId, step.runId)
    assert.equal(view.selection?.artifactId, artifactId); assert.equal(view.selection.runId, runId)
    const pinned = await driver.evaluate(input => window.videoTool.pinVideoArtifact(input), { commandId: randomUUID(), workflowId: current.id,
      nodeId, runId, artifactId, expectedSelectionRevision: view.selection.revision })
    const selected = await read()
    assert.deepEqual(selected.selection, pinned); assert.equal(pinned.policy, 'pinned'); assert.equal(pinned.availability, 'available')
    assert.equal(pinned.artifactId, artifactId); assert.equal(pinned.runId, runId); assert.equal(pinned.nodeId, nodeId)
    assert.equal(selected.activeArtifact?.id, artifactId)
    const original = await proof(driver, selected.activeArtifact.locator.url, 'video')
    assert.equal(original.sha256, report.hashes[post.requestIndex - 1]); assert.equal(original.duration, 5)
    trace.selections.push({ nodeId, runId, artifactId, policy: pinned.policy, revision: pinned.revision, original })
  }
  assert.equal(trace.selections.length, timeout ? 2 : 3)
  passed(timeout ? 'Second POST 408, unknown without reissue, shots 1 and 3 pinned and decoded' : 'Three distinct video originals, verified reference hashes, actual pinned selections')
  if (report.mode === 'selection') return
  const sent = requests()
  const context = { driver, creative, scope, trace, graph, readEdit, stage, passed }
  if (timeout) await composeGap(context)
  else await assembly(context)
  assert.deepEqual(requests(), sent)
  report.assembly = 'Passed'
  const cut = await readEdit()
  trace.cut = { revision: cut.revision, canvas: cut.canvas, assets: cut.assets, sequence: cut.sequence }
  await exportEdit(driver, trace, cut, ctx, 'source')
  stage('save portable project with native edit')
  report.saved = await save(driver, scope.projectId)
  if(report.storyboard)await require('./project-canvas-fixtures/plan-book.cjs').copyProject(driver,creative,ctx,trace)
  assert.deepEqual(requests(), sent)
}

async function verify() {
  report.undo=process.argv.includes('--undo')
  if(report.undo)process.argv.splice(process.argv.indexOf('--undo'),1)
  report.agent=process.argv.includes('--agent')
  if(report.agent)process.argv.splice(process.argv.indexOf('--agent'),1)
  report.storyboard=process.argv.includes('--storyboard')
  if(report.storyboard)process.argv.splice(process.argv.indexOf('--storyboard'),1)
  report.mode = process.argv.length === 2 ? 'assembly' : process.argv[2] === '--timeout' ? 'timeout' : 'selection'
  if (report.mode === 'selection') assert.deepEqual(process.argv.slice(2), ['--selection-only'])
  if (report.mode === 'timeout') assert.deepEqual(process.argv.slice(2), ['--timeout'])
  report.build = build()
  const { routes, hashes } = videoRoutes(run, report.mode === 'timeout')
  report.hashes = hashes
  const file = path.join(run, 'shots.hoodcreative')
  if(report.undo)assert(report.agent && report.mode==='assembly')
  if (report.agent) {
    assert(report.storyboard)
    report.runtime=await require('./project-canvas-fixtures/worker-electron.cjs').runtime(run)
    const agentFixture=await require('./project-canvas-fixtures/plan-worker.cjs').provider(report)
    try { await launch({...ctx,video:true,agentFixture},'source',file,report.undo?[]:routes,exercise) }
    finally { await agentFixture.close() }
    assert.deepEqual(report.agentTurns.map(t=>t.emit).filter(Boolean),['harness_delegate','canvas_bind_shots'])
    assert.equal(report.agentTurns.length,4)
    passed('built-in agent assistant delegated once; only the frozen three-shot binding tool reached the worker')
  } else await launch({ ...ctx, video: true }, 'source', file, routes, exercise)
  if(report.undo){
    const moved=path.join(run,'undone.hoodcreative');fs.copyFileSync(file,moved,fs.constants.COPYFILE_EXCL)
    await launch(ctx,'reopen',moved,[],async driver=>{
      const [worker]=await driver.evaluate(async scope=>(await window.videoTool.creative({type:'canvasWorker',...scope,action:'list'})).result.workers,report.source.scope)
      assert(worker.historical && worker.batch.rolledBack && !worker.batch.canRollback)
      assert.deepEqual(new Set(worker.batch.changedNodeIds),new Set([report.source.book.sourceNodeId,...report.source.targets]))
      const doc=await driver.evaluate(id=>window.videoTool.getStoryboardBook(id),report.source.book.id)
      assert.equal(doc.book.revision,report.source.book.revision)
      assert(report.source.book.rows.every(id=>doc.rows.some(r=>r.rowId===id)))
    })
    passed('Cold rollback history is inert');report.status='Passed';report.stage='undo complete';return
  }
  if (report.mode !== 'selection') await migrate(ctx, file)
  if(report.storyboard && report.mode!=='selection')await require('./project-canvas-fixtures/plan-book.cjs').checkCopy(ctx)
  report.status = 'Passed'; report.stage = report.mode + ' complete'
}
verify().catch(error => { report.error = String(error.stack ?? error); process.exitCode = 1 }).finally(() => {
  fs.writeFileSync(path.join(output, 'shots.json'), JSON.stringify(report, null, 2))
  console.log(output, report.status, report.stage, report.error ?? '')
})
