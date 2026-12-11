'use strict'

// Import-safe, explicitly invoked acceptance helper. No credential reads, App
// launch, media creation or supplier calls happen when this module is required.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const { safeError, redactRequestIdentifiers } = require('./text-generation-live-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
const EXACT_MODEL = 'doubao-seed-2-1-pro-260628'
const LITE_MODEL = 'doubao-seed-2-1-lite-260915'
const OFFICIAL_BASE = 'https://ark.cn-beijing.volces.com/api/v3'
const HOST = new URL(OFFICIAL_BASE).hostname
const GENERATION_PATH = '/api/v3/chat/completions'
const SYNTHETIC_KEY = 'provider-chain-synthetic-exact-pro-video'
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function waitFor(operation, label, timeout = 20000) {
  const started = Date.now()
  for (;;) {
    const result = await operation()
    if (result) return result
    if (Date.now() - started > timeout) throw Object.assign(Error(label), { code: 'acceptance_wait_timeout' })
    await delay(100)
  }
}

function prepareMedia(directory) {
  const ffmpeg = appRequire.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const videoFile = path.join(directory, 'non-sensitive-blue.mp4')
  const audioFile = path.join(directory, 'non-sensitive-sine.wav')
  const encode = args => {
    const result = spawnSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true, timeout: 30000 })
    assert.equal(result.status, 0, 'Synthetic fixture encoding failed')
  }
  encode(['-f', 'lavfi', '-i', 'color=c=blue:s=160x120:r=8:d=5', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-n', videoFile])
  encode(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', '-n', audioFile])
  const video = fs.readFileSync(videoFile), audio = fs.readFileSync(audioFile)
  return { video, audio, facts: {
    video: { name: path.basename(videoFile), mimeType: 'video/mp4', bytes: video.length, sha256: digest(video), width: 160, height: 120, durationSeconds: 5, audioTrack: false },
    audio: { name: path.basename(audioFile), mimeType: 'audio/wav', bytes: audio.length, sha256: digest(audio), durationSeconds: 2, sampleRate: 24000, channels: 1 },
  } }
}

async function nativeClick(page, locator) {
  await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
  const hit = await locator.evaluate(element => {
    const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    const top = document.elementFromPoint(x, y)
    return { x, y, clear: element.contains(top), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled,
      targetTag: element.tagName, targetLabel: element.getAttribute('aria-label'), hitTag: top?.tagName, hitClass: typeof top?.className === 'string' ? top.className : undefined }
  })
  assert.equal(hit.clear, true, 'Native UI action is covered: ' + JSON.stringify(hit))
  assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
  await page.mouse.click(hit.x, hit.y)
}

async function configureLocal(page, model) {
  return page.evaluate(async ({ model, url, key }) => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'custom',
      connectionScope: 'volcengine.ark-language-image-video', displayName: 'Isolated exact native media fixture', url, apiKey: key })
    const managed = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: model })
    await api.setManagedProviderModelEnabled({ registryFingerprint, modelConfigId: managed.id, enabled: true })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'text', modelConfigId: managed.id })
    const ready = (await api.listManagedProviderModels()).find(value => value.id === managed.id)
    if (ready?.runtimeReadiness !== 'ready') throw Error('Exact model is unavailable')
    return { modelId: managed.id, inputPolicy: ready.textInputPolicy }
  }, { model, url: OFFICIAL_BASE, key: SYNTHETIC_KEY })
}

async function stageTarget(page, configured, model, media, kinds, label) {
  return page.evaluate(async ({ modelId, model, video, audio, kinds, label }) => {
    const api = window.videoTool, attachments = []
    for (const kind of kinds) {
      const imported = await api.importTextGenerationInput({ kind, name: kind === 'video' ? 'Non-sensitive blue.mp4' : 'Non-sensitive sine.wav',
        mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav', bytes: new Uint8Array(kind === 'video' ? video : audio) })
      attachments.push({ ...imported, processing: kind === 'video'
        ? { mode: 'native', startSeconds: 0, endSeconds: imported.durationSeconds, maxFrames: 1 }
        : { mode: 'native' } })
    }
    const title = label + ' ' + crypto.randomUUID(), prompt = 'Name the main color of this non-sensitive test video in one word.'
    const body = 'Preserved body before generation.'
    await api.createWorkspaceItem({ kind: 'canvas', title })
    const item = (await api.getSessionState()).workspaceItems.find(value => value.title === title)
    const graph = await api.getWorkflowForCanvasItem(item.id)
    const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'native-target', type: 'text_generation', position: { x: 150, y: 140 },
        data: { label, modelConfigId: modelId, model, prompt, generationPrompt: prompt, temperature: 0.3, maxTokens: 512, documentText: body, attachments } }] }] })
    if (!receipt.ok) throw Error('Canvas fixture setup rejected')
    const current = await api.getWorkflowForCanvasItem(item.id), target = current.nodes.find(value => value.data.label === label)
    await api.setActiveWorkspaceItem(item.id)
    return { itemId: item.id, workflowId: current.id, nodeId: target.id, label, initialBody: body,
      attachments: attachments.map(({ kind, contentHash, sizeBytes, durationSeconds, processing }) => ({ kind, contentHash, sizeBytes, durationSeconds, processing })) }
  }, { modelId: configured.modelId, model, video: [...media.video], audio: [...media.audio], kinds, label })
}

async function showTarget(page, identity) {
  await page.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId)
  await page.reload(); await page.waitForSelector('.app-settings-button')
  await nativeClick(page, page.getByRole('button', { name: '工作台', exact: true }))
  const node = page.locator('.react-flow__node[data-id=' + JSON.stringify(identity.nodeId) + ']')
  await node.waitFor(); await nativeClick(page, page.getByRole('button', { name: 'Fit View', exact: true }))
  return node
}

async function getSnapshot(page, identity) {
  return page.evaluate(async identity => ({ view: await window.videoTool.getTextGenerationNodeView({ workflowId: identity.workflowId, nodeId: identity.nodeId }),
    graph: await window.videoTool.getWorkflowForCanvasItem(identity.itemId) }), identity)
}

async function preflight(page, identity) {
  return page.evaluate(async identity => {
    const graph = await window.videoTool.getWorkflowForCanvasItem(identity.itemId)
    return window.videoTool.preflightCanvasNodeGeneration({ workflowId: identity.workflowId, nodeId: identity.nodeId, expectedWorkflowRevision: graph.revision })
  }, identity)
}

async function verifyRejected(page, identity, getCallCount) {
  const beforeCalls = await getCallCount(), before = await getSnapshot(page, identity)
  const admission = await preflight(page, identity)
  const result = await page.evaluate(async identity => {
    const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(identity.itemId)
    try {
      const run = await api.startCanvasNodeGeneration({ commandId: crypto.randomUUID(), workflowId: identity.workflowId,
        nodeId: identity.nodeId, expectedWorkflowRevision: graph.revision })
      return { rejected: false, status: run.status }
    } catch (error) { return { rejected: true, errorCode: typeof error?.code === 'string' ? error.code : 'native_input_not_admitted' } }
  }, identity)
  assert.equal(result.rejected, true, 'Unsupported native input must be rejected by Main')
  const after = await getSnapshot(page, identity), node = after.graph.nodes.find(value => value.id === identity.nodeId)
  assert.equal(after.view.runs.length, before.view.runs.length)
  assert.equal(after.view.artifacts.length, before.view.artifacts.length)
  assert.deepEqual(after.view.selection, before.view.selection)
  assert.equal(node.data.documentText, identity.initialBody)
  assert.deepEqual(node.data.attachments.map(value => value.contentHash), identity.attachments.map(value => value.contentHash))
  assert.equal(await getCallCount(), beforeCalls, 'Rejected input must cause zero generation POSTs')
  const rendered = await showTarget(page, identity)
  await nativeClick(page, rendered.locator('.workflow-generator-preview'))
  const send = page.locator('.canvas-node-composer[data-node-type=text_generation] button.media-composer__send')
  assert.equal(await send.isDisabled(), true, 'Unsupported native input must disable UI Generate')
  await page.keyboard.press('Escape')
  // Close any feedback created by this admission case through its real control.
  // Message text is an intentional interactive/scrollable notification surface.
  let dismissedAdmissionNotices = 0
  const dismiss = page.locator('.notification-host .notification-dismiss:visible')
  while (await dismiss.count()) {
    assert(dismissedAdmissionNotices < 4, 'Unexpected repeated admission notices')
    const before = await dismiss.count()
    await nativeClick(page, dismiss.first())
    await waitFor(async () => (await dismiss.count()) < before, 'Known admission notice dismissal')
    dismissedAdmissionNotices++
  }
  return { status: 'Passed', preflight: { ok: admission.ok, diagnosticCodes: admission.diagnostics.map(value => value.code) },
    mainRejected: true, uiGenerateDisabled: true, generationPosts: 0, retainedBodyAndAttachments: true, noRunOrArtifactOrSelectionChange: true, dismissedAdmissionNotices }
}

async function inspectPersisted(electronApp, runId) {
  return electronApp.evaluate(({ app }, runId) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite'), { join } = process.getBuiltinModule('node:path')
    const db = new DatabaseSync(join(app.getPath('userData'), 'video-tool/generation-storage/generation-runtime.sqlite'), { readOnly: true })
    try {
      const row = db.prepare('SELECT status,error_json FROM generation_runs WHERE id=?').get(runId)
      const artifacts = db.prepare('SELECT id,metadata_json FROM artifacts WHERE run_id=?').all(runId)
      return { status: row?.status, error: row?.error_json ? JSON.parse(row.error_json) : undefined,
        artifacts: artifacts.map(value => { const metadata = JSON.parse(value.metadata_json); return { id: value.id, usage: metadata.usage, requestId: metadata.requestId } }) }
    } finally { db.close() }
  }, runId)
}

async function verifyOutput(page, electronApp, identity, timeout, checkCallBudget = async () => {}, observeLocal = async () => {}) {
  const started = Date.now()
  await observeLocal('wait-for-terminal-and-saved-result')
  const snapshot = await waitFor(async () => {
    await checkCallBudget()
    const snapshot = await getSnapshot(page, identity), run = snapshot.view.runs[0]
    if (!run || !['succeeded', 'failed', 'cancelled', 'submission_unknown', 'interrupted', 'expired'].includes(run.status)) return undefined
    const selected = snapshot.view.artifacts.find(value => value.runId === run.id && value.id === snapshot.view.selection?.artifactId)
    await observeLocal('terminal-sample', { runId: run.id, status: run.status, execution: run.execution,
      runCount: snapshot.view.runs.length, artifactIds: snapshot.view.artifacts.map(value => value.id), selectedArtifactId: snapshot.view.selection?.artifactId,
      activeText: snapshot.view.activeText, nodeDocumentText: snapshot.graph.nodes.find(value => value.id === identity.nodeId)?.data.documentText })
    if (run.status !== 'succeeded') return snapshot
    // Terminal status, selection and the guarded node document are independent
    // acknowledged writes. Wait for the formal artifact selection as well;
    // matching two copies of the old document is not a completed result.
    return snapshot.view.runs.length === 1 && snapshot.view.artifacts.length === 1 && selected && run.execution?.localActive === false &&
      typeof snapshot.view.activeText === 'string' && snapshot.view.activeText.length > 0 && selected.contentIdentity === 'sha256:' + digest(snapshot.view.activeText) &&
      snapshot.graph.nodes.find(value => value.id === identity.nodeId)?.data.documentText === snapshot.view.activeText ? snapshot : undefined
  }, 'Result in original node', timeout)
  const run = snapshot.view.runs[0], artifact = snapshot.view.artifacts.find(value => value.runId === run.id)
  const result = { state: run.status, elapsedMs: Date.now() - started, runId: run.id, commandId: run.commandId,
    error: run.error, execution: run.execution, usage: artifact?.metadata?.usage, requestId: artifact?.metadata?.requestId,
    versionCount: snapshot.view.artifacts.length, output: snapshot.view.activeText ? { text: snapshot.view.activeText,
      characters: snapshot.view.activeText.length, sha256: digest(snapshot.view.activeText) } : undefined }
  await checkCallBudget()
  await observeLocal('read-sqlite-result', result)
  result.persisted = await inspectPersisted(electronApp, run.id)
  result.usage ??= result.persisted.artifacts[0]?.usage
  result.requestId ??= result.persisted.artifacts[0]?.requestId
  result.status = run.status === 'succeeded' ? 'Passed' : 'Blocked'
  if (run.status !== 'succeeded') return redactRequestIdentifiers(result)
  await observeLocal('assert-unique-run-and-artifact', { ...result, runCount: snapshot.view.runs.length })
  assert.equal(snapshot.view.runs.length, 1, 'The exact target must have one run')
  assert.equal(snapshot.view.artifacts.length, 1, 'The exact target must have one output artifact')
  await observeLocal('assert-local-execution-inactive')
  assert.equal(run.execution?.localActive, false, 'The completed target must have no local execution')
  await observeLocal('assert-sqlite-result', result.persisted)
  assert.equal(result.persisted.status, 'succeeded', 'SQLite must persist the successful run')
  assert.equal(result.persisted.artifacts.length, 1, 'SQLite must persist one output artifact')
  assert.equal(result.persisted.artifacts[0].id, artifact.id)
  await observeLocal('assert-node-body-equals-selected-result')
  assert.equal(snapshot.graph.nodes.find(value => value.id === identity.nodeId).data.documentText, snapshot.view.activeText)
  const input = run.inputSnapshot.attachments
  await observeLocal('assert-original-input-hashes', { actual: input.map(value => ({ kind: value.kind, hash: value.contentHash })), expected: identity.attachments.map(value => ({ kind: value.kind, hash: value.contentHash })) })
  assert.deepEqual(input.map(value => ({ kind: value.kind, hash: value.contentHash })), identity.attachments.map(value => ({ kind: value.kind, hash: value.contentHash })))
  await observeLocal('assert-no-binary-in-input-snapshot')
  assert(!JSON.stringify(run.inputSnapshot).includes('base64,'), 'Original binary must not be persisted in snapshots')
  const node = page.locator('.react-flow__node[data-id=' + JSON.stringify(identity.nodeId) + ']')
  await observeLocal('wait-for-visible-native-result')
  await waitFor(async () => { await checkCallBudget(); return node.locator('.workflow-generator-preview').innerText().then(text => text.includes(snapshot.view.activeText)) }, 'Native output in App body')
  await checkCallBudget()
  await observeLocal('dismiss-completed-task-receipt-through-native-control')
  result.dismissedTaskReceipts = 0
  const receipts = page.locator('.notification-host .notification-card:visible')
  while (await receipts.count()) {
    await checkCallBudget()
    assert(result.dismissedTaskReceipts < 4, 'Unexpected repeated task receipts')
    const card = receipts.first()
    assert.equal(await card.locator('.notification-card__content').innerText(), '生成任务已创建，正在准备提交。可在生成任务历史查看状态。', 'Only the verified task receipt may be dismissed here')
    const before = await receipts.count()
    await nativeClick(page, card.locator('.notification-dismiss'))
    await waitFor(async () => (await receipts.count()) < before, 'Completed task receipt dismissal')
    result.dismissedTaskReceipts++
  }
  await observeLocal('open-history-with-native-click')
  await nativeClick(page, node.locator('button[aria-label^="版本管理"]'))
  await page.locator('[data-generation-versions-dialog]').waitFor()
  const history = page.locator('[data-text-task-history]')
  await history.waitFor()
  await observeLocal('expand-and-check-task-history')
  if (!(await history.evaluate(element => element.open))) { await checkCallBudget(); await nativeClick(page, history.locator('summary')) }
  assert.equal(await history.evaluate(element => element.open), true)
  result.resultInOriginalNode = true; result.historyAccessible = true
  await observeLocal('result-and-history-verified', result)
  return redactRequestIdentifiers(result)
}

async function generateThroughUi(page, identity, beforeGenerate = async () => {}) {
  const admission = await preflight(page, identity)
  assert.equal(admission.ok, true, 'Supported exact native input must pass Main preflight')
  const node = await showTarget(page, identity)
  await nativeClick(page, node.locator('.workflow-generator-preview'))
  await beforeGenerate()
  await nativeClick(page, page.locator('.canvas-node-composer[data-node-type=text_generation] button.media-composer__send'))
  return { ok: admission.ok, diagnosticCodes: admission.diagnostics.map(value => value.code) }
}

function fixtureResponse(model) {
  const packets = [
    { id: 'synthetic-exact-native-video', model, choices: [{ index: 0, delta: { content: 'Blue' }, finish_reason: null }] },
    { id: 'synthetic-exact-native-video', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
    { id: 'synthetic-exact-native-video', model, choices: [], usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 } },
  ]
  return packets.map(value => 'data: ' + JSON.stringify(value) + '\n\n').join('') + 'data: [DONE]\n\n'
}

function readFixturePosts(logPath) {
  return fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
    .filter(value => value.method === 'POST' && value.path === GENERATION_PATH) : []
}

function verifyExactWire(post, model, media, kinds) {
  assert.equal(post.host, HOST); assert.equal(post.path, GENERATION_PATH); assert.equal(post.model, model); assert.equal(post.matched, true)
  const body = post.nativeBody, content = body.messages.filter(value => value.role === 'user').at(-1).content
  assert.equal(body.stream, true)
  const videos = content.filter(value => value.type === 'video_url'), audios = content.filter(value => value.type === 'input_audio')
  assert.equal(videos.length, kinds.includes('video') ? 1 : 0); assert.equal(audios.length, kinds.includes('audio') ? 1 : 0)
  if (videos.length) assert.equal(digest(Buffer.from(videos[0].video_url.url.split(',')[1], 'base64')), digest(media.video))
  if (audios.length) { assert.equal(audios[0].input_audio.format, 'wav'); assert.equal(digest(Buffer.from(audios[0].input_audio.data, 'base64')), digest(media.audio)) }
  assert(!content.some(value => value.type === 'image_url'), 'Native video acceptance must not silently use sampled image frames')
  const serialized = JSON.stringify(body)
  assert(!serialized.includes('data:image/'), 'Native video wire must not contain sampled image data URLs')
  assert(!/Video timestamp/iu.test(serialized), 'Native video wire must not contain frame sampling timestamp text')
  return { model, protocol: 'chat-completions', partTypes: content.map(value => value.type), generationPosts: 1, noSampledImageOrTimestampText: true,
    exactOriginalVideoHash: videos.length ? digest(media.video) : undefined, exactOriginalAudioHash: audios.length ? digest(media.audio) : undefined }
}

function blueSemanticCheck(text) {
  return { expected: 'Blue or 蓝色', matched: typeof text === 'string' && /\bblue\b|蓝色/iu.test(text) &&
    !/\b(?:not|no)\s+blue\b|不是蓝色|非蓝色/iu.test(text) }
}

async function runLocalAcceptance(electronLauncher, options = {}) {
  const model = options.liteMixed === true ? LITE_MODEL : EXACT_MODEL
  const session = await prepareSession(options.liteMixed === true ? 'exact-lite-native-mixed' : 'exact-pro-native-video')
  const logPath = path.join(session.output, 'transport.ndjson')
  fs.writeFileSync(path.join(session.temporary, 'provider.json'), JSON.stringify({ logPath, captureNativeRequests: true,
    routes: [{ host: HOST, method: 'POST', path: GENERATION_PATH, model, requestIndex: 1, contentType: 'text/event-stream', base64: Buffer.from(fixtureResponse(model)).toString('base64') }] }))
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Actual built Electron App + production Main/preload/SQLite + static official-host synthetic fetch fixture; no real supplier request',
    model, protocol: 'chat-completions', output: session.output, profile: session.profile, build: session.build, callBudget: 1, realSuppliers: 'Unrun', checks: {} }
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(redactRequestIdentifiers(report), null, 2))
  const phase = (name, detail) => {
    report.phase = name
    if (detail !== undefined) report.verificationSnapshot = redactRequestIdentifiers(detail)
    save()
  }
  let media
  let electronApp, page
  try {
    phase('prepare-synthetic-media')
    media = prepareMedia(session.temporary); report.inputMedia = media.facts; save()
    const launch = async () => {
      electronApp = await electronLauncher.launch(session.launch)
      page = await waitFor(async () => (await electronApp.windows()).find(value => value.url().includes('/renderer/index.html')), 'Actual App window')
      await page.waitForSelector('.app-settings-button')
      const actual = await electronApp.evaluate(({ app }) => ({ profile: app.getPath('userData'), packaged: app.isPackaged, appPath: app.getAppPath() }))
      assert.equal(path.resolve(actual.profile).toLowerCase(), path.resolve(session.profile).toLowerCase())
      report.runtime = actual
    }
    phase('launch-isolated-app'); await launch()
    phase('configure-exact-model')
    const configured = await configureLocal(page, model); report.inputPolicy = configured.inputPolicy
    assert.equal(configured.inputPolicy.video.nativeSupported, true)
    const callCount = async () => readFixturePosts(logPath).length
    if (model === EXACT_MODEL) {
      assert.notEqual(configured.inputPolicy.audio.mode, 'native')
      for (const kinds of [['audio'], ['video', 'audio']]) {
        phase('reject-pro-native-' + kinds.join('+'))
        const identity = await stageTarget(page, configured, model, media, kinds, 'Rejected Pro native ' + kinds.join('+'))
        report.checks[kinds.join('+') + '-admission'] = await verifyRejected(page, identity, callCount); save()
      }
    } else assert.equal(configured.inputPolicy.audio.mode, 'native')
    const kinds = options.liteMixed === true ? ['video', 'audio'] : ['video']
    phase('stage-supported-native-target')
    const identity = await stageTarget(page, configured, model, media, kinds, 'Exact ' + (options.liteMixed ? 'Lite native mixed' : 'Pro native video'))
    assert.deepEqual(identity.attachments.map(value => value.contentHash), kinds.map(kind => media.facts[kind].sha256))
    report.identity = identity
    phase('preflight-and-single-ui-generate')
    report.preflight = await generateThroughUi(page, identity)
    report.result = await verifyOutput(page, electronApp, identity, 30000, undefined, (name, detail) => phase('initial-' + name, detail))
    phase('assert-result-success-semantics-and-usage')
    assert.equal(report.result.status, 'Passed')
    report.result.semanticColor = blueSemanticCheck(report.result.output?.text)
    assert.equal(report.result.semanticColor.matched, true, 'Native video result must identify the blue test video')
    assert.equal(report.result.usage?.total_tokens, 5, 'The Chat usage tail must be retained')
    phase('assert-exact-native-wire')
    report.wire = verifyExactWire(readFixturePosts(logPath)[0], model, media, kinds)
    assert.equal(await callCount(), 1)
    report.historyCapture = path.join(session.output, 'native-result-history.png'); await page.screenshot({ path: report.historyCapture })
    await page.keyboard.press('Escape')
    report.bodyCapture = path.join(session.output, 'native-result-in-node.png'); await page.screenshot({ path: report.bodyCapture })
    phase('restart-isolated-app')
    await electronApp.close(); electronApp = undefined
    await launch(); await showTarget(page, identity)
    const restored = await getSnapshot(page, identity)
    assert.equal(restored.view.runs.length, 1); assert.equal(restored.view.artifacts.length, 1)
    assert.equal(restored.view.runs[0].id, report.result.runId)
    assert.equal(restored.view.activeText, report.result.output.text)
    report.restartResult = await verifyOutput(page, electronApp, identity, 15000, undefined, (name, detail) => phase('restart-' + name, detail))
    phase('assert-no-post-on-process-restart')
    assert.equal(await callCount(), 1, 'Full process restart and history must not replay generation')
    report.restartCapture = path.join(session.output, 'native-history-after-process-restart.png'); await page.screenshot({ path: report.restartCapture })
    report.checks.processRestart = { status: 'Passed', stableRunAndArtifact: true, generationPosts: 0 }
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = safeError(error)
    // This entry point uses only our synthetic fixture and key. Preserve the
    // assertion evidence locally for the isolated synthetic run.
    report.localAssertion = { phase: report.phase, name: error?.name, code: error?.code, message: error?.message,
      actual: error?.actual, expected: error?.expected, operator: error?.operator, stack: error?.stack }
    if (page) { report.failureCapture = path.join(session.output, 'acceptance-failed.png'); await page.screenshot({ path: report.failureCapture }).catch(() => {}) }
  } finally {
    if (electronApp) await electronApp.close().catch(() => {})
    await session.close(); report.finishedAt = new Date().toISOString(); report.generationPostCount = readFixturePosts(logPath).length; save()
  }
  return redactRequestIdentifiers(report)
}

module.exports = { EXACT_MODEL, LITE_MODEL, runLocalAcceptance }

if (require.main === module) {
  process.stderr.write('Import this helper and explicitly call runLocalAcceptance(electronLauncher). No action was run.\n')
  process.exitCode = 2
}
