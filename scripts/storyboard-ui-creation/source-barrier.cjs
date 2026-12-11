'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { stableNativePoint } = require('./native-click-settle.cjs')

// Candidate actual-App phase. Public APIs seed ONLY the runner's isolated profile.
// The decisive edit and submission are native input, never direct generation IPC.
async function runSourceBarrierCases({ driver, config, report, wait, assert: check }) {
  const clickStable = async selector => { const target = await stableNativePoint(driver, selector); await driver.point(target.point.x, target.point.y) }
  const state = { cases: [], supplier: 'Production Main with synthetic HTTP only; real supplier Unrun' }
  report.observations ||= []; report.readbacks ||= []
  check.equal(path.resolve(report.runtime.profile), path.resolve(config.profile), 'Wrong isolated profile')
  driver.useWindow(report.runtime.windowId)
  const record = (id, status, detail) => {
    const row = { id, ux: ['UX-35'], status, reason: detail.reason || id, detail,
      evidenceClass: 'Actual isolated App/native input + production Main/SQLite + synthetic HTTP' }
    state.cases.push(row); report.observations.push(row)
  }
  const run = async (id, action) => {
    try { record(id, 'Passed', await action()); return true }
    catch (error) {
      const capture = await driver.capture(id + '-failure').catch(() => undefined)
      const dom = await driver.evaluate(() => ({ text: document.body.innerText, composers: [...document.querySelectorAll('.canvas-node-composer')].map(e => ({ nodeId: e.dataset.nodeId, html: e.outerHTML })) })).catch(() => undefined)
      report.readbacks.push({ id: id + '-failure-dom', dom })
      record(id, 'Failed', { reason: String(error?.stack || error), capture })
      if (config.failFast) throw error
      return false
    }
  }
  const requests = () => fs.existsSync(config.requestLog)
    ? fs.readFileSync(config.requestLog, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse) : []
  const posts = () => requests().filter(r => r.host === 'ark.cn-beijing.volces.com' && r.method === 'POST' && r.path === '/api/v3/contents/generations/tasks')
  const view = () => driver.evaluate(({ workflowId, videoId }) => window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId: videoId }), state.fixture)
  const book = () => driver.evaluate(id => window.videoTool.getStoryboardBook(id), state.fixture.bookId)
  const graph = () => driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), state.fixture.canvasId)
  const body = () => `.react-flow__node[data-id="${state.fixture.sourceId}"] [data-grid-address="${state.fixture.cellId}"] textarea`
  const video = () => `.react-flow__node[data-id="${state.fixture.videoId}"] .workflow-node-video-generator`
  const replace = async text => { await driver.click(body()); await driver.key('A', ['control']); await driver.paste(text) }
  const frozen = run => ({ inputSnapshot: run.inputSnapshot, configurationSnapshot: run.configurationSnapshot,
    graphSnapshot: run.graphSnapshot, expectedNodeRevision: run.expectedNodeRevision, owner: run.owner,
    commandFingerprint: run.commandFingerprint, acceptedAt: run.acceptedAt })
  const ready = await run('source-barrier-isolated-fixture', async () => {
    const suffix = crypto.randomUUID().slice(0, 8)
    state.oldPrompt = 'Source barrier old body ' + suffix
    state.newPrompt = 'Source barrier immediate native body ' + suffix
    state.laterPrompt = 'Source barrier later changed body ' + suffix
    state.fixture = await driver.evaluate(async ({ suffix, oldPrompt }) => {
      const api = window.videoTool
      const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
        connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-source-barrier' })
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'doubao-seedance-2-5-260628' })
      await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
      const canvasTitle = 'Source barrier ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      const canvas = (await api.getSessionState()).workspaceItems.find(item => item.kind === 'canvas' && item.title === canvasTitle)
      if (!canvas) throw Error('Missing isolated Canvas')
      let graph = await api.getWorkflowForCanvasItem(canvas.id)
      const receipt = await api.createStoryboardOnCanvas({ commandId: 'barrier-source-' + suffix, workspaceItemId: canvas.id,
        expectedGraphRevision: graph.revision, position: { x: 40, y: 60 }, title: 'Barrier source ' + suffix })
      let doc = await api.getStoryboardBook(receipt.bookId)
      const column = doc.columns.find(c => c.binding.kind === 'prompt' && c.binding.role === 'visual')
      const row = doc.rows.filter(r => !r.deletedAt).sort((a, b) => a.orderKey - b.orderKey)[0]
      const cell = doc.cells.find(c => c.rowId === row.rowId && c.columnId === column.columnId)
      await api.saveStoryboardViewPreferences({ bookId: receipt.bookId, hostId: 'canvas:' + receipt.workflowId + ':' + receipt.nodeId,
        preferences: { columns: [{ columnId: column.columnId, width: 300, hidden: false },
          ...doc.columns.filter(c => c.columnId !== column.columnId).map(c => ({ columnId: c.columnId, width: 180, hidden: true }))],
          rowHeight: 'compact', rowHeights: {}, search: '', sort: 'manual' } })
      await api.applyStoryboardCommand({ commandId: 'barrier-body-' + suffix, clientId: 'source-barrier-fixture', bookId: receipt.bookId,
        guard: { bookRevision: doc.book.revision, cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] },
        operation: { kind: 'batchSetValues', values: [{ cellId: cell.cellId, value: { kind: 'text', text: oldPrompt } }] } })
      graph = await api.getWorkflowForCanvasItem(canvas.id)
      const videoId = 'barrier-video-' + suffix, label = 'Barrier video ' + suffix
      const draft = { label, prompt: '', modelConfigId: model.id, generationMode: 'text_only', duration: 5,
        resolution: '720p', ratio: '16:9', generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false }
      await api.applyCanvasCommand({ commandId: 'barrier-bind-' + suffix, workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [{ id: videoId, type: 'video_generation', position: { x: 1050, y: 60 },
          data: { ...draft, storyboardInput: { source: { bookId: receipt.bookId, rowId: row.rowId }, localDraft: draft,
            overrides: { configuration: { modelConfigId: model.id, mode: 'text_only', aspectRatio: '16:9', resolution: '720p', durationSeconds: 5, generateAudio: false } } } } }] },
        { type: 'connect_edges', edges: [{ id: 'barrier-edge-' + suffix, sourceNodeId: receipt.nodeId, sourceHandle: 'shot:' + row.rowId,
          targetNodeId: videoId, targetHandle: 'shotInput', order: 0,
          binding: { mode: 'storyboard_row', sourceNodeId: receipt.nodeId, bookId: receipt.bookId, rowId: row.rowId, policy: 'follow_latest' } }] }] })
      graph = await api.getWorkflowForCanvasItem(canvas.id)
      const actualVideo = graph.nodes.find(n => n.type === 'video_generation' && n.data.label === label)
      if (!actualVideo || !graph.edges.some(e => e.sourceNodeId === receipt.nodeId && e.targetNodeId === actualVideo.id)) throw Error('Seeded connection missing')
      await api.saveWorkflow({ expectedRevision: graph.revision, workflow: { ...graph, nodes: graph.nodes.map(node =>
        node.id === receipt.nodeId ? { ...node, position: { x: 40, y: 60 } }
        : node.id === actualVideo.id ? { ...node, position: { x: 740, y: 60 } } : node) } })
      graph = await api.getWorkflowForCanvasItem(canvas.id)
      if (graph.nodes.find(n => n.id === actualVideo.id)?.position.x !== 740) throw Error('Main fixture layout did not persist')
      await api.setActiveWorkspaceItem(canvas.id)
      doc = await api.getStoryboardBook(receipt.bookId)
      return { canvasId: canvas.id, canvasTitle, workflowId: graph.id, sourceId: receipt.nodeId, videoId: actualVideo.id,
        bookId: receipt.bookId, rowId: row.rowId, cellId: cell.cellId, modelConfigId: model.id,
        valueRevision: doc.cells.find(c => c.cellId === cell.cellId).valueRevision, graphRevision: graph.revision }
    }, { suffix, oldPrompt: state.oldPrompt })
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await wait(() => driver.find('.workspace-item-select', [state.fixture.canvasTitle]), 'isolated Canvas sidebar')
    await driver.click('.workspace-item-select', [state.fixture.canvasTitle])
    await wait(() => driver.find(video()), 'bound video node')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await wait(() => driver.find(body()), 'editable source body')
    report.readbacks.push({ id: 'source-barrier-layout-before-click', geometry: await driver.evaluate(() =>
      [...document.querySelectorAll('.react-flow__node')].map(e => {
        const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return { id: e.dataset.id, rect: { x: r.x, y: r.y, width: r.width, height: r.height }, hitClass: hit?.className, hitNode: hit?.closest('.react-flow__node')?.dataset.id }
      })) })
    await clickStable(video())
    await wait(() => driver.find('.canvas-node-composer[data-node-id="' + state.fixture.videoId + '"] .media-composer__send[data-action="run"]'), 'native bound Run action')
    await driver.key('Escape')
    state.postCount = posts().length
    return { reason: 'Created a fresh isolated source book and follow_latest bound video using real public guarded APIs; native edit and Run selectors are present.', fixture: state.fixture,
      capture: await driver.capture('source-barrier-before-native-edit') }
  })
  if (!ready) return state
  const accepted = await run('source-barrier-native-edit-immediate-run', async () => {
    // Deliberately NO save, poll, delay or readback between paste and native Run.
    await replace(state.newPrompt)
    await driver.click(video())
    await driver.click('.canvas-node-composer[data-node-id="' + state.fixture.videoId + '"] .media-composer__send[data-action="run"]')
    const accepted = await wait(async () => (await view()).runs[0] || null, 'Main accepted downstream run', 60000)
    check.equal(accepted.owner?.kind, 'canvas')
    check.equal(accepted.nodeId, state.fixture.videoId)
    check.equal(accepted.graphSnapshot?.prompt?.text, state.newPrompt, 'Main must freeze latest native source body')
    check(JSON.stringify(accepted.inputSnapshot).includes(state.newPrompt), 'Provider input must contain newest source text')
    check(!JSON.stringify(accepted.inputSnapshot).includes(state.oldPrompt), 'Old source text leaked into accepted input')
    check(accepted.graphSnapshot?.storyboard, 'Accepted run lost storyboard provenance')
    const doc = await book(), cell = doc.cells.find(c => c.cellId === state.fixture.cellId), savedGraph = await graph()
    check.equal(cell.value.text, state.newPrompt)
    check(cell.valueRevision > state.fixture.valueRevision, 'Source did not acknowledge native edit')
    check.equal(accepted.expectedNodeRevision, savedGraph.revision, 'Accepted graph revision must match persisted Canvas before later edits')
    const submitted = await wait(() => posts().length > state.postCount ? posts().slice(state.postCount) : null, 'synthetic transport capture', 60000)
    check.equal(submitted.length, 1, 'Native Run must submit once')
    check.equal(submitted[0].matched, true)
    check.equal(submitted[0].nativeBody?.model, 'doubao-seedance-2-5-260628')
    check(submitted[0].nativeBody?.content?.some(part => part.type === 'text' && part.text === state.newPrompt), 'HTTP text must equal latest native body')
    state.accepted = accepted; state.frozen = frozen(accepted)
    report.readbacks.push({ id: 'source-barrier-accepted', accepted, cell, savedGraph, submitted })
    return { reason: 'Native source paste immediately followed by native Run crossed the save barrier and Main acceptance; persisted cell, frozen graph, provider input and captured HTTP agree on the new text.', runId: accepted.id,
      acceptedAt: accepted.acceptedAt, valueRevision: cell.valueRevision, expectedNodeRevision: accepted.expectedNodeRevision,
      capture: await driver.capture('source-barrier-accepted') }
  })
  if (!accepted) return state
  await run('source-barrier-accepted-snapshot-survives-source-change-delete', async () => {
    await driver.key('Escape')
    await replace(state.laterPrompt)
    await driver.key('S', ['control'])
    await wait(async () => (await book()).cells.find(c => c.cellId === state.fixture.cellId)?.value.text === state.laterPrompt, 'later source edit saved')
    const afterEdit = (await view()).runs.find(r => r.id === state.accepted.id)
    check.deepEqual(frozen(afterEdit), state.frozen, 'Source edit rewrote accepted recipe')
    // Reversible Canvas source-node removal only in this isolated fixture, not book/user data deletion.
    await driver.evaluate(async fixture => {
      const graph = await window.videoTool.getWorkflowForCanvasItem(fixture.canvasId)
      await window.videoTool.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'remove_nodes', nodeIds: [fixture.sourceId] }] })
    }, state.fixture)
    const afterGraph = await graph()
    check(!afterGraph.nodes.some(n => n.id === state.fixture.sourceId))
    check(afterGraph.nodes.some(n => n.id === state.fixture.videoId))
    const terminal = await wait(async () => {
      const run = (await view()).runs.find(r => r.id === state.accepted.id)
      if (['failed', 'cancelled', 'interrupted', 'submission_unknown'].includes(run?.status)) throw Error('Downstream run failed: ' + JSON.stringify(run.error || run.status))
      return run?.status === 'succeeded' ? run : null
    }, 'downstream synthetic run completion after source removal', 90000)
    check.deepEqual(frozen(terminal), state.frozen, 'Source removal/lifecycle completion rewrote accepted recipe')
    check.equal(posts().length, state.postCount + 1, 'Source changes triggered an extra submit')
    report.readbacks.push({ id: 'source-barrier-after-source-removal', terminal, afterGraph, book: await book() })
    return { reason: 'Later native source text edit and guarded reversible source-node removal left the accepted input/configuration/graph/ownership byte-equivalent; the same run succeeded without resubmission.', runId: terminal.id }
  })
  record('source-barrier-conflict-no-submit', 'Unrun', { reason: 'This candidate does not deterministically create a simultaneous second-host write; do not infer conflict rejection from the successful save-barrier case.' })
  return state
}

module.exports = { runSourceBarrierCases }
