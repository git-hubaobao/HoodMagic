'use strict'
// Production mounted Renderer, trusted preload and real Main/SQLite only.
// Focus setup and synthetic composition boundaries are labelled separately from native input.
const assert = require('node:assert/strict')

const addressSelector = id => '[data-grid-address="' + id + '"]'
const helpers = ({ev, click, window, result, delay}) => {
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({type, keyCode, modifiers})
    result.uiActions.push({type:'native-key', key:keyCode, modifiers})
    await delay(45)
  }
  const fill = async (selector, value) => {
    await click(selector)
    await key('a', ['control'])
    await window.webContents.insertText(value)
    result.uiActions.push({type:'native-text', selector, value})
    await delay(50)
  }
  const focus = async selector => {
    assert(await ev(selector => {
      const element = document.querySelector(selector)
      if (!element) return false
      element.scrollIntoView({block:'nearest', inline:'nearest'})
      element.focus({preventScroll:true})
      return document.activeElement === element
    }, selector), 'Focusable target: ' + selector)
    result.uiActions.push({type:'programmatic-focus-setup', selector})
  }
  const choose = async (selector, value) => {
    const index = await ev((selector, value) => [...document.querySelector(selector).options].findIndex(option => option.value === value), selector, value)
    assert(index >= 0, 'Available native select option: ' + value)
    await focus(selector)
    await key('Home')
    for (let step = 0; step < index; step++) await key('Down')
    await key('Tab')
    assert.equal(await ev(selector => document.querySelector(selector).value, selector), value)
  }
  return {key, fill, focus, choose}
}

async function runEditorCases(context) {
  const {ev, check, get, apply, wait, click, capture, bookId, result, delay} = context
  const {key, fill, focus, choose} = helpers(context)
  let customColumn, customCell
  const originalDocument = await get()
  const originalCell = originalDocument.cells.find(cell => originalDocument.columns.some(column => column.columnId === cell.columnId && column.kind === 'text' && !column.deletedAt))
  assert(originalCell)
  const customTitle = 'Native editor stable column'
  const stableText = 'Native custom record survives conversion'
  await check('native-column-modal-focus-and-create', async () => {
    await click('.storyboard-toolbar button', '^加列$|^Add column$')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-dialog[role="dialog"]'))), 'native column modal')
    assert(await ev(() => document.activeElement === document.querySelector('.storyboard-dialog input')))
    await key('Tab', ['shift'])
    assert(await ev(() => /取消|Cancel/.test(document.activeElement?.textContent || '')))
    await key('Tab')
    assert(await ev(() => document.activeElement === document.querySelector('.storyboard-dialog input')))
    await key('Escape')
    await wait(() => ev(() => !document.querySelector('.storyboard-dialog')), 'column Escape dismissal')
    assert(await ev(() => /加列|Add column/.test(document.activeElement?.textContent || '')))
    await click('.storyboard-toolbar button', '^加列$|^Add column$')
    await fill('.storyboard-dialog input', customTitle)
    await click('.storyboard-dialog footer button', '^保存$|^Save$')
    customColumn = await wait(async () => (await get()).columns.find(column => column.title === customTitle && !column.deletedAt), 'native created column')
    customCell = (await get()).cells.find(cell => cell.columnId === customColumn.columnId && cell.rowId === originalCell.rowId)
    assert(customCell)
    await fill(addressSelector(customCell.cellId) + ' textarea', stableText)
    await wait(async () => (await get()).cells.find(cell => cell.cellId === customCell.cellId).value.text === stableText, 'native custom cell persisted')
    return {evidence:'Native Add column, focus/Tab/Escape/return, title/save and text editing through real Main', columnId:customColumn.columnId, cellId:customCell.cellId}
  })

  await check('native-grid-keyboard-edit-and-history-isolation', async () => {
    const selector = addressSelector(customCell.cellId), before = await get()
    await ev(() => {
      window.__storyboardKeyLeaks = []
      window.__storyboardKeyObserver = event => {
        if ([' ', 'Escape', 'Delete'].includes(event.key) || (event.ctrlKey && event.key.toLowerCase() === 'z')) window.__storyboardKeyLeaks.push(event.key)
      }
      document.addEventListener('keydown', window.__storyboardKeyObserver)
    })
    await focus(selector)
    await key('Space')
    assert(await ev(selector => document.activeElement === document.querySelector(selector + ' textarea'), selector))
    await key('a', ['control'])
    await key('Delete')
    await key('z', ['control'])
    await wait(() => ev(selector => document.querySelector(selector + ' textarea').value, selector).then(value => value === stableText), 'native text undo retained content')
    await key('Escape')
    await wait(() => ev(selector => document.activeElement === document.querySelector(selector), selector), 'Escape returns to owning grid cell')
    assert((await get()).columns.some(column => column.columnId === customColumn.columnId && !column.deletedAt), 'Text undo did not undo column creation')
    await key('Delete')
    await wait(async () => (await get()).cells.find(cell => cell.cellId === customCell.cellId).value.kind === 'empty', 'grid delete clears only adopted cell')
    await key('z', ['control'])
    await wait(async () => (await get()).cells.find(cell => cell.cellId === customCell.cellId).value.text === stableText, 'grid Ctrl Z restores document value')
    const after = await get()
    assert.deepEqual(after.rows, before.rows)
    assert.deepEqual(after.cells.find(cell => cell.cellId === originalCell.cellId), before.cells.find(cell => cell.cellId === originalCell.cellId))
    const leaks = await ev(() => {
      document.removeEventListener('keydown', window.__storyboardKeyObserver)
      const value = window.__storyboardKeyLeaks
      delete window.__storyboardKeyObserver
      delete window.__storyboardKeyLeaks
      return value
    })
    assert.deepEqual(leaks, [], 'Owned editor keys must not reach document-level shortcuts')
    return {evidence:'Native Space/edit/Delete/text undo/Escape/grid Delete/document undo, real persistence, and document-bubble observer; programmatic focus setup only', cellId:customCell.cellId}
  })

  await check('native-custom-column-convert-delete-undo-history', async () => {
    const header = addressSelector('column:' + customColumn.columnId)
    await click(header)
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-dialog'))), 'column settings')
    await fill('.storyboard-dialog input', customTitle + ' renamed')
    await choose('.storyboard-dialog label:nth-of-type(2) select', 'number')
    await click('.storyboard-dialog footer button', '^保存$|^Save$')
    await wait(async () => (await get()).columns.find(column => column.columnId === customColumn.columnId).kind === 'number', 'native conversion persisted')
    const converted = await get(), convertedCell = converted.cells.find(cell => cell.cellId === customCell.cellId)
    assert.equal(convertedCell.value.kind, 'empty')
    const target = {bookId, rowId:customCell.rowId, columnId:customColumn.columnId, cellId:customCell.cellId}
    const versions = await ev(target => window.videoTool.listStoryboardCellVersions(target), target)
    assert(versions.some(version => version.value?.kind === 'text' && version.value.text === stableText), 'Incompatible adopted value retained in version history')
    await click('.storyboard-header button[aria-label="撤销"],.storyboard-header button[aria-label="Undo"]')
    await wait(async () => (await get()).columns.find(column => column.columnId === customColumn.columnId).kind === 'text', 'conversion undo')
    assert.equal((await get()).cells.find(cell => cell.cellId === customCell.cellId).value.text, stableText)
    await click('.storyboard-header button[aria-label="重做"],.storyboard-header button[aria-label="Redo"]')
    await wait(async () => (await get()).columns.find(column => column.columnId === customColumn.columnId).kind === 'number', 'conversion redo')
    await click(header)
    await click('.storyboard-dialog footer button', '移除列|Remove column')
    await wait(async () => !(await get()).columns.some(column => column.columnId === customColumn.columnId), 'normal Main read hides deleted column')
    await wait(() => ev(() => /加列|Add column/.test(document.activeElement?.textContent || '')), 'deleted header focus fallback')
    await click('.storyboard-header button[aria-label="撤销"],.storyboard-header button[aria-label="Undo"]')
    await wait(async () => (await get()).columns.some(column => column.columnId === customColumn.columnId && !column.deletedAt), 'column delete undo restores original identity')
    assert((await get()).cells.some(cell => cell.cellId === customCell.cellId && cell.columnId === customColumn.columnId))
    const retained = await ev(target => window.videoTool.listStoryboardCellVersions(target), target)
    for (const version of versions) assert(retained.some(value => value.versionId === version.versionId), 'Retained version identity')
    await capture('native-column-conversion-history')
    return {evidence:'Native custom-column rename/type conversion/delete and undo/redo; exact column/cell and previous version IDs read from Main', columnId:customColumn.columnId, cellId:customCell.cellId}
  })

  await check('native-conflict-retains-overlay-and-blocks-navigation', async () => {
    const selector = addressSelector(originalCell.cellId) + ' textarea'
    const local = 'Reviewed local conflict edit', remote = 'Concurrent client committed edit'
    await click(selector)
    await ev(selector => document.querySelector(selector).dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true})), selector)
    result.uiActions.push({type:'synthetic-composition-boundary', state:'start', note:'Holds autosave only; not physical OS IME evidence'})
    await fill(selector, local)
    await delay(400)
    const before = await get(), current = before.cells.find(cell => cell.cellId === originalCell.cellId)
    assert.notEqual(current.value.text, local, 'Composition barrier must hold pending native text')
    await apply({kind:'setCellValue', cellId:current.cellId, value:{kind:'text', text:remote}}, {cells:[{cellId:current.cellId, expectedValueRevision:current.valueRevision}]})
    await delay(200)
    assert.equal(await ev(selector => document.querySelector(selector).value, selector), local, 'External refresh must preserve local overlay')
    await ev(selector => document.querySelector(selector).dispatchEvent(new CompositionEvent('compositionend', {bubbles:true})), selector)
    result.uiActions.push({type:'synthetic-composition-boundary', state:'end'})
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-error details'))), 'real Main revision conflict surfaced')
    assert.equal((await get()).cells.find(cell => cell.cellId === current.cellId).value.text, remote, 'Conflict must not overwrite current Main value')
    await click('.storyboard-header button[aria-label="返回分镜列表"],.storyboard-header button[aria-label="Back to storyboards"]')
    assert(await ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'Unresolved save cannot leave book')
    await click('.storyboard-error summary')
    const copy = await ev(() => document.querySelector('.storyboard-error textarea').value)
    const retained = JSON.parse(copy)
    assert(retained.pending.some(entry => entry.cellId === current.cellId && entry.value?.text === local))
    assert.equal(retained.uncertain.guard.cells[0].expectedValueRevision, current.valueRevision)
    await capture('retained-real-save-conflict')
    await click('.storyboard-error button', '核对后重新应用本地编辑|Reapply reviewed local edits')
    await wait(async () => (await get()).cells.find(cell => cell.cellId === current.cellId).value.text === local, 'explicit reviewed local reapply')
    await wait(() => ev(() => !document.querySelector('.storyboard-error')), 'conflict cleared')
    return {evidence:'Native edit held by labelled synthetic composition; second-client trusted IPC genuinely changes SQLite revision, native save conflicts, retained overlay/export, navigation barrier and reviewed reapply; no Main mocks', cellId:current.cellId}
  })

  await check('native-shot-preview-focus-and-dismissal', async () => {
    await click('.storyboard-row-heading button', '输入预览|Input preview')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-shot-preview[role="dialog"]'))), 'actual shot preview')
    assert(await ev(() => document.querySelector('.storyboard-shot-preview').contains(document.activeElement)))
    await key('Tab')
    assert(await ev(() => document.querySelector('.storyboard-shot-preview').contains(document.activeElement)))
    await key('Escape')
    await wait(() => ev(() => !document.querySelector('.storyboard-shot-preview')), 'preview dismissed')
    assert(await ev(() => Boolean(document.activeElement?.closest('.storyboard-row-heading'))))
    return {evidence:'Actual compiler preview displayed through native row action; native Tab/Escape and focus return without generation'}
  })
  // Do not let a horizontally scrolled custom column affect subsequent generation controls.
  await ev(() => { const grid = document.querySelector('.storyboard-grid'); grid.scrollLeft = 0 })
}

async function prepareViewPersistence(context) {
  const {ev, check, get, wait, click, bookId, capture} = context
  const {fill, focus, key, choose} = helpers(context)
  let expected
  await check('native-view-filter-hide-reorder-resize-save', async () => {
    const before = await get(), columns = before.columns.filter(column => !column.deletedAt)
    assert(columns.length > 2)
    const first = columns[0], hidden = columns.at(-1)
    const preferences = () => ev(request => window.videoTool.getStoryboardViewPreferences(request), {bookId, hostId:'storyboard-main'})
    await click('.storyboard-toolbar button', '^视图$|^View$')
    const widthSelector = '.storyboard-view-options input[type="range"][aria-label=' + JSON.stringify(first.title + '列宽') + '],.storyboard-view-options input[type="range"][aria-label=' + JSON.stringify(first.title + ' width') + ']'
    await focus(widthSelector)
    await key('Home')
    for (let step = 0; step < 8; step++) await key('Right')
    await wait(async () => (await preferences()).columns.find(column => column.columnId === first.columnId)?.width === 300, 'native width persisted')
    await click('.storyboard-view-options button[aria-label=' + JSON.stringify(first.title + '右移') + '],.storyboard-view-options button[aria-label=' + JSON.stringify(first.title + ' move right') + ']')
    await wait(async () => (await preferences()).columns[1]?.columnId === first.columnId, 'native order persisted')
    const hiddenIndex = await ev(title => [...document.querySelectorAll('.storyboard-view-options .storyboard-inline')].findIndex(row => row.querySelector('label')?.textContent.trim() === title), hidden.title)
    assert(hiddenIndex >= 0)
    await click('.storyboard-view-options .storyboard-inline:nth-of-type(' + (hiddenIndex + 1) + ') input[type="checkbox"]')
    await wait(async () => (await preferences()).columns.find(column => column.columnId === hidden.columnId)?.hidden === true, 'native hidden preference persisted')
    await choose('.storyboard-view-options > label:nth-of-type(1) select', 'compact')
    await choose('.storyboard-view-options > label:nth-of-type(2) select', 'shot_descending')
    await fill('.storyboard-toolbar > input', 'unmatched view filter 20261017')
    await wait(async () => (await preferences()).search === 'unmatched view filter 20261017', 'native filter persisted')
    expected = await preferences()
    assert.equal(expected.rowHeight, 'compact')
    assert.equal(expected.sort, 'shot_descending')
    assert.deepEqual(await get(), before, 'View changes cannot mutate semantic document')
    assert.equal(await ev(() => document.querySelectorAll('.storyboard-grid-row').length), 0)
    await click('.storyboard-toolbar button', '^视图$|^View$')
    await capture('persisted-view-before-restart')
    return {evidence:'Native width/column order/hide/filter/sort/height through current storyboard-main host; real Main read-back and unchanged semantic document', hiddenColumnId:hidden.columnId, width:300}
  })
  return expected
}

async function verifyRestartView(context) {
  const {ev, check, click, wait, expected, capture} = context
  await check('native-view-preferences-survive-restart', async () => {
    const saved = await ev(request => window.videoTool.getStoryboardViewPreferences(request), {bookId:expected.bookId, hostId:'storyboard-main'})
    assert.deepEqual(saved, expected.editorViewPreferences)
    // Imported copies may share the original title. Resolve the exact book ID via
    // the same durable catalog order, then verify its rendered projection before clicking.
    const page = await ev(() => window.videoTool.listStoryboardBooks({limit:100}))
    const index = page.items.findIndex(book => book.bookId === expected.bookId)
    assert(index >= 0)
    assert.deepEqual(await ev(() => [...document.querySelectorAll('.storyboard-book-open h2')].map(title => title.textContent)), page.items.map(book => book.title))
    await click('.storyboard-book:nth-child(' + (index + 1) + ') .storyboard-book-open')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'reopened original book')
    assert.equal(await ev(() => document.querySelector('.storyboard-toolbar > input').value), saved.search)
    assert.equal(await ev(() => document.querySelectorAll('.storyboard-grid-row').length), 0)
    const visible = saved.columns.filter(column => !column.hidden)
    assert.deepEqual(await ev(() => [...document.querySelectorAll('.storyboard-grid-header button[data-grid-address]')].map(button => button.dataset.gridAddress.slice(7))), visible.map(column => column.columnId))
    await click('.storyboard-toolbar button', '^视图$|^View$')
    assert.deepEqual(await ev(() => [...document.querySelectorAll('.storyboard-view-options > label select')].map(select => select.value)), [saved.rowHeight, saved.sort])
    const actualWidths = await ev(() => [...document.querySelectorAll('.storyboard-view-options input[type="range"]')].map(input => Number(input.value)))
    assert.deepEqual(actualWidths, saved.columns.map(column => column.width))
    await capture('restarted-view-preferences')
    return {evidence:'Same isolated profile restarted; real persisted host preferences match native UI search/hidden/order/width/height/sort', bookId:expected.bookId}
  })
  await check('native-catalog-recycle-cancel-and-restore', async () => {
    const {key} = helpers(context)
    await click('.storyboard-header button[aria-label="返回分镜列表"],.storyboard-header button[aria-label="Back to storyboards"]')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-books'))), 'catalog after view verification')
    const page = await ev(() => window.videoTool.listStoryboardBooks({limit:100}))
    const copies = page.items.filter(book => book.title === '隔离复制')
    assert.equal(copies.length, 1, 'Exact existing isolated copy')
    const copy = copies[0], before = await ev(id => window.videoTool.getStoryboardBook(id), copy.bookId)
    const recycle = '.storyboard-book button[aria-label="移入回收站 隔离复制"],.storyboard-book button[aria-label="Recycle 隔离复制"]'
    await click(recycle)
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-confirm[role="alertdialog"]'))), 'native recycle confirmation')
    assert(await ev(() => /取消|Cancel/.test(document.activeElement?.textContent || '')))
    await key('Escape')
    await wait(() => ev(() => !document.querySelector('.storyboard-confirm')), 'recycle Escape cancels')
    assert.deepEqual(await ev(id => window.videoTool.getStoryboardBook(id), copy.bookId), before)
    assert(await ev(() => /隔离复制/.test(document.activeElement?.getAttribute('aria-label') || '')))
    await click(recycle)
    await click('.storyboard-confirm button', '^移入回收站$|^Recycle$')
    await wait(async () => (await ev(() => window.videoTool.listStoryboardBooks({trash:true,limit:100}))).items.some(book => book.bookId === copy.bookId), 'native reversible recycle')
    await wait(() => ev(() => !document.querySelector('.storyboard-confirm')), 'settled recycle closes')
    await click('.storyboard-workspace > .storyboard-toolbar button', '^回收站$|^Recycle bin$')
    await click('.storyboard-book button[aria-label="恢复 隔离复制"],.storyboard-book button[aria-label="Restore 隔离复制"]')
    await wait(() => ev(() => Boolean(document.querySelector('.storyboard-confirm[role="alertdialog"]'))), 'native restore confirmation')
    await click('.storyboard-confirm button', '^恢复$|^Restore$')
    await wait(async () => (await ev(() => window.videoTool.listStoryboardBooks({limit:100}))).items.some(book => book.bookId === copy.bookId), 'native restore original book')
    const after = await ev(id => window.videoTool.getStoryboardBook(id), copy.bookId)
    assert.deepEqual(after.rows, before.rows)
    assert.deepEqual(after.columns, before.columns)
    assert.deepEqual(after.cells, before.cells)
    await wait(() => ev(() => !document.querySelector('.storyboard-confirm')), 'settled restore closes')
    await click('.storyboard-workspace > .storyboard-toolbar button', '^全部分镜本$|^All storyboards$')
    await capture('native-catalog-restored')
    return {evidence:'Native cancel/Escape does not mutate; explicit recycle and restore preserve exact book/row/column/cell identities in real Main', bookId:copy.bookId}
  })
}
module.exports = {runEditorCases, prepareViewPersistence, verifyRestartView}
