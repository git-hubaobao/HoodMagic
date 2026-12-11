'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const result = await read(); if (result) return result; await delay(80) }
  throw Error('Timeout: ' + label)
}

// Production Main/preload/SQLite and real settings clicks. The only HTTP
// transport is the explicit run-local .invalid fixture; no credentials or paid API.
async function runModelForceRemovalAcceptance(electronLauncher) {
  const session = await prepareSession('force-removal-gpt61', { modelId: 'gpt-6.1-sol' })
  const fixtureFile = path.join(session.temporary, 'provider.json'), fixtureConfig = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'))
  fixtureConfig.routes.push({ ...fixtureConfig.routes[0], model: 'gpt-6-sol' })
  fs.writeFileSync(fixtureFile, JSON.stringify(fixtureConfig))
  const report = { status: 'Running', evidenceClass: 'Actual Electron App + production Main/preload/SQLite + controlled local HTTP',
    exactTargetModel: 'gpt-6.1-sol', sameConnectionControlModel: 'gpt-6-sol', realSuppliers: 'Unrun', paidCalls: 0,
    output: session.output, profile: session.profile, build: session.build, startedAt: new Date().toISOString(), checks: [], captures: [], requests: session.requests }
  let app, page, identity
  const save = () => fs.writeFileSync(path.join(session.output, 'force-removal-report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const launch = async () => {
    app = await electronLauncher.launch(session.launch); page = await app.firstWindow()
    await page.locator('.app-settings-button').waitFor({ timeout: 60000 })
    const runtime = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath }))
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); report.runtime = runtime
  }
  const canvasView = nodeId => page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), { workflowId: identity.workflowId, nodeId: identity.nodeIds[nodeId] })
  const storyboardState = () => page.evaluate(async target => ({ document: await window.videoTool.getStoryboardBook(target.bookId), generations: await window.videoTool.listStoryboardCellGenerations(target), versions: await window.videoTool.listStoryboardCellVersions(target) }), identity.address)
  const catalog = () => page.evaluate(() => window.videoTool.listManagedProviderModels())
  const submitCanvas = async (nodeId, scenario) => {
    await page.getByRole('button', { name: '工作台', exact: true }).click()
    const node = page.locator('.react-flow__node[data-id=' + JSON.stringify(identity.nodeIds[nodeId]) + ']')
    await node.waitFor(); await node.locator('.workflow-generator-preview').click()
    const composer = page.locator('.canvas-node-composer[data-node-type=text_generation]')
    await composer.locator('textarea').fill('CASE:' + scenario); await composer.locator('button.media-composer__send').click()
    await until(async () => (await canvasView(nodeId)).runs.length, 'Canvas task accepted: ' + nodeId)
  }
  const submitStoryboard = async () => {
    await page.getByRole('button', { name: '分镜本', exact: true }).click()
    const back = page.getByRole('button', { name: '返回分镜列表', exact: true }); if (await back.count()) await back.click()
    await page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: 'Force deletion original cell', exact: true }) }).click()
    const cell = page.locator('[data-grid-address=' + JSON.stringify(identity.address.cellId) + ']')
    await cell.locator('textarea').click()
    const composer = page.locator('.storyboard-cell-composer'); await composer.waitFor()
    await composer.locator('textarea[aria-label="单元格生成提示词"]').fill('CASE:gated-success')
    const before = (await storyboardState()).generations.length
    await composer.locator('button.media-composer__send').click()
    await until(async () => (await storyboardState()).generations.length > before, 'Storyboard task accepted')
  }
  const openModelSettings = async () => {
    await page.locator('.app-settings-button').click()
    await page.getByRole('button', { name: '模型管理', exact: true }).click()
    await page.locator('.settings-default-models').waitFor()
    await until(() => page.locator('.media-model-row').count().then(count => count === 2), 'two current model rows')
  }
  const closeSettings = async () => { await page.keyboard.press('Escape'); await page.locator('.settings-default-models').waitFor({ state: 'hidden' }) }
  const assertStopped = async (includeOther = false) => {
    const target = await until(async () => { const view = await canvasView('target'); return view.runs[0]?.status === 'interrupted' ? view : undefined }, 'deleted Canvas target stopped')
    assert.equal(target.runs[0].interruptionReason, 'model_removed'); assert.equal(target.activeText, 'Original target body')
    const storyboard = await until(async () => { const view = await storyboardState(); return view.generations.every(run => run.state === 'failed') ? view : undefined }, 'deleted Storyboard target stopped')
    assert.equal(storyboard.document.cells.find(cell => cell.cellId === identity.address.cellId).value.text ?? '', '')
    assert.equal(storyboard.versions.length, 0)
    if (includeOther) assert.equal((await canvasView('other')).runs[0].interruptionReason, 'model_removed')
    return { target, storyboard }
  }
  save()
  try {
    await launch()
    identity = await page.evaluate(async () => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Force delete local fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const target = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'gpt-6.1-sol' })
      const other = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'gpt-6-sol' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: target.id, mediaKind: 'text' })
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Forced deletion controlled App' })
      const item = (await api.getSessionState()).workspaceItems.find(item => item.title === 'Forced deletion controlled App'), graph = await api.getWorkflowForCanvasItem(item.id)
      const nodes = [['target', target.id, 'gpt-6.1-sol', 80], ['other', other.id, 'gpt-6-sol', 520], ['unknown', target.id, 'gpt-6.1-sol', 960]].map(([id, modelConfigId, model, x]) => ({ id, type: 'text_generation', position: { x, y: 140 }, data: { label: id, prompt: 'CASE:gated-success', generationPrompt: 'CASE:gated-success', modelConfigId, model, temperature: 0.3, maxTokens: 32, documentText: 'Original ' + id + ' body' } }))
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes }] })
      if (!receipt.ok) throw Error('Canvas fixture rejected')
      await api.setActiveWorkspaceItem(item.id)
      const document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Force deletion original cell' })
      const column = document.columns.find(column => column.kind === 'text'), cell = document.cells.find(cell => cell.columnId === column.columnId)
      const address = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'force-removal', bookId: cell.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'CASE:gated-success', modelConfigId: target.id, parameters: { maxTokens: 32 }, contextSelections: [], mediaSelections: [] } } })
      const savedGraph = await api.getWorkflowForCanvasItem(item.id)
      const nodeIds = Object.fromEntries(savedGraph.nodes.map(node => [node.data.label, node.id]))
      return { registryFingerprint, installationId: installation.id, targetId: target.id, otherId: other.id, itemId: item.id, workflowId: graph.id, nodeIds, address }
    })
    report.identities = identity; save(); await page.reload()
    // Start the Storyboard HTTP request first. Its model deletion must abort an
    // active cell request, while the same model's Canvas work waits locally.
    await submitStoryboard(); await submitCanvas('other', 'gated-success'); await submitCanvas('target', 'gated-success')
    await until(() => session.requests.some(request => request.model === 'gpt-6.1-sol') && session.requests.some(request => request.model === 'gpt-6-sol'), 'both exact models dispatched')
    report.beforeSingle = { canvas: await canvasView('target'), other: await canvasView('other'), storyboard: await storyboardState() }; save()
    await openModelSettings(); const targetRow = page.locator('.media-model-row').filter({ has: page.locator('strong[title="gpt-6.1-sol"]') })
    const started = Date.now(); await targetRow.locator('button[title="删除模型"]').click()
    await until(() => targetRow.count().then(count => count === 0), 'single trash removal without task confirmation')
    report.singleDeleteElapsedMs = Date.now() - started
    assert.equal(await page.locator('.settings-operation-error').count(), 0); assert.equal(await page.locator('.provider-removal-dialog').count(), 0)
    const after = await assertStopped(); assert.notEqual((await canvasView('other')).runs[0].status, 'interrupted')
    await until(() => session.requests.find(request => request.model === 'gpt-6.1-sol')?.closedAt, 'deleted Storyboard HTTP connection aborted before gate release')
    const removed = (await catalog()).find(model => model.id === identity.targetId); assert.equal(removed.lifecycle, 'removed'); assert.equal(removed.enabled, false); assert.equal(removed.isDefault, false)
    await capture('single-delete-target-stopped-other-model-continues')
    session.releaseScenario('gated-success')
    const other = await until(async () => { const view = await canvasView('other'); return view.runs[0]?.status === 'succeeded' ? view : undefined }, 'same connection other model succeeds')
    assert.equal(other.activeText, 'Fixture result gated-success'); await delay(200); await assertStopped()
    report.checks.push({ id: 'single-delete-exact-binding', status: 'Passed', targetLocalState: after.target.runs[0].status, targetReason: after.target.runs[0].interruptionReason, storyboardState: after.storyboard.generations[0].state, storyboardActiveHttpAborted: true, sameConnectionOtherState: other.runs[0].status, oldBodyPreserved: true, remoteCancellation: 'not_confirmed', elapsedMs: report.singleDeleteElapsedMs })
    await closeSettings()
    // Explicit user-equivalent restoration permits a new task; old tasks stay stopped.
    await page.evaluate(async ({ registryFingerprint, targetId }) => { await window.videoTool.restoreManagedProviderModel({ registryFingerprint, modelConfigId: targetId }); await window.videoTool.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: targetId, enabled: true }) }, identity)
    await page.reload(); await submitCanvas('unknown', 'disconnect')
    await until(async () => (await canvasView('unknown')).runs[0]?.status === 'submission_unknown', 'controlled disconnect leaves unknown submission')
    await submitCanvas('target', 'gated-success'); await submitCanvas('other', 'gated-success'); await submitStoryboard()
    await openModelSettings(); const rows = page.locator('.media-model-row'); for (const row of await rows.all()) await row.locator('input[type=checkbox]').check()
    await page.getByRole('button', { name: '批量删除', exact: true }).click()
    await until(() => rows.count().then(count => count === 0), 'batch removal without task confirmation')
    const batch = await assertStopped(true), unknown = await canvasView('unknown')
    assert.equal(unknown.runs[0].interruptionReason, 'model_removed'); assert.equal(unknown.activeText, 'Original unknown body')
    session.releaseScenario('gated-success'); await delay(300); await assertStopped(true)
    await page.locator('.media-catalog-settings > .settings-panel-heading button').click(); await until(() => rows.count().then(count => count === 0), 'refresh retains deletion')
    await capture('batch-delete-running-unknown-and-storyboard-no-resurrection')
    report.checks.push({ id: 'batch-delete-running-and-unknown', status: 'Passed', unknownState: unknown.runs[0].status, unknownReason: unknown.runs[0].interruptionReason, storyboardStates: batch.storyboard.generations.map(run => run.state), oldBodiesPreserved: true, refreshRemainsDeleted: true })
    const beforeCold = session.requests.length, persisted = { target: await canvasView('target'), other: await canvasView('other'), unknown: await canvasView('unknown'), storyboard: await storyboardState() }
    await app.close(); app = undefined; await launch(); await delay(1000)
    for (const nodeId of ['target', 'other', 'unknown']) {
      const cold = await canvasView(nodeId); assert.deepEqual(cold.runs.map(run => [run.id, run.status, run.interruptionReason]), persisted[nodeId].runs.map(run => [run.id, run.status, run.interruptionReason])); assert.equal(cold.activeText, persisted[nodeId].activeText)
    }
    const coldStoryboard = await storyboardState(); assert.deepEqual(coldStoryboard.document, persisted.storyboard.document); assert.deepEqual(coldStoryboard.versions, persisted.storyboard.versions)
    assert.equal(session.requests.length, beforeCold); assert((await catalog()).filter(model => [identity.targetId, identity.otherId].includes(model.id)).every(model => model.lifecycle === 'removed' && !model.enabled))
    await page.getByRole('button', { name: '工作台', exact: true }).click(); await capture('cold-start-bodies-history-and-deletions-retained')
    report.checks.push({ id: 'cold-start-no-recovery-or-resubmission', status: 'Passed', newRequests: 0, modelTombstonesRetained: true, nodeBodiesAndRunHistoryIdentical: true, storyboardBodyAndHistoryIdentical: true })
    assert(session.requests.every(request => ['gpt-6.1-sol', 'gpt-6-sol'].includes(request.model)))
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = { name: error.name, message: String(error.message).slice(0, 2000) }; if (page) { report.visibleButtons = await page.locator('button').allTextContents().catch(() => []); await capture('failure').catch(() => {}) } }
  finally { session.releaseScenario('gated-success'); if (app) await app.close().catch(() => {}); await session.close(); report.finishedAt = new Date().toISOString(); save() }
  return report
}
module.exports = { runModelForceRemovalAcceptance }
if (require.main === module) {
  const modulePath = process.argv.find(value => value.startsWith('--playwright-module='))?.slice('--playwright-module='.length), playwright = modulePath ? require(modulePath) : require('playwright')
  runModelForceRemovalAcceptance(playwright._electron).then(report => { console.log(JSON.stringify({ status: report.status, output: report.output, checks: report.checks, error: report.error, buttons: report.status === 'Failed' ? report.visibleButtons : undefined })); process.exitCode = report.status === 'Passed' ? 0 : 1 }).catch(error => { console.error(String(error.stack || error)); process.exitCode = 1 })
}
