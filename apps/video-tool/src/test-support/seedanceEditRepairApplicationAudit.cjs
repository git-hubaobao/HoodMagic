'use strict'
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (root, target) => {
  const relative = path.relative(root, target)
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
}
if (!inside(path.join(config.root, 'tmp'), config.profile) ||
    !inside(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) {
  throw Error('An isolated workspace fixture/profile/output is required')
}
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { phase: config.phase, checks: [], network: [], receipts: [] }
let finished = false
const done = error => {
  if (finished) return
  finished = true
  result.status = error ? 'Failed' : 'Passed'
  if (error) result.error = String(error.stack || error)
  fs.writeFileSync(path.join(config.output, `${config.phase}-result.json`), JSON.stringify(result, null, 2))
  app.exit(error ? 1 : 0)
}
process.on('uncaughtException', done)
process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected real network request')))
const wait = async (read, label, limit = 45000) => {
  const start = Date.now()
  for (;;) {
    const value = await read()
    if (value) return value
    if (Date.now() - start > limit) throw Error(`Timed out: ${label}`)
    await new Promise(accept => setTimeout(accept, 100))
  }
}
const evaluate = (window, fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
const posts = () => fs.existsSync(config.requestLog)
  ? fs.readFileSync(config.requestLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
    .filter(row => row.method === 'POST' && row.path === '/api/v3/contents/generations/tasks')
  : []
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.network.push({ method: details.method })
    callback({ cancel: true })
  })
  const main = await wait(() => BrowserWindow.getAllWindows().find(window =>
    /\/renderer\/index.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()), 'production main window')
  await wait(() => evaluate(main, () => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'main bridge')
  const open = async request => {
    await evaluate(main, request => window.videoTool.openCanvasMediaWindow(request), request)
    const child = await wait(() => BrowserWindow.getAllWindows().find(window =>
      /canvas-media-window.html/.test(window.webContents.getURL()) && !window.webContents.isLoading()), 'independent Canvas editor')
    await wait(() => evaluate(child, () => Boolean(window.canvasMediaWindow && document.querySelector('.video-advanced-editor'))), 'editor bridge and component')
    child.webContents.setBackgroundThrottling(false)
    return child
  }
  const stateFile = path.join(config.output, 'restart-state.json')
  if (config.phase === 'restart') {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8')), before = posts().length
    const child = await open(state.request)
    const view = await evaluate(child, () => window.canvasMediaWindow.readSession())
    if (view.submission?.status !== 'acceptance_unknown') throw Error('Unknown receipt did not survive process restart')
    const replay = await evaluate(child, async draft => {
      const api = window.canvasMediaWindow, session = await api.readSession()
      return api.submit({ commandId: 'must-not-redispatch-after-restart', draft, expectedDraftRevision: session.draftRevision })
    }, state.draft)
    await evaluate(child, () => window.canvasMediaWindow.recoverSubmission())
    if (replay.status !== 'acceptance_unknown' || posts().length !== before) throw Error('Restart recovery redispatched generation')
    result.checks.push('unknown-acceptance-process-restart-query-only')
    done()
    return
  }
  const configured = await evaluate(main, async video => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official',
      connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com',
      apiKey: 'test-provider-chain-synthetic-edit',
    })
    const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'doubao-seedance-2-5-260628' })
    const settings = await api.getSettings()
    await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key',
      accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret',
      region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid',
      generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false })
    const item = await api.createWorkspaceItem({ kind: 'canvas', title: 'Seedance edit submission fixture' })
    const state = await api.getSessionState()
    const owner = state.workspaceItems.find(candidate => candidate.title === 'Seedance edit submission fixture')
    const workflow = await api.getWorkflowForCanvasItem(owner.id)
    const upload = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video', name: 'Fixed original',
      fileName: 'original.mp4', mimeType: 'video/mp4', bytes: Uint8Array.from(atob(video), char => char.charCodeAt(0)).buffer })
    const receipt = await api.applyCanvasCommand({ commandId: 'seedance-fixture-source', workflowId: workflow.id,
      expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{
        id: 'fixture-video', type: 'video_asset', position: { x: 0, y: 0 },
        data: { assetId: upload.asset.id, assetUrl: upload.asset.assetUrl, name: upload.asset.name, status: upload.asset.status, namespace: 'hoodmagic' },
      }] }] })
    if (!receipt.ok) throw Error(`Source graph rejected: ${JSON.stringify(receipt)}`)
    return { request: { workspaceItemId: owner.id, workflowId: workflow.id, nodeId: receipt.result.nodeIdentityAssignments[0].permanentNodeId,
      source: { kind: 'asset', assetId: upload.asset.id }, target: { kind: 'derived' }, initialMode: 'edit' }, modelConfigId: model.id }
  }, config.video)
  let child = await open(configured.request)
  const draft = { kind: 'video', operationDraft: { source: configured.request.source, modelConfigId: configured.modelConfigId,
    prompt: '编辑视频：删除背景中的对象。', duration: 5, resolution: '720p', aspectRatio: '16:9',
    outputFormat: 'mp4', direction: 'forward', generateAudio: false, watermark: false } }
  const save = value => evaluate(child, async draft => {
    const api = window.canvasMediaWindow, session = await api.readSession()
    return api.saveDraft({ draft, expectedDraftRevision: session.draftRevision })
  }, value)
  const submit = (commandId, value) => evaluate(child, async (commandId, draft) => {
    const api = window.canvasMediaWindow, session = await api.readSession()
    return api.submit({ commandId, draft, expectedDraftRevision: session.draftRevision })
  }, commandId, value)
  const completed = async wanted => wait(async () => {
    const receipt = await evaluate(child, () => window.canvasMediaWindow.recoverSubmission())
    result.lastReceipt = receipt
    if (receipt.runStatus === 'failed' && wanted !== 'failed') throw Error(`Run unexpectedly failed: ${JSON.stringify(receipt)}`)
    return receipt.runStatus === wanted ? receipt : undefined
  }, `run ${wanted}`)
  await save(draft)
  const [first, duplicate] = await Promise.all([submit('plain', draft), submit('plain', draft)])
  if (first.runId !== duplicate.runId) throw Error('Duplicate click dispatched a different run')
  result.receipts.push(await completed('succeeded'))
  await submit('plain', draft)
  if (posts().length !== 1) throw Error('Repeated plain command generated twice')
  const wire = posts()[0].nativeBody
  if (wire.omni_reference_task_type !== 'edit' || wire.ratio !== 'adaptive' || wire.duration !== -1 ||
      wire.content.filter(item => item.role === 'reference_video').length !== 1 || 'mask' in wire) throw Error('Plain native edit wire mismatch')
  result.checks.push('production-main-normalizes-inherited-draft', 'duplicate-command-one-native-post', 'plain-result-owned-by-original-canvas')
  const annotation = await evaluate(child, async source => {
    const api = window.canvasMediaWindow, frame = await api.captureVideoAnnotationFrame({ source, timestamp: 1 })
    return api.saveVideoAnnotationDocument({ source, keyframes: [{ frameId: frame.id,
      objects: [{ id: 'rectangle', type: 'rectangle', color: '#ff0000', width: .01, points: [{ x: .1, y: .1 }, { x: .4, y: .4 }] }] }],
      editRange: { startSeconds: 1, endSeconds: 3 } })
  }, configured.request.source)
  const annotated = { ...draft, operationDraft: { ...draft.operationDraft, prompt: '编辑视频：修改标注对象的颜色。',
    annotationDocument: annotation, editRange: { startSeconds: 1, endSeconds: 3 } } }
  await save(annotated)
  await submit('explicit-refusal', annotated)
  result.receipts.push(await completed('failed'))
  const failed = await evaluate(child, () => window.canvasMediaWindow.readSession())
  if (failed.submission.status !== 'failed' || failed.draft.operationDraft.annotationDocument.id !== annotation.id) throw Error('Refusal lost retryability or annotations')
  await submit('explicit-retry', annotated)
  result.receipts.push(await completed('succeeded'))
  const annotatedWire = posts()[2].nativeBody
  if (annotatedWire.content.filter(item => item.role === 'reference_image').length !== 1 ||
      !annotatedWire.content[0].text.includes('1.000 秒') || 'mask' in annotatedWire ||
      'annotationDocument' in annotatedWire) throw Error('Annotation wire/ordinal mismatch')
  result.checks.push('explicit-provider-refusal-keeps-draft-and-allows-retry', 'real-ffmpeg-sharp-annotation-reference-wire')
  const unknownDraft = { ...annotated, operationDraft: { ...annotated.operationDraft, prompt: '编辑视频：替换背景颜色。' } }
  await save(unknownDraft)
  await submit('lost-receipt', unknownDraft)
  result.receipts.push(await completed('submission_unknown'))
  if (posts().length !== 4) throw Error('Unexpected native create count')
  fs.writeFileSync(stateFile, JSON.stringify({ request: configured.request, draft: unknownDraft }, null, 2))
  // The close IPC can destroy its sender before executeJavaScript resolves.
  // Native close exercises the same production close/lifecycle handler.
  child.close()
  await wait(() => child.isDestroyed(), 'editor close')
  child = await open(configured.request)
  const recovered = await evaluate(child, () => window.canvasMediaWindow.readSession())
  if (recovered.submission.status !== 'acceptance_unknown' ||
      recovered.draft.operationDraft.annotationDocument.id !== annotation.id) throw Error('Reopen lost unknown receipt/annotation')
  await submit('blocked-new-command', unknownDraft)
  await evaluate(child, () => window.canvasMediaWindow.recoverSubmission())
  if (posts().length !== 4) throw Error('Unknown recovery generated again')
  for (const surface of [{ width: 1440, height: 900, zoom: 1 }, { width: 1024, height: 768, zoom: 1.25 }]) {
    child.setSize(surface.width, surface.height)
    child.webContents.setZoomFactor(surface.zoom)
    await new Promise(accept => setTimeout(accept, 250))
    fs.writeFileSync(path.join(config.output, `editor-${surface.width}-${surface.zoom}.png`), (await child.webContents.capturePage()).toPNG())
  }
  result.checks.push('window-reopen-preserves-draft-annotation-and-unknown-lock', 'unknown-recovery-no-native-post')
  if (result.network.length) throw Error('Renderer attempted external network')
  done()
}).catch(done)
import(pathToFileURL(path.join(config.buildDirectory, 'main/index.js')).href).catch(done)
