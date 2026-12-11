'use strict'

// Scripted local MODEL choices; every operation is executed by the official
// runtime through production Main. Assertions read public native host APIs.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const digest = value => createHash('sha256').update(value).digest('hex')
const read = (t, name, ...args) => t.s.page.evaluate(({ name, args }) => window.videoTool[name](...args), { name, args })
async function probeOriginal(t, url) {
  assert.match(url, /^(hoodmagic-(image|media|workbench):|file:)/u)
  const fact = await t.s.app.evaluate(async ({ net }, url) => {
    const response = await net.fetch(url)
    if (!response.ok) throw Error('original_read:' + response.status)
    const bytes = await response.arrayBuffer(), hash = await crypto.subtle.digest('SHA-256', bytes)
    return { sizeBytes: bytes.byteLength, sha256: [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join(''), mimeType: response.headers.get('content-type') }
  }, url)
  assert(fact.sizeBytes > 0); return { url, ...fact }
}
async function proveArtifact(t, artifact, run) {
  assert.equal(run.status, 'succeeded'); assert.equal(artifact.availability, 'available'); assert.equal(artifact.runId, run.id); assert(run.artifactIds.includes(artifact.id))
  const fact = artifact.locator.kind === 'inline_text' ? { sizeBytes: Buffer.byteLength(artifact.locator.text), sha256: digest(artifact.locator.text), kind: 'inline_text' } : await probeOriginal(t, artifact.locator.url)
  assert(fact.sizeBytes > 0)
  if (/^sha256:[a-f0-9]{64}$/u.test(artifact.contentIdentity)) assert.equal(fact.sha256, artifact.contentIdentity.slice(7))
  return { artifactId: artifact.id, runId: run.id, mediaKind: run.mediaKind, owner: run.owner, ...fact }
}
async function canvas(t) {
  return t.check('E04-native-canvas-four-media-and-readable-originals', async () => {
    const before = await t.s.snapshot(), ids = new Set(before.tasks.map(v => v.id))
    const result = await sendAssistantUxScenario(t, 'UX_CANVAS 分别制作文本、图片、视频和音频。', { timeout: 240000 })
    const task = result.state.tasks.find(v => !ids.has(v.id) && v.value.taskKind === 'canvas'); assert(task)
    const graph = await read(t, 'getWorkflowForCanvasItem', task.value.workspaceItemId), generation = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: graph.id })
    const originals = []
    for (const kind of ['text', 'image', 'video', 'audio']) {
      const node = graph.nodes.find(n => n.data.label === 'UX ' + kind); assert(node)
      const run = generation.runs.find(r => r.nodeId === node.id && r.status === 'succeeded'); assert(run); assert.equal(run.owner.kind, 'canvas'); assert.equal(run.owner.workspaceItemId, task.value.workspaceItemId)
      for (const artifact of generation.artifacts.filter(a => run.artifactIds.includes(a.id))) originals.push(await proveArtifact(t, artifact, run))
    }
    assert.deepEqual([...new Set(originals.map(v => v.mediaKind))].sort(), ['audio', 'image', 'text', 'video'])
    await t.capture('05-native-canvas-completed')
    t.report.canvas = { workspaceItemId: task.value.workspaceItemId, workflowId: graph.id }
    return { ...t.report.canvas, originals }
  })
}
async function reference(t) {
  return t.check('D01-E03-explicit-file-reference-and-image-to-image', async () => {
    const before = await t.s.snapshot(), missing = await sendAssistantUxScenario(t, 'UX_REFERENCE_MISSING 创建图生图画板，但暂未提供参考图。')
    assert.match(missing.answer.text, /参考图/u); assert.equal(missing.state.tasks.length, before.tasks.length)
    const priorRefs = (await t.api({ type: 'inputReferences', projectId: t.report.identity.projectId })).result
    const priorKeys = new Set(priorRefs.filter(r => r.kind === 'library_entry').map(r => r.id + ':' + r.placementId))
    await t.s.app.evaluate(({ dialog }, file) => { const prior = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = prior; return { canceled: false, filePaths: [file] } } }, t.media.references[0].file)
    await t.s.click(t.s.page.getByRole('button', { name: /^(添加|Add)$/u, exact: true }), 'add explicit native file')
    await t.s.click(t.s.page.getByRole('menuitem', { name: /^(添加本地文件|Add local files)$/u, exact: true }), 'choose actual fixture original in native dialog')
    await waitFor(() => t.s.page.locator('.creative-context-chips').count(), 'actual imported reference tag')
    const refs = (await t.api({ type: 'inputReferences', projectId: t.report.identity.projectId })).result
    const original = refs.find(r => r.kind === 'library_entry' && !priorKeys.has(r.id + ':' + r.placementId)); assert(original, 'Use the actual newly imported Library identity, independent of its display title')
    t.configure({ sourceImage: { entryId: original.id, placementId: original.placementId, expectedEntryRevision: original.revision, expectedPlacementRevision: original.placementRevision } })
    const result = await sendAssistantUxScenario(t, 'UX_REFERENCE 使用本次附件作为参考图，建立图生图画板并生成图片。', { timeout: 240000 })
    const ids = new Set(before.tasks.map(v => v.id)), task = result.state.tasks.find(v => !ids.has(v.id) && v.value.taskKind === 'canvas'); assert(task)
    const graph = await read(t, 'getWorkflowForCanvasItem', task.value.workspaceItemId), generation = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId: graph.id }), node = graph.nodes.find(n => n.data.label === 'UX 图生图'), run = generation.runs.find(r => r.nodeId === node.id && r.status === 'succeeded'); assert(run)
    assert(graph.edges.some(e => e.targetNodeId === node.id && e.targetHandle === 'referenceImages'))
    const originals = []
    for (const artifact of generation.artifacts.filter(a => run.artifactIds.includes(a.id))) originals.push(await proveArtifact(t, artifact, run))
    const still = await read(t, 'previewWorkbenchLibrary', original.id, original.placementId); assert(still.mediaUrl)
    await t.capture('05b-real-reference-image-to-image'); return { original, taskId: task.value.workspaceItemId, workflowId: graph.id, runId: run.id, originals, missingReferenceCreatedNoTask: true }
  })
}
async function chat(t) {
  return t.check('E05-independent-native-chat-four-media', async () => {
    const ids = new Set((await t.s.snapshot()).tasks.map(v => v.id))
    const result = await sendAssistantUxScenario(t, 'CREATIVE_CASE2 UX_NATIVE_CHAT 独立聊天完成四种媒体。', { timeout: 240000 })
    const task = result.state.tasks.find(v => !ids.has(v.id) && v.value.taskKind === 'chat'); assert(task)
    const workspaceItemId = task.value.workspaceItemId, messages = await read(t, 'listChatTextMessages', { workspaceItemId, limit: 100 }), text = await read(t, 'listChatTextGenerations', { workspaceItemId }), audio = await read(t, 'listChatAudioMessages', { workspaceItemId, limit: 100 })
    assert(messages.items.length >= 2); assert.equal(text.length, 1); assert.equal(text[0].run.owner.kind, 'chat'); assert.equal(text[0].run.graphSnapshot, undefined)
    const originals = []
    for (const artifact of text[0].artifacts) originals.push(await proveArtifact(t, artifact, text[0].run))
    assert.equal(audio.items.length, 1)
    const ar = audio.items[0].generation.runs.find(r => r.status === 'succeeded'); assert(ar)
    for (const artifact of audio.items[0].generation.artifacts.filter(a => a.runId === ar.id)) originals.push(await proveArtifact(t, artifact, ar))
    const images = (await read(t, 'listImageTasks')).filter(v => v.request.origin.kind === 'chat' && v.request.origin.workspaceItemId === workspaceItemId)
    assert.equal(images.length, 1); assert.equal(images[0].status, 'succeeded')
    for (const artifact of await read(t, 'listImageArtifacts', { taskId: images[0].id })) originals.push({ mediaKind: 'image', taskId: images[0].id, ...await probeOriginal(t, artifact.fileUrl) })
    const videos = (await read(t, 'listVideoTasks')).filter(v => v.conversationId === workspaceItemId); assert.equal(videos.length, 1); assert.equal(videos[0].status, 'succeeded')
    originals.push({ mediaKind: 'video', taskId: videos[0].id, ...await probeOriginal(t, videos[0].localFileUrl) })
    assert.deepEqual([...new Set(originals.map(v => v.mediaKind))].sort(), ['audio', 'image', 'text', 'video'])
    t.report.chat = { workspaceItemId, textMessageId: messages.items.find(m => m.text.includes('可以人工编辑'))?.id }
    await t.capture('06-native-chat-completed'); return { ...t.report.chat, originals, independentOfCanvas: true }
  })
}
async function storyboard(t) {
  return t.check('E06-six-native-storyboard-rows-image-and-audio', async () => {
    const result = await sendAssistantUxScenario(t, 'UX_STORYBOARD 创建六镜分镜，生成首镜图片和音频。', { timeout: 240000 })
    const link = result.state.links.find(l => ['storyboard', 'storyboard_book'].includes(l.value.objectKind) && t.ux.trace.some(v => v.tool === 'storyboard_create' && (v.result?.book?.bookId === l.value.objectId)))
    assert(link); const bookId = link.value.objectId, book = await read(t, 'getStoryboardBook', bookId), rows = book.rows.filter(r => !r.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
    assert.equal(rows.length, 6)
    const views = await read(t, 'listStoryboardBookGenerations', { bookId }), originals = []
    for (const kind of ['image', 'audio']) {
      const column = book.columns.find(c => c.kind === kind && !c.deletedAt), cell = book.cells.find(c => c.rowId === rows[0].rowId && c.columnId === column.columnId)
      assert(cell); const view = views.find(v => v.target.cellId === cell.cellId && v.state === 'succeeded'); assert(view)
      const versions = await read(t, 'listStoryboardCellVersions', { bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
      const version = versions.find(v => v.sourceRunId === view.runId && v.mediaSource?.availability === 'available'); assert(version)
      assert(cell.value.slots.some(slot => slot.selectedVersionId === version.versionId), 'The actual row/cell must adopt its generated version')
      originals.push({ cellId: cell.cellId, runId: view.runId, versionId: version.versionId, mediaKind: kind, ...await probeOriginal(t, version.mediaSource.previewUrl) })
    }
    t.report.storyboard = { bookId, rowIds: rows.map(r => r.rowId) }; await t.capture('07-native-storyboard-completed'); return { ...t.report.storyboard, originals }
  })
}
async function director(t) {
  return t.check('E07-native-director-create-edit-render-original', async () => {
    await sendAssistantUxScenario(t, 'UX_DIRECTOR 创建导演场景，调整对象并渲染机位。', { timeout: 240000 })
    const made = t.ux.trace.find(v => v.tool === 'director_create'), sceneId = made.result.id, scene = await read(t, 'getDirectorScene', sceneId)
    assert(scene.revision > made.result.revision); assert(scene.content.objects.some(o => o.name === 'UX 产品展示台'))
    const exports = await read(t, 'listDirectorExports', sceneId), completed = exports.find(e => e.state === 'completed'); assert(completed)
    const library = await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100 }), item = library.items.find(i => i.entry.source.kind === 'director_export' && i.entry.source.exportId === completed.id); assert(item)
    const preview = await read(t, 'previewWorkbenchLibrary', item.entry.id, item.placement.id), original = await probeOriginal(t, preview.mediaUrl)
    t.report.director = { sceneId, exportId: completed.id }; await t.capture('08-native-director-completed'); return { ...t.report.director, original }
  })
}
async function animation(t) {
  return t.check('E08-native-animation-audio-render-adopt', async () => {
    // Animation imports managed originals, not an arbitrary generated artifact
    // locator. Use the actual local WAV selected by this native picker.
    const operationId = require('node:crypto').randomUUID()
    await t.s.app.evaluate(({ dialog }, file) => { const prior = dialog.showOpenDialog; dialog.showOpenDialog = async () => { dialog.showOpenDialog = prior; return { canceled: false, filePaths: [file] } } }, t.media.media.audio.file)
    const accepted = await read(t, 'importWorkbenchLibrary', { operationId, target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } }); assert(accepted)
    const batch = await waitFor(async () => (await read(t, 'listWorkbenchImports')).find(b => b.id === accepted.id && b.state !== 'running'), 'registered managed animation audio')
    assert.equal(batch.state, 'completed')
    const library = await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, category: 'audio', limit: 100 }), item = library.items.find(i => i.entry.id === batch.items[0].entryId && i.placement.id === batch.items[0].placementId); assert(item, 'Use the exact native import receipt, not a title or generated artifact')
    t.configure({ animationAudio: { entryId: item.entry.id, placementId: item.placement.id, expectedEntryRevision: item.entry.revision, expectedPlacementRevision: item.placement.revision } })
    const priorAnimationIds = new Set(t.ux.trace.filter(v => v.tool === 'animation_create').map(v => v.result.id))
    await sendAssistantUxScenario(t, 'UX_ANIMATION 制作含真实音轨的片头，预览并渲染采用到画板。 ' + operationId, { timeout: 300000 })
    const made = t.ux.trace.find(v => v.tool === 'animation_create' && !priorAnimationIds.has(v.result.id)), animationId = made.result.id
    const doc = await t.s.page.evaluate(id => window.videoTool.animation.get(id), animationId), renders = await t.s.page.evaluate(id => window.videoTool.animation.renders(id), animationId), render = renders.find(r => r.state === 'succeeded' && r.format === 'mp4')
    assert(doc.content.audio.length > 0); assert(render); assert(render.snapshot.audio.length > 0)
    const placement = (await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100 })).items.find(i => i.entry.id === render.entryId); assert(placement)
    const preview = await read(t, 'previewWorkbenchLibrary', placement.entry.id, placement.placement.id), original = await probeOriginal(t, preview.mediaUrl)
    const adopted = t.ux.trace.find(v => v.tool === 'animation_adopt'); assert(adopted)
    t.report.animation = { animationId, renderId: render.id, sourceRevision: render.sourceRevision, audioTracks: render.snapshot.audio.length, adopted: adopted.result }; await t.capture('09-native-animation-completed'); return { ...t.report.animation, original }
  })
}
module.exports = { canvas, reference, chat, storyboard, director, animation, probeOriginal, proveArtifact, read }
