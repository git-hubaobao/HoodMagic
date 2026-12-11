'use strict'

// Full production App acceptance. Only the explicit .invalid provider route is
// redirected to the run-local HTTP receiver by the existing fixture transport.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(read, label, timeout = 30000) {
  const until = Date.now() + timeout
  while (Date.now() < until) { const value = await read(); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}

async function runTextBudgetAppAcceptance(electron, options = {}) {
  const responseText = 'Bounded execution returned to the original target.'
  const session = await prepareSession('generation-interaction-text-budget', { modelId: 'gpt-6.1-sol', responseText })
  const report = { status: 'Running', output: session.output, profile: session.profile, checks: [], captures: [], realSupplierCalls: 0, paidCalls: 0, evidenceClass: 'Full production Electron App + Main/preload/SQLite + native controls + local HTTP' }
  const reportFile = path.join(session.output, 'text-budget-report.json')
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  let app, page, fixture
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file, scale: 'css' }); report.captures.push(file); save() }
  const click = async locator => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const point = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; return { x, y, clear: element.contains(document.elementFromPoint(x, y)), disabled: element instanceof HTMLButtonElement && element.disabled } })
    assert(point.clear && !point.disabled, 'Native target must be enabled and uncovered')
    await page.mouse.click(point.x, point.y)
  }
  const launch = async () => {
    app = await electron.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production App', 60000)
    page.setDefaultTimeout(12000); await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), appPath: app.getAppPath() }))
    assert.equal(runtime.packaged, options.packaged === true); assert.equal(path.resolve(runtime.profile).toLowerCase(), session.profile.toLowerCase())
    report.runtime = runtime
    await app.evaluate(() => { globalThis.__textBudgetContracts = []; process.getBuiltinModule('node:diagnostics_channel').channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__textBudgetContracts.push(value)) })
  }
  const canvas = () => page.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), fixture.canvasItemId)
  const textView = () => page.evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: fixture.workflowId, nodeId: fixture.canvasTarget })
  const storyboard = () => page.evaluate(async target => ({ document: await window.videoTool.getStoryboardBook(target.bookId), runs: await window.videoTool.listStoryboardCellGenerations(target), versions: await window.videoTool.listStoryboardCellVersions(target) }), fixture.storyboardTarget)
  const canvasComposer = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const storyboardComposer = () => page.locator('.storyboard-cell-composer')
  const openCanvas = async () => {
    await page.evaluate(id => window.videoTool.setActiveWorkspaceItem(id), fixture.canvasItemId)
    await page.reload(); await page.locator('.app-settings-button').waitFor()
    await click(page.getByRole('button', { name: '工作台', exact: true }))
    const node = page.locator('.react-flow__node[data-id=' + JSON.stringify(fixture.canvasTarget) + ']')
    await node.waitFor(); await click(page.getByRole('button', { name: 'Fit View', exact: true })); await click(node.locator('.workflow-generator-preview'))
    await canvasComposer().locator('textarea').waitFor()
  }
  const openStoryboard = async () => {
    await click(page.getByRole('button', { name: '分镜本', exact: true }))
    await page.locator('.storyboard-workspace:visible,.storyboard-table-main:visible').first().waitFor()
    if (await page.locator('.storyboard-table-main:visible').count())
      await click(page.getByRole('button', { name: '返回分镜列表', exact: true }))
    const book = page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: fixture.bookTitle, exact: true }) })
    // Catalog items load asynchronously. Always wait for the real open action;
    // an immediate count() can be zero while the requested book is still loading.
    await click(book); await page.locator('.storyboard-table-main').waitFor()
    const cell = page.locator('[role=gridcell][data-grid-address=' + JSON.stringify(fixture.storyboardTarget.cellId) + ']')
    await cell.waitFor(); await click(cell.locator('textarea')); await storyboardComposer().waitFor()
  }
  const inspectParameters = async (composer, screenshot) => {
    await click(composer.getByRole('button', { name: '文本设置', exact: true }))
    const parameters = page.locator('.text-parameter-popover'); await parameters.waitFor()
    const tokens = parameters.getByRole('spinbutton', { name: '最大长度', exact: true })
    assert.equal(await tokens.inputValue(), '1500'); assert.equal(await tokens.getAttribute('max'), '1500')
    assert.equal(await parameters.getByRole('spinbutton', { name: '随机度', exact: true }).count(), 0)
    assert(await parameters.getByText('模型默认', { exact: true }).isVisible())
    assert((await parameters.innerText()).includes('tokens')); await capture(screenshot)
    await page.keyboard.press('Escape'); await parameters.waitFor({ state: 'detached' })
  }
  const assertWire = index => {
    const request = session.requests[index]; assert(request); assert.equal(request.maxOutputTokens, 1500); assert.equal(Object.hasOwn(request, 'temperature'), false); assert.equal(request.path, '/v1/responses'); assert.equal(request.model, session.modelId)
    return request
  }
  try {
    if (options.packaged) {
      const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
      const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      report.packageIdentity = { executable, asar, executableSha256: sha(executable), asarSha256: sha(asar) }
      if (options.expectedAsarSha256) assert.equal(report.packageIdentity.asarSha256, options.expectedAsarSha256)
      session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
    }
    save(); await launch()
    fixture = await page.evaluate(async modelId => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Bounded text local fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-budget' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses', textOutputTokenLimit: '1500' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: modelId })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Bounded saved text preferences' })
      const item = (await api.getSessionState()).workspaceItems.find(item => item.title === 'Bounded saved text preferences'), graph = await api.getWorkflowForCanvasItem(item.id)
      const makeText = (label, x, body) => ({ type: 'text_generation', position: { x, y: 150 }, data: { label, prompt: 'Use bounded execution for ' + label, generationPrompt: 'Use bounded execution for ' + label, modelConfigId: model.id, model: modelId, maxTokens: 4096, temperature: 0.4, documentText: body } })
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'budget-target', ...makeText('Budget original target', 100, 'Original Canvas target') }, { id: 'budget-other', ...makeText('Unrelated budget target', 550, 'Unrelated Canvas body retained') }] }] })
      if (!receipt.ok) throw Error(JSON.stringify(receipt))
      const savedGraph = await api.getWorkflowForCanvasItem(item.id)
      const bookTitle = 'Bounded Storyboard preferences', document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: bookTitle })
      const column = document.columns.find(column => column.kind === 'text'), cell = document.cells.find(cell => cell.columnId === column.columnId)
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'budget-app', bookId: target.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { modelConfigId: model.id, prompt: 'Use bounded execution for the original Storyboard target', parameters: { maxTokens: 4096, temperature: 0.4 }, contextSelections: [], mediaSelections: [] } } })
      await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: { columns: document.columns.map(item => ({ columnId: item.columnId, width: 300, hidden: item.columnId !== column.columnId })), rowHeight: 'compact', search: '', sort: 'manual' } })
      const catalog = await api.listProviderRuntimeCatalog(), parameterContract = catalog.models.find(item => item.modelConfigId === model.id).capabilities.inputPolicy.parameters
      return { canvasItemId: item.id, workflowId: savedGraph.id, canvasTarget: savedGraph.nodes.find(node => node.data.label === 'Budget original target').id, canvasOther: savedGraph.nodes.find(node => node.data.label === 'Unrelated budget target').id, storyboardTarget: target, bookTitle, parameterContract }
    }, session.modelId)
    report.fixture = fixture; assert.equal(fixture.parameterContract.maxOutputTokens, 1500); assert.equal(fixture.parameterContract.supportsTemperature, false); save()
    await openCanvas()
    const canvasBefore = (await canvas()).nodes.find(node => node.id === fixture.canvasTarget).data
    await inspectParameters(canvasComposer(), '01-canvas-effective-1500-model-default')
    assert.deepEqual((await canvas()).nodes.find(node => node.id === fixture.canvasTarget).data, canvasBefore)
    await click(canvasComposer().locator('button.media-composer__send'))
    const canvasResult = await waitFor(async () => { const value = await textView(); return value.runs[0]?.status === 'succeeded' && value.activeText === responseText ? value : undefined }, 'Canvas durable result')
    const canvasSaved = await canvas(), node = canvasSaved.nodes.find(node => node.id === fixture.canvasTarget), run = canvasResult.runs[0]
    assert.equal(node.data.documentText, responseText); assert.equal(node.data.maxTokens, 4096); assert.equal(node.data.temperature, 0.4)
    assert.equal(canvasSaved.nodes.find(node => node.id === fixture.canvasOther).data.documentText, 'Unrelated Canvas body retained')
    assert.equal(run.nodeId, fixture.canvasTarget); assert.equal(run.configurationSnapshot.maxTokens, 1500); assert.equal(run.graphSnapshot.configuration.maxTokens, 1500)
    assert.equal(Object.hasOwn(run.configurationSnapshot, 'temperature'), false); assert.equal(Object.hasOwn(run.graphSnapshot.configuration, 'temperature'), false)
    assert.equal(session.requests.length, 1); assertWire(0); await capture('02-canvas-original-target-result')
    report.checks.push({ id: 'Canvas-4096-preference-1500-execution', status: 'Passed', runId: run.id, target: fixture.canvasTarget, savedMaxTokens: node.data.maxTokens, executionMaxTokens: run.configurationSnapshot.maxTokens, graphMaxTokens: run.graphSnapshot.configuration.maxTokens, temperatureOmitted: true, unrelatedTargetRetained: true })
    await openStoryboard()
    const storyboardBefore = (await storyboard()).document.cells.find(cell => cell.cellId === fixture.storyboardTarget.cellId)
    await inspectParameters(storyboardComposer(), '03-storyboard-effective-1500-model-default')
    const openedCell = (await storyboard()).document.cells.find(cell => cell.cellId === fixture.storyboardTarget.cellId)
    assert.deepEqual(openedCell.draft, storyboardBefore.draft); assert.equal(openedCell.draftRevision, storyboardBefore.draftRevision)
    await click(storyboardComposer().locator('button.media-composer__send'))
    const storyboardResult = await waitFor(async () => { const value = await storyboard(); return value.runs[0]?.state === 'succeeded' && value.document.cells.find(cell => cell.cellId === fixture.storyboardTarget.cellId).value.text === responseText ? value : undefined }, 'Storyboard durable original target result')
    const savedCell = storyboardResult.document.cells.find(cell => cell.cellId === fixture.storyboardTarget.cellId)
    assert.deepEqual(savedCell.draft.parameters, { maxTokens: 4096, temperature: 0.4 }); assert.deepEqual(storyboardResult.runs[0].target, fixture.storyboardTarget)
    assert.equal(session.requests.length, 2); assertWire(1); await capture('04-storyboard-original-target-result')
    report.contracts = await app.evaluate(() => globalThis.__textBudgetContracts)
    assert.equal(report.contracts.length, 2); assert(report.contracts.every(contract => contract.tokenValue === 1500 && !contract.bodyKeys.includes('temperature')))
    report.checks.push({ id: 'Storyboard-4096-preference-1500-execution', status: 'Passed', runId: storyboardResult.runs[0].runId, target: fixture.storyboardTarget, savedMaxTokens: savedCell.draft.parameters.maxTokens, executionMaxTokens: 1500, temperatureOmitted: true })
    save(); await app.close(); app = undefined; await launch()
    const coldCanvas = await canvas(), coldStoryboard = await storyboard()
    assert.deepEqual(coldCanvas, canvasSaved); assert.deepEqual(coldStoryboard, storyboardResult)
    await openCanvas(); await inspectParameters(canvasComposer(), '05-cold-canvas-preference-restored')
    await openStoryboard(); await inspectParameters(storyboardComposer(), '06-cold-storyboard-preference-restored')
    await delay(500); assert.equal(session.requests.length, 2)
    report.checks.push({ id: 'cold-restart-retains-preferences-and-results', status: 'Passed', newRequests: 0, bothTargetsAndHistoriesIdentical: true, uiMaxTokens: 1500, storedMaxTokens: 4096 })
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
  } finally {
    if (app) await app.close().catch(() => {})
    await session.close(); report.requests = session.requests; report.finishedAt = new Date().toISOString(); save()
  }
  return { status: report.status, output: session.output, report: reportFile, checks: report.checks, error: report.error }
}
module.exports = { runTextBudgetAppAcceptance }
if (require.main === module) {
  const playwright = require(process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright')
  runTextBudgetAppAcceptance(playwright._electron, { packaged: process.argv.includes('--packaged'), expectedAsarSha256: process.env.HOODMAGIC_EXPECTED_ASAR_SHA256 }).then(result => { process.stdout.write(JSON.stringify(result) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 }, error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
