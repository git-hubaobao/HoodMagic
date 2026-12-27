'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { root, launch, fileHash, applicationRoot } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const run = fs.mkdtempSync(path.join(root, 'tmp/storyboard-core-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output, { recursive: true })
console.log(output)
const report = { status: 'Failed', checks: [], main: fileHash(path.join(applicationRoot, 'out/main/index.js')),
  renderer: fileHash(path.join(applicationRoot, 'out/renderer/index.html')) }
const setup = { run, output, report }
const picture = path.join(run, 'fixture.png')
fs.copyFileSync(path.join(applicationRoot, 'build/icon.png'), picture)
let saved

async function seed(driver) {
  await driver.main(file => {
    const { dialog } = globalThis.__mediaInAppAudit.electron
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, picture)
  saved = await driver.evaluate(async () => {
    const api = window.videoTool, id = () => crypto.randomUUID()
    const created = await api.createStoryboardBook({ commandId: id(), title: '海边' })
    const bookId = created.book.bookId
    const read = () => api.getStoryboardBook(bookId)
    const apply = async (operation, guard) => {
      const command = { bookId, clientId: 'core-audit', commandId: id(), operation, guard }
      await api.applyStoryboardCommand(command)
      await api.applyStoryboardCommand(command)
      return read()
    }
    const three = await apply({ kind: 'insertRows', count: 2 }, { structureRevision: created.book.structureRevision })
    const visual = three.columns.find(c => c.binding.role === 'storyboard_visual')
    const cells = three.rows.map(row => three.cells.find(c => c.rowId === row.rowId && c.columnId === visual.columnId))
    await apply({ kind: 'batchSetValues', values: cells.map((cell, i) => ({
      cellId: cell.cellId, value: { kind: 'text', text: ['清晨的海岸', '潮水漫过礁石', '日光落上帆船'][i] },
    })) }, { cells: cells.map(cell => ({ cellId: cell.cellId, expectedValueRevision: cell.valueRevision })) })
    const columnId = three.columns.find(c => c.binding.role === 'reference_image').columnId
    const rowId = three.rows[0].rowId
    const image = three.cells.find(c => c.columnId === columnId && c.rowId === rowId)
    const target = { bookId, columnId, rowId, cellId: image.cellId }
    await api.importStoryboardCellMedia({ commandId: id(), target, role: 'reference_image', expectedValueRevision: image.valueRevision })
    await api.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main', preferences: {
      columns: three.columns.map(c => ({ columnId: c.columnId, width: c === visual ? 280 : 160, hidden: false })),
      rowHeight: 'compact', rowHeights: { [rowId]: 144 }, sort: 'manual', search: '',
    } })
    return { bookId, rowId, target, visual: visual.columnId, initial: created.rows.map(row => row.shotNumber),
      columns: created.columns.map(c => c.title), rowIds: three.rows.map(row => row.rowId) }
  })
  assert.deepEqual(saved.initial, ['01'])
  assert.equal(saved.rowIds.length, 3)
  assert.equal(saved.columns.length, 17)
  report.checks.push('17 columns, 01, three shots, repeated command receipts')
}

async function reopen(driver) {
  const state = await driver.evaluate(async ({ bookId, rowId, target, visual }) => {
    const api = window.videoTool
    const doc = await api.getStoryboardBook(bookId)
    const preferences = await api.getStoryboardViewPreferences({ bookId, hostId: 'storyboard-main' })
    return { titles: doc.columns.map(c => c.title), height: preferences.rowHeights?.[rowId],
      body: doc.rows.map(row => doc.cells.find(c => c.columnId === visual && c.rowId === row.rowId).value.text),
      media: (await api.getStoryboardCellPreviews(target)).map(p => p.source.availability) }
  }, saved)
  assert.deepEqual(state.titles, saved.columns)
  assert.deepEqual(state.body, ['清晨的海岸', '潮水漫过礁石', '日光落上帆船'])
  assert.equal(state.height, 144)
  assert.deepEqual(state.media, ['available'])
  report.checks.push('cold restart, text, layout and adopted image')
  await driver.surface(1280, 820)
  await driver.click('.nav-button', ['工具箱'])
  await driver.click('[data-return="dir:storyboard"]')
  await driver.click('.storyboard-book-open')
  await driver.wait(() => driver.find('.storyboard-sheet'), 'open sheet')
  await driver.paint()
  await driver.capture('sheet')
  const canvas = await driver.evaluate(async ({ bookId, rowIds }) => {
    const api = window.videoTool, id = () => crypto.randomUUID()
    await api.createWorkspaceItem({ kind: 'canvas', title: '海面' })
    const item = (await api.getSessionState()).workspaceItems.find(w => w.kind === 'canvas' && w.title === '海面')
    const read = () => api.getWorkflowForCanvasItem(item.id)
    const create = async (withVideo) => {
      const request = { commandId: id(), workspaceItemId: item.id, bookId, expectedGraphRevision: (await read()).revision,
        ...(withVideo ? { createVideoNodes: true, rowIds: rowIds.slice(0, 2) } : {}) }
      const receipt = await api.addStoryboardToCanvas(request)
      const replay = await api.addStoryboardToCanvas(request)
      if (receipt.nodeId !== replay.nodeId) throw Error('Repeated source')
      return receipt
    }
    const first = await create(false), second = await create(true)
    const graph = await read()
    return { counts: [first.createdVideoNodeIds.length, second.createdVideoNodeIds.length],
      sources: graph.nodes.filter(n => n.type === 'storyboard_source').length,
      bindings: graph.edges.filter(e => e.sourceNodeId === second.nodeId).map(e => e.binding.rowId),
      jobs: (await api.listStoryboardBookGenerations({ bookId })).length }
  }, saved)
  assert.deepEqual(canvas, { counts: [0, 2], sources: 2, bindings: saved.rowIds.slice(0, 2), jobs: 0 })
  report.checks.push('source only, selected two shots, idempotent node receipts, no generation')
}
async function audit() {
  await launch(setup, 'audit', null, seed)
  report.firstLaunch = report.audit
  await launch(setup, 'audit', null, reopen, { restartPreferences: true })
  report.status = 'Passed'
}
audit().catch(e => {
  report.error = String(e.stack || e)
  console.error(e)
  process.exitCode = 1
}).finally(() => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2)))
