'use strict'

const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { NODE_COUNT } = require('../measure-creative-workbench.cjs')

const types = ['image_asset', 'video_generation', 'image_generation', 'prompt', 'text_generation']
const groups = 100
const sha = value => createHash('sha256').update(value).digest('hex')

// 25 columns × 20 rows. Each strip contains an original, two media drafts,
// an editable prompt and a long text document. No provider or generated result.
function workload(assets) {
  assert.equal(assets.length, groups)
  assert.equal(new Set(assets.map(a => a.assetId)).size, groups)
  const nodes = [], edges = []
  for (const [i, asset] of assets.entries()) {
    const text = `Scene ${i + 1}\n` + 'Camera tracks the river. Keep the same light and reflections across cuts. '.repeat(5).trim()
    const data = [asset,
      { label: `Motion ${i}`, prompt: text, modelConfigId: '', generationMode: 'reference', ratio: '16:9', resolution: '720p',
        duration: 5, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false },
      { label: `Still ${i}`, prompt: text, modelConfigId: '', providerProfileId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 },
      { label: `Brief ${i}`, text },
      { label: `Notes ${i}`, prompt: '', generationPrompt: '', providerId: '', model: '', documentText: text, maxTokens: 4096, temperature: 0.7 }]
    const ids = types.map((type, j) => {
      const id = `heavy-${i}-${j}`, n = nodes.length
      nodes.push({ id, type, position: { x: 120 + n % 25 * 420, y: 140 + Math.floor(n / 25) * 360 }, data: data[j] })
      return id
    })
    for (const j of [1, 2]) edges.push({ id: `ref-${i}-${j}`, sourceNodeId: ids[0], sourceHandle: 'image',
      targetNodeId: ids[j], targetHandle: 'referenceImages', order: 0,
      binding: { mode: 'asset', assetId: asset.assetId, sourceNodeId: ids[0] } })
    for (const j of [2, 4]) edges.push({ id: `text-${i}-${j}`, sourceNodeId: ids[3], sourceHandle: 'text',
      targetNodeId: ids[j], targetHandle: 'prompt', order: 0 })
  }
  assert.equal(nodes.length, NODE_COUNT)
  return [{ type: 'add_nodes', nodes }, { type: 'connect_edges', edges }]
}

// Executed in the isolated project renderer. Use the same local upload path as
// plan-book; create different image bytes so this isn't one hot thumbnail x100.
async function upload(start, count) {
  const images = []
  const canvas = document.createElement('canvas')
  canvas.width = 1280; canvas.height = 720
  const ctx = canvas.getContext('2d')
  for (let i = start; i < start + count; i++) {
    const sky = ctx.createLinearGradient(0, 0, 1280, 720)
    sky.addColorStop(0, `hsl(${i * 137},70%,42%)`)
    sky.addColorStop(1, `hsl(${i * 137 + 80},60%,15%)`)
    ctx.fillStyle = sky; ctx.fillRect(0, 0, 1280, 720)
    ctx.fillStyle = '#ffe4b1'; ctx.beginPath(); ctx.arc(160 + i * 9, 300, 100, 0, 2 * Math.PI); ctx.fill()
    ctx.fillStyle = '#1a2948'; ctx.fillRect(0, 390, 1280, 330)
    const bytes = await (await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))).arrayBuffer()
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
    const { asset } = await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image',
      name: `Plate ${i}`, fileName: `plate-${i}.png`, mimeType: 'image/png', bytes })
    images.push({ sha256, data: { assetId: asset.id, name: asset.name, assetUrl: asset.assetUrl, status: asset.status, namespace: 'hoodmagic' } })
  }
  return images
}

async function project(driver) {
  await driver.wait(() => driver.evaluate(() => !!window.videoTool?.projectFileWindow && !!document.querySelector('.creative-composer textarea')), 'project assistant', 45000)
  const snapshot = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
  assert.equal(snapshot.projects.length, 1)
  assert.equal(snapshot.sessions.length, 1)
  assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas'])
  assert.equal(snapshot.tasks[0].value.sessionId, snapshot.sessions[0].id)
  const ready = await driver.evaluate(async () => (await window.videoTool.listProviderRuntimeCatalog()).models.filter(m => m.readiness === 'ready').length)
  assert.equal(ready, 0, 'Expected an unconfigured offline profile')
  return { projectId: snapshot.projects[0].id, sessionId: snapshot.sessions[0].id, boardId: snapshot.tasks[0].value.workspaceItemId }
}

const graph = (driver, boardId) => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), boardId)

async function seed(driver, boardId) {
  const initial = await graph(driver, boardId)
  assert.equal(initial.nodes.length, 0)
  assert.equal(initial.edges.length, 0)
  const images = []
  for (let i = 0; i < groups; i += 5) images.push(...await driver.evaluate(upload, i, 5))
  const hashes = images.map(image => image.sha256)
  assert.equal(new Set(hashes).size, groups)
  const command = { commandId: randomUUID(), workflowId: initial.id, expectedGraphRevision: initial.revision,
    operations: workload(images.map(image => image.data)) }
  const response = await driver.evaluate(command => window.videoTool.applyCanvasCommand(command), command)
  if (!response.ok) throw Error(`Main rejected mixed fixture: ${JSON.stringify(response).slice(0, 1500)}`)
  assert.equal(response.result.nodeIdentityAssignments.length, NODE_COUNT)
  return { hashes, commandBytes: Buffer.byteLength(JSON.stringify(command)) }
}

// The portable project may rebind local material IDs. Check the exact native
// node IDs, content, positions and wiring independently of local path aliases.
function inspect(graph) {
  assert.equal(graph.nodes.length, NODE_COUNT)
  assert.equal(graph.edges.length, groups * 4)
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  assert.equal(nodes.size, NODE_COUNT)
  const counts = Object.fromEntries(types.map(type => [type, graph.nodes.filter(n => n.type === type).length]))
  for (const type of types) assert.equal(counts[type], groups, type)
  const originals = graph.nodes.filter(n => n.type === 'image_asset')
  assert.equal(new Set(originals.map(n => n.data.assetId)).size, groups)
  for (const { data } of originals) {
    assert.ok(data.assetId && !data.placeholder)
    assert.match(data.assetUrl, /^hoodmagic-(?:image|media|workbench):\/\//)
  }
  const bodies = graph.nodes.map(({ id, type, position, data }) => {
    const text = data.documentText ?? data.text ?? data.prompt
    if (type !== 'image_asset') assert.ok(text?.length > 300, `Empty draft: ${id}`)
    return [id, type, position.x, position.y, text]
  })
  const connected = new Set()
  const links = graph.edges.map(e => {
    const from = nodes.get(e.sourceNodeId), to = nodes.get(e.targetNodeId)
    connected.add(from.id); connected.add(to.id)
    if (from.type === 'image_asset') {
      assert.equal(e.binding?.mode, 'asset'); assert.equal(e.binding.assetId, from.data.assetId)
      assert.equal(e.binding.sourceNodeId, from.id)
    }
    return [e.id, from.id, e.sourceHandle, to.id, e.targetHandle, e.order]
  })
  assert.equal(connected.size, NODE_COUNT)
  return { workflowId: graph.id, counts, edges: links.length, digest: sha(JSON.stringify([bodies.sort(), links.sort()])) }
}

module.exports = { groups, types, workload, project, seed, graph, inspect }
