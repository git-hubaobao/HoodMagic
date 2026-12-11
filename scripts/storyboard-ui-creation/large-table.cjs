'use strict'
const path = require('node:path')
const crypto = require('node:crypto')


// Each batch is one bounded inspector evaluation. Never retry an uncertain reply.
async function createLargeTableFixture(driver, count, suffix) {
  const title = 'Large table ' + count + ' ' + suffix
  let cursor = await driver.evaluate(async ({ title, suffix }) => {
    const document = await window.videoTool.createStoryboardBook({ commandId: 'large-book-' + suffix, title })
    return { bookId: document.book.bookId, rowCount: document.rows.filter(row => !row.deletedAt).length,
      structureRevision: document.book.structureRevision }
  }, { title, suffix })
  while (cursor.rowCount < count) {
    const before = cursor, batchCount = Math.min(2, count - before.rowCount)
    const commandId = 'large-rows-' + suffix + '-' + before.rowCount
    cursor = await driver.evaluate(async ({ before, batchCount, commandId, suffix }) => {
      const api = window.videoTool
      await api.applyStoryboardCommand({ commandId, clientId: 'large-fixture-' + suffix, bookId: before.bookId,
        guard: { structureRevision: before.structureRevision }, operation: { kind: 'insertRows', count: batchCount } })
      const document = await api.getStoryboardBook(before.bookId)
      return { bookId: before.bookId, rowCount: document.rows.filter(row => !row.deletedAt).length,
        structureRevision: document.book.structureRevision }
    }, { before, batchCount, commandId, suffix })
    if (cursor.bookId !== before.bookId || cursor.rowCount !== before.rowCount + batchCount)
      throw Error('Unexpected fixture batch readback; no retry was attempted')
  }
  return driver.evaluate(async ({ bookId, title, count }) => {
    const api = window.videoTool, document = await api.getStoryboardBook(bookId)
        const rows = document.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
        if (rows.length !== count) throw Error('Unexpected fixture row count')
        const column = document.columns.find(c => !c.deletedAt && c.kind === 'text' && c.binding.kind === 'prompt' && c.binding.role === 'visual')
        if (!column) throw Error('Visual text column is absent')
        const cells = [rows[0], rows[rows.length - 1]].map(row => document.cells.find(c => c.rowId === row.rowId && c.columnId === column.columnId)?.cellId)
        if (cells.some(id => !id)) throw Error('Endpoint cells absent')
        await api.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main', preferences: {
          columns: [{ columnId: column.columnId, width: 500, hidden: false }, ...document.columns.filter(c => c.columnId !== column.columnId).map(c => ({ columnId: c.columnId, width: 180, hidden: true }))],
          rowHeight: 'media', rowHeights: {}, search: '', sort: 'manual',
        } })
        return { title, bookId, cells, rowIds: rows.map(r => r.rowId), count }

  }, { bookId: cursor.bookId, title, count })
}

// No provider API and no direct DOM mutation. Main APIs create synthetic fixtures;
// all editing, scrolling and navigation use the existing native Electron driver.
async function runLargeTableCases({ driver, config, report, wait, assert }) {
  assert(config.profile && config.temporary && config.output, 'Explicit isolated paths required')
  assert.equal(path.resolve(report.runtime.profile).toLowerCase(), path.resolve(config.profile).toLowerCase(), 'Refusing a non-isolated App')
  driver.useWindow(report.runtime.windowId)
  const state = { cases: [], fixtures: [], coldPreferenceRequests: [], coverageLimits: [
    { status: 'Unrun', reason: 'Native IME/DPI, mixed-height scroll-anchor regression and hardware performance budgets are not established by this minimal stage.' },
  ] }
  report.observations ||= []; report.geometry ||= []; report.readbacks ||= []
  const record = (id, status, detail) => {
    const row = { id, ux: ['UX-20'], status, reason: detail.reason, detail,
      evidenceClass: 'Actual isolated App only when executed; synthetic Main fixture; native Electron input; no provider request' }
    state.cases.push(row); report.observations.push(row)
  }
  const visible = selector => driver.evaluate(selector => [...document.querySelectorAll(selector)].some(e => e.getClientRects().length), selector)
  const clickName = async (selector, names, partial = false) => {
    const match = await wait(() => driver.evaluate((selector, names, partial) => {
      const nodes = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled)
      const index = nodes.findIndex(e => [e.getAttribute('aria-label'), e.textContent].filter(Boolean).some(label => names.some(name => partial ? label.trim().includes(name) : label.trim() === name)))
      return index < 0 ? null : { index }
    }, selector, names, partial), 'Large-table action ' + names.join('/'))
    await driver.click(selector, undefined, match.index)
  }
  const geometry = () => driver.evaluate(() => {
    const grid = document.querySelector('.storyboard-table-main [role="grid"]')
    if (!grid) return null
    return { grid: grid.getBoundingClientRect().toJSON(), clientHeight: grid.clientHeight, scrollHeight: grid.scrollHeight,
      scrollTop: grid.scrollTop, mountedRows: grid.querySelectorAll('.storyboard-grid-row').length,
      mountedEditors: grid.querySelectorAll('textarea').length, pageWidth: document.documentElement.clientWidth,
      pageScrollWidth: document.documentElement.scrollWidth,
      addresses: [...grid.querySelectorAll('[data-grid-address]')].map(e => e.getAttribute('data-grid-address')) }
  })
  for (const count of [100, 1000]) {
    const id = 'large-table-' + count + '-native-edit-scroll'
    const timings = {}, started = Date.now()
    try {
      const suffix = crypto.randomUUID().slice(0, 8)
      const fixtureStarted = Date.now()
      const setup = await createLargeTableFixture(driver, count, suffix)
      timings.fixtureMs = Date.now() - fixtureStarted
      state.fixtures.push(setup); state.coldPreferenceRequests.push({ bookId: setup.bookId, hostId: 'storyboard-main' })
      // Public fixture changes are reloaded exactly as in table-keyboard.cjs.
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
      await wait(() => visible('.nav-list'), 'Large-table fixture reload')
      const openStarted = Date.now()
      await driver.key('Escape'); await driver.key('Escape')
      if (!await visible('.storyboard-table-main,.storyboard-workspace')) await clickName('.nav-list button', ['分镜本', 'Storyboards'])
      await wait(() => visible('.storyboard-table-main,.storyboard-workspace'), 'Storyboard view')
      if (await visible('.storyboard-table-main')) await clickName('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
      await clickName('.storyboard-book-open', [setup.title], true)
      const selector = cell => '.storyboard-table-main [data-grid-address=' + JSON.stringify(cell) + '] textarea'
      await wait(() => visible(selector(setup.cells[0])), 'Large-table first editor')
      timings.openMs = Date.now() - openStarted
      const first = await geometry()
      assert(first && first.scrollHeight > first.clientHeight, 'Expected a scrollable large table')
      assert(first.pageScrollWidth <= first.pageWidth + 1, 'Table overflow escaped to the page')
      if (count === 1000) assert(first.mountedRows > 0 && first.mountedRows < count, '1000-row table was not virtualized')
      const values = ['First synthetic body ' + suffix, 'Last synthetic body ' + suffix]
      for (const [index, cell] of setup.cells.entries()) {
        const inputStarted = Date.now()
        if (index === 1) {
          await driver.key('Escape'); await driver.key('Escape')
          const scrollStarted = Date.now(), before = await geometry()
          const x = Math.min(before.grid.right - 8, before.pageWidth - 8), y = before.grid.top + Math.min(before.clientHeight / 2, 160)
          // Existing table harness probes both native wheel signs; observe actual movement.
          let scrolled
          const gestures = []
          for (const deltaY of [-450, 450]) {
            await driver.input([{ type: 'mouseMove', x, y }, { type: 'mouseWheel', x, y, deltaY, deltaX: 0, canScroll: true }])
            await driver.delay(120)
            const g = await geometry()
            gestures.push({ deltaY, scrollTop: g?.scrollTop })
            if (g && g.scrollTop > before.scrollTop) { scrolled = g; break }
          }
          assert(scrolled, 'Native wheel did not move the table down')
          timings.wheelMs = Date.now() - scrollStarted
          report.geometry.push({ id: id + '-wheel', before, after: scrolled, gestures })
          // Escape left focus on the grid anchor, per the existing keyboard contract.
          const navigationStarted = Date.now()
          await driver.key('End', ['control'])
          await wait(() => visible(selector(cell)), 'Native grid Ctrl+End materializes last row')
          timings.navigateLastMs = Date.now() - navigationStarted
        }
        await driver.click(selector(cell)); await driver.key('A', ['control']); await driver.paste(values[index]); await driver.key('S', ['control'])
        await wait(() => driver.evaluate(async ({ bookId, cell, text }) => {
          const document = await window.videoTool.getStoryboardBook(bookId)
          return document.cells.find(c => c.cellId === cell)?.value.text === text
        }, { bookId: setup.bookId, cell, text: values[index] }), 'Main acknowledges large-table body')
        timings[index ? 'lastInputAndSaveMs' : 'firstInputAndSaveMs'] = Date.now() - inputStarted
      }
      const end = await geometry()
      const document = await driver.evaluate(id => window.videoTool.getStoryboardBook(id), setup.bookId)
      assert.deepEqual(document.rows.filter(r => !r.deletedAt).sort((a, b) => a.orderKey - b.orderKey).map(r => r.rowId), setup.rowIds, 'Interaction changed stable row identities')
      assert.deepEqual(setup.cells.map(id => document.cells.find(c => c.cellId === id)?.value.text), values, 'Endpoint edits were not both durable')
      if (count === 1000) assert(end.mountedRows > 0 && end.mountedRows < count, 'Last-row navigation defeated virtualization')
      report.geometry.push({ id, first, end }); report.readbacks.push({ id, bookId: setup.bookId, rowCount: count, cells: setup.cells.map(id => document.cells.find(c => c.cellId === id)) })
      timings.totalMs = Date.now() - started
      record(id, 'Passed', { reason: 'Actual isolated table retained stable rows and durable first/last body edits after native wheel/navigation; timings are observations, not a hardware SLA.', timings, capture: await driver.capture(id) })
    } catch (error) {
      record(id, 'Failed', { reason: String(error?.stack || error), timings })
      try { await driver.capture(id + '-failed') } catch {}
      // The original inspector promise can still be executing. End this run,
      // do not start another fixture or replay a batch in this profile.
      if (/Inspector timeout|Main inspector closed/.test(String(error)) || config.failFast) throw error
    }
  }
  report.observations.push({ id: 'large-table-remaining-coverage', ux: ['UX-18', 'UX-20'], status: 'Unrun', reason: state.coverageLimits[0].reason })
  return state
}
module.exports = { runLargeTableCases, createLargeTableFixture }
