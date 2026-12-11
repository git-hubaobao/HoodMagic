'use strict'

// Reuses the caller's unique packaged App. Only model decisions are scripted:
// actual native UI saves and official-runtime tools perform every business write.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash, randomUUID } = require('node:crypto')
const { sendAssistantUxScenario } = require('./creative-assistant-ux-packaged-acceptance.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { read, probeOriginal, proveArtifact } = require('./creative-assistant-ux-native-hosts.cjs')
const hash = value => createHash('sha256').update(value).digest('hex')
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const value = receipt => receipt.result ?? receipt
function checked(name, receipt) {
  assert(receipt && !receipt.error && !receipt.isError && !receipt.result?.error && !['failed', 'outcome_unknown', 'submission_unknown', 'reconciliation_required'].includes(receipt.phase ?? receipt.state), 'Actual tool rejected: ' + name + ':' + JSON.stringify(receipt))
  assert(receipt.operationId || receipt.phase || receipt.state || receipt.snapshot || receipt.result, 'Missing actual tool receipt: ' + name)
  return receipt
}
function* action(name, args) { return checked(name, (yield [{ name, args }])?.[0]) }
function* nativeRead(name, args) { return value(yield* action(name, args)) }

function* canvasFollowup(target, proof) {
  yield* action('project_context', {})
  const current = yield* nativeRead('canvas_read', { workflowId: target.workflowId })
  const node = current.nodes.find(item => item.id === target.nodeId)
  assert.equal(current.revision, target.human.revision); assert.equal(node?.data.documentText, target.humanText)
  const continuedText = node.data.documentText + '\n\n助手按已保存人工正文续写：保持真实产品表达。 ' + target.token
  const receipt = yield* action('canvas_apply', { workflowId: current.id, expectedGraphRevision: current.revision, operations: [{ type: 'edit_text_document', nodeId: node.id, documentText: continuedText }] })
  const continued = yield* nativeRead('canvas_read', { workflowId: current.id })
  assert.equal(continued.nodes.find(item => item.id === node.id)?.data.documentText, continuedText)
  assert.equal(continued.revision, current.revision + 1)
  // Readable native undo/redo proves that the human version is retained by Main,
  // instead of treating a saved screenshot or a client-side copy as history.
  const undoneReceipt = yield* action('canvas_undo', { workflowId: current.id, expectedGraphRevision: continued.revision, sourceOperationId: receipt.operationId })
  const undone = yield* nativeRead('canvas_read', { workflowId: current.id })
  assert.equal(undone.nodes.find(item => item.id === node.id)?.data.documentText, target.humanText)
  assert.equal(undone.revision, continued.revision + 1)
  yield* action('canvas_redo', { workflowId: current.id, expectedGraphRevision: undone.revision, sourceOperationId: undoneReceipt.operationId })
  const redone = yield* nativeRead('canvas_read', { workflowId: current.id })
  assert.equal(redone.nodes.find(item => item.id === node.id)?.data.documentText, continuedText)
  assert.equal(redone.revision, undone.revision + 1)
  Object.assign(proof, { actualReadRevision: current.revision, continuedRevision: continued.revision, undoRevision: undone.revision, finalRevision: redone.revision, appliedOperationId: receipt.operationId, undoOperationId: undoneReceipt.operationId, continuedTextSha256: hash(continuedText), humanVersionRestoredThroughNativeUndo: true, continuedVersionRestoredThroughNativeRedo: true })
}
function* storyboardFollowup(target, proof) {
  yield* action('project_context', {})
  const current = yield* nativeRead('storyboard_read', { bookId: target.bookId }), cell = current.cells.find(item => item.cellId === target.cellId)
  assert.equal(cell?.valueRevision, target.human.valueRevision); assert.equal(cell.value.text, target.humanText)
  const text = cell.value.text + '\n助手按人工镜头续改：在此表达后增加细节停留。 ' + target.token
  yield* action('storyboard_apply', { bookId: target.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { ...cell.value, text } } })
  const continued = yield* nativeRead('storyboard_read', { bookId: target.bookId }), saved = continued.cells.find(item => item.cellId === target.cellId)
  assert.equal(saved.valueRevision, cell.valueRevision + 1); assert.equal(saved.value.text, text)
  Object.assign(proof, { actualReadValueRevision: cell.valueRevision, continuedValueRevision: saved.valueRevision, continuedTextSha256: hash(text) })
}
function* directorFollowup(target, proof) {
  yield* action('project_context', {})
  const current = yield* nativeRead('director_read', { sceneId: target.sceneId }), object = current.content.objects.find(item => item.id === target.objectId)
  assert.equal(current.revision, target.human.revision); assert.equal(current.content.title, target.human.content.title); assert.equal(object?.name, target.humanName)
  const patch = { name: object.name + ' · 助手续改 ' + target.token, color: object.color.toLowerCase() === '#ffb45b' ? '#59a9ff' : '#ffb45b' }
  yield* action('director_edit', { sceneId: current.id, expectedRevision: current.revision, edits: [{ type: 'change_object', objectId: object.id, patch }] })
  const continued = yield* nativeRead('director_read', { sceneId: current.id }), expected = structuredClone(current.content)
  Object.assign(expected.objects.find(item => item.id === object.id), patch)
  assert.equal(continued.revision, current.revision + 1); assert.deepEqual(continued.content, expected)
  Object.assign(proof, { actualReadRevision: current.revision, continuedRevision: continued.revision, humanTitlePreserved: true, continuedObjectName: patch.name, continuedObjectColor: patch.color })
}

async function run(t) {
  assert(t?.s?.page && t?.s?.app && t?.ux?.selectCalls && t?.check && t.report?.identity)
  assert(t.report.canvas?.workflowId && t.report.storyboard?.bookId && t.report.director?.sceneId, 'Finish the actual Canvas, Storyboard and Director native-host scenarios first.')
  const { creativeScenarioReplies } = await import(pathToFileURL(path.join(__dirname, 'creative-harness-e2e-scenario.mjs')).href)
  const p = t.s.page, identity = { ...t.report.identity }, token = randomUUID().slice(0, 8), originalSelector = t.ux.selectCalls
  const originalSelection = await p.evaluate(() => ({ projectId: sessionStorage.getItem('creative-project'), sessionId: sessionStorage.getItem('creative-session') }))
  let activeIdentity = { ...identity }
  const states = new Map(), targets = {}, failures = []
  if (t.report.hostContinuation) (t.report.hostContinuationAttempts ??= []).push(t.report.hostContinuation)
  const facts = t.report.hostContinuation = { status: 'Unrun', startedAt: new Date().toISOString(), token, identity, trace: [], hosts: {}, businessPublicApiWrites: 0,
    hostSessions: {}, originalSelection,
    boundary: 'Caller actual packaged Windows App, production Main/preload/SQLite, real UI human saves and official OpenCode runtime. Each host uses a distinct actual UI-created session, and unknown earlier turns are neither retried nor released. Temporary local model-decision router only for these three unique markers; no replacement Main, paid provider or OAuth calls.' }
  const stageReady = () => p.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
  const click = (locator, label) => t.s.click(locator, 'host continuation: ' + label)
  const showTree = async () => {
    const row = p.locator(`.creative-tree [data-project-id="${identity.projectId}"]`)
    if (!await row.isVisible()) await click(p.locator('.creative-tree-toggle'), 'show exact project tree')
    await row.waitFor({ state: 'visible' }); return row
  }
  const assistant = async (scope = activeIdentity) => {
    await click(button(p.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u), 'return to actual assistant')
    await stageReady(); await click(await showTree(), 'select original project'); await showTree()
    await click(p.locator(`.creative-tree [data-session-id="${scope.sessionId}"]`), 'select exact continuation session ' + scope.sessionId)
    await p.getByTestId('creative-composer').waitFor({ state: 'visible' })
    await waitFor(async () => await p.getByTestId('creative-assistant').getAttribute('data-session-id') === scope.sessionId, 'exact selected continuation session')
    assert.equal((await t.s.snapshot()).sessions.find(item => item.id === scope.sessionId)?.projectId, scope.projectId)
  }
  const createHostSession = async host => {
    // Creating the next session is an explicit visible human action. It never
    // sends, resumes, reconciles or releases the previous session's turn.
    await assistant(identity)
    const before = new Set((await t.s.snapshot()).sessions.map(item => item.id))
    await click(button(p.locator('.creative-header'), /^(新会话|New chat)$/u), 'new isolated ' + host + ' continuation session')
    const created = await waitFor(async () => (await t.s.snapshot()).sessions.find(item => item.projectId === identity.projectId && item.value.role === 'primary' && !before.has(item.id)), 'actual newly created ' + host + ' session')
    assert.notEqual(created.id, identity.sessionId)
    assert(!Object.values(facts.hostSessions).some(item => item.sessionId === created.id), 'Every host must use its own fresh session.')
    activeIdentity = { projectId: identity.projectId, sessionId: created.id }
    t.report.identity = { ...activeIdentity }
    facts.hostSessions[host] = { ...activeIdentity, initialRevision: created.revision, createdVia: 'actual header New chat UI' }
    t.save(); await assistant(activeIdentity)
  }
  const openNative = async (kind, id) => {
    await assistant(); await showTree()
    const attribute = kind === 'canvas' ? 'data-workspace-id' : 'data-object-id', entry = p.locator(`.creative-tree button[${attribute}="${id}"]`)
    assert.equal(await entry.count(), 1, 'Use the exact native object identity in this project.')
    await click(entry, 'open native ' + kind + ' ' + id); await stageReady()
  }
  const runtime = async host => {
    await assistant()
    const result = await sendAssistantUxScenario(t, 'UXH_' + host.toUpperCase() + '_CONTINUE_' + token + ' 从人工已保存的原生对象重新读取最新版本并继续修改。', { timeout: 180000 })
    const state = states.get(host); assert(state?.done && !state.failure, state?.failure ?? 'Missing completed runtime context: ' + host)
    return result
  }
  const check = async (host, id, execute) => { try { await t.check(id, async () => { await createHostSession(host); return execute() }) } catch (error) { failures.push(error); await t.capture(id + '-failure').catch(() => {}) } }
  const canvasOriginals = async workflowId => {
    const generation = await read(t, 'getWorkflowRuntimeSnapshot', { workflowId }), originals = []
    for (const run of generation.runs.filter(item => item.status === 'succeeded')) for (const artifact of generation.artifacts.filter(item => run.artifactIds.includes(item.id))) originals.push(await proveArtifact(t, artifact, run))
    assert.deepEqual([...new Set(originals.map(item => item.mediaKind))].sort(), ['audio', 'image', 'text', 'video'])
    return { runIds: generation.runs.map(item => item.id).sort(), originals }
  }
  const storyboardOriginals = async book => {
    const media = []
    for (const column of book.columns.filter(item => !item.deletedAt && ['image', 'audio', 'video'].includes(item.kind))) for (const cell of book.cells.filter(item => item.columnId === column.columnId)) {
      if (!cell.value?.slots?.length) continue
      const versions = await read(t, 'listStoryboardCellVersions', { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
      for (const slot of cell.value.slots) {
        const version = versions.find(item => item.versionId === slot.selectedVersionId); assert(version?.mediaSource?.previewUrl)
        media.push({ cellId: cell.cellId, slotId: slot.slotId, versionId: version.versionId, mediaKind: version.mediaSource.mediaKind, ...await probeOriginal(t, version.mediaSource.previewUrl) })
      }
    }
    assert(media.some(item => item.mediaKind === 'image') && media.some(item => item.mediaKind === 'audio'))
    return media
  }
  t.ux.selectCalls = async request => {
    const host = ['canvas', 'storyboard', 'director'].find(name => request.userText.includes('UXH_' + name.toUpperCase() + '_CONTINUE_' + token))
    if (!host) return originalSelector.call(t.ux, request)
    let state = states.get(host)
    if (!state) {
      assert(targets[host], 'Human native save must precede this runtime marker.')
      const proof = facts.hosts[host].runtime = {}, factory = { canvas: canvasFollowup, storyboard: storyboardFollowup, director: directorFollowup }[host]
      state = { iterator: factory(targets[host], proof), done: false }; states.set(host, state)
    }
    if (state.failure) throw Error(state.failure)
    if (state.done) return []
    try {
      let replies
      if (state.pending) {
        const available = creativeScenarioReplies(request.body)
        if (!state.pending.every(item => available.has(item.id))) return state.pending
        replies = state.pending.map(item => checked(item.function.name, available.get(item.id)))
        state.pending.forEach((item, index) => facts.trace.push({ host, requestIndex: request.requestIndex, tool: item.function.name, callId: item.id, input: JSON.parse(item.function.arguments), operationId: replies[index].operationId, phase: replies[index].phase ?? replies[index].state, result: value(replies[index]) }))
        state.pending = undefined; t.save()
      }
      const step = state.iterator.next(replies)
      if (step.done) { state.done = true; t.save(); return [] }
      state.pending = step.value.map(item => request.call(item.name, item.args)); return state.pending
    } catch (error) { state.failure = String(error.stack ?? error); t.save(); throw error }
  }
  t.save()
  try {
    await check('canvas', 'E12-native-canvas-human-document-runtime-reread-and-history', async () => {
      const { workspaceItemId, workflowId } = t.report.canvas, original = await read(t, 'getWorkflowForCanvasItem', workspaceItemId)
      assert.equal(original.id, workflowId)
      const node = original.nodes.find(item => item.type === 'text_generation' && item.data.label === 'UX text'); assert(node)
      const originalView = await read(t, 'getTextGenerationNodeView', { workflowId, nodeId: node.id }), originalMedia = await canvasOriginals(workflowId)
      assert(originalView.selection?.artifactId && originalView.activeText)
      facts.hosts.canvas = { workspaceItemId, workflowId, nodeId: node.id, originalRevision: original.revision, originalTextArtifactId: originalView.selection.artifactId }
      await openNative('canvas', workspaceItemId)
      const nativeNode = p.locator(`.react-flow__node[data-id="${node.id}"]`); await nativeNode.waitFor({ state: 'visible' })
      await nativeNode.locator('.workflow-generator-preview').dblclick()
      const dialog = p.locator('.workflow-text-document-dialog'), input = dialog.locator(`textarea[data-text-document-node-id="${node.id}"]`)
      await dialog.waitFor({ state: 'visible' }); assert.equal(await input.inputValue(), originalView.activeText)
      const humanText = originalView.activeText + '\n\n人工画板正文 ' + token + '：保留已完成的四类媒体和原件。'
      await input.fill(humanText); await click(button(dialog, /^(保存并关闭|Save and close)$/u), 'save real Canvas text document')
      await dialog.waitFor({ state: 'hidden' })
      const human = await waitFor(async () => { const graph = await read(t, 'getWorkflowForCanvasItem', workspaceItemId); return graph.revision > original.revision && graph.nodes.find(item => item.id === node.id)?.data.documentText === humanText && graph }, 'actual human Canvas document commit')
      const humanView = await read(t, 'getTextGenerationNodeView', { workflowId, nodeId: node.id }); assert(!humanView.selection?.artifactId, 'Human document edit must detach only the current selection, preserving immutable generated output.')
      await t.capture('16-native-canvas-human-document')
      targets.canvas = { token, workflowId, nodeId: node.id, human, humanText }
      Object.assign(facts.hosts.canvas, { humanRevision: human.revision, humanTextSha256: hash(humanText) })
      const result = await runtime('canvas'), current = await read(t, 'getWorkflowForCanvasItem', workspaceItemId)
      assert.equal(current.revision, facts.hosts.canvas.runtime.finalRevision)
      assert.equal(hash(current.nodes.find(item => item.id === node.id).data.documentText), facts.hosts.canvas.runtime.continuedTextSha256)
      assert.deepEqual(current.nodes.filter(item => item.id !== node.id), human.nodes.filter(item => item.id !== node.id)); assert.deepEqual(current.edges, human.edges)
      const afterMedia = await canvasOriginals(workflowId); assert.deepEqual(afterMedia, originalMedia)
      const afterView = await read(t, 'getTextGenerationNodeView', { workflowId, nodeId: node.id }); assert(afterView.artifacts.some(item => item.id === originalView.selection.artifactId))
      await openNative('canvas', workspaceItemId)
      await nativeNode.locator('.workflow-generator-preview').dblclick(); await dialog.waitFor({ state: 'visible' })
      assert.equal(hash(await input.inputValue()), facts.hosts.canvas.runtime.continuedTextSha256)
      await t.capture('17-native-canvas-runtime-continued-document'); await click(button(dialog, /^(取消|Cancel)$/u), 'close read-only inspection of continued document')
      Object.assign(facts.hosts.canvas, { answerId: result.answer.id, originals: afterMedia, humanAndAgentHistoryVerified: true })
      return { ...facts.hosts.canvas, businessMutationPath: 'native text document dialog Save and close; official-runtime canvas_read/apply/undo/redo', historyBoundary: 'Native semantic undo/redo preserves the human and Agent graph versions; immutable generated original separately remains readable.' }
    })
    await check('storyboard', 'E13-native-storyboard-human-cell-runtime-reread-and-versions', async () => {
      const { bookId, rowIds } = t.report.storyboard, original = await read(t, 'getStoryboardBook', bookId)
      const column = original.columns.find(item => !item.deletedAt && item.kind === 'text'), initial = original.cells.find(item => item.rowId === rowIds[0] && item.columnId === column?.columnId)
      assert.equal(initial?.value.kind, 'text')
      const address = { bookId, rowId: initial.rowId, columnId: initial.columnId, cellId: initial.cellId }, originalVersions = await read(t, 'listStoryboardCellVersions', address), originalMedia = await storyboardOriginals(original)
      facts.hosts.storyboard = { ...address, originalValueRevision: initial.valueRevision, originalVersionIds: originalVersions.map(item => item.versionId) }
      await openNative('storyboard', bookId)
      const sheet = p.locator('.storyboard-sheet'), cell = sheet.locator(`[data-grid-address="${initial.cellId}"]`), input = cell.locator('textarea')
      await cell.waitFor({ state: 'visible' }); await input.dblclick()
      await waitFor(async () => !await input.getAttribute('readonly').then(value => value !== null), 'native formal cell editing enabled')
      const humanText = initial.value.text + '\n人工分镜续改 ' + token + '：保留该镜头的图片和旁白原件。'
      await input.fill(humanText); await input.press('Control+s'); await click(sheet.locator('.storyboard-title'), 'blur native formal text field after Save')
      const humanBook = await waitFor(async () => { const book = await read(t, 'getStoryboardBook', bookId), current = book.cells.find(item => item.cellId === initial.cellId); return current.valueRevision > initial.valueRevision && current.value.text === humanText && book }, 'actual human formal cell commit')
      const human = humanBook.cells.find(item => item.cellId === initial.cellId)
      await sheet.locator('.storyboard-save-state[data-save-state="saved"]').waitFor(); await t.capture('18-native-storyboard-human-cell')
      targets.storyboard = { token, ...address, human, humanText }
      Object.assign(facts.hosts.storyboard, { humanValueRevision: human.valueRevision, humanVersionId: human.currentValueVersionId, humanTextSha256: hash(humanText) })
      const result = await runtime('storyboard'), current = await read(t, 'getStoryboardBook', bookId), continued = current.cells.find(item => item.cellId === initial.cellId)
      assert.equal(continued.valueRevision, human.valueRevision + 1); assert.equal(hash(continued.value.text), facts.hosts.storyboard.runtime.continuedTextSha256)
      assert.deepEqual(current.cells.filter(item => item.cellId !== initial.cellId), humanBook.cells.filter(item => item.cellId !== initial.cellId)); assert.deepEqual(current.rows, humanBook.rows); assert.deepEqual(current.columns, humanBook.columns)
      const savedVersions = await read(t, 'listStoryboardCellVersions', address)
      for (const previous of originalVersions) assert(savedVersions.some(item => item.versionId === previous.versionId && JSON.stringify(item) === JSON.stringify(previous)))
      for (const text of [initial.value.text, humanText, continued.value.text]) assert(savedVersions.some(item => item.text === text || item.value?.text === text), 'Every original/human/Agent cell text version must remain immutable and readable.')
      const afterMedia = await storyboardOriginals(current); assert.deepEqual(afterMedia, originalMedia)
      await openNative('storyboard', bookId); await cell.waitFor({ state: 'visible' }); assert.equal(await input.inputValue(), continued.value.text)
      await t.capture('19-native-storyboard-runtime-continued-cell')
      Object.assign(facts.hosts.storyboard, { answerId: result.answer.id, continuedValueRevision: continued.valueRevision, continuedVersionId: continued.currentValueVersionId, preservedVersionIds: savedVersions.map(item => item.versionId), originals: afterMedia })
      return { ...facts.hosts.storyboard, businessMutationPath: 'exact native formal cell textarea and Ctrl+S; official-runtime storyboard_read/apply with actual valueRevision' }
    })
    await check('director', 'E14-native-director-human-scene-runtime-reread-and-versions', async () => {
      const { sceneId, exportId } = t.report.director, original = await read(t, 'getDirectorScene', sceneId), originalExports = await read(t, 'listDirectorExports', sceneId)
      const exported = originalExports.find(item => item.id === exportId && item.state === 'completed'); assert(exported)
      const library = await read(t, 'listWorkbenchLibrary', { scope: { kind: 'local' }, limit: 100 }), placement = library.items.find(item => item.entry.source.kind === 'director_export' && item.entry.source.exportId === exportId); assert(placement)
      const preview = await read(t, 'previewWorkbenchLibrary', placement.entry.id, placement.placement.id), originalMedia = await probeOriginal(t, preview.mediaUrl)
      const object = original.content.objects.find(item => item.name === 'UX 产品展示台') ?? original.content.objects.find(item => !item.locked); assert(object)
      facts.hosts.director = { sceneId, exportId, objectId: object.id, originalRevision: original.revision }
      await openNative('director', sceneId)
      const editor = p.locator(`.director-editor[data-scene-id="${sceneId}"]`); await editor.locator('[aria-label]').first().waitFor()
      await waitFor(() => editor.getAttribute('data-phase').then(value => value === 'ready'), 'actual native Director scene ready')
      const humanTitle = 'UX 导演人工续改 ' + token, humanName = '人工确认展示台 ' + token
      await editor.getByRole('textbox', { name: /^(场景名称|Scene title)$/u, exact: true }).fill(humanTitle)
      const objectsToggle = editor.locator('.director-objects-toggle'); if (await objectsToggle.isVisible()) await click(objectsToggle, 'open native objects pane')
      await click(button(editor.locator('.director-object-list'), object.name), 'select exact pre-existing Director object')
      const inspectorToggle = editor.locator('.director-inspector-toggle'); if (await inspectorToggle.isVisible()) await click(inspectorToggle, 'open native inspector pane')
      await click(button(editor.locator('.director-inspector-tabs'), /^(对象|Object)$/u), 'open actual object inspector')
      await editor.getByRole('textbox', { name: /^(对象名称|Object name)$/u, exact: true }).fill(humanName)
      await click(button(editor.locator('.director-editor-header'), /^(保存|Save)$/u), 'flush focused human fields and save native scene')
      const human = await waitFor(async () => { const scene = await read(t, 'getDirectorScene', sceneId); return scene.revision > original.revision && scene.content.title === humanTitle && scene.content.objects.find(item => item.id === object.id)?.name === humanName && scene }, 'actual human Director scene committed')
      await waitFor(() => editor.getAttribute('data-dirty').then(value => value === 'false'), 'native focused field save barrier acknowledged'); await t.capture('20-native-director-human-scene')
      targets.director = { token, sceneId, objectId: object.id, humanName, human }
      Object.assign(facts.hosts.director, { humanRevision: human.revision, humanTitle, humanObjectName: humanName })
      const result = await runtime('director'), current = await read(t, 'getDirectorScene', sceneId)
      assert.equal(current.revision, human.revision + 1); assert.equal(current.content.title, humanTitle)
      const savedVersions = await read(t, 'listDirectorVersions', sceneId)
      for (const scene of [original, human, current]) assert(savedVersions.some(item => item.revision === scene.revision && JSON.stringify(item.content) === JSON.stringify(scene.content)), 'Original, human and Agent Director scene versions must remain immutable.')
      assert.deepEqual(await read(t, 'listDirectorExports', sceneId), originalExports)
      const afterMedia = await probeOriginal(t, preview.mediaUrl); assert.deepEqual(afterMedia, originalMedia)
      await openNative('director', sceneId); await waitFor(() => editor.getAttribute('data-phase').then(value => value === 'ready'), 'continued Director scene ready')
      assert.equal(await editor.getByRole('textbox', { name: /^(场景名称|Scene title)$/u, exact: true }).inputValue(), humanTitle)
      assert(await button(editor.locator('.director-object-list'), facts.hosts.director.runtime.continuedObjectName).count())
      await t.capture('21-native-director-runtime-continued-scene')
      Object.assign(facts.hosts.director, { answerId: result.answer.id, continuedRevision: current.revision, preservedVersionRevisions: [original.revision, human.revision, current.revision], original: afterMedia })
      return { ...facts.hosts.director, businessMutationPath: 'actual scene title/object fields and Save; official-runtime director_read/edit using actual saved revision' }
    })
    facts.status = failures.length ? 'Failed' : 'Passed'
    if (!failures.length) await assistant()
  } catch (error) {
    facts.status = 'Failed'; facts.error = String(error.stack ?? error); throw error
  } finally {
    t.ux.selectCalls = originalSelector
    t.report.identity = { ...identity }
    facts.callerIdentityRestored = JSON.stringify(t.report.identity) === JSON.stringify(identity)
    const prior = (await t.s.snapshot()).sessions.find(item => item.id === originalSelection.sessionId && item.projectId === identity.projectId && item.value.lifecycle === 'active')
    try {
      activeIdentity = prior ? { projectId: prior.projectId, sessionId: prior.id } : { ...identity }
      await assistant(activeIdentity)
      facts.selectionRestored = { ...activeIdentity }
    } catch (error) {
      facts.selectionRestoreStatus = 'Failed'; facts.selectionRestoreError = String(error.stack ?? error)
      failures.push(error); facts.status = 'Failed'
    }
    facts.modelRouterRestored = t.ux.selectCalls === originalSelector
    facts.contexts = [...states].map(([host, state]) => ({ host, done: state.done, ...(state.failure ? { failure: state.failure } : {}) }))
    facts.finishedAt = new Date().toISOString(); t.save()
  }
  if (failures.length) throw new AggregateError(failures, 'Inspect individual E12/E13/E14 failures in the caller report; passing hosts remain separately recorded.')
  return facts
}

module.exports = { run }
