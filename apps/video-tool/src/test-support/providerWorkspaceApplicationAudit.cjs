'use strict'
// Real Electron acceptance. IPC is used only for isolated fixture setup and read-only assertions.
// Every clone, voice selection, detection, generation, companion export/reveal/library action
// is driven through the mounted UI with native Electron input events.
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
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const requests = () => fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
const postCount = route => requests().filter(r => r.method === 'POST' && (!route || r.path === route)).length
const done = error => {
  if (completed) return
  completed = true
  if (error) result.error = String(error.stack || error)
  result.status = error || result.checks.some(c => c.status === 'Failed') ? 'Failed' : 'Passed'
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2))
  app.exit(result.status === 'Passed' ? 0 : 1)
}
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
const ev = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
const key = async (keyCode, modifiers = []) => {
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
  window.webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y })
  window.webContents.sendInputEvent({ type: 'mouseDown', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  window.webContents.sendInputEvent({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  result.uiActions.push({ type: 'native-click', selector, label: point.label, at: new Date().toISOString() })
  await delay(180)
}
const type = async (selector, value) => {
  await click(selector)
  assert(await ev(selector => document.activeElement?.matches(selector), selector), 'Typing target must retain actual focus: ' + selector)
  await key('a', ['control'])
  await window.webContents.insertText(value)
  assert(await ev((selector, value) => document.activeElement?.matches(selector) && document.activeElement.value === value, selector, value), 'Native typing must update the focused product control: ' + selector)
  result.uiActions.push({ type: 'native-text', selector, value })
  await delay(160)
}
const capture = async name => {
  const file = name + '.png'
  fs.writeFileSync(path.join(config.output, file), (await window.webContents.capturePage()).toPNG())
  result.captures.push({ name, file, evidence: 'Actual built Electron window capture' })
}
const reload = async () => {
  await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() })
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'renderer after reload')
  await delay(400)
}
const check = async (id, fn) => {
  const started = result.uiActions.length
  try {
    const details = await fn()
    result.checks.push({ id, status: 'Passed', uiActionRange: [started, result.uiActions.length], ...details })
  } catch (error) {
    result.checks.push({ id, status: 'Failed', error: String(error.stack || error), uiActionRange: [started, result.uiActions.length] })
    result.observations[id + '-dom'] = await ev(() => ({ text: document.body.innerText.slice(-16000), buttons: [...document.querySelectorAll('button')].filter(e => e.getBoundingClientRect().width).map(e => ({ text: e.textContent, label: e.getAttribute('aria-label'), disabled: e.disabled, title: e.title })) })).catch(() => null)
    await capture(id + '-failure').catch(() => {})
    await key('Escape').catch(() => {})
  }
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
const nativeDetection = async (target, prefix) => {
  if (target.kind === 'canvas') await selectCanvasGeneration()
  const selector = target.kind === 'chat' ? '.video-parameter-picker > button' : '.canvas-node-composer[data-node-id="generation"] .video-parameter-picker > button'
  const beforeGeneration = postCount('/v1/videos/advanced-lip-sync')
  await click(selector)
  await click('.video-specialized-controls button', '检测人脸')
  await wait(() => ev(() => [...document.querySelectorAll('.video-specialized-controls select option')].some(e => e.value === 'synthetic-face-1')), 'explicit detection options')
  await click('.video-specialized-controls select')
  await key('Home'); await key('Enter')
  await wait(() => ev(() => document.querySelector('.video-specialized-controls select')?.value === 'synthetic-face-1'), 'explicit selected face')
  assert.equal(postCount('/v1/videos/advanced-lip-sync'), beforeGeneration, 'Detection must not submit a generation')
  await capture(prefix + '-face-selected')
  await key('Escape')
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (detail, callback) => {
    result.network.push({ method: detail.method, url: detail.url }); callback({ cancel: true })
  })
  window = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'main window')
  window.setSize(1536, 1000); window.webContents.setBackgroundThrottling(false); window.show(); window.restore(); window.focus()
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'renderer ready')
  if (config.phase === 'restart') {
    const expected = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    await check('draft-restart', async () => {
      const actual = await ev(async targets => {
        const out = {}
        for (const [name, target] of Object.entries(targets)) {
          if (target.kind === 'chat') out[name] = (await window.videoTool.getChatAudioDraft(target.item.id)).draft
          else out[name] = (await window.videoTool.getWorkflowForCanvasItem(target.item.id)).nodes.map(n => ({ id: n.id, type: n.type, data: n.data }))
        }
        return out
      }, expected.audioTargets)
      assert.deepEqual(actual, expected.drafts)
      for (const [name, flow] of Object.entries(expected.completedFlows)) {
        const accepted = await ev(async flow => {
          if (flow.mediaKind === 'video' && flow.target.kind === 'chat') return (await window.videoTool.listVideoTasks()).find(run => run.id === flow.runId)
          const views = flow.target.kind === 'chat'
            ? (await window.videoTool.listChatAudioMessages({ workspaceItemId: flow.target.item.id })).items.map(row => row.generation)
            : [await window.videoTool[flow.mediaKind === 'video' ? 'getVideoGenerationNodeView' : 'getAudioGenerationNodeView']({ workflowId: flow.target.workflowId, nodeId: 'generation' })]
          return views.flatMap(view => view.runs).find(run => run.id === flow.runId)
        }, flow)
        assert(accepted, name + ' must retain its actual accepted task ID')
        assert.equal(accepted.status, 'succeeded', name + ' must retain its completed result')
        if (flow.inputSnapshot) assert.deepEqual(accepted.inputSnapshot, flow.inputSnapshot, name + ' must retain its original recipe')
      }
      assert.equal(postCount(), 0, 'Reopening must not resubmit any completed or pending flow')
      return { persistedWorkspaceCount: Object.keys(actual).length, retainedFlowIds: Object.fromEntries(Object.entries(expected.completedFlows).map(([name, flow]) => [name, flow.runId])) }
    })
    await check('async-restart', async () => {
      const view = await terminalAudio(expected.pending)
      assert.equal(view.runs[0].id, expected.pendingRunId)
      assert.deepEqual(view.runs[0].inputSnapshot, expected.pendingInputSnapshot)
      assert(requests().some(r => r.method === 'GET' && r.path === expected.pendingPollPath), 'Restart must poll the original provider task route')
      assert.equal(postCount('/v1/audio/video-to-audio'), 0, 'Restart must poll, not resubmit')
      assert.equal(view.artifacts[0].mediaKind, 'audio')
      await activate(expected.pending.item.id)
      await wait(() => ev(() => Boolean(document.querySelector('.chat-audio-composer-dock'))), 'restored audio workspace')
      await capture('restart-durable-audio-result')
      return { runId: expected.pendingRunId, noDuplicateSubmit: true }
    })
    assert.equal(result.network.length, 0, 'Unexpected renderer HTTP requests')
    done(); return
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
  const companion = async (target, view, label) => {
    if (target.kind === 'canvas') {
      await key('Escape')
      result.uiActions.push({ type: 'native-key', key: 'Escape', purpose: 'Close editing composer before inspecting the result' })
      await wait(() => ev(() => !document.querySelector('.canvas-node-composer[data-node-id="generation"]')), 'Canvas result is not covered by its editing composer')
    }
    const primary = view.artifacts.find(a => a.id === view.selection?.artifactId) ?? view.artifacts[0]
    assert.equal(primary.mediaKind, 'audio'); assert(primary.associatedArtifacts?.length)
    const video = primary.associatedArtifacts[0]
    assert.equal(video.mediaKind, 'video'); assert.equal(video.role, 'soundtrack_video'); assert.equal(video.parentArtifactId, primary.id)
    assert.equal(video.contentIdentity, 'sha256:' + sha(Buffer.from(config.media.video, 'base64')))
    const selector = '.associated-audio-video[data-associated-parent="' + primary.id + '"]'
    await click(selector + ' summary')
    const decoded = await wait(() => ev(selector => {
      const e = document.querySelector(selector + ' video')
      return e && e.readyState >= 1 && e.videoWidth > 0 ? { width: e.videoWidth, height: e.videoHeight, duration: e.duration, source: e.currentSrc } : null
    }, selector), 'visible associated preview decode')
    assert(decoded.source.startsWith('hoodmagic-media://'))
    // ArtifactPreview uses Chromium's native video controls, not DOM buttons.
    // Focus the actual unobscured media with native input and use its Space shortcut.
    await click(selector + ' video')
    assert(await ev(selector => document.activeElement === document.querySelector(selector + ' video'), selector), 'Native video must own keyboard focus')
    if (await ev(selector => document.querySelector(selector + ' video').paused, selector)) {
      await key('Space')
      result.uiActions.push({ type: 'native-key', key: 'Space', purpose: 'Play focused associated video' })
    }
    const playback = await wait(() => ev(selector => {
      const video = document.querySelector(selector + ' video')
      if (!video || video.error || video.readyState < 2 || video.currentTime <= 0.05) return null
      const r = video.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && hit && video.parentElement.contains(hit)
        ? { readyState: video.readyState, currentTime: video.currentTime, visible: true } : null
    }, selector), 'unobscured associated video native playback', 15000)
    Object.assign(decoded, playback)
    assert(await ev(selector => document.activeElement === document.querySelector(selector + ' video'), selector), 'Playing video must retain keyboard focus')
    await key('Space')
    result.uiActions.push({ type: 'native-key', key: 'Space', purpose: 'Pause focused associated video' })
    await wait(() => ev(selector => document.querySelector(selector + ' video').paused, selector), 'native associated video pause')
    exportPath = path.join(config.output, label + '-export.mp4')
    await click(selector + ' button', '导出视频')
    await wait(() => fs.existsSync(exportPath), 'associated export')
    assert.equal(sha(fs.readFileSync(exportPath)), sha(Buffer.from(config.media.video, 'base64')))
    const revealed = result.observations.revealed?.length ?? 0
    await click(selector + ' button', '打开文件位置')
    await wait(() => (result.observations.revealed?.length ?? 0) > revealed, 'associated reveal')
    assert(result.observations.revealed.at(-1).exists); assert.equal(result.observations.revealed.at(-1).sha256, sha(Buffer.from(config.media.video, 'base64')))
    await type(selector + ' input', label + ' companion')
    await click(selector + ' button', '保存视频到素材库')
    const row = await wait(() => ev(async title => (await window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, category: 'all', limit: 100 })).items.find(r => r.entry.title === title), label + ' companion'), 'associated library entry')
    assert.equal(row.entry.contentKind, 'video')
    await capture(label + '-companion')
    companionEvidence.push({ surface: target.kind, parentArtifactId: primary.id, associatedArtifactId: video.id, decoded, exportedSha256: sha(fs.readFileSync(exportPath)), libraryEntryId: row.entry.id })
  }
  const soundHistory = async (target, originalView) => {
    const page = await ev(id => window.videoTool.listChatAudioMessages({ workspaceItemId: id }), target.item.id)
    const original = page.items.find(row => row.generation.runs.some(run => run.id === originalView.runs[0].id))
    assert(original)
    const recipe = await ev(target => window.videoTool.getChatAudioRecipe(target), { workspaceItemId: target.item.id, messageId: original.message.id, runId: originalView.runs[0].id })
    assert.equal(recipe.mode, 'video_to_sound'); assert.equal(recipe.unavailableReferenceCount, 0); assert.equal(recipe.draft.references.length, 1)
    await setup('Different current composer draft for history isolation assertion', async (id, modelId, parameters) => {
      const saved = await window.videoTool.getChatAudioDraft(id)
      await window.videoTool.saveChatAudioDraft({ operationId: crypto.randomUUID(), workspaceItemId: id, expectedRevision: saved.revision, draft: { ...saved.draft, mode: 'speech', speech: { ...saved.draft.speech, modelConfigId: modelId, parameterState: parameters, prompt: 'Unrelated current speech draft', references: [] } } })
    }, target.item.id, fixture.models.speech.id, parameters('speech'))
    await reload()
    const card = '[data-audio-message-id="' + original.message.id + '"]'
    const before = postCount('/v1/audio/video-to-audio')
    await click(card + ' footer button', '重新编辑')
    const restored = await wait(() => ev(async (id, prompt) => {
      const record = await window.videoTool.getChatAudioDraft(id)
      return record.draft.mode === 'video_to_sound' && record.draft.video_to_sound.prompt === prompt ? record.draft : null
    }, target.item.id, recipe.draft.prompt), 'video-to-sound re-edit restores mode and prompt')
    assert.equal(restored.video_to_sound.modelConfigId, fixture.models.sound.id)
    assert.deepEqual(restored.video_to_sound.references, recipe.draft.references)
    assert.equal(postCount('/v1/audio/video-to-audio'), before, 'Re-edit must never submit')
    await capture('chat-video-sound-reedited')
    await type('.chat-audio-composer-dock textarea', 'Changed current draft must not replace frozen recipe.')
    const currentDraft = await wait(() => ev(async id => {
      const record = await window.videoTool.getChatAudioDraft(id)
      return record.draft.video_to_sound.prompt === 'Changed current draft must not replace frozen recipe.' ? record.draft : null
    }, target.item.id), 'edited draft persisted')
    await click(card + ' footer button', '再次生成')
    assert.equal(postCount('/v1/audio/video-to-audio'), before, 'Opening confirmation must not submit')
    await click('.chat-audio-action-dialog footer .primary-button')
    const generated = await wait(() => ev(async (id, originalId) => {
      const page = await window.videoTool.listChatAudioMessages({ workspaceItemId: id })
      const row = page.items.find(item => item.message.id !== originalId)
      if (row?.generation.runs[0]?.status === 'failed') throw Error(JSON.stringify(row.generation.runs[0]))
      return row?.generation.runs[0]?.status === 'succeeded' ? row : null
    }, target.item.id, original.message.id), 'explicit frozen-recipe generation', 90000)
    assert.equal(postCount('/v1/audio/video-to-audio'), before + 1)
    assert.equal(generated.message.mode, 'video_to_sound')
    assert.equal(generated.message.prompt, recipe.draft.prompt)
    assert.deepEqual(generated.generation.runs[0].inputSnapshot.references, originalView.runs[0].inputSnapshot.references)
    assert.deepEqual((await ev(id => window.videoTool.getChatAudioDraft(id), target.item.id)).draft, currentDraft)
    const body = requests().filter(row => row.method === 'POST' && row.path === '/v1/audio/video-to-audio').at(-1).nativeBody
    assert.equal(body.sound_effect_prompt, recipe.draft.prompt)
    assert.equal(Object.hasOwn(body, 'model'), false)
    assert.equal(typeof body.external_task_id, 'string')
    await wait(() => ev(() => Boolean(document.querySelector('.chat-audio-action-completed'))), 'generation confirmation receipt')
    await click('.chat-audio-action-dialog footer .secondary-button')
    await capture('chat-video-sound-generated-again')
    return { originalMessageId: original.message.id, regeneratedMessageId: generated.message.id, reeditDidNotSubmit: true, restoredVideoReference: true, frozenRecipePreserved: true, unrelatedDraftPreserved: true }
  }
  for (const surface of ['chat', 'canvas']) {
    await check(surface + '-voice-clone', async () => {
      const target = await createAudio(surface, 'speech', surface + ' voice acceptance'); audioTargets[surface + 'Speech'] = target; allTargets[surface + 'Speech'] = target
      if (surface === 'chat') await click('.chat-audio-composer-dock .workflow-parameter-control__trigger')
      await click(surface === 'chat' ? '.workflow-parameter-panel button' : '.canvas-node-composer[data-node-id="generation"] button', surface === 'chat' ? '选择音色 / 克隆音色' : '管理音色')
      await wait(() => ev(() => document.querySelector('.voice-resource-settings')?.getAttribute('aria-busy') === 'false'), 'voice dialog ready')
      const label = surface === 'chat' ? 'Chat audit voice' : 'Canvas audit voice'
      await type('.voice-resource-settings input[aria-label="新音色名称"]', label)
      await click('.voice-resource-settings input[aria-label="确认拥有声音授权并同意提交样本"]')
      await click('.voice-resource-settings button', '选择音频并创建音色')
      const voice = await wait(() => ev(async (modelConfigId, label) => (await window.videoTool.listVoiceResources({ modelConfigId })).find(v => v.label === label && v.state === 'ready'), fixture.models.speech.id, label), 'cloned voice ready')
      await capture(surface + '-voice-created')
      await click('.chat-audio-voice-dialog footer button')
      if (surface === 'chat' && !await ev(() => Boolean(document.querySelector('.chat-audio-expanded-parameters')))) await click('.chat-audio-composer-dock .workflow-parameter-control__trigger')
      if (surface === 'canvas') await selectCanvasGeneration()
      await click(surface === 'chat' ? '.chat-audio-expanded-parameters button[aria-label^="音色:"]' : '.canvas-node-composer[data-node-id="generation"] .audio-voice-control button')
      await click('[role="option"]', label)
      await key('Escape')
      const view = await runAudio(target)
      const submitted = requests().filter(r => r.path === '/v1/t2a_v2').at(-1)
      assert.equal(submitted?.nativeBody?.voice_setting?.voice_id, voice.voiceId)
      assert.equal(view.artifacts[0].mediaKind, 'audio')
      completedFlows[surface + 'Speech'] = { target, mediaKind: 'audio', runId: view.runs[0].id, inputSnapshot: view.runs[0].inputSnapshot }
      await capture(surface + '-cloned-voice-speech')
      return { voiceId: voice.voiceId, runId: view.runs[0].id, primaryMediaKind: 'audio' }
    })
    await check(surface + '-video-sound', async () => {
      const target = await createAudio(surface, 'sound', surface + ' video soundtrack acceptance'); audioTargets[surface + 'Sound'] = target; allTargets[surface + 'Sound'] = target
      const view = await runAudio(target)
      await companion(target, view, surface + '-video-sound')
      const history = surface === 'chat' ? await soundHistory(target, view) : undefined
      completedFlows[surface + 'Sound'] = { target, mediaKind: 'audio', runId: view.runs[0].id, inputSnapshot: view.runs[0].inputSnapshot }
      return { history, runId: view.runs[0].id, primaryMediaKind: view.artifacts[0].mediaKind, associatedVideoCount: view.artifacts[0].associatedArtifacts?.length }
    })
  }
  result.checks.push({ id: 'associated-video', status: companionEvidence.length === 2 ? 'Passed' : 'Failed', surfaces: companionEvidence, evidence: 'Native UI preview, export, reveal and library actions on both surfaces; OS chooser/reveal implementation stubbed' })
  for (const surface of ['chat', 'canvas']) for (const mode of ['avatar', 'lip_sync']) {
    await check(surface + '-' + (mode === 'lip_sync' ? 'lip-sync' : mode), async () => {
      const model = fixture.models[mode === 'avatar' ? 'avatar' : 'lip']
      const target = await setup('Create ' + surface + ' ' + mode + ' media draft', async (surface, mode, model, assets) => {
        const api = window.videoTool, title = surface + ' ' + mode + ' acceptance', state = await api.createWorkspaceItem({ kind: surface, title }), item = state.workspaceItems.find(i => i.title === title)
        if (!item) throw Error('Fixture video workspace not created')
        await api.setActiveWorkspaceItem(item.id)
        const sourceKind = mode === 'avatar' ? 'image' : 'video', source = assets[sourceKind], audio = assets.audio
        const special = mode === 'avatar' ? { avatar: { quality: 'std' } } : { lipSync: { audioStartMs: 0, audioEndMs: 3000, insertAtMs: 0 } }
        if (surface === 'chat') {
          await api.setChatGenerationMode(item.id, 'video')
          await api.setChatVideoDraft(item.id, { videoGenerationMode: mode, modelConfigId: model.id, resolution: '720p', ratio: 'adaptive', duration: -1, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '', ...special, composer: { videoPrompt: 'Synthetic media acceptance', videoReferences: [{ assetId: source.id, role: 'reference_' + sourceKind }, { assetId: audio.id, role: 'reference_audio' }], imagePrompt: '', image: { modelConfigId: '', providerProfileId: '', size: '', aspectRatio: 'smart', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } })
          return { kind: surface, item }
        }
        const doc = await api.getWorkflowForCanvasItem(item.id), nodes = [{ id: 'generation', type: 'video_generation', position: { x: 340, y: 80 }, data: { label: mode, labelMode: 'custom', modelConfigId: model.id, prompt: 'Synthetic media acceptance', generationMode: mode, functionMode: 'generate', duration: -1, resolution: '720p', ratio: 'adaptive', generateAudio: false, watermark: false, returnLastFrame: false, enableWebSearch: false, ...special, ...(mode === 'lip_sync' ? { primarySource: { kind: 'asset', assetId: source.id }, primarySourceNodeId: 'source-video' } : {}) } }]
        const edges = []
        for (const [index, kind] of [sourceKind, 'audio'].entries()) { const asset = assets[kind], id = 'source-' + kind; nodes.push({ id, type: kind + '_asset', position: { x: 0, y: index * 380 + 40 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' } }); edges.push({ id: 'input-' + kind, sourceNodeId: id, targetNodeId: 'generation', sourceHandle: kind, targetHandle: 'reference' + kind[0].toUpperCase() + kind.slice(1) + 's', order: 0, binding: { mode: 'asset', sourceNodeId: id, assetId: asset.id } }) }
        await api.saveWorkflow({ workflow: { ...doc, nodes, edges }, expectedRevision: doc.revision })
        return { kind: surface, item, workflowId: doc.id }
      }, surface, mode, model, assets.assets)
      allTargets[surface + mode] = target
      await reload()
      if (surface === 'canvas') await selectCanvasGeneration()
      if (mode === 'lip_sync') await nativeDetection(target, surface + '-lip')
      const before = await ev(() => window.videoTool.listVideoTasks())
      const oldIds = before.map(t => t.id)
      if (surface === 'canvas') await selectCanvasGeneration()
      await click(surface === 'chat' ? '.media-composer__send' : '.canvas-node-composer[data-node-id="generation"] .media-composer__send')
      let run
      if (surface === 'chat') run = await wait(() => ev(async ids => { const row = (await window.videoTool.listVideoTasks()).find(t => !ids.includes(t.id)); if (row && ['failed', 'cancelled'].includes(row.status)) throw Error(JSON.stringify(row)); return row?.status === 'succeeded' ? row : null }, oldIds), surface + ' ' + mode, 90000)
      else run = await wait(() => ev(async target => { const view = await window.videoTool.getVideoGenerationNodeView({ workflowId: target.workflowId, nodeId: 'generation' }); const run = view.runs[0]; if (run && ['failed', 'cancelled'].includes(run.status)) throw Error(JSON.stringify(run)); return run?.status === 'succeeded' ? view : null }, target), surface + ' ' + mode, 90000)
      const route = mode === 'avatar' ? '/v1/videos/avatar/image2video' : '/v1/videos/advanced-lip-sync'
      const submitted = requests().filter(r => r.path === route && r.method === 'POST').at(-1)
      assert(submitted?.matched)
      if (mode === 'avatar') assert(submitted.nativeBody.image && submitted.nativeBody.sound_file)
      else assert.equal(submitted.nativeBody.face_choose[0].face_id, 'synthetic-face-1')
      const acceptedRun = surface === 'chat' ? run : run.runs[0]
      completedFlows[surface + mode] = { target, mediaKind: 'video', runId: acceptedRun.id, ...(acceptedRun.inputSnapshot ? { inputSnapshot: acceptedRun.inputSnapshot } : {}) }
      const player = surface === 'canvas'
        ? '.react-flow__node[data-id="generation"] .canvas-node-video-player'
        : '.chat-inline-video[data-player-id^="chat-video:' + acceptedRun.id + ':"]'
      await wait(() => ev(selector => {
        const video = document.querySelector(selector + ' video')
        return video && video.readyState >= 1 && video.videoWidth > 0 && video.currentSrc.startsWith('hoodmagic-media://')
      }, player), surface + ' ' + mode + ' controlled local result metadata', 90000)
      await click(player + ' button[aria-label="播放视频"]')
      const decoded = await wait(() => ev(selector => {
        const video = document.querySelector(selector + ' video')
        if (!video || video.readyState < 2 || video.currentTime <= 0.05 || video.error) return null
        return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, source: video.currentSrc,
          readyState: video.readyState, currentTime: video.currentTime, visible: video.getBoundingClientRect().width > 0 }
      }, player), surface + ' ' + mode + ' native result playback advanced', 15000)
      assert(decoded.visible && decoded.width > 0 && decoded.height > 0 && Number.isFinite(decoded.duration))
      await click(player + ' button[aria-label="暂停视频"]')
      await capture(surface + '-' + mode + '-result')
      return { taskOrRunId: run.id ?? run.runs[0].id, nativeRoute: route, submittedBody: submitted.nativeBody, decoded }
    })
  }
  await check('account-isolation', async () => {
    const before = postCount()
    const data = await setup('Rotate only the isolated synthetic connection credential to verify scope invalidation', async fixture => {
      const api = window.videoTool, id = fixture.models.speech.id, oldScope = await api.getVoiceResourceScope({ modelConfigId: id }), oldVoices = await api.listVoiceResources({ modelConfigId: id })
      await api.upsertProviderInstallation({ registryFingerprint: fixture.registryFingerprint, providerInstallationId: fixture.minimax.id, providerDefinitionId: 'minimax', connectionKind: 'official', connectionScope: 'minimax.speech', url: 'https://api.minimax.cn/v1', apiKey: 'test-provider-chain-synthetic-rotated', displayName: 'Synthetic speech audit' })
      const newScope = await api.getVoiceResourceScope({ modelConfigId: id }), newVoices = await api.listVoiceResources({ modelConfigId: id })
      return { oldScope, newScope, oldCustom: oldVoices.filter(v => v.kind !== 'system').map(v => v.voiceId), newCustom: newVoices.filter(v => v.kind !== 'system').map(v => v.voiceId) }
    }, fixture)
    assert.notEqual(data.oldScope, data.newScope); assert(data.oldCustom.length)
    assert(data.oldCustom.every(id => !data.newCustom.includes(id)))
    assert.equal(postCount(), before, 'Credential/scope inspection must not perform provider calls')
    return { oldCustomCount: data.oldCustom.length, isolatedByCredentialFingerprint: true, noProviderCall: true, evidence: 'Main public scope/list API read-back after semantic fixture credential mutation' }
  })
  await check('theme-language-layout', async () => {
    // Preferences are setup, while screenshots/geometry are evidence from mounted product UI.
    const observations = []
    for (const [theme, language, width] of [['light', 'zh', 1536], ['dark', 'en', 1100]]) {
      await setup('Isolated preference fixture ' + theme + '/' + language, async (theme, language) => { await window.videoTool.patchUserPreferences({ operationId: crypto.randomUUID(), clientId: 'acceptance-layout', sequence: Date.now(), patch: { appearanceTheme: theme, interfaceLanguage: language } }) }, theme, language)
      window.setSize(width, 900)
      for (const surface of ['chat', 'canvas']) {
        const target = audioTargets[surface + 'Sound']
        assert(target, 'A real soundtrack workspace is required for layout acceptance')
        await activate(target.item.id)
        if (surface === 'canvas') await selectCanvasGeneration()
        await wait(() => ev(surface => Boolean(document.querySelector(surface === 'chat' ? '.chat-audio-composer-dock' : '.canvas-node-composer[data-node-id="generation"]')), surface), 'actual ' + surface + ' layout content')
        const view = await terminalAudio(target)
        assert(view.artifacts.some(artifact => artifact.mediaKind === 'audio'))
        const geometry = await ev(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth, theme: document.documentElement.getAttribute('data-theme'), text: document.body.innerText.slice(-1600) }))
        assert(geometry.scroll <= geometry.width + 2, 'Viewport has horizontal overflow')
        assert(!/^Loading[.\s]*$/.test(geometry.text.trim()), 'Loading placeholder is not layout acceptance')
        await capture('layout-' + surface + '-' + theme + '-' + language)
        observations.push({ surface, theme, language, width, geometry, artifactCount: view.artifacts.length })
      }
    }
    window.setSize(1536, 1000)
    return { observations, nativeDpi: 'Unrun', screenshotScale: 'Electron capture at app window sizes; not OS DPI certification' }
  })
  // A distinct explicit prompt selects the pending fixture, independently of other flow outcomes.
  const pending = await createAudio('chat', 'sound', 'Durable async restart acceptance')
  audioTargets.pending = pending
  await type('.chat-audio-composer-dock textarea', 'Synthetic durable restart soundtrack')
  await wait(() => ev(async id => (await window.videoTool.getChatAudioDraft(id)).draft.video_to_sound.prompt === 'Synthetic durable restart soundtrack', pending.item.id), 'pending task draft persisted')
  const beforePendingRequests = postCount('/v1/audio/video-to-audio')
  await click('.chat-audio-composer-dock .media-composer__send')
  const pendingView = await wait(async () => {
    const view = await audioView(pending), run = view?.runs?.[0]
    if (run && ['failed', 'cancelled', 'submission_unknown', 'succeeded'].includes(run.status)) throw Error('Expected durable in-flight task: ' + JSON.stringify(run))
    const submitted = requests().filter(r => r.method === 'POST' && r.path === '/v1/audio/video-to-audio' && r.nativeBody?.sound_effect_prompt === 'Synthetic durable restart soundtrack')
    return run && submitted.length === 1 && requests().some(r => r.method === 'GET' && r.path === '/v1/audio/video-to-audio/workspace-durable-sound') ? view : null
  }, 'persisted independent in-flight provider task', 90000)
  assert.equal(postCount('/v1/audio/video-to-audio'), beforePendingRequests + 1)
  const pendingPollPath = requests().filter(r => r.method === 'GET' && r.path === '/v1/audio/video-to-audio/workspace-durable-sound').at(-1).path
  const drafts = await ev(async targets => {
    const out = {}
    for (const [name, target] of Object.entries(targets)) {
      if (target.kind === 'chat') out[name] = (await window.videoTool.getChatAudioDraft(target.item.id)).draft
      else out[name] = (await window.videoTool.getWorkflowForCanvasItem(target.item.id)).nodes.map(n => ({ id: n.id, type: n.type, data: n.data }))
    }
    return out
  }, audioTargets)
  fs.writeFileSync(statePath, JSON.stringify({ audioTargets, completedFlows, drafts, pending, pendingRunId: pendingView.runs[0].id, pendingInputSnapshot: pendingView.runs[0].inputSnapshot, pendingPollPath }, null, 2))
  result.restartPrepared = true
  await capture('before-durable-restart')
  assert.equal(result.network.length, 0, 'Unexpected renderer HTTP requests')
  done()
}).catch(done)
setTimeout(() => done(Error('Application acceptance deadline exceeded')), 600000)
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
