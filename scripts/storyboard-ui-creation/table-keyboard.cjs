'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

/** Native input against the isolated production App; public Main APIs seed/read fixtures only. */
async function runTableKeyboardCases({ driver, config, report, wait, assert }) {
  const observe = driver.evaluate, until = wait || driver.wait, check = assert
  const suffix = crypto.randomUUID().slice(0, 8)
  const state = { cases: [], expectedBooks: {}, expectedCanvas: {}, expectedPreferences: {}, coldPreferenceRequests: [] }
  report.observations ||= []; report.geometry ||= []; report.readbacks ||= []
  check(config.profile && path.resolve(config.profile).toLowerCase() === path.resolve(report.runtime.profile).toLowerCase(), 'Keyboard audit requires the isolated profile')
  driver.useWindow(report.runtime.windowId)
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length), selector)
  const record = (id, ux, status, detail) => {
    const value = { id, ux, status, reason: typeof detail === 'string' ? detail : detail.reason, detail,
      evidenceClass: 'Current isolated production Electron App + Main/SQLite; native keyboard/pointer; no supplier call' }
    state.cases.push(value); report.observations.push(value)
  }
  const run = async (id, ux, action, ready = true) => {
    if (!ready) { record(id, ux, 'Blocked', 'The independent public fixture failed.'); return false }
    try { record(id, ux, 'Passed', await action()); return true }
    catch (error) {
      const detail = { reason: String(error?.stack || error) }
      try { detail.capture = await driver.capture(id + '-failed') } catch { /* Retain original failure. */ }
      try {
        detail.dom = path.join(config.output, id + '-dom.json')
        fs.writeFileSync(detail.dom, JSON.stringify(await observe(() => ({ html: document.body.outerHTML, text: document.body.innerText })), null, 2))
      } catch { /* The real window may already be closed. */ }
      record(id, ux, 'Failed', detail)
      if (config.failFast) throw error
      try { await driver.key('Escape'); await driver.key('Escape') } catch { /* Continue independently. */ }
      return false
    }
  }
  const clickName = async (selector, names, partial = false) => {
    const match = await until(() => observe((selector, names, partial) => {
      const nodes = [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && !element.disabled)
      const index = nodes.findIndex(element => [element.getAttribute('aria-label'), element.textContent].filter(Boolean).some(label => names.some(name => partial ? label.trim().includes(name) : label.trim() === name)))
      return index < 0 ? null : { index }
    }, selector, names, partial), 'Native action ' + names.join('/'))
    await driver.click(selector, undefined, match.index)
  }
  const body = (id, scope = '.storyboard-table-main') => scope + ' [data-grid-address=' + JSON.stringify(id) + '] textarea'
  const replace = async (selector, value) => { await driver.click(selector); await driver.key('A', ['control']); await driver.paste(value) }
  const save = () => driver.key('S', ['control'])
  let setup
  const book = () => observe(id => window.videoTool.getStoryboardBook(id), setup.bookId)
  const graph = () => observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const cellValue = (document, id) => document.cells.find(cell => cell.cellId === id)?.value.text
  const acknowledged = (id, text) => until(async () => { const value = await book(); return cellValue(value, id) === text ? value : null }, 'Main acknowledged native body text')
  const openMain = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await visible('.storyboard-table-main,.storyboard-workspace')) await clickName('.nav-list button', ['分镜本', 'Storyboards'])
    await until(() => visible('.storyboard-table-main,.storyboard-workspace'), 'Storyboard view mounted')
    if (await visible('.storyboard-table-main')) await clickName('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
    await clickName('.storyboard-book-open', [setup.title], true)
    await until(() => visible(body(setup.cells[0][0])), 'Independent keyboard book mounted')
  }
  const focus = () => observe(() => {
    const active = document.activeElement
    return { tag: active?.tagName, address: active?.closest('[data-grid-address]')?.getAttribute('data-grid-address'),
      panel: Boolean(active?.closest('.storyboard-cell-composer')), name: active?.getAttribute('aria-label') || active?.textContent?.trim(),
      start: active?.selectionStart, end: active?.selectionEnd, value: active?.value }
  })
  const bodyFocus = id => until(async () => { const value = await focus(); return value.tag === 'TEXTAREA' && value.address === id ? value : null }, 'Native body owns focus')
  const gridFocus = id => until(async () => { const value = await focus(); return value.tag === 'DIV' && value.address === id ? value : null }, 'Current grid anchor owns focus')
  const pointAt = (selector, index) => observe((selector, index) => {
    const field = document.querySelector(selector), rect = field.getBoundingClientRect(), style = getComputedStyle(field)
    const measure = new OffscreenCanvas(1, 1).getContext('2d')
    if (!measure) throw Error('Text measurement is unavailable')
    measure.font = style.font || style.fontSize + ' ' + style.fontFamily
    const point = { x: rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) +
      measure.measureText(field.value.split('\n')[0].slice(0, index)).width + (parseFloat(style.letterSpacing) || 0) * index - field.scrollLeft,
      y: rect.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) + (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4) / 2 - field.scrollTop }
    return { ...point, hit: field.contains(document.elementFromPoint(point.x, point.y)), rect: rect.toJSON(), index }
  }, selector, index)
  const ready = await run('keyboard-independent-public-fixture', [], async () => {
    await driver.surface(1440, 960, 1)
    setup = await observe(async suffix => {
      const api = window.videoTool, title = 'Keyboard audit ' + suffix
      let document = await api.createStoryboardBook({ commandId: 'keyboard-book-' + suffix, title })
      const bookId = document.book.bookId
      const command = async (operation, guard) => {
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'keyboard-public-fixture-' + suffix, bookId, guard, operation })
        document = await api.getStoryboardBook(bookId)
      }
      await command({ kind: 'insertRows', count: 2 }, { structureRevision: document.book.structureRevision })
      const columns = [document.columns.find(column => column.kind === 'text' && column.binding.kind === 'prompt' && column.binding.role === 'visual')]
      columns.push(document.columns.find(column => column.kind === 'text' && column.columnId !== columns[0]?.columnId))
      if (columns.some(column => !column)) throw Error('Two native text columns are required')
      const rows = document.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
      const cells = rows.map(row => columns.map(column => document.cells.find(cell => cell.rowId === row.rowId && cell.columnId === column.columnId).cellId))
      for (const [index, text] of ['alpha beta gamma delta', 'secondary body'].entries()) {
        const cellId = cells[0][index], current = document.cells.find(cell => cell.cellId === cellId)
        await command({ kind: 'setCellValue', cellId, value: { kind: 'text', text } }, { cells: [{ cellId, expectedValueRevision: current.valueRevision }] })
        const latest = document.cells.find(cell => cell.cellId === cellId)
        await command({ kind: 'saveCellDraft', cellId, draft: { ...latest.draft, prompt: index ? 'secondary instruction' : 'primary instruction' } }, { cells: [{ cellId, expectedDraftRevision: latest.draftRevision }] })
      }
      await api.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main', preferences: {
        columns: [...columns.map((column, index) => ({ columnId: column.columnId, width: index ? 280 : 460, hidden: false })),
          ...document.columns.filter(column => !columns.some(selected => selected.columnId === column.columnId)).map(column => ({ columnId: column.columnId, width: 180, hidden: true }))],
        rowHeight: 'media', rowHeights: { [rows[1].rowId]: 88, [rows[2].rowId]: 174 }, search: '', sort: 'manual',
      } })
      const canvasTitle = 'Keyboard Canvas ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      const session = await api.getSessionState(), canvas = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === canvasTitle)
      if (!canvas) throw Error('Independent Canvas did not persist')
      const initialGraph = await api.getWorkflowForCanvasItem(canvas.id)
      const added = await api.addStoryboardToCanvas({ commandId: 'keyboard-source-' + suffix, bookId, workspaceItemId: canvas.id, expectedGraphRevision: initialGraph.revision, createVideoNodes: false })
      await api.setActiveWorkspaceItem(canvas.id)
      return { title, bookId, cells, rowIds: rows.map(row => row.rowId), columnIds: columns.map(column => column.columnId),
        canvas: { id: canvas.id, title: canvasTitle }, sourceId: added.nodeId, hostId: 'canvas:' + added.workflowId + ':' + added.nodeId }
    }, suffix)
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await until(() => visible('.nav-list'), 'Production window reloaded the persisted fixture')
    state.setup = setup
    return { reason: 'Public Main created one isolated three-row/two-visible-text-column fixture and an independent source Canvas; subsequent assertions use native App input.', setup }
  })
  const promptSelector = '.storyboard-cell-composer textarea[aria-label="单元格生成提示词"],.storyboard-cell-composer textarea[aria-label="Cell generation prompt"]'
  await run('keyboard-native-caret-selection-and-prompt-isolation', ['UX-06', 'UX-07', 'UX-09'], async () => {
    await openMain()
    const id = setup.cells[0][0], selector = body(id)
    const middle = await pointAt(selector, 8); check(middle.hit, 'The measured native body click is occluded')
    await driver.point(middle.x, middle.y)
    const clicked = await bodyFocus(id)
    check(clicked.start > 0 && clicked.start < clicked.value.length && clicked.start === clicked.end, 'Single body click did not place an interior caret')
    await until(() => visible('.storyboard-cell-composer'), 'Transient panel appeared')
    const afterPanel = await bodyFocus(id)
    check.equal(afterPanel.start, clicked.start, 'Panel mounting moved the native click caret')
    await driver.point(middle.x, middle.y, 2)
    const word = await bodyFocus(id)
    check.equal(word.value.slice(word.start, word.end).trim(), 'beta', 'Native double-click did not select the clicked word')
    const from = await pointAt(selector, 1), to = await pointAt(selector, 16)
    check(from.hit && to.hit, 'Native text drag has an occluded endpoint')
    await driver.input([{ type: 'mouseMove', x: from.x, y: from.y }, { type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 },
      ...Array.from({ length: 8 }, (_, index) => ({ type: 'mouseMove', x: from.x + (to.x - from.x) * (index + 1) / 8, y: from.y, modifiers: ['leftButtonDown'] })),
      { type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 }])
    const selected = await bodyFocus(id)
    check(selected.end - selected.start > 6 && selected.value.slice(selected.start, selected.end).includes('beta'), 'Native body drag did not retain its selection')
    const newBody = 'alpha beta gamma delta body edit', instruction = 'Independent instruction ' + suffix
    await replace(selector, newBody); await save(); await acknowledged(id, newBody)
    check.equal((await book()).cells.find(cell => cell.cellId === id).draft.prompt, 'primary instruction', 'Body editing changed the prompt')
    await replace(promptSelector, instruction); await save()
    await until(async () => { const document = await book(); return cellValue(document, id) === newBody && document.cells.find(cell => cell.cellId === id).draft.prompt === instruction }, 'Independent instruction saved')
    await driver.click(body(setup.cells[0][1]))
    await until(() => observe(selector => document.querySelector(selector)?.value === 'secondary instruction', promptSelector), 'Switching cells loads that cell instruction')
    await driver.click(selector)
    await until(() => observe((selector, instruction) => document.querySelector(selector)?.value === instruction, promptSelector, instruction), 'Returning restores the primary instruction')
    const longBody = Array.from({ length: 70 }, (_, index) => 'Readable line ' + index + ' alpha beta gamma').join('\n')
    await replace(selector, longBody); await save(); await acknowledged(id, longBody)
    await driver.key('Home', ['control'])
    const start = await observe(selector => { const field = document.querySelector(selector); return { caret: field.selectionStart, scrollTop: field.scrollTop, gridTop: field.closest('[role="grid"]').scrollTop } }, selector)
    await driver.key('End', ['control'])
    const end = await observe(selector => { const field = document.querySelector(selector); return { caret: field.selectionStart, scrollTop: field.scrollTop, scrollHeight: field.scrollHeight, clientHeight: field.clientHeight,
      gridTop: field.closest('[role="grid"]').scrollTop, count: document.querySelectorAll(selector).length, value: field.value } }, selector)
    check.equal(start.caret, 0); check.equal(end.caret, longBody.length)
    check(end.scrollTop > start.scrollTop && end.scrollHeight > end.clientHeight && end.count === 1, 'Long body is not readable by native internal scrolling in one editor')
    check.equal(end.gridTop, start.gridTop, 'Body caret scrolling moved the outer grid')
    const capture = await driver.capture('keyboard-long-body-native-end')
    await openMain(); await driver.click(selector)
    check.equal(await observe(selector => document.querySelector(selector).value, selector), longBody)
    await until(() => observe((selector, instruction) => document.querySelector(selector)?.value === instruction, promptSelector, instruction), 'Reopened panel retained its acknowledged instruction')
    report.geometry.push({ id: 'keyboard-native-body-selection', middle, clicked, afterPanel, word, selected, start, end })
    return { reason: 'Native interior click, double-click word and drag selection keep body focus; prompt/body survive switching and reopening; native Ctrl+Home/End reads long content within one host editor.', capture, instruction }
  }, ready)
  await run('keyboard-native-tab-escape-and-tsv-states', ['UX-07', 'UX-11'], async () => {
    await openMain()
    const id = setup.cells[0][0], selector = body(id), otherBefore = cellValue(await book(), setup.cells[0][1])
    const literal = 'native\tcell\npaste'
    await replace(selector, literal); await save(); await acknowledged(id, literal)
    check.equal(cellValue(await book(), setup.cells[0][1]), otherBefore, 'Native textarea TSV paste wrote another cell')
    await driver.key('Tab')
    await until(() => observe(() => {
      const panel = document.querySelector('.storyboard-cell-composer'), first = panel?.querySelector('button:not([disabled]),textarea,input,select')
      return Boolean(first && document.activeElement === first)
    }), 'Body Tab enters first panel control')
    await driver.key('Tab', ['shift']); await bodyFocus(id)
    await driver.key('Tab', ['shift']); await gridFocus(id)
    await driver.key('F2'); await bodyFocus(id)
    await until(() => visible('.storyboard-cell-composer'), 'F2 body panel')
    await driver.key('Escape'); await bodyFocus(id)
    check(!await visible('.storyboard-cell-composer'), 'First native Escape did not close only the panel')
    await driver.key('Escape'); await gridFocus(id)
    await driver.paste('G11\tG12\nG21\tG22')
    const expected = [['G11', 'G12'], ['G21', 'G22']]
    const pasted = await until(async () => { const document = await book(); return expected.every((row, r) => row.every((text, c) => cellValue(document, setup.cells[r][c]) === text)) ? document : null }, 'Native grid TSV writes exact two by two cells')
    await driver.key('Down'); await gridFocus(setup.cells[1][0])
    await driver.key('Home'); await gridFocus('row:' + setup.rowIds[1])
    await driver.key('End'); await gridFocus(setup.cells[1][1])
    await driver.key('End', ['control']); await gridFocus(setup.cells[2][1])
    check.deepEqual((await book()).cells, pasted.cells, 'Grid navigation changed values or drafts')
    return { reason: 'Native textarea paste stays literal; Tab/Shift+Tab/F2/Escape follow body/panel/grid states; native grid paste writes exact cells and arrows/Home/End navigate without changing content.', capture: await driver.capture('keyboard-grid-native-tsv-navigation') }
  }, ready)
  await run('keyboard-canvas-body-does-not-edit-graph', ['UX-11', 'UX-25'], async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.canvas.title])) await clickName('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
    await driver.click('.workspace-item-select', [setup.canvas.title])
    const scope = '.react-flow__node[data-id=' + JSON.stringify(setup.sourceId) + ']'
    await until(() => visible(scope + ' .storyboard-source-node'), 'Actual shared book source card')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    else {
      const point = await observe(() => {
        const pane = [...document.querySelectorAll('.react-flow__pane')].find(element => element.getClientRects().length), rect = pane?.closest('.react-flow')?.getBoundingClientRect()
        if (!pane || !rect) return null
        for (let y = Math.max(8, rect.top + 12); y < Math.min(innerHeight - 8, rect.bottom - 12); y += 24)
          for (let x = Math.max(8, rect.left + 12); x < Math.min(innerWidth - 8, rect.right - 12); x += 24)
            if ([-4, 0, 4].every(dx => [-4, 0, 4].every(dy => document.elementFromPoint(x + dx, y + dy) === pane))) return { x, y }
        return null
      })
      check(point, 'Actual Canvas fit menu has no unoccluded pane target')
      await driver.input([{ type: 'mouseMove', ...point }, { type: 'mouseDown', ...point, button: 'right', clickCount: 1 }, { type: 'mouseUp', ...point, button: 'right', clickCount: 1 }])
      await clickName('.canvas-context-menu [role="menuitem"]', ['适应', 'Fit'], true)
    }
    await driver.delay(400)
    const beforeGraph = await graph(), id = setup.cells[0][0], selector = body(id, scope), beforeText = cellValue(await book(), id)
    check(typeof beforeText === 'string' && beforeText.length, 'Canvas keyboard fixture needs existing text')
    await driver.click(selector); await driver.key('End', ['control']); await driver.type(' Q'); await save(); await acknowledged(id, beforeText + ' Q')
    await driver.key('Home', ['control']); await driver.key('Delete'); await save(); await acknowledged(id, (beforeText + ' Q').slice(1))
    await driver.key('Z', ['control']); await save(); await acknowledged(id, beforeText + ' Q')
    const afterGraph = await graph()
    check.deepEqual(afterGraph.nodes, beforeGraph.nodes, 'Native body Space/Delete/Undo removed or moved Canvas nodes')
    check.deepEqual(afterGraph.edges, beforeGraph.edges, 'Native body Space/Delete/Undo changed Canvas edges')
    await bodyFocus(id)
    return { reason: 'In the actual source card, native Space types text, Delete removes a character, and Ctrl+Z restores that text; Main graph nodes/positions/edges stay exact.', capture: await driver.capture('keyboard-canvas-native-body-undo'), beforeText, afterText: beforeText + ' Q' }
  }, ready)
  await run('keyboard-final-main-and-cold-readbacks', [], async () => {
    await save()
    const document = await book()
    const generations = await observe(async cells => Promise.all(cells.map(target => window.videoTool.listStoryboardCellGenerations(target))), document.cells.filter(cell => setup.cells.flat().includes(cell.cellId)).map(({ bookId, rowId, columnId, cellId }) => ({ bookId, rowId, columnId, cellId })))
    check(generations.every(items => items.length === 0), 'Keyboard operations created a generation task')
    state.expectedBooks[setup.bookId] = document; state.expectedCanvas[setup.canvas.id] = await graph()
    state.coldPreferenceRequests = ['storyboard-main', setup.hostId].map(hostId => ({ bookId: setup.bookId, hostId }))
    for (const request of state.coldPreferenceRequests) state.expectedPreferences[setup.bookId + ':' + request.hostId] = await observe(request => window.videoTool.getStoryboardViewPreferences(request), request)
    report.readbacks.push({ id: 'keyboard-final', books: state.expectedBooks, canvases: state.expectedCanvas, preferences: state.expectedPreferences })
    return { reason: 'Exact Main document/graph/preferences captured for the separate root-owned cold process; no generation was created.' }
  }, ready)
  record('keyboard-native-ime-full-virtualization-performance', ['UX-10', 'UX-18', 'UX-20'], 'Unrun',
    'This three-row real App fixture does not establish genuine Windows IME, native OS DPI, full mixed-height scroll anchoring or production Main 100/1000-row performance. Existing renderer performance evidence remains separate.')
  return state
}
module.exports = { runTableKeyboardCases }
