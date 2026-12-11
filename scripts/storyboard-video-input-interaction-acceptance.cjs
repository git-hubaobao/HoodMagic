'use strict'

// Final packaged App acceptance. Fixtures and a fresh profile stay under tmp/.
// Preparation uses the public API; connection, Run, delete, undo/redo and Save
// use native mouse/keyboard. ProviderChainTestTransport rejects unmatched routes.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const cp = require('node:child_process')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { prepareSession } = require('./text-generation-app-support/session.cjs')

const MODEL = 'doubao-seedance-2-5-260628'
const TASK_PATH = '/api/v3/contents/generations/tasks'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
async function bounded(operation, label, timeout = 15000) {
  let timer
  try { return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 30000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await bounded(Promise.resolve().then(read), label + ' readback', Math.min(8000, Math.max(1, deadline - Date.now())))
    if (value) return value
    await delay(100)
  }
  throw Error('Timeout: ' + label)
}

async function runStoryboardVideoInputInteractionAcceptance(electronLauncher, options = {}) {
  assert.equal(options.packaged, true, 'This acceptance requires a newly packaged App; pass { packaged: true }.')
  const appRoot = path.resolve(__dirname, '../apps/video-tool')
  const executable = path.join(appRoot, 'release/win-unpacked/HoodMagic.exe')
  const asar = path.join(appRoot, 'release/win-unpacked/resources/app.asar')
  const packageIdentity = { executable, executableSha256: sha256(fs.readFileSync(executable)), asar, asarSha256: sha256(fs.readFileSync(asar)) }
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256, 'Packaged App identity changed before launch')
  const session = await prepareSession('storyboard-video-input-ui', { modelId: 'gpt-6.1-sol' })
  try {
  const req = createRequire(path.join(session.appRoot, 'package.json'))
  const rowImageFile = path.join(session.temporary, 'row-reference-original.png')
  const extraImageFile = path.join(session.temporary, 'extra-canvas-original.png')
  const outputVideoFile = path.join(session.temporary, 'controlled-video-result.mp4')
  const rowImage = await req('sharp')({ create: { width: 1024, height: 576, channels: 3, background: '#168777' } }).png().toBuffer()
  const extraImage = await req('sharp')({ create: { width: 1024, height: 576, channels: 3, background: '#ce7938' } }).png().toBuffer()
  fs.writeFileSync(rowImageFile, rowImage); fs.writeFileSync(extraImageFile, extraImage)
  const encoded = cp.spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360:d=8', '-pix_fmt', 'yuv420p', '-n', outputVideoFile],
    { windowsHide: true, timeout: 30000 })
  if (encoded.status !== 0) throw Error('Controlled video fixture encoding failed: ' + String(encoded.stderr || ''))
  const videoBytes = fs.readFileSync(outputVideoFile), fixturePath = path.join(session.temporary, 'provider.json')
  const transportLog = path.join(session.output, 'transport.ndjson')
  fs.writeFileSync(fixturePath, JSON.stringify({ localObjectStorage: true, captureNativeRequests: true, logPath: transportLog,
    routes: [
      { host: 'ark.cn-beijing.volces.com', method: 'POST', path: TASK_PATH, model: MODEL, requestIndex: 1, json: { id: 'storyboard-video-ui-result' } },
      { host: 'ark.cn-beijing.volces.com', method: 'GET', path: TASK_PATH + '/storyboard-video-ui-result',
        json: { id: 'storyboard-video-ui-result', status: 'succeeded', model: MODEL,
          content: { video_url: 'https://storyboard-video-input.invalid/result.mp4' } } },
      { host: 'storyboard-video-input.invalid', method: 'GET', path: '/result.mp4', contentType: 'video/mp4', base64: videoBytes.toString('base64') },
    ] }))
  session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
  const reportFile = path.join(session.output, 'storyboard-video-input-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), packageIdentity, output: session.output, profile: session.profile,
    evidenceClass: 'Final packaged Windows App + native mouse/keyboard + production Main/preload/SQLite + explicit local supplier transport',
    realSupplierCalls: 0, paidCalls: 0, expectedLocalGenerationPosts: 1, exactVideoModel: MODEL,
    fixtureMedia: { rowImageSha256: sha256(rowImage), extraImageSha256: sha256(extraImage), outputVideoSha256: sha256(videoBytes) },
    preparationBoundary: 'Provider/model/Canvas/book/columns/values/reference imports use formal public APIs with only the native file chooser return stubbed. All graph connections, generation, edge deletion, undo/redo, template cancel/save use native input.',
    checks: [], actions: [], captures: [], requests: [] }
  let app, page, pid, identity, accepted, connectedSnapshot, selectedResult, beforeCold
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const requests = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
  const posts = () => requests().filter(row => row.method === 'POST' && row.path === TASK_PATH)
  const evaluate = (fn, arg) => bounded(page.evaluate(fn, arg), 'formal Main API', 15000)
  const graph = () => evaluate(itemId => window.videoTool.getWorkflowForCanvasItem(itemId), identity.itemId)
  const view = () => evaluate(target => window.videoTool.getVideoGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: identity.videoId })
  const preview = () => evaluate(target => window.videoTool.previewCanvasStoryboardInput(target), { workflowId: identity.workflowId, nodeId: identity.videoId })
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const panel = () => page.locator('.canvas-node-composer[data-node-id=' + JSON.stringify(identity.videoId) + ']')
  const capture = async label => { const file = path.join(session.output, label + '.png'); await bounded(page.screenshot({ path: file }), 'capture', 10000); report.captures.push(file); save() }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible', timeout: 15000 }); await locator.scrollIntoViewIfNeeded({ timeout: 5000 })
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: Boolean(element.disabled) } })
    assert.equal(hit.clear, true, 'Covered native click target: ' + label); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    await page.mouse.click(hit.x, hit.y); report.actions.push({ via: 'native-mouse', label, at: new Date().toISOString() }); save()
  }
  const type = async (locator, text, label) => { await click(locator, label); await page.keyboard.press('Control+a'); await page.keyboard.insertText(text) }
  const check = async (id, operation) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.phase = id; report.checks.push(row); save()
    try { Object.assign(row, await bounded(Promise.resolve().then(operation), id, 90000)); row.status = 'Passed' }
    catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); await capture(id + '-failure').catch(() => {}); throw error }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const dismiss = async () => { for (let i = 0; i < 12 && await page.locator('.notification-dismiss:visible').count(); i++) await click(page.locator('.notification-dismiss:visible').first(), 'dismiss notification') }
  const fit = async () => { await page.keyboard.press('Escape'); await dismiss(); await click(page.getByRole('button', { name: 'Fit View', exact: true }), 'fit Canvas'); await delay(200) }
  const selectVideo = async () => {
    await click(node(identity.videoId).locator('.workflow-generator-preview'), 'open ordinary video composer')
    await panel().waitFor({ state: 'visible', timeout: 15000 })
  }
  const cleanComposer = async () => {
    assert.equal(await panel().locator('.media-composer').count(), 1)
    assert.equal(await panel().locator('.canvas-storyboard-recipe').count(), 0)
    const text = await panel().innerText()
    assert.doesNotMatch(text, /恢复原草稿|恢复本地草稿|保留当前输入并断开|保留有效输入|分镜输入更多|正在核对提交|提交结果待确认/u)
    assert.equal(await panel().getByRole('button', { name: /^(更多|恢复|恢复草稿|恢复本地草稿)$/u }).count(), 0)
  }
  const dragConnect = async (sourceId, handle, kind) => {
    await fit()
    const from = node(sourceId).locator(handle), to = node(identity.videoId).locator('.react-flow__handle.target')
    await from.waitFor({ state: 'visible' }); await to.waitFor({ state: 'visible' })
    const a = await from.boundingBox(), b = await to.boundingBox(); assert(a && b)
    const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 }, end = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 18 }); await page.mouse.up()
    const saved = await waitFor(async () => { const current = await graph(); return current.edges.some(edge => edge.sourceNodeId === sourceId && edge.targetNodeId === identity.videoId &&
      (kind === 'shot' ? edge.targetHandle === 'shotInput' : kind === 'text' ? edge.targetHandle === 'prompt' : edge.targetHandle === 'referenceImages')) ? current : undefined }, 'native ' + kind + ' edge persisted')
    const edge = saved.edges.find(edge => edge.sourceNodeId === sourceId && edge.targetNodeId === identity.videoId)
    report.actions.push({ via: 'native-drag', label: 'connect-' + kind, sourceId, edge }); save(); return edge
  }
  const withFile = async (file, operation) => {
    await app.evaluate(({ dialog }, filePath) => { const original = dialog.showOpenDialog; dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original; return { canceled: false, filePaths: [filePath] } } }, file)
    return operation()
  }
  const closeApp = async () => {
    if (!app) return
    const closing = app; app = undefined
    try { await bounded(closing.close(), 'isolated App close', 12000) }
    catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } }
  }
  const launch = async () => {
    app = await bounded(electronLauncher.launch(session.launch), 'packaged App launch', 60000); pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'packaged renderer', 60000)
    page.setDefaultTimeout(15000)
    await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find(value => !value.isDestroyed() && value.webContents.getURL().includes('/renderer/index.html'))
      if (!window) throw Error('Main renderer native window is unavailable')
      const initialNativeBounds = window.getBounds(), initialContentBounds = window.getContentBounds()
      const initialMaximized = window.isMaximized(), initialFullScreen = window.isFullScreen()
      window.setSize(1680, 1080)
      return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath(),
        initialNativeBounds, initialContentBounds, initialMaximized, initialFullScreen, acceptanceNativeBounds: window.getBounds() }
    })
    assert.equal(runtime.packaged, true)
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
    assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(executable).toLowerCase())
    assert.equal(path.resolve(runtime.appPath).toLowerCase(), path.resolve(asar).toLowerCase())
    assert.equal(sha256(fs.readFileSync(asar)), packageIdentity.asarSha256, 'App package changed during acceptance')
    report.runtime = runtime; report.launches = (report.launches || 0) + 1
    report.runtimeHistory = [...report.runtimeHistory || [], { launch: report.launches, ...runtime }]; save()
  }
  try {
    save(); await launch()
    await check('formal-api-fixture-preparation', async () => {
      const imported = await withFile(extraImageFile, () => evaluate(() => window.videoTool.importLocalAssets({ assetType: 'Image', allowMultiple: false })))
      assert.equal(imported.cancelled, false); assert.equal(imported.items.length, 1)
      identity = await evaluate(async asset => {
        const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
        const settings = await api.getSettings()
        await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
          accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret',
          region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true,
          autoCreateSeedanceAsset: false, autoPollAssetActive: false })
        const storage = await api.getObjectStorageConfig()
        if (!storage.enabled || new URL(storage.publicDomain).hostname !== 'storage.provider-chain.invalid')
          throw Error('Isolated fixture storage configuration was not saved.')
        const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
          connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com', apiKey: 'test-provider-chain-synthetic-storyboard-video-ui' })
        const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'doubao-seedance-2-5-260628' })
        await api.setDefaultManagedProviderModel({ registryFingerprint, modelConfigId: model.id, mediaKind: 'video' })
        const title = 'Storyboard video native input acceptance'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(value => value.kind === 'canvas' && value.title === title)
        let graph = await api.getWorkflowForCanvasItem(item.id)
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
          { id: 'ordinary-video', type: 'video_generation', position: { x: 1170, y: 80 }, data: { label: 'Ordinary video target', prompt: 'LOCAL-DRAFT must not replace the row',
            modelConfigId: model.id, generationMode: 'text_only', ratio: '16:9', resolution: '720p', duration: 5,
            generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, seed: 43 } },
          { id: 'first-context', type: 'prompt', position: { x: 420, y: 580 }, data: { label: 'First extra context', text: 'FIRST-CONTEXT paper lantern 318.' } },
          { id: 'second-context', type: 'prompt', position: { x: 800, y: 580 }, data: { label: 'Second extra context', text: 'SECOND-CONTEXT slow orbit 742.' } },
          { id: 'extra-image', type: 'image_asset', position: { x: 40, y: 580 }, data: { assetId: asset.id, name: asset.name,
            assetUrl: asset.assetUrl || asset.url, namespace: 'hoodmagic', status: 'Active' } },
        ] }] })
        if (!receipt.ok) throw Error('Public API fixture command failed: ' + JSON.stringify(receipt))
        graph = await api.getWorkflowForCanvasItem(item.id)
        const source = await api.createStoryboardOnCanvas({ commandId: crypto.randomUUID(), workspaceItemId: item.id, expectedGraphRevision: graph.revision,
          position: { x: 40, y: 20 }, title: 'Input source canonical book' })
        let doc = await api.getStoryboardBook(source.bookId)
        const scalarValues = { aspectRatio: '9:16', resolution: '720p', durationSeconds: 8, generateAudio: false }
        for (const key of Object.keys(scalarValues)) if (!doc.columns.some(column => column.binding.kind === 'parameter' && column.binding.parameterKey === key)) {
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'video-ui-fixture', bookId: source.bookId, guard: { structureRevision: doc.book.structureRevision },
            operation: { kind: 'insertColumn', column: { title: 'Row ' + key, kind: 'parameter', binding: { kind: 'parameter', parameterKey: key }, options: [] } } })
          doc = await api.getStoryboardBook(source.bookId)
        }
        const row = doc.rows[0], visual = doc.columns.find(column => column.binding.kind === 'prompt' && column.binding.role === 'visual')
        const values = [{ cellId: doc.cells.find(cell => cell.rowId === row.rowId && cell.columnId === visual.columnId).cellId,
          value: { kind: 'text', text: 'ROW-VISUAL teal harbor crane 927.' } }]
        for (const [key, value] of Object.entries(scalarValues)) {
          const column = doc.columns.find(column => column.binding.kind === 'parameter' && column.binding.parameterKey === key)
          values.push({ cellId: doc.cells.find(cell => cell.rowId === row.rowId && cell.columnId === column.columnId).cellId, value: { kind: 'scalar', value } })
        }
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'video-ui-fixture', bookId: source.bookId,
          guard: { cells: values.map(value => ({ cellId: value.cellId, expectedValueRevision: doc.cells.find(cell => cell.cellId === value.cellId).valueRevision })) },
          operation: { kind: 'batchSetValues', values } })
        doc = await api.getStoryboardBook(source.bookId)
        await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'video-ui-fixture', bookId: source.bookId,
          guard: { defaultsRevision: doc.book.defaultsRevision }, operation: { kind: 'setDefaults', globalContext: 'STYLE-CONTEXT restrained documentary.',
            defaults: { configuration: { aspectRatio: '4:3', resolution: '720p', durationSeconds: 6, generateAudio: false } } } })
        doc = await api.getStoryboardBook(source.bookId)
        const imageColumn = doc.columns.find(column => column.kind === 'image' && column.binding.kind === 'reference')
        const reference = doc.cells.find(cell => cell.rowId === row.rowId && cell.columnId === imageColumn.columnId)
        const preferences = { columns: doc.columns.map(column => ({ columnId: column.columnId, width: 180, hidden: column.columnId !== visual.columnId && column.columnId !== imageColumn.columnId })),
          rowHeight: 'compact', rowHeights: {}, search: '', sort: 'manual' }
        await api.saveStoryboardViewPreferences({ bookId: source.bookId, hostId: 'canvas:' + source.workflowId + ':' + source.nodeId, preferences })
        await api.setActiveWorkspaceItem(item.id)
        graph = await api.getWorkflowForCanvasItem(item.id)
        const find = label => graph.nodes.find(node => node.data.label === label).id
        return { itemId: item.id, workflowId: graph.id, videoId: find('Ordinary video target'), firstContextId: find('First extra context'),
          secondContextId: find('Second extra context'), imageId: graph.nodes.find(node => node.type === 'image_asset' && node.data.assetId === asset.id).id,
          modelConfigId: model.id, extraAssetId: asset.id, sourceNodeId: source.nodeId, bookId: source.bookId, rowId: row.rowId,
          referenceTarget: { bookId: reference.bookId, rowId: reference.rowId, columnId: reference.columnId, cellId: reference.cellId },
          rowPrompt: 'STYLE-CONTEXT restrained documentary.\n\nROW-VISUAL teal harbor crane 927.',
          fullPrompt: 'STYLE-CONTEXT restrained documentary.\n\nROW-VISUAL teal harbor crane 927.\n\nFIRST-CONTEXT paper lantern 318.\n\nSECOND-CONTEXT slow orbit 742.',
          configuration: scalarValues }
      }, imported.items[0])
      const importedRow = await withFile(rowImageFile, () => evaluate(async target => {
        const doc = await window.videoTool.getStoryboardBook(target.bookId), cell = doc.cells.find(cell => cell.cellId === target.cellId)
        await window.videoTool.importStoryboardCellMedia({ commandId: crypto.randomUUID(), target, expectedValueRevision: cell.valueRevision, role: 'reference_image' })
        return window.videoTool.getStoryboardCellPreviews(target)
      }, identity.referenceTarget))
      assert.equal(importedRow.length, 1); assert.equal(importedRow[0].source.availability, 'available')
      identity.rowReferenceContentId = importedRow[0].source.contentId; report.identity = identity
      await page.reload(); await page.locator('.app-settings-button').waitFor(); await click(page.getByRole('button', { name: '工作台', exact: true }), 'open Canvas workbench')
      await node(identity.videoId).waitFor(); await fit(); await capture('01-formal-api-fixture')
      return { via: 'formal-public-API-preparation', nativeFileChooserStubbed: true, identity, generationPosts: posts().length }
    })
    await check('native-shot-connection-projects-row-inputs-ordinary-video', async () => {
      const edge = await dragConnect(identity.sourceNodeId, '.react-flow__handle[data-handleid=' + JSON.stringify('shot:' + identity.rowId) + ']', 'shot')
      assert.deepEqual(edge.binding, { mode: 'storyboard_row', sourceNodeId: identity.sourceNodeId, bookId: identity.bookId, rowId: identity.rowId, policy: 'follow_latest' })
      const doc = await graph(), target = doc.nodes.find(node => node.id === identity.videoId)
      assert.equal(target.data.modelConfigId, identity.modelConfigId); assert.equal(target.data.generationMode, 'reference')
      await selectVideo(); await waitFor(async () => await panel().locator('textarea[aria-label="提示词"]').inputValue() === identity.rowPrompt, 'row prompt automatically projected')
      await cleanComposer(); const text = await panel().innerText(); assert(text.includes('全能参考')); assert(text.includes('9:16')); assert(/720p/iu.test(text)); assert(/8(?:秒|s)/u.test(text))
      const effective = await preview(); assert.equal(effective.prompt, identity.rowPrompt); assert.equal(effective.state, 'ready', JSON.stringify(effective.diagnostics))
      for (const [key, value] of Object.entries(identity.configuration)) assert.equal(effective.configuration[key], value)
      assert.equal(Object.hasOwn(effective.configuration, 'seed'), false, 'The dormant target seed must not enter the row preview')
      assert.equal(effective.configuration.mode, 'reference'); assert.equal(effective.references[0].source.contentId, identity.rowReferenceContentId)
      await capture('02-native-shot-ordinary-video-row-inputs'); return { via: 'native-drag-and-UI', edge, effective }
    })
    await check('native-extra-image-and-two-text-edges-preflight', async () => {
      const image = await dragConnect(identity.imageId, '.react-flow__handle.source', 'image')
      const first = await dragConnect(identity.firstContextId, '.react-flow__handle.source', 'text')
      const second = await dragConnect(identity.secondContextId, '.react-flow__handle.source', 'text')
      assert(first.order < second.order, 'Text context order must follow native connection order')
      const saved = await graph(), effective = await preview()
      assert.equal(effective.prompt, identity.fullPrompt); assert.equal(effective.contextPrompt, 'FIRST-CONTEXT paper lantern 318.\n\nSECOND-CONTEXT slow orbit 742.')
      const preflight = await evaluate(target => window.videoTool.preflightCanvasNodeGeneration(target), { workflowId: identity.workflowId, nodeId: identity.videoId, expectedWorkflowRevision: saved.revision })
      assert.equal(preflight.ok, true, JSON.stringify(preflight.diagnostics)); assert.equal(preflight.mediaKind, 'video'); assert.equal(posts().length, 0)
      await selectVideo(); await waitFor(async () => await panel().locator('textarea[aria-label="提示词"]').inputValue() === identity.fullPrompt, 'all context projected in normal prompt editor')
      const edited = identity.fullPrompt.replace('ROW-VISUAL teal harbor crane 927.', 'ROW-VISUAL edited teal harbor crane 927.')
        .replace('FIRST-CONTEXT paper lantern 318.', 'FIRST-CONTEXT edited paper lantern 318.')
      await type(panel().locator('textarea[aria-label="提示词"]'), edited, 'paste across row and connected context text')
      await page.keyboard.press('Tab')
      await waitFor(async () => (await preview()).prompt === edited, 'edited whole prompt saved without duplicated context')
      await type(panel().locator('textarea[aria-label="提示词"]'), identity.fullPrompt, 'restore exact fixture prompt through ordinary editor')
      await page.keyboard.press('Tab')
      await waitFor(async () => (await preview()).prompt === identity.fullPrompt, 'restored prompt saved without duplicated context')
      await cleanComposer(); await capture('03-native-all-inputs-preflight')
      return { via: 'native-drag-and-prompt-paste; formal-read-only-preview-and-preflight', edges: [image, first, second], preflight, effective, wholePromptEditWithoutDuplication: true,
        finalFrozenReferences: 'Validated in the next native controlled generation; public preview intentionally lists only canonical row references.' }
    })
    await check('single-native-run-final-frozen-inputs-selected-video', async () => {
      await click(panel().locator('button.media-composer__send[data-action="run"]'), 'single native controlled video Generate')
      const result = await waitFor(async () => { const state = await view(), run = state.runs[0];
        if (run && ['failed', 'cancelled', 'interrupted', 'submission_unknown'].includes(run.status)) throw Error('Controlled video failed: ' + JSON.stringify(run.error || run.status))
        return run?.status === 'succeeded' && state.selection?.artifactId && state.activeArtifact ? state : undefined }, 'controlled video selected result', 70000)
      accepted = result.runs[0]; const snapshot = accepted.graphSnapshot
      assert.equal(accepted.nodeId, identity.videoId); assert.equal(accepted.owner.kind, 'canvas'); assert.equal(snapshot.prompt.text, identity.fullPrompt)
      assert.deepEqual(snapshot.references.map(reference => reference.contentHash), [sha256(rowImage), sha256(extraImage)])
      assert.equal(snapshot.references[0].source.contentId, identity.rowReferenceContentId)
      assert.equal(snapshot.references.length, 2); assert.equal(new Set(snapshot.references.map(reference => reference.contentIdentity)).size, 2)
      assert.equal(snapshot.model.modelConfigId, identity.modelConfigId); assert.equal(snapshot.configuration.generationMode, 'reference')
      assert.equal(snapshot.configuration.ratio, '9:16'); assert.equal(snapshot.configuration.resolution, '720p'); assert.equal(snapshot.configuration.duration, 8)
      assert.equal(Object.hasOwn(snapshot.configuration, 'seed'), false, 'An unsupported seed or dormant local seed must not enter the accepted input')
      const submission = posts(); assert.equal(submission.length, 1); assert.equal(submission[0].matched, true); assert.equal(submission[0].nativeBody.model, MODEL)
      const uploads = requests().filter(request => request.method === 'PUT' && request.host === 'storage.provider-chain.invalid')
      assert.equal(uploads.length, 2, 'Each distinct original must be uploaded once before the only generation submission')
      assert(uploads.every(upload => upload.matched === true && upload.size > 0 && upload.mimeType === 'image/png'))
      assert.equal(Object.hasOwn(submission[0].nativeBody, 'seed'), false, 'Unsupported seed must not enter the local provider request')
      assert(submission[0].nativeBody.content.some(part => part.type === 'text' && part.text === identity.fullPrompt))
      const submittedImages = submission[0].nativeBody.content.filter(part => part.type === 'image_url')
      assert.equal(submittedImages.length, 2)
      assert.deepEqual(submittedImages.map(part => part.role), ['reference_image', 'reference_image'])
      for (const [index, bytes] of [rowImage, extraImage].entries()) {
        const locator = new URL(submittedImages[index].image_url.url)
        assert.equal(locator.protocol, 'https:'); assert.equal(locator.hostname, 'storage.provider-chain.invalid')
        assert(locator.pathname.includes(sha256(bytes)), 'Final native URL must identify the exact registered original hash')
      }
      assert.equal(submission[0].nativeBody.resolution, '720p'); assert.equal(submission[0].nativeBody.ratio, '9:16')
      assert.equal(submission[0].nativeBody.duration, 8); assert.equal(submission[0].nativeBody.generate_audio, false)
      assert.doesNotMatch(JSON.stringify(submission[0].nativeBody), /hoodmagic-|file:|blob:|data:image|LOCAL-DRAFT/u)
      selectedResult = { selection: result.selection, artifact: result.activeArtifact, runId: accepted.id }
      assert.equal(result.activeArtifact.mediaKind, 'video'); await capture('04-native-generated-selected-video')
      report.accepted = { id: accepted.id, inputSnapshot: accepted.inputSnapshot, configurationSnapshot: accepted.configurationSnapshot, graphSnapshot: snapshot }
      return { via: 'one-native-Generate; local-only-provider-transport', runId: accepted.id, selectedResult, finalSnapshot: snapshot, nativeRequest: submission[0], localGenerationPosts: 1, realSupplierCalls: 0 }
    })
    await check('native-shot-disconnect-clears-inputs-preserves-other-edges-result', async () => {
      await fit(); connectedSnapshot = await graph()
      const shot = connectedSnapshot.edges.find(edge => edge.targetNodeId === identity.videoId && edge.targetHandle === 'shotInput')
      const edge = page.locator('.react-flow__edge[data-id=' + JSON.stringify(shot.id) + ']')
      const point = await edge.locator('.react-flow__edge-path').evaluate(element => { const at = element.getPointAtLength(element.getTotalLength() * .38), matrix = element.getScreenCTM();
        const point = new DOMPoint(at.x, at.y).matrixTransform(matrix); return { x: point.x, y: point.y } })
      await page.mouse.click(point.x, point.y); await waitFor(async () => /\bselected\b/u.test(await edge.getAttribute('class')), 'only shot edge selected')
      assert.equal(await page.locator('.react-flow__node.selected').count(), 0, 'Deleting an edge must not delete selected nodes')
      await page.keyboard.press('Delete'); report.actions.push({ via: 'native-mouse-keyboard', label: 'delete-only-shot-edge', edgeId: shot.id })
      const cleared = await waitFor(async () => { const doc = await graph(); return !doc.edges.some(edge => edge.id === shot.id) ? doc : undefined }, 'native disconnect persisted')
      const data = cleared.nodes.find(node => node.id === identity.videoId).data
      assert.equal(data.prompt, ''); assert.equal(data.storyboardInput, undefined); assert.equal(data.seed, undefined); assert.equal(data.duration, 5); assert.equal(data.ratio, '16:9')
      assert.equal(data.modelConfigId, identity.modelConfigId)
      assert.deepEqual(cleared.edges, connectedSnapshot.edges.filter(edge => edge.id !== shot.id)); assert.equal(cleared.nodes.length, connectedSnapshot.nodes.length)
      const after = await view(); assert.deepEqual(after.selection, selectedResult.selection); assert.deepEqual(after.activeArtifact, selectedResult.artifact)
      assert.deepEqual(after.runs.find(run => run.id === accepted.id).graphSnapshot, accepted.graphSnapshot)
      await capture('05-native-disconnect-keeps-result-other-inputs'); return { via: 'native-edge-click-and-Delete', shotEdgeId: shot.id, targetData: data, remainingEdges: cleared.edges, selection: after.selection }
    })
    await check('native-undo-redo-restores-exact-shot-input-and-selection', async () => {
      const connectedData = connectedSnapshot.nodes.find(node => node.id === identity.videoId).data
      await click(page.locator('.canvas-toolbar button[aria-label^="撤销"]'), 'undo shot disconnection')
      await waitFor(async () => { const doc = await graph(); return JSON.stringify(doc.edges) === JSON.stringify(connectedSnapshot.edges) && JSON.stringify(doc.nodes.find(node => node.id === identity.videoId).data) === JSON.stringify(connectedData) }, 'undo restored shot recipe')
      await click(page.locator('.canvas-toolbar button[aria-label^="重做"]'), 'redo shot disconnection')
      await waitFor(async () => { const doc = await graph(); return !doc.edges.some(edge => edge.targetNodeId === identity.videoId && edge.targetHandle === 'shotInput') && doc.nodes.find(node => node.id === identity.videoId).data.prompt === '' }, 'redo clears shot recipe')
      await click(page.locator('.canvas-toolbar button[aria-label^="撤销"]'), 'restore shot for cold restart')
      await waitFor(async () => JSON.stringify((await graph()).edges) === JSON.stringify(connectedSnapshot.edges), 'final undo restored edges')
      const after = await view(); assert.deepEqual(after.selection, selectedResult.selection); assert.deepEqual(after.activeArtifact, selectedResult.artifact)
      assert.equal((await preview()).prompt, identity.fullPrompt); assert.equal(posts().length, 1); await capture('06-native-undo-redo-restored')
      return { via: 'native-toolbar', undoRedoAndFinalUndo: true, selectedResultPreserved: true, generationPosts: posts().length }
    })
    await check('native-template-direct-cancel-and-single-save', async () => {
      await page.keyboard.press('Escape'); await click(page.getByRole('button', { name: '保存模板', exact: true }), 'open Canvas template metadata')
      const dialog = page.locator('.template-editor-dialog'); await dialog.waitFor()
      await type(dialog.locator('input[required]'), 'Native one-save storyboard video', 'edit template name')
      assert.equal(await dialog.getByRole('button', { name: '保存', exact: true }).count(), 1)
      await click(dialog.getByRole('button', { name: '取消', exact: true }), 'cancel Canvas template directly')
      await dialog.waitFor({ state: 'detached' }); assert.equal(await page.locator('.template-confirm').count(), 0)
      await click(page.getByRole('button', { name: '保存模板', exact: true }), 'reopen retained Canvas template metadata'); await dialog.waitFor()
      assert.equal(await dialog.locator('input[required]').inputValue(), 'Native one-save storyboard video')
      await click(dialog.getByRole('button', { name: '保存', exact: true }), 'single Canvas template Save')
      await dialog.waitFor({ state: 'detached', timeout: 45000 })
      assert.equal(await page.locator('.template-transfer-dialog,.template-confirm').count(), 0)
      const templates = await evaluate(() => window.videoTool.queryWorkbenchTemplates({ kind: 'canvas' }))
      assert.equal(templates.total, 1); assert.equal(templates.items[0].title, 'Native one-save storyboard video'); assert.equal(templates.items[0].version, 1)
      report.templateId = templates.items[0].id; await capture('07-native-template-single-save')
      return { via: 'native-mouse-keyboard; formal-read-only-template-query', directCancel: true, singleSave: true, template: templates.items[0], generationPosts: posts().length }
    })
    await check('packaged-app-restart-restores-canonical-input-result-template', async () => {
      beforeCold = { graph: await graph(), view: await view(), book: await evaluate(bookId => window.videoTool.getStoryboardBook(bookId), identity.bookId), posts: posts().length }
      await closeApp(); await launch(); await click(page.getByRole('button', { name: '工作台', exact: true }), 'open cold Canvas'); await node(identity.videoId).waitFor(); await fit()
      const after = { graph: await graph(), view: await view(), book: await evaluate(bookId => window.videoTool.getStoryboardBook(bookId), identity.bookId) }
      assert.deepEqual(after.graph.nodes, beforeCold.graph.nodes); assert.deepEqual(after.graph.edges, beforeCold.graph.edges); assert.deepEqual(after.book, beforeCold.book)
      assert.deepEqual(after.view.selection, beforeCold.view.selection); assert.deepEqual(after.view.activeArtifact, beforeCold.view.activeArtifact)
      assert.deepEqual(after.view.runs.find(run => run.id === accepted.id).graphSnapshot, accepted.graphSnapshot)
      await selectVideo(); await waitFor(async () => await panel().locator('textarea[aria-label="提示词"]').inputValue() === identity.fullPrompt, 'cold ordinary composer prompt')
      await cleanComposer(); assert.equal((await preview()).prompt, identity.fullPrompt)
      const detail = await evaluate(id => window.videoTool.getWorkbenchTemplate(id), report.templateId); assert.equal(detail.versions.length, 1)
      await delay(400); assert.equal(posts().length, beforeCold.posts); await capture('08-cold-packaged-input-result-restored')
      return { via: 'actual-App-close-relaunch; native-UI-and-formal-read-only-API', graphRestored: true, canonicalBookRestored: true,
        frozenRunAndSelectedVideoRestored: true, templateVersions: detail.versions.length, generationPostsAfterRestart: posts().length - beforeCold.posts }
    })
    report.requests = requests(); assert.equal(posts().length, 1)
    assert(report.requests.every(request => request.matched === true), 'An unconfigured fixture route was attempted')
    assert(report.requests.every(request => ['ark.cn-beijing.volces.com', 'storage.provider-chain.invalid', 'storyboard-video-input.invalid'].includes(request.host)))
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (page) { await capture('failure').catch(() => {}); const text = await bounded(page.locator('body').innerText(), 'failure DOM', 5000).catch(() => 'Unavailable'); fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), text) }
  } finally {
    await closeApp(); report.requests = requests(); report.localGenerationPosts = posts().length
    report.finishedAt = new Date().toISOString(); save()
  }
  return { status: report.status, report: reportFile, output: session.output, packageIdentity, realSupplierCalls: 0, localGenerationPosts: report.localGenerationPosts,
    checks: report.checks.map(({ id, status }) => ({ id, status })), error: report.error }
  } finally { await session.close() }
}

module.exports = { runStoryboardVideoInputInteractionAcceptance }
if (require.main === module) {
  const playwrightPath = process.env.HOODMAGIC_PLAYWRIGHT_MODULE || 'playwright'
  runStoryboardVideoInputInteractionAcceptance(require(playwrightPath)._electron, {
    packaged: process.argv.includes('--packaged'), expectedAsarSha256: process.argv.find(arg => arg.startsWith('--expected-asar='))?.slice('--expected-asar='.length),
  }).then(result => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); if (result.status !== 'Passed') process.exitCode = 1 },
    error => { process.stderr.write(String(error.stack || error) + '\n'); process.exitCode = 1 })
}
