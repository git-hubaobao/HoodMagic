'use strict'
// Real Electron acceptance. IPC is used only for isolated fixture setup and read-only assertions.
// Negative-path actions use native Electron input; IPC is explicitly classified as setup/readback.
const { app, BrowserWindow, session, dialog, shell } = require('electron')
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url'), { createHash } = require('node:crypto')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (parent, target) => { const r = path.relative(parent, target); return r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r) }
assert(inside(path.join(config.root, 'tmp'), config.profile) && inside(path.join(config.root, 'output'), config.output))
assert.equal(app.getPath('userData'), config.profile)
app.setAppPath(config.applicationRoot); app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { version: 1, phase: config.phase, checks: [], captures: [], setup: [], uiActions: [], observations: {}, network: [] }
const statePath = path.join(config.output, 'restart-state.json')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let completed = false, window, exportPath, openPath = config.files.clone
const progress = step => {
  result.progress = { phase: config.phase, check: result.activeCheck ?? null, step, at: new Date().toISOString() }
  fs.writeFileSync(path.join(config.output, config.phase + '-progress.json'), JSON.stringify(result, null, 2))
  console.log('NEGATIVE_ACCEPTANCE_PROGRESS ' + config.phase + ' ' + (result.activeCheck ?? 'bootstrap') + ' ' + step)
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const requests = () => fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
const postCount = route => requests().filter(r => r.method === 'POST' && (!route || r.path === route)).length
const done = error => {
  if (completed) return
  completed = true
  if (error) result.error = String(error.stack || error)
  if (error && result.activeCheck && !result.checks.some(row => row.id === result.activeCheck))
    result.checks.push({ id: result.activeCheck, status: 'Failed', error: result.error, outcome: error.code === 'acceptance_async_timeout' ? 'Uncertain; no retry or later mutation' : 'Failed' })
  result.status = error || result.checks.some(c => c.status === 'Failed') ? 'Failed' : 'Passed'
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2))
  app.exit(result.status === 'Passed' ? 0 : 1)
}
// BEGIN BOUNDED_APPLICATION_AWAIT
const bounded = (promise, label, timeout = 20000) => {
  if (completed) return Promise.reject(Error('Acceptance phase already ended; no further operation allowed'))
  let timer
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => {
      const error = Object.assign(Error('Timed out awaiting ' + label + '; underlying outcome uncertain, aborting phase without retry'), { code: 'acceptance_async_timeout' })
      result.uncertainOperation = { label, timeout, at: new Date().toISOString() }
      progress('fatal timeout: ' + label)
      reject(error)
      done(error)
    }, timeout) }),
  ]).finally(() => clearTimeout(timer))
}
// END BOUNDED_APPLICATION_AWAIT
// BEGIN EXPECTED_DELETE_CONFIRMATION_FIXTURE
function armDownstreamDeletionConfirmation(operationId) {
  const key = '__hoodmagicNegativeDownstreamDeleteConfirmation'
  if (window[key]) throw Error('Synthetic confirmation is already armed')
  const expectedMessage = '将删除 1 个生成节点。其 1 个已提交任务不会被删除或取消，其中 0 个仍在执行并可能继续产生费用。撤销节点删除也不会撤销付费任务。是否继续？'
  const original = window.confirm
  const state = { operationId, expectedMessage, calls: [], restore: () => {
    if (window.confirm === guarded) window.confirm = original
    return window.confirm === original
  } }
  function guarded(message) {
    const selected = [...document.querySelectorAll('.react-flow__node.selected')].map(node => node.getAttribute('data-id'))
    const accepted = state.calls.length === 0 && message === expectedMessage && selected.length === 1 && selected[0] === 'downstream'
    state.calls.push({ message: String(message), selected, accepted })
    state.restore() // One shot, restored synchronously even for an unexpected prompt.
    return accepted
  }
  window[key] = state
  window.confirm = guarded
}
// END EXPECTED_DELETE_CONFIRMATION_FIXTURE
process.on('uncaughtException', done); process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => done(Error('Unexpected actual network request')))
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openPath] })
dialog.showSaveDialog = async () => { assert(exportPath && inside(config.output, exportPath)); return { canceled: false, filePath: exportPath } }
shell.showItemInFolder = file => { result.observations.revealed ??= []; result.observations.revealed.push({ exists: fs.existsSync(file), sha256: fs.existsSync(file) ? sha(fs.readFileSync(file)) : null }) }
const wait = async (fn, label, timeout = 45000) => {
  const began = Date.now()
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() - began > timeout) throw Error('Timed out: ' + label)
    await delay(120)
  }
}
const ev = (fn, ...args) => {
  if (completed) return Promise.reject(Error('Acceptance phase ended'))
  return bounded(window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true), 'renderer evaluation / IPC')
}
const key = async (keyCode, modifiers = []) => {
  if (completed) throw Error('Acceptance phase ended')
  result.uiActions.push({ type: 'native-key', keyCode, modifiers, at: new Date().toISOString() })
  progress('native key ' + keyCode)
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  await delay(80)
}
const click = async (selector, text) => {
  window.show(); window.restore(); window.focus()
  const point = await wait(() => ev((selector, text) => {
    const elements = [...document.querySelectorAll(selector)]
    const element = elements.find(e => (text == null || e.textContent.trim() === text || e.getAttribute('aria-label') === text) && e.getBoundingClientRect().width > 0 && !e.disabled)
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const r = element.getBoundingClientRect()
    if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) return null
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
    const hit = document.elementFromPoint(x, y)
    if (!hit || (hit !== element && !element.contains(hit))) return null
    return { x, y, label: element.getAttribute('aria-label') || element.textContent.trim() }
  }, selector, text), 'enabled UI target ' + selector + ' ' + (text ?? ''), 15000)
  if (completed) throw Error('Acceptance phase ended')
  const scale = window.webContents.getZoomFactor(); point.x = Math.round(point.x * scale); point.y = Math.round(point.y * scale)
  window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y })
  window.webContents.sendInputEvent({ type: 'mouseDown', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  window.webContents.sendInputEvent({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  result.uiActions.push({ type: 'native-click', selector, label: point.label, at: new Date().toISOString() })
  progress('native click ' + selector + ' ' + point.label)
  await delay(180)
}
const type = async (selector, value) => {
  await click(selector)
  assert(await ev(selector => document.activeElement?.matches(selector), selector), 'Typing target must retain actual focus: ' + selector)
  await key('a', ['control'])
  if (completed) throw Error('Acceptance phase ended')
  await bounded(window.webContents.insertText(value), 'native text input', 5000)
  assert(await ev((selector, value) => document.activeElement?.matches(selector) && document.activeElement.value === value, selector, value), 'Native typing must update the focused product control: ' + selector)
  result.uiActions.push({ type: 'native-text', selector, value })
  await delay(160)
}
const lipInputSelector = async field => {
  const position = await ev(field => {
    const names = { audioStartMs: '音频起点（毫秒）', audioEndMs: '音频终点（毫秒）' }
    const labels = [...document.querySelectorAll('.video-specialized-controls > label')]
    return labels.findIndex(label => label.textContent.trim() === names[field])
  }, field)
  assert(position >= 0, 'Current lip-sync input label must exist: ' + field)
  return '.video-specialized-controls > label:nth-of-type(' + (position + 1) + ') input'
}
const readLipInterval = () => ev(() => {
  const read = name => [...document.querySelectorAll('.video-specialized-controls > label')].find(label => label.textContent.trim() === name)?.querySelector('input')?.value
  const start = read('音频起点（毫秒）'), end = read('音频终点（毫秒）')
  return { audioStartMs: start === undefined ? null : Number(start), audioEndMs: end === undefined ? null : Number(end) }
})
const capture = async name => {
  if (completed) throw Error('Acceptance phase ended')
  const file = name + '.png'
  fs.writeFileSync(path.join(config.output, file), (await bounded(window.webContents.capturePage(), 'capture ' + name, 10000)).toPNG())
  result.captures.push({ name, file, evidence: 'Actual built Electron window capture' })
}
const reload = async () => {
  if (completed) throw Error('Acceptance phase ended')
  progress('renderer reload')
  let onLoad
  await bounded(new Promise(resolve => { onLoad = resolve; window.webContents.once('did-finish-load', onLoad); window.webContents.reload() }), 'renderer reload', 20000)
    .finally(() => window.webContents.removeListener('did-finish-load', onLoad))
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'renderer after reload')
  await delay(400)
}
const check = async (id, fn) => {
  const started = result.uiActions.length
  if (completed) throw Error('Acceptance phase ended')
  result.activeCheck = id; progress('check started')
  try {
    const details = await fn()
    result.checks.push({ id, status: 'Passed', uiActionRange: [started, result.uiActions.length], ...details })
  } catch (error) {
    if (completed || error.code === 'acceptance_async_timeout') { done(error); throw error }
    result.checks.push({ id, status: 'Failed', error: String(error.stack || error), uiActionRange: [started, result.uiActions.length] })
    result.observations[id + '-dom'] = await ev(() => ({ text: document.body.innerText.slice(-16000), buttons: [...document.querySelectorAll('button')].filter(e => e.getBoundingClientRect().width).map(e => ({ text: e.textContent, label: e.getAttribute('aria-label'), disabled: e.disabled, title: e.title })) })).catch(() => null)
    await capture(id + '-failure').catch(() => {})
    if (!completed) await key('Escape').catch(() => {})
  }
  progress('check completed'); delete result.activeCheck
}
const setup = async (label, fn, ...args) => {
  result.setup.push({ label, method: 'semantic IPC fixture setup, not UI evidence' })
  return ev(fn, ...args)
}
const activate = async id => { await setup('Activate isolated workspace', id => window.videoTool.setActiveWorkspaceItem(id), id); await reload() }
const audioView = async target => target.kind === 'chat'
  ? ev(async target => { const p = await window.videoTool.listChatAudioMessages({ workspaceItemId: target.item.id }); return p.items[0]?.generation }, target)
  : ev(target => window.videoTool.getAudioGenerationNodeView({ workflowId: target.workflowId, nodeId: 'generation' }), target)
const terminalAudio = target => wait(async () => {
  const view = await audioView(target), run = view?.runs?.[0]
  if (['failed', 'cancelled', 'submission_unknown'].includes(run?.status)) throw Error(JSON.stringify(run))
  return run?.status === 'succeeded' && view.artifacts.length ? view : null
}, target.kind + ' audio result', 90000)
const selectCanvasGeneration = async () => {
  if (!await ev(() => Boolean(document.querySelector('.canvas-node-composer[data-node-id="generation"]')))) await click('.react-flow__node[data-id="generation"]')
  await wait(() => ev(() => Boolean(document.querySelector('.canvas-node-composer[data-node-id="generation"]'))), 'selected generation composer')
}
const runAudio = async target => {
  if (target.kind === 'canvas') await selectCanvasGeneration()
  await click(target.kind === 'chat' ? '.chat-audio-composer-dock .media-composer__send' : '.canvas-node-composer[data-node-id="generation"] .media-composer__send')
  return terminalAudio(target)
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (detail, callback) => {
    result.network.push({ method: detail.method, url: detail.url }); callback({ cancel: true })
  })
  window = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'main window')
  window.setSize(1536, 1000); window.webContents.setBackgroundThrottling(false); window.show(); window.restore(); window.focus()
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'renderer ready')

  const persisted = {}
  const graph = target => ev(id => window.videoTool.getWorkflowForCanvasItem(id), target.item.id)
  const sameRecovered = (view, expected) => {
    const run = view.runs.find(r => r.id === expected.runId)
    const parent = view.artifacts.find(a => a.id === expected.parentId)
    const child = parent?.associatedArtifacts?.find(a => a.id === expected.childId)
    assert.equal(run?.status, 'succeeded')
    assert.equal(run.retrySourceRunId, expected.sourceRunId)
    assert.equal(parent?.runId, expected.runId); assert.equal(parent?.mediaKind, 'audio')
    assert.equal(child?.parentArtifactId, parent.id); assert.equal(child?.runId, run.id)
    assert.equal(child.contentIdentity, expected.childHash)
    assert.equal(view.selection?.artifactId, parent.id)
    return { run, parent, child }
  }
  if (config.phase === 'restart') {
    const expected = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    await check('reopen-identities', async () => {
      const voices = await ev(id => window.videoTool.listVoiceResources({ modelConfigId: id }), expected.clone.modelId)
      assert(voices.some(v => v.voiceId === expected.clone.voiceId && v.state === 'ready'))
      const draft = await ev(async id => (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft, expected.face.item.id)
      assert.deepEqual(draft, expected.face.draft)
      const current = await audioView(expected.sound.target)
      sameRecovered(current, expected.sound)
      const original = current.runs.find(r => r.id === expected.sound.sourceRunId)
      assert.equal(original?.status, 'failed')
      assert.deepEqual(original.inputSnapshot, expected.sound.originalInput)
      const importedGraph = await graph(expected.imported)
      assert.deepEqual(importedGraph.nodes, expected.imported.graph.nodes)
      assert.deepEqual(importedGraph.edges, expected.imported.graph.edges)
      assert.deepEqual(await ev(id => window.videoTool.listImportedCanvasResults(id), importedGraph.id), expected.imported.snapshots)
      const importedAudio = await ev((workflowId, nodeId) => window.videoTool.getAudioGenerationNodeView({ workflowId, nodeId }), importedGraph.id, expected.imported.audioNodeId)
      assert.deepEqual(importedAudio.artifacts, expected.imported.audioView.artifacts)
      assert.deepEqual(importedAudio.selection, expected.imported.audioView.selection)
      await activate(expected.sound.target.item.id)
      await key('Escape')
      await click('.associated-audio-video summary')
      await wait(() => ev(() => [...document.querySelectorAll('.associated-audio-video video')].some(v => v.readyState >= 1 && v.videoWidth > 0)), 'reopened companion decodes')
      await capture('restart-recovered-parent-and-companion')
      assert.equal(postCount(), 0, 'Restart must never create or synchronize remotely')
      return { voiceId: expected.clone.voiceId, runId: expected.sound.runId, sourceRunId: expected.sound.sourceRunId,
        parentId: expected.sound.parentId, childId: expected.sound.childId, importedWorkspaceId: expected.imported.item.id, noProviderPost: true }
    })
    assert.equal(result.network.length, 0); done(); return
  }
  const fixture = await setup('Synthetic provider installations, models and local object storage', async () => {
    const api = window.videoTool, { registryFingerprint } = await api.listProviderInstallationDefinitions()
    const minimax = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official', connectionScope: 'minimax.speech', url: 'https://api.minimax.cn/v1', apiKey: 'test-provider-chain-synthetic-workspace', displayName: 'Synthetic speech audit' })
    const kling = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'kling', connectionKind: 'official', url: 'https://api-beijing.klingai.com', apiKey: 'test-provider-chain-synthetic-workspace', displayName: 'Synthetic media audit' })
    const models = {}
    for (const [name, installation, upstreamModel] of [['speech', minimax, 'speech-2.8-hd'], ['sound', kling, 'kling-video-to-audio'], ['avatar', kling, 'kling-avatar'], ['lip', kling, 'kling-lip-sync']]) models[name] = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'speech', modelConfigId: models.speech.id })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'video_to_sound', modelConfigId: models.sound.id })
    const settings = await api.getSettings()
    await api.saveObjectStorageConfig({ ...settings.objectStorage, enabled: true, vendor: 'aliyun-oss', authMode: 'long_term_key', accessKeyId: 'test-provider-chain-synthetic-access', accessKeySecret: 'test-provider-chain-synthetic-secret', region: 'cn-beijing', bucket: 'synthetic', publicDomain: 'https://storage.provider-chain.invalid', generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false })
    return { registryFingerprint, minimax, kling, models, audio: await api.getChatAudioConfiguration() }
  })
  result.checks.push({ id: 'configuration', status: 'Passed', evidence: 'Semantic fixture setup, not settings UI acceptance', modelIds: Object.fromEntries(Object.entries(fixture.models).map(([k, v]) => [k, v.id])) })
  assert.equal(postCount(), 0, 'Configuring models must not submit provider requests')
  const assets = await setup('Import generated synthetic image, audio and video fixtures', async media => {
    const assets = {}
    for (const kind of ['image', 'audio', 'video']) {
      const extension = kind === 'image' ? 'png' : kind === 'audio' ? 'mp3' : 'mp4'
      assets[kind] = (await window.videoTool.uploadLocalAssetFile({ targetLibrary: 'local', assetType: kind[0].toUpperCase() + kind.slice(1), name: 'Acceptance synthetic ' + kind, fileName: 'fixture.' + extension, mimeType: kind === 'audio' ? 'audio/mpeg' : kind + '/' + extension, bytes: Uint8Array.from(atob(media[kind]), c => c.charCodeAt(0)).buffer })).asset
    }
    const library = await window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'all', limit: 100 })
    return { assets, videoReference: library.items.find(row => row.entry.source.kind === 'legacy_asset' && row.entry.source.assetId === assets.video.id) }
  }, config.media)
  assert(assets.videoReference, 'Imported video must be in the local library')
  const parameters = name => {
    const m = fixture.audio.models.find(m => m.id === fixture.models[name].id)
    assert(m, 'Audio configuration contains ' + name)
    return { schemaId: m.parameters.schemaId, values: Object.fromEntries(m.parameters.controls.filter(c => c.defaultValue !== undefined).map(c => [c.key, c.defaultValue])) }
  }
  const audioTargets = {}, allTargets = {}, completedFlows = {}, companionEvidence = []
  const createAudio = async (surface, name, title) => {
    const mode = name === 'speech' ? 'speech' : 'video_to_sound', model = fixture.models[name]
    const target = await setup('Create ' + surface + ' ' + name + ' fixture draft', async (surface, title, mode, model, parameters, assets) => {
      const api = window.videoTool, state = await api.createWorkspaceItem({ kind: surface, title }), item = state.workspaceItems.find(i => i.title === title)
      if (!item) throw Error('Fixture workspace not created')
      await api.setActiveWorkspaceItem(item.id)
      if (surface === 'chat') {
        await api.setChatGenerationMode(item.id, 'audio')
        const saved = await api.getChatAudioDraft(item.id)
        const row = assets.videoReference
        await api.saveChatAudioDraft({ operationId: crypto.randomUUID(), workspaceItemId: item.id, expectedRevision: saved.revision, draft: { ...saved.draft, version: 2, mode, [mode]: { ...saved.draft[mode], prompt: mode === 'speech' ? 'This is a synthetic local acceptance voice.' : 'Synthetic ambient soundtrack', modelConfigId: model.id, parameterState: parameters, references: mode === 'speech' ? [] : [{ entryId: row.entry.id, placementId: row.placement.id, expectedRevision: row.entry.revision }] } } })
        return { kind: surface, item }
      }
      const doc = await api.getWorkflowForCanvasItem(item.id), nodes = [{ id: 'generation', type: 'audio_generation', position: { x: 340, y: 80 }, data: { label: title, labelMode: 'custom', prompt: mode === 'speech' ? 'This is a synthetic local acceptance voice.' : 'Synthetic ambient soundtrack', modelConfigId: model.id, providerId: '', model: model.upstreamModel ?? '', audioIntent: mode, audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' }, parameterState: parameters } }], edges = []
      if (mode !== 'speech') { const source = assets.assets.video; nodes.push({ id: 'source-video', type: 'video_asset', position: { x: 0, y: 80 }, data: { assetId: source.id, assetUrl: source.assetUrl, name: source.name, status: source.status, namespace: 'hoodmagic' } }); edges.push({ id: 'source-edge', sourceNodeId: 'source-video', targetNodeId: 'generation', sourceHandle: 'video', targetHandle: 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'source-video', assetId: source.id } }) }
      await api.saveWorkflow({ workflow: { ...doc, nodes, edges }, expectedRevision: doc.revision })
      return { kind: surface, item, workflowId: doc.id }
    }, surface, title, mode, model, parameters(name), assets)
    await reload()
    await wait(() => ev(surface => Boolean(document.querySelector(surface === 'chat' ? '.chat-audio-composer-dock' : '.react-flow__node[data-id="generation"]')), surface), surface + ' draft UI')
    if (surface === 'canvas') await selectCanvasGeneration()
    return target
  }

  await check('clone-unknown-reconcile', async () => {
    const target = await createAudio('chat', 'speech', 'Negative clone reconciliation')
    const before = await ev(id => window.videoTool.getChatAudioDraft(id), target.item.id)
    await click('.chat-audio-composer-dock .workflow-parameter-control__trigger')
    await click('.workflow-parameter-panel button', '选择音色 / 克隆音色')
    await wait(() => ev(() => document.querySelector('.voice-resource-settings')?.getAttribute('aria-busy') === 'false'), 'voice dialog ready')
    const label = 'Accepted clone with lost acknowledgment'
    await type('.voice-resource-settings input[aria-label="新音色名称"]', label)
    await click('.voice-resource-settings input[aria-label="确认拥有声音授权并同意提交样本"]')
    await click('.voice-resource-settings button', '选择音频并创建音色')
    const unknown = await wait(() => ev(async (modelId, label) => (await window.videoTool.listVoiceResources({ modelConfigId: modelId })).find(v => v.label === label && v.state === 'submission_unknown'), fixture.models.speech.id, label), 'durable ambiguous clone')
    await wait(() => ev(() => document.querySelector('.voice-resource-settings')?.getAttribute('aria-busy') === 'false'), 'clone failure UI')
    const retained = await ev(() => ({
      label: document.querySelector('.voice-resource-settings input[aria-label="新音色名称"]').value,
      consent: document.querySelector('.voice-resource-settings input[type=checkbox]').checked,
      text: document.querySelector('.voice-resource-settings').textContent,
    }))
    assert.equal(retained.label, label); assert.equal(retained.consent, true)
    assert(retained.text.includes('状态待确认')); assert.equal(unknown.enabled, false)
    assert.equal(postCount('/v1/voice_clone'), 1); assert.equal(postCount('/v1/files/upload'), 1)
    assert.equal(postCount('/v1/t2a_v2'), 0, 'Clone recovery must not synthesize')
    await capture('clone-unknown-inputs-retained')
    await click('.voice-resource-settings button', '同步音色')
    await wait(() => ev(async (modelId, voiceId) => (await window.videoTool.listVoiceResources({ modelConfigId: modelId })).some(v => v.voiceId === voiceId && v.state === 'ready'), fixture.models.speech.id, unknown.voiceId), 'explicit reconciliation of same voice')
    assert.equal(postCount('/v1/voice_clone'), 1); assert.equal(postCount('/v1/files/upload'), 1)
    assert.equal(postCount('/v1/get_voice'), 1)
    assert.deepEqual((await ev(id => window.videoTool.getChatAudioDraft(id), target.item.id)).draft, before.draft, 'Failed clone and sync must not replace composer inputs')
    await capture('clone-explicit-sync-same-identity')
    persisted.clone = { modelId: fixture.models.speech.id, voiceId: unknown.voiceId }
    await click('.chat-audio-voice-dialog footer button')
    return { voiceId: unknown.voiceId, retained, createCount: 1, syncCount: 1, noSynthesis: true }
  })
  await check('face-stale-and-invalid-interval', async () => {
    const target = await setup('Create lip-sync input draft', async (model, assets) => {
      const api = window.videoTool, title = 'Negative late face response'
      const state = await api.createWorkspaceItem({ kind: 'chat', title }), item = state.workspaceItems.find(i => i.title === title)
      await api.setActiveWorkspaceItem(item.id); await api.setChatGenerationMode(item.id, 'video')
      const draft = { videoGenerationMode: 'lip_sync', modelConfigId: model.id, resolution: '720p', ratio: 'adaptive', duration: -1,
        generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '',
        lipSync: { audioStartMs: 0, audioEndMs: 3000, insertAtMs: 0 },
        composer: { videoPrompt: 'Negative face scope', videoReferences: [{ assetId: assets.video.id, role: 'reference_video' }, { assetId: assets.audio.id, role: 'reference_audio' }],
          imagePrompt: '', image: { modelConfigId: '', providerProfileId: '', size: '', aspectRatio: 'smart', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } }
      await api.setChatVideoDraft(item.id, draft)
      return { kind: 'chat', item, initial: draft }
    }, fixture.models.lip, assets.assets)
    await reload(); await click('.video-parameter-picker > button')
    await click('.video-specialized-controls button', '检测人脸')
    await wait(() => postCount('/v1/videos/identify-face') === 1, 'face HTTP entered held synthetic response')
    await key('Escape')
    await click('.composer-material-stack__trigger')
    await click('.chat-material-tray__remove[aria-label="移除 Acceptance synthetic audio"]')
    const changed = await wait(() => ev(async id => {
      const draft = (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft
      return draft?.composer.videoReferences.length === 1 ? draft : null
    }, target.item.id), 'native removal persists while detection is pending')
    assert.equal(changed.composer.videoReferences[0].assetId, assets.assets.video.id)
    await delay(6500)
    await key('Escape'); await click('.video-parameter-picker > button')
    const stale = await ev(() => ({
      options: [...document.querySelectorAll('.video-specialized-controls select option')].map(e => e.value),
      disabled: document.querySelector('.media-composer__send')?.disabled,
    }))
    assert(!stale.options.includes('stale-face'), 'Late face cannot be applied after input changes')
    const after = await ev(async id => (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft, target.item.id)
    assert(!after.lipSync?.detectionId && !after.lipSync?.faceId)
    assert.equal(postCount('/v1/videos/advanced-lip-sync'), 0)
    await capture('lip-sync-stale-response-rejected')
    await setup('Restore valid media for independent invalid-interval assertion', (id, draft) => window.videoTool.setChatVideoDraft(id, draft), target.item.id, target.initial)
    await reload(); await click('.video-parameter-picker > button')
    await click('.video-specialized-controls button', '检测人脸')
    await wait(() => ev(() => [...document.querySelectorAll('.video-specialized-controls select option')].some(e => e.value === 'current-face-1')), 'current detection options')
    await click('.video-specialized-controls select'); await key('Home'); await key('Enter')
    await wait(() => ev(() => document.querySelector('.video-specialized-controls select')?.value === 'current-face-1'), 'explicit current face')
    const validBefore = await wait(() => ev(async id => {
      const draft = (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft
      return draft?.lipSync?.faceId === 'current-face-1' ? draft : null
    }, target.item.id), 'explicit face selection persists before invalid editing')
    assert.equal(await ev(() => document.querySelector('.media-composer__send')?.disabled), false, 'The valid baseline must be ready before testing interval rejection')
    await type(await lipInputSelector('audioStartMs'), '4000')
    await type(await lipInputSelector('audioEndMs'), '3000')
    const invalid = await wait(async () => {
      const interval = await readLipInterval()
      return interval.audioStartMs === 4000 && interval.audioEndMs === 3000 &&
        await ev(() => document.querySelector('.media-composer__send')?.disabled) ? interval : null
    }, 'invalid local interval retains input and disables submit')
    // An invalid interval is intentionally rejected by the existing IPC schema.
    // Do not mistake this local editor state for a durable draft or hide its save error.
    await wait(() => ev(() => document.body.innerText.includes('聊天草稿保存失败')), 'invalid draft persistence remains rejected')
    const savedAfterInvalid = await ev(async id => (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft, target.item.id)
    assert.deepEqual(savedAfterInvalid, validBefore, 'Rejected invalid input must not replace the last valid durable draft')
    assert.equal(postCount('/v1/videos/advanced-lip-sync'), 0)
    await capture('lip-sync-invalid-interval-blocks-submit')
    await key('Escape'); await click('.video-parameter-picker > button')
    assert.deepEqual(await readLipInterval(), invalid, 'Closing and reopening the parameter panel must retain invalid local edits')
    await type(await lipInputSelector('audioStartMs'), '1000')
    const corrected = await wait(() => ev(async id => {
      const draft = (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.videoDraft
      return draft?.lipSync?.audioStartMs === 1000 && draft.lipSync.audioEndMs === 3000 ? draft : null
    }, target.item.id), 'explicit correction persists without submit')
    assert.equal(await ev(() => document.querySelector('.media-composer__send')?.disabled), false)
    assert.equal(postCount('/v1/videos/advanced-lip-sync'), 0)
    await capture('lip-sync-corrected-draft-no-generation'); await key('Escape')
    persisted.face = { item: target.item, draft: corrected }
    return { stale, originalMediaRetained: true, invalidInterval: invalid, invalidDraftRejected: true,
      localEditsRetained: true, correctedInterval: corrected.lipSync, generationPostCount: 0 }
  })
  let recoveredTarget
  await check('companion-local-recovery', async () => {
    const target = await createAudio('canvas', 'sound', 'Negative soundtrack local recovery')
    recoveredTarget = target
    await click('.canvas-node-composer[data-node-id="generation"] .media-composer__send')
    const failed = await wait(async () => {
      const view = await audioView(target), run = view?.runs?.[0]
      return run?.status === 'failed' ? { view, run } : null
    }, 'companion download failure', 90000)
    assert.equal(failed.run.error?.recoveryAvailable, true)
    assert.equal(postCount('/v1/audio/video-to-audio'), 1)
    const beforeRequests = requests()
    assert.equal(beforeRequests.filter(r => r.path === '/audio.mp3').length, 1, 'Primary audio downloaded once')
    assert.equal(beforeRequests.filter(r => r.path === '/video.mp4').length, 1)
    assert.equal(failed.view.artifacts.length, 0, 'Current product publishes atomic audio-plus-companion results, not a partial success')
    await selectCanvasGeneration()
    const label = failed.run.error.code === 'audio_result_save_failed' ? '恢复保存' : '重新下载'
    await wait(() => ev(label => document.querySelector('.canvas-node-composer[data-node-id="generation"] .media-composer__send')?.getAttribute('aria-label') === label, label), 'explicit local recovery action')
    await capture('soundtrack-companion-download-failed')
    await click('.canvas-node-composer[data-node-id="generation"] .media-composer__send', label)
    const view = await wait(async () => {
      const next = await audioView(target), attempt = next?.runs?.[0]
      if (!attempt || attempt.id === failed.run.id) return null
      if (['failed', 'cancelled', 'submission_unknown'].includes(attempt.status)) throw Error(JSON.stringify(attempt))
      return attempt.status === 'succeeded' && next.artifacts.length ? next : null
    }, 'explicit local recovery result', 90000), run = view.runs[0]
    assert.equal(run.submittedBy, 'recovery'); assert.equal(run.retrySourceRunId, failed.run.id)
    assert.deepEqual(run.inputSnapshot, failed.run.inputSnapshot)
    assert.equal(postCount('/v1/audio/video-to-audio'), 1, 'Recovery may not create a new remote generation')
    assert.equal(requests().filter(r => r.path === '/audio.mp3').length, 1, 'Downloaded audio receipt must be reused')
    assert.equal(requests().filter(r => r.path === '/video.mp4').length, 2)
    const parent = view.artifacts.find(a => a.id === view.selection?.artifactId)
    assert.equal(parent?.mediaKind, 'audio')
    const child = parent.associatedArtifacts?.[0]
    assert(child); assert.equal(child.parentArtifactId, parent.id); assert.equal(child.runId, run.id)
    assert.equal(child.contentIdentity, 'sha256:' + sha(Buffer.from(config.media.video, 'base64')))
    persisted.sound = { target, sourceRunId: failed.run.id, runId: run.id, parentId: parent.id, childId: child.id,
      childHash: child.contentIdentity, originalInput: failed.run.inputSnapshot }
    sameRecovered(view, persisted.sound)
    await key('Escape'); await click('.associated-audio-video summary')
    await wait(() => ev(() => [...document.querySelectorAll('.associated-audio-video video')].some(v => v.readyState >= 1 && v.videoWidth > 0)), 'recovered companion native player')
    await capture('soundtrack-recovered-same-remote-lineage')
    return { ...persisted.sound, publication: 'atomic audio plus companion', remoteCreateCount: 1,
      localRecoveryUsesNewLinkedRun: true, primaryDownloadReused: true }
  })
  await check('downstream-undo-import', async () => {
    assert(recoveredTarget && persisted.sound, 'Recovered companion fixture required')
    const target = recoveredTarget, prior = await graph(target)
    const pinned = await setup('Seed explicit downstream pinned audio reference', async (target, primary, model, image) => {
      const api = window.videoTool, doc = await api.getWorkflowForCanvasItem(target.item.id)
      const downstream = { id: 'downstream', type: 'video_generation', position: { x: 720, y: 80 },
        data: { label: 'Downstream recovered audio', labelMode: 'custom', modelConfigId: model.id, prompt: 'Recovered audio reference',
          generationMode: 'avatar', functionMode: 'generate', duration: -1, resolution: '720p', ratio: 'adaptive',
          generateAudio: false, watermark: false, returnLastFrame: false, enableWebSearch: false, avatar: { quality: 'std' } } }
      const portrait = { id: 'portrait', type: 'image_asset', position: { x: 720, y: 440 }, data: { assetId: image.id, assetUrl: image.assetUrl, name: image.name, status: image.status, namespace: 'hoodmagic' } }
      const binding = { mode: 'pinned', sourceNodeId: 'generation', runId: primary.runId, artifactId: primary.parentId }
      const edges = [...doc.edges,
        { id: 'recovered-audio-edge', sourceNodeId: 'generation', targetNodeId: 'downstream', sourceHandle: 'audio', targetHandle: 'referenceAudios', order: 0, binding },
        { id: 'portrait-edge', sourceNodeId: 'portrait', targetNodeId: 'downstream', sourceHandle: 'image', targetHandle: 'referenceImages', order: 0, binding: { mode: 'asset', sourceNodeId: 'portrait', assetId: image.id } }]
      await api.saveWorkflow({ workflow: { ...doc, nodes: [...doc.nodes, downstream, portrait], edges }, expectedRevision: doc.revision })
      return binding
    }, target, persisted.sound, fixture.models.avatar, assets.assets.image)
    await reload()
    await click('.react-flow__node[data-id="downstream"]')
    await click('.canvas-node-composer[data-node-id="downstream"] .media-composer__send')
    const downstream = await wait(() => ev(async id => {
      const view = await window.videoTool.getVideoGenerationNodeView({ workflowId: id, nodeId: 'downstream' })
      const run = view.runs[0]
      if (run?.status === 'failed') throw Error(JSON.stringify(run.error))
      return run?.status === 'succeeded' ? run : null
    }, target.workflowId), 'downstream uses exact recovered audio', 90000)
    const body = requests().find(r => r.path === '/v1/videos/avatar/image2video' && r.method === 'POST')?.nativeBody
    assert(body?.sound_file && body?.image)
    assert.equal(postCount('/v1/audio/video-to-audio'), 1)
    assert.deepEqual((await graph(target)).edges.find(e => e.id === 'recovered-audio-edge').binding, pinned)
    await key('Escape')
    await click('.react-flow__node[data-id="downstream"]')
    assert(await ev(() => Boolean(document.querySelector('.react-flow__node[data-id="downstream"].selected'))), 'Delete must target the selected downstream node')
    const deleteOwner = await ev(async (workflowId, itemId) => {
      const session = await window.videoTool.getSessionState()
      const view = await window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId: 'downstream' })
      const doc = await window.videoTool.getWorkflowForCanvasItem(itemId)
      return { activeItem: session.activeWorkspaceItem, workflowId: doc.id, runs: view.runs.map(run => ({ id: run.id, status: run.status })) }
    }, target.workflowId, target.item.id)
    assert.deepEqual(deleteOwner.activeItem, { kind: 'canvas', id: target.item.id })
    assert.equal(deleteOwner.workflowId, target.workflowId)
    assert.deepEqual(deleteOwner.runs, [{ id: downstream.id, status: 'succeeded' }], 'Only the known completed disposable downstream run may be confirmed')
    const confirmationOperationId = crypto.randomUUID()
    result.setup.push({ label: 'One-shot exact downstream generation-node confirmation response', method: 'synthetic dialog response fixture; native confirmation dialog UI is not covered', operationId: confirmationOperationId, nodeId: 'downstream', runId: downstream.id })
    await ev(armDownstreamDeletionConfirmation, confirmationOperationId)
    let confirmation
    try {
      await key('Delete')
      confirmation = await wait(() => ev(() => {
        const state = window.__hoodmagicNegativeDownstreamDeleteConfirmation
        return state?.calls.length ? { operationId: state.operationId, expectedMessage: state.expectedMessage, calls: state.calls, restored: state.restore() } : null
      }), 'one exact native delete confirmation response', 10000)
      assert.equal(confirmation.operationId, confirmationOperationId)
      assert.equal(confirmation.calls.length, 1)
      assert.deepEqual(confirmation.calls[0], { message: confirmation.expectedMessage, selected: ['downstream'], accepted: true })
      assert.equal(confirmation.restored, true)
      result.observations.downstreamDeletionConfirmation = confirmation
      progress('one-shot synthetic confirmation restored')
      await wait(async () => !(await graph(target)).nodes.some(n => n.id === 'downstream'), 'native delete downstream')
    } finally {
      if (!completed) await ev(() => {
        const key = '__hoodmagicNegativeDownstreamDeleteConfirmation', state = window[key]
        if (state && !state.restore()) throw Error('Synthetic confirmation could not restore original handler')
        delete window[key]
      })
    }
    await click('.canvas-toolbar button', '撤销')
    const restored = await wait(async () => { const doc = await graph(target); return doc.nodes.some(n => n.id === 'downstream') ? doc : null }, 'native undo restores downstream')
    assert.deepEqual(restored.edges.find(e => e.id === 'recovered-audio-edge').binding, pinned)
    sameRecovered(await audioView(target), persisted.sound)
    await capture('recovered-downstream-reference-after-undo')
    exportPath = path.join(config.output, 'recovered-soundtrack.hoodproject')
    await click('.canvas-project-menu > button')
    await click('.project-command-menu button', '导出画板工程')
    await click('.project-transfer-panel button', '导出')
    await wait(() => ev(() => Boolean(document.querySelector('[data-project-export]'))), 'frozen project snapshot')
    await click('.project-transfer-panel button', '导出')
    await wait(() => fs.existsSync(exportPath), 'real project archive saved')
    await wait(() => ev(() => !document.querySelector('.project-transfer-close')?.disabled), 'export finished')
    await key('Escape')
    openPath = exportPath
    await click('.canvas-project-menu > button')
    await click('.project-command-menu button', '打开画板工程')
    await click('.project-transfer-panel button', '选择工程包')
    await wait(() => ev(() => Boolean(document.querySelector('[data-project-import]'))), 'project import inspected')
    const title = 'Imported recovered soundtrack'
    await type('.project-transfer-name input', title)
    const beforePosts = postCount()
    await click('.project-transfer-panel button', '打开')
    await wait(() => ev(() => !document.querySelector('.project-transfer-panel')), 'import opens independent Canvas')
    const imported = await ev(async title => {
      const item = (await window.videoTool.getSessionState()).workspaceItems.find(i => i.title === title)
      const graph = await window.videoTool.getWorkflowForCanvasItem(item.id)
      const audioNode = graph.nodes.find(n => n.type === 'audio_generation')
      return { item, graph, snapshots: await window.videoTool.listImportedCanvasResults(graph.id), audioNodeId: audioNode.id,
        audioView: await window.videoTool.getAudioGenerationNodeView({ workflowId: graph.id, nodeId: audioNode.id }) }
    }, title)
    assert.notEqual(imported.item.id, target.item.id)
    assert(imported.graph.nodes.every(n => !restored.nodes.some(old => old.id === n.id)), 'Import must remap graph identities')
    const importedEdge = imported.graph.edges.find(e => e.binding?.mode === 'imported')
    assert(importedEdge, 'Pinned recovered result must become an explicit imported reference')
    const importedParent = imported.audioView.artifacts.find(a => a.id === imported.audioView.selection?.artifactId)
    const importedChild = importedParent?.associatedArtifacts?.[0]
    assert.equal(importedParent?.mediaKind, 'audio'); assert(importedChild, 'Portable result must retain its companion')
    assert.notEqual(importedParent.id, persisted.sound.parentId); assert.notEqual(importedChild.id, persisted.sound.childId)
    assert.equal(importedChild.parentArtifactId, importedParent.id)
    assert.equal(importedChild.contentIdentity, persisted.sound.childHash)
    assert.equal(postCount(), beforePosts, 'Import and undo must never generate')
    persisted.imported = imported
    await capture('imported-recovered-parent-companion-and-downstream')
    return { sourceWorkspaceId: target.item.id, importedWorkspaceId: imported.item.id, downstreamRunId: downstream.id,
      pinned, importedBinding: importedEdge.binding, archiveSha256: sha(fs.readFileSync(exportPath)), originalNodeCount: prior.nodes.length }
  })
  await check('narrow-canvas-zoom', async () => {
    assert(recoveredTarget && persisted.sound)
    await setup('Non-default persisted Canvas viewport', id => {
      localStorage.setItem('hoodmagic.canvas-view-state.v2:' + encodeURIComponent(id), JSON.stringify({
        version: 2, workflowId: id, viewport: { x: 48, y: 32, zoom: 0.72 }, selectedNodeId: 'generation',
        panelWidths: {}, sharedView: { enabled: false, revision: 0 }, updatedAt: new Date().toISOString(),
      }))
    }, recoveredTarget.workflowId)
    window.setSize(1100, 900)
    await activate(recoveredTarget.item.id)
    await selectCanvasGeneration()
    const geometry = await ev(() => {
      const composer = document.querySelector('.canvas-node-composer[data-node-id="generation"]')
      const r = composer.getBoundingClientRect(), send = composer.querySelector('.media-composer__send').getBoundingClientRect()
      return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
        transform: document.querySelector('.react-flow__viewport').style.transform,
        composer: r.toJSON(), submit: send.toJSON(), loading: document.body.innerText.trim() === 'Loading...' }
    })
    assert(geometry.transform.includes('scale(0.72)'), 'Must inspect a non-default Canvas zoom')
    assert(!geometry.loading && geometry.scrollWidth <= geometry.width + 2)
    for (const r of [geometry.composer, geometry.submit]) assert(r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= geometry.width + 1 && r.bottom <= geometry.height + 1, 'Composer/actions must fit narrow window')
    await capture('narrow-canvas-072-recovered-audio')
    return { geometry, nativeDpi: 'Unrun', note: 'Canvas viewport zoom, not OS DPI certification' }
  })
  if (persisted.clone && persisted.face && persisted.sound && persisted.imported) {
    fs.writeFileSync(statePath, JSON.stringify(persisted, null, 2)); result.restartPrepared = true
  }
  assert.equal(result.network.length, 0, 'Unexpected actual renderer HTTP')
  done()
}).catch(done)
setTimeout(() => done(Error('Negative application acceptance deadline exceeded')), 600000)
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
