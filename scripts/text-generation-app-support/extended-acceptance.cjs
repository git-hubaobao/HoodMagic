'use strict'

// Isolated acceptance of the production Electron Main, preload and SQLite.
// Synthetic provider gates control timing only; they never replace an IPC
// handler, application result, persistence method or protocol decoder.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { prepareSession, stageCanvas } = require('./session.cjs')

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(read, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(60)
  }
  throw Error('Timeout: ' + label)
}
const blocked = message => Object.assign(Error(message), { acceptanceStatus: 'Blocked' })

async function runExtendedAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('extended')
  const report = {
    status: 'Unrun', evidenceClass: 'Actual Electron App + production Main/preload/SQLite + controlled loopback HTTP',
    output: session.output, profile: session.profile, build: session.build, startedAt: new Date().toISOString(),
    realSuppliers: 'Unrun', packaging: 'Unrun', checks: [], actions: [], captures: [], requests: session.requests,
    limitations: ['The original whole-window freeze is not reproduced by this controlled acceptance.'],
  }
  let app, page, identity
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(report, null, 2))
  const capture = async name => {
    const file = path.join(session.output, name + '.png')
    await page.screenshot({ path: file }); report.captures.push(file); save()
  }
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const gridCell = id => page.locator('[data-grid-address=' + JSON.stringify(id) + ']')
  const textView = nodeId => page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), { workflowId: identity.workflowId, nodeId })
  const storyState = target => page.evaluate(async target => ({
    document: await window.videoTool.getStoryboardBook(target.bookId),
    generations: await window.videoTool.listStoryboardCellGenerations(target),
    versions: await window.videoTool.listStoryboardCellVersions(target),
  }), target)
  const action = async (label, operation) => {
    const started = Date.now(); const result = await operation()
    const elapsedMs = Date.now() - started
    report.actions.push({ label, elapsedMs }); save()
    assert.ok(elapsedMs < 2000, label + ' exceeded the 2 second interaction budget: ' + elapsedMs)
    return result
  }
  const nativeClick = async (locator, doubleClick = false) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => {
      const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
      const top = document.elementFromPoint(x, y)
      return { x, y, rect: rect.toJSON(), covered: !element.contains(top), target: top?.outerHTML.slice(0, 300),
        inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled }
    })
    assert.equal(hit.covered, false, 'Native target is covered: ' + JSON.stringify(hit))
    assert.equal(hit.inert, false, 'Native target is explicitly inert')
    assert.equal(hit.disabled, false, 'Native target is disabled')
    if (doubleClick) await page.mouse.dblclick(hit.x, hit.y)
    else await page.mouse.click(hit.x, hit.y)
    return hit
  }
  const selectCanvas = async id => {
    await nativeClick(node(id).locator('.workflow-generator-preview'))
    await page.locator('.canvas-node-composer[data-node-type=text_generation] textarea').waitFor()
  }
  const openBook = async book => {
    await nativeClick(page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: book.title, exact: true }) }))
    await gridCell(book.target.cellId).waitFor()
  }
  const backToBooks = async () => {
    await nativeClick(page.getByRole('button', { name: '返回分镜列表', exact: true }))
    await page.locator('.storyboard-book-open').first().waitFor()
  }
  const selectCell = async target => {
    await nativeClick(gridCell(target.cellId).locator('textarea'))
    await page.locator('.storyboard-cell-composer').waitFor()
  }
  const editCell = async (target, text) => {
    const close = page.getByRole('button', { name: '关闭单元格编辑器', exact: true })
    if (await close.count()) await nativeClick(close)
    const editor = gridCell(target.cellId).locator('textarea')
    await nativeClick(editor, true)
    await waitFor(() => editor.evaluate(element => !element.readOnly), 'original cell body enters editing')
    await editor.fill(text)
    await page.keyboard.press('Control+Enter')
    await waitFor(async () => {
      const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), target.bookId)
      return document.cells.find(cell => cell.cellId === target.cellId)?.value?.text === text
    }, 'body persisted through actual Main')
  }
  const dismissErrors = async () => {
    for (let count = 0; count < 8 && await page.locator('.notification-card.error-toast .notification-dismiss').count(); count++) {
      await nativeClick(page.locator('.notification-card.error-toast .notification-dismiss').first())
    }
  }
  const runCase = async (id, operation) => {
    if (options.caseIds && !options.caseIds.includes(id)) return
    const item = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(item); save()
    try { Object.assign(item, await operation()); item.status = 'Passed' }
    catch (error) {
      item.status = error.acceptanceStatus || 'Failed'; item.error = String(error.stack || error)
      await capture(id + '-failure').catch(() => {})
      fs.writeFileSync(path.join(session.output, id + '-failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable'))
    }
    finally {
      // A failed assertion must not leave a held provider request occupying the
      // scheduler while the independent next case runs.
      item.cleanupReleasedResponses = session.releaseScenario('gated-success') + session.releaseScenario('gated-disconnect')
      if (item.cleanupReleasedResponses) {
        try {
          await waitFor(async () => {
            if (id.startsWith('T12') && report.storyboard) {
              const state = await storyState(report.storyboard.a.target)
              return !state.generations.some(generation => generation.execution?.localActive)
            }
            if (id.startsWith('T16')) return !(await textView(identity.waiting)).runs.some(run => run.execution?.localActive)
            return true
          }, 'failed case released its local provider wait')
        } catch (error) { item.cleanupError = String(error); item.status = 'Failed' }
      }
      item.finishedAt = new Date().toISOString(); save()
    }
  }
  const reloadCanvas = async () => {
    await page.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId)
    await page.reload(); await page.getByRole('button', { name: '工作台', exact: true }).waitFor()
    await nativeClick(page.getByRole('button', { name: '工作台', exact: true }))
    await node(identity.waiting).waitFor()
    await nativeClick(page.getByRole('button', { name: 'Fit View', exact: true }))
  }

  try {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production App window')
    await page.getByRole('button', { name: '工作台', exact: true }).waitFor()
    identity = await stageCanvas(page); report.canvas = identity
    await reloadCanvas()

    await runCase('T12-T15-storyboard-pending-switch-project', async () => {
      const books = await page.evaluate(async modelId => {
        const api = window.videoTool
        const make = async (title, prompt) => {
          const document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
          const columns = document.columns.filter(column => column.kind === 'text' && column.binding.kind !== 'parameter')
          const visual = columns.find(column => column.binding.role === 'visual')
          if (!visual) throw Error('A visual text column is required')
          const other = columns.find(column => column.columnId !== visual.columnId)
          if (!other) throw Error('Two editable text columns are required')
          const address = column => {
            const cell = document.cells.find(cell => cell.columnId === column.columnId && cell.rowId === document.rows[0].rowId)
            return { bookId: document.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
          }
          const target = address(visual), unrelated = address(other)
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'extended-acceptance', bookId: target.bookId,
            guard: { cells: [target, unrelated].map(target => ({ cellId: target.cellId, expectedValueRevision: document.cells.find(cell => cell.cellId === target.cellId).valueRevision })) },
            operation: { kind: 'batchSetValues', values: [{ cellId: target.cellId, value: { kind: 'text', text: title + ' initial body' } }, { cellId: unrelated.cellId, value: { kind: 'text', text: title + ' unrelated body' } }] } })
          const current = await api.getStoryboardBook(target.bookId), cell = current.cells.find(cell => cell.cellId === target.cellId)
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'extended-acceptance', bookId: target.bookId,
            guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId,
              draft: { prompt, modelConfigId: modelId, parameters: { maxTokens: 32 }, contextSelections: [], mediaSelections: [] } } })
          await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: {
            columns: document.columns.map(column => ({ columnId: column.columnId, width: 340, hidden: ![visual.columnId, other.columnId].includes(column.columnId) })), rowHeight: 'media', search: '', sort: 'manual' } })
          return { title, target, unrelated }
        }
        return { a: await make('Extended pending owner A', 'CASE:gated-success'), b: await make('Extended independent owner B', 'CASE:success') }
      }, identity.modelId)
      report.storyboard = books; save()
      await nativeClick(page.getByRole('button', { name: '分镜本', exact: true })); await openBook(books.a)
      await selectCell(books.a.target)
      const composer = page.locator('.storyboard-cell-composer'), before = session.requests.length
      await nativeClick(composer.locator('button.media-composer__send'))
      await waitFor(() => session.requests.filter(request => request.scenario === 'gated-success').length === 1, 'Storyboard reached held local provider')
      const held = await storyState(books.a.target)
      assert.equal(held.generations.length, 1); assert.equal(held.generations[0].execution?.localActive, true)
      await action('storyboard-held-open-history', () => nativeClick(composer.getByRole('button', { name: '历史', exact: true })))
      await composer.locator('.storyboard-version-history').waitFor()
      await capture('storyboard-pending-history')
      await action('storyboard-held-close-history', () => nativeClick(composer.getByRole('button', { name: '返回生成', exact: true })))
      await action('storyboard-held-edit-unrelated-cell', () => editCell(books.a.unrelated, 'Unrelated A edit during generation'))
      await action('storyboard-held-edit-target-body', () => editCell(books.a.target, 'New target A body owns its revision'))
      await action('storyboard-held-leave-owner-A', backToBooks)
      await action('storyboard-held-open-owner-B', () => openBook(books.b))
      await action('storyboard-held-edit-owner-B', () => editCell(books.b.target, 'Independent B edit while A is waiting'))
      assert.equal(session.requests.length, before + 1)
      assert.equal(session.releaseScenario('gated-success'), 1)
      const done = await waitFor(async () => {
        const state = await storyState(books.a.target)
        return state.generations[0]?.state === 'succeeded' ? state : null
      }, 'original Storyboard command completes while B is open')
      assert.equal(done.document.cells.find(cell => cell.cellId === books.a.target.cellId).value.text, 'New target A body owns its revision')
      assert.equal(done.document.cells.find(cell => cell.cellId === books.a.unrelated.cellId).value.text, 'Unrelated A edit during generation')
      const generated = done.versions.filter(version => version.origin === 'generation')
      assert.equal(generated.length, 1); assert.equal(done.generations.length, 1); assert.equal(done.generations[0].versionIds.length, 1)
      assert.equal(generated[0].cellId, books.a.target.cellId)
      assert.equal(generated[0].sourceRunId, done.generations[0].runId)
      assert.equal(generated[0].text ?? generated[0].value?.text, 'Fixture result gated-success')
      const other = await storyState(books.b.target)
      assert.equal(other.document.cells.find(cell => cell.cellId === books.b.target.cellId).value.text, 'Independent B edit while A is waiting')
      assert.equal(other.generations.length, 0)
      assert.equal(await gridCell(books.b.target.cellId).locator('textarea').inputValue(), 'Independent B edit while A is waiting')
      await capture('completion-retains-independent-project-B')
      await backToBooks(); await openBook(books.a)
      assert.equal(await gridCell(books.a.target.cellId).locator('textarea').inputValue(), 'New target A body owns its revision')
      await selectCell(books.a.target); await nativeClick(composer.getByRole('button', { name: '历史', exact: true }))
      await waitFor(() => composer.locator('.storyboard-version-history').innerText().then(text => text.includes('Fixture result gated-success')), 'original result available through original history')
      await capture('storyboard-correct-owner-history-and-edited-cell')
      assert.equal(session.requests.length, before + 1)
      return { requestCount: 1, generationCount: 1, generatedVersionCount: 1, sourceRunId: done.generations[0].runId,
        changedCellPreserved: true, unrelatedCellPreserved: true, otherBookPreserved: true, actualBookSwitch: true }
    })

    await runCase('T16-notification-during-native-document-modal', async () => {
      await reloadCanvas(); await dismissErrors()
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => !window.isDestroyed())?.setSize(980, 760))
      await nativeClick(page.getByRole('button', { name: 'Fit View', exact: true }))
      await selectCanvas(identity.waiting)
      const composer = page.locator('.canvas-node-composer[data-node-type=text_generation]')
      await composer.locator('textarea').fill('CASE:gated-disconnect')
      const before = session.requests.length
      await nativeClick(composer.locator('button.media-composer__send'))
      await waitFor(() => session.requests.filter(request => request.scenario === 'gated-disconnect').length === 1, 'held Canvas disconnect')
      await action('modal-open-unrelated-document', () => nativeClick(node(identity.unrelated).locator('.workflow-generator-preview'), true))
      const dialog = page.locator('dialog[open].workflow-text-document-dialog'), editor = dialog.locator('textarea')
      await editor.waitFor(); await editor.fill('Unsaved local modal text')
      const focusBefore = await editor.evaluate(element => document.activeElement === element)
      assert.equal(focusBefore, true)
      assert.equal(await dialog.evaluate(element => element.matches(':modal')), true, 'Actual native modal must own the top layer')
      assert.equal(session.releaseScenario('gated-disconnect'), 1)
      const result = await waitFor(async () => {
        const view = await textView(identity.waiting)
        return view.runs[0]?.status === 'submission_unknown' ? view : null
      }, 'failure is persisted while unrelated modal remains open')
      const visibleDuring = await page.locator('.notification-card.error-toast').count()
      const modalState = await dialog.evaluate(element => ({ rect: element.getBoundingClientRect().toJSON(),
        focused: element.contains(document.activeElement), editorText: element.querySelector('textarea').value,
        explicitInertCount: document.querySelectorAll('[inert]').length, noticesInside: element.querySelectorAll('.notification-card').length,
        notices: [...document.querySelectorAll('.notification-card')].map(notice => ({ rect: notice.getBoundingClientRect().toJSON(), source: notice.closest('[data-notification-source]')?.getAttribute('data-notification-source') })) }))
      const tabChecks = []
      for (let index = 0; index < 8; index++) {
        await page.keyboard.press('Tab')
        tabChecks.push(await dialog.evaluate(element => ({ retained: element.contains(document.activeElement), tag: document.activeElement?.tagName, className: document.activeElement?.className })))
      }
      await capture('background-error-arrives-during-unrelated-native-modal')
      await action('modal-cancel-native-hit', () => nativeClick(dialog.locator('footer').getByRole('button', { name: '取消', exact: true })))
      await dialog.waitFor({ state: 'detached' })
      await waitFor(() => node(identity.unrelated).evaluate(element => element.contains(document.activeElement)), 'cancel returns focus to original node')
      const notice = page.locator('.notification-card.error-toast')
      await notice.waitFor(); const noticeBox = await notice.boundingBox(), viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      assert.ok(noticeBox.x > viewport.width / 2 && noticeBox.y < 180, 'Deferred background error belongs at the window upper right')
      await nativeClick(notice.locator('.notification-dismiss'))
      await action('modal-reopen-after-error', () => nativeClick(node(identity.unrelated).locator('.workflow-generator-preview'), true))
      await editor.waitFor(); await editor.fill('Persisted unrelated document after background error')
      await action('modal-save-native-hit', () => nativeClick(dialog.locator('footer').getByRole('button', { name: '保存并关闭', exact: true })))
      await dialog.waitFor({ state: 'detached' })
      await waitFor(() => node(identity.unrelated).evaluate(element => element.contains(document.activeElement)), 'save returns focus to original node')
      await waitFor(async () => (await textView(identity.unrelated)).activeText === 'Persisted unrelated document after background error', 'unrelated modal save persists')
      const afterModal = await page.evaluate(() => ({ explicitInertCount: document.querySelectorAll('[inert]').length, openDialogs: document.querySelectorAll('dialog[open]').length }))
      await action('modal-error-navigate-library', () => nativeClick(page.getByRole('button', { name: '素材库', exact: true })))
      await action('modal-error-return-workbench', () => nativeClick(page.getByRole('button', { name: '工作台', exact: true })))
      await node(identity.waiting).waitFor(); await selectCanvas(identity.waiting)
      await nativeClick(node(identity.waiting).locator('button[aria-label^="版本管理"]'))
      await capture('native-modal-focus-saved-body-history-and-no-repeat')
      const repeatedNotices = await page.locator('.notification-card.error-toast').count()
      await page.keyboard.press('Escape')
      const observations = { visibleDuring, modalState, tabChecks, afterModal, repeatedNotices, noticeBox,
        statusObserved: result.runs[0].status, localActive: result.runs[0].execution?.localActive, requestCount: session.requests.length - before }
      report.modal = observations; save()
      assert.equal(visibleDuring, 0, 'Background generation error must be deferred while an unrelated native document modal owns interaction')
      assert.equal(modalState.noticesInside, 0, 'Background failure must not enter the unrelated modal')
      assert.equal(modalState.focused, true); assert.equal(modalState.editorText, 'Unsaved local modal text')
      assert.ok(tabChecks.every(check => check.retained), 'Tab escaped the actual document modal')
      assert.deepEqual(afterModal, { explicitInertCount: 0, openDialogs: 0 })
      assert.equal(repeatedNotices, 0); assert.equal(result.runs[0].execution?.localActive, false)
      assert.equal(session.requests.length, before + 1)
      return observations
    })

    await runCase('T02-T08-T15-main-image-preparation-interaction-and-stop', async () => {
      await reloadCanvas(); await dismissErrors()
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => !window.isDestroyed())?.setSize(1280, 900))
      const req = createRequire(path.join(session.appRoot, 'package.json'))
      const png = await req('sharp')({ create: { width: 96, height: 72, channels: 3, background: '#ee3322' } }).png().toBuffer()
      const fixturePath = path.join(session.temporary, 'non-sensitive-preparation.png'); fs.writeFileSync(fixturePath, png)
      const prepared = await page.evaluate(async ({ bytes, modelId, workflowId, itemId }) => {
        const api = window.videoTool
        const attachment = await api.importTextGenerationInput({ kind: 'image', name: 'non-sensitive-preparation.png', mimeType: 'image/png', bytes: new Uint8Array(bytes) })
        const workflow = await api.getWorkflowForCanvasItem(itemId)
        if (workflow.id !== workflowId) throw Error('Preparation fixture target changed')
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId, expectedGraphRevision: workflow.revision,
          operations: [{ type: 'add_nodes', nodes: [{ id: 'preparing', type: 'text_generation', position: { x: 100, y: 440 }, data: {
            label: 'Controlled image preparation', prompt: 'CASE:hang', generationPrompt: 'CASE:hang', modelConfigId: modelId,
            model: 'gpt-5.5', temperature: 0.3, maxTokens: 32, documentText: 'Original preparation body', attachments: [attachment] } }] }] })
        if (!receipt.ok) throw Error('Preparation fixture add-node rejected')
        const current = await api.getWorkflowForCanvasItem(itemId)
        return { inputId: attachment.inputId, nodeId: current.nodes.find(node => node.data.label === 'Controlled image preparation').id }
      }, { bytes: [...png], modelId: identity.modelId, workflowId: identity.workflowId, itemId: identity.itemId })
      report.preparationFixture = { ...prepared, path: fixturePath, sizeBytes: png.length }; save()
      await page.reload(); await node(prepared.nodeId).waitFor()
      await nativeClick(page.getByRole('button', { name: 'Fit View', exact: true }))
      const chunkDirectory = path.join(session.appRoot, 'out/main/chunks')
      const moduleFile = fs.readdirSync(chunkDirectory).filter(name => name.endsWith('.js')).map(name => path.join(chunkDirectory, name))
        .find(file => /export\s*\{[^}]*\bManagedImageInputStore as\b/s.test(fs.readFileSync(file, 'utf8')))
      if (!moduleFile) throw blocked('Current build does not expose a precisely identifiable ManagedImageInputStore; no preparation interception was attempted.')
      await app.evaluate(async (_electron, { moduleFile, inputId }) => {
        // Playwright Main evaluate runs without a dynamic-import callback. Node's
        // ESM-aware require reads the same production module instance instead.
        const load = process.getBuiltinModule('node:module').createRequire(moduleFile)
        const exports = load(moduleFile), Store = Object.values(exports).find(value => typeof value === 'function' && value.name === 'ManagedImageInputStore')
        if (!Store) throw Error('Exact ManagedImageInputStore export was not found')
        const original = Store.prototype.read
        const state = { inputId, entered: false, released: false, completed: 0, matches: [], autoReleased: false }
        let release, timer
        Store.prototype.read = async function (descriptor) {
          if (descriptor?.inputId === inputId) {
            const stack = new Error('preparation boundary').stack || ''
            state.matches.push({ at: Date.now(), stack })
            // Early start-time ownership checks still use the unmodified method.
            // Only the Executor's real local preparation read is delayed.
            if (!state.entered && stack.includes('TextGenerationExecutor')) {
              state.entered = true; state.enteredAt = Date.now()
              await new Promise(resolve => {
                release = () => { if (state.released) return; state.released = true; clearTimeout(timer); resolve() }
                timer = setTimeout(() => { state.autoReleased = true; release() }, 30000)
              })
              try { return await original.call(this, descriptor) } finally { state.completed++; state.completedAt = Date.now() }
            }
          }
          return original.call(this, descriptor)
        }
        const monitor = process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({ resolution: 20 }); monitor.enable()
        globalThis.__extendedPreparation = { state, release: () => { if (release) release(); return state.released },
          restore: () => { if (release) release(); Store.prototype.read = original; monitor.disable() },
          metrics: () => ({ maxMs: monitor.max / 1e6, p99Ms: monitor.percentile(99) / 1e6 }) }
      }, { moduleFile, inputId: prepared.inputId })
      await page.evaluate(() => {
        window.__extendedPreparation = { tasks: [], ticks: [] }
        new PerformanceObserver(list => window.__extendedPreparation.tasks.push(...list.getEntries().map(item => ({ start: item.startTime, duration: item.duration })))).observe({ type: 'longtask' })
        window.__extendedPreparation.interval = setInterval(() => window.__extendedPreparation.ticks.push(performance.now()), 100)
      })
      const before = session.requests.length
      try {
        await selectCanvas(prepared.nodeId)
        await nativeClick(page.locator('.canvas-node-composer[data-node-type=text_generation] button.media-composer__send'))
        const entered = await waitFor(async () => {
          const state = await app.evaluate(() => globalThis.__extendedPreparation.state)
          return state.entered ? state : session.requests.length > before ? { intercepted: false, ...state } : null
        }, 'real Main Executor image preparation gate', 8000)
        if (!entered.entered) throw blocked('The exact preparation read was not intercepted before HTTP; no preparation responsiveness claim is made. ' + JSON.stringify(entered))
        assert.equal(session.requests.length, before)
        const during = await textView(prepared.nodeId)
        assert.equal(during.runs[0]?.execution?.localActive, true)
        await action('preparation-zoom-in', () => nativeClick(page.getByRole('button', { name: 'Zoom In', exact: true })))
        await action('preparation-fit-view', () => nativeClick(page.getByRole('button', { name: 'Fit View', exact: true })))
        await action('preparation-pan-canvas', async () => {
          const bounds = await page.locator('.react-flow__pane').boundingBox()
          const x = bounds.x + bounds.width - 30, y = bounds.y + bounds.height - 30
          await page.mouse.move(x, y); await page.mouse.down({ button: 'middle' }); await page.mouse.move(x - 20, y - 15, { steps: 4 }); await page.mouse.up({ button: 'middle' })
        })
        await action('preparation-select-unrelated-node', () => selectCanvas(identity.unrelated))
        await action('preparation-open-unrelated-history', () => nativeClick(node(identity.unrelated).locator('button[aria-label^="版本管理"]')))
        await page.keyboard.press('Escape')
        await action('preparation-open-unrelated-body', () => nativeClick(node(identity.unrelated).locator('.workflow-generator-preview'), true))
        const dialog = page.locator('dialog[open].workflow-text-document-dialog')
        await dialog.locator('textarea').fill('Edited while Main prepares the exact image')
        await action('preparation-save-unrelated-body', () => nativeClick(dialog.locator('footer').getByRole('button', { name: '保存并关闭', exact: true })))
        await dialog.waitFor({ state: 'detached' })
        await action('preparation-navigate-library', () => nativeClick(page.getByRole('button', { name: '素材库', exact: true })))
        await action('preparation-return-workbench', () => nativeClick(page.getByRole('button', { name: '工作台', exact: true })))
        await selectCanvas(prepared.nodeId); assert.equal(session.requests.length, before)
        await capture('main-preparation-zero-post-interactive-before-stop')
        await action('preparation-stop-local-run', () => nativeClick(page.locator('.canvas-node-composer').getByRole('button', { name: /^停止(?:本地等待)?$/ })))
        const cancelled = await waitFor(async () => {
          const view = await textView(prepared.nodeId)
          return view.runs[0]?.status === 'cancelled' && view.runs[0]?.execution?.localActive === false ? view : null
        }, 'local cancellation finishes before held read is released')
        const gateAtCancel = await app.evaluate(() => globalThis.__extendedPreparation.state)
        assert.equal(gateAtCancel.released, false, 'Run cancellation must finish independently of the artificial read gate')
        assert.equal(await app.evaluate(() => globalThis.__extendedPreparation.release()), true)
        await waitFor(() => app.evaluate(() => globalThis.__extendedPreparation.state.completed === 1), 'original validated image read finishes after release')
        await delay(120)
        const metrics = await app.evaluate(() => ({ state: globalThis.__extendedPreparation.state, main: globalThis.__extendedPreparation.metrics() }))
        const renderer = await page.evaluate(() => {
          const state = window.__extendedPreparation
          clearInterval(state.interval)
          return { longTasks: state.tasks, tickGapMaxMs: state.ticks.reduce((maximum, tick, index, all) => index ? Math.max(maximum, tick - all[index - 1]) : maximum, 0), inertCount: document.querySelectorAll('[inert]').length }
        })
        assert.equal(metrics.state.autoReleased, false); assert.equal(session.requests.length, before)
        assert.equal(renderer.inertCount, 0); assert.ok(renderer.tickGapMaxMs < 2000)
        assert.equal((await textView(identity.unrelated)).activeText, 'Edited while Main prepares the exact image')
        await capture('main-preparation-cancelled-zero-post-and-unrelated-edit-retained')
        return { phaseObserved: during.runs[0].status, statusObserved: cancelled.runs[0].status, requestCount: 0, renderer, ...metrics,
          injection: 'Only exact synthetic inputId at the production Executor image-read boundary; original validated read resumed; no IPC/provider/persistence replacement.' }
      } finally {
        await app.evaluate(() => globalThis.__extendedPreparation?.restore()).catch(() => {})
        await page.evaluate(() => { if (window.__extendedPreparation?.interval) clearInterval(window.__extendedPreparation.interval) }).catch(() => {})
        // If a build could not expose the preparation boundary, stop any local
        // diagnostic hang rather than leave it active for another scenario.
        const view = await textView(prepared.nodeId).catch(() => null)
        if (view?.runs[0]?.execution?.canCancel) {
          await selectCanvas(prepared.nodeId).catch(() => {})
          const stop = page.locator('.canvas-node-composer').getByRole('button', { name: /^停止(?:本地等待)?$/ })
          if (await stop.count()) await nativeClick(stop).catch(() => {})
        }
      }
    })
    report.status = report.checks.some(check => check.status === 'Failed') ? 'Failed' : report.checks.some(check => check.status === 'Blocked') ? 'Blocked' : 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) await capture('setup-failure').catch(() => {})
  } finally {
    session.releaseScenario?.('gated-success'); session.releaseScenario?.('gated-disconnect')
    if (app) {
      await app.evaluate(() => globalThis.__extendedPreparation?.restore()).catch(() => {})
      await app.close().catch(error => { report.closeError = String(error) })
    }
    await session.close()
    report.cleanup = { ownedAppClosed: !report.closeError, localServerClosed: true,
      preparationInjectionScope: 'Only the isolated Main process; restoration attempted in both case and session finally before process close.' }
    report.finishedAt = new Date().toISOString(); save()
  }
  return report
}

module.exports = { runExtendedAcceptance }
