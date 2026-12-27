'use strict'
// Run after compiling video-tool: node scripts/verify-project-toolbox.cjs [--animation]
// No build, picker automation, provider fixtures, user-selected paths or user profile.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')
const { sources, attachFromToolbox, editOriginal, inspectRestoredBoard, withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')

const args = process.argv.slice(2)
assert.ok(!args.length || (args.length === 1 && args[0] === '--animation'), 'Expected no arguments or --animation')
const sourcePlugins = args.length ? ['animation'] : ['animation', 'director']
const tmp = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(tmp, { recursive: true })
const run = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'toolbox-')))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'check compiled application', realAPI: 'Unrun', checks: [], rejections: [], skipped: [] }
const context = { run, output, report }
const title = '工具箱联验'
const plugins = ['storyboard', 'editing', ...sourcePlugins]
report.plugins = plugins
if (args.length) report.skipped.push('director: outside --animation scope')
const sortedIds = entries => entries.map(item => item.id).sort()

async function standalone(driver) {
  const api = toolbox(driver, report)
  report.stage = 'standalone: catalog'
  const initial = await api.list()
  assert.equal(initial.project, undefined)
  for (const id of plugins) assert.ok(initial.available.includes(id), `Standalone plugin unavailable: ${id}`)
  const docs = []
  for (const id of plugins) {
    docs.push(await api.create(id, `独立-${id}`))
    report.checks.push(`standalone ${id}: create, list, read and native document`)
  }
  const before = await api.list()
  assert.equal(before.documents.length, initial.documents.length + docs.length)
  const valid = { action: 'create', pluginId: 'storyboard', title: '不可写入', operationId: randomUUID() }
  await api.deny('unknown plugin', { ...valid, pluginId: 'unregistered' })
  await api.deny('blank title', { ...valid, title: '  ' })
  await api.deny('invalid operation ID', { ...valid, operationId: 'bad/id' })
  await api.deny('caller-supplied project', { ...valid, projectId: 'foreign' })
  await api.deny('wrong document kind', { action: 'read', pluginId: 'editing', id: docs[0].id })
  assert.deepEqual(await api.list(), before, 'Invalid requests changed the toolbox')
  report.checks.push('invalid arguments rejected without changes')
  report.standalone.documents = docs
}

// Check actual native node references, not just document titles or attach receipts.
// Graph revisions are local; portable identities must survive a file-only move.
async function inspectProject(api, expected) {
  const catalog = await api.list()
  assert.deepEqual(catalog.project, expected.project)
  assert.deepEqual(sortedIds(catalog.boards), expected.boardIds)
  assert.deepEqual(sortedIds(catalog.documents), sortedIds(expected.documents))
  const documents = []
  for (const original of expected.documents) {
    const doc = catalog.documents.find(item => item.pluginId === original.pluginId && item.id === original.id)
    assert.ok(doc, `Missing original ${original.pluginId}`)
    assert.equal(doc.title, original.title)
    if (sources[doc.pluginId]) {
      assert.equal(doc.revision, original.revision)
      assert.equal(doc.attachable, true)
    }
    documents.push(await api.read(doc))
  }
  const links = []
  for (const boardId of expected.boardIds) {
    const board = catalog.boards.find(item => item.id === boardId)
    const graph = await api.graph(board)
    assert.equal(board.revision, graph.revision)
    const targets = expected.links.filter(link => link.boardId === boardId)
    assert.equal(graph.nodes.length, targets.length, `Unexpected nodes on ${boardId}`)
    for (const link of targets) {
      assert.equal(graph.id, link.workflowId)
      const node = graph.nodes.find(item => item.id === link.nodeId)
      assert.ok(node, `Missing attached node ${link.nodeId}`)
      assert.equal(node.type, link.type)
      assert.equal(node.documentId, link.documentId)
      assert.equal(node.sourceRevision, link.sourceRevision)
      links.push({ boardId, workflowId: graph.id, nodeId: node.id, type: node.type, documentId: node.documentId,
        ...(link.sourceRevision !== undefined ? { sourceRevision: node.sourceRevision } : {}) })
    }
  }
  return { project: catalog.project, documents, links }
}

async function source(driver, file) {
  const api = toolbox(driver, report)
  report.stage = 'project: catalog'
  const initial = await api.list()
  assert.ok(initial.project?.id)
  assert.equal(initial.project.title, title)
  assert.equal(initial.boards.length, 1)
  assert.deepEqual(initial.documents, [])
  report.source.available = initial.available
  const missing = plugins.filter(id => !initial.available.includes(id))
  if (missing.length) {
    report.status = 'Blocked'
    throw Error(`Project toolbox unavailable: ${missing.join(', ')}. No fallback writes attempted.`)
  }
  await api.deny('standalone book outside the project', { action: 'read', pluginId: 'storyboard', id: report.standalone.documents[0].id })
  const book = await api.create('storyboard', '双板共用分镜')
  assert.equal(book.attachable, true)
  report.stage = 'project: second board'
  await driver.evaluate(async () => { await window.videoTool.createWorkspaceItem({ kind: 'canvas', title: '第二画板' }) })
  const { boards } = await api.list()
  assert.equal(boards.length, 2)
  assert.equal(new Set(sortedIds(boards)).size, 2)
  assert.ok(boards.some(board => board.id === initial.boards[0].id))
  const expected = { project: initial.project, boardIds: sortedIds(boards), documents: [book], links: [] }
  const target = boards[0]
  const before = await api.graph(target)
  const attach = { action: 'attach', pluginId: 'storyboard', id: book.id, boardId: target.id,
    expectedRevision: book.revision, expectedGraphRevision: target.revision }
  await api.deny('wrong book revision', { ...attach, expectedRevision: book.revision + 1, operationId: randomUUID() })
  await api.deny('wrong graph revision', { ...attach, expectedGraphRevision: target.revision + 1, operationId: randomUUID() })
  await api.deny('unknown board', { ...attach, boardId: randomUUID(), operationId: randomUUID() })
  assert.deepEqual(await api.graph(target), before, 'Rejected attachment mutated the graph')
  for (const board of boards) {
    expected.links.push({ ...await api.attach(book, board), type: 'storyboard_source', documentId: book.id })
  }
  assert.notEqual(expected.links[0].workflowId, expected.links[1].workflowId)
  report.checks.push('project storyboard: wrong scope and revisions rejected; one book attached to two distinct boards')

  // Project write capability and attachment capability are separate gates.
  const edit = await api.create('editing', '工程剪辑')
  expected.documents.push(edit)
  report.checks.push('project editing: create and read')
  assert.equal(edit.attachable, true)
  const editBoard = (await api.list()).boards.find(item => item.id === target.id)
  expected.links.push({ ...await api.attach(edit, editBoard), type: 'edit_sequence', documentId: edit.id })
  report.checks.push('project editing: node references the existing editProjectId')

  report.source.locations = []
  expected.otherBoardLinks = []
  for (const pluginId of sourcePlugins) {
    const spec = sources[pluginId]
    const doc = await api.create(pluginId, spec.title)
    assert.equal(doc.attachable, true)
    const current = (await api.list()).boards
    const first = current.find(board => board.id === initial.boards[0].id)
    const second = current.find(board => board.id !== first.id)
    const link = { ...await api.attach(doc, first), type: spec.type, documentId: doc.id, sourceRevision: doc.revision }
    const located = await attachFromToolbox(driver, api, report, doc, second)
    assert.notEqual(link.workflowId, located.workflowId)
    assert.notEqual(link.boardId, located.boardId)
    expected.links.push(link, located)
    expected.otherBoardLinks.push(link)
    const saved = await editOriginal(driver, api, report, doc, located)
    expected.documents.push(saved)
    const beforeStale = await api.graph(first)
    await api.deny(`stale ${pluginId} after UI edit`, { action: 'attach', pluginId, id: doc.id, boardId: first.id,
      expectedRevision: doc.revision, expectedGraphRevision: beforeStale.revision, operationId: randomUUID() })
    assert.deepEqual(await api.graph(first), beforeStale, `Stale ${pluginId} attachment changed the graph`)
  }
  report.stage = 'project: verify links and checkpoint'
  report.source.evidence = await inspectProject(api, expected)
  report.checkpoint = await checkpoint(driver, file, initial.project.id)
  return expected
}

async function checkpoint(driver, file, projectId) {
  const previous = fileHash(file)
  const operationId = randomUUID()
  const receipt = await driver.evaluate(async request => (await window.videoTool.creative(request)).result,
    { type: 'saveProjectFile', projectId, operationId })
  assert.equal(receipt.operationId, operationId)
  assert.equal(receipt.projectId, projectId)
  assert.equal(receipt.taskCount, 2)
  const sha256 = fileHash(file)
  assert.notEqual(sha256, previous)
  report.checks.push('two-board project saved through saveProjectFile')
  return { ...receipt, sha256 }
}

function transfer(file, checkpoint, folder) {
  report.stage = 'copy only the checkpoint'
  const directory = path.join(run, folder)
  fs.mkdirSync(directory)
  const moved = path.join(directory, '迁入.hoodcreative')
  fs.copyFileSync(file, moved, fs.constants.COPYFILE_EXCL)
  assert.deepEqual(fs.readdirSync(directory), [path.basename(moved)])
  assert.equal(fileHash(moved), checkpoint.sha256)
  return moved
}

async function verify() {
  const main = path.join(applicationRoot, 'out/main/index.js')
  report.build = fileHash(main)
  await launch(context, 'standalone', null, standalone)
  const file = path.join(run, 'source.hoodcreative')
  let expected
  await launch(context, 'source', { file, createTitle: title }, driver => withDiagnostics(driver, report, async () => {
    expected = await source(driver, file)
  }))
  const moved = transfer(file, report.checkpoint, 'transfer')
  await launch(context, 'restored', { file: moved }, driver => withDiagnostics(driver, report, async () => {
    report.stage = 'clean profile: read original documents and both graphs'
    const api = toolbox(driver, report)
    report.restored.evidence = await inspectProject(api, expected)
    assert.deepEqual(report.restored.evidence, report.source.evidence)
    report.checks.push('file-only migration: same project, boards, node IDs, bookId and row IDs',
      'file-only migration: same edit project and sequence',
      'file-only migration: native element IDs and both data.documentId / sourceRevision references preserved per source')
    report.restored.cards = []
    await inspectRestoredBoard(driver, report, expected.otherBoardLinks, expected.documents)
    for (const pluginId of sourcePlugins) {
      const index = expected.documents.findIndex(doc => doc.pluginId === pluginId)
      expected.documents[index] = await editOriginal(driver, api, report, expected.documents[index])
    }
    report.stage = 'restored: verify continued edits and checkpoint'
    report.restored.edited = await inspectProject(api, expected)
    report.resaved = await checkpoint(driver, moved, expected.project.id)
  }))
  const final = transfer(moved, report.resaved, 'second-transfer')
  await launch(context, 'reopened', { file: final }, async driver => {
    report.stage = 'second clean profile: verify continued edits and both graphs'
    report.reopened.evidence = await inspectProject(toolbox(driver, report), expected)
    assert.deepEqual(report.reopened.evidence, report.restored.edited)
    report.checks.push('second file-only migration preserves continued edits, original IDs and graph references')
  })
  assert.equal(fileHash(main), report.build, 'Compiled application changed during audit')
  report.stage = 'complete'
  report.status = 'Passed'
}

verify().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  const evidence = path.join(output, 'toolbox.json')
  fs.writeFileSync(evidence, JSON.stringify(report, null, 2))
  console.log(evidence, report.status, report.stage, report.checks, report.skipped, report.error ?? '')
})
