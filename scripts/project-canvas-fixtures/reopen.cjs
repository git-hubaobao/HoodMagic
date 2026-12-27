'use strict'
const assert = require('node:assert/strict')
const { wait } = require('../media-in-app-editing/electron-driver.cjs')

async function save(driver, projectId) {
  const receipt = await driver.evaluate(async projectId => (await window.videoTool.creative({
    type: 'saveProjectFile', projectId, operationId: crypto.randomUUID(),
  })).result, projectId)
  assert.equal(receipt.projectId, projectId)
  assert.equal(receipt.taskCount, 1)
  assert.ok(receipt.originalCount >= 2, `Missing originals: ${JSON.stringify(receipt)}`)
  return receipt
}

async function original(driver, url) {
  assert.match(url, /^hoodmagic-(?:image|media|workbench):\/\//)
  return driver.main(async url => {
    const { net } = globalThis.__mediaInAppAudit.electron
    const response = await net.fetch(url, { redirect: 'error', cache: 'no-store' })
    if (!response.ok) throw Error(`Local media protocol: ${response.status}`)
    const bytes = await response.arrayBuffer()
    const sha256 = process.getBuiltinModule('node:crypto').createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
    return { sha256, size: bytes.byteLength, mime: response.headers.get('content-type') }
  }, url)
}

async function reopen(driver, report, passed, phase) {
  const persisted = phase === 'persistence'
  const evidence = persisted ? report.persistence : report
  report.stage = `${phase}: clean profile open`
  await wait(() => driver.evaluate(() => window.videoTool?.projectFileWindow && !!document.querySelector('.creative-intent-tools')), 'offline assistant')
  const { scope } = report
  const snapshot = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
  assert.deepEqual(snapshot.projects.map(p => p.id), [scope.projectId])
  assert.deepEqual(snapshot.sessions.map(s => s.id), [scope.sessionId])
  assert.deepEqual(snapshot.tasks.map(t => [t.value.taskKind, t.value.workspaceItemId, t.value.sessionId]), [['canvas', scope.boardId, scope.sessionId]])
  const configured = await driver.evaluate(async () => (await window.videoTool.listProviderRuntimeCatalog()).models.filter(m => m.readiness === 'ready').length)
  assert.equal(configured, 0)
  passed('Single-file cold open with original project, session and board; no ready models')
  const list = () => driver.evaluate(async scope => (await window.videoTool.creative({ ...scope, type: 'canvasIntent', action: 'list' })).result.receipts, scope)
  const receipts = await list()
  assert.equal(receipts.length, 2)
  evidence.restored = {}
  for (const kind of ['image', 'video']) {
    report.stage = `${phase}: restored ${kind} card`
    const item = receipts.find(r => r.kind === kind)
    assert.equal(item?.state, 'succeeded'); assert.equal(item.fingerprint, undefined)
    assert.equal(item.nodeId, report[kind].nodeId); assert.equal(item.workflowId, report.workflowId)
    assert.equal(item.prompt, report[kind].prompt)
    assert.deepEqual(item.sourceNodeIds, kind === 'image' ? [] : [report.image.nodeId])
    assert.equal(item.outputRefs.length, 1); assert.equal(item.outputRefs[0].runId, item.runId)
    const output = item.outputRefs[0]
    const proof = await original(driver, output.previewUrl)
    evidence.restored[kind] = { nodeId: item.nodeId, runId: item.runId, artifactId: output.artifactId, ...proof }
    assert.equal(proof.sha256, report[kind].sha256)
    assert.ok(proof.size > 0)
    await wait(() => driver.evaluate(item => {
      const card = [...document.querySelectorAll('[data-canvas-intent]')].find(el => el.dataset.canvasIntent === item.operationId && el.dataset.runId === item.runId && el.dataset.nodeId === item.nodeId)
      const media = card?.querySelector(item.kind === 'image' ? 'img' : 'video')
      media?.scrollIntoView({ block: 'nearest' })
      return !!media && !card.querySelector('[data-confirm-intent]') && card.textContent.includes(item.prompt) &&
        (item.kind === 'image' ? media.naturalWidth > 0 : media.videoWidth > 0)
    }, item), `decoded imported ${kind} card`)
    await driver.capture(`${phase}-${kind}`)
    passed(`Restored ${kind} history card decoded, original matches SHA-256`)
  }
  report.stage = `${phase}: restored graph`
  const read = () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), scope.boardId)
  const before = await read()
  assert.equal(before.id, report.workflowId); assert.equal(before.nodes.length, 2)
  const edge = before.edges.find(e => e.sourceNodeId === report.image.nodeId && e.targetNodeId === report.video.nodeId)
  // CanvasProjectCollector turns a pinned local run into an immutable portable
  // snapshot/output pair. Resolve that pair, not the source machine's run ID.
  assert.equal(edge?.targetHandle, 'referenceImages'); assert.equal(edge.binding.mode, 'imported')
  assert.equal(edge.binding.sourceNodeId, report.image.nodeId)
  const { snapshotId, outputId } = edge.binding
  const reference = await driver.evaluate(async (id, ref) => {
    const api = window.videoTool
    const snapshot = (await api.listImportedCanvasResults(id)).find(item => item.id === ref.snapshotId)
    return { source: snapshot?.sourceNodeId, preview: await api.previewImportedCanvasResult(id, ref) }
  }, before.id, { snapshotId, outputId })
  assert.equal(reference.source, report.image.nodeId)
  assert.equal(reference.preview.availability, 'available'); assert.equal(reference.preview.mediaKind, 'image')
  assert.deepEqual(reference.preview.reference, { snapshotId, outputId })
  evidence.reference = await original(driver, reference.preview.mediaUrl)
  assert.equal(evidence.reference.sha256, report.image.sha256)
  passed('Imported video reference resolves to the exact original image')
  const video = before.nodes.find(n => n.id === report.video.nodeId)
  assert.equal(video.type, 'video_generation')
  if (persisted) {
    evidence.prompt = video.data.prompt
    assert.equal(evidence.prompt, report.edit.prompt)
    assert.notEqual(evidence.prompt, report.video.prompt)
    passed('Edited node persisted in another fresh profile; history retains original generation prompts')
    return
  }
  assert.equal(video.data.prompt, report.video.prompt)
  report.stage = 'edit restored video'
  const prompt = 'offline manual revision'
  const result = await driver.evaluate(async (before, video, prompt) => {
    const response = await window.videoTool.applyCanvasCommand({ workflowId: before.id, expectedGraphRevision: before.revision,
      commandId: crypto.randomUUID(), operations: [{ type: 'replace_nodes', nodes: [{ ...video, data: { ...video.data, prompt } }] }] })
    return response.ok ? { ok: true } : response
  }, { id: before.id, revision: before.revision }, video, prompt)
  assert.equal(result.ok, true, JSON.stringify(result))
  const after = await read()
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.nodes.find(node => node.id === video.id)?.data.prompt, prompt)
  assert.deepEqual(after.edges, before.edges)
  assert.deepEqual(await list(), receipts, 'Editing a node must not rewrite history')
  report.edit = { before: before.revision, after: after.revision, prompt }
  passed('Restored video editable via Canvas command; imported reference and receipts preserved')
  report.stage = 'offline resave'
  report.resaved = await save(driver, scope.projectId)
  passed('Edited project saved without provider configuration')
}
module.exports = { reopen, save }
