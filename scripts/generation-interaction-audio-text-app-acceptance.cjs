'use strict'

// Isolated production Electron/Main/preload/SQLite. Synthetic native protocol
// responses stay inside the explicit provider-chain-test transport.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
async function bounded(promise, label, timeout = 15000) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout: ' + label)), timeout) })]) }
  finally { clearTimeout(timer) }
}
async function waitFor(read, label, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { const value = await bounded(Promise.resolve().then(read), label + ' readback'); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}
const googleModel = 'gemini-3.1-pro-preview'
const googlePath = '/v1beta/models/' + googleModel + ':generateContent'
const textModel = 'gpt-6.1-sol'
const googleResult = (text, responseId) => ({ responseId, candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0, totalTokenCount: 15 } })
const textResult = { id: 'fixture-final', status: 'completed', model: textModel, output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Final text based on the explicit speech transcript.' }] }] }

async function runAudioTextAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('generation-interaction-audio-text', { modelId: textModel, media: true, audioModes: true })
  const packaged = options.packaged === true
  const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe'), asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  const packageIdentity = packaged ? { executable, executableSha256: digest(fs.readFileSync(executable)), asar, asarSha256: digest(fs.readFileSync(asar)) } : session.build
  if (options.expectedAsarSha256) assert.equal(packageIdentity.asarSha256, options.expectedAsarSha256)
  if (packaged) session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(arg => arg !== session.appRoot) }
  const requireApp = createRequire(path.join(session.appRoot, 'package.json'))
  const silenceFile = path.join(session.temporary, 'non-sensitive-silence.mp3')
  const encoded = spawnSync(requireApp.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', '2', '-c:a', 'libmp3lame', '-n', silenceFile], { windowsHide: true, timeout: 30000 })
  assert.equal(encoded.status, 0, 'Non-sensitive no-speech fixture encoding')
  const audio = fs.readFileSync(path.join(session.temporary, 'non-sensitive-sine.mp3')), silence = fs.readFileSync(silenceFile)
  const transportLog = path.join(session.output, 'transport.ndjson'), fixtureFile = session.launch.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE
  const fixture = { logPath: transportLog, captureNativeRequests: true, routes: [
    { host: 'generativelanguage.googleapis.com', path: googlePath, method: 'POST', requestIndex: 1, json: googleResult('Native audio fixture understood.', 'fixture-native-audio') },
    { host: 'generativelanguage.googleapis.com', path: googlePath, method: 'POST', requestIndex: 2, json: googleResult('SPEECH-ONLY-SENTINEL: a birch tree.', 'fixture-speech-only') },
    { host: 'generativelanguage.googleapis.com', path: googlePath, method: 'POST', requestIndex: 3, json: googleResult('[NO_SPEECH]', 'fixture-no-speech') },
    { host: 'text-repair-app.invalid', path: '/v1/responses', method: 'POST', model: textModel, requestIndex: 1, status: 400, json: { error: { type: 'invalid_request_error', code: 'fixture_target_rejected', message: 'Explicit second-stage fixture failure.' } } },
    { host: 'text-repair-app.invalid', path: '/v1/responses', method: 'POST', model: textModel, json: textResult },
  ] }
  fs.writeFileSync(fixtureFile, JSON.stringify(fixture))
  const reportFile = path.join(session.output, 'audio-text-report.json')
  const report = { status: 'Running', startedAt: new Date().toISOString(), output: session.output, profile: session.profile, packaged, packageIdentity,
    evidenceClass: 'Full production Electron App; native generation/settings; formal graph preparation and readback; exact original wire hashes; durable dependency retry and cold restart',
    realSupplierCalls: 0, cloudUploads: 0, inputs: { speechFixture: { sha256: digest(audio), bytes: audio.length }, noSpeechFixture: { sha256: digest(silence), bytes: silence.length } }, checks: [], actions: [], captures: [] }
  let app, page, pid, identity
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const evaluate = (fn, value) => bounded(page.evaluate(fn, value), 'public Main API')
  const posts = () => fs.existsSync(transportLog) ? fs.readFileSync(transportLog, 'utf8').split(/\r?\n/u).filter(Boolean).map(JSON.parse) : []
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const composer = () => page.locator('.canvas-node-composer[data-node-type=text_generation]')
  const view = id => evaluate(target => window.videoTool.getTextGenerationNodeView(target), { workflowId: identity.workflowId, nodeId: id })
  const graph = () => evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), identity.itemId)
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const click = async (locator, label) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const point = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y); return { x, y, clear: element.contains(hit), disabled: Boolean(element.disabled), inert: Boolean(element.closest('[inert]')), title: element.getAttribute('title'), ariaLabel: element.getAttribute('aria-label'), html: element.outerHTML, hitHtml: hit?.outerHTML.slice(0, 2000) } })
    if (!point.clear || point.disabled || point.inert) { report.unavailableControl = { label, ...point }; save() }
    assert(point.clear && !point.disabled && !point.inert, 'Native control unavailable: ' + label + ' ' + JSON.stringify(point))
    await page.mouse.click(point.x, point.y); report.actions.push({ via: 'native-mouse', label, at: new Date().toISOString() }); save()
  }
  const check = async (id, operation) => {
    const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); report.phase = id; save()
    try { Object.assign(row, await bounded(Promise.resolve().then(operation), id, 150000)); row.status = 'Passed' }
    catch (error) {
      row.status = 'Failed'; row.error = String(error.stack || error)
      await capture(id + '-failure').catch(() => {})
      if (page) {
        const htmlFile = path.join(session.output, id + '-failure.html')
        await page.content().then(html => { fs.writeFileSync(htmlFile, html); row.html = htmlFile }).catch(() => {})
      }
      if (identity) await evaluate(async identity => {
        const workflow = await window.videoTool.getWorkflowForCanvasItem(identity.itemId)
        return { workflow, preflights: await Promise.all([identity.nativeNode, identity.speechNode, identity.noSpeechNode].map(nodeId => window.videoTool.preflightCanvasNodeGeneration({ workflowId: identity.workflowId, nodeId, expectedWorkflowRevision: workflow.revision }))) }
      }, identity).then(value => { const file = path.join(session.output, id + '-failure-main-readback.json'); fs.writeFileSync(file, JSON.stringify(value, null, 2)); row.mainReadback = file }).catch(error => { row.readbackError = String(error.message) })
      throw error
    }
    finally { row.finishedAt = new Date().toISOString(); save() }
  }
  const close = async () => { if (!app) return; const closing = app; app = undefined; try { await bounded(closing.close(), 'isolated App close', 12000) } catch (error) { report.cleanupError = String(error.message); if (pid) { try { process.kill(pid) } catch {} } } }
  const launch = async () => {
    app = await bounded(electronLauncher.launch(session.launch), 'Electron launch', 60000); pid = app.process().pid
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production renderer', 60000)
    page.setDefaultTimeout(15000); await page.locator('.app-settings-button').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => { BrowserWindow.getAllWindows().find(window => !window.isDestroyed())?.setSize(1680, 1080); return { profile: app.getPath('userData'), packaged: app.isPackaged, executable: process.execPath, appPath: app.getAppPath() } })
    assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(session.profile).toLowerCase()); assert.equal(runtime.packaged, packaged)
    if (packaged) { assert.equal(path.resolve(runtime.executable).toLowerCase(), path.resolve(executable).toLowerCase()); assert.equal(digest(fs.readFileSync(asar)), packageIdentity.asarSha256) }
    report.runtime = runtime; report.launches = (report.launches || 0) + 1; save()
  }
  const dismiss = async () => { for (let i = 0; i < 10 && await page.locator('.notification-dismiss:visible').count(); i++) await click(page.locator('.notification-dismiss:visible').first(), 'dismiss temporary notification') }
  const show = async id => {
    await page.keyboard.press('Escape'); await dismiss(); await click(page.getByRole('button', { name: /^(工作台|Workbench)$/u, exact: true }), 'open Canvas')
    await node(id).waitFor(); await click(page.getByRole('button', { name: 'Fit View', exact: true }), 'fit Canvas'); await delay(200)
    await click(node(id).locator('.workflow-generator-preview'), 'select text target'); await composer().locator('textarea').waitFor()
  }
  const runViaUi = async id => {
    const before = (await view(id)).runs[0]?.id
    await show(id)
    const preflight = await evaluate(async target => { const workflow = await window.videoTool.getWorkflowForCanvasItem(target.itemId); return window.videoTool.preflightCanvasNodeGeneration({ workflowId: target.workflowId, nodeId: target.nodeId, expectedWorkflowRevision: workflow.revision }) }, { ...identity, nodeId: id })
    report.lastGenerationPreflight = { nodeId: id, ...preflight }; save()
    assert.equal(preflight.ok, true, 'Main rejected configured audio target: ' + JSON.stringify(preflight))
    const send = composer().locator('button.media-composer__send')
    await waitFor(async () => !await send.isDisabled(), 'Renderer reflects configured audio target: ' + id, 15000)
    await click(send, 'generate from audio reference')
    return waitFor(async () => {
      const state = await view(id), run = state.runs[0]
      report.lastTargetView = { nodeId: id, runs: state.runs, activeText: state.activeText, artifactCount: state.artifacts.length }
      const notices = await page.locator('.notification-card').evaluateAll(elements => elements.map(element => ({ kind: element.getAttribute('data-notification-kind'), text: element.textContent })))
      if (notices.length) { report.observedNotifications ??= []; for (const notice of notices) if (!report.observedNotifications.some(saved => saved.kind === notice.kind && saved.text === notice.text)) report.observedNotifications.push(notice) }
      save()
      // Restored errors from another target can arrive while this submission is
      // being accepted. A global notice is not evidence that this target failed;
      // wait for its own durable run and retain notices only as diagnostics.
      return run && run.id !== before && ['succeeded', 'failed', 'submission_unknown', 'cancelled'].includes(run.status) && run.execution?.localActive === false ? state : undefined
    }, 'terminal and persisted text task')
  }
  const receiptFiles = () => {
    const directory = path.join(session.profile, 'video-tool/generation-v2/audio-transcription-dependencies')
    return fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => /^[a-f0-9]{64}\.json$/u.test(name)).map(name => ({ path: path.join(directory, name), ...JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')) })) : []
  }
  const assertGoogleOriginal = (post, bytes) => {
    assert.equal(post.host, 'generativelanguage.googleapis.com'); assert.equal(post.path, googlePath)
    const raw = post.nativeBody.contents.flatMap(item => item.parts).filter(item => item.inline_data?.mime_type.startsWith('audio/'))
    assert.equal(raw.length, 1); assert.equal(digest(Buffer.from(raw[0].inline_data.data, 'base64')), digest(bytes)); assert.equal(Buffer.from(raw[0].inline_data.data, 'base64').length, bytes.length)
    return { sha256: digest(bytes), bytes: bytes.length, exactOriginalInRequest: true }
  }
  try {
    save(); await launch()
    identity = await evaluate(async ({ audioBytes, noSpeechBytes, googleModel, textModel }) => {
      const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
      const google = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'google', connectionKind: 'official', connectionScope: 'google.text', displayName: 'Isolated native audio fixture', url: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'test-provider-chain-synthetic-audio-text' })
      const native = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: google.id, upstreamModel: googleModel })
      const gpt = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Isolated GPT speech fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-audio-text' })
      await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: gpt.id, endpointValues: { baseUrl: 'https://text-repair-app.invalid/v1', textProtocol: 'responses' } })
      const text = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: gpt.id, upstreamModel: textModel })
      const catalog = await api.listManagedProviderModels(), nativePolicy = catalog.find(m => m.id === native.id).textInputPolicy, textPolicy = catalog.find(m => m.id === text.id).textInputPolicy
      if (nativePolicy.audio.mode !== 'native' || textPolicy.audio.mode === 'native') throw Error('Exact native capabilities differ from the accepted contract')
      const imported = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Audio', name: 'Owned original audio reference', fileName: 'speech-fixture.mp3', mimeType: 'audio/mpeg', bytes: new Uint8Array(audioBytes).buffer })
      const noSpeech = await api.importTextGenerationInput({ kind: 'audio', name: 'Owned no-speech fixture.mp3', mimeType: 'audio/mpeg', bytes: new Uint8Array(noSpeechBytes) })
      const title = 'Audio understanding and explicit speech dependency'
      await api.createWorkspaceItem({ kind: 'canvas', title })
      const item = (await api.getSessionState()).workspaceItems.find(item => item.title === title), workflow = await api.getWorkflowForCanvasItem(item.id)
      const target = (label, model, modelConfigId, x, y, extra = {}) => ({ type: 'text_generation', position: { x, y }, data: { label, model, modelConfigId, prompt: 'Summarize the spoken words.', generationPrompt: 'Summarize the spoken words.', documentText: 'ORIGINAL: ' + label, maxTokens: 4096, temperature: 0.7, ...extra } })
      const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [
        { id: 'source', type: 'audio_asset', position: { x: 80, y: 140 }, data: { assetId: imported.asset.id, assetUrl: imported.asset.assetUrl, name: imported.asset.name, namespace: 'hoodmagic', status: 'Active' } },
        { id: 'native', ...target('Native original audio', googleModel, native.id, 520, 140, { audioContextProcessing: { mode: 'native' } }) },
        { id: 'speech', ...target('Explicit speech then GPT', textModel, text.id, 520, 580, { audioContextProcessing: { mode: 'native' } }) },
        { id: 'no-speech', ...target('No speech protection', textModel, text.id, 960, 580, { attachments: [{ ...noSpeech, processing: { mode: 'transcription-required', transcriptionModelConfigId: native.id } }] }) },
      ] }] })
      if (!receipt.ok) throw Error(JSON.stringify(receipt))
      const current = await api.getWorkflowForCanvasItem(item.id), find = label => current.nodes.find(node => node.data.label === label).id, source = current.nodes.find(node => node.data.assetId === imported.asset.id).id
      const nativeNode = find('Native original audio'), speechNode = find('Explicit speech then GPT'), noSpeechNode = find('No speech protection')
      const connected = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: current.id, expectedGraphRevision: current.revision, operations: [{ type: 'connect_edges', edges: [nativeNode, speechNode].map(id => ({ id: crypto.randomUUID(), sourceNodeId: source, sourceHandle: 'audio', targetNodeId: id, targetHandle: 'referenceAudios', order: 0, binding: { mode: 'asset', sourceNodeId: source, assetId: imported.asset.id } })) }] })
      if (!connected.ok) throw Error(JSON.stringify(connected))
      await api.setActiveWorkspaceItem(item.id)
      return { itemId: item.id, workflowId: current.id, nativeNode, speechNode, noSpeechNode, sourceNode: source, nativeModelConfigId: native.id, nativeModelLabel: catalog.find(m => m.id === native.id).label, textModelConfigId: text.id, assetId: imported.asset.id, nativePolicy, textPolicy }
    }, { audioBytes: [...audio], noSpeechBytes: [...silence], googleModel, textModel })
    report.identity = identity; save(); await page.reload(); await page.locator('.app-settings-button').waitFor()
    await check('A01-native-audio-node-original-wire-and-result', async () => {
      const result = await runViaUi(identity.nativeNode)
      assert.equal(result.runs[0].status, 'succeeded'); assert.equal(result.activeText, 'Native audio fixture understood.')
      await waitFor(async () => (await graph()).nodes.find(node => node.id === identity.nativeNode).data.documentText === result.activeText, 'native result saved to original node')
      const sent = posts().filter(post => post.path === googlePath); assert.equal(sent.length, 1)
      assert.equal(result.runs[0].inputSnapshot.attachments[0].kind, 'audio'); await capture('01-native-original-result')
      return { runId: result.runs[0].id, status: result.runs[0].status, ...assertGoogleOriginal(sent[0], audio), originalTargetAdopted: true }
    })
    await check('A02-GPT-native-rejected-explicit-service-required', async () => {
      const before = posts().length
      const preflight = await evaluate(async identity => { const workflow = await window.videoTool.getWorkflowForCanvasItem(identity.itemId); return window.videoTool.preflightCanvasNodeGeneration({ workflowId: identity.workflowId, nodeId: identity.speechNode, expectedWorkflowRevision: workflow.revision }) }, identity)
      assert.equal(preflight.ok, false); await show(identity.speechNode); assert.equal(await composer().locator('button.media-composer__send').isDisabled(), true)
      await click(composer().getByRole('button', { name: /^(文本设置|Text settings)$/u, exact: true }), 'open text parameters')
      const parameters = page.locator('.text-parameter-popover')
      await click(parameters.getByRole('button', { name: /^(音频处理|Audio processing)$/u, exact: true }), 'choose explicit speech-only processing')
      await click(page.getByRole('option', { name: /转写后生成|Transcribe then generate/u }), 'speech-only processing')
      await click(parameters.getByRole('button', { name: /^(转写模型|Transcription model)$/u, exact: true }), 'choose reviewed transcription service')
      await click(page.getByRole('option', { name: identity.nativeModelLabel || googleModel, exact: true }), 'use exact reviewed native audio model')
      await waitFor(async () => (await graph()).nodes.find(node => node.id === identity.speechNode).data.audioContextProcessing?.transcriptionModelConfigId === identity.nativeModelConfigId, 'explicit service choice persisted')
      assert.match(await parameters.innerText(), /每份音频分别转写|Each audio original is transcribed separately/u); assert.equal(posts().length, before)
      await capture('02-explicit-service-and-billing-note'); await page.keyboard.press('Escape')
      return { gptNativeAudio: false, mainRejectedBeforeChoice: true, noHiddenRequestOnConfiguration: true, diagnosticCodes: preflight.diagnostics.map(row => row.code) }
    })
    let failedRun
    await check('A03-two-stages-independent-receipt-and-target-failure', async () => {
      const result = await runViaUi(identity.speechNode); failedRun = result.runs[0]
      assert.equal(failedRun.status, 'failed'); assert.equal(result.artifacts.length, 0)
      const sent = posts(), google = sent.filter(post => post.path === googlePath), target = sent.filter(post => post.path === '/v1/responses')
      assert.equal(google.length, 2); assert.equal(target.length, 1); assertGoogleOriginal(google[1], audio)
      assert(JSON.stringify(target[0].nativeBody).includes('SPEECH-ONLY-SENTINEL')); assert(!JSON.stringify(target[0].nativeBody).includes('inline_data')); assert(!JSON.stringify(target[0].nativeBody).includes('input_audio'))
      const dependencies = receiptFiles(); assert.equal(dependencies.length, 1); assert.equal(dependencies[0].status, 'succeeded'); assert.equal(dependencies[0].modelConfigId, identity.nativeModelConfigId)
      assert.equal((await graph()).nodes.find(node => node.id === identity.speechNode).data.documentText, 'ORIGINAL: Explicit speech then GPT')
      await capture('03-target-failure-transcript-retained')
      return { runId: failedRun.id, targetError: failedRun.error, dependency: { id: dependencies[0].id, status: dependencies[0].status, modelConfigId: dependencies[0].modelConfigId, requestId: dependencies[0].requestId }, transcriptPersistedDespiteTargetFailure: true, originalBodyPreserved: true }
    })
    await check('A04-frozen-retry-reuses-transcript-and-adopts-original-target', async () => {
      const before = posts().filter(post => post.path === googlePath).length
      const retried = await evaluate(sourceRunId => window.videoTool.retryTextGeneration({ commandId: crypto.randomUUID(), sourceRunId }), failedRun.id)
      const result = await waitFor(async () => { const state = await view(identity.speechNode); return state.runs.find(run => run.id === retried.id)?.status === 'succeeded' && state.activeText === textResult.output[0].content[0].text ? state : undefined }, 'retried target completed')
      assert.equal(posts().filter(post => post.path === googlePath).length, before)
      assert.equal(posts().filter(post => post.path === '/v1/responses').length, 2)
      const success = result.runs.find(run => run.id === retried.id), artifact = result.artifacts.find(artifact => artifact.runId === success.id)
      assert.equal(artifact.metadata.transcriptionReceipts[0].dependencyId, receiptFiles()[0].id)
      await waitFor(async () => (await graph()).nodes.find(node => node.id === identity.speechNode).data.documentText === result.activeText, 'retry saved to original target')
      await capture('04-successful-retry-with-cached-speech'); return { runId: retried.id, transcriptionCallsOnRetry: 0, receiptId: receiptFiles()[0].id, finalOriginalTargetAdopted: true }
    })
    await check('A05-no-speech-protection-no-target-request', async () => {
      const before = posts().filter(post => post.path === '/v1/responses').length
      const result = await runViaUi(identity.noSpeechNode)
      assert.equal(result.runs[0].status, 'failed'); assert.equal(result.runs[0].error.code, 'text_transcription_no_speech'); assert.equal(result.artifacts.length, 0)
      assert.equal(posts().filter(post => post.path === '/v1/responses').length, before)
      const google = posts().filter(post => post.path === googlePath); assert.equal(google.length, 3); assertGoogleOriginal(google[2], silence)
      assert.equal(receiptFiles().filter(receipt => receipt.failureCode === 'text_transcription_no_speech').length, 1)
      await capture('05-no-speech-failed-without-fake-analysis'); return { status: result.runs[0].status, code: result.runs[0].error.code, targetCalls: 0, noSpeechReceipt: true }
    })
    await check('A04-A06-cold-restart-dependency-and-target-isolation', async () => {
      const before = posts().filter(post => post.path === googlePath).length, receiptIds = receiptFiles().map(row => row.id).sort()
      await close(); fixture.routes = fixture.routes.filter(route => !(route.host === 'text-repair-app.invalid' && route.status === 400)); fs.writeFileSync(fixtureFile, JSON.stringify(fixture))
      await launch(); await evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId); await page.reload(); await page.locator('.app-settings-button').waitFor()
      assert.deepEqual(receiptFiles().map(row => row.id).sort(), receiptIds)
      const result = await runViaUi(identity.speechNode); assert.equal(result.runs[0].status, 'succeeded'); assert.equal(posts().filter(post => post.path === googlePath).length, before)
      const current = await graph(); assert.equal(current.nodes.find(node => node.id === identity.nativeNode).data.documentText, 'Native audio fixture understood.'); assert.equal(current.nodes.find(node => node.id === identity.noSpeechNode).data.documentText, 'ORIGINAL: No speech protection')
      await capture('06-cold-restart-reused-receipt'); return { coldRestart: true, transcriptionCallsAfterRestart: 0, preservedReceiptIds: receiptIds, otherTargetsPreserved: true }
    })
    report.status = 'Passed'; return { status: report.status, output: session.output, reportFile, checks: report.checks.map(({ id, status }) => ({ id, status })) }
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); throw error }
  finally { report.finishedAt = new Date().toISOString(); report.requests = posts().map(({ nativeBody, ...safe }) => ({ ...safe, bodySha256: digest(JSON.stringify(nativeBody || {})) })); save(); await close(); await session.close() }
}

module.exports = { runAudioTextAcceptance }
