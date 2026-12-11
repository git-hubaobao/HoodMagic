'use strict'

// Run explicitly against a fresh, owned profile. No paid provider requests are
// possible: the production transport is restricted to the synthetic fixture.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { stageCanvas } = require('./text-generation-app-support/session.cjs')
const { createSession, createImage, resultText, digest } = require('./text-generation-app-support/second-repair-session.cjs')
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function waitFor(read, label, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) { const value = await read(); if (value) return value; await delay(80) }
  throw Error('Timeout: ' + label)
}

async function nativeClick(page, locator, double = false) {
  await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
  const hit = await locator.evaluate(element => {
    const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
    return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled }
  })
  assert.equal(hit.clear, true, 'Native action covered: ' + JSON.stringify(hit)); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
  if (double) await page.mouse.dblclick(hit.x, hit.y); else await page.mouse.click(hit.x, hit.y)
}

async function runAcceptance(electronLauncher, options = {}) {
  const session = await createSession(options), image = await createImage(session.temporary)
  const report = { status: 'Running', evidenceClass: 'Actual Windows Electron App, production Main/preload/SQLite, controlled synthetic HTTP only',
    output: session.output, profile: session.profile, build: session.build, startedAt: new Date().toISOString(), realSuppliers: 'Unrun',
    inputImage: image.facts, ...(options.caseIds ? { selectedCaseIds: options.caseIds } : {}), checks: [], actions: [], captures: [], requests: session.requests }
  let app, page, identity
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(report, null, 2))
  const phase = name => { report.phase = name; save() }
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save(); return file }
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const composer = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const view = id => page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), { workflowId: identity.workflowId, nodeId: id })
  const graph = () => page.evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), identity.itemId)
  const launch = async () => {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(value => value.url().includes('/renderer/index.html')), 'actual App window', 60000)
    await page.waitForSelector('.app-settings-button')
    report.runtime = await app.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, appPath: app.getAppPath(), versions: process.versions }))
    assert.equal(path.resolve(report.runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
    assert.equal(report.runtime.packaged, options.packaged === true)
  }
  const showCanvas = async () => {
    await page.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId)
    await page.reload(); await nativeClick(page, page.getByRole('button', { name: '工作台', exact: true }))
    await node(identity.waiting).waitFor(); await nativeClick(page, page.getByRole('button', { name: 'Fit View', exact: true }))
  }
  const dismiss = async () => {
    for (let index = 0; index < 12 && await page.locator('.notification-dismiss:visible').count(); index++) await nativeClick(page, page.locator('.notification-dismiss:visible').first())
  }
  const select = async id => { await nativeClick(page, node(id).locator('.workflow-generator-preview')); await composer().locator('textarea').waitFor() }
  const submit = async (scenario, id = identity.waiting) => {
    await select(id); await composer().locator('textarea').fill('CASE:' + scenario + '。请用中文完整说明参考内容。'); await nativeClick(page, composer().locator('button.media-composer__send'))
  }
  const edit = async (id, body) => {
    await nativeClick(page, node(id).locator('.workflow-generator-preview'), true); await page.locator('dialog textarea').fill(body)
    await nativeClick(page, page.getByRole('button', { name: '保存并关闭', exact: true })); await page.locator('dialog').waitFor({ state: 'detached' })
    await waitFor(async () => (await graph()).nodes.find(value => value.id === id)?.data.documentText === body, 'native edited body persisted')
  }
  const assertCleanPanel = async panel => {
    assert.equal(await panel.locator('[data-text-task-history],.storyboard-generation-status,.storyboard-version-history,[data-generation-versions-dialog]').count(), 0)
    assert.doesNotMatch(await panel.innerText(), /正在核对提交|查询任务状态|提交结果待确认|response\.metadata|responses_stream_/u)
  }
  const terminal = async (id, previous, expectedBody) => waitFor(async () => {
    const current = await view(id), run = current.runs[0]
    if (!run || run.id === previous || !['succeeded', 'failed', 'cancelled', 'submission_unknown'].includes(run.status)) return undefined
    if (expectedBody) { const currentGraph = await graph(); if (currentGraph.nodes.find(value => value.id === id)?.data.documentText !== expectedBody || current.activeText !== expectedBody || run.textAdoption !== 'applied') return undefined }
    return current
  }, 'terminal state and actual adopted body', 25000)
  const summarize = current => ({ status: current.runs[0]?.status, runId: current.runs[0]?.id, error: current.runs[0]?.error, textAdoption: current.runs[0]?.textAdoption,
    execution: current.runs[0]?.execution, selectedRunId: current.selection?.runId, selectedArtifactId: current.selection?.artifactId, artifactCount: current.artifacts.filter(value => value.runId === current.runs[0]?.id).length,
    activeTextCharacters: current.activeText?.length ?? 0, activeTextSha256: digest(current.activeText || '') })
  const check = async (id, operation) => {
    if (options.caseIds && !options.caseIds.includes(id)) return
    phase(id); const entry = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(entry); save()
    try { Object.assign(entry, await operation()); entry.status = 'Passed' }
    catch (error) { entry.status = 'Failed'; entry.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); if (page) fs.writeFileSync(path.join(session.output, id + '-failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) }
    finally { session.release(); entry.finishedAt = new Date().toISOString(); save() }
    return entry
  }
  const drag = async (id, xDelta, yDelta) => {
    await page.keyboard.press('Escape'); await dismiss()
    const before = (await graph()).nodes.find(value => value.id === id).position
    const preview = node(id).locator('.workflow-generator-preview'), box = await preview.boundingBox(); assert.ok(box)
    // The title intentionally has pointer-events:none. Drag the visible blank
    // body surface that React Flow owns, away from text, handles and controls.
    const start = { x: box.x + box.width / 2, y: box.y + box.height * 0.7 }
    const started = Date.now(); await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(start.x + xDelta, start.y + yDelta, { steps: 12 }); await page.mouse.up()
    const after = await waitFor(async () => { const position = (await graph()).nodes.find(value => value.id === id).position; return position.x !== before.x || position.y !== before.y ? position : null }, 'actual dragged layout persisted')
    report.actions.push({ label: 'native-drag-' + id, elapsedMs: Date.now() - started, before, after }); save(); return after
  }
  try {
    phase('launch'); await launch(); identity = await stageCanvas(page); report.canvas = identity; await showCanvas()
    await check('metadata-complete-stream-direct-node', async () => {
      const previous = (await view(identity.waiting)).runs[0]?.id; await submit('metadata')
      const current = await terminal(identity.waiting, previous, resultText('metadata')); assert.equal(current.runs[0].execution.localActive, false); await assertCleanPanel(composer())
      await capture('metadata-result-direct-node'); return { result: summarize(current), generationPosts: 1 }
    })
    await check('long-wait-native-moves-and-unrelated-edit', async () => {
      const previous = (await view(identity.waiting)).runs[0]?.id, beforeRequests = session.requests.length
      await submit('long-wait'); await waitFor(() => session.requests.length === beforeRequests + 1, 'long request reached loopback')
      const started = Date.now(), waitingPosition = await drag(identity.waiting, 70, 35), unrelatedPosition = await drag(identity.unrelated, -35, 55)
      await edit(identity.unrelated, '等待期间实际编辑的无关正文，应该与生成结果同时保留。')
      await nativeClick(page, page.getByRole('button', { name: '素材库', exact: true })); await nativeClick(page, page.getByRole('button', { name: '工作台', exact: true }))
      const holdMs = Number(options.holdMs ?? 126000), pings = []
      while (Date.now() - started < holdMs) {
        const at = Date.now(); await page.evaluate(() => window.videoTool.getSessionState()); pings.push({ elapsedMs: Date.now() - started, ipcMs: Date.now() - at })
        if (pings.length % 4 === 0) { const actionAt = Date.now(); await nativeClick(page, page.getByRole('button', { name: 'Fit View', exact: true })); report.actions.push({ label: 'periodic-fit', elapsedMs: Date.now() - actionAt }) }
        await delay(Math.min(2500, Math.max(0, holdMs - (Date.now() - started))))
      }
      const actualWaitMs = Date.now() - started; if (options.packaged) assert.ok(actualWaitMs > 120000, 'Packaged acceptance must actually wait longer than 120 seconds')
      assert.equal((await view(identity.waiting)).runs[0].execution.localActive, true)
      await select(identity.waiting); await assertCleanPanel(composer()); await capture('long-wait-interactive-before-release')
      assert.equal(session.release('long-wait'), 1)
      const current = await terminal(identity.waiting, previous, resultText('long-wait')), currentGraph = await graph()
      assert.deepEqual(currentGraph.nodes.find(value => value.id === identity.waiting).position, waitingPosition); assert.deepEqual(currentGraph.nodes.find(value => value.id === identity.unrelated).position, unrelatedPosition)
      assert.equal(currentGraph.nodes.find(value => value.id === identity.unrelated).data.documentText, '等待期间实际编辑的无关正文，应该与生成结果同时保留。')
      assert.equal(session.requests.length, beforeRequests + 1); assert.ok(Math.max(...pings.map(value => value.ipcMs)) < 2000)
      await waitFor(() => node(identity.waiting).locator('.workflow-generator-preview').innerText().then(text => text.includes(resultText('long-wait'))), 'actual node visible after release')
      await capture('long-wait-completed-and-adopted'); return { actualWaitMs, exceeds120Seconds: actualWaitMs > 120000, pings, result: summarize(current), generationPosts: 1, latestLayoutAndUnrelatedBodyRetained: true }
    })
    for (const scenario of ['http-error', 'unknown-event', 'bad-frame', 'no-terminal', 'incomplete', 'provider-error', 'inconsistent']) await check('ended-path-' + scenario, async () => {
      await dismiss(); const before = session.requests.length, previous = (await view(identity.waiting)).runs[0]?.id; await submit(scenario)
      const current = await terminal(identity.waiting, previous); assert.notEqual(current.runs[0].status, 'succeeded'); assert.equal(current.runs[0].execution.localActive, false); assert.equal(current.runs[0].execution.canQueryProvider, false)
      const expectedProviderCode = { 'unknown-event': 'responses_stream_unknown_event', 'bad-frame': 'responses_stream_invalid_frame', 'no-terminal': 'responses_stream_incomplete', incomplete: 'responses_incomplete', 'provider-error': 'responses_stream_provider_error', inconsistent: 'responses_stream_content_mismatch' }[scenario]
      if (expectedProviderCode) assert.equal(current.runs[0].error?.providerCode, expectedProviderCode)
      if (scenario === 'http-error') assert.equal(current.runs[0].error?.textDiagnostic?.stage, 'http_response')
      assert.equal(current.artifacts.filter(value => value.runId === current.runs[0].id).length, 0); assert.equal(session.requests.length, before + 1)
      await waitFor(() => page.locator('.canvas-active-runs-label').innerText().then(value => value === '0 个生成任务进行中'), 'toolbar activity count converges to zero')
      await assertCleanPanel(composer()); assert.equal(await composer().locator('button.media-composer__send').isEnabled(), true)
      await capture('ended-' + scenario); return { result: summarize(current), generationPosts: 1, httpStatus: session.requests.at(-1).httpStatus }
    })
    await check('stop-releases-activity-new-command-available', async () => {
      await dismiss(); const previous = (await view(identity.waiting)).runs[0]?.id, before = session.requests.length; await submit('gated-stop'); await waitFor(() => session.requests.length === before + 1, 'cancellable request')
      await nativeClick(page, composer().getByRole('button', { name: '停止本地等待', exact: true })); const current = await terminal(identity.waiting, previous)
      assert.equal(current.runs[0].status, 'cancelled'); assert.equal(current.runs[0].execution.localActive, false); assert.equal(await composer().locator('button.media-composer__send').isEnabled(), true)
      await waitFor(() => page.locator('.canvas-active-runs-label').innerText().then(value => value === '0 个生成任务进行中'), 'stop toolbar activity count converges to zero')
      return { result: summarize(current), generationPosts: 1 }
    })
    await check('target-user-edit-protected-history-retained', async () => {
      await dismiss(); const previous = (await view(identity.waiting)).runs[0]?.id, before = session.requests.length; await submit('gated-edit'); await waitFor(() => session.requests.length === before + 1, 'held target edit request')
      const body = '目标节点用户编辑拥有正文，迟到生成只保留在历史。'; await edit(identity.waiting, body); assert.equal(session.release('gated-edit'), 1)
      const current = await terminal(identity.waiting, previous); await waitFor(async () => (await view(identity.waiting)).runs[0].textAdoption === 'user_edited', 'user conflict receipt')
      assert.equal((await graph()).nodes.find(value => value.id === identity.waiting).data.documentText, body); assert.notEqual(current.selection?.runId, current.runs[0].id); assert.equal(current.artifacts.filter(value => value.runId === current.runs[0].id).length, 1)
      await capture('target-user-edit-protected'); return { result: summarize(await view(identity.waiting)), generationPosts: 1 }
    })
    await check('explicit-history-adoption-persists-body-zero-post', async () => {
      await dismiss(); const before = session.requests.length, generated = (await view(identity.waiting)).runs[0], expectedText = resultText('gated-edit')
      assert.equal(generated.status, 'succeeded')
      await nativeClick(page, node(identity.waiting).locator('button[aria-label^="版本管理"]')); const dialog = page.locator('[data-generation-versions-dialog]'); await dialog.waitFor()
      const card = dialog.locator('[data-generation-version-card=text]').filter({ hasText: expectedText })
      await nativeClick(page, card.getByRole('button', { name: '设为当前版本', exact: true }))
      await waitFor(async () => (await graph()).nodes.find(value => value.id === identity.waiting)?.data.documentText === expectedText, 'history adoption writes actual node body')
      const selected = await view(identity.waiting); assert.equal(selected.selection.runId, generated.id); assert.equal(selected.selection.policy, 'pinned'); assert.equal(selected.runs[0].textAdoption, 'applied')
      await capture('history-explicit-adoption-writes-body'); await nativeClick(page, dialog.getByRole('button', { name: '恢复自动跟随', exact: true })); await page.keyboard.press('Escape')
      assert.equal(session.requests.length, before); return { result: summarize(selected), generationPosts: 0, bodyCommitted: true }
    })
    await check('canvas-normal-image-final-wire-and-target', async () => {
      await dismiss(); const imported = await page.evaluate(async bytes => window.videoTool.importTextGenerationInput({ kind: 'image', bytes: new Uint8Array(bytes), name: 'normal-non-sensitive-reference.jpg', mimeType: 'image/jpeg' }), [...image.bytes])
      const current = await graph(); const target = current.nodes.find(value => value.id === identity.unrelated)
      await page.evaluate(async ({ workflowId, revision, target, imported }) => {
        const receipt = await window.videoTool.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId, expectedGraphRevision: revision, operations: [{ type: 'replace_nodes', nodes: [{ ...target, data: { ...target.data, attachments: [imported], maxTokens: 2048, temperature: 0.3 } }] }] }); if (!receipt.ok) throw Error(JSON.stringify(receipt))
      }, { workflowId: identity.workflowId, revision: current.revision, target, imported })
      await showCanvas(); const previous = (await view(identity.unrelated)).runs[0]?.id; await submit('image', identity.unrelated)
      const value = await terminal(identity.unrelated, previous, resultText('image')), request = session.requests.at(-1), part = request.inputParts.find(value => value.type === 'input_image')
      assert.ok(part); assert.equal(part.bytes, image.facts.bytes); assert.equal(part.sha256, image.facts.sha256); assert.equal(request.tokenParameters.max_output_tokens, 2048)
      await assertCleanPanel(composer()); await capture('canvas-image-result-direct-target'); return { result: summarize(value), request, generationPosts: 1 }
    })
    await check('body-save-failure-pending-and-local-recovery', async () => {
      await dismiss(); const expectedText = resultText('storage'), before = session.requests.length, previous = (await view(identity.waiting)).runs[0]?.id
      await app.evaluate((_electron, { profile, workflowId, nodeId, expectedText }) => {
        const fsp = process.getBuiltinModule('node:fs/promises'), fs = process.getBuiltinModule('node:fs'), paths = process.getBuiltinModule('node:path'), modules = process.getBuiltinModule('node:module')
        const original = fsp.rename, state = { failures: 0, restored: false }
        const restore = () => { fsp.rename = original; modules.syncBuiltinESMExports(); state.restored = true }
        fsp.rename = async function (from, to, ...rest) {
          if (!state.failures && typeof to === 'string' && paths.resolve(to).startsWith(paths.resolve(profile) + paths.sep) && paths.basename(to) === encodeURIComponent(workflowId) + '.json') {
            const value = JSON.parse(fs.readFileSync(from, 'utf8'))
            if (value.nodes?.some(node => node.id === nodeId && node.data?.documentText === expectedText)) { state.failures++; restore(); throw Object.assign(Error('One owned-profile body commit fault'), { code: 'EIO' }) }
          }
          return original.call(this, from, to, ...rest)
        }
        modules.syncBuiltinESMExports(); globalThis.__secondRepairFault = { state, restore }
      }, { profile: session.profile, workflowId: identity.workflowId, nodeId: identity.waiting, expectedText })
      await submit('storage'); const pending = await waitFor(async () => { const current = await view(identity.waiting); return current.runs[0]?.id !== previous && current.runs[0]?.status === 'succeeded' && current.runs[0]?.textAdoption === 'storage_pending' ? current : null }, 'successful artifact with body storage_pending')
      assert.equal(pending.runs[0].execution.localActive, false); assert.equal(pending.runs[0].execution.canRecoverLocal, true); const fault = await app.evaluate(() => globalThis.__secondRepairFault.state); assert.equal(fault.failures, 1)
      const pendingBody = (await graph()).nodes.find(value => value.id === identity.waiting)?.data.documentText || ''; assert.notEqual(pendingBody, expectedText)
      await waitFor(() => page.locator('.canvas-active-runs-label').innerText().then(value => value === '0 个生成任务进行中'), 'body fault toolbar activity converges to zero')
      await capture('body-save-failure-local-recovery-obligation'); await app.close(); app = undefined; await launch(); await showCanvas()
      const recovered = await terminal(identity.waiting, previous, expectedText); assert.equal(session.requests.length, before + 1); assert.equal(recovered.artifacts.filter(value => value.runId === recovered.runs[0].id).length, 1)
      await waitFor(() => page.locator('.canvas-active-runs-label').innerText().then(value => value === '0 个生成任务进行中'), 'recovered toolbar activity converges to zero')
      await capture('body-save-failure-recovered-after-cold-start'); return { pending: summarize(pending), pendingBodySha256: digest(pendingBody), recovered: summarize(recovered), fault, recoveryGenerationPosts: 0, generationPosts: 1 }
    })
    await check('storyboard-text-image-stable-cell-and-history', async () => {
      await dismiss(); const story = await page.evaluate(async modelId => {
        const api = window.videoTool; let document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Second repair original cells' })
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'second-repair', bookId: document.book.bookId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertRows', count: 2 } }); document = await api.getStoryboardBook(document.book.bookId)
        const column = document.columns.find(value => value.kind === 'text' && value.binding.role === 'visual'), targets = []
        for (const [index, row] of document.rows.slice(0, 3).entries()) {
          const cell = document.cells.find(value => value.rowId === row.rowId && value.columnId === column.columnId), target = { bookId: document.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'second-repair', bookId: target.bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft: { prompt: 'CASE:' + (index === 2 ? 'gated-story' : 'story-' + (index ? 'image' : 'text')) + '。用中文说明参考内容。', modelConfigId: modelId, parameters: { maxTokens: 2048 }, contextSelections: [], mediaSelections: [] } } }); targets.push(target)
        }
        await api.saveStoryboardViewPreferences({ bookId: document.book.bookId, hostId: 'storyboard-main', preferences: { columns: [...document.columns].reverse().map(value => ({ columnId: value.columnId, width: 360, hidden: value.columnId !== column.columnId })), rowHeight: 'media', search: '', sort: 'manual' } })
        const other = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Second repair independent book' })
        return { bookId: document.book.bookId, title: document.book.title, targets, other: { bookId: other.book.bookId, title: other.book.title } }
      }, identity.modelId)
      report.storyboard = story; save()
      await app.evaluate(({ dialog }, file) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] } } }, image.file)
      await page.evaluate(async target => { const api = window.videoTool, document = await api.getStoryboardBook(target.bookId), cell = document.cells.find(value => value.cellId === target.cellId); await api.importStoryboardDraftReference({ commandId: crypto.randomUUID(), target, expectedDraftRevision: cell.draftRevision, mediaKind: 'image' }) }, story.targets[1])
      await nativeClick(page, page.getByRole('button', { name: '分镜本', exact: true })); await nativeClick(page, page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: story.title, exact: true }) }))
      const results = []; report.storyboard.cases = results; save()
      for (const [index, target] of story.targets.slice(0, 2).entries()) {
        const close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true }); if (await close.count()) await nativeClick(page, close)
        const cell = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']'); await nativeClick(page, cell.locator('textarea')); const panel = page.locator('.storyboard-cell-composer'), before = session.requests.length; await nativeClick(page, panel.locator('button.media-composer__send'))
        const expectedText = resultText('story-' + (index ? 'image' : 'text'))
        const current = await waitFor(async () => { const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.bookId); return document.cells.find(value => value.cellId === target.cellId)?.value?.text === expectedText ? document : null }, 'original Storyboard cell body')
        const generations = await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), target); assert.equal(generations[0].state, 'succeeded'); assert.equal(generations[0].execution.localActive, false); assert.equal(session.requests.length, before + 1)
        assert.equal(await cell.locator('textarea').inputValue(), expectedText); await assertCleanPanel(panel); await capture('storyboard-' + (index ? 'image' : 'text') + '-result-direct-cell')
        await nativeClick(page, panel.getByRole('button', { name: '历史', exact: true })); await panel.locator('.storyboard-version-history').waitFor(); assert.ok((await panel.innerText()).includes(expectedText)); await capture('storyboard-' + index + '-history'); await nativeClick(page, panel.getByRole('button', { name: '返回生成', exact: true }))
        const request = session.requests.at(-1); if (index) { const part = request.inputParts.find(value => value.type === 'input_image'); assert.equal(part?.bytes, image.facts.bytes); assert.equal(part?.sha256, image.facts.sha256) }
        results.push({ target, state: generations[0].state, generationPosts: 1, request, bodyCharacters: expectedText.length, expectedBodySha256: digest(expectedText), history: true, stableColumnId: current.columns.some(value => value.columnId === target.columnId) }); save()
      }
      const target = story.targets[2], close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true }); if (await close.count()) await nativeClick(page, close)
      const targetCell = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']'), before = session.requests.length
      await nativeClick(page, targetCell.locator('textarea')); await nativeClick(page, page.locator('.storyboard-cell-composer button.media-composer__send'))
      await waitFor(() => session.requests.length === before + 1, 'Storyboard held request')
      await nativeClick(page, page.getByRole('button', { name: '关闭单元格编辑器', exact: true }))
      await nativeClick(page, targetCell.locator('textarea'), true); await waitFor(() => targetCell.locator('textarea').evaluate(element => !element.readOnly), 'Storyboard target enters editing')
      const editedBody = '分镜本目标正文用户编辑；切书与列显示改变后仍由原单元格保留。'
      await targetCell.locator('textarea').fill(editedBody); await page.keyboard.press('Control+Enter')
      await waitFor(async () => { const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.bookId); return document.cells.find(value => value.cellId === target.cellId)?.value?.text === editedBody }, 'Storyboard user body saved')
      await nativeClick(page, page.getByRole('button', { name: '返回分镜列表', exact: true })); await nativeClick(page, page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: story.other.title, exact: true }) }))
      await capture('storyboard-pending-switched-to-independent-book')
      assert.equal(session.release('gated-story'), 1)
      const guarded = await waitFor(async () => { const values = await page.evaluate(target => window.videoTool.listStoryboardCellGenerations(target), target); return values[0]?.state === 'succeeded' ? values[0] : null }, 'Storyboard held result completes outside owner book')
      await nativeClick(page, page.getByRole('button', { name: '返回分镜列表', exact: true })); await nativeClick(page, page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: story.title, exact: true }) }))
      const retained = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.bookId); assert.equal(retained.cells.find(value => value.cellId === target.cellId)?.value?.text, editedBody)
      await nativeClick(page, page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + '] textarea')); const guardedPanel = page.locator('.storyboard-cell-composer'); await assertCleanPanel(guardedPanel)
      await nativeClick(page, guardedPanel.getByRole('button', { name: '历史', exact: true })); await guardedPanel.locator('.storyboard-version-history').waitFor(); assert.ok((await guardedPanel.innerText()).includes(resultText('gated-story'))); await capture('storyboard-guarded-result-in-history-user-body-retained')
      results.push({ target, state: guarded.state, generationPosts: 1, targetUserEditRetained: true, switchedBooksWhileWaiting: true, bodyCharacters: editedBody.length, expectedBodySha256: digest(editedBody), history: true }); save()
      report.storyboard.completed = true
      return { cases: results }
    })
    await check('final-cold-start-body-history-zero-post', async () => {
      const before = session.requests.length, savedGraph = await graph(), savedText = await view(identity.waiting)
      await app.close(); app = undefined; await launch(); await showCanvas(); const restoredGraph = await graph(), restoredText = await view(identity.waiting)
      assert.deepEqual(restoredGraph.nodes, savedGraph.nodes); assert.equal(restoredText.activeText, savedText.activeText); assert.equal(restoredText.runs[0].id, savedText.runs[0].id); assert.equal(restoredText.runs[0].textAdoption, 'applied')
      await dismiss(); await nativeClick(page, node(identity.waiting).locator('button[aria-label^="版本管理"]')); await page.locator('[data-generation-versions-dialog]').waitFor(); await capture('canvas-history-after-cold-start'); await page.keyboard.press('Escape')
      if (report.storyboard?.completed) for (const item of report.storyboard.cases) { const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), item.target.bookId); assert.equal(digest(document.cells.find(value => value.cellId === item.target.cellId)?.value?.text || ''), item.expectedBodySha256) }
      assert.equal(session.requests.length, before); return { result: summarize(restoredText), generationPosts: 0, sameLayoutAndBodies: true, storyboardBodiesRetained: Boolean(report.storyboard) }
    })
    report.status = report.checks.every(value => value.status === 'Passed') ? 'Passed' : 'Failed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); if (page) await capture('fatal-failure').catch(() => {}) }
  finally { if (app) { await app.evaluate(() => globalThis.__secondRepairFault?.restore()).catch(() => {}); await app.close().catch(() => {}) }; await session.close(); report.finishedAt = new Date().toISOString(); report.generationPosts = session.requests.length; save() }
  return report
}

module.exports = { runAcceptance, waitFor, nativeClick }
if (require.main === module) {
  const modulePath = process.argv.find(value => value.startsWith('--playwright-module='))?.slice('--playwright-module='.length)
  const playwright = modulePath ? createRequire(path.resolve(modulePath, '../package.json'))(modulePath) : require('playwright')
  const packaged = process.argv.includes('--packaged'), hold = process.argv.find(value => value.startsWith('--hold-ms='))?.slice('--hold-ms='.length)
  const caseIds = process.argv.filter(value => value.startsWith('--case=')).map(value => value.slice('--case='.length))
  runAcceptance(playwright._electron, { packaged, ...(hold ? { holdMs: Number(hold) } : {}), ...(caseIds.length ? { caseIds } : {}) }).then(report => { console.log(JSON.stringify({ status: report.status, output: report.output, checks: report.checks.map(value => ({ id: value.id, status: value.status, error: value.error })), error: report.error }, null, 2)); process.exitCode = report.status === 'Passed' ? 0 : 1 }).catch(error => { console.error(error); process.exitCode = 1 })
}
