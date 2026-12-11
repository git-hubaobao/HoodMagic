'use strict'
const { app, BrowserWindow, dialog, ipcMain, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { root, applicationRoot, profile, output, phase, mainEntry, mainInstrumented } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (base, target) => {
  const rel = path.relative(base, target)
  return !!rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
if (!within(path.join(root, 'tmp'), profile) || !within(path.join(root, 'output'), output) || app.getPath('userData') !== profile) throw Error('Unsafe profile')
app.setAppPath(applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { phase, mediaSubmissions: 0, mainMediaStarts: mainInstrumented ? { application: 0, runtimeHost: 0 } : null, checks: [], screenshots: [] }
let armedAdoption
let armedCompile
const fixtureCapability = Object.freeze({
  providerId: 'audit-offline',
  modelId: 'audit-offline',
  modelConfigId: 'audit-offline',
  outputMediaKind: 'video',
  acceptedInputMediaKinds: Object.freeze(['image']),
})
const lostAdoptions = []
globalThis.__canvasAudit = {
  blockMedia(counter) {
    result.mainMediaStarts[counter]++
    throw Error('Canvas Main media submission blocked by audit')
  },
  compileCapability(workflow, node) {
    const probe = armedCompile
    if (probe?.identity.workflowId !== workflow.id || probe.identity.nodeId !== node.id || probe.identity.expectedWorkflowRevision !== workflow.revision) return
    assert.equal(node.type, 'video_generation')
    assert.equal(probe.capabilityReads++, 0, 'the fixture capability is read only once')
    return fixtureCapability
  },
  capturePreflight(identity, preflight) {
    const probe = armedCompile
    if (probe?.identity.workflowId !== identity.workflowId || probe.identity.nodeId !== identity.nodeId || probe.identity.expectedWorkflowRevision !== identity.expectedWorkflowRevision) return
    assert.equal(probe.compilations++, 0, 'the snapshot is captured only once')
    probe.preflight = preflight
  },
  afterAdoption({ workflowId, nodeId }, adoption) {
    if (workflowId !== armedAdoption?.workflowId || nodeId !== armedAdoption.nodeId) return
    lostAdoptions.push({ workflowId, nodeId, runId: adoption.run.id, artifactId: adoption.artifact.id })
    throw Error('Isolated audit lost the durable adoption confirmation')
  },
}
let auditEndpoint
let auditStage = 'startup'
const originalHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, handler) => originalHandle(channel, channel === 'video-tool:canvas-node-generation-start' ? () => {
  result.mediaSubmissions++
  throw Error('Real media submission is forbidden in this audit')
} : handler)
let finished = false
const finish = (error) => {
  if (finished) return
  finished = true
  result.status = error || result.mediaSubmissions || Object.values(result.mainMediaStarts ?? {}).some(Boolean) ? 'Failed' : 'Passed'
  if (error) {
    fs.writeFileSync(path.join(path.dirname(profile), phase + '-error.log'), String(error.stack ?? error))
    result.failedStage = auditStage
    if (!phase.startsWith('mcp-')) result.error = String(error.stack ?? error)
  }
  fs.writeFileSync(path.join(output, `${phase}-result.json`), JSON.stringify(result, null, 2))
  if (result.status === 'Passed') app.quit()
  else app.exit(1)
}
process.on('uncaughtException', finish)
process.on('unhandledRejection', finish)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
  if (!auditEndpoint || request.origin + request.path !== auditEndpoint) finish(Error('Unexpected Main HTTP request'))
})
const pause = (ms = 220) => new Promise(resolve => setTimeout(resolve, ms))
const wait = async (read, label, ms = 12000) => {
  const start = Date.now()
  while (Date.now() - start < ms) {
    const value = await read()
    if (value) return value
    await pause(60)
  }
  throw Error(`Timed out: ${label}`)
}
const check = (truth, label) => {
  if (!truth) throw Error(label)
  result.checks.push(label)
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, reply) => reply({ cancel: true }))
  const win = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'production window')
  win.setSize(1500, 900)
  win.show()
  win.restore()
  win.focus()
  win.webContents.setZoomFactor(1)
  win.webContents.setBackgroundThrottling(false)
  const ev = (fn, ...args) => win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const screenshot = async name => {
    await pause()
    const file = `${phase}-${name}.png`
    fs.writeFileSync(path.join(output, file), (await win.webContents.capturePage()).toPNG())
    result.screenshots.push(file)
  }
  const select = (selector, text) => ev((css, name) => {
    const e = [...document.querySelectorAll(css)].find(x => x.getClientRects().length && (name == null || x.textContent.trim() === name || x.getAttribute('aria-label') === name))
    if (!e) return false
    e.click()
    return true
  }, selector, text ?? undefined)
  const click = (selector, text) => wait(() => select(selector, text), text ?? selector)
  const type = (selector, text) => ev((css, value) => {
    const e = document.querySelector(css)
    if (!e) throw Error('Missing control: ' + css)
    e.focus()
    Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, value)
    e.dispatchEvent(new Event('input', { bubbles: true }))
  }, selector, text)
  const doc = () => ev(async () => {
    const api = window.videoTool
    const item = (await api.getSessionState()).workspaceItems.find(i => i.title === 'Native authoring audit')
    return item ? api.getWorkflowForCanvasItem(item.id) : null
  })
  const openMenu = async (x, y) => {
    const p = await ev((x, y) => {
      const stage = document.querySelector('.workbench-editor-pane:not([hidden]):not([inert]) .canvas-stage')
      if (!stage) return null
      const r = stage.getBoundingClientRect()
      for (const [dx, dy] of [[x, y], [820, 625], [1040, 640], [650, 620], [450, 610], [1100, 420], [1100, 240]]) {
        const point = { x: Math.round(r.x + dx), y: Math.round(r.y + dy) }
        if (document.elementFromPoint(point.x, point.y)?.matches('.react-flow__pane')) return point
      }
      return null
    }, x, y)
    assert.ok(p, 'No unobscured native Canvas pane at the audit placement points')
    for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...p, button: 'right', clickCount: 1 })
    await wait(() => ev(() => document.querySelector('.canvas-context-menu')?.innerText), 'canvas context menu')
  }
  const node = id => `.react-flow__node[data-id=${JSON.stringify(id)}]`
  const drag = async (source, target) => {
    const point = css => wait(() => ev(css => {
      const e = document.querySelector(css)
      if (!e) return null
      const r = e.getBoundingClientRect()
      const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2)
      const over = document.elementFromPoint(x, y)
      const owner = e.closest('.react-flow__node')
      return { x, y, hit: over === e, over: over?.outerHTML.slice(0, 180), handle: e.outerHTML.slice(0, 180), owner: owner?.className, pointerEvents: getComputedStyle(e).pointerEvents }
    }, css), css)
    const move = (x, y, held = false) => win.webContents.sendInputEvent({ type: 'mouseMove', x, y, ...(held ? { button: 'left', modifiers: ['leftButtonDown'] } : {}) })
    const inside = await point(source.replace(/ \[data-handleid=.*$/, ' [data-canvas-node-interaction-region=content]'))
    move(inside.x, inside.y)
    await pause()
    const a = await point(source)
    move(a.x, a.y)
    await pause()
    const start = await point(source)
    if (!start.hit) throw Error(`Connection start is obscured: ${source} ${JSON.stringify(start)}`)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: start.x, y: start.y, button: 'left', clickCount: 1 })
    for (let i = 1; i <= 15; i++) {
      const b = await point(target)
      move(Math.round(start.x + (b.x - start.x) * i / 15), Math.round(start.y + (b.y - start.y) * i / 15), true)
      await pause(18)
    }
    const b = await point(target)
    move(b.x, b.y, true)
    await pause(40)
    const end = await point(target)
    if (!end.hit) throw Error(`Connection release is obscured: ${target} ${JSON.stringify(end)}`)
    win.webContents.sendInputEvent({ type: 'mouseUp', x: end.x, y: end.y, button: 'left', clickCount: 1 })
  }
  const upload = async (name, fileName, background) => {
    const bytes = await require('sharp')({ create: { width: 320, height: 240, channels: 3, background } }).png().toBuffer()
    const asset = await ev(async (name, fileName, base64) => (await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', name, fileName, mimeType: 'image/png', bytes: Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer })).asset, name, fileName, bytes.toString('base64'))
    return { asset, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  const editBody = async (id, body, expectedBefore) => {
    const editor = `textarea[data-text-document-node-id=${JSON.stringify(id)}]`
    await ev(css => document.querySelector(`${css} [data-canvas-node-interaction-region=content]`).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), node(id))
    await wait(() => ev(css => document.querySelector(css)?.getClientRects().length, editor), 'native text editor')
    if (expectedBefore !== undefined) check(await ev(css => document.querySelector(css).value, editor) === expectedBefore, 'exact receipt text opened in native editor')
    await type(editor, body)
    await click('dialog[open] button', '保存并关闭')
    await wait(async () => (await doc()).nodes.find(n => n.id === id)?.data.documentText === body, 'editable body persisted')
  }
  const pickFrame = async sourceId => {
    const point = await ev(css => {
    const rect = document.querySelector(`${css} [data-canvas-node-interaction-region=content]`).getBoundingClientRect()
    const x = Math.round(rect.x + rect.width / 2), y = Math.round(rect.y + rect.height / 2)
    const hit = document.elementFromPoint(x, y)
    return { x, y, hit: hit?.closest('.react-flow__node')?.dataset.id, hitClass: hit?.getAttribute('class') }
    }, node(sourceId))
    if (point.hit !== sourceId) throw Error(`Frame source obscured: ${JSON.stringify(point)}`)
    const { x, y } = point
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
    for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    await pause(400)
    return point
  }
  const creative = async request => {
    const reply = await ev(req => window.videoTool.creative(req), request)
    if (!reply?.result) throw Error('Canvas audit creative request failed: ' + request.type)
    return reply.result
  }
  const withMcp = async (projectId, run) => {
    const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
    const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
    const control = (type, args) => creative({ type, operationId: randomUUID(), ...args })
    const status = await creative({ type: 'localMcpStatus' })
    const config = await control('localMcpConfigure', { enabled: true, port: 0, expectedRevision: status.revision })
    const endpoint = new URL(config.endpoint)
    check(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1' && endpoint.pathname === '/mcp', 'production MCP uses loopback only')
    auditEndpoint = endpoint.href
    const client = new Client({ name: 'isolated-canvas-audit', version: '1.0.0' })
    let grant
    result.mcp = { calls: [] }
    try {
      grant = await control('localMcpCreateClient', { name: 'Isolated Canvas audit', projectId })
      result.mcp.clientId = grant.client.clientId
      await client.connect(new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { Authorization: `Bearer ${grant.token}` } },
      }))
      result.mcp.server = client.getServerVersion()
      const call = async (name, args, { failure, token = randomUUID() } = {}) => {
        auditStage = name
        const rpc = await client.callTool({ name, arguments: args, _meta: { 'hoodmagic/operationToken': token } })
        const receipt = rpc.structuredContent
        result.mcp.calls.push({ name, error: Boolean(rpc.isError), operationId: receipt?.operationId, contractVersion: receipt?.contractVersion, phase: receipt?.phase, state: receipt?.state, execution: receipt?.execution, effect: receipt?.effect, diagnostics: receipt?.diagnostics?.map(d => d.code) })
        if (failure) {
          check(Boolean(rpc.isError) && JSON.stringify(receipt ?? rpc.content).includes(failure), `explicit ${failure}`)
          return receipt
        }
        if (rpc.isError || !receipt) throw Error(`${name}: ${JSON.stringify(receipt ?? rpc.content)}`)
        return name === 'mcp_operation_read' ? receipt : receipt.result
      }
      await run(call, grant.client.sessionId)
    } finally {
      await client.close().catch(() => undefined)
      if (grant) await control('localMcpRevokeClient', { id: grant.client.clientId, expectedRevision: grant.client.revision })
      await control('localMcpConfigure', { enabled: false, port: 0, expectedRevision: config.revision })
      auditEndpoint = undefined
    }
  }
  const findNode = (graph, id) => graph.nodes.find(n => n.id === id)
  const firstFrame = (graph, id) => findNode(graph, id)?.data.frameInputs?.slots?.[0]
  const assertDraft = (graph, ids, material, body, candidate) => {
    const image = findNode(graph, ids.image), text = findNode(graph, ids.text), video = findNode(graph, ids.video)
    const frame = firstFrame(graph, ids.video)
    const edge = graph.edges.find(e => e.id === frame?.edgeId)
    const prompt = graph.edges.find(e => e.sourceNodeId === ids.text && e.targetNodeId === ids.video && e.targetHandle === 'prompt')
    assert.equal(image?.type, 'image_generation')
    assert.equal(image.data.sourceAsset.assetId, material.assetId)
    assert.equal(image.data.sourceAsset.status, 'Active')
    assert.equal(text?.type, 'text_generation')
    assert.equal(text.data.documentText, body)
    assert.equal(video?.type, 'video_generation')
    assert.equal(video.data.generationMode, 'first_frame')
    assert.equal(video.data.duration, 5)
    assert.equal(video.data.frameInputs.slots.length, 1)
    assert.equal(frame.role, 'first_frame')
    assert.equal(frame.sourceNodeId, ids.image)
    assert.equal(frame.contentIdentity, 'sha256:' + material.sha256)
    assert.deepEqual(frame.source, { kind: 'generation_artifact', ...candidate })
    assert.deepEqual(edge, { id: frame.edgeId, sourceNodeId: ids.image, sourceHandle: 'image', targetNodeId: ids.video, targetHandle: 'referenceImages', order: 0, binding: { mode: 'pinned', sourceNodeId: ids.image, ...candidate }, inputRole: 'first_frame' })
    assert.equal(prompt?.sourceHandle, 'text')
    assert.equal(prompt?.order, 0)
  }
  const compiledDraft = async (graph, ids, body, invoke) => {
    auditStage = 'verify five-second compiled input'
    const workflowId = graph.workflowId ?? graph.id
    const identity = { workflowId, nodeId: ids.video, expectedWorkflowRevision: graph.revision }
    const probe = { identity, capabilityReads: 0, compilations: 0 }
    assert.equal(armedCompile, undefined)
    armedCompile = probe
    try {
      const receipt = await invoke(identity)
      assert.equal(probe.capabilityReads, 1)
      assert.equal(probe.compilations, 1)
      assert.equal(receipt.ok, true, JSON.stringify(receipt.diagnostics))
      assert.equal(receipt.fingerprint, probe.preflight.fingerprint)
      assert.ok(receipt.fingerprint, 'public preflight proves this snapshot passed')
      const snapshot = probe.preflight.snapshot
      assert.deepEqual([snapshot.workflowId, snapshot.targetNodeId, snapshot.workflowRevision], [workflowId, ids.video, graph.revision])
      assert.equal(snapshot.model.modelId, fixtureCapability.modelId)
      assert.equal(snapshot.outputMediaKind, 'video')
      assert.equal(snapshot.prompt.sourceNodeId, ids.text)
      assert.equal(snapshot.prompt.text, body)
      assert.deepEqual(snapshot.invocationInputs, [])
      assert.equal(snapshot.references.length, 1)
      const [ref] = snapshot.references
      const slot = firstFrame(graph, ids.video)
      assert.equal(ref.role, 'first_frame')
      assert.equal(ref.mediaKind, 'image')
      assert.equal(ref.order, 0)
      assert.equal(ref.edgeId, slot.edgeId)
      assert.equal(ref.sourceNodeId, ids.image)
      assert.equal(ref.contentIdentity, slot.contentIdentity)
      // Main resolves the pinned adoption candidate to its managed asset for execution.
      const assetId = findNode(graph, ids.image).data.sourceAsset.assetId
      const candidate = probe.preflight.bindings.artifacts[slot.source.artifactId]
      assert.equal(candidate.artifactId, slot.source.artifactId)
      assert.equal(candidate.runId, slot.source.runId)
      assert.equal(candidate.sourceNodeId, ids.image)
      assert.equal(candidate.contentIdentity, slot.contentIdentity)
      assert.equal(candidate.assetId, assetId)
      assert.equal(ref.origin, 'uploaded_asset')
      assert.deepEqual(ref.source, { kind: 'asset', assetId })
      const { duration, generationMode } = snapshot.configuration
      assert.equal(duration, 5)
      assert.equal(generationMode, 'first_frame')
      result.checks.push('production Main compiler used exact native body, pinned first-frame original and five-second settings')
      return {
        revision: graph.revision,
        targetNodeId: snapshot.targetNodeId,
        promptSourceNodeId: snapshot.prompt.sourceNodeId,
        frame: { edgeId: ref.edgeId, sourceNodeId: ref.sourceNodeId, pinnedCandidate: slot.source, compiledSource: ref.source },
        settings: { duration, generationMode, promptText: snapshot.prompt.text, firstFrameContentIdentity: ref.contentIdentity },
        fingerprint: receipt.fingerprint,
        capability: 'synthetic, preflight only',
      }
    } finally {
      armedCompile = undefined
    }
  }
  const oldSubgraph = (graph, ids) => {
    const members = Object.values(ids)
    return [graph.nodes.filter(n => members.includes(n.id)), graph.edges.filter(e => members.includes(e.sourceNodeId) || members.includes(e.targetNodeId))]
  }
  const reopenCanvas = async id => {
    auditStage = 'open native Canvas'
    const visibleNode = nodeId => ev(css => {
      const element = document.querySelector(`.workbench-editor-pane:not([hidden]):not([inert]) ${css}`)
      return Boolean(element?.getClientRects().length)
    }, node(nodeId))
    if (!await visibleNode(id)) {
      if (!await ev(() => document.querySelector('.nav-list [aria-current="page"]')?.getAttribute('aria-label') === '工作台')) {
        await click('.nav-list button', '工作台')
      }
      await click('.workbench-task-panel .workspace-item-select, .workspace-sidebar .workspace-item-select', 'Native authoring audit')
    }
    await wait(() => visibleNode(id), 'receipt node visible in original editor')
  }
  const authorWithMcp = async () => {
    const workspaceItemId = await ev(async () => (await window.videoTool.getSessionState()).workspaceItems.find(i => i.title === 'Native authoring audit').id)
    const workflowId = (await doc()).id
    const originalDirectory = fs.mkdtempSync(path.join(path.dirname(profile), 'originals-'))
    const fileName = 'audit-original.png'
    const bytes = await require('sharp')({ create: { width: 320, height: 240, channels: 3, background: '#276a9d' } }).png().toBuffer()
    fs.writeFileSync(path.join(originalDirectory, fileName), bytes)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const project = await creative({ type: 'createProject', operationId: randomUUID(), title: 'Isolated Canvas audit', creationMode: 'mixed' })
    const { projectId } = project
    await creative({ type: 'moveTask', operationId: randomUUID(), projectId, workspaceItemId, expectedRevision: 0 })
    auditStage = 'grant isolated original directory'
    // Substitute only the OS picker result. The actual Main grant and MCP import still run.
    const showOpenDialog = dialog.showOpenDialog
    let grant
    dialog.showOpenDialog = async options => {
      assert.match(options.title, /Grant project directory/)
      assert.deepEqual(options.properties, ['openDirectory'])
      return { canceled: false, filePaths: [originalDirectory] }
    }
    try {
      grant = await creative({ type: 'grantDirectory', projectId, operationId: randomUUID() })
      assert.ok(grant.grantId)
    } finally {
      dialog.showOpenDialog = showOpenDialog
    }
    await withMcp(projectId, async (call, sessionId) => {
      const readiness = await creative({ type: 'readiness', projectId, sessionId })
      result.agentReadiness = { runtime: readiness.runtime.state, version: readiness.runtime.version, installedVersion: readiness.runtime.installedVersion, model: readiness.model.state, configuredModelCount: readiness.models.length, canSubmit: readiness.canSubmit, blockers: readiness.blockers.map(b => b.code) }
      const imported = await call('library_import', { grantId: grant.grantId, relativePaths: [fileName] })
      assert.equal(imported.scope.kind, 'local')
      const batch = await wait(async () => {
        const batches = await call('library_imports', {})
        const current = batches.find(batch => batch.id === imported.id)
        if (current && current.state !== 'running') return current
      }, 'managed original import')
      assert.equal(batch.state, 'completed')
      const [item] = batch.items
      assert.equal(item.state, 'succeeded')
      const page = await call('library_search', { scope: { kind: 'local' }, search: fileName })
      const selected = page.items.find(row => row.entry.id === item.entryId && row.placement.id === item.placementId)
      assert.ok(selected, 'library entry and placement match exact import receipt')
      const selection = { entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision, expectedPlacementRevision: selected.placement.revision }
      const original = await call('library_prepare_asset', selection)
      assert.equal(original.contentHash, sha256)
      const material = { assetId: original.id, sha256 }
      result.originalImport = { batchId: imported.id, ...selection, ...material, directoryPicker: 'simulated selection of audit-generated local directory' }
      result.checks.push('same MCP client imported and prepared the exact granted local original')
      const read = () => call('canvas_read', { workflowId })
      const body = '镜头缓慢推进，保持主体稳定，最后停住。'
      const createDraft = async (old) => {
        const prior = await read()
        const specs = [
          { key: 'image', kind: 'image', position: { x: 40, y: 82 } },
          { key: 'text', kind: 'text', position: { x: 10, y: 415 }, documentText: body },
          { key: 'video', kind: 'video', position: { x: 566, y: 90 }, generationMode: 'first_frame', duration: 5 },
        ].map(spec => old ? { ...spec, position: { x: spec.position.x + 1900, y: spec.position.y } } : spec)
        const created = await call('canvas_create_nodes', { workflowId, expectedGraphRevision: prior.revision, nodes: specs })
        const ids = Object.fromEntries(created.nodeIdentityAssignments.map(a => [a.draftNodeId, a.permanentNodeId]))
        check(Object.keys(ids).sort().join() === 'image,text,video' && new Set(Object.values(ids)).size === 3 && Object.values(ids).every(id => !findNode(prior, id)), 'create receipt assigns three new permanent IDs')
        const bound = await call('canvas_bind_asset', { workflowId, nodeId: ids.image, expectedWorkflowRevision: created.graphRevision, assetId: material.assetId })
        const { runId, artifactId } = bound.adoptedCandidate
        const candidate = { runId, artifactId }
        const attached = await read()
        assert.equal(attached.revision, bound.workflowRevision)
        const video = findNode(attached, ids.video)
        const imageEdgeId = `edge-${randomUUID()}`
        const promptEdgeId = `edge-${randomUUID()}`
        const edges = [
          { id: promptEdgeId, sourceNodeId: ids.text, sourceHandle: 'text', targetNodeId: ids.video, targetHandle: 'prompt', order: 0, binding: { mode: 'follow_active', sourceNodeId: ids.text } },
          { id: imageEdgeId, sourceNodeId: ids.image, sourceHandle: 'image', targetNodeId: ids.video, targetHandle: 'referenceImages', order: 0, binding: { mode: 'pinned', sourceNodeId: ids.image, ...candidate }, inputRole: 'first_frame' },
        ]
        const slot = { role: 'first_frame', edgeId: imageEdgeId, sourceNodeId: ids.image, source: { kind: 'generation_artifact', ...candidate } }
        const applied = await call('canvas_apply', { workflowId, expectedGraphRevision: attached.revision, operations: [{ type: 'connect_edges', edges }, { type: 'replace_nodes', nodes: [{ ...video, data: { ...video.data, frameInputs: { version: 1, slots: [slot] } } }] }] })
        const graph = await read()
        assert.equal(graph.revision, applied.graphRevision)
        assertDraft(graph, ids, material, body, candidate)
        // Check the exact generated graph against each native handle and adopted original.
        return { ids, candidate, edges: { prompt: promptEdgeId, firstFrame: imageEdgeId }, revisions: { created: created.graphRevision, bound: bound.workflowRevision, applied: applied.graphRevision }, graph }
      }
      const old = await createDraft(true)
      const created = await createDraft(false)
      result.preTakeover = { projectId, workflowId, ids: created.ids, candidate: created.candidate, material, edges: created.edges, body, revision: created.graph.revision, receiptRevisions: created.revisions, oldIds: old.ids }
      assert.deepEqual(oldSubgraph(created.graph, old.ids), oldSubgraph(old.graph, old.ids))
      result.checks.push('new target subgraph is exact and identical old graph remained untouched')
      const preflightReceipt = await call('canvas_preflight', { workflowId, nodeId: created.ids.video, expectedWorkflowRevision: created.graph.revision }, { failure: 'model_unconfigured' })
      const preflight = preflightReceipt.result
      assert.equal(preflightReceipt.effect, 'none')
      assert.equal(preflight.nodeId, created.ids.video)
      result.draft = { complete: true, modelCanSubmit: preflight.ok, generated: false, diagnostics: preflight.diagnostics.map(d => d.code) }
      check(preflight.ok === false && result.draft.diagnostics.includes('model_unconfigured'), 'complete draft with unavailable media model')
      result.compiledInput = await compiledDraft(created.graph, created.ids, body, identity => call('canvas_preflight', identity))
      const manual = JSON.parse(fs.readFileSync(path.join(output, 'baseline-result.json'), 'utf8'))
      assert.deepEqual(result.compiledInput.settings, manual.compiledInput.settings)
      result.checks.push('manual and production MCP drafts compile to equal text, frame bytes, mode and duration')
      await click('.nav-list button', '分镜本')
      await wait(() => ev(() => document.querySelector('.nav-list [aria-current="page"]')?.getAttribute('aria-label') === '分镜本'), 'away from the Canvas editor')
      await reopenCanvas(created.ids.video)
      for (const id of Object.values(created.ids)) await wait(() => ev(css => Boolean(document.querySelector(css)), node(id)), 'exact native node')
      await screenshot('draft-opened')
      const replacement = await upload('Audit replacement', 'audit-replacement.png', '#bd842d')
      check(replacement.asset.id !== material.assetId && replacement.sha256 !== material.sha256, 'different managed original for human replacement')
      const idsBeforePlacement = new Set((await doc()).nodes.map(n => n.id))
      auditStage = 'manual replacement image placement'
      await openMenu(820, 625)
      await click('.canvas-context-menu button', '从素材添加')
      await click('.canvas-asset-drawer .asset-selection-content__item', 'Audit replacement').catch(() => click('.canvas-asset-drawer button[title*="Audit replacement"]'))
      const replacementNode = await wait(async () => {
        const added = (await doc()).nodes.filter(n => !idsBeforePlacement.has(n.id))
        if (!added.length) return null
        assert.equal(added.length, 1, 'native asset drawer adds exactly one node')
        const [image] = added
        assert.equal(image.type, 'image_generation')
        return image.data.sourceAsset?.status === 'Active' && image
      }, 'human placed replacement ordinary image')
      if (await select('.canvas-asset-drawer button', '关闭素材抽屉')) await pause()
      const videoId = created.ids.video
      auditStage = 'native frame picker and undo/redo'
      await click(node(videoId) + ' [data-canvas-node-interaction-region=content]')
      await click('[data-frame-role="first_frame"] .canvas-frame-slot__select')
      await wait(() => ev(() => Boolean(document.querySelector('[data-canvas-node-picking=true]'))), 'native first frame picker on receipt video')
      await pickFrame(replacementNode.id)
      const replaced = await wait(async () => {
        const graph = await doc()
        return firstFrame(graph, videoId)?.contentIdentity === 'sha256:' + replacement.sha256 && graph
      }, 'human replacement persisted on exact video')
      await click('.canvas-toolbar button', '撤销')
      await wait(async () => firstFrame(await doc(), videoId)?.sourceNodeId === created.ids.image, 'undo restores exact original')
      await click('.canvas-toolbar button', '重做')
      await wait(async () => firstFrame(await doc(), videoId)?.sourceNodeId === replacementNode.id, 'redo restores exact human replacement')
      result.checks.push('native picker, undo and redo on exact MCP-created video')
      auditStage = 'native text takeover'
      const edited = '保留我换上的图，镜头轻轻横移。'
      await editBody(created.ids.text, edited, body)
      const taken = await read()
      const { runId, artifactId } = firstFrame(replaced, videoId).source
      const replacementMaterial = { assetId: replacementNode.data.sourceAsset.assetId, libraryAssetId: replacement.asset.id, sha256: replacement.sha256 }
      assertDraft(taken, { ...created.ids, image: replacementNode.id }, replacementMaterial, edited, { runId, artifactId })
      assert.deepEqual(oldSubgraph(taken, old.ids), oldSubgraph(old.graph, old.ids))
      result.afterTakeover = { revision: taken.revision, nodeIds: taken.nodes.map(n => n.id), edgeIds: taken.edges.map(e => e.id), edited, replacement: replacementMaterial, imageId: replacementNode.id, frame: firstFrame(taken, videoId), graphHash: graphHash(taken) }
      await click(node(videoId) + ' [data-canvas-node-interaction-region=content]')
      await screenshot('after-human-takeover')
    })
    finish()
  }
  const graphHash = graph => createHash('sha256').update(JSON.stringify([graph.nodes, graph.edges])).digest('hex')
  if (phase === 'mcp-restart') {
    const prior = JSON.parse(fs.readFileSync(path.join(output, 'mcp-author-result.json'), 'utf8'))
    const { projectId, workflowId, ids, revision, oldIds } = prior.preTakeover
    const { afterTakeover } = prior
    await withMcp(projectId, async (call, sessionId) => {
      check(prior.mcp.clientId !== result.mcp.clientId, 'cold process uses a newly granted MCP client')
      const read = () => call('canvas_read', { workflowId })
      const before = await read()
      assert.equal(graphHash(before), afterTakeover.graphHash)
      assert.equal(before.revision, afterTakeover.revision)
      assert.equal(findNode(before, ids.text).data.documentText, afterTakeover.edited)
      assert.deepEqual(firstFrame(before, ids.video), afterTakeover.frame)
      result.coldRead = { revision: before.revision, documentText: afterTakeover.edited, frame: afterTakeover.frame, graphHash: graphHash(before) }
      result.checks.push('fresh production MCP read matches all saved nodes and edges, including human text and replacement frame')
      result.compiledColdRead = await compiledDraft(before, { ...ids, image: afterTakeover.imageId }, afterTakeover.edited, identity => call('canvas_preflight', identity))
      const edit = (expectedGraphRevision, documentText, options) => call('canvas_apply', { workflowId, expectedGraphRevision, operations: [{ type: 'edit_text_document', nodeId: ids.text, documentText }] }, options)
      await edit(revision, '不应覆盖用户正文。', { failure: 'canvas_history_revision_conflict' })
      const unchanged = await read()
      assert.deepEqual(unchanged, before)
      const edited = '沿用我换的这张图，镜头缓慢拉远。'
      const applied = await edit(before.revision, edited)
      const after = await read()
      assert.equal(after.revision, applied.graphRevision)
      assert.equal(findNode(after, ids.text).data.documentText, edited)
      assert.deepEqual(after.nodes.filter(n => n.id !== ids.text), before.nodes.filter(n => n.id !== ids.text))
      assert.deepEqual(after.edges, before.edges)
      assert.deepEqual(oldSubgraph(after, oldIds), oldSubgraph(before, oldIds))
      result.continued = { revision: after.revision, textId: ids.text, documentText: edited, videoId: ids.video, frame: firstFrame(after, ids.video), graphHash: graphHash(after) }
      result.checks.push('receipt text ID explicitly reused, human replacement and all other nodes/edges preserved')
      await reopenCanvas(ids.video)
      await screenshot('reopened-graph')

      const inspect = token => call('mcp_operation_read', { operationToken: token })
      const initialSettings = await creative({ type: 'settings' })
      const setReviewPolicy = async reviewPolicy => {
        const { revision: expectedRevision, settings } = await creative({ type: 'settings' })
        await creative({ type: 'saveSettings', operationId: randomUUID(), expectedRevision, settings: { ...settings, reviewPolicy } })
      }
      auditStage = 'canvas approval rejection'
      await setReviewPolicy('manual')
      try {
        const token = randomUUID()
        const rejectableWrite = () => edit(after.revision, 'This isolated edit must be rejected.', { token, failure: 'tool_approval_rejected' })
        const pending = rejectableWrite()
        pending.catch(() => undefined)
        const approval = await wait(async () => {
          const approvals = await creative({ type: 'toolApprovals', projectId, sessionId })
          return approvals.find(item => item.status === 'pending' && item.toolName === 'canvas_apply')
        }, 'bound Canvas tool approval')
        assert.deepEqual(await read(), after)
        await creative({ type: 'resolveToolApproval', operationId: randomUUID(), projectId, sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision: 'reject' })
        const rejected = await pending
        const original = await inspect(token)
        const repeated = await rejectableWrite()
        assert.equal(rejected.execution, 'rejected')
        assert.equal(rejected.effect, 'none')
        assert.equal(original.state, 'rejected')
        assert.equal(original.rejectionCode, 'tool_approval_rejected')
        assert.equal(original.operationId, rejected.operationId)
        assert.equal(repeated.operationId, rejected.operationId)
        assert.equal(repeated.execution, 'rejected')
        assert.equal(repeated.effect, 'none')
        assert.deepEqual(await read(), after)
        const approvals = await creative({ type: 'toolApprovals', projectId, sessionId, includeResolved: true })
        assert.equal(approvals.filter(item => item.toolName === 'canvas_apply').length, 1)
        assert.equal(approvals.find(item => item.id === approval.id)?.status, 'rejected')
        result.approvalRejection = { approvalId: approval.id, nodeId: ids.text, operationId: rejected.operationId, state: original.state, execution: rejected.execution, effect: rejected.effect, code: original.rejectionCode, revision: after.revision, sameTokenReplayed: false, resolution: 'production preload IPC' }
      } finally {
        await setReviewPolicy(initialSettings.settings.reviewPolicy)
      }

      auditStage = 'canvas adoption confirmation loss'
      const created = await call('canvas_create_nodes', { workflowId, expectedGraphRevision: after.revision, nodes: [{ key: 'confirmation-loss', kind: 'image', position: { x: 2650, y: 630 } }] })
      const target = created.nodeIdentityAssignments.find(entry => entry.draftNodeId === 'confirmation-loss')?.permanentNodeId
      assert.ok(target && !findNode(after, target))
      const beforeBinding = await read()
      assert.equal(beforeBinding.revision, created.graphRevision)
      assert.equal(findNode(beforeBinding, target)?.type, 'image_generation')
      assert.equal(findNode(beforeBinding, target).data.sourceAsset, undefined)
      armedAdoption = { workflowId, nodeId: target }
      const token = randomUUID()
      const bind = () => call('canvas_bind_asset', {
        workflowId, nodeId: target, expectedWorkflowRevision: beforeBinding.revision, assetId: prior.preTakeover.material.assetId,
      }, { token, failure: 'native_mcp_outcome_unknown' })
      const unknown = await bind()
      const original = await inspect(token)
      const afterBinding = await read()
      assert.equal(unknown.phase, 'outcome_unknown')
      assert.equal(unknown.execution, 'outcome_unknown')
      assert.equal(unknown.effect, 'unknown')
      assert.equal(original.operationId, unknown.operationId)
      assert.equal(original.state, 'reconciliation_required')
      assert.equal(afterBinding.revision, beforeBinding.revision + 1)
      assert.equal(findNode(afterBinding, target).data.sourceAsset.assetId, prior.preTakeover.material.assetId)
      assert.deepEqual(afterBinding.nodes.filter(n => n.id !== target), beforeBinding.nodes.filter(n => n.id !== target))
      assert.deepEqual(afterBinding.edges, beforeBinding.edges)
      assert.equal(lostAdoptions.length, 1)
      const [durable] = lostAdoptions
      assert.equal(durable.nodeId, target)
      const directRead = await call('generation_read', { runId: durable.runId }, { failure: 'creative_object_not_granted' })
      assert.equal(directRead.execution, 'rejected')
      assert.equal(directRead.effect, 'none')
      // The injected failure hid the run identity from the MCP caller. Keep its grant intact and
      // verify persistence separately through the editor's node view for this exact workflow/node.
      const view = () => ev(req => window.videoTool.getImageGenerationNodeView(req), { workflowId, nodeId: target })
      const nodeView = await view()
      const run = nodeView.runs.find(item => item.id === durable.runId)
      assert.equal(run?.nodeId, target)
      assert.equal(run.purpose, 'asset_adoption')
      assert.equal(run.status, 'succeeded')
      assert.deepEqual(run.artifactIds, [durable.artifactId])
      assert.equal(nodeView.activeArtifact?.id, durable.artifactId)
      assert.equal(nodeView.activeArtifact.contentIdentity, 'sha256:' + prior.preTakeover.material.sha256)
      const repeated = await bind()
      assert.equal(repeated.operationId, unknown.operationId)
      assert.equal(repeated.execution, 'outcome_unknown')
      assert.equal(repeated.effect, 'unknown')
      assert.equal((await inspect(token)).state, 'reconciliation_required')
      assert.deepEqual(await read(), afterBinding)
      assert.deepEqual(await view(), nodeView)
      assert.equal(lostAdoptions.length, 1)
      result.adoptionConfirmationLoss = {
        ...durable, operationId: unknown.operationId, phase: unknown.phase, execution: unknown.execution, effect: unknown.effect,
        state: original.state, diagnostics: unknown.diagnostics.map(item => item.code), revisions: [beforeBinding.revision, afterBinding.revision],
        directMcpRead: directRead.diagnostics.map(item => item.code),
        durableAdoptions: lostAdoptions.length, candidateVerifiedVia: 'production getImageGenerationNodeView IPC', adoptedArtifactActive: true, sameTokenReplayed: false,
      }
    })
    finish()
    return
  }

  if (phase === 'restart') {
    const expected = JSON.parse(fs.readFileSync(path.join(output, 'baseline-result.json'), 'utf8')).afterTakeover
    const actual = await wait(doc, 'saved workflow after restart')
    check(JSON.stringify([expected.nodes, expected.edges]) === JSON.stringify([actual.nodes, actual.edges]), 'same IDs, fields, and edges after process restart')
    await wait(() => ev(() => document.querySelectorAll('.react-flow__node').length >= 3), 'reopened graph')
    await screenshot('reopened-graph')
    finish()
    return
  }
  await click('.nav-list button', '工作台')
  await click('button', '新建任务')
  await wait(() => ev(() => !!document.querySelector('.new-task-dialog input:not([type=radio])')), 'project dialog')
  await type('.new-task-dialog input:not([type=radio])', 'Native authoring audit')
  await click('.workspace-kind-card input[value=canvas]')
  await click('.new-task-dialog button', '创建')
  await wait(doc, 'new workflow')
  if (phase === 'mcp-author') return authorWithMcp()
  const { asset, sha256 } = await upload('Audit original', 'audit-original.png', '#276a9d')
  check(asset?.id, 'managed original uploaded in isolated profile')
  result.input = { assetId: asset.id, sha256, graph: await doc() }
  await openMenu(150, 185)
  result.menu = await ev(() => document.querySelector('.canvas-context-menu').innerText)
  await screenshot('native-context-menu')
  if (!await select('.canvas-context-menu button', '从素材添加')) throw Error('No native context-menu entry to place a managed original as a regular image node')
  await click('.canvas-asset-drawer .asset-selection-content__item', 'Audit original').catch(() => click('.canvas-asset-drawer button[title*="Audit original"]'))
  const image = await wait(async () => (await doc()).nodes.find(n => n.type === 'image_generation'), 'ordinary image with managed original')
  if (await select('.canvas-asset-drawer button', '关闭素材抽屉')) await pause()
  await openMenu(150, 520)
  await click('.canvas-context-menu button', '文本节点')
  const text = await wait(async () => (await doc()).nodes.find(n => n.type === 'text_generation'), 'text node')
  const writeBody = body => editBody(text.id, body)
  await writeBody('镜头缓慢推进，保持主体稳定，最后停住。')
  await openMenu(730, 250)
  await click('.canvas-context-menu button', '视频节点')
  const video = await wait(async () => (await doc()).nodes.find(n => n.type === 'video_generation'), 'native video node')
  await click(node(video.id) + ' [data-canvas-node-interaction-region=content]')
  result.videoControls = await ev(() => [...document.querySelectorAll('.canvas-stage button')].filter(e => e.getClientRects().length).map(e => ({ text: e.textContent.trim(), label: e.getAttribute('aria-label'), title: e.title, disabled: e.disabled })).filter(e => e.text || e.label || e.title))
  await screenshot('video-controls')
  await click('.canvas-stage button[aria-label="视频模式"]')
  await screenshot('video-mode-menu')
  await click('[role=option]', '首帧参考')
  await wait(async () => (await doc()).nodes.find(n => n.id === video.id)?.data.generationMode === 'first_frame', 'first-frame mode')
  const connect = async (source, handle) => {
    await drag(`${node(source.id)} [data-handleid=reference-out]`, `${node(video.id)} [data-handleid=context-in]`)
    await wait(async () => (await doc()).edges.some(e => e.sourceNodeId === source.id && e.targetNodeId === video.id && e.targetHandle === handle), 'persisted ' + handle + ' edge')
  }
  await connect(text, 'prompt')
  await connect(image, 'referenceImages')
  const frameSelector = '[data-frame-role="first_frame"] .canvas-frame-slot__select'
  await click(node(video.id) + ' [data-canvas-node-interaction-region=content]')
  result.beforeFrame = { graph: await doc(), controls: await ev(css => [...document.querySelectorAll(css)].map(e => ({ disabled: e.disabled, label: e.getAttribute('aria-label'), outer: e.closest('.react-flow__node')?.dataset.id })), frameSelector) }
  await click(frameSelector)
  await wait(() => ev(() => !!document.querySelector('[data-canvas-node-picking=true]')), 'native first-frame node picking')
  await screenshot('frame-picker')
  result.framePoint = await pickFrame(image.id)
  result.afterFrame = { error: await ev(() => document.querySelector('.canvas-node-picking__error')?.textContent ?? null), graph: await doc() }
  if (result.afterFrame.error) throw Error(result.afterFrame.error)
  const saved = await wait(async () => {
    const state = await doc()
    return state.nodes.find(n => n.id === video.id)?.data.frameInputs?.slots?.length ? state : null
  }, 'saved native first frame')
  result.saved = saved
  const draft = saved.nodes.find(n => n.id === video.id)
  const slot = draft.data.frameInputs.slots[0]
  const pinned = saved.edges.find(e => e.id === slot.edgeId)
  check(slot.role === 'first_frame' && slot.sourceNodeId === image.id && slot.contentIdentity === `sha256:${result.input.sha256}`, 'native first frame retains the original content identity')
  check(slot.source.kind === 'generation_artifact' && pinned?.binding?.mode === 'pinned' && pinned.binding.runId === slot.source.runId && pinned.binding.artifactId === slot.source.artifactId && pinned.inputRole === slot.role, 'first-frame edge pins the same exact native candidate')
  check(saved.nodes.find(n => n.id === image.id)?.data.sourceAsset?.status === 'Active', 'ordinary image retains the adopted managed source')
  check(draft.data.duration === 5 && draft.data.generationMode === 'first_frame', 'five seconds and first-frame mode persisted')
  check(saved.edges.some(e => e.sourceNodeId === text.id && e.targetNodeId === video.id && e.sourceHandle === 'text' && e.targetHandle === 'prompt'), 'real text to prompt edge')
  check(saved.edges.some(e => e.sourceNodeId === image.id && e.targetNodeId === video.id && e.sourceHandle === 'image' && e.targetHandle === 'referenceImages'), 'real image to referenceImages edge')
  result.preflight = await ev(req => window.videoTool.preflightCanvasNodeGeneration(req), { workflowId: saved.id, nodeId: video.id, expectedWorkflowRevision: saved.revision })
  if (mainInstrumented) {
    assert.equal(result.preflight.ok, false)
    assert.ok(result.preflight.diagnostics.some(diagnostic => diagnostic.code === 'model_unconfigured'))
    const ids = { image: image.id, text: text.id, video: video.id }
    result.compiledInput = await compiledDraft(saved, ids, findNode(saved, text.id).data.documentText,
      identity => ev(req => window.videoTool.preflightCanvasNodeGeneration(req), identity))
  }
  await screenshot('complete-draft')
  await click('.canvas-toolbar button', '撤销')
  const undone = await wait(async () => (await doc()).revision !== saved.revision && await doc(), 'undo persisted')
  check(!undone.nodes.find(n => n.id === video.id)?.data.frameInputs?.slots?.length, 'undo restores the previous frame selection')
  await click('.canvas-toolbar button', '重做')
  await wait(async () => JSON.stringify((await doc()).nodes) === JSON.stringify(saved.nodes) && JSON.stringify((await doc()).edges) === JSON.stringify(saved.edges), 'redo restores the same graph')
  result.checks.push('redo restores identical nodes and edges')
  const replacement = await upload('Audit replacement', 'audit-replacement.png', '#bd842d')
  check(replacement.asset?.id && replacement.sha256 !== result.input.sha256, 'replacement is a distinct managed original')
  await openMenu(820, 625)
  await click('.canvas-context-menu button', '从素材添加')
  await click('.canvas-asset-drawer .asset-selection-content__item', 'Audit replacement').catch(() => click('.canvas-asset-drawer button[title*="Audit replacement"]'))
  const replacementNode = await wait(async () => (await doc()).nodes.find(n => n.type === 'image_generation' && n.id !== image.id && n.data.sourceAsset?.status === 'Active'), 'second ordinary image')
  if (await select('.canvas-asset-drawer button', '关闭素材抽屉')) await pause()
  const readSlot = graph => graph.nodes.find(n => n.id === video.id).data.frameInputs?.slots?.[0]
  await click(node(video.id) + ' [data-canvas-node-interaction-region=content]')
  await click(frameSelector)
  await wait(() => ev(() => !!document.querySelector('[data-canvas-node-picking=true]')), 'replacement picker')
  await pickFrame(replacementNode.id)
  const replaced = await wait(async () => {
    const graph = await doc()
    return readSlot(graph)?.contentIdentity === `sha256:${replacement.sha256}` && graph
  }, 'persisted replacement frame')
  check(readSlot(replaced).sourceNodeId === replacementNode.id, 'same video now reads the human-selected original')
  await click('.canvas-toolbar button', '撤销')
  await wait(async () => readSlot(await doc())?.contentIdentity === slot.contentIdentity, 'undo restores first original')
  await click('.canvas-toolbar button', '重做')
  await wait(async () => readSlot(await doc())?.contentIdentity === `sha256:${replacement.sha256}`, 'redo restores replacement original')
  result.checks.push('human frame replacement undoes and redoes independently')
  const edited = '镜头拉远，最后停住。'
  await writeBody(edited)
  result.afterTakeover = await doc()
  check(result.afterTakeover.nodes.find(n => n.id === text.id)?.data.documentText === edited && readSlot(result.afterTakeover)?.sourceNodeId === replacementNode.id, 'same editable text and video retain both human changes')
  await click(node(video.id) + ' [data-canvas-node-interaction-region=content]')
  await screenshot('after-human-takeover')
  finish()
}).catch(finish)

setTimeout(() => finish(Error('Audit process timed out')), 150000).unref()
import(pathToFileURL(mainEntry).href).catch(finish)
