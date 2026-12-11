'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

/** Current App only. Input uses Electron; evaluation observes DOM or calls public Main fixture/readback APIs. */
async function runTableCanvasCases({ driver, config, report, wait, assert }) {
  const observe = driver.evaluate, until = wait || driver.wait, check = assert
  const suffix = crypto.randomUUID().slice(0, 8)
  const state = { cases: [], expectedBooks: {}, expectedCanvas: {}, expectedPreferences: {}, suffix }
  report.observations ||= []; report.readbacks ||= []; report.geometry ||= []
  check(config.profile && config.output && config.temporary, 'Table audit needs explicit isolated paths')
  check(path.resolve(report.runtime.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Refusing to drive a non-isolated App')
  driver.useWindow(report.runtime.windowId)
  const record = (id, ux, status, detail) => {
    const row = { id, ux, status, reason: typeof detail === 'string' ? detail : detail?.reason || id,
      ...(typeof detail === 'object' ? { detail } : {}), evidenceClass: 'Current isolated Electron App + production Main/SQLite; no supplier call' }
    state.cases.push(row); report.observations.push(row); return row
  }
  const run = async (id, ux, action, dependency = true) => {
    if (!dependency) { record(id, ux, 'Blocked', 'A prerequisite case failed; see earlier table/Canvas cases.'); return false }
    try { record(id, ux, 'Passed', await action()); return true }
    catch (error) {
      const detail = { reason: String(error?.stack || error) }
      try { detail.capture = await driver.capture(id + '-failed') } catch { /* Keep original failure. */ }
      try {
        const file = path.join(config.output, id + '-dom.json')
        fs.writeFileSync(file, JSON.stringify(await observe(() => ({ html: document.body.outerHTML, text: document.body.innerText })), null, 2))
        detail.dom = file
      } catch { /* The driver may already have closed. */ }
      record(id, ux, 'Failed', detail)
      if (config.failFast) throw error
      try { await driver.key('Escape'); await driver.key('Escape') } catch { /* Continue independently. */ }
      return false
    }
  }
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(e => e.getClientRects().length), selector)
  const clickName = async (selector, names, exact = true) => {
    const index = await until(() => observe((selector, names, exact) => {
      const elements = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled)
      const index = elements.findIndex(e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent].filter(Boolean).some(label =>
        names.some(name => new RegExp(exact ? '^(?:' + name + ')$' : name, 'iu').test(label.trim()))))
      return index < 0 ? null : { index }
    }, selector, names, exact), 'Visible action ' + names.join(' / '))
    await driver.click(selector, undefined, index.index)
  }
  const replace = async (selector, value) => { await driver.click(selector); await driver.key('A', ['control']); await driver.paste(value) }
  const getBook = id => observe(id => window.videoTool.getStoryboardBook(id), id)
  const getCanvas = () => observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const listBooks = () => observe(() => window.videoTool.listStoryboardBooks({ limit: 100 }))
  const preferences = (bookId, hostId = 'storyboard-main') => observe(request => window.videoTool.getStoryboardViewPreferences(request), { bookId, hostId })
  const save = async () => { await driver.key('S', ['control']) }
  const readback = (id, value) => { report.readbacks.push({ id, at: new Date().toISOString(), value }); return value }
  const awaitBook = (id, predicate, label) => until(async () => { const value = await getBook(id); return predicate(value) ? value : null }, label)
  const awaitCanvas = (predicate, label) => until(async () => { const value = await getCanvas(); return predicate(value) ? value : null }, label)
  const textCell = book => {
    const column = book.columns.find(c => !c.deletedAt && c.binding.kind === 'prompt' && c.binding.role === 'visual')
    const row = book.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)[0]
    const cell = book.cells.find(c => c.columnId === column?.columnId && c.rowId === row?.rowId)
    check(cell && column && row, 'The new book must have a stable first row and visual body cell')
    return { column, row, cell }
  }
  const bodySelector = (cellId, prefix = '.storyboard-table-main') => `${prefix} [data-grid-address="${cellId}"] textarea`
  const bookNav = async () => {
    await driver.key('Escape')
    if (!await visible('.storyboard-table-main,.storyboard-workspace')) {
      await clickName('.nav-list button', ['分镜本', 'Storyboards'])
      await until(() => visible('.storyboard-table-main,.storyboard-workspace'), 'Storyboard navigation mounted')
    }
    if (await visible('.storyboard-table-main')) await clickName('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
    await until(() => visible('.storyboard-workspace > .storyboard-toolbar'), 'Storyboard catalogue')
  }
  const openBook = async title => {
    await bookNav()
    await clickName('.storyboard-book-open', [title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')], false)
    await until(() => visible('.storyboard-table-main [role="grid"]'), 'Actual standalone table')
  }
  const readAppearance = () => observe(async () => {
    const value = await window.videoTool.getSettings()
    return { theme: value.appearanceTheme, language: value.interfaceLanguage }
  })
  const changeAppearance = async (theme, language) => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await visible('.general-settings-panel')) await clickName('.app-navigation-rail button,.nav-list button', ['设置', 'Settings'])
    if (!await visible('.general-settings-panel')) await driver.click('.settings-nav > button:first-of-type')
    await until(() => visible('.general-settings-panel'), 'Actual general settings')
    for (const [field, key, expected] of [[1, 'appearanceTheme', theme], [2, 'interfaceLanguage', language]]) {
      const selector = '.general-settings-field:nth-of-type(' + field + ') .select-menu-button'
      const current = await observe(async key => (await window.videoTool.getSettings())[key], key)
      await until(() => observe((selector, current) => document.querySelector(selector)?.getAttribute('data-value') === current, selector, current), 'Settings trigger reflects acknowledged current value')
      if (current === expected) continue
      await until(async () => { const target = await driver.find(selector); return target?.point ? target : null }, 'Uncovered actual appearance trigger')
      await driver.click(selector)
      const listId = await until(() => observe(selector => {
        const trigger = document.querySelector(selector)
        return trigger?.getAttribute('aria-expanded') === 'true' ? trigger.getAttribute('aria-controls') : null
      }, selector), 'Appearance listbox opened')
      await driver.click('[id=' + JSON.stringify(listId) + '] .select-menu-option[data-value="' + expected + '"]')
      await until(() => observe(async (selector, key, expected) => {
        const current = await window.videoTool.getSettings()
        return current[key] === expected && document.querySelector(selector)?.getAttribute('data-value') === expected
      }, selector, key, expected), 'Main acknowledged this native appearance selection')
      // SelectMenu intentionally keeps the chosen list open. Close that layer
      // with a native key before another control can be expected to receive input.
      await driver.key('Escape')
      await until(() => observe((selector, listId) => {
        const trigger = document.querySelector(selector), list = document.getElementById(listId)
        return trigger?.getAttribute('aria-expanded') === 'false' && (!list || !list.getClientRects().length)
      }, selector, listId), 'Selected appearance listbox closed')
      check(await visible('.general-settings-panel'), 'Closing a selection also closed the underlying settings layer')
    }
    await until(() => observe(async (theme, language) => { const value = await window.videoTool.getSettings(); return value.appearanceTheme === theme && value.interfaceLanguage === language }, theme, language), 'Main acknowledged actual appearance choices')
    await driver.key('Escape')
    await until(async () => !await visible('.general-settings-panel'), 'Native Escape closed the acknowledged settings layer')
  }
  const dimensions = async () => {
    await clickName('.storyboard-table-main > .storyboard-header button', ['更多', 'More'])
    await clickName('.storyboard-menu button', ['显示列与尺寸', 'Columns and dimensions'])
    await until(() => visible('.storyboard-dialog .storyboard-view-options'), 'Native columns and dimensions dialog')
  }
  const closeDimensions = async () => {
    await clickName('.storyboard-dialog > header button', ['关闭', 'Close'])
    await until(async () => !await visible('.storyboard-dialog'), 'Dimensions dialog closed')
  }
  const tableGeometry = () => observe(() => {
    const sheet = document.querySelector('.storyboard-table-main'), header = sheet?.querySelector(':scope > .storyboard-header'), grid = sheet?.querySelector('[role="grid"]')
    if (!sheet || !header || !grid) return null
    const rect = element => element.getBoundingClientRect().toJSON()
    const editor = sheet.querySelector('.storyboard-editor-layout'), editorStyle = getComputedStyle(editor)
    const shown = element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden'
    return {
      viewport: { width: innerWidth, height: innerHeight, zoom: window.visualViewport?.scale ?? 1 },
      page: { rootClient: document.documentElement.clientWidth, rootScroll: document.documentElement.scrollWidth,
        bodyClient: document.body.clientWidth, bodyScroll: document.body.scrollWidth, scrollLeft: document.scrollingElement?.scrollLeft ?? 0 },
      theme: document.documentElement.dataset.theme, language: document.documentElement.lang,
      sheet: rect(sheet), header: rect(header), editorContentWidth: editor.clientWidth - parseFloat(editorStyle.paddingLeft) - parseFloat(editorStyle.paddingRight), grid: { ...rect(grid), clientWidth: grid.clientWidth, scrollWidth: grid.scrollWidth,
        scrollLeft: grid.scrollLeft, overflowX: getComputedStyle(grid).overflowX },
      firstRow: [...(grid.querySelector('.storyboard-grid-row')?.querySelectorAll('[role="gridcell"]') ?? [])].slice(0, 2).map(element => ({
        cellId: element.getAttribute('data-grid-address'), rect: rect(element), textEditors: element.querySelectorAll('textarea').length })),
      headers: [...grid.querySelectorAll('[data-grid-address^="column:"]')].filter(shown).map(element => ({
        id: element.getAttribute('data-grid-address').slice(7), title: element.textContent.trim(), rect: rect(element) })),
      toolbar: [...header.querySelectorAll('button,input,output,.storyboard-selection-count')].filter(shown).map(element => ({
        name: element.getAttribute('aria-label') || element.textContent.trim(), kind: element.tagName, disabled: Boolean(element.disabled), rect: rect(element) })),
      headerCount: sheet.querySelectorAll(':scope > .storyboard-header').length,
      composers: [...document.querySelectorAll('.storyboard-cell-composer')].filter(shown).length,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].filter(shown).length,
    }
  })
  const assertCompactTable = (layout, label) => {
    check(layout, label + ': mounted actual table')
    const { page, sheet, header, grid, viewport, toolbar } = layout
    check(page.rootScroll <= page.rootClient + 1 && page.bodyScroll <= viewport.width + 1, label + ': horizontal overflow escaped to the main page')
    check(sheet.left >= -1 && sheet.right <= viewport.width + 1 && grid.left >= sheet.left - 1 && grid.right <= sheet.right + 1, label + ': table escaped the window')
    check(header.top >= -1 && header.bottom <= viewport.height + 1 && header.bottom <= grid.top + 1, label + ': toolbar/header overlap')
    check.equal(layout.headerCount, 1, label + ': repeated persistent table toolbars')
    const middle = toolbar.map(item => item.rect.y + item.rect.height / 2)
    check(middle.length >= 5 && Math.max(...middle) - Math.min(...middle) <= 4, label + ': toolbar wrapped into multiple rows')
    check(toolbar.every(item => item.rect.left >= header.left - 1 && item.rect.right <= header.right + 1 &&
      item.rect.top >= header.top - 1 && item.rect.bottom <= header.bottom + 1), label + ': primary toolbar controls are clipped')
    check(Math.abs(grid.width - layout.editorContentWidth) <= 3, label + ': persistent side panel removed table width')
  }
  const assertCreativeFirstScreen = (layout, imageId, bodyId, label) => {
    assertCompactTable(layout, label)
    check.deepEqual(layout.headers.slice(0, 2).map(item => item.id), [imageId, bodyId], label + ': creation columns are not first')
    check(layout.grid.scrollLeft <= 1, label + ': first-screen evidence was horizontally scrolled')
    check(layout.headers.slice(0, 2).every(item => item.rect.left >= layout.grid.left - 1 &&
      item.rect.right <= layout.grid.right + 1 && item.rect.bottom <= layout.viewport.height), label + ': image/body columns are not visible together')
    check.equal(layout.firstRow.length, 2, label + ': first row image and body cells are absent')
    check(layout.firstRow.every(item => item.rect.left >= layout.grid.left - 1 && item.rect.right <= layout.grid.right + 1 &&
      item.rect.top >= layout.grid.top && item.rect.bottom <= Math.min(layout.grid.bottom, layout.viewport.height) + 1), label + ': first row image/body cells are not visible together')
    check.equal(layout.firstRow[1].textEditors, 1, label + ': first-screen body is not a native editor')
    check.equal(layout.composers + layout.dialogs, 0, label + ': an unrequested persistent layer is present')
  }
  const atViewport = async (id, width, height, appearance, action) => {
    const original = await readAppearance()
    let result, failure, measurement
    try {
      await driver.key('Escape'); await driver.key('Escape')
      measurement = await driver.surface(width, height, 1)
      report.geometry.push({ id: id + '-actual-window', measurement })
      check.equal(measurement.bounds.width, width, 'The native window did not attain the requested width')
      check.equal(measurement.bounds.height, height, 'The native window did not attain the requested height')
      check.equal(measurement.actualZoom, 1, 'Viewport acceptance must use real logical window size at 100% Electron zoom')
      if (appearance) await changeAppearance(appearance.theme, appearance.language)
      result = await action(measurement)
    } catch (error) {
      failure = error
      try {
        const capture = await driver.capture(id + '-actual-size-failed')
        failure = new Error(String(error?.stack || error) + '\nFailure captured before restoring the window: ' + capture)
      } catch { /* Retain the actual failure. */ }
    } finally {
      try {
        await driver.key('Escape'); await driver.key('Escape')
        const restored = await driver.surface(1440, 960, 1)
        check.equal(restored.bounds.width, 1440); check.equal(restored.bounds.height, 960)
        const current = await readAppearance()
        if (current.theme !== original.theme || current.language !== original.language) await changeAppearance(original.theme, original.language)
        await openBook(independent.book.title)
        report.geometry.push({ id: id + '-restored-window-and-appearance', restored, appearance: await readAppearance() })
      } catch (error) {
        failure = new Error((failure ? String(failure?.stack || failure) + '\n' : '') + 'Viewport restoration failed: ' + String(error?.stack || error))
      }
    }
    if (failure) throw failure
    return { ...result, measurement, originalAppearance: original }
  }
  state.viewportBookIds = []
  const activateCanvas = async () => {
    await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.canvas.title])) {
      await clickName('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
      await until(() => driver.find('.workspace-item-select', [setup.canvas.title]), 'Workbench sidebar contains the isolated Canvas')
    }
    await driver.click('.workspace-item-select', [setup.canvas.title])
    await until(() => visible('.react-flow__pane'), 'Actual Canvas')
  }
  const emptyCanvasPoint = async (fractionX = 0.2, fractionY = 0.2) => observe((fx, fy) => {
    const pane = [...document.querySelectorAll('.react-flow__pane')].find(element => element.getClientRects().length)
    const flow = pane?.closest('.react-flow'), viewport = flow?.querySelector('.react-flow__viewport')
    if (!pane || !flow || !viewport) return null
    const rect = flow.getBoundingClientRect(), origin = viewport.getBoundingClientRect(), matrix = new DOMMatrix(getComputedStyle(viewport).transform)
    const left = Math.max(0, rect.left) + 8, right = Math.min(innerWidth, rect.right) - 8
    const top = Math.max(0, rect.top) + 8, bottom = Math.min(innerHeight, rect.bottom) - 8
    if (left >= right || top >= bottom || matrix.a <= 0 || matrix.d <= 0) return null
    let samples = 0
    const probe = (rawX, rawY, search) => {
      const x = Math.round(rawX), y = Math.round(rawY); samples += 1
      if (x < left || x > right || y < top || y > bottom || document.elementFromPoint(x, y) !== pane) return null
      // Use a small real hit area, not a one-pixel gap alongside a node or a port.
      if (![-4, 0, 4].every(dx => [-4, 0, 4].every(dy => document.elementFromPoint(x + dx, y + dy) === pane))) return null
      return { x, y, flow: { x: (x - origin.x) / matrix.a, y: (y - origin.y) / matrix.d }, zoom: matrix.a, search, samples }
    }
    for (const [xPart, yPart] of [[fx, fy], [0.78, 0.3], [0.7, 0.68], [0.25, 0.73], [0.5, 0.5], [0.9, 0.12]]) {
      const point = probe(rect.x + rect.width * xPart, rect.y + rect.height * yPart, 'preferred')
      if (point) return point
    }
    // A dense graph can cover every preferred fraction while leaving a usable
    // pane elsewhere. Observe the complete visible surface without moving nodes.
    const columns = Math.ceil((right - left) / 24), rows = Math.ceil((bottom - top) / 24)
    for (let row = 0; row <= rows; row += 1) for (let column = 0; column <= columns; column += 1) {
      const point = probe(left + (right - left) * column / columns, top + (bottom - top) * row / rows, 'visible-grid')
      if (point) return point
    }
    return null
  }, fractionX, fractionY)
  const rightClick = async (x, y) => driver.input([{ type: 'mouseMove', x, y },
    { type: 'mouseDown', x, y, button: 'right', clickCount: 1 }, { type: 'mouseUp', x, y, button: 'right', clickCount: 1 }])
  const paneFocus = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    const point = await until(() => emptyCanvasPoint(0.9, 0.85), 'Unoccluded Canvas pane')
    await driver.input([{ type: 'mouseMove', x: point.x, y: point.y }]); await driver.paint()
    check(await observe(point => document.elementFromPoint(point.x, point.y)?.classList.contains('react-flow__pane'), point), 'Native pane focus point became occluded')
    await driver.point(point.x, point.y)
    report.geometry.push({ id: 'native-canvas-pane-focus', ...point })
  }
  const fitCanvas = async () => {
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    else {
      const point = await until(() => emptyCanvasPoint(), 'Canvas fit menu point')
      await rightClick(point.x, point.y)
      await clickName('.canvas-context-menu [role="menuitem"]', ['适应', 'Fit'], false)
    }
    await driver.delay(400)
  }
  const drag = async (selector, dx, dy, { cancel = false } = {}) => {
    const from = await until(() => driver.find(selector), 'Native drag target ' + selector)
    check(from.point, 'The drag handle must be visibly hit-testable')
    const start = from.point
    await driver.input([{ type: 'mouseMove', ...start }, { type: 'mouseDown', ...start, button: 'left', clickCount: 1 }])
    await driver.input(Array.from({ length: 6 }, (_, i) => ({ type: 'mouseMove', x: start.x + dx * (i + 1) / 6, y: start.y + dy * (i + 1) / 6,
      modifiers: ['leftButtonDown'] })))
    if (cancel) await driver.key('Escape')
    await driver.input([{ type: 'mouseUp', x: start.x + dx, y: start.y + dy, button: 'left', clickCount: 1 }])
  }
  const connect = async (source, target) => {
    const inspect = selectors => observe(selectors => selectors.map(selector => {
      const element = document.querySelector(selector), rect = element?.getBoundingClientRect(), style = element ? getComputedStyle(element) : undefined
      const hit = rect ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : undefined
      return { selector, rect: rect?.toJSON(), opacity: style?.opacity, pointerEvents: style?.pointerEvents,
        centerHit: hit?.outerHTML.slice(0, 1200), viewport: document.querySelector('.react-flow__viewport')?.getAttribute('style') }
    }), selectors)
    const ownerPoint = async selector => {
      await until(() => driver.find(selector), 'Mounted graph endpoint ' + selector)
      return observe(selector => {
        const element = document.querySelector(selector), rect = element?.closest('.workflow-node')?.getBoundingClientRect()
        return rect && rect.width && rect.height ? { x: rect.x + Math.min(12, rect.width / 2), y: rect.y + rect.height / 2 } : null
      }, selector)
    }
    const startHover = await ownerPoint(source)
    check(startHover, 'Source connection owner is not mounted')
    await driver.input([{ type: 'mouseMove', ...startHover }]); await driver.paint()
    const from = await driver.find(source)
    check(from?.point, 'Native hover did not reveal the source endpoint: ' + JSON.stringify(await inspect([source])))
    await driver.input([{ type: 'mouseMove', ...from.point }]); await driver.paint()
    check(await observe((selector, point) => document.querySelector(selector)?.contains(document.elementFromPoint(point.x, point.y)), source, from.point), 'Native mouse-down must hit the revealed source endpoint')
    let pointer = from.point, pressed = false
    try {
      await driver.input([{ type: 'mouseDown', ...pointer, button: 'left', clickCount: 1 }]); pressed = true
      const targetHover = await ownerPoint(target)
      check(targetHover, 'Target connection owner is not mounted')
      await driver.input(Array.from({ length: 12 }, (_, i) => ({ type: 'mouseMove', x: pointer.x + (targetHover.x - pointer.x) * (i + 1) / 12,
        y: pointer.y + (targetHover.y - pointer.y) * (i + 1) / 12, modifiers: ['leftButtonDown'] })))
      pointer = targetHover; await driver.paint()
      const to = await driver.find(target), diagnostics = await inspect([source, target])
      report.geometry.push({ id: 'native-connection-hit-targets', from, to, diagnostics })
      check(to?.point, 'Native drag hover did not reveal the target endpoint: ' + JSON.stringify({ to, diagnostics }))
      pointer = to.point
      await driver.input([{ type: 'mouseMove', ...pointer, modifiers: ['leftButtonDown'] }]); await driver.paint()
      check(await observe((selector, point) => document.querySelector(selector)?.contains(document.elementFromPoint(point.x, point.y)), target, pointer), 'Native mouse-up must hit the revealed target endpoint')
      await driver.input([{ type: 'mouseUp', ...pointer, button: 'left', clickCount: 1 }]); pressed = false
    } finally {
      if (pressed) { await driver.key('Escape'); await driver.input([{ type: 'mouseUp', ...pointer, button: 'left', clickCount: 1 }]) }
    }
  }
  let setup, independent, independentBody, canvasSource, canvasBook, videoNode
  const ready = await run('table-isolated-canvas-fixture', [], async () => {
    await until(() => observe(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'Production App navigation')
    setup = await observe(async suffix => {
      const api = window.videoTool, title = 'Storyboard audit Canvas ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title })
      const session = await api.getSessionState(), canvas = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === title)
      if (!canvas) throw Error('Canvas fixture did not persist')
      await api.setActiveWorkspaceItem(canvas.id)
      return { canvas: { id: canvas.id, title: canvas.title }, initialCanvasIds: session.workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id),
        initialGraph: await api.getWorkflowForCanvasItem(canvas.id) }
    }, suffix)
    // Reload the persisted fixture into the App once; all acceptance navigation below is a native click.
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await until(() => driver.find('.workspace-item-select', [setup.canvas.title]), 'Fixture projected into real sidebar')
    state.setup = setup
    return { reason: 'One isolated Canvas fixture created via public Main; subsequent storyboard creation uses actual UI.', canvas: setup.canvas }
  })
  const created = await run('table-catalogue-ui-create', ['UX-01', 'UX-02', 'UX-05', 'UX-21'], async () => {
    await bookNav()
    const before = await listBooks()
    await clickName('.storyboard-workspace .primary-button', ['新建分镜本', 'New storyboard'])
    await until(() => visible('.storyboard-table-main [role="grid"]'), 'UI-created storyboard editor')
    const after = await listBooks(), added = after.items.filter(book => !before.items.some(old => old.bookId === book.bookId))
    check.equal(added.length, 1, 'One UI click must create exactly one book')
    independent = await getBook(added[0].bookId); independentBody = textCell(independent)
    const graph = await getCanvas(), session = await observe(() => window.videoTool.getSessionState())
    check.deepEqual(session.workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id), setup.initialCanvasIds, 'Standalone creation must not create another Canvas')
    check.deepEqual(graph.nodes, setup.initialGraph.nodes, 'Standalone creation must not add or change Canvas nodes')
    check.deepEqual(graph.edges, setup.initialGraph.edges, 'Standalone creation must not add or change Canvas edges')
    check(!independent.book.defaults.configuration.modelConfigId && !independentBody.cell.draft.modelConfigId, 'A new book selected a model unexpectedly')
    const title = 'Storyboard body ' + suffix
    await replace('.storyboard-title', title); await save()
    independent = await awaitBook(independent.book.bookId, book => book.book.title === title, 'Saved UI book title')
    const ui = await observe(() => ({ headers: [...document.querySelectorAll('.storyboard-grid-header [role="columnheader"]')].map(e => e.textContent.trim()),
      composers: document.querySelectorAll('.storyboard-cell-composer').length, dialogs: [...document.querySelectorAll('[role="dialog"]')].filter(e => e.getClientRects().length).length }))
    check(ui.headers[1].includes('分镜图') && ui.headers[2].includes('画面描述'), 'New creation projection must begin with storyboard image and visual text')
    check.equal(ui.composers + ui.dialogs, 0, 'A new table must not open persistent generation/defaults panels')
    return { reason: 'Native catalogue create produced one stable book with a row, creative columns and no model or Canvas side effect.', bookId: independent.book.bookId, ui, capture: await driver.capture('table-new-book') }
  }, ready)
  await run('table-viewport-1280-creation-and-legacy-preferences', ['UX-01'], async () =>
    atViewport('table-1280', 1280, 820, undefined, async () => {
      await openBook(independent.book.title)
      const imageColumn = independent.columns.find(column => !column.deletedAt && column.kind === 'image' && column.binding.kind === 'reference')
      check(imageColumn, 'Creation view requires the actual image column')
      const initial = await tableGeometry()
      assertCreativeFirstScreen(initial, imageColumn.columnId, independentBody.column.columnId, '1280 new default view')
      const initialCapture = await driver.capture('table-1280-new-default')
      // First make a real acknowledged change so the explicit Creation view
      // click proves projection behavior rather than succeeding as a no-op.
      await dimensions()
      await driver.click('.storyboard-dialog button', [imageColumn.title + '右移', imageColumn.title + ' move right'])
      const moved = await until(async () => { const value = await preferences(independent.book.bookId); return value.columns[0]?.columnId === independentBody.column.columnId ? value : null }, 'Main acknowledged manual column reorder')
      await clickName('.storyboard-dialog button', ['创作视图', 'Creation view'])
      const creative = await until(async () => { const value = await preferences(independent.book.bookId); return value.columns[0]?.columnId === imageColumn.columnId && value.columns[1]?.columnId === independentBody.column.columnId ? value : null }, 'Main acknowledged explicit Creation view')
      await closeDimensions()
      const explicit = await tableGeometry()
      assertCreativeFirstScreen(explicit, imageColumn.columnId, independentBody.column.columnId, '1280 explicit Creation view')
      const explicitCapture = await driver.capture('table-1280-explicit-creation')
      // Seed an older-shape preference record before this separate book has
      // ever mounted in the renderer. Opening it must not reproject its layout.
      const legacy = await observe(async suffix => window.videoTool.createStoryboardBook({
        commandId: 'legacy-layout-' + suffix, title: 'Legacy layout audit ' + suffix,
      }), suffix)
      state.viewportBookIds.push(legacy.book.bookId)
      const legacyBody = textCell(legacy), legacyImage = legacy.columns.find(column => !column.deletedAt && column.kind === 'image' && column.binding.kind === 'reference')
      check(legacyImage, 'Legacy preference fixture has an image column')
      const remaining = legacy.columns.filter(column => !column.deletedAt && ![legacyBody.column.columnId, legacyImage.columnId].includes(column.columnId))
      const requested = { columns: [
        { columnId: legacyBody.column.columnId, width: 312, hidden: false },
        { columnId: legacyImage.columnId, width: 156, hidden: false },
        ...remaining.map(column => ({ columnId: column.columnId, width: 173, hidden: true })),
      ], rowHeight: 'media', search: '', sort: 'manual' }
      await observe(request => window.videoTool.saveStoryboardViewPreferences(request), { bookId: legacy.book.bookId, hostId: 'storyboard-main', preferences: requested })
      const legacyBefore = await preferences(legacy.book.bookId)
      check.deepEqual(legacyBefore.columns, requested.columns, 'Legacy fixture preference shape was not accepted')
      await openBook(legacy.book.title)
      const legacyLayout = await tableGeometry()
      assertCompactTable(legacyLayout, '1280 preserved legacy view')
      check.deepEqual(legacyLayout.headers.map(item => item.id), [legacyBody.column.columnId, legacyImage.columnId], 'Opening an existing layout changed its order or visibility')
      check(Math.abs(legacyLayout.headers[0].rect.width - 312) <= 1 && Math.abs(legacyLayout.headers[1].rect.width - 156) <= 1, 'Opening an existing layout changed its saved widths')
      check.deepEqual(await preferences(legacy.book.bookId), legacyBefore, 'Mounting an existing book overwrote its saved layout')
      const legacyCapture = await driver.capture('table-1280-preserved-legacy-layout')
      await openBook(independent.book.title)
      check.deepEqual(await preferences(legacy.book.bookId), legacyBefore, 'Leaving an existing book overwrote its saved layout')
      state.legacyLayout = { bookId: legacy.book.bookId, before: legacyBefore }
      report.geometry.push({ id: 'table-1280-default-explicit-legacy', initial, explicit, legacy: legacyLayout })
      return { reason: 'Actual 1280×820 window shows image/body and one compact toolbar; native reorder then Creation view is acknowledged; a separately seeded old preference shape retains exact order/visibility/widths across native open/leave.',
        initial, explicit, moved, creative, legacy: { bookId: legacy.book.bookId, before: legacyBefore, layout: legacyLayout },
        captures: [initialCapture, explicitCapture, legacyCapture] }
    }), created)
  await run('table-viewport-1000-light-english-native-actions', ['UX-02', 'UX-05'], async () =>
    atViewport('table-1000', 1000, 720, { theme: 'light', language: 'en' }, async () => {
      await bookNav()
      const before = await listBooks()
      await clickName('.storyboard-workspace .primary-button', ['New storyboard'])
      await until(() => visible('.storyboard-table-main [role="grid"]'), 'Narrow native-created table')
      const after = await listBooks(), added = after.items.filter(book => !before.items.some(old => old.bookId === book.bookId))
      check.equal(added.length, 1, 'One narrow-window native create must create one book')
      const narrow = await getBook(added[0].bookId), address = textCell(narrow)
      state.viewportBookIds.push(narrow.book.bookId)
      await replace('.storyboard-title', 'Narrow viewport audit ' + suffix); await save()
      await awaitBook(narrow.book.bookId, book => book.book.title === 'Narrow viewport audit ' + suffix, 'Narrow title acknowledged by Main')
      const initial = await tableGeometry()
      assertCompactTable(initial, '1000 light English default')
      check.equal(initial.theme, 'light')
      check(initial.toolbar.some(item => item.name === 'More') && initial.toolbar.some(item => item.name === 'Back to storyboards') &&
        initial.toolbar.some(item => item.name === 'Storyboard title'), 'Narrow toolbar did not apply actual English settings')
      check(initial.grid.scrollWidth > initial.grid.clientWidth + 1 && ['auto', 'scroll'].includes(initial.grid.overflowX), 'Overflowing columns do not have their own horizontal scroll owner')
      const initialCapture = await driver.capture('table-1000-light-english-default')
      const wheelPoint = await observe(() => {
        const grid = document.querySelector('.storyboard-table-main [role="grid"]'), rect = grid.getBoundingClientRect()
        const point = { x: Math.min(innerWidth - 8, rect.right - 24), y: rect.top + 20 }
        return grid.contains(document.elementFromPoint(point.x, point.y)) ? point : null
      })
      check(wheelPoint, 'Narrow table has no actual wheel hit target')
      const gestures = []
      let scrolled, direction
      for (const deltaX of [360, -360, 640, -640]) {
        await driver.input([{ type: 'mouseMove', ...wheelPoint }, { type: 'mouseWheel', ...wheelPoint, deltaX, deltaY: 0, canScroll: true }])
        await driver.delay(120)
        const layout = await tableGeometry()
        gestures.push({ deltaX, scrollLeft: layout.grid.scrollLeft, pageScrollLeft: layout.page.scrollLeft })
        if (layout.grid.scrollLeft > initial.grid.scrollLeft + 1) { scrolled = layout; direction = Math.sign(deltaX); break }
      }
      check(scrolled, 'Native horizontal wheel did not scroll the table')
      check.equal(scrolled.page.scrollLeft, initial.page.scrollLeft, 'Native grid scrolling moved the main page')
      assertCompactTable(scrolled, '1000 horizontally scrolled grid')
      const scrolledCapture = await driver.capture('table-1000-native-horizontal-scroll')
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const layout = await tableGeometry()
        if (layout.grid.scrollLeft <= 1) break
        const deltaX = -direction * (layout.grid.scrollLeft + 160)
        await driver.input([{ type: 'mouseWheel', ...wheelPoint, deltaX, deltaY: 0, canScroll: true }])
        await driver.delay(120)
        gestures.push({ deltaX, restoring: true, scrollLeft: (await tableGeometry()).grid.scrollLeft })
      }
      check((await tableGeometry()).grid.scrollLeft <= 1, 'Native horizontal wheel did not return to the body column')
      const body = 'Narrow English view edit ' + suffix, selector = bodySelector(address.cell.cellId)
      await driver.click(selector); await driver.paste(body); await save()
      const acknowledged = await awaitBook(narrow.book.bookId, book => book.cells.find(cell => cell.cellId === address.cell.cellId)?.value.text === body, 'Narrow native body edit saved through real Main')
      const focused = await observe(selector => {
        const body = document.querySelector(selector)
        return { active: document.activeElement === body, count: document.querySelectorAll(selector).length, value: body.value, caret: body.selectionStart }
      }, selector)
      check(focused.active && focused.count === 1 && focused.caret === body.length, 'Narrow native body editing lost its single editor/caret')
      const savedCell = acknowledged.cells.find(cell => cell.cellId === address.cell.cellId)
      check.equal(savedCell.draft.prompt, address.cell.draft.prompt, 'Narrow body editing changed the separate generation prompt')
      check(!savedCell.draft.modelConfigId && !acknowledged.book.defaults.configuration.modelConfigId, 'Narrow body editing selected a model')
      await clickName('.storyboard-cell-composer button', ['Close cell editor'])
      await until(async () => !await visible('.storyboard-cell-composer'), 'Narrow composer close action')
      const rowCount = acknowledged.rows.length
      await clickName('.storyboard-table-main > .storyboard-header button', ['Shot'])
      await awaitBook(narrow.book.bookId, book => book.rows.length === rowCount + 1, 'Narrow Shot action creates a row')
      await clickName('.storyboard-table-main > .storyboard-header button', ['Undo'])
      const undone = await awaitBook(narrow.book.bookId, book => book.rows.length === rowCount, 'Narrow native Undo restores the row count')
      check(undone.rows.some(row => row.rowId === address.row.rowId) && undone.cells.find(cell => cell.cellId === address.cell.cellId)?.value.text === body, 'Narrow Shot/Undo changed the original row identity or acknowledged body')
      await dimensions(); await closeDimensions()
      await clickName('.storyboard-table-main > .storyboard-header button', ['More'])
      await clickName('.storyboard-menu button', ['Save'])
      await driver.key('Escape')
      const final = await tableGeometry()
      assertCompactTable(final, '1000 native actions complete')
      check.equal(final.composers + final.dialogs, 0, 'Narrow primary actions left an unrequested layer open')
      const finalCapture = await driver.capture('table-1000-native-edit-actions-complete')
      report.geometry.push({ id: 'table-1000-native-size-scroll-actions', initial, scrolled, final, wheelPoint, gestures })
      return { reason: 'Actual 1000×720 light English App keeps a single toolbar and page width; native wheel scrolls only the grid, a native pasted body is saved with caret/prompt/model separation, and real create/close/Shot/Undo/More/dimensions/Save clicks complete.',
        bookId: narrow.book.bookId, body, originalRowId: address.row.rowId, initial, scrolled, final, wheelPoint, gestures, focused,
        captures: [initialCapture, scrolledCapture, finalCapture] }
    }), created)
  const bodyEdited = await run('table-native-body-prompt-separation', ['UX-05', 'UX-06', 'UX-07', 'UX-14'], async () => {
    const selector = bodySelector(independentBody.cell.cellId)
    await driver.click(selector); await driver.type('Camera holds. '); await driver.paste('隔离粘贴正文')
    const body = 'Camera holds. 隔离粘贴正文', prompt = 'Only the generation instruction ' + suffix
    await until(() => visible('.storyboard-cell-composer'), 'Transient generation panel appears beside native body')
    const focused = await observe(selector => { const body = document.querySelector(selector); return { active: document.activeElement === body,
      value: body.value, start: body.selectionStart, end: body.selectionEnd, editors: document.querySelectorAll(selector).length } }, selector)
    check(focused.active && focused.start === body.length && focused.end === body.length && focused.editors === 1, 'Panel mounting stole the caret or duplicated the body editor')
    await replace('.storyboard-cell-composer textarea[aria-label="单元格生成提示词"],.storyboard-cell-composer textarea[aria-label="Cell generation prompt"]', prompt)
    await clickName('.storyboard-cell-composer button', ['关闭单元格编辑器', 'Close cell editor'])
    await driver.click(selector); await save()
    independent = await awaitBook(independent.book.bookId, book => { const cell = book.cells.find(c => c.cellId === independentBody.cell.cellId); return cell.value.text === body && cell.draft.prompt === prompt }, 'Separate body and generation draft saved through Main')
    check.equal(independent.cells.find(c => c.cellId === independentBody.cell.cellId).draft.modelConfigId, undefined)
    check.equal(await observe(() => [...document.querySelectorAll('.storyboard-cell-composer textarea')].filter(e => e.value.startsWith('Only the generation instruction')).length), 1)
    state.body = body; state.prompt = prompt
    readback('table-body-and-prompt', independent)
    return { reason: 'Native typing and clipboard paste kept one body/caret; separate prompt survived close/reopen and Main persistence with no selected model.', focused, capture: await driver.capture('table-body-prompt-separated') }
  }, created)
  await run('table-long-body-one-editor', ['UX-09'], async () => {
    const selector = bodySelector(independentBody.cell.cellId), longBody = state.body + '\n' + Array.from({ length: 24 }, (_, i) => `Line ${i + 1}: the same editable storyboard body.`).join('\n')
    await replace(selector, longBody); await driver.key('End', ['control']); await save()
    await awaitBook(independent.book.bookId, book => book.cells.find(c => c.cellId === independentBody.cell.cellId).value.text === longBody, 'Long body saved')
    state.body = longBody
    const geometry = await observe(selector => { const text = document.querySelector(selector); return { count: document.querySelectorAll(selector).length,
      length: text.value.length, scrollHeight: text.scrollHeight, clientHeight: text.clientHeight, scrollTop: text.scrollTop, caret: text.selectionStart } }, selector)
    check.equal(geometry.count, 1); check.equal(geometry.caret, longBody.length); check(geometry.scrollHeight > geometry.clientHeight && geometry.scrollTop > 0, 'The long native editor cannot scroll to its end')
    return { reason: 'The sole native body textarea retains all long text and scrolls to its final caret.', geometry, capture: await driver.capture('table-long-body') }
  }, bodyEdited)
  await run('table-native-column-row-resize', ['UX-15', 'UX-16', 'UX-17', 'UX-19'], async () => {
    await driver.key('Escape'); await driver.key('Escape')
    const bookId = independent.book.bookId, { column, row } = independentBody
    const columnHandle = `.storyboard-table-main [data-grid-address="column:${column.columnId}"] .storyboard-resize-column`
    const rowHandle = `.storyboard-table-main [data-grid-address="row:${row.rowId}"] .storyboard-resize-row`
    const before = await preferences(bookId), width = before.columns.find(c => c.columnId === column.columnId).width
    await drag(columnHandle, 36, 0)
    await until(async () => (await preferences(bookId)).columns.find(c => c.columnId === column.columnId).width === width + 36, 'Main acknowledged logical column width')
    const rowBefore = Number((await driver.evaluate(selector => document.querySelector(selector)?.getAttribute('aria-valuenow'), rowHandle)))
    await drag(rowHandle, 0, 54)
    await until(async () => (await preferences(bookId)).rowHeights?.[row.rowId] === rowBefore + 54, 'Main acknowledged rowId height')
    const committed = await preferences(bookId)
    await drag(columnHandle, 25, 0, { cancel: true })
    await driver.delay(200)
    check.deepEqual(await preferences(bookId), committed, 'Cancelled resize changed persisted preferences')
    const target = await driver.find(columnHandle); check(target.point, 'Fit handle is visible')
    await driver.point(target.point.x, target.point.y, 2)
    await until(async () => (await preferences(bookId)).columns.find(c => c.columnId === column.columnId).width !== width + 36, 'Native double-click fit persisted')
    const after = await getBook(bookId), cell = after.cells.find(c => c.cellId === independentBody.cell.cellId)
    check.equal(cell.value.text, state.body); check.equal(cell.draft.prompt, state.prompt)
    state.expectedPreferences[bookId + ':storyboard-main'] = await preferences(bookId)
    return { reason: 'Real pointer drag persisted width/rowId height; Escape rollback left Main data unchanged; real double-click fitted content without altering body/prompt.', before, after: state.expectedPreferences[bookId + ':storyboard-main'], capture: await driver.capture('table-native-dimensions') }
  }, bodyEdited)
  await run('table-parameter-one-level-zero-inherit', ['UX-12'], async () => {
    await driver.key('Escape'); await driver.key('Escape')
    const book = await getBook(independent.book.bookId), column = book.columns.find(c => c.binding.kind === 'parameter' && c.binding.parameterKey === 'durationSeconds')
    const cell = book.cells.find(c => c.rowId === independentBody.row.rowId && c.columnId === column.columnId)
    const selector = `.storyboard-table-main [data-grid-address="${cell.cellId}"]`
    check.equal(await observe(selector => document.querySelector(selector).querySelectorAll('button').length, selector), 1, 'A parameter cell has multiple trigger levels')
    await driver.click(selector + ' button')
    check.equal(await observe(() => [...document.querySelectorAll('.storyboard-parameter-popover')].filter(e => e.getClientRects().length).length), 1)
    await replace('.storyboard-parameter-popover input', '0')
    await until(() => observe(() => document.querySelector('.storyboard-parameter-popover input')?.getAttribute('aria-invalid') === 'true'), 'Zero duration is visibly rejected before saving')
    await driver.delay(400)
    const invalidDuration = (await getBook(book.book.bookId)).cells.find(c => c.cellId === cell.cellId)
    check.deepEqual(invalidDuration.value, cell.value, 'Invalid duration overwrote the original value')
    check.equal(invalidDuration.valueRevision, cell.valueRevision, 'Invalid duration reached a persistent cell write')
    await replace('.storyboard-parameter-popover input', '5'); await driver.key('Escape'); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === cell.cellId).value; return value.kind === 'scalar' && value.value === 5 }, 'Valid model-free duration stored')
    await driver.click(selector + ' button')
    await clickName('.storyboard-parameter-popover button', ['继承', 'Inherit'], false); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === cell.cellId).value; return value.kind === 'inherited' && value.value.mode === 'inherit' }, 'Parameter inheritance stored distinctly')
    // Add a seed column only to this isolated fixture through the public guarded
    // document API. The following value choices are all real native menu input.
    const seed = await observe(async ({ bookId, rowId, suffix }) => {
      const api = window.videoTool, before = await api.getStoryboardBook(bookId)
      await api.applyStoryboardCommand({ commandId: 'table-seed-column-' + suffix, clientId: 'table-fixture:' + suffix, bookId,
        guard: { bookRevision: before.book.revision, structureRevision: before.book.structureRevision },
        operation: { kind: 'insertColumn', column: { title: 'Audit seed', kind: 'number', binding: { kind: 'parameter', parameterKey: 'seed' }, options: [] } } })
      const current = await api.getStoryboardBook(bookId), column = current.columns.find(c => c.binding.kind === 'parameter' && c.binding.parameterKey === 'seed')
      return current.cells.find(c => c.columnId === column.columnId && c.rowId === rowId)
    }, { bookId: book.book.bookId, rowId: independentBody.row.rowId, suffix })
    const seedSelector = `.storyboard-table-main [data-grid-address="${seed.cellId}"] button`
    await until(() => visible(seedSelector), 'Exact isolated seed column projected into the table')
    await driver.click(seedSelector); await replace('.storyboard-parameter-popover input', '0'); await driver.key('Escape'); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === seed.cellId).value; return value.kind === 'scalar' && value.value === 0 }, 'Seed zero stored without truthiness loss')
    await driver.click(seedSelector); await clickName('.storyboard-parameter-popover button', ['明确关闭', 'Disabled']); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === seed.cellId).value; return value.kind === 'inherited' && value.value.mode === 'disabled' }, 'Explicit seed disable is distinct from zero')
    await driver.click(seedSelector); await replace('.storyboard-parameter-popover input', '-1'); await driver.key('Escape'); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === seed.cellId).value; return value.kind === 'scalar' && value.value === -1 }, 'Random seed remains a signed explicit value')
    await driver.click(seedSelector); await clickName('.storyboard-parameter-popover button', ['继承', 'Inherit'], false); await save()
    await awaitBook(book.book.bookId, next => { const value = next.cells.find(c => c.cellId === seed.cellId).value; return value.kind === 'inherited' && value.value.mode === 'inherit' }, 'Seed inheritance remains distinct from random and disable')
    check(!await visible('.storyboard-table-main > .storyboard-error'), 'Corrected numeric input left a retained failed-save barrier')
    return { reason: 'One native numeric menu rejects zero duration locally, stores a valid duration and inheritance, and keeps exact seed zero, random -1, disabled and inherited values distinct in Main.', capture: await driver.capture('table-parameter-inheritance') }
  }, created)
  const sourceCreated = await run('canvas-context-ui-create-book-node', ['UX-21', 'UX-24', 'UX-27'], async () => {
    await activateCanvas()
    const before = await getCanvas(), books = await listBooks(), point = await until(() => emptyCanvasPoint(0.13, 0.14), 'Empty Canvas creation point')
    await rightClick(point.x, point.y)
    await clickName('.canvas-context-menu [role="menuitem"]', ['分镜节点', 'Storyboard node'])
    const graph = await awaitCanvas(graph => graph.nodes.filter(n => !before.nodes.some(old => old.id === n.id)).some(n => n.type === 'storyboard_source'), 'Main committed UI source node')
    const added = graph.nodes.filter(n => !before.nodes.some(old => old.id === n.id))
    check.equal(added.length, 1); canvasSource = added[0]; canvasBook = await getBook(canvasSource.data.bookId)
    const currentBooks = await listBooks()
    check.equal(currentBooks.items.filter(book => !books.items.some(old => old.bookId === book.bookId)).length, 1, 'Context click created duplicate books')
    check(Math.abs(canvasSource.position.x - point.flow.x) <= 2 && Math.abs(canvasSource.position.y - point.flow.y) <= 2, 'Source node did not use the clicked logical Canvas position')
    const source = `.react-flow__node[data-id="${canvasSource.id}"]`
    await until(() => visible(source + ' .storyboard-table-canvas [role="grid"]'), 'Full source card shared table')
    const ui = await observe(selector => { const node = document.querySelector(selector); return { title: !!node.querySelector('.storyboard-source-header input'), table: !!node.querySelector('[role="grid"]'),
      host: node.querySelector('.storyboard-sheet')?.dataset.storyboardHost, oldAddButtons: [...document.querySelectorAll('.canvas-workbench button')].filter(e => /^(添加分镜本|Add storyboard)$/.test((e.getAttribute('aria-label') || e.textContent).trim())).length,
      theme: document.documentElement.dataset.theme } }, source)
    check(ui.title && ui.table && ui.host === 'canvas:' + graph.id + ':' + canvasSource.id, 'Source card did not mount the canonical book/host contract')
    check.equal(ui.oldAddButtons, 0, 'Removed top-right storyboard add action remains in the DOM')
    state.sourceNodeId = canvasSource.id; state.sourceBookId = canvasBook.book.bookId
    readback('canvas-context-creation', graph)
    return { reason: 'Native pane menu created a book and full source card at the clicked logical coordinates; removed add action is absent.', point, node: canvasSource, ui, capture: await driver.capture('canvas-new-storyboard-card') }
  }, ready)
  await run('canvas-create-native-undo-redo', ['UX-23'], async () => {
    await paneFocus(); await driver.key('Z', ['control'])
    await awaitCanvas(graph => !graph.nodes.some(n => n.id === canvasSource.id), 'Native undo removed only the source node')
    check.equal((await getBook(canvasBook.book.bookId)).book.bookId, canvasBook.book.bookId, 'Undo deleted the canonical book')
    await driver.key('Z', ['control', 'shift'])
    const redone = await awaitCanvas(graph => graph.nodes.some(n => n.id === canvasSource.id), 'Native redo restored source node')
    check.deepEqual(redone.nodes.find(n => n.id === canvasSource.id), canvasSource, 'Redo changed stable node/book/rowScope identities')
    return { reason: 'Native Canvas undo removes the source and retains its book; redo restores the exact original node.', capture: await driver.capture('canvas-create-redone') }
  }, sourceCreated)
  const sourceEdited = await run('canvas-cell-title-shared-book-save-barrier', ['UX-05', 'UX-07', 'UX-25', 'UX-26'], async () => {
    await activateCanvas()
    const source = `.react-flow__node[data-id="${canvasSource.id}"]`, address = textCell(await getBook(canvasBook.book.bookId))
    const selector = bodySelector(address.cell.cellId, source), title = 'Canvas shared book ' + suffix, body = 'Canvas native body ' + suffix
    await replace(source + ' .storyboard-source-title', title)
    await replace(selector, body); await driver.type('!')
    // Leave directly after real input; the mounted host must finish saving before navigation.
    await clickName('.nav-list button', ['分镜本', 'Storyboards'])
    await until(() => visible('.storyboard-workspace,.storyboard-table-main'), 'Storyboard workspace after Canvas body input')
    canvasBook = await awaitBook(canvasBook.book.bookId, book => book.book.title === title && book.cells.find(c => c.cellId === address.cell.cellId).value.text === body + '!', 'Canvas host barrier saved body and title')
    await openBook(title)
    await until(() => observe((selector, value) => document.querySelector(selector)?.value === value, bodySelector(address.cell.cellId), body + '!'), 'Same book projected into standalone host')
    const graph = await getCanvas()
    check.deepEqual(graph.nodes.find(n => n.id === canvasSource.id).position, canvasSource.position, 'Typing in the cell dragged its Canvas node')
    state.canvasBody = body + '!'; state.canvasTitle = title; state.canvasAddress = address
    return { reason: 'Native node title/body edits survived immediate navigation through the save barrier and appeared in the independent editor under the same book/cell IDs.', capture: await driver.capture('table-canvas-shared-book') }
  }, sourceCreated)
  const addedExisting = await run('storyboard-more-add-existing-book-to-canvas', ['UX-28', 'UX-26'], async () => {
    await openBook(canvasBook.book.title)
    const before = await getCanvas(), books = await listBooks()
    await clickName('.storyboard-table-main > .storyboard-header button', ['更多', 'More'])
    await clickName('.storyboard-menu button', ['添加到画板', 'Add to Canvas'])
    await clickName('.storyboard-dialog button', ['目标画板', 'Destination Canvas'])
    await driver.click(`.select-menu-option[data-value="${setup.canvas.id}"]`)
    await clickName('.storyboard-dialog button', ['添加', 'Add'])
    await until(() => visible('.react-flow__pane'), 'More action navigated to destination Canvas')
    const graph = await awaitCanvas(graph => graph.nodes.length > before.nodes.length, 'Existing book reference committed')
    const added = graph.nodes.filter(node => !before.nodes.some(old => old.id === node.id))
    check.equal(added.length, 1); check.equal(added[0].type, 'storyboard_source'); check.equal(added[0].data.bookId, canvasBook.book.bookId)
    check.equal((await listBooks()).total, books.total, 'Adding an existing book copied content into a new book')
    state.secondSourceId = added[0].id
    await fitCanvas()
    const first = `.react-flow__node[data-id="${canvasSource.id}"]`, second = `.react-flow__node[data-id="${added[0].id}"]`
    const address = state.canvasAddress || textCell(canvasBook), next = 'Two source nodes share this body ' + suffix
    await replace(bodySelector(address.cell.cellId, first), next); await save()
    await until(() => observe((selector, expected) => document.querySelector(selector)?.value === expected, bodySelector(address.cell.cellId, second), next), 'Second independent host receives canonical source edit')
    await awaitBook(canvasBook.book.bookId, book => book.cells.find(c => c.cellId === address.cell.cellId).value.text === next, 'Shared edit acknowledged in Main')
    state.canvasBody = next
    return { reason: 'Book More action added one reference to the same book; two actual node hosts synchronize the same cell through Main.', nodeIds: [canvasSource.id, added[0].id], capture: await driver.capture('canvas-two-source-hosts') }
  }, sourceEdited)
  const videoCreated = await run('canvas-video-one-visible-input', ['UX-31'], async () => {
    await activateCanvas(); await paneFocus()
    const before = await getCanvas(), point = await until(() => emptyCanvasPoint(0.8, 0.2), 'Video node creation point')
    await rightClick(point.x, point.y)
    await clickName('.canvas-context-menu [role="menuitem"]', ['视频节点', 'Video node'])
    const graph = await awaitCanvas(graph => graph.nodes.some(n => n.type === 'video_generation' && !before.nodes.some(old => old.id === n.id)), 'Native video node creation')
    videoNode = graph.nodes.find(n => n.type === 'video_generation' && !before.nodes.some(old => old.id === n.id))
    await fitCanvas()
    const target = `.react-flow__node[data-id="${videoNode.id}"] .react-flow__handle.target`
    await until(() => visible(target), 'Video input handle mounted')
    const hover = await observe(selector => { const rect = document.querySelector(selector).closest('.workflow-node').getBoundingClientRect(); return { x: rect.x + Math.min(12, rect.width / 2), y: rect.y + rect.height / 2 } }, target)
    await driver.input([{ type: 'mouseMove', ...hover }]); await driver.paint()
    const count = await observe(selector => [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length).length, target)
    check.equal(count, 1, 'Unbound video node exposes more than one input handle')
    const hit = await driver.find(target); check(hit.point, 'The sole input handle must be hit-testable')
    state.videoNodeId = videoNode.id
    return { reason: 'UI-created unbound video has exactly one visible and hit-testable input.', count, capture: await driver.capture('canvas-video-single-input') }
  }, sourceCreated)
  const connected = await run('canvas-native-forward-storyboard-connection', ['UX-29', 'UX-30', 'UX-31', 'UX-32', 'UX-33'], async () => {
    const book = await getBook(canvasBook.book.bookId), address = textCell(book)
    const source = `.react-flow__node[data-id="${canvasSource.id}"] .storyboard-source-ports .react-flow__handle[data-row-id="${address.row.rowId}"]`
    const target = `.react-flow__node[data-id="${videoNode.id}"] .react-flow__handle.target`
    await connect(source, target)
    const graph = await awaitCanvas(graph => graph.edges.some(e => e.targetNodeId === videoNode.id), 'Forward native connection acknowledged by Main')
    const incoming = graph.edges.filter(edge => edge.targetNodeId === videoNode.id)
    check.equal(incoming.length, 1); check.equal(incoming[0].targetHandle, 'shotInput')
    check.equal(incoming[0].binding.bookId, canvasBook.book.bookId); check.equal(incoming[0].binding.rowId, address.row.rowId)
    check.equal(incoming[0].binding.mode, 'storyboard_row')
    check.equal(await observe(selector => document.querySelectorAll(selector).length, target), 1, 'Bound video reintroduced a second input handle')
    const geometry = await observe((source, row) => {
      const handle = document.querySelector(source).getBoundingClientRect(), header = document.querySelector(row).closest('.storyboard-grid-row').getBoundingClientRect()
      return { portMiddle: handle.y + handle.height / 2, rowMiddle: header.y + header.height / 2, difference: Math.abs(handle.y + handle.height / 2 - header.y - header.height / 2) }
    }, source, `.react-flow__node[data-id="${canvasSource.id}"] [data-grid-address="row:${address.row.rowId}"]`)
    check(geometry.difference < 2, 'Source port is not aligned with its actual shared-table row')
    state.forwardEdge = incoming[0]; state.connectionSelectors = { source, target }; report.geometry.push({ id: 'source-port-row-alignment', ...geometry })
    return { reason: 'Real forward drag hit the single video input; Main stored canonical shotInput/book/row binding and the external port aligns with the row.', edge: incoming[0], geometry, capture: await driver.capture('canvas-forward-connection') }
  }, videoCreated && sourceCreated)
  await run('canvas-native-reverse-connection-history', ['UX-23', 'UX-31', 'UX-32', 'UX-33'], async () => {
    await paneFocus(); await driver.key('Z', ['control'])
    await awaitCanvas(graph => !graph.edges.some(edge => edge.targetNodeId === videoNode.id), 'Undo forward connection')
    await connect(state.connectionSelectors.target, state.connectionSelectors.source)
    const graph = await awaitCanvas(graph => graph.edges.some(edge => edge.targetNodeId === videoNode.id), 'Reverse native connection acknowledged')
    const edge = graph.edges.find(edge => edge.targetNodeId === videoNode.id)
    check.equal(edge.sourceNodeId, canvasSource.id); check.equal(edge.targetHandle, 'shotInput'); check.deepEqual(edge.binding, state.forwardEdge.binding)
    await paneFocus(); await driver.key('Z', ['control'])
    await awaitCanvas(graph => !graph.edges.some(e => e.id === edge.id), 'Undo reverse connection')
    await driver.key('Z', ['control', 'shift'])
    const redone = await awaitCanvas(graph => graph.edges.some(e => e.id === edge.id), 'Redo exact reverse connection')
    check.deepEqual(redone.edges.find(e => e.id === edge.id), edge, 'Redo changed the retained connection identity or semantics')
    return { reason: 'Reverse native drag stores the same source/target meaning; native undo/redo restores the exact edge ID and binding.', edge, capture: await driver.capture('canvas-reverse-redone') }
  }, connected)
  await run('table-canvas-final-main-readbacks', ['UX-05', 'UX-17', 'UX-19', 'UX-26'], async () => {
    await driver.key('Escape'); await save()
    check(!await visible('.storyboard-table-main > .storyboard-error'), 'An unresolved table save prevents final accepted readback')
    if (sourceCreated) { await activateCanvas(); await paneFocus(); await save() }
    for (const id of [...new Set([independent?.book.bookId, canvasBook?.book.bookId, ...state.viewportBookIds].filter(Boolean))]) {
      state.expectedBooks[id] = readback('table-final-book-' + id, await getBook(id))
      state.expectedPreferences[id + ':storyboard-main'] = await preferences(id)
    }
    state.expectedCanvas[setup.canvas.id] = readback('table-final-canvas', await getCanvas())
    for (const node of state.expectedCanvas[setup.canvas.id].nodes.filter(n => n.type === 'storyboard_source')) {
      const hostId = 'canvas:' + state.expectedCanvas[setup.canvas.id].id + ':' + node.id
      state.expectedPreferences[node.data.bookId + ':' + hostId] = await preferences(node.data.bookId, hostId)
    }
    state.coldPreferenceRequests = [
      ...Object.keys(state.expectedBooks).map(bookId => ({ bookId, hostId: 'storyboard-main' })),
      ...state.expectedCanvas[setup.canvas.id].nodes.filter(n => n.type === 'storyboard_source').map(node => ({
        bookId: node.data.bookId, hostId: 'canvas:' + state.expectedCanvas[setup.canvas.id].id + ':' + node.id,
      })),
    ]
    return { reason: 'Captured exact acknowledged Main documents, Canvas graph and host preferences for the root runner cold reopen. Cold restart is a separate case.', capture: await driver.capture('table-canvas-final-main') }
  }, ready)
  for (const [id, ux, reason] of [
    ['table-native-ime-dpi', [], 'Native Windows IME composition and native OS DPI were not driven. Clipboard CJK and Electron logical pixels do not prove those behaviors.'],
    ['table-candidate-adoption-late-results', ['UX-08'], 'This module has no supplier fixture or fabricated generated candidate. Root video execution/materialization module and separate current renderer candidate audits own those paths.'],
    ['table-full-parameter-boundaries', ['UX-12'], 'This App subset covers one-level duration validation, seed zero/random/disabled/inheritance. Exact configured false/automatic-duration/inapplicable behavior remains in focused parameter tests and needs separate real App coverage.'],
    ['table-mixed-height-virtualization', ['UX-18'], 'The current App module uses small books. Real Electron 100/1000-row mixed-layout audits are recorded separately; this module does not relabel them as full-App performance.'],
    ['table-preference-failure-injection', ['UX-19'], 'This module verifies actual successful persistence and cancel rollback; delayed or failed preference IPC/retry is covered by dedicated queue/host tests, not injected into this App.'],
    ['canvas-create-failure-recovery-injection', ['UX-22'], 'Creation receipt-loss, restart-recovery and revision-conflict injection are exercised by Main transaction/recovery tests; no live App IPC loss injection is claimed here.'],
    ['canvas-theme-and-conflicting-hosts', ['UX-24', 'UX-26'], 'Current theme and sequential same-book hosts are driven here. Two-theme visual comparison and simultaneous conflicting body drafts require further App cases.'],
    ['canvas-all-zoom-row-port-removal', ['UX-29', 'UX-30'], 'Current viewport row-port alignment is driven. Full 75/100/150 percent Canvas zoom, missing connected-row placeholders and live row reorder/resize port behavior require further App cases.'],
    ['canvas-invalid-connection-drag-blank', ['UX-32', 'UX-33'], 'This module verifies both valid native directions and history. Illegal second-shot/mixed inputs and drag-to-blank downstream creation remain separate tests; no real App result is claimed here.'],
    ['canvas-bound-input-and-run-freeze', ['UX-34', 'UX-35'], 'Root owns bound video composer and actual accepted-run snapshot cases. No no-model Generate click is treated as proof of a running supplier chain.'],
  ]) record(id, ux, 'Unrun', reason)
  state.coverage = { sourceCreated, sourceEdited, addedExisting, connected }
  return state
}

module.exports = { runTableCanvasCases }
