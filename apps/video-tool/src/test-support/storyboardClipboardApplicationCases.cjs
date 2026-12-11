'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')

module.exports = async context => {
  const { ev, check, wait, click, capture, window, result, delay, bookId: originalBookId } = context
  const back = async () => {
    await click('.storyboard-header button[aria-label="返回分镜列表"],.storyboard-header button[aria-label="Back to storyboards"]')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-books'))), 'catalog')
  }
  const open = async bookId => {
    const page = await ev(() => window.videoTool.listStoryboardBooks({ limit: 100 }))
    const index = page.items.findIndex(book => book.bookId === bookId)
    assert(index >= 0)
    await click('.storyboard-book:nth-child(' + (index + 1) + ') .storyboard-book-open')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'exact book opened')
  }
  await check('native-workspace-navigation-preserves-workspace-drafts', async () => {
    const before = await ev(() => window.videoTool.getSessionState())
    await click('.nav-list button[aria-label="工作台"],.nav-list button[aria-label="Workspace"],.nav-list button[aria-label="Workbench"]')
    await wait(() => ev(() => !document.querySelector('.storyboard-sheet')), 'left storyboard')
    await click('.nav-list button[aria-label="分镜本"],.nav-list button[aria-label="Storyboards"],.nav-list button[aria-label="Storyboard"]')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-workspace,.storyboard-sheet'))), 'returned storyboard')
    const after = await ev(() => window.videoTool.getSessionState())
    assert.deepEqual(after.workspaceItems, before.workspaceItems, 'Navigation cannot rewrite workspace drafts or selections')
    if (await ev(() => Boolean(document.querySelector('.storyboard-books')))) await open(originalBookId)
    return { evidence: 'Native top-level navigation, exact persisted workspace item/draft readback; Director state covered separately' }
  })
  await check('actual-app-visible-tsv-paste-and-one-undo', async () => {
    await back()
    await click('.storyboard-actions input')
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'a', modifiers: ['control'] })
    const pasteTitle = 'Isolated visible paste ' + randomUUID().slice(0, 8)
    await window.webContents.insertText(pasteTitle)
    await click('.storyboard-actions button', '新建分镜本|New storyboard')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'paste fixture book')
    const page = await ev(() => window.videoTool.listStoryboardBooks({ limit: 100 }))
    const bookId = page.items.find(book => book.title === pasteTitle).bookId
    const get = () => ev(id => window.videoTool.getStoryboardBook(id), bookId)
    const apply = async operation => {
      const document = await get()
      return ev(request => window.videoTool.applyStoryboardCommand(request), {
        commandId: randomUUID(), clientId: 'isolated-paste-setup', bookId,
        guard: { structureRevision: document.book.structureRevision }, operation,
      })
    }
    if ((await get()).rows.length < 2) await apply({ kind: 'insertRows', count: 2 - (await get()).rows.length })
    for (const [title, kind] of [['Visible text', 'text'], ['Hidden sentinel', 'text'], ['Visible number', 'number']])
      await apply({ kind: 'insertColumn', column: { title, kind, binding: { kind: 'record_only' }, options: [] } })
    let document = await get()
    const selected = ['Visible text', 'Hidden sentinel', 'Visible number'].map(title => document.columns.find(column => column.title === title))
    const prefs = await ev(request => window.videoTool.getStoryboardViewPreferences(request), { bookId, hostId: 'storyboard-main' })
    await ev(request => window.videoTool.saveStoryboardViewPreferences(request), {
      bookId, hostId: 'storyboard-main', preferences: { ...prefs, search: '', sort: 'manual',
        columns: [...selected, ...document.columns.filter(column => !selected.includes(column))].map(column => ({
          columnId: column.columnId, width: 240, hidden: column.columnId !== selected[0].columnId && column.columnId !== selected[2].columnId,
        })),
      },
    })
    await back(); await open(bookId)
    // View preferences load independently of the document. Wait for the exact visible
    // layout before measuring a native click; a later layout can move its coordinates.
    await wait(() => ev(ids => {
      const actual = [...document.querySelectorAll('.storyboard-grid-header [data-grid-address^="column:"]')]
        .map(element => element.dataset.gridAddress.slice('column:'.length))
      return JSON.stringify(actual) === JSON.stringify(ids)
    }, [selected[0].columnId, selected[2].columnId]), 'exact visible paste columns loaded')
    document = await get()
    const rows = document.rows.filter(row => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey).slice(0, 2)
    const target = document.cells.find(cell => cell.rowId === rows[0].rowId && cell.columnId === selected[0].columnId)
    const selector = '[data-grid-address="' + target.cellId + '"]'
    await ev(async selector => {
      document.querySelector(selector).scrollIntoView({ block: 'nearest' })
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, selector)
    await click(selector + ' textarea')
    const anchor = await ev(selector => ({
      expected: document.querySelector(selector)?.dataset.gridAddress,
      focused: document.activeElement?.closest('[data-grid-address]')?.dataset.gridAddress,
      selected: document.querySelector('[role="gridcell"][aria-selected="true"]')?.dataset.gridAddress,
    }), selector)
    result.uiActions.push({ type: 'verified-paste-anchor', ...anchor })
    assert.equal(anchor.focused, target.cellId, 'Native click must focus the exact paste anchor')
    assert.equal(anchor.selected, target.cellId, 'Paste uses selectedCell, not the synthetic event target')
    const before = await get()
    await ev(({ selector, text }) => {
      const data = new DataTransfer(); data.setData('text/plain', text)
      document.querySelector(selector).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, { selector, text: 'Outside range\t0\nOutside range\t5\nOutside range\t9' })
    await wait(() => ev(() => document.body.innerText.includes('storyboard_clipboard_range_invalid')), 'invalid rectangle rejected')
    assert.deepEqual(await get(), before, 'Rejected rectangle must leave every persisted cell and revision unchanged')
    result.uiActions.push({ type: 'rejected-clipboard-range', unchangedDocument: true, cells: before.cells.length })
    await ev(({ selector, text }) => {
      const data = new DataTransfer(); data.setData('text/plain', text)
      document.querySelector(selector).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, { selector, text: 'First visible\t0\nSecond visible\t5' })
    result.uiActions.push({ type: 'synthetic-clipboard-event', note: 'Real mounted paste handler and trusted IPC; OS clipboard is not read or changed' })
    await wait(async () => (await get()).cells.find(cell => cell.cellId === target.cellId).value.text === 'First visible', 'paste committed')
    document = await get()
    for (let index = 0; index < 2; index++) {
      const text = document.cells.find(cell => cell.rowId === rows[index].rowId && cell.columnId === selected[0].columnId)
      const number = document.cells.find(cell => cell.rowId === rows[index].rowId && cell.columnId === selected[2].columnId)
      assert.deepEqual(text.value, { kind: 'text', text: index ? 'Second visible' : 'First visible' })
      assert.deepEqual(number.value, { kind: 'scalar', value: index ? 5 : 0 })
    }
    const untouched = before.cells.filter(cell => !rows.some(row => row.rowId === cell.rowId) || ![selected[0].columnId, selected[2].columnId].includes(cell.columnId))
    for (const cell of untouched) assert.deepEqual(document.cells.find(row => row.cellId === cell.cellId), cell)
    await ev(selector => document.querySelector(selector).focus(), selector)
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode: 'z', modifiers: ['control'] })
    result.uiActions.push({ type: 'native-key', key: 'Ctrl+Z', note: 'One document undo, focused grid cell' })
    await wait(async () => (await get()).cells.find(cell => cell.cellId === target.cellId).value.kind === 'empty', 'single paste undo')
    document = await get()
    assert.deepEqual(document.cells.map(cell => cell.cellId).sort(), before.cells.map(cell => cell.cellId).sort(), 'Undo preserves exact cell identities')
    for (const cell of before.cells) assert.deepEqual(document.cells.find(row => row.cellId === cell.cellId).value, cell.value)
    await capture('visible-paste-one-undo')
    await back(); await open(originalBookId); await delay(150)
    return { evidence: 'Labelled clipboard event in actual built App; native selection and one native undo; hidden targets unchanged in real Main', bookId, cells: 4, rejectedRangeUnchanged: true, exactCellIdsRestored: true }
  })
}
