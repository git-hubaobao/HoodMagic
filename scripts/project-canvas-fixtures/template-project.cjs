'use strict'
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const path = require('node:path')
const { createRequire } = require('node:module')
const { buffer } = require('node:stream/consumers')
const { applicationRoot, fileHash } = require('./toolbox-electron.cjs')
const { checkPrivacy, checkExamples } = require('./template-examples.cjs')
const { toolbox } = require('./toolbox-api.cjs')
const yauzl = createRequire(path.join(applicationRoot, 'package.json'))('yauzl')

const title = 'studio layout'
const brief = 'Synthetic template brief'
const privateDraft = `source-only-${randomUUID()}`
const nodes = { storyboard: 'storyboard_source', editing: 'edit_sequence', animation: 'animation_source', director: 'director_scene' }
const snapshot = driver => driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
const sorted = items => items.sort((a, b) => a.id.localeCompare(b.id))

async function updateProject(driver, changes) {
  const [project] = (await snapshot(driver)).projects
  await driver.evaluate(async req => { await window.videoTool.creative(req) }, { type: 'updateProject',
    operationId: randomUUID(), projectId: project.id, expectedRevision: project.revision, ...changes })
}

async function seed(driver, report) {
  const api = toolbox(driver, report)
  assert.deepEqual((await api.list()).documents, [])
  await driver.evaluate(async () => { await window.videoTool.createWorkspaceItem({ kind: 'canvas', title: '第二画板' }) })
  for (const pluginId of Object.keys(nodes)) {
    const doc = await api.create(pluginId, `合成-${pluginId}`)
    const { boards } = await api.list()
    for (const board of pluginId === 'editing' ? boards.slice(0, 1) : boards) await api.attach(doc, board)
  }
  await updateProject(driver, { brief })
  const [session] = (await snapshot(driver)).sessions
  await driver.evaluate(async req => { await window.videoTool.creative(req) }, { type: 'saveSessionDraft',
    operationId: randomUUID(), sessionId: session.id, expectedRevision: session.revision, draft: privateDraft })
}

async function inspect(driver, report, { source = false, edit } = {}) {
  const api = toolbox(driver, report)
  const { project, boards, documents } = await api.list()
  const data = await snapshot(driver)
  assert.deepEqual(data.projects.map(p => p.id), [project.id])
  assert.equal(data.projects[0].value.brief, edit?.brief ?? brief)
  assert.equal(project.title, source ? '模板源工程' : edit?.title ?? title)
  assert.deepEqual(data.sessions.map(s => s.value.draft), [source ? privateDraft : ''])
  assert.deepEqual(data.sessions[0].value.messages, [])
  assert.equal(boards.length, 2)
  assert.equal(data.tasks.length, 2)
  assert.equal(documents.length, 4)
  const graphs = [], originals = []
  for (const board of boards) {
    const graph = await api.graph(board)
    assert.equal(graph.nodes.length, new Set(graph.nodes.map(n => n.id)).size)
    graphs.push({ id: board.id, workflowId: graph.id, nodes: sorted(graph.nodes) })
  }
  assert.notEqual(graphs[0].workflowId, graphs[1].workflowId)
  assert.deepEqual(graphs.map(g => g.nodes.length).sort(), [3, 4])
  for (const [pluginId, type] of Object.entries(nodes)) {
    const doc = documents.find(d => d.pluginId === pluginId)
    assert.equal(doc?.title, `合成-${pluginId}`)
    originals.push(await api.read(doc))
    for (const graph of graphs) {
      const refs = graph.nodes.filter(n => n.type === type)
      if (pluginId === 'editing' && graph.nodes.length === 3) assert.deepEqual(refs, [])
      else {
        assert.deepEqual(refs.map(n => n.documentId), [doc.id])
        if (pluginId === 'animation' || pluginId === 'director') assert.equal(refs[0].sourceRevision, doc.revision)
      }
    }
  }
  return { projectId: project.id, title: project.title, brief: data.projects[0].value.brief, sessionId: data.sessions[0].id,
    taskIds: data.tasks.map(t => t.id).sort(), graphs: sorted(graphs), originals }
}

async function checkpoint(driver, file, projectId) {
  const before = fileHash(file), operationId = randomUUID()
  const receipt = await driver.evaluate(async request => (await window.videoTool.creative(request)).result,
    { type: 'saveProjectFile', projectId, operationId })
  assert.equal(receipt.operationId, operationId)
  assert.equal(receipt.projectId, projectId)
  assert.equal(receipt.taskCount, 2)
  const sha256 = fileHash(file)
  assert.notEqual(sha256, before)
  return { ...receipt, sha256 }
}

// Independent read-only inspection of what was actually published, not a library
// listing or a cache. No archive entry is extracted to the filesystem.
async function archive(file, template, samples = []) {
  const prefix = template ? 'project/' : ''
  const zip = await yauzl.openPromise(file)
  const files = new Map(), blobs = new Map()
  for await (const entry of zip.eachEntry()) {
    const name = entry.fileName
    assert.ok(!files.has(name))
    const image = samples.length && name.startsWith(prefix) && /^blobs\/[a-f0-9]{64}\.png$/.test(name.slice(prefix.length))
    assert.ok(image || name.endsWith('.json'), `Unexpected ZIP member: ${name}`)
    const bytes = await buffer(await zip.openReadStreamPromise(entry))
    if (template) assert.ok(!bytes.includes(privateDraft), `Private draft in ${name}`)
    if (samples.length) checkPrivacy(bytes)
    if (image) blobs.set(name.slice(prefix.length), bytes)
    files.set(name, { value: image ? null : JSON.parse(bytes.toString('utf8')), sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  const manifest = files.get(`${prefix}manifest.json`)
  const payload = files.get(`${prefix}project.json`).value
  const { projectId, fileId, packageId, generation, version, format } = manifest.value
  assert.equal(format, 'hoodmagic-creative')
  assert.equal(version, 2)
  assert.equal(payload.project.sourceId, projectId)
  assert.equal(files.size, manifest.value.files.length + (template ? 2 : 1))
  for (const item of manifest.value.files) assert.equal(files.get(prefix + item.path)?.sha256, item.sha256, item.path)
  assert.ok(projectId && fileId && packageId)
  if (template) {
    const meta = files.get('manifest.json')
    assert.equal(meta.value.format, 'hoodmagic-template')
    assert.equal(meta.value.version, 1)
    assert.equal(meta.sha256, template.id)
    assert.equal(meta.value.project, manifest.sha256)
    assert.deepEqual(meta.value.missing, template.missing)
    assert.equal(payload.project.brief, brief)
    assert.equal(payload.project.title, template.title)
    assert.equal(template.examples ?? 0, samples.length)
    assert.deepEqual(payload.sessions.map(s => s.value.draft), [''])
    assert.deepEqual(payload.sessions[0].value.messages, [])
    assert.deepEqual(payload.workHistory, [])
  }
  const examples = samples.length ? await checkExamples(payload, blobs, samples) : []
  if (!samples.length) {
    const empty = { entries: [], placements: [], folders: [] }
    // Private checkpoints also serialize empty board library views. Templates never do.
    assert.deepEqual(payload.library, !template && generation > 1 ? { ...empty, views: [] } : empty)
    assert.deepEqual(payload.originals, [])
  }
  return { sha256: fileHash(file), entries: files.size, examples, projectId, fileId, packageId, generation }
}

function distinct(projects) {
  const ids = projects.flatMap(p => [p.projectId, p.sessionId, ...p.taskIds, ...p.graphs.flatMap(g => [g.id, g.workflowId]),
    ...p.originals.flatMap(doc => [doc.id, ...(doc.rowIds ?? [])])])
  assert.ok(ids.every(Boolean))
  assert.equal(new Set(ids).size, ids.length, 'Shared project, session, task, board, workflow or original identity')
}

module.exports = { title, brief, seed, inspect, updateProject, checkpoint, archive, distinct }
