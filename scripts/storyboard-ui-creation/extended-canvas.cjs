'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

async function runExtendedCanvasCases({ driver, config, report, wait, assert }) {
  const observe = driver.evaluate, until = wait || driver.wait, check = assert
  const state = { cases: [], expectedBooks: {}, expectedCanvas: {}, expectedPreferences: {}, coldPreferenceRequests: [] }
  report.observations ||= []; report.geometry ||= []; report.readbacks ||= []
  check(path.resolve(report.runtime.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Extended Canvas requires this run isolated App')
  driver.useWindow(report.runtime.windowId)
  const record = (id, ux, status, detail) => {
    const row = { id, ux, status, reason: typeof detail === 'string' ? detail : detail?.reason || id,
      ...(typeof detail === 'object' ? { detail } : {}), evidenceClass: 'Actual isolated App + production Main/SQLite; native Electron input; no paid supplier' }
    state.cases.push(row); report.observations.push(row); return row
  }
  const run = async (id, ux, action, dependency = true) => {
    if (!dependency) { record(id, ux, 'Blocked', 'Prerequisite unavailable; see this module earlier cases.'); return false }
    try { record(id, ux, 'Passed', await action()); return true }
    catch (error) {
      const detail = { reason: String(error?.stack || error) }
      try { detail.capture = await driver.capture(id + '-failed') } catch { /* Keep original cause. */ }
      try { detail.dom = path.join(config.output, id + '-dom.json'); fs.writeFileSync(detail.dom, JSON.stringify(await observe(() => ({ html: document.body.outerHTML, text: document.body.innerText })), null, 2)) } catch { /* Original failure remains. */ }
      record(id, ux, 'Failed', detail)
      if (config.failFast) throw error
      try { await driver.key('Escape'); await driver.key('Escape') } catch { /* Continue other independent cases. */ }
      return false
    }
  }
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(e => e.getClientRects().length), selector)
  const clickName = async (selector, names, exact = true) => {
    const match = await until(() => observe((selector, names, exact) => {
      const elements = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled)
      const index = elements.findIndex(e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent].filter(Boolean).some(value =>
        names.some(name => new RegExp(exact ? '^(?:' + name + ')$' : name, 'iu').test(value.trim()))))
      return index < 0 ? null : { index }
    }, selector, names, exact), 'Native action ' + names.join(' / '))
    await driver.click(selector, undefined, match.index)
  }
  const replace = async (selector, text) => { await driver.click(selector); await driver.key('A', ['control']); await driver.paste(text) }
  const save = () => driver.key('S', ['control'])
  let setup, bound, free, textNode
  const graph = () => observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvasId)
  const book = () => observe(id => window.videoTool.getStoryboardBook(id), setup.bookId)
  const prefs = () => observe(request => window.videoTool.getStoryboardViewPreferences(request), { bookId: setup.bookId, hostId: setup.hostId })
  const source = () => `.react-flow__node[data-id="${setup.sourceId}"]`
  const port = rowId => source() + ` .storyboard-source-ports .react-flow__handle[data-row-id="${rowId}"]`
  const input = nodeId => `.react-flow__node[data-id="${nodeId}"] .react-flow__handle.target`
  const awaitGraph = (predicate, label) => until(async () => { const value = await graph(); return predicate(value) ? value : null }, label)
  const awaitBook = (predicate, label) => until(async () => { const value = await book(); return predicate(value) ? value : null }, label)
  const activate = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.canvasTitle])) {
      await clickName('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
      await until(() => driver.find('.workspace-item-select', [setup.canvasTitle]), 'Workbench sidebar contains extended Canvas')
    }
    await driver.click('.workspace-item-select', [setup.canvasTitle])
    await until(() => visible(source() + ' .storyboard-table-canvas [role="grid"]'), 'Extended source card active')
  }
  const panePoint = (preferred = [0.9, 0.85]) => observe(preferred => {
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
      if (![-4, 0, 4].every(dx => [-4, 0, 4].every(dy => document.elementFromPoint(x + dx, y + dy) === pane))) return null
      return { x, y, flow: { x: (x - origin.x) / matrix.a, y: (y - origin.y) / matrix.d }, zoom: matrix.a, search, samples }
    }
    for (const [fx, fy] of [preferred, [0.04, 0.85], [0.94, 0.2], [0.8, 0.8], [0.5, 0.88], [0.8, 0.12]]) {
      const point = probe(rect.x + fx * rect.width, rect.y + fy * rect.height, 'preferred')
      if (point) return point
    }
    const columns = Math.ceil((right - left) / 24), rows = Math.ceil((bottom - top) / 24)
    for (let row = 0; row <= rows; row += 1) for (let column = 0; column <= columns; column += 1) {
      const point = probe(left + (right - left) * column / columns, top + (bottom - top) * row / rows, 'visible-grid')
      if (point) return point
    }
    return null
  }, preferred)
  const rightClick = point => driver.input([{ type: 'mouseMove', x: point.x, y: point.y },
    { type: 'mouseDown', x: point.x, y: point.y, button: 'right', clickCount: 1 }, { type: 'mouseUp', x: point.x, y: point.y, button: 'right', clickCount: 1 }])
  const focusPane = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    const point = await until(() => panePoint(), 'Clear Canvas pane')
    await driver.input([{ type: 'mouseMove', x: point.x, y: point.y }]); await driver.paint()
    check(await observe(point => document.elementFromPoint(point.x, point.y)?.classList.contains('react-flow__pane'), point), 'Native pane focus point became occluded')
    await driver.point(point.x, point.y)
    report.geometry.push({ id: 'native-extended-pane-focus', ...point })
  }
  const fit = async () => {
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    else { const point = await until(() => panePoint(), 'Fit menu pane point'); await rightClick(point); await clickName('.canvas-context-menu [role="menuitem"]', ['适应', 'Fit'], false) }
    await driver.delay(350)
  }
  const zoom = () => observe(() => {
    const element = document.querySelector('.react-flow__viewport')
    return element ? new DOMMatrix(getComputedStyle(element).transform).a : null
  })
  const setZoom = async target => {
    // This is a real pinch-wheel gesture delivered to React Flow. The read-only
    // transform supplies feedback; no CSS or private store write sets the scale.
    const gestures = []; let slope = -Math.LN2 * 0.02
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = await zoom()
      check(typeof current === 'number' && current > 0, 'Actual Canvas viewport has no zoom')
      if (Math.abs(current - target) < 0.001) { report.geometry.push({ id: 'native-canvas-zoom', requested: target, actual: current, gestures }); return current }
      const point = await until(() => panePoint([0.3, 0.87]), 'Native zoom gesture pane point')
      const deltaY = Math.max(-100, Math.min(100, Math.log(target / current) / slope))
      await driver.input([{ type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY, modifiers: ['control'], canScroll: true }])
      await driver.delay(180)
      const actual = await zoom(); gestures.push({ from: current, target, deltaY, actual })
      if (actual !== current) slope = Math.log(actual / current) / deltaY
      else if (attempt > 1) throw Error('Native Canvas pinch-wheel did not change the actual viewport scale')
    }
    throw Error('Could not reach requested Canvas zoom: ' + JSON.stringify({ target, actual: await zoom(), gestures }))
  }
  const dragPoints = async (from, to) => {
    await driver.input([{ type: 'mouseMove', x: from.x, y: from.y }, { type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 },
      ...Array.from({ length: 12 }, (_, i) => ({ type: 'mouseMove', x: from.x + (to.x - from.x) * (i + 1) / 12,
        y: from.y + (to.y - from.y) * (i + 1) / 12, modifiers: ['leftButtonDown'] })),
      { type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 }])
  }
  const dragBetween = async (fromSelector, toSelector) => {
    const inspect = selectors => observe(selectors => selectors.map(selector => {
      const element = document.querySelector(selector), rect = element?.getBoundingClientRect(), style = element ? getComputedStyle(element) : undefined
      const hit = rect ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) : undefined
      return { selector, rect: rect?.toJSON(), elementClass: element?.className, display: style?.display, visibility: style?.visibility,
        opacity: style?.opacity, pointerEvents: style?.pointerEvents, centerHit: hit?.outerHTML.slice(0, 1200),
        viewport: document.querySelector('.react-flow__viewport')?.getAttribute('style') }
    }), selectors)
    const ownerPoint = async selector => {
      await until(() => driver.find(selector), 'Mounted connection endpoint ' + selector)
      return observe(selector => {
        const element = document.querySelector(selector), owner = element?.closest('.workflow-node'), rect = owner?.getBoundingClientRect()
        return rect && rect.width && rect.height ? { x: rect.x + Math.min(12, rect.width / 2), y: rect.y + rect.height / 2 } : null
      }, selector)
    }
    const startHover = await ownerPoint(fromSelector)
    check(startHover, 'Source connection owner is not mounted')
    await driver.input([{ type: 'mouseMove', ...startHover }]); await driver.paint()
    const from = await driver.find(fromSelector)
    check(from?.point, 'Native hover did not reveal a hittable source endpoint: ' + JSON.stringify(await inspect([fromSelector])))
    await driver.input([{ type: 'mouseMove', ...from.point }]); await driver.paint()
    const sourceHit = await observe((selector, point) => document.querySelector(selector)?.contains(document.elementFromPoint(point.x, point.y)), fromSelector, from.point)
    check(sourceHit, 'The revealed source endpoint has no native mouse-down hit target')
    let pointer = from.point, pressed = false
    try {
      await driver.input([{ type: 'mouseDown', ...pointer, button: 'left', clickCount: 1 }]); pressed = true
      const targetHover = await ownerPoint(toSelector)
      check(targetHover, 'Target connection owner is not mounted')
      await driver.input(Array.from({ length: 12 }, (_, i) => ({ type: 'mouseMove', x: pointer.x + (targetHover.x - pointer.x) * (i + 1) / 12,
        y: pointer.y + (targetHover.y - pointer.y) * (i + 1) / 12, modifiers: ['leftButtonDown'] })))
      pointer = targetHover; await driver.paint()
      const to = await driver.find(toSelector), diagnostics = await inspect([fromSelector, toSelector])
      report.geometry.push({ id: 'native-connection-hit-targets', from, to, diagnostics })
      check(to?.point, 'Native drag hover did not reveal a hittable target endpoint: ' + JSON.stringify({ to, diagnostics }))
      pointer = to.point
      await driver.input([{ type: 'mouseMove', ...pointer, modifiers: ['leftButtonDown'] }]); await driver.paint()
      const targetHit = await observe((selector, point) => document.querySelector(selector)?.contains(document.elementFromPoint(point.x, point.y)), toSelector, pointer)
      check(targetHit, 'The revealed target endpoint has no native mouse-up hit target: ' + JSON.stringify(await inspect([toSelector])))
      await driver.input([{ type: 'mouseUp', ...pointer, button: 'left', clickCount: 1 }]); pressed = false
    } finally {
      if (pressed) { await driver.key('Escape'); await driver.input([{ type: 'mouseUp', ...pointer, button: 'left', clickCount: 1 }]) }
    }
  }
  const resize = async (selector, dx, dy) => {
    const handle = await until(() => driver.find(selector), 'Visible resize handle')
    check(handle.point, 'Resize handle is occluded or outside the App')
    await dragPoints(handle.point, { x: handle.point.x + dx, y: handle.point.y + dy })
  }
  const geometry = async () => observe((source, rowIds) => {
    const root = document.querySelector(source), matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform)
    return rowIds.map(rowId => {
      const heading = root?.querySelector('[data-grid-address="row:' + rowId + '"]'), row = heading?.closest('.storyboard-grid-row')
      const handle = root?.querySelector('.storyboard-source-ports .react-flow__handle[data-row-id="' + rowId + '"]')
      if (!row || !handle) return { rowId, missingElement: true }
      const rowRect = row.getBoundingClientRect(), portRect = handle.getBoundingClientRect()
      return { rowId, top: rowRect.y, height: rowRect.height, logicalHeight: rowRect.height / matrix.a,
        rowMiddle: rowRect.y + rowRect.height / 2, portMiddle: portRect.y + portRect.height / 2,
        difference: Math.abs(rowRect.y + rowRect.height / 2 - portRect.y - portRect.height / 2),
        handleId: handle.getAttribute('data-handleid'), missing: handle.dataset.missing === 'true',
        connectable: handle.classList.contains('connectablestart'), count: root.querySelectorAll('.storyboard-source-ports .react-flow__handle[data-row-id="' + rowId + '"]').length }
    })
  }, source(), setup.rowIds)
  const assertPorts = async label => {
    const rows = await geometry()
    check(rows.every(row => !row.missingElement && row.count === 1 && row.difference < 2), 'Row port geometry changed: ' + JSON.stringify(rows))
    report.geometry.push({ id: label, zoom: await zoom(), rows }); return rows
  }
  const resetDimensions = async () => {
    await clickName(source() + ' .storyboard-grid-header > button', ['显示列与尺寸', 'Columns and dimensions'])
    await clickName('.storyboard-dialog button', ['恢复全部尺寸', 'Reset all dimensions'])
    await clickName('.storyboard-dialog button', ['关闭', 'Close'])
    await until(async () => { const value = await prefs(); return !Object.keys(value.rowHeights || {}).length && value.columns.find(c => c.columnId === setup.visualColumnId)?.width === 172 }, 'Reset actual host dimensions')
  }
  const openMainBook = async () => {
    await activate()
    await driver.click(source() + ' .storyboard-source-header button')
    await clickName('[role="menu"] button,[role="menuitem"]', ['打开分镜本', 'Open storyboard'])
    await until(() => visible('.storyboard-table-main'), 'Source More opened the same independent book')
  }
  const selectOnlyRow = async rowId => {
    const checked = await observe(() => [...document.querySelectorAll('.storyboard-table-main [role="rowheader"] input[type="checkbox"]')].filter(e => e.checked).map(e => e.closest('[data-grid-address]').dataset.gridAddress))
    for (const address of checked) await driver.click(`.storyboard-table-main [data-grid-address="${address}"] input[type="checkbox"]`)
    await driver.click(`.storyboard-table-main [data-grid-address="row:${rowId}"] input[type="checkbox"]`)
  }
  const bookAction = async labels => { await clickName('.storyboard-table-main > .storyboard-header button', ['更多', 'More']); await clickName('.storyboard-menu button', labels) }
  const createNode = async (type, pointPreference) => {
    await focusPane()
    const before = await graph(), point = await until(() => panePoint(pointPreference), 'Native node creation position')
    await rightClick(point)
    await clickName('.canvas-context-menu [role="menuitem"]', type === 'video_generation' ? ['视频', 'Video'] : ['文本', '文字', 'Text'], false)
    const saved = await awaitGraph(value => value.nodes.some(node => node.type === type && !before.nodes.some(old => old.id === node.id)), 'Main acknowledged UI node creation')
    return saved.nodes.find(node => node.type === type && !before.nodes.some(old => old.id === node.id))
  }
  const seeded = await run('extended-canvas-isolated-fixture', [], async () => {
    const suffix = crypto.randomUUID().slice(0, 8)
    setup = await observe(async suffix => {
      const api = window.videoTool, canvasTitle = 'Extended Canvas ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      const session = await api.getSessionState(), canvas = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === canvasTitle)
      if (!canvas) throw Error('Isolated Canvas fixture missing')
      const initial = await api.getWorkflowForCanvasItem(canvas.id)
      const receipt = await api.createStoryboardOnCanvas({ commandId: 'ext-source-' + suffix, workspaceItemId: canvas.id, expectedGraphRevision: initial.revision,
        position: { x: 40, y: 60 }, title: 'Extended source ' + suffix })
      let book = await api.getStoryboardBook(receipt.bookId)
      await api.applyStoryboardCommand({ commandId: 'ext-rows-' + suffix, clientId: 'extended-fixture:' + suffix, bookId: book.book.bookId,
        guard: { bookRevision: book.book.revision, structureRevision: book.book.structureRevision }, operation: { kind: 'insertRows', count: 2 } })
      book = await api.getStoryboardBook(receipt.bookId)
      const visual = book.columns.find(column => column.binding.kind === 'prompt' && column.binding.role === 'visual')
      const rows = book.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey), cells = rows.map(row => book.cells.find(cell => cell.rowId === row.rowId && cell.columnId === visual.columnId))
      await api.applyStoryboardCommand({ commandId: 'ext-body-' + suffix, clientId: 'extended-fixture:' + suffix, bookId: book.book.bookId,
        guard: { bookRevision: book.book.revision, cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision })) },
        operation: { kind: 'batchSetValues', values: cells.map((cell, i) => ({ cellId: cell.cellId, value: { kind: 'text', text: 'Isolated row ' + (i + 1) + ' original body.' } })) } })
      await api.setActiveWorkspaceItem(canvas.id)
      return { canvasId: canvas.id, canvasTitle, workflowId: receipt.workflowId, bookId: receipt.bookId, sourceId: receipt.nodeId,
        rowIds: rows.map(row => row.rowId), visualColumnId: visual.columnId, visualCellIds: cells.map(cell => cell.cellId),
        hostId: 'canvas:' + receipt.workflowId + ':' + receipt.nodeId, initialGraph: initial }
    }, suffix)
    state.setup = setup
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await until(() => driver.find('.workspace-item-select', [setup.canvasTitle]), 'Extended fixture sidebar projection')
    await activate(); await fit()
    bound = await createNode('video_generation', [0.83, 0.16]); free = await createNode('video_generation', [0.83, 0.64])
    // Position only this isolated fixture through its public guarded document API.
    // Actual zoom/resize/edge cases start after the following reload.
    await observe(async ({ canvasId, sourceId, boundId, freeId }) => {
      const api = window.videoTool, current = await api.getWorkflowForCanvasItem(canvasId)
      await api.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, nodes: current.nodes.map(node =>
        node.id === sourceId ? { ...node, position: { x: 40, y: 60 } } : node.id === boundId ? { ...node, position: { x: 550, y: 60 } } :
          node.id === freeId ? { ...node, position: { x: 550, y: 340 } } : node) } })
    }, { canvasId: setup.canvasId, sourceId: setup.sourceId, boundId: bound.id, freeId: free.id })
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await until(() => visible(source() + ' [role="grid"]'), 'Arranged isolated fixture reload')
    await fit(); await dragBetween(port(setup.rowIds[0]), input(bound.id))
    const connected = await awaitGraph(value => value.edges.some(edge => edge.targetNodeId === bound.id), 'Fixture real first-row binding')
    state.boundEdge = connected.edges.find(edge => edge.targetNodeId === bound.id); state.boundVideoId = bound.id; state.freeVideoId = free.id
    check.equal(state.boundEdge.targetHandle, 'shotInput'); check.equal(state.boundEdge.binding.rowId, setup.rowIds[0])
    state.originalHandles = await assertPorts('extended-initial-port-identities')
    return { reason: 'Three-row isolated source seeded through public Main; two video targets created by native menu; first row connected by real drag. Exact fixture positions are Main-owned.', setup, boundEdge: state.boundEdge, capture: await driver.capture('extended-canvas-fixture') }
  })
  for (const scale of [0.75, 1, 1.5]) await run('extended-canvas-zoom-' + Math.round(scale * 100), ['UX-15', 'UX-16', 'UX-17', 'UX-29', 'UX-31', 'UX-32', 'UX-33'], async () => {
    await activate(); await fit(); await setZoom(scale); await resetDimensions()
    const column = source() + ` [data-grid-address="column:${setup.visualColumnId}"] .storyboard-resize-column`
    const row = source() + ` [data-grid-address="row:${setup.rowIds[0]}"] .storyboard-resize-row`
    const before = await prefs()
    await resize(column, 24 * scale, 0)
    await resize(row, 0, 20 * scale)
    const dragged = await until(async () => { const value = await prefs(); return value.columns.find(c => c.columnId === setup.visualColumnId).width === 196 && value.rowHeights?.[setup.rowIds[0]] === 86 ? value : null }, 'Zoom-correct logical 24px width and 20px row delta')
    const rows = await assertPorts('extended-resized-ports-' + scale)
    check(Math.abs(rows[0].logicalHeight - 86) < 0.2, 'Displayed row height differs from acknowledged logical height')
    const columnHit = await driver.find(column); check(columnHit.point, 'Double-fit column handle is hit-testable')
    await driver.point(columnHit.point.x, columnHit.point.y, 2)
    await until(async () => (await prefs()).columns.find(c => c.columnId === setup.visualColumnId).width !== 196, 'Actual double-click column fitting')
    const rowHit = await driver.find(row); check(rowHit.point, 'Double-fit row handle is hit-testable')
    await driver.point(rowHit.point.x, rowHit.point.y, 2)
    await until(async () => (await prefs()).rowHeights?.[setup.rowIds[0]] !== 86, 'Actual double-click row fitting')
    const saved = await prefs(), fitted = { width: saved.columns.find(c => c.columnId === setup.visualColumnId).width, height: saved.rowHeights?.[setup.rowIds[0]] }
    if (state.fitDimensions) check.deepEqual(fitted, state.fitDimensions, 'Content fitting saved different logical dimensions at a different actual Canvas zoom')
    else state.fitDimensions = fitted
    await assertPorts('extended-fitted-ports-' + scale)
    await dragBetween(port(setup.rowIds[1]), input(free.id))
    const connected = await awaitGraph(value => value.edges.some(edge => edge.targetNodeId === free.id), 'Real connected port after scaled dimensions')
    const edge = connected.edges.find(edge => edge.targetNodeId === free.id)
    check.equal(edge.binding.rowId, setup.rowIds[1]); check.equal(edge.targetHandle, 'shotInput')
    await focusPane(); await driver.key('Z', ['control'])
    await awaitGraph(value => !value.edges.some(edge => edge.targetNodeId === free.id), 'Undo scaled drag without losing layout preferences')
    check.deepEqual(await prefs(), saved, 'Graph undo modified independent source host dimensions')
    return { reason: 'Actual viewport zoom, native equal logical resizes/content fitting and a real downstream connection all agree; undo preserves independent table dimensions.', requestedZoom: scale, actualZoom: await zoom(), before, dragged, fitted, saved, rows, capture: await driver.capture('extended-zoom-' + Math.round(scale * 100)) }
  }, seeded)
  const reordered = await run('extended-bound-row-reorder-resize-identity', ['UX-16', 'UX-26', 'UX-29', 'UX-30'], async () => {
    await openMainBook(); await selectOnlyRow(setup.rowIds[2])
    await bookAction(['上移', 'Move up']); await bookAction(['上移', 'Move up'])
    const moved = await awaitBook(value => value.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)[0]?.rowId === setup.rowIds[2], 'Native row reorder persisted stable IDs')
    await activate(); await fit(); await setZoom(1)
    const rowsBefore = await assertPorts('extended-reordered-port-identities')
    check(rowsBefore.find(row => row.rowId === setup.rowIds[2]).top < rowsBefore.find(row => row.rowId === setup.rowIds[0]).top, 'Live Canvas port order did not follow the same book row order')
    const row = source() + ` [data-grid-address="row:${setup.rowIds[0]}"] .storyboard-resize-row`
    const initial = Number(await observe(selector => document.querySelector(selector)?.getAttribute('aria-valuenow'), row))
    await resize(row, 0, 28)
    await until(async () => (await prefs()).rowHeights?.[setup.rowIds[0]] === initial + 28, 'Reordered row height stays attached to original rowId')
    await replace(source() + ` [data-grid-address="row:${setup.rowIds[0]}"] input:not([type="checkbox"])`, '42'); await save()
    await awaitBook(value => value.rows.find(row => row.rowId === setup.rowIds[0]).shotNumber === '42', 'Native renamed shot number')
    const after = await graph(); check.deepEqual(after.edges.find(edge => edge.id === state.boundEdge.id), state.boundEdge, 'Row rename/reorder/resize changed immutable connection identity')
    const measured = await assertPorts('extended-reordered-resized-renamed')
    for (const old of state.originalHandles) check.equal(measured.find(row => row.rowId === old.rowId).handleId, old.handleId)
    return { reason: 'Native book row movement, Canvas row resize and shot-number edit retain row/handle/edge identity and live port alignment.', movedOrder: moved.rows.map(row => ({ rowId: row.rowId, orderKey: row.orderKey })), measured, capture: await driver.capture('extended-row-reordered') }
  }, seeded)
  await run('extended-bound-row-delete-missing-port-restore', ['UX-23', 'UX-26', 'UX-29', 'UX-30'], async () => {
    const originalCell = (await book()).cells.find(cell => cell.cellId === setup.visualCellIds[0])
    check(originalCell, 'The original live source cell is required before deletion')
    await openMainBook(); await selectOnlyRow(setup.rowIds[0]); await bookAction(['移除镜头', 'Remove shots'])
    await awaitBook(value => !value.rows.some(row => row.rowId === setup.rowIds[0]), 'Native row deletion removed the row from the live book projection')
    await activate(); await fit()
    await until(() => visible(port(setup.rowIds[0]) + '[data-missing="true"]'), 'Connected deleted row retained one missing port')
    const missing = await assertPorts('extended-deleted-connected-row')
    const target = missing.find(row => row.rowId === setup.rowIds[0])
    check(target.missing, 'Missing row port was not retained as a visible placeholder')
    const beforeMissingDrag = await graph()
    check.deepEqual(beforeMissingDrag.edges.find(edge => edge.id === state.boundEdge.id), state.boundEdge, 'Deleting source row lost or rebound its existing edge')
    check(!beforeMissingDrag.edges.some(edge => edge.targetNodeId === free.id), 'The missing-port attempt requires the earlier free target to be unbound')
    await dragBetween(port(setup.rowIds[0]), input(free.id)); await driver.delay(300)
    check.deepEqual((await graph()).edges, beforeMissingDrag.edges, 'A native drag from the missing row created or rewrote a connection')
    const capture = await driver.capture('extended-missing-connected-row')
    await openMainBook(); await clickName('.storyboard-table-main > .storyboard-header button', ['撤销', 'Undo'])
    const restoredBook = await awaitBook(value => value.rows.some(row => row.rowId === setup.rowIds[0] && !row.deletedAt), 'Native storyboard undo restored the original row')
    const restoredCell = restoredBook.cells.find(cell => cell.cellId === originalCell.cellId)
    check(restoredCell && restoredCell.rowId === originalCell.rowId && restoredCell.columnId === originalCell.columnId, 'Native undo lost the stable row and cell identities')
    check.deepEqual(restoredCell.value, originalCell.value, 'Delete/undo changed the original cell value')
    check.deepEqual(restoredCell.draft, originalCell.draft, 'Delete/undo changed the independent cell draft')
    await activate(); await fit()
    const restored = await until(async () => { const values = await geometry(); return values.every(row => !row.missingElement && !row.missing) ? values : null }, 'Restored row ports')
    check.deepEqual((await graph()).edges.find(edge => edge.id === state.boundEdge.id), state.boundEdge)
    for (const old of state.originalHandles) check.equal(restored.find(row => row.rowId === old.rowId).handleId, old.handleId)
    return { reason: 'Actual deletion preserves the connected missing placeholder and edge; the source is not connectable while missing; native book undo restores the exact row/handle/cell identity and original value/draft.', restoredCellId: restoredCell.cellId, missing, restored, capture }
  }, seeded)
  const mixedReady = await run('extended-illegal-second-shot-and-mixed-input', ['UX-31', 'UX-32', 'UX-33'], async () => {
    await activate(); await fit()
    let before = await graph()
    await dragBetween(port(setup.rowIds[1]), input(bound.id)); await driver.delay(300)
    check.deepEqual((await graph()).edges, before.edges, 'Actual second-shot drag added or rewrote a bound target edge')
    const firstFeedback = await observe(() => [...document.querySelectorAll('[role="alert"],.canvas-error,.canvas-operation-error,.toast')].filter(e => e.getClientRects().length).map(e => e.textContent.trim()).filter(Boolean))
    textNode = await createNode('text_generation', [0.13, 0.77]); await fit()
    before = await graph()
    const textOutput = `.react-flow__node[data-id="${textNode.id}"] .react-flow__handle.source`
    await dragBetween(textOutput, input(bound.id)); await driver.delay(300)
    check.deepEqual((await graph()).edges, before.edges, 'Actual ordinary-text drag bypassed the bound-shot exclusivity rule')
    const mixedFeedback = await observe(() => [...document.querySelectorAll('[role="alert"],.canvas-error,.canvas-operation-error,.toast')].filter(e => e.getClientRects().length).map(e => e.textContent.trim()).filter(Boolean))
    // Independent public Main requests verify the same invalid candidates cannot
    // be admitted by bypassing the renderer's hover/drop guard.
    const originalHandle = await observe(selector => document.querySelector(selector).getAttribute('data-handleid'), port(setup.rowIds[1]))
    const mainNegatives = await observe(async ({ canvasId, boundEdge, rowId, handle, textId }) => {
      const api = window.videoTool, results = []
      const invalidEdges = [
        { ...boundEdge, id: crypto.randomUUID(), sourceHandle: handle, binding: { ...boundEdge.binding, rowId } },
        { id: crypto.randomUUID(), sourceNodeId: textId, sourceHandle: 'text', targetNodeId: boundEdge.targetNodeId, targetHandle: 'prompt' },
      ]
      for (const edge of invalidEdges) {
        const current = await api.getWorkflowForCanvasItem(canvasId)
        try { const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: current.id, expectedGraphRevision: current.revision,
          operations: [{ type: 'add_edges', edges: [edge] }] }); results.push({ rejected: receipt.ok === false, receipt }) }
        catch (error) { results.push({ rejected: true, error: String(error), code: error?.code }) }
      }
      return results
    }, { canvasId: setup.canvasId, boundEdge: state.boundEdge, rowId: setup.rowIds[1], handle: originalHandle, textId: textNode.id })
    check(mainNegatives.every(result => result.rejected), 'Main admitted an invalid bound video input')
    check.deepEqual((await graph()).edges, before.edges, 'Negative Main requests changed graph edges')
    check(firstFeedback.length && mixedFeedback.length, 'Rejected real drags did not expose visible feedback')
    return { reason: 'Actual second-shot and ordinary-input drags are refused with feedback; independent Main command attempts also reject both without changing edges.', firstFeedback, mixedFeedback, mainNegatives, capture: await driver.capture('extended-invalid-input-feedback') }
  }, seeded)
  await run('extended-native-shot-drag-to-blank', ['UX-23', 'UX-32', 'UX-33'], async () => {
    await activate(); await fit()
    const before = await graph(), from = await until(() => driver.find(port(setup.rowIds[2])), 'Actual shot output for blank drag'), to = await until(() => panePoint([0.92, 0.77]), 'Actual blank release target')
    check(from.point, 'The shot output must have a native hit target')
    await dragPoints(from.point, to); await driver.delay(250)
    let current = await graph(), menuChoice
    if (!current.nodes.some(node => !before.nodes.some(old => old.id === node.id))) {
      const selector = '.canvas-port-create-menu [role="menuitem"]'
      const choice = await until(() => observe(() => {
        const buttons = [...document.querySelectorAll('.canvas-port-create-menu [role="menuitem"]')].filter(element => element.getClientRects().length && !element.disabled)
        const index = buttons.findIndex(element => ['视频生成', 'Video generation'].includes(element.querySelector('strong')?.textContent.trim()))
        if (index < 0) return null
        const button = buttons[index]
        return { index, label: button.querySelector('strong').textContent.trim(), description: button.querySelector('small')?.textContent.trim(),
          menu: button.closest('.canvas-port-create-menu').innerText }
      }), 'Actual source-port video generation choice')
      const hit = await until(async () => { const target = await driver.find(selector, undefined, choice.index); return target?.point ? target : null }, 'Native video-generation menu hit target')
      menuChoice = { ...choice, point: hit.point, rect: hit.rect }
      report.geometry.push({ id: 'extended-native-blank-menu-choice', ...menuChoice })
      await driver.click(selector, undefined, choice.index)
      current = await awaitGraph(value => value.nodes.some(node => !before.nodes.some(old => old.id === node.id)), 'Blank drag choice created downstream node')
    }
    const added = current.nodes.filter(node => !before.nodes.some(old => old.id === node.id))
    check.equal(added.length, 1); check.equal(added[0].type, 'video_generation')
    const edge = current.edges.find(edge => edge.targetNodeId === added[0].id)
    check(edge && edge.sourceNodeId === setup.sourceId && edge.targetHandle === 'shotInput' && edge.binding.rowId === setup.rowIds[2], 'Blank drag did not create the exact row-bound downstream')
    const capture = await driver.capture('extended-native-blank-downstream')
    await focusPane(); await driver.key('Z', ['control'])
    await awaitGraph(value => !value.nodes.some(node => node.id === added[0].id) && !value.edges.some(item => item.id === edge.id), 'One native undo removes downstream node and edge')
    await driver.key('Z', ['control', 'shift'])
    const redone = await awaitGraph(value => value.nodes.some(node => node.id === added[0].id), 'Native redo restores exact downstream')
    check.deepEqual(redone.nodes.find(node => node.id === added[0].id), added[0]); check.deepEqual(redone.edges.find(item => item.id === edge.id), edge)
    state.blankCreatedNodeId = added[0].id
    return { reason: 'Native source-to-blank drag creates one row-bound video; one undo/redo preserves the exact node and edge identities.', node: added[0], edge, menuChoice, capture }
  }, seeded)
  await run('extended-bound-composer-and-more-reachable', ['UX-24', 'UX-34'], async () => {
    await activate(); await fit()
    await driver.click(`.react-flow__node[data-id="${bound.id}"] .workflow-node`)
    const selector = `.canvas-node-composer[data-node-id="${bound.id}"]`
    await until(() => visible(selector + ' .canvas-storyboard-recipe'), 'Actual bound-video recipe composer')
    const layout = await observe(selector => {
      const root = document.querySelector(selector), recipe = root.querySelector('.canvas-storyboard-recipe'), body = recipe.querySelector('.canvas-storyboard-recipe__body')
      const scrolling = [root, recipe, body].filter(e => e && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.className)
      const controls = [...recipe.querySelectorAll('button')].filter(e => e.getClientRects().length).map(e => ({ name: e.getAttribute('aria-label') || e.textContent.trim(), disabled: e.disabled, rect: e.getBoundingClientRect().toJSON() }))
      return { scrolling, text: recipe.innerText, controls, prompt: !!recipe.querySelector('pre,textarea'), bodyRect: body?.getBoundingClientRect().toJSON() }
    }, selector)
    check(layout.scrolling.length <= 1, 'The bound recipe presents nested whole-form scrollbars')
    check(layout.prompt, 'Bound prompt preview is absent')
    check.equal(await observe(selector => document.querySelector(selector).querySelectorAll('.storyboard-parameter-overrides').length, selector), 0, 'Bound full parameter form is expanded by default')
    check(!layout.text.includes('视频节点本地默认输入将被分镜本覆盖'), 'The verbose bound-source explanation remains permanently expanded')
    await clickName(selector + ' .canvas-storyboard-recipe button', ['更多分镜操作', 'More storyboard actions'])
    const menu = await observe(() => [...document.querySelectorAll('[role="menu"]')].filter(e => e.getClientRects().length).map(e => e.innerText))
    check(menu.length, 'Bound recipe More action did not expose its operations')
    const capture = await driver.capture('extended-bound-composer-more')
    await driver.key('Escape')
    await clickName(selector + ' button', ['调整覆盖', 'Adjust overrides'])
    await until(() => visible(selector + ' .storyboard-parameter-overrides'), 'Explicit parameter details opened')
    const expanded = await observe(selector => {
      const root = document.querySelector(selector), recipe = root.querySelector('.canvas-storyboard-recipe'), body = root.querySelector('.canvas-storyboard-recipe__body')
      const prompt = root.querySelector('.storyboard-effective-preview').getBoundingClientRect(), parameters = root.querySelector('.storyboard-parameter-overrides').getBoundingClientRect()
      const submit = root.querySelector('.canvas-storyboard-recipe__footer button'), submitRect = submit?.getBoundingClientRect()
      return { promptTop: prompt.top, parameterTop: parameters.top,
        scrolling: [root, recipe, body].filter(e => e && ['auto', 'scroll'].includes(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.className),
        submitVisible: Boolean(submitRect && submitRect.top >= 0 && submitRect.bottom <= innerHeight),
        submitHit: Boolean(submit && submitRect && submit.contains(document.elementFromPoint(submitRect.x + submitRect.width / 2, submitRect.y + submitRect.height / 2))),
        submitDisabled: submit?.disabled }
    }, selector)
    check(expanded.promptTop < expanded.parameterTop, 'Parameters moved before prompt/media')
    check(expanded.scrolling.length <= 1 && expanded.submitVisible, 'Expanded bound composer hides submit or creates nested whole-panel scrollbars')
    if (!expanded.submitDisabled) check(expanded.submitHit, 'Enabled bound submit has no hit target')
    await driver.capture('extended-bound-composer-expanded')
    await driver.key('Escape')
    await until(async () => !await visible(selector), 'Bound composer native Escape close')
    return { reason: 'Actual bound composer keeps prompt/media before explicitly expanded parameters, one whole-body scroll owner, visible submit and an operable More menu; native Escape closes it.', layout, expanded, menu, capture }
  }, seeded)
  await run('extended-native-theme-language-card-matrix', ['UX-01', 'UX-24', 'UX-49'], async () => {
    const original = await observe(async () => { const value = await window.videoTool.getSettings(); return { theme: value.appearanceTheme, language: value.interfaceLanguage } })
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
      await activate(); await fit()
    }
    const appearances = []
    try {
      for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
        await changeAppearance(theme, language)
        await focusPane()
        const appearance = await observe((source, theme, language) => {
          const card = document.querySelector(source + ' .storyboard-source-node'), header = card.querySelector('.storyboard-source-header'), grid = card.querySelector('[role="grid"]')
          const cardRect = card.getBoundingClientRect(), titleRect = header.getBoundingClientRect(), gridRect = grid.getBoundingClientRect()
          const titleInput = header.querySelector('input'), cardStyle = getComputedStyle(card), titleStyle = getComputedStyle(titleInput)
          return { theme, language, appliedTheme: document.documentElement.dataset.theme, documentLanguage: document.documentElement.lang,
            background: cardStyle.backgroundColor, borderRadii: [cardStyle.borderTopLeftRadius, cardStyle.borderTopRightRadius, cardStyle.borderBottomRightRadius, cardStyle.borderBottomLeftRadius],
            titleBackground: titleStyle.backgroundColor, titleFocused: document.activeElement === titleInput,
            title: titleInput.value, titleLabel: titleInput.getAttribute('aria-label'),
            withinCard: titleRect.left >= cardRect.left - 1 && titleRect.right <= cardRect.right + 1 && gridRect.left >= cardRect.left - 1 && gridRect.right <= cardRect.right + 1 &&
              titleRect.top >= cardRect.top - 1 && gridRect.bottom <= cardRect.bottom + 1,
            columnHeaders: [...grid.querySelectorAll('[role="columnheader"]')].map(e => e.innerText), card: cardRect.toJSON(), header: titleRect.toJSON(), grid: gridRect.toJSON() }
        }, source(), theme, language)
        check(appearance.withinCard, 'Theme/language changed the full source card into detached title/table controls')
        const transparent = color => color === 'transparent' || /^rgba\([^)]*,\s*0(?:\.0+)?\)$/u.test(color)
        check(!transparent(appearance.background), 'The actual source card background is transparent under the App CSS cascade')
        check(appearance.borderRadii.every(radius => parseFloat(radius) > 0), 'The actual full source card lost its rounded surface')
        check(!appearance.titleFocused && transparent(appearance.titleBackground), 'The unfocused source title has a detached filled-input background')
        check.equal(appearance.titleLabel, language === 'zh' ? '分镜本名称' : 'Storyboard title')
        check.equal(appearance.appliedTheme, theme)
        appearance.capture = await driver.capture('extended-card-' + theme + '-' + language); appearances.push(appearance)
      }
      check.notEqual(appearances.find(item => item.theme === 'dark').background, appearances.find(item => item.theme === 'light').background, 'Source card ignores shared light/dark surfaces')
    } finally { await changeAppearance(original.theme, original.language) }
    return { reason: 'Actual General settings controls switched all four Chinese/English and light/dark combinations; each current card keeps title/header/cells together. Original isolated preferences restored via UI.', appearances }
  }, seeded)
  await run('extended-final-cold-readbacks', ['UX-17', 'UX-19', 'UX-30'], async () => {
    await activate(); await focusPane(); await save()
    state.expectedBooks[setup.bookId] = await book(); state.expectedCanvas[setup.canvasId] = await graph()
    state.expectedPreferences[setup.bookId + ':' + setup.hostId] = await prefs()
    state.coldPreferenceRequests = [{ bookId: setup.bookId, hostId: setup.hostId }, { bookId: setup.bookId, hostId: 'storyboard-main' }]
    state.expectedPreferences[setup.bookId + ':storyboard-main'] = await observe(request => window.videoTool.getStoryboardViewPreferences(request), state.coldPreferenceRequests[1])
    report.readbacks.push({ id: 'extended-canvas-final', value: { books: state.expectedBooks, canvases: state.expectedCanvas, preferences: state.expectedPreferences } })
    return { reason: 'Exact acknowledged canonical book, graph and both host layouts captured for a separate root-owned cold process comparison.', capture: await driver.capture('extended-canvas-final') }
  }, seeded)
  record('extended-native-os-ime-dpi-provider', [], 'Unrun', 'Real Canvas viewport scaling uses native App gestures but does not measure native OS DPI or genuine Windows IME composition. No real provider is called.')
  state.coverage = { seeded, reordered, mixedReady }
  return state
}

module.exports = { runExtendedCanvasCases }
