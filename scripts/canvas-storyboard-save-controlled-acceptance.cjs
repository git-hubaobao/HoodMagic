'use strict'

// Actual isolated Windows App, production Main/preload/SQLite, native UI actions.
// Only the explicit .invalid provider route is synthetic. No user profile is read.
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
async function bounded(operation, label, timeout = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 25000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await bounded(Promise.resolve().then(read), label + ' readback', Math.min(7000, Math.max(1, deadline - Date.now())))
    if (value) return value
    await delay(75)
  }
  throw Error('Timeout: ' + label)
}

async function runCanvasStoryboardControlledAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('canvas-storyboard-save', { modelId: 'gpt-6.1-sol' })
  const fixtureImage = path.join(session.temporary, 'shot-reference-original.png')
  const imageBytes = await createRequire(path.join(session.appRoot, 'package.json'))('sharp')({ create: { width: 640, height: 360, channels: 3, background: '#168777' } }).png().toBuffer()
  fs.writeFileSync(fixtureImage, imageBytes)
  const requests = [], gates = new Map(), sockets = new Set()
  const answers = { canvas: 'Canvas controlled result: spruce-317.', storyboard: 'Storyboard controlled result: willow-628.' }
  const server = http.createServer(async (incoming, response) => {
    try {
      let body = ''
      for await (const chunk of incoming) { body += chunk; if (body.length > 1048576) throw Error('fixture_request_limit') }
      const payload = JSON.parse(body), input = JSON.stringify(payload.input ?? payload.messages ?? '')
      const surface = input.includes('SURFACE:canvas') ? 'canvas' : input.includes('SURFACE:storyboard') ? 'storyboard' : undefined
      assert(surface, 'Unknown controlled request'); assert.equal(payload.model, session.modelId)
      const record = { index: requests.length + 1, surface, model: payload.model, method: incoming.method, path: incoming.url,
        inputSha256: sha256(input), inputCharacters: input.length, latestDraft: input.includes('LATEST-' + surface.toUpperCase()), at: new Date().toISOString() }
      requests.push(record)
      fs.appendFileSync(path.join(session.output, 'cross-surface-requests.ndjson'), JSON.stringify(record) + '\n')
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'cross-surface-local-' + record.index })
      response.flushHeaders()
      await new Promise(resolve => {
        const timer = setTimeout(() => { record.gateTimedOut = true; response.destroy(); release() }, 90000)
        const release = () => { clearTimeout(timer); gates.delete(surface); resolve() }
        gates.set(surface, release); response.once('close', release)
      })
      if (response.destroyed) return
      const text = answers[surface], event = value => response.write('data: ' + JSON.stringify(value) + '\n\n')
      event({ type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: text })
      event({ type: 'response.completed', response: { id: 'cross-surface-result-' + record.index, status: 'completed', model: session.modelId,
        output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }],
        usage: { input_tokens: 7, output_tokens: 9, total_tokens: 16 } } })
      record.releasedAt = new Date().toISOString(); response.end()
    } catch (error) { response.destroy(); requests.push({ fixtureError: String(error.message) }) }
  })
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const fixturePath = path.join(session.temporary, 'provider.json'), transportFixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'))
  transportFixture.loopbackReceiverPort = server.address().port
  fs.writeFileSync(fixturePath, JSON.stringify(transportFixture))
  const reportPath = path.join(session.output, 'canvas-storyboard-report.json')
  const report = { status: 'Running', evidenceClass: 'Actual isolated Windows Electron App + native UI + production Main/preload/SQLite + controlled HTTP',
    exactTextModel: session.modelId, realSupplierCalls: 0, paidCalls: 0, videoGeneration: 'Unrun; local preflight only',
    output: session.output, profile: session.profile, build: session.build, packagedRequested: options.packaged === true,
    startedAt: new Date().toISOString(), checks: [], actions: [], captures: [], requests }
  let app, page, identity, pid
  const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await bounded(page.screenshot({ path: file }), 'screenshot', 7000); report.captures.push(file); save() }
  const click = async (locator, double = false) => {
    await locator.waitFor({ state: 'visible', timeout: 12000 }); await locator.scrollIntoViewIfNeeded({ timeout: 5000 })
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled } })
    assert.equal(hit.clear, true, 'Native click target covered: ' + JSON.stringify(hit)); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    if (double) await page.mouse.dblclick(hit.x, hit.y); else await page.mouse.click(hit.x, hit.y)
  }
  const action = async (label, operation) => {
    const start = Date.now(); await bounded(Promise.resolve().then(operation), label, 10000)
    const elapsedMs = Date.now() - start; report.actions.push({ label, elapsedMs }); save()
    assert(elapsedMs < 3000, label + ' exceeded three seconds')
  }
  const check = async (id, operation) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.phase = id; report.checks.push(row); save()
    try { Object.assign(row, await bounded(Promise.resolve().then(operation), id, 60000)); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const evaluate = (fn, arg) => bounded(page.evaluate(fn, arg), 'Main API', 10000)
  const graph = () => evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), identity.itemId)
  const textView = () => evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: identity.canvasTarget })
  const book = () => evaluate(bookId => window.videoTool.getStoryboardBook(bookId), identity.bookId)
  const cellState = () => evaluate(async target => ({ document: await window.videoTool.getStoryboardBook(target.bookId),
    generations: await window.videoTool.listStoryboardCellGenerations(target), versions: await window.videoTool.listStoryboardCellVersions(target) }), identity.cellTarget)
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const source = () => node(identity.sourceNodeId).locator('.storyboard-source-node')
  const cell = target => page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
  const canvasPanel = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const cellPanel = () => page.locator('.storyboard-cell-composer')
  const dismiss = async () => { for (let n = 0; n < 10 && await page.locator('.notification-dismiss:visible').count(); n++) await click(page.locator('.notification-dismiss:visible').first()) }
  const closeCell = async () => { const close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true }); if (await close.count()) await click(close) }
  const selectCell = async target => { await closeCell(); await click(cell(target).locator('textarea')); await cellPanel().waitFor({ timeout: 12000 }) }
  const selectCanvas = async id => { await click(node(id).locator('.workflow-generator-preview')); await canvasPanel().waitFor({ timeout: 12000 }) }
  const cleanPanel = async panel => {
    assert.equal(await panel.locator('.storyboard-generation-status,[data-text-task-history],[data-generation-versions-dialog]').count(), 0)
    assert.doesNotMatch(await panel.innerText(), /正在核对提交|查询任务状态|提交结果待确认|responses_stream_/u)
  }
  const editCell = async (target, text) => {
    await closeCell(); const editor = cell(target).locator('textarea'); await click(editor, true)
    await waitFor(() => editor.evaluate(element => !element.readOnly), 'native cell editor'); await editor.fill(text); await page.keyboard.press('Control+Enter')
    await waitFor(async () => (await book()).cells.find(c => c.cellId === target.cellId)?.value.text === text, 'canonical cell saved')
  }
  const editCanvas = async (id, text) => {
    await click(node(id).locator('.workflow-generator-preview'), true); await page.locator('dialog textarea').fill(text)
    await click(page.getByRole('button', { name: '保存并关闭', exact: true })); await page.locator('dialog').waitFor({ state: 'detached', timeout: 12000 })
    await waitFor(async () => (await graph()).nodes.find(n => n.id === id)?.data.documentText === text, 'native Canvas body saved')
  }
  const showCanvas = async () => {
    await closeCell(); await click(page.getByRole('button', { name: '工作台', exact: true })); await node(identity.canvasTarget).waitFor({ timeout: 12000 })
    await click(page.getByRole('button', { name: 'Fit View', exact: true })); await source().waitFor({ timeout: 12000 })
  }
  const openBook = async () => {
    await click(page.getByRole('button', { name: '分镜本', exact: true }))
    const back = page.getByRole('button', { name: '返回分镜列表', exact: true }); if (await back.count()) await click(back)
    await click(page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: identity.bookTitle, exact: true }) }))
    await cell(identity.cellTarget).waitFor({ timeout: 12000 })
  }
  const drag = async (id, selector, dx, dy) => {
    await page.keyboard.press('Escape'); await dismiss(); const before = (await graph()).nodes.find(n => n.id === id).position
    const box = await node(id).locator(selector).boundingBox(); assert(box)
    const x = box.x + box.width * 0.4, y = box.y + box.height * 0.65, started = Date.now()
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 10 }); await page.mouse.up()
    const after = await waitFor(async () => { const p = (await graph()).nodes.find(n => n.id === id).position; return p.x !== before.x || p.y !== before.y ? p : undefined }, 'native drag persisted')
    const elapsedMs = Date.now() - started; assert(elapsedMs < 3000); report.actions.push({ label: 'drag-' + id, before, after, elapsedMs }); save(); return after
  }
  const closeApp = async () => {
    if (!app) return
    const closing = app; app = undefined
    try { await bounded(closing.close(), 'isolated App close', 10000) }
    catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } }
  }
  const launch = async () => {
    app = await bounded(electronLauncher.launch(session.launch), 'isolated App launch', 60000); pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(p => p.url().includes('/renderer/index.html')), 'actual App window', 60000)
    page.setDefaultTimeout(12000); page.setDefaultNavigationTimeout(30000)
    await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => { BrowserWindow.getAllWindows().find(w => !w.isDestroyed())?.setSize(1680, 1080);
      return { profile: app.getPath('userData'), isPackaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() } })
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); assert.equal(runtime.isPackaged, options.packaged === true)
    if (report.packageIdentity) {
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(report.packageIdentity.executable).toLowerCase())
      assert.equal(path.resolve(runtime.appPath).toLowerCase(), path.resolve(report.packageIdentity.asar).toLowerCase())
    }
    report.runtime = runtime; report.launches = (report.launches ?? 0) + 1
    await app.evaluate(() => { globalThis.__crossSurfaceTextContracts = [];
      process.getBuiltinModule('node:diagnostics_channel').channel('hoodmagic:text-request-contract').subscribe(value => globalThis.__crossSurfaceTextContracts.push(value)) })
    save()
  }
  const release = surface => { const gate = gates.get(surface); assert(gate, 'Missing held request for ' + surface); gate() }
  try {
    if (options.packaged) {
      const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
      report.packageIdentity = { executable, executableSha256: sha256(fs.readFileSync(executable)), asar, asarSha256: sha256(fs.readFileSync(asar)) }
      session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
    }
    report.phase = 'launch-and-public-api-fixture'; save(); await launch()
    identity = await evaluate(async upstreamModel => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom',
        displayName: 'Controlled cross-surface Sol', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const textModel = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: textModel.id, mediaKind: 'text' })
      const videoInstall = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
        connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-cross-surface' })
      const videoModel = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: videoInstall.id, upstreamModel: 'doubao-seedance-2-5-260628' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: videoModel.id, mediaKind: 'video' })
      const canvasTitle = 'Cross-surface save controlled App', bookTitle = 'Canonical cross-surface storyboard'
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      const item = (await api.getSessionState()).workspaceItems.find(i => i.kind === 'canvas' && i.title === canvasTitle)
      let graph = await api.getWorkflowForCanvasItem(item.id)
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
        { id: 'controlled-canvas-target', type: 'text_generation', position: { x: 40, y: 20 }, data: { label: 'Canvas cross-surface target',
          prompt: 'OLD Canvas draft', generationPrompt: 'OLD Canvas draft', modelConfigId: textModel.id, model: upstreamModel, temperature: 0.3, maxTokens: 64, documentText: 'Original Canvas target' } },
        { id: 'controlled-unrelated-node', type: 'text_generation', position: { x: 440, y: 20 }, data: { label: 'Unrelated editable Canvas body',
          prompt: 'Unrelated saved draft', generationPrompt: 'Unrelated saved draft', modelConfigId: textModel.id, model: upstreamModel, temperature: 0.3, maxTokens: 64, documentText: 'Original unrelated Canvas body' } },
      ] }] })
      if (!receipt.ok) throw Error('Controlled Canvas fixture rejected')
      graph = await api.getWorkflowForCanvasItem(item.id)
      const source = await api.createStoryboardOnCanvas({ commandId: crypto.randomUUID(), workspaceItemId: item.id, expectedGraphRevision: graph.revision, position: { x: 40, y: 410 }, title: bookTitle })
      let doc = await api.getStoryboardBook(source.bookId)
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'cross-surface-fixture', bookId: source.bookId, guard: { structureRevision: doc.book.structureRevision }, operation: { kind: 'insertRows', count: 1 } })
      doc = await api.getStoryboardBook(source.bookId)
      const column = doc.columns.find(c => c.kind === 'text' && c.binding.kind === 'prompt' && c.binding.role === 'visual')
      const cells = doc.rows.slice(0, 2).map(row => doc.cells.find(c => c.rowId === row.rowId && c.columnId === column.columnId))
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'cross-surface-fixture', bookId: source.bookId,
        guard: { cells: cells.map(c => ({ cellId: c.cellId, expectedValueRevision: c.valueRevision })) },
        operation: { kind: 'batchSetValues', values: cells.map((c, index) => ({ cellId: c.cellId, value: { kind: 'text', text: index === 0 ? 'Original storyboard target' : 'Original unrelated storyboard body' } })) } })
      doc = await api.getStoryboardBook(source.bookId)
      const target = doc.cells.find(c => c.cellId === cells[0].cellId)
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'cross-surface-fixture', bookId: source.bookId, guard: { cells: [{ cellId: target.cellId, expectedDraftRevision: target.draftRevision }] },
        operation: { kind: 'saveCellDraft', cellId: target.cellId, draft: { prompt: 'OLD Storyboard draft', modelConfigId: textModel.id, parameters: { maxTokens: 64 }, contextSelections: [], mediaSelections: [] } } })
      const preferences = { columns: doc.columns.map(c => ({ columnId: c.columnId, width: 230, hidden: !['text', 'motion'].includes(c.kind) })), rowHeight: 'compact', rowHeights: {}, search: '', sort: 'manual' }
      await api.saveStoryboardViewPreferences({ bookId: source.bookId, hostId: 'storyboard-main', preferences })
      const previewHostId = 'canvas:' + source.workflowId + ':' + source.nodeId
      await api.saveStoryboardViewPreferences({ bookId: source.bookId, hostId: previewHostId, preferences })
      await api.setActiveWorkspaceItem(item.id)
      const address = c => ({ bookId: c.bookId, rowId: c.rowId, columnId: c.columnId, cellId: c.cellId })
      return { itemId: item.id, workflowId: source.workflowId, canvasTitle, bookTitle, bookId: source.bookId, sourceNodeId: source.nodeId, previewHostId,
        canvasTarget: graph.nodes.find(n => n.data.label === 'Canvas cross-surface target').id, unrelatedNode: graph.nodes.find(n => n.data.label === 'Unrelated editable Canvas body').id,
        cellTarget: address(cells[0]), unrelatedCell: address(cells[1]), textModelConfigId: textModel.id, videoModelConfigId: videoModel.id,
        visibleColumns: doc.columns.filter(c => ['text', 'motion'].includes(c.kind)).map(c => ({ columnId: c.columnId, title: c.title })) }
    }, session.modelId)
    report.identity = identity; save(); await page.reload(); await page.locator('.app-settings-button').waitFor(); await showCanvas(); await capture('01-initial-shared-canonical-preview')
    await check('canvas-storyboard-parallel-native-submission', async () => {
      await selectCanvas(identity.canvasTarget); await canvasPanel().locator('textarea').fill('SURFACE:canvas LATEST-CANVAS draft spruce-317')
      await cleanPanel(canvasPanel()); await click(canvasPanel().locator('button.media-composer__send'))
      await waitFor(() => requests.some(r => r.surface === 'canvas'), 'Canvas held final request')
      await action('navigate-to-storyboard-while-canvas-waits', openBook)
      await selectCell(identity.cellTarget); await cellPanel().locator('textarea[aria-label="单元格生成提示词"]').fill('SURFACE:storyboard LATEST-STORYBOARD draft willow-628')
      await cleanPanel(cellPanel()); await click(cellPanel().locator('button.media-composer__send'))
      await waitFor(() => requests.some(r => r.surface === 'storyboard'), 'Storyboard held final request')
      const canvas = await textView(), storyboard = await cellState()
      assert.equal(canvas.runs[0].execution.localActive, true); assert(!['succeeded', 'failed', 'cancelled'].includes(storyboard.generations[0].state))
      assert.equal(canvas.runs[0].configurationSnapshot.modelConfigId, identity.textModelConfigId)
      assert(canvas.runs[0].inputSnapshot.prompt.includes('LATEST-CANVAS'))
      assert.equal(storyboard.document.cells.find(c => c.cellId === identity.cellTarget.cellId).draft.prompt, 'SURFACE:storyboard LATEST-STORYBOARD draft willow-628')
      const contracts = await app.evaluate(() => globalThis.__crossSurfaceTextContracts)
      assert.equal(contracts.length, 2); assert(contracts.every(c => c.model === session.modelId && c.path === '/v1/responses'))
      report.contracts = contracts; await capture('02-two-independent-held-generations')
      return { canvasRunId: canvas.runs[0].id, storyboardRunId: storyboard.generations[0].runId, canvasTarget: { workflowId: identity.workflowId, nodeId: identity.canvasTarget }, cellTarget: identity.cellTarget, latestDraftsSaved: true, bothRequestsHeld: true }
    })
    await check('waiting-both-surfaces-unrelated-edits-layout-save', async () => {
      await action('edit-unrelated-cell-while-both-wait', () => editCell(identity.unrelatedCell, 'Manual unrelated storyboard edit preserved.'))
      await closeCell(); await action('navigate-back-to-canvas-while-both-wait', showCanvas)
      await waitFor(() => source().innerText().then(text => text.includes('Manual unrelated storyboard edit preserved.')), 'same canonical preview event')
      await action('edit-unrelated-canvas-body-while-both-wait', () => editCanvas(identity.unrelatedNode, 'Manual unrelated Canvas edit preserved.'))
      const sourcePosition = await drag(identity.sourceNodeId, '.storyboard-source-title', 45, 25)
      const unrelatedPosition = await drag(identity.unrelatedNode, '.workflow-generator-preview', 35, 20)
      assert.equal((await textView()).runs[0].execution.localActive, true)
      assert(!['succeeded', 'failed', 'cancelled'].includes((await cellState()).generations[0].state))
      await capture('03-two-held-generations-canvas-remains-editable')
      return { sourcePosition, unrelatedPosition, bothStillPending: true, canonicalPreviewIncludesUnrelatedCellEdit: true }
    })
    await check('separate-release-direct-original-targets-canonical-preview', async () => {
      release('storyboard')
      const storyboard = await waitFor(async () => { const s = await cellState(), g = s.generations[0];
        if (g?.state === 'failed') throw Error('Storyboard failed: ' + g.errorCode)
        return g?.state === 'succeeded' && s.document.cells.find(c => c.cellId === identity.cellTarget.cellId)?.value.text === answers.storyboard ? s : undefined }, 'original storyboard direct body', 40000)
      assert.equal((await graph()).nodes.find(n => n.id === identity.canvasTarget).data.documentText, 'Original Canvas target')
      assert.equal((await textView()).runs[0].execution.localActive, true)
      await waitFor(() => source().locator('[data-storyboard-preview-row=' + JSON.stringify(identity.cellTarget.rowId) + ']').innerText().then(text => text.includes(answers.storyboard)), 'canonical generated body visible in preview')
      assert(storyboard.versions.some(v => v.text === answers.storyboard && v.sourceRunId === storyboard.generations[0].runId))
      await capture('04-storyboard-complete-canvas-still-waiting')
      release('canvas')
      const canvas = await waitFor(async () => { const s = await textView(), g = s.runs[0];
        if (g?.status === 'failed') throw Error('Canvas failed: ' + JSON.stringify(g.error))
        return g?.status === 'succeeded' && g.textAdoption === 'applied' && s.activeText === answers.canvas ? s : undefined }, 'original Canvas direct body', 40000)
      const g = await graph(), d = await book()
      assert.equal(g.nodes.find(n => n.id === identity.canvasTarget).data.documentText, answers.canvas)
      assert.equal(d.cells.find(c => c.cellId === identity.cellTarget.cellId).value.text, answers.storyboard)
      assert.equal(g.nodes.find(n => n.id === identity.unrelatedNode).data.documentText, 'Manual unrelated Canvas edit preserved.')
      assert.equal(d.cells.find(c => c.cellId === identity.unrelatedCell.cellId).value.text, 'Manual unrelated storyboard edit preserved.')
      await capture('05-both-original-targets-adopted')
      return { canvasRunId: canvas.runs[0].id, canvasArtifactIds: canvas.artifacts.map(a => a.id), canvasTextAdoption: canvas.runs[0].textAdoption,
        storyboardRunId: storyboard.generations[0].runId, storyboardVersionIds: storyboard.generations[0].versionIds, storyboardAdoptionBlocked: storyboard.generations[0].adoptionBlocked ?? false, differentAnswersInCorrectTargets: true, canonicalPreviewUpdatedWithoutCopy: true }
    })
    await check('native-history-and-canonical-preview-open', async () => {
      await dismiss(); await click(node(identity.canvasTarget).locator('button[aria-label^="版本管理"]'))
      const history = page.locator('[data-generation-versions-dialog]'); await history.waitFor()
      assert((await history.innerText()).includes(answers.canvas)); assert.equal(await history.locator('[data-generation-version-card=text]').count(), 1)
      await capture('06-canvas-history'); await page.keyboard.press('Escape')
      await click(source().getByRole('button', { name: '打开', exact: true })); await cell(identity.cellTarget).waitFor()
      assert.equal(await cell(identity.cellTarget).locator('textarea').inputValue(), answers.storyboard)
      await selectCell(identity.cellTarget); await click(cellPanel().getByRole('button', { name: '历史', exact: true }))
      await cellPanel().locator('.storyboard-version-history').waitFor(); assert((await cellPanel().innerText()).includes(answers.storyboard))
      await capture('07-same-book-original-cell-history'); await closeCell(); await showCanvas()
      return { canvasHistoryOpenedNatively: true, storyboardHistoryOpenedNatively: true, previewOpenUsesCanonicalBookId: identity.bookId }
    })
    let savedPreviewPreferences, createdVideo, beforeCold
    await check('preview-sort-layout-preferences-formal-save', async () => {
      const canonicalBefore = await book()
      await click(source().getByRole('button', { name: '分镜本更多操作', exact: true })); await click(page.getByRole('menuitem', { name: '排序', exact: true }))
      const dialog = page.locator('.storyboard-recipe-dialog'); await dialog.waitFor()
      await click(dialog.getByRole('button', { name: '镜头排序', exact: true })); await click(page.getByRole('option', { name: '镜号降序', exact: true }))
      if (identity.visibleColumns.length > 1) await click(dialog.getByRole('button', { name: '上移列 ' + identity.visibleColumns[1].title, exact: true }))
      await click(dialog.getByRole('button', { name: '完成', exact: true }))
      savedPreviewPreferences = await waitFor(async () => { const p = await evaluate(request => window.videoTool.getStoryboardViewPreferences(request), { bookId: identity.bookId, hostId: identity.previewHostId }); return p.sort === 'shot_descending' && p.columns[0].columnId === identity.visibleColumns[1].columnId ? p : undefined }, 'preview preferences saved')
      const canonicalAfter = await book(); assert.deepEqual(canonicalAfter.columns, canonicalBefore.columns); assert.deepEqual(canonicalAfter.rows, canonicalBefore.rows); assert.deepEqual(canonicalAfter.cells, canonicalBefore.cells)
      await capture('08-preview-layout-saved-with-canonical-identities')
      return { hostId: identity.previewHostId, preferences: savedPreviewPreferences, canonicalDocumentPreserved: true }
    })
    await check('native-shot-video-permanent-identity-binding-local-preflight', async () => {
      // This mode requires an original reference. Import a small local image into
      // the canonical adopted media cell, independently from generation drafts.
      await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, fixtureImage)
      const imported = await evaluate(async target => {
        const api = window.videoTool, doc = await api.getStoryboardBook(target.bookId)
        const column = doc.columns.find(c => c.kind === 'image' && c.binding.kind === 'reference')
        const current = doc.cells.find(c => c.rowId === target.rowId && c.columnId === column.columnId)
        const address = { bookId: current.bookId, rowId: current.rowId, columnId: current.columnId, cellId: current.cellId }
        const receipt = await api.importStoryboardCellMedia({ commandId: crypto.randomUUID(), target: address, expectedValueRevision: current.valueRevision, role: 'reference_image' })
        if (!receipt) throw Error('Controlled canonical reference import cancelled')
        return { target: address, previews: await api.getStoryboardCellPreviews(address) }
      }, identity.cellTarget)
      assert.equal(imported.previews.length, 1); assert.equal(imported.previews[0].source.availability, 'available')
      await click(source().locator('[data-storyboard-preview-row=' + JSON.stringify(identity.cellTarget.rowId) + '] input[type=checkbox]'))
      const oldGraph = await graph()
      await click(source().getByRole('button', { name: '分镜本更多操作', exact: true })); await click(page.getByRole('menuitem', { name: '从所选镜头创建视频 (1)', exact: true }))
      const saved = await waitFor(async () => { const g = await graph(); return g.nodes.some(n => n.type === 'video_generation' && !oldGraph.nodes.some(old => old.id === n.id)) ? g : undefined }, 'new video formal Main save')
      createdVideo = saved.nodes.find(n => n.type === 'video_generation' && !oldGraph.nodes.some(old => old.id === n.id))
      const assignment = saved.appliedCanvasCommands.flatMap(c => c.nodeIdentityAssignments ?? []).find(a => a.permanentNodeId === createdVideo.id)
      assert(assignment, 'Main must acknowledge permanent new video identity'); assert.notEqual(assignment.draftNodeId, createdVideo.id)
      assert(!saved.nodes.some(n => n.id === assignment.draftNodeId)); assert.equal(createdVideo.data.modelConfigId, identity.videoModelConfigId)
      const edge = saved.edges.find(e => e.targetNodeId === createdVideo.id && e.targetHandle === 'shotInput')
      assert(edge); assert.equal(edge.sourceNodeId, identity.sourceNodeId); assert.equal(edge.sourceHandle, 'shot:' + identity.cellTarget.rowId)
      assert.deepEqual(edge.binding, { mode: 'storyboard_row', sourceNodeId: identity.sourceNodeId, bookId: identity.bookId, rowId: identity.cellTarget.rowId, policy: 'follow_latest' })
      const beforeCalls = requests.length
      const preview = await evaluate(target => window.videoTool.previewCanvasStoryboardInput(target), { workflowId: identity.workflowId, nodeId: createdVideo.id })
      const preflight = await evaluate(target => window.videoTool.preflightCanvasNodeGeneration(target), { workflowId: identity.workflowId, nodeId: createdVideo.id, expectedWorkflowRevision: saved.revision })
      assert.equal(preview.state, 'ready', JSON.stringify(preview.diagnostics)); assert(preview.prompt.includes(answers.storyboard))
      assert.equal(preflight.ok, true, JSON.stringify(preflight.diagnostics)); assert.equal(preflight.nodeId, createdVideo.id); assert.equal(preflight.mediaKind, 'video')
      assert.equal(requests.length, beforeCalls, 'Local preflight must not submit a supplier request')
      await click(page.getByRole('button', { name: 'Fit View', exact: true })); await capture('09-new-video-permanent-binding-local-preflight')
      return { permanentNodeId: createdVideo.id, assignment, edge, adoptedReference: { ...imported, originalSha256: sha256(imageBytes), originalBytes: imageBytes.length },
        preview: { state: preview.state, bookId: preview.bookId, rowId: preview.rowId, promptSha256: sha256(preview.prompt), configuration: preview.configuration }, preflight, videoSupplierCalls: 0 }
    })
    await check('cold-open-canonical-body-history-layout-video-binding-no-repost', async () => {
      beforeCold = { graph: await graph(), storyboard: await cellState(), canvas: await textView(), requests: requests.length }
      await closeApp(); await launch(); await showCanvas()
      const after = { graph: await graph(), storyboard: await cellState(), canvas: await textView() }
      assert.deepEqual(after.graph.nodes, beforeCold.graph.nodes); assert.deepEqual(after.graph.edges, beforeCold.graph.edges)
      assert.deepEqual(after.storyboard.document, beforeCold.storyboard.document); assert.deepEqual(after.storyboard.versions, beforeCold.storyboard.versions)
      assert.deepEqual(after.canvas.runs.map(r => [r.id, r.status, r.textAdoption]), beforeCold.canvas.runs.map(r => [r.id, r.status, r.textAdoption]))
      assert.deepEqual(after.canvas.artifacts.map(a => [a.id, a.runId]), beforeCold.canvas.artifacts.map(a => [a.id, a.runId])); assert.deepEqual(after.canvas.selection, beforeCold.canvas.selection)
      const preferences = await evaluate(request => window.videoTool.getStoryboardViewPreferences(request), { bookId: identity.bookId, hostId: identity.previewHostId })
      assert.deepEqual(preferences, savedPreviewPreferences); assert.equal(await source().getAttribute('data-storyboard-book-id'), identity.bookId)
      await waitFor(() => source().innerText().then(text => text.includes(answers.storyboard)), 'cold canonical generated preview')
      assert(after.graph.edges.some(e => e.targetNodeId === createdVideo.id && e.binding?.rowId === identity.cellTarget.rowId))
      await capture('10-cold-open-same-preview-layout-video-binding')
      await openBook(); assert.equal(await cell(identity.cellTarget).locator('textarea').inputValue(), answers.storyboard)
      await selectCell(identity.cellTarget); await click(cellPanel().getByRole('button', { name: '历史', exact: true })); await cellPanel().locator('.storyboard-version-history').waitFor()
      assert((await cellPanel().innerText()).includes(answers.storyboard)); await capture('11-cold-original-cell-history')
      await delay(500); assert.equal(requests.length, beforeCold.requests)
      return { originalBodiesRestored: true, historiesIdentical: true, layoutAndPreviewPreferencesRestored: true, permanentVideoAndBindingRestored: true, generationPostsAfterRestart: requests.length - beforeCold.requests }
    })
    assert.equal(requests.length, 2); assert(requests.every(r => r.model === session.modelId && r.latestDraft && !r.gateTimedOut)); report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); const dom = await bounded(page.locator('body').innerText(), 'failure DOM', 5000).catch(() => 'Unavailable'); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), dom) }
  } finally {
    for (const gate of [...gates.values()]) gate()
    await closeApp(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); await session.close()
    report.finishedAt = new Date().toISOString(); report.totalLocalFixturePosts = requests.filter(r => r.method === 'POST').length; save()
  }
  return { status: report.status, report: reportPath, output: session.output, checks: report.checks.map(({ id, status }) => ({ id, status })), realSupplierCalls: 0, localFixturePosts: report.totalLocalFixturePosts, error: report.error }
}

module.exports = { runCanvasStoryboardControlledAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runCanvasStoryboardControlledAcceptance(require(playwrightPath)._electron, { packaged: process.argv.includes('--packaged') }).then(result => {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1
  }, error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
