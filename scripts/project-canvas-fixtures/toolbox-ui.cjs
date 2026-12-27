'use strict'
const assert = require('node:assert/strict')

const sources = {
  animation: { type: 'animation_source', title: '双板共用动画', field: '.animation-header input.animation-title',
    add: '.animation-layer-panel button', labels: ['形状 +', 'Shape +'], kind: 'shape', save: '.animation-header button' },
  director: { type: 'director_scene', title: '双板共用场景', field: '.director-title-field input',
    add: '.director-palette button', labels: ['方体', 'Box'], kind: 'box', save: '.director-header-tools button' },
}

const openToolbox = driver => driver.click('.nav-button', ['工具箱', 'Toolbox'])
const nodeSelector = link => `.canvas-workbench[data-workspace-id="${link.boardId}"][data-workflow-id="${link.workflowId}"] ` +
  `.react-flow__node[data-id="${link.nodeId}"]`

// Do not use driver.find (scrollIntoView) to prove automatic location. The action
// has to be hit-testable on the specified, selected node before any interaction.
async function checkNode(driver, link, doc, located) {
  return driver.wait(() => driver.evaluate((selector, doc, located, linkRevision) => {
    const node = document.querySelector(selector)
    const card = node?.querySelector('.canvas-plugin-source')
    const button = card?.querySelector('button:enabled')
    if (!button || card.querySelector('strong')?.textContent !== doc.title ||
      !['当前版本 ', 'Current revision '].some(prefix => card.querySelector('small')?.textContent === prefix + doc.revision)) return false
    const updated = /挂入后原作已更新|Updated since attachment/.test(card.textContent)
    if (updated !== (doc.revision > linkRevision)) return false
    const rect = button.getBoundingClientRect()
    const visible = button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    const selected = node.classList.contains('selected') && card.dataset.selected === 'true'
    if (!visible || (located && !selected)) return false
    const image = card.querySelector('img')
    if (image && !image.naturalWidth) return false
    return { selected, visible, updated, revision: doc.revision, outline: getComputedStyle(card).outline,
      ...(image ? { previewWidth: image.naturalWidth } : {}) }
  }, nodeSelector(link), { title: doc.title, revision: doc.revision }, located, link.sourceRevision), `${doc.pluginId}: ${located ? 'selected visible' : 'updated'} original ${link.nodeId}`)
}

async function attachFromToolbox(driver, api, report, doc, board) {
  report.stage = `${doc.pluginId}: choose board and attach via toolbox UI`
  const before = await api.graph(board)
  assert.equal(before.revision, board.revision)
  await openToolbox(driver)
  await driver.click('.toolbox-list button', [`添加到画板: ${doc.title}`, `Add to board: ${doc.title}`])
  await driver.click('.toolbox-target .select-menu-button')
  await driver.click(`.select-menu-option[data-value="${board.id}"]`, [board.title])
  await driver.wait(() => driver.evaluate(id => {
    const select = document.querySelector('.toolbox-target .select-menu-button')
    return select?.dataset.value === id && select.getAttribute('aria-expanded') === 'false' && document.activeElement === select
  }, board.id), 'board selection closes and returns focus')
  assert.deepEqual(await api.graph(board), before, 'Choosing a board must not mutate its graph')
  await driver.click('.toolbox-target .primary-button', ['确认添加', 'Confirm addition'])
  const after = await driver.wait(async () => {
    const graph = await api.graph(board)
    return graph.revision > before.revision && graph
  }, `UI attachment on ${board.id}`)
  assert.equal(after.id, before.id)
  assert.equal(after.nodes.length, before.nodes.length + 1)
  const added = after.nodes.filter(item => !before.nodes.some(node => node.id === item.id))
  assert.equal(added.length, 1)
  const [node] = added
  assert.equal(node.type, sources[doc.pluginId].type)
  assert.equal(node.documentId, doc.id)
  assert.equal(node.sourceRevision, doc.revision)
  const link = { boardId: board.id, workflowId: after.id, nodeId: node.id, type: node.type,
    documentId: node.documentId, sourceRevision: node.sourceRevision }
  report.stage = `${doc.pluginId}: automatic node location`
  await checkNode(driver, link, doc, true)
  await driver.capture(`${doc.pluginId}-located`)
  report.source.locations.push({ ...link, ...await checkNode(driver, link, doc, true) })
  report.checks.push(`${doc.pluginId}: toolbox attached and located the selected, visible original on the chosen board`)
  return link
}

// Use native input for both entry points and the actual edit. Only read the
// bridge to verify that a new element was saved on the same native document.
async function editOriginal(driver, api, report, doc, link) {
  const spec = sources[doc.pluginId]
  const before = await api.read(doc)
  const phase = link ? 'source' : 'restored'
  report.stage = `${phase} ${doc.pluginId}: open original from ${link ? 'source node' : 'toolbox'}`
  if (link) await driver.click(`${nodeSelector(link)} .canvas-plugin-source button`, ['编辑原作', 'Edit original'])
  else {
    await openToolbox(driver)
    await driver.click('.toolbox-list button', [`打开原作: ${doc.title}`, `Open original: ${doc.title}`])
  }
  await driver.wait(() => driver.evaluate((field, title) => document.querySelector(field)?.value === title,
    spec.field, doc.title), `editor for ${doc.title}`)
  report.stage = `${phase} ${doc.pluginId}: add ${spec.kind} and save original`
  await driver.click(spec.add, spec.labels)
  await driver.click(spec.save, ['保存', 'Save'])
  const original = item => item.pluginId === doc.pluginId && item.id === doc.id
  await driver.wait(async () => (await api.list()).documents.find(original)?.revision > doc.revision, 'native revision advanced')
  await driver.capture(`${phase}-${doc.pluginId}-edited`)
  // Leave the editor before asking Main for a portable checkpoint (no live editor lease).
  if (doc.pluginId === 'animation') await driver.click('.animation-header button', ['返回来源', 'Back to source'])
  else await driver.click('.director-editor-header .director-back')
  await driver.wait(() => driver.evaluate(field => !document.querySelector(field), spec.field), 'editor closed')
  // Director may commit its preview separately. Verify the final revision after both saves settle.
  const saved = (await api.list()).documents.find(original)
  assert.ok(saved && saved.revision > doc.revision)
  assert.equal(saved.title, doc.title)
  const after = await api.read(saved)
  if (link) await checkNode(driver, link, saved, true)
  else await driver.wait(() => driver.evaluate(key => document.activeElement?.dataset.return === key,
    JSON.stringify([doc.pluginId, doc.id])), 'focus returned to the original toolbox row')
  assert.equal(after.elements.length, before.elements.length + 1)
  assert.deepEqual(after.elements.slice(0, -1), before.elements)
  assert.equal(after.elements.at(-1).kind, spec.kind)
  report.checks.push(`${phase} ${doc.pluginId}: original ${doc.id} r${doc.revision} → r${saved.revision}, added ${spec.kind} via UI`)
  return saved
}

async function inspectRestoredBoard(driver, report, links, documents) {
  report.stage = 'restored: updated originals on the other board'
  await driver.click('.nav-button', ['画板', 'Canvas'])
  const boardId = links[0].boardId
  await driver.click(`[data-workspace-item-id="${boardId}"]`)
  await driver.click(`.canvas-workbench[data-workspace-id="${boardId}"] .react-flow__controls-fitview`)
  for (const link of links) {
    const doc = documents.find(item => item.id === link.documentId)
    report.restored.cards.push({ ...link, ...await checkNode(driver, link, doc, false) })
  }
  await driver.capture('restored-board')
  report.checks.push('cold open: other board resolves current revisions and marks originals updated since attachment')
}

async function withDiagnostics(driver, report, action) {
  try { return await action() }
  catch (error) {
    report.ui = await driver.evaluate(() => ({
      alerts: [...document.querySelectorAll('[role="alert"]')].map(el => el.textContent.slice(0, 250)),
      board: { ...document.querySelector('.canvas-workbench')?.dataset },
      nodes: [...document.querySelectorAll('.react-flow__node')].map(node => ({ id: node.dataset.id,
        selected: node.classList.contains('selected'), text: node.textContent.slice(0, 160), rect: node.getBoundingClientRect().toJSON() })),
    })).catch(() => null)
    await driver.capture('failure').catch(() => {})
    throw error
  }
}

module.exports = { sources, attachFromToolbox, editOriginal, inspectRestoredBoard, withDiagnostics }
