'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
async function waitFor(read, label, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(75) }
  throw Error('Timeout: ' + label)
}

/** Explicit isolated App run: production Main/preload/SQLite; only provider HTTP is synthetic. */
async function runStoryboardControlledAcceptance(electronLauncher, options = {}) {
  const imageCount = options.withImage ? options.imageCount ?? 1 : 0
  assert(Number.isSafeInteger(imageCount) && imageCount >= 0 && imageCount <= 3)
  const session = await prepareSession(imageCount ? `storyboard-gpt61-image${imageCount}` : 'storyboard-gpt61', { modelId: 'gpt-6.1-sol' })
  const report = { status: 'Running', evidenceClass: 'Actual Electron App + Main/preload/SQLite + controlled local HTTP',
    exactModel: session.modelId, realSuppliers: 'Unrun', paidCalls: 0, profile: session.profile, output: session.output, build: session.build,
    packagedRequested: options.packaged === true, realSupplierCalls: 0,
    startedAt: new Date().toISOString(), checks: [], actions: [], captures: [], requests: session.requests }
  let app, page, fixture, reorderedPreferences
  const save = () => fs.writeFileSync(path.join(session.output, 'storyboard-report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const click = async (locator, double = false) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => { const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled } })
    assert.equal(hit.clear, true, 'Native target is covered'); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    if (double) await page.mouse.dblclick(hit.x, hit.y); else await page.mouse.click(hit.x, hit.y)
  }
  const action = async (label, operation) => { const start = Date.now(); await operation(); const elapsedMs = Date.now() - start; report.actions.push({ label, elapsedMs }); save(); assert(elapsedMs < 2000, label + ' interaction exceeded two seconds') }
  const cell = target => page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
  const composer = () => page.locator('.storyboard-cell-composer')
  const closePanel = async () => { const close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true }); if (await close.count()) await click(close) }
  const select = async target => { await closePanel(); await click(cell(target).locator('textarea')); await composer().waitFor() }
  const state = target => page.evaluate(async target => ({ document: await window.videoTool.getStoryboardBook(target.bookId), generations: await window.videoTool.listStoryboardCellGenerations(target), versions: await window.videoTool.listStoryboardCellVersions(target) }), target)
  const editBody = async (target, text) => {
    await closePanel(); const editor = cell(target).locator('textarea'); await click(editor, true)
    await waitFor(() => editor.evaluate(element => !element.readOnly), 'native cell editing'); await editor.fill(text); await page.keyboard.press('Control+Enter')
    await waitFor(async () => (await state(target)).document.cells.find(cell => cell.cellId === target.cellId).value.text === text, 'body saved through Main')
  }
  const launch = async () => {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(page => page.url().includes('/renderer/index.html')), 'production App window', 60000)
    await page.locator('.app-settings-button').waitFor()
    await app.evaluate(() => { globalThis.__storyboardStageTimings = []; process.getBuiltinModule('node:diagnostics_channel').channel('hoodmagic:text-stage-timing').subscribe(value => globalThis.__storyboardStageTimings.push(value)) })
    const runtime = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, isPackaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() }))
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); report.runtime = runtime
    assert.equal(runtime.isPackaged, options.packaged === true)
    if (report.packageIdentity) {
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(report.packageIdentity.executable).toLowerCase())
      assert.equal(path.resolve(runtime.appPath).toLowerCase(), path.resolve(report.packageIdentity.asar).toLowerCase())
    }
  }
  const openBook = async () => {
    await click(page.getByRole('button', { name: '分镜本', exact: true }))
    const back = page.getByRole('button', { name: '返回分镜列表', exact: true }); if (await back.count()) await click(back)
    await click(page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: fixture.title, exact: true }) }))
    await cell(fixture.targets[0]).waitFor()
  }
  try {
    if (options.packaged) {
      const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
      const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
      report.packageIdentity = { executable, executableSha256: digest(fs.readFileSync(executable)), asar, asarSha256: digest(fs.readFileSync(asar)) }
      session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(value => value !== session.appRoot) }
      save()
    }
    await launch()
    fixture = await page.evaluate(async upstreamModel => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      // Fixed non-secret placeholder used only by the explicit .invalid fixture route.
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Controlled Storyboard Sol', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-test' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installation.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
      await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'text' })
      const title = 'GPT61 controlled text cells', created = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
      let document = created
      for (const column of [{ title: '重复画面描述', kind: 'text', binding: { kind: 'prompt', role: 'visual', semanticOrder: 0 }, options: [] }, { title: '自定义声音设计', kind: 'text', binding: { kind: 'prompt', role: 'sound', semanticOrder: 601 }, options: [] }]) {
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'controlled-app', bookId: created.book.bookId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertColumn', column } })
        document = await api.getStoryboardBook(created.book.bookId)
      }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'controlled-app', bookId: created.book.bookId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertRows', count: 1 } })
      document = await api.getStoryboardBook(created.book.bookId)
      const columns = document.columns.filter(column => ['text', 'motion'].includes(column.kind)), address = cell => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
      const targets = columns.map(column => address(document.cells.find(cell => cell.columnId === column.columnId && cell.rowId === document.rows[0].rowId)))
      const unrelated = address(document.cells.find(cell => cell.columnId === columns[0].columnId && cell.rowId === document.rows[1].rowId))
      for (const target of targets) await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'controlled-app', bookId: target.bookId, guard: { cells: [{ cellId: target.cellId, expectedDraftRevision: 0 }] }, operation: { kind: 'saveCellDraft', cellId: target.cellId, draft: { prompt: 'Old draft CASE:gated-success', modelConfigId: model.id, parameters: { maxTokens: 64 }, contextSelections: [], mediaSelections: [] } } })
      await api.saveStoryboardViewPreferences({ bookId: created.book.bookId, hostId: 'storyboard-main', preferences: { columns: document.columns.map(column => ({ columnId: column.columnId, width: 230, hidden: !columns.some(visible => visible.columnId === column.columnId) })), rowHeight: 'compact', search: '', sort: 'manual' } })
      await api.createWorkspaceItem({ kind: 'chat', title: 'Isolation Chat draft' })
      await api.createWorkspaceItem({ kind: 'canvas', title: 'Isolation Canvas draft' })
      const workspaces = (await api.getSessionState()).workspaceItems
      const chat = workspaces.find(item => item.title === 'Isolation Chat draft'), canvas = workspaces.find(item => item.title === 'Isolation Canvas draft')
      const graph = await api.getWorkflowForCanvasItem(canvas.id)
      const added = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'switch-storyboard', type: 'storyboard_source', position: { x: 650, y: 100 }, data: { bookId: created.book.bookId, rowScope: { kind: 'all' } } }, { id: 'switch-text', type: 'text_generation', position: { x: 100, y: 120 }, data: { label: 'Isolated Canvas text', prompt: 'Canvas original draft', generationPrompt: 'Canvas original draft', modelConfigId: model.id, model: upstreamModel, temperature: 0.3, maxTokens: 64, documentText: 'Canvas original body' } }] }] })
      if (!added.ok) throw Error('Isolation Canvas fixture failed')
      const canvasGraph = await api.getWorkflowForCanvasItem(canvas.id)
      return { chat, canvas, canvasNodeId: canvasGraph.nodes.find(node => node.data.label === 'Isolated Canvas text').id, title, targets, unrelated, columns: columns.map(column => ({ columnId: column.columnId, title: column.title, kind: column.kind })), modelConfigId: model.id }
    }, session.modelId)
    report.fixture = fixture; save(); assert(fixture.targets.length >= 5)
    if (imageCount) {
      const appRequire = createRequire(path.join(session.appRoot, 'package.json'))
      report.imageInputs = []
      for (let imageIndex = 0; imageIndex < imageCount; imageIndex++) {
        const bytes = await appRequire('sharp')({ create: { width: 120 + imageIndex * 10, height: 80, channels: 3, background: ['#26a69a', '#a65a26', '#6c26a6'][imageIndex] } }).png().toBuffer()
        const file = path.join(session.temporary, `controlled-storyboard-reference-${imageIndex}.png`); fs.writeFileSync(file, bytes)
        report.imageInputs.push({ file, sha256: digest(bytes), width: 120 + imageIndex * 10, height: 80, mediaKind: 'image', import: 'production Main file-dialog and draft-reference API' })
        for (const target of fixture.targets) {
          await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, file)
          const imported = await page.evaluate(async target => { const api = window.videoTool, document = await api.getStoryboardBook(target.bookId), cell = document.cells.find(cell => cell.cellId === target.cellId); return api.importStoryboardDraftReference({ commandId: crypto.randomUUID(), target, expectedDraftRevision: cell.draftRevision, mediaKind: 'image' }) }, target)
          assert(imported, 'Main accepted local image draft reference')
        }
      }
    }
    await page.reload(); await page.locator('.app-settings-button').waitFor(); await openBook()
    for (const [index, target] of fixture.targets.entries()) {
      await select(target)
      const prompt = composer().locator('textarea[aria-label="单元格生成提示词"]')
      await prompt.fill('Latest saved prompt ' + index + ' CASE:gated-success')
      await click(composer().locator('button.media-composer__send'))
      await waitFor(async () => (await state(target)).generations.length === 1, 'accepted actual cell generation')
      const held = await state(target), draft = held.document.cells.find(cell => cell.cellId === target.cellId).draft
      assert.equal(draft.prompt, 'Latest saved prompt ' + index + ' CASE:gated-success')
      assert.equal(draft.modelConfigId, fixture.modelConfigId)
      assert.equal(await composer().locator('.storyboard-generation-status').count(), 0)
    }
    await waitFor(() => session.requests.length >= 1, 'local provider reached')
    await capture('parallel-default-repeated-and-custom-text-columns')
    await action('close-active-generation-panel', closePanel)
    await waitFor(async () => await page.locator('.storyboard-cell-generation').count() > 0, 'cell task projection without an open panel')
    await page.reload(); await openBook()
    await waitFor(async () => await page.locator('.storyboard-cell-generation').count() > 0, 'initial bulk task snapshot after renderer reload')
    report.checks.push({ id: 'P01-P02-bulk-snapshot-and-incremental-icons', status: 'Passed', panelClosed: true, rendererReload: true })
    await action('edit-unrelated-cell-while-generations-wait', () => editBody(fixture.unrelated, 'Unrelated edit remains editable'))
    await action('edit-original-target-while-other-cells-wait', () => editBody(fixture.targets[0], 'Later manual target body'))
    await select(fixture.targets[1])
    await action('open-history-during-other-cell-generation', () => click(composer().getByRole('button', { name: '历史', exact: true })))
    await capture('history-during-parallel-generations')
    await closePanel()
    const pendingDrafts = (await state(fixture.targets[0])).document.cells.filter(cell => fixture.targets.some(target => target.cellId === cell.cellId)).map(cell => [cell.cellId, cell.draft])
    await action('switch-to-chat-while-storyboard-runs', async () => {
      await click(page.getByRole('button', { name: '工作台', exact: true }))
      await click(page.locator('.workspace-item-select').filter({ hasText: fixture.chat.title }))
      const prompt = page.locator('.dream-composer-dock textarea').first(); await prompt.waitFor(); await prompt.fill('CHAT-DRAFT-PRESERVED-20261028')
    })
    await action('switch-to-canvas-with-separate-prompt', async () => {
      await click(page.locator('.workspace-item-select').filter({ hasText: fixture.canvas.title }))
      const node = page.locator('.react-flow__node[data-id=' + JSON.stringify(fixture.canvasNodeId) + ']'); await node.waitFor()
      await waitFor(async () => await page.locator('.storyboard-source-node .storyboard-cell-generation').count() >= 5, 'actual Canvas read-only storyboard preview task icons')
      await click(page.getByRole('button', { name: 'Fit View', exact: true })); await click(node.locator('.workflow-generator-preview'))
      const prompt = page.locator('.canvas-node-composer[data-node-type=text_generation] textarea').first(); await prompt.waitFor(); await prompt.fill('CANVAS-DRAFT-PRESERVED-20261028')
    })
    await action('return-to-storyboard-with-pending-events', openBook)
    assert.deepEqual((await state(fixture.targets[0])).document.cells.filter(cell => fixture.targets.some(target => target.cellId === cell.cellId)).map(cell => [cell.cellId, cell.draft]), pendingDrafts)
    await waitFor(async () => await page.locator('.storyboard-cell-generation').count() > 0, 'pending tasks survive Chat and Canvas navigation')
    const isolated = await page.evaluate(async fixture => ({ chat: (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === fixture.chat.id), graph: await window.videoTool.getWorkflowForCanvasItem(fixture.canvas.id) }), fixture)
    assert.equal(isolated.chat.videoDraft.composer.videoPrompt, 'CHAT-DRAFT-PRESERVED-20261028')
    assert.equal(isolated.graph.nodes.find(node => node.id === fixture.canvasNodeId).data.generationPrompt, 'CANVAS-DRAFT-PRESERVED-20261028')
    assert.equal(isolated.graph.nodes.find(node => node.id === fixture.canvasNodeId).data.documentText, 'Canvas original body')
    report.checks.push({ id: 'T08-existing-chat-canvas-storyboard-draft-isolation', status: 'Passed', chatKind: 'existing video prompt draft', textSubmission: 'Blocked: current Chat supports image/video/audio; no Chat text generation entry', pendingStoryboardDraftsUnchanged: true })
    const beforeColumnReorder = await state(fixture.targets[0])
    const pending = await Promise.all(fixture.targets.map(state))
    assert(pending.every(value => !['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.generations[0]?.state)), 'All five generations must remain pending during column reordering')
    const originalPreferences = await page.evaluate(bookId => window.videoTool.getStoryboardViewPreferences({ bookId, hostId: 'storyboard-main' }), fixture.targets[0].bookId)
    const movedColumn = fixture.columns[fixture.columns.length - 1]
    const originalColumnOrder = originalPreferences.columns.map(column => column.columnId)
    const movedIndex = originalColumnOrder.indexOf(movedColumn.columnId), expectedColumnOrder = [...originalColumnOrder]
    assert(movedIndex > 0); [expectedColumnOrder[movedIndex - 1], expectedColumnOrder[movedIndex]] = [expectedColumnOrder[movedIndex], expectedColumnOrder[movedIndex - 1]]
    // The current formal column-order path is Arrange -> view preferences.
    // Columns have stable semantic identities; there is no moveColumns document operation.
    await action('reorder-columns-through-native-arrange-while-five-generations-wait', async () => {
      await click(page.getByRole('button', { name: '排列', exact: true }))
      const arrangement = page.locator('.storyboard-arrangement'); await arrangement.waitFor()
      await click(arrangement.getByRole('button', { name: movedColumn.title + '左移', exact: true }))
      reorderedPreferences = await waitFor(async () => {
        const preferences = await page.evaluate(bookId => window.videoTool.getStoryboardViewPreferences({ bookId, hostId: 'storyboard-main' }), fixture.targets[0].bookId)
        return JSON.stringify(preferences.columns.map(column => column.columnId)) === JSON.stringify(expectedColumnOrder) ? preferences : undefined
      }, 'native column order saved through Main')
      await click(arrangement.getByRole('button', { name: '关闭', exact: true }))
    })
    const afterColumnReorder = await state(fixture.targets[0])
    assert.deepEqual(afterColumnReorder.document.columns, beforeColumnReorder.document.columns, 'Display reordering must preserve semantic column identities')
    const visibleColumnOrder = reorderedPreferences.columns.filter(column => !column.hidden).map(column => column.columnId)
    await waitFor(async () => JSON.stringify(await page.locator('.storyboard-column-header').evaluateAll(elements => elements.map(element => element.dataset.gridAddress.slice('column:'.length)))) === JSON.stringify(visibleColumnOrder), 'rendered column order matches saved preference')
    report.checks.push({ id: 'column-reorder-while-five-pending', status: 'Passed', path: 'native Arrange -> saveStoryboardViewPreferences', pendingTargets: fixture.targets, originalColumnOrder, savedColumnOrder: expectedColumnOrder, columnIdentitiesPreserved: true })
    await capture('columns-reordered-with-five-generations-pending')
    await action('reorder-rows-with-stable-cell-identities', () => page.evaluate(async bookId => { const document = await window.videoTool.getStoryboardBook(bookId); return window.videoTool.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'controlled-app', bookId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'moveRows', rowIds: document.rows.map(row => row.rowId).reverse() } }) }, fixture.targets[0].bookId))
    await waitFor(async () => {
      session.releaseScenario('gated-success')
      const values = await Promise.all(fixture.targets.map(state)); return values.every(value => value.generations[0]?.state === 'succeeded')
    }, 'all original cells complete', 45000)
    await waitFor(async () => await page.locator('.storyboard-cell-generation').count() === 0, 'terminal events clear all cell icons')
    const snapshots = await Promise.all(fixture.targets.map(state))
    for (const [index, value] of snapshots.entries()) {
      const target = fixture.targets[index], current = value.document.cells.find(cell => cell.cellId === target.cellId), generation = value.generations[0]
      assert.deepEqual(generation.target, target); assert.equal(generation.state, 'succeeded'); assert.equal(generation.versionIds.length, 1)
      assert.equal(current.value.text, index === 0 ? 'Later manual target body' : 'Fixture result gated-success')
      assert.equal(generation.adoptionBlocked === true, index === 0)
      assert(value.versions.some(version => version.sourceRunId === generation.runId && version.cellId === target.cellId && version.text === 'Fixture result gated-success'))
    }
    assert.equal(snapshots[0].document.cells.find(cell => cell.cellId === fixture.unrelated.cellId).value.text, 'Unrelated edit remains editable')
    assert.equal(session.requests.length, fixture.targets.length); assert(session.requests.every(request => request.model === 'gpt-6.1-sol'))
    report.checks.push({ id: 'independent-parallel-cell-placement', status: 'Passed', targets: fixture.targets, requests: session.requests.length, latestPromptSaved: true, manualEditProtected: true, unrelatedEditPreserved: true, rowOrderIndependent: true, columnOrderIndependent: true })
    await select(fixture.targets[0]); await capture('original-edited-cell-history-only-notification')
    await click(composer().getByRole('button', { name: '历史', exact: true })); await composer().locator('.storyboard-version-history').waitFor(); await capture('original-cell-candidate-history')
    await closePanel()
    report.stageTimings = await app.evaluate(() => globalThis.__storyboardStageTimings)
    const before = snapshots[0].document, beforeCalls = session.requests.length
    await app.close(); app = undefined; await launch(); await openBook()
    const cold = await Promise.all(fixture.targets.map(state))
    assert.deepEqual(cold[0].document, before)
    assert.deepEqual(cold.map(value => value.generations[0].versionIds), snapshots.map(value => value.generations[0].versionIds))
    const coldPreferences = await page.evaluate(bookId => window.videoTool.getStoryboardViewPreferences({ bookId, hostId: 'storyboard-main' }), fixture.targets[0].bookId)
    assert.deepEqual(coldPreferences, reorderedPreferences)
    assert.deepEqual(await page.locator('.storyboard-column-header').evaluateAll(elements => elements.map(element => element.dataset.gridAddress.slice('column:'.length))), visibleColumnOrder)
    await select(fixture.targets[1]); assert.equal(await cell(fixture.targets[1]).locator('textarea').inputValue(), 'Fixture result gated-success')
    await delay(500); assert.equal(session.requests.length, beforeCalls); await capture('cold-start-original-body-and-history-restored')
    report.checks.push({ id: 'cold-start-no-resubmission', status: 'Passed', bodyAndHistoryIdentical: true, savedColumnOrderRestored: true, newRequests: session.requests.length - beforeCalls })
    await closePanel()
    const copyTarget = fixture.targets[1]
    await click(cell(copyTarget).locator('.storyboard-text-preview'))
    const expanded = page.locator('.storyboard-text-dialog'), editor = expanded.locator('textarea')
    const markdown = '# Heading\n\n**Current whole body** and [link](https://example.invalid).\n\n```js\nconst n = 1;\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n' + 'Long line\n'.repeat(200)
    await editor.fill(markdown)
    await editor.evaluate(element => { element.setSelectionRange(2, 8); element.scrollTop = element.scrollHeight; element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '输入法' })) })
    await page.evaluate(() => { window.__copyAcceptance = { writes: [], fail: false }; Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: async text => { if (window.__copyAcceptance.fail) throw Error('controlled_clipboard_failure'); window.__copyAcceptance.writes.push(text) } }) })
    await click(expanded.getByRole('button', { name: '复制', exact: true }))
    await waitFor(() => expanded.getByRole('status').innerText().then(text => text === '已复制'), 'full-text clipboard success')
    const copied = await page.evaluate(() => window.__copyAcceptance.writes.at(-1))
    assert(copied.startsWith('Heading\n\nCurrent whole body and link.'))
    assert(copied.includes('const n = 1;')); assert(copied.includes('A\tB\n1\t2')); assert.equal(copied.match(/Long line/g).length, 200)
    assert.equal(await editor.inputValue(), markdown); assert.equal(await expanded.count(), 1)
    await page.evaluate(() => { window.__copyAcceptance.fail = true })
    await click(expanded.getByRole('button', { name: '复制', exact: true }))
    await waitFor(() => expanded.getByRole('status').innerText().then(text => text.includes('复制失败')), 'safe clipboard failure')
    assert.equal(await editor.inputValue(), markdown)
    await editor.fill(''); await click(expanded.getByRole('button', { name: '复制', exact: true }))
    await waitFor(() => expanded.getByRole('status').innerText().then(text => text === '暂无内容'), 'empty text copy')
    assert.equal(await page.evaluate(() => window.__copyAcceptance.writes.length), 1)
    await capture('copy-whole-current-text-empty-and-failure')
    report.checks.push({ id: 'X01-X02-full-current-text-copy', status: 'Passed', nativeAppEditor: true, clipboard: 'controlled renderer clipboard stub', compositionEvents: true, selectedTextIgnored: true, scrollIgnored: true, longText: true, emptyAndFailure: true, dialogRemainsOpen: true })
    assert.equal(session.requests.length, fixture.targets.length)
    if (imageCount) {
      const expected = report.imageInputs.map(input => input.sha256).sort()
      for (const request of session.requests) assert.deepEqual([...request.imageHashes].sort(), expected, 'Every request receives every exact image original once')
    }
    else assert(session.requests.every(request => !request.inputTypes.includes('input_image')), 'Pure-text run contains no image references')
    report.checks.push({ id: 'T04-all-text-and-motion-media-input-mode', status: 'Passed', mode: imageCount ? 'with-image' : 'pure-text', imageCount, columns: fixture.columns, requests: session.requests.length, originalImageInEveryRequest: Boolean(imageCount) })
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = { name: error.name, message: String(error.message).slice(0, 1800) }; if (page) await capture('failure').catch(() => {}); throw Object.assign(error, { evidenceOutput: session.output }) }
  finally { session.releaseScenario('gated-success'); if (app) await app.close().catch(() => {}); await session.close(); report.finishedAt = new Date().toISOString(); save() }
  return report
}
module.exports = { runStoryboardControlledAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runStoryboardControlledAcceptance(require(playwrightPath)._electron, { packaged: process.argv.includes('--packaged'), withImage: process.argv.includes('--with-image') }).then(report => {
    process.stdout.write(JSON.stringify({ status: report.status, output: report.output, report: path.join(report.output, 'storyboard-report.json'), runtime: report.runtime, packageIdentity: report.packageIdentity, checks: report.checks, realSupplierCalls: 0, localFixturePosts: report.requests.length }) + '\n')
    if (report.status !== 'Passed') process.exitCode = 1
  }, error => { process.stderr.write(JSON.stringify({ error: String(error.stack || error), output: error.evidenceOutput }) + '\n'); process.exitCode = 1 })
}
