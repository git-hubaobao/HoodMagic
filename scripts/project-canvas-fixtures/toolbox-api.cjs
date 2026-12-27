'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')

// Keep the same window.videoTool.creative contract as shared/plugins/catalog.ts.
// Only read native objects as independent evidence; never fall back to native writes.
function toolbox(driver, report) {
  const plugin = input => driver.evaluate(async request => {
    const response = await window.videoTool.creative({ type: 'canvasPlugin', ...request })
    if (!response?.result || response.error) throw Error(`Missing toolbox ${request.action} receipt`)
    return response.result
  }, input)
  const list = () => plugin({ action: 'list' })
  const deny = async (label, input) => {
    report.stage = `reject: ${label}`
    // A driver/inspector failure is not a successful validation check.
    const code = await driver.evaluate(async request => {
      try { await window.videoTool.creative({ type: 'canvasPlugin', ...request }) }
      catch (error) {
        const prefix = 'hoodmagic_creative_error:'
        if (!error.message.startsWith(prefix)) throw error
        return JSON.parse(error.message.slice(prefix.length)).code
      }
      return null
    }, input)
    assert.ok(typeof code === 'string' && code, `Expected Main to reject ${label}`)
    report.rejections.push({ label, code })
  }
  const read = async doc => {
    const { pluginId, id, title, revision } = doc
    assert.deepEqual(await plugin({ action: 'read', pluginId, id }), doc)
    const native = await driver.evaluate(async (kind, id) => {
      const api = window.videoTool
      if (kind === 'storyboard') {
        const { book, rows } = await api.getStoryboardBook(id)
        if (rows.some(row => row.bookId !== book.bookId)) throw Error('Storyboard row owner mismatch')
        return { id: book.bookId, title: book.title, revision: book.revision, rowIds: rows.map(row => row.rowId) }
      }
      if (kind === 'editing') {
        const project = await api.getEditProject(id)
        return { id: project.id, title: project.name, revision: project.revision, sequenceId: project.sequence.id }
      }
      if (kind !== 'director' && kind !== 'animation') throw Error(`Unknown plugin ${kind}`)
      const item = kind === 'director' ? await api.getDirectorScene(id) : await api.animation.get(id)
      const elements = kind === 'director' ? item.content.objects : item.content.layers
      return { id: item.id, title: item.content.title, revision: item.revision,
        elements: elements.map(({ id, kind }) => ({ id, kind })) }
    }, pluginId, id)
    assert.deepEqual({ id: native.id, title: native.title, revision: native.revision }, { id, title, revision })
    if (pluginId === 'storyboard') assert.ok(native.rowIds.length && native.rowIds.every(Boolean))
    if (pluginId === 'editing') assert.ok(native.sequenceId)
    if (native.elements) {
      if (pluginId === 'director') assert.ok(native.elements.length)
      assert.ok(native.elements.every(item => item.id && item.kind))
      assert.equal(new Set(native.elements.map(item => item.id)).size, native.elements.length)
    }
    // The preview URL belongs to this profile, not the portable identity.
    return { pluginId, attachable: doc.attachable, ...native }
  }
  const create = async (pluginId, title) => {
    report.stage = `create/read: ${title}`
    const doc = await plugin({ action: 'create', pluginId, title, operationId: randomUUID() })
    assert.equal(doc.pluginId, pluginId)
    assert.equal(doc.title, title)
    assert.ok(typeof doc.id === 'string' && doc.id && Number.isSafeInteger(doc.revision) && doc.revision >= 0)
    assert.equal(typeof doc.attachable, 'boolean')
    assert.deepEqual((await list()).documents.filter(item => item.pluginId === pluginId && item.title === title), [doc])
    const native = await read(doc)
    if (pluginId === 'animation') assert.deepEqual(native.elements, [])
    return doc
  }
  const graph = board => driver.evaluate(async id => {
    const workflow = await window.videoTool.getWorkflowForCanvasItem(id)
    return { id: workflow.id, revision: workflow.revision, nodes: workflow.nodes.map(({ id, type, data }) => {
      if (type === 'storyboard_source') return { id, type, documentId: data.bookId }
      if (type === 'edit_sequence') return { id, type, documentId: data.editProjectId }
      if (type === 'animation_source' || type === 'director_scene') {
        return { id, type, documentId: data.documentId, sourceRevision: data.sourceRevision }
      }
      throw Error(`Unexpected toolbox node: ${type}`)
    }) }
  }, board.id)
  const attach = async (doc, board) => {
    report.stage = `attach ${doc.pluginId}: ${board.title}`
    const before = await graph(board)
    assert.equal(before.revision, board.revision)
    const receipt = await plugin({ action: 'attach', operationId: randomUUID(), pluginId: doc.pluginId, id: doc.id,
      boardId: board.id, expectedRevision: doc.revision, expectedGraphRevision: board.revision })
    const after = await graph(board)
    assert.equal(after.id, before.id)
    assert.equal(receipt.graphRevision, after.revision)
    assert.ok(after.revision > before.revision)
    assert.equal(after.nodes.length, before.nodes.length + 1)
    const node = after.nodes.find(n => n.id === receipt.nodeId)
    assert.ok(node && !before.nodes.some(n => n.id === node.id))
    assert.equal(node.documentId, doc.id)
    if (doc.pluginId === 'storyboard') {
      assert.equal(receipt.workspaceItemId, board.id)
      assert.equal(receipt.workflowId, after.id)
      assert.deepEqual(receipt.createdVideoNodeIds, [])
    }
    return { boardId: board.id, workflowId: after.id, nodeId: node.id }
  }
  return { list, create, read, deny, graph, attach }
}

module.exports = { toolbox }
