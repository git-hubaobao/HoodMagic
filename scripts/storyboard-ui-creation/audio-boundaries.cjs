'use strict'
// Real isolated App actions. Main fixture delays only the reply of one exact local
// synthetic upload; its production handler still imports and validates the bytes.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const SYNTHETIC_VIDEO = require('./synthetic-video.cjs')

function installUploadGate(windowId, token, fileName) {
  const audit = globalThis.__mediaInAppAudit
  const { ipcMain, BrowserWindow } = audit.electron
  const window = BrowserWindow.fromId(windowId)
  if (!window || window.isDestroyed()) throw Error('Isolated App window unavailable')
  if (audit.audioBoundaryGate) throw Error('Another audio boundary gate is active')
  // Electron does not expose a public getHandler. Fail closed if this isolated
  // runtime cannot inspect the exact existing handler; never invent a handler.
  const handlers = ipcMain._invokeHandlers, channel = 'video-tool:upload-local-asset-file'
  if (!(handlers instanceof Map) || typeof handlers.get(channel) !== 'function') throw Error('Blocked: existing local-upload IPC handler cannot be safely wrapped')
  const original = handlers.get(channel)
  const state = { token, fileName, consumed: 0, ready: false, released: false, finished: false, original, channel }
  state.wrapper = async function (event, request, ...rest) {
    if (event.sender !== window.webContents || request?.fileName !== fileName) return original.call(this, event, request, ...rest)
    if (request.targetLibrary !== 'local' || request.assetType !== 'Video' || state.consumed) throw Error('Unexpected or duplicate synthetic boundary upload')
    state.consumed++
    try {
      const result = await original.call(this, event, request, ...rest)
      if (!result?.asset || result.cancelled) throw Error('Synthetic upload did not return a successful original asset')
      state.assetId = result.asset.id
      if (state.disposed) { state.finished = true; return result }
      await new Promise(resolve => { state.release = resolve; state.ready = true })
      state.finished = true
      return result
    } catch (error) { state.error = String(error?.message || error); throw error }
  }
  audit.audioBoundaryGate = state
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, state.wrapper)
  state.registered = handlers.get(channel)
  if (typeof state.registered !== 'function') throw Error('Blocked: registered upload handler unavailable')
}
function releaseUploadGate(token) {
  const state = globalThis.__mediaInAppAudit.audioBoundaryGate
  if (state?.token !== token || !state.ready || state.released) throw Error('No exact unreleased upload reply')
  state.released = true; state.release()
}
function cleanupUploadGate(token) {
  const audit = globalThis.__mediaInAppAudit, state = audit.audioBoundaryGate
  if (state?.token !== token) return
  state.disposed = true
  if (state.release && !state.released) { state.released = true; state.release() }
  const handlers = audit.electron.ipcMain._invokeHandlers
  if (handlers.get(state.channel) !== state.registered) throw Error('Upload handler changed concurrently; do not overwrite it')
  audit.electron.ipcMain.removeHandler(state.channel)
  audit.electron.ipcMain.handle(state.channel, state.original)
  delete audit.audioBoundaryGate
}

async function runAudioBoundaryCases({ driver, config, report, wait, assert }) {
  const check = assert || ((ok, why) => { if (!ok) throw Error(why) })
  check(config.profile && config.temporary && config.output, 'Explicit isolated profile/temporary/output required')
  check(report.runtime?.profile && path.resolve(report.runtime.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Isolated runtime profile mismatch')
  driver.useWindow(report.runtime.windowId)
  const runtime = await driver.main(() => ({ profile: globalThis.__mediaInAppAudit.electron.app.getPath('userData'), pid: process.pid }))
  check(path.resolve(runtime.profile).toLowerCase() === path.resolve(config.profile).toLowerCase(), 'Live App profile mismatch')
  const until = wait || driver.wait, observe = driver.evaluate
  report.observations ||= []; report.readbacks ||= []
  const state = report.audioBoundaries = { cases: [], runtime, coldProcessRestart: 'Unrun', coldFixtures: {} }
  const run = async (id, ux, action) => {
    try { const detail = await action(); const row = { id, ux, status: 'Passed', detail }; report.observations.push(row); state.cases.push(row) }
    catch (error) {
      const row = { id, ux, status: /^Blocked:/.test(error.message) ? 'Blocked' : 'Failed', reason: String(error.stack || error) }
      try { row.capture = await driver.capture(id + '-failure') } catch {}
      report.observations.push(row); state.cases.push(row)
      if (config.failFast || /Inspector timeout|Main inspector closed/.test(row.reason)) throw error
    }
  }
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(e => e.getClientRects().length), selector)
  const clickName = async (selector, names) => {
    const index = await until(() => observe((selector, names) => {
      const nodes = [...document.querySelectorAll(selector)].filter(e => e.getClientRects().length && !e.disabled)
      const i = nodes.findIndex(e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent].some(s => s && names.some(n => new RegExp('^(?:' + n + ')$', 'iu').test(s.trim()))))
      return i < 0 ? null : { index: i }
    }, selector, names), 'Actual control: ' + names.join('/'))
    await driver.click(selector, undefined, index.index)
  }
  const reload = async () => {
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
    await until(() => observe(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'App reloaded persisted fixture')
  }
  const suffix = crypto.randomUUID().slice(0, 10)
  const directory = path.join(config.temporary, 'audio-boundaries-' + suffix)
  fs.mkdirSync(directory, { recursive: false })
  const fileName = 'late-boundary-' + suffix + '.mp4', file = path.join(directory, fileName)
  fs.writeFileSync(file, Buffer.from(SYNTHETIC_VIDEO, 'base64'), { flag: 'wx' })
  await run('audio-boundary-canvas-late-target', ['UX-44'], async () => {
    const setup = await observe(async suffix => {
      const api = window.videoTool, title = 'Audio late target ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title })
      const item = (await api.getSessionState()).workspaceItems.find(x => x.title === title && x.kind === 'canvas')
      if (!item) throw Error('Canvas fixture absent')
      const graph = await api.getWorkflowForCanvasItem(item.id)
      const labels = ['A', 'B'].map(x => 'Boundary ' + x + ' ' + suffix)
      const receipt = await api.applyCanvasCommand({ commandId: 'audio-boundary-seed-' + suffix, workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: labels.map((label, i) => ({ id: 'boundary-' + suffix + '-' + i, type: 'audio_generation', position: { x: i * 440, y: 100 }, data: { label, labelMode: 'custom', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } })) }] })
      if (!receipt.ok) throw Error('Canvas fixture rejected: ' + JSON.stringify(receipt))
      const saved = await api.getWorkflowForCanvasItem(item.id)
      const ids = labels.map(label => saved.nodes.find(n => n.type === 'audio_generation' && n.data.label === label)?.id)
      if (ids.some(id => !id)) throw Error('Permanent audio identities absent')
      await api.setActiveWorkspaceItem(item.id)
      return { item, ids, saved }
    }, suffix)
    await reload()
    await driver.click('.workspace-item-select', [setup.item.title])
    await until(() => visible('.react-flow'), 'Canvas mounted')
    await driver.click('.react-flow__controls-fitview')
    const open = async id => {
      await driver.click(`.react-flow__node[data-id="${id}"] .workflow-node-audio-generator`)
      await until(() => visible(`.canvas-node-composer[data-node-id="${id}"]`), 'Exact audio composer')
    }
    await open(setup.ids[0])
    const before = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.item.id)
    const token = crypto.randomUUID()
    await driver.main(installUploadGate, report.runtime.windowId, token, fileName)
    let chooserInstalled = false, primaryError
    try {
      chooserInstalled = true
      await driver.main((windowId, token, file) => {
        const audit = globalThis.__mediaInAppAudit, web = audit.electron.BrowserWindow.fromId(windowId).webContents
        if (audit.audioBoundaryChooser) throw Error('Existing boundary chooser fixture')
        const client = web.debugger, attached = !client.isAttached()
        if (attached) client.attach('1.3')
        const entry = { token, client, attached, consumed: 0 }
        entry.handler = (_event, method, parameters) => {
          if (method !== 'Page.fileChooserOpened' || entry.consumed) return
          entry.consumed++
          if (!parameters.backendNodeId) { entry.error = 'No actual file chooser node'; return }
          client.sendCommand('DOM.setFileInputFiles', { backendNodeId: parameters.backendNodeId, files: [file] }).catch(e => { entry.error = String(e) })
        }
        audit.audioBoundaryChooser = entry
        client.on('message', entry.handler)
        return client.sendCommand('Page.enable').then(() => client.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }))
      }, report.runtime.windowId, token, file)
      chooserInstalled = true
      await driver.click(`.canvas-node-composer[data-node-id="${setup.ids[0]}"] .canvas-composer-audio-video-add button`)
      await clickName('[role="menu"] button,[role="menuitem"]', ['上传本地视频', 'Upload local video'])
      const receipt = await until(() => driver.main(token => {
        const a = globalThis.__mediaInAppAudit, s = a.audioBoundaryGate, chooser = a.audioBoundaryChooser
        if (chooser?.error) throw Error(chooser.error)
        if (s?.token !== token) throw Error('Gate ownership lost')
        if (s.error) throw Error(s.error)
        return s.ready ? { consumed: s.consumed, assetId: s.assetId, chooserConsumed: chooser?.consumed } : null
      }, token), 'Actual production local import completed; exact reply held')
      check(receipt.consumed === 1 && receipt.chooserConsumed === 1, 'Exactly one native selection/import required')
      await clickName('.canvas-audio-video-dialog button', ['关闭', 'Close'])
      await until(async () => !await visible('.canvas-audio-video-dialog'), 'Origin picker unmounted')
      await open(setup.ids[1])
      await driver.main(releaseUploadGate, token)
      await until(() => driver.main(token => globalThis.__mediaInAppAudit.audioBoundaryGate?.token === token && globalThis.__mediaInAppAudit.audioBoundaryGate.finished, token), 'Exact original reply released once')
      const observedUntil = Date.now() + 1200
      await until(async () => {
        await driver.paint()
        const after = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.item.id)
        check(JSON.stringify(after.nodes) === JSON.stringify(before.nodes) && JSON.stringify(after.edges) === JSON.stringify(before.edges), 'Late upload altered old/new target or created an orphan source node')
        return Date.now() >= observedUntil
      }, 'Late reply consumed without changing either audio target')
      check(await visible(`.canvas-node-composer[data-node-id="${setup.ids[1]}"]`), 'Late receipt stole current composer')
      const after = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.item.id)
      const asset = await observe(id => window.videoTool.getAsset(id), receipt.assetId)
      check(asset.id === receipt.assetId && asset.assetType === 'Video', 'Actual imported original unavailable')
      report.readbacks.push({ id: 'audio-boundary-late-target', before, after, receipt })
      return { receipt, targetIds: setup.ids, evidenceClass: 'Real App native input and Main import; only IPC reply timing gated', capture: await driver.capture('audio-boundary-late-target') }
    } catch (error) { primaryError = error; throw error } finally {
      const cleanupErrors = []
      try { if (chooserInstalled) await driver.main(async token => {
        const a = globalThis.__mediaInAppAudit, s = a.audioBoundaryChooser
        if (s?.token !== token) return
        try { await s.client.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false }) }
        finally { s.client.removeListener('message', s.handler); if (s.attached && s.client.isAttached()) s.client.detach(); delete a.audioBoundaryChooser }
      }, token) } catch (error) { cleanupErrors.push(String(error.stack || error)) }
      try { await driver.main(cleanupUploadGate, token) } catch (error) { cleanupErrors.push(String(error.stack || error)) }
      if (cleanupErrors.length) {
        report.readbacks.push({ id: 'audio-boundary-cleanup-errors', primaryError: primaryError && String(primaryError.stack || primaryError), cleanupErrors })
        if (primaryError) primaryError.message += '\nCleanup errors: ' + cleanupErrors.join('\n')
        else throw Error('Boundary cleanup failed: ' + cleanupErrors.join('\n'))
      }
    }
  })
  await run('audio-boundary-chat-historical-models', ['UX-47'], async () => {
    const setup = await observe(async suffix => {
      const api = window.videoTool, title = 'Audio historical models ' + suffix
      await api.createWorkspaceItem({ kind: 'chat', title })
      const item = (await api.getSessionState()).workspaceItems.find(x => x.title === title && x.kind === 'chat')
      if (!item) throw Error('Historical Chat fixture absent')
      await api.setChatGenerationMode(item.id, 'audio')
      const old = await api.getChatAudioDraft(item.id), draft = structuredClone(old.draft)
      draft.mode = 'video_to_sound'
      for (const mode of ['speech', 'music', 'video_to_sound', 'text_to_sound']) {
        draft[mode].prompt = 'Persist ' + mode + ' ' + suffix
        draft[mode].modelConfigId = mode === 'music' ? null : 'unavailable-' + mode + '-' + suffix
      }
      const catalog = await api.getChatAudioConfiguration()
      if (catalog.models.some(m => Object.values(draft).some(x => x && typeof x === 'object' && x.modelConfigId === m.id))) throw Error('Historical fixture unexpectedly matches executable model')
      const saved = await api.saveChatAudioDraft({ operationId: 'historical-' + suffix, workspaceItemId: item.id, expectedRevision: old.revision, draft })
      await api.setActiveWorkspaceItem(item.id)
      return { item, saved }
    }, suffix)
    await reload()
    await driver.click('.workspace-item-select', [setup.item.title])
    const names = ['语音', 'Speech', '音乐', 'Music', '视频生音效', 'Video.to.(?:sound|audio)', '文生音效', 'Text.to.sound']
    const checkpoints = []
    for (const mode of ['video_to_sound', 'speech', 'music', 'text_to_sound', 'video_to_sound']) {
      if (!await visible(`[data-audio-editor-mode="${mode}"]`)) {
        await clickName('.chat-audio-toolbar button', names)
        await driver.click(`.select-menu-option[data-value="${mode}"]`)
        if (await visible('[role="listbox"]')) await driver.key('Escape')
      }
      await until(() => visible(`[data-audio-editor-mode="${mode}"]`), 'Actual restored mode ' + mode)
      const saved = await until(() => observe(async ({ id, mode }) => { const r = await window.videoTool.getChatAudioDraft(id); return r.draft.mode === mode ? r : null }, { id: setup.item.id, mode }), 'Main saved mode ' + mode)
      for (const key of ['speech', 'music', 'video_to_sound', 'text_to_sound']) check(JSON.stringify(saved.draft[key]) === JSON.stringify(setup.saved.draft[key]), 'Mode switch lost historical model or independent draft: ' + key)
      const ui = await until(() => observe(({ mode, prompt }) => {
        const root = document.querySelector(`[data-audio-editor-mode="${mode}"]`)
        if (!root || ![...root.querySelectorAll('textarea')].some(e => e.value === prompt)) return null
        const dock = root.closest('.chat-audio-composer-dock')
        if (!dock) throw Error('Actual Chat audio dock unavailable')
        return { text: dock.innerText, buttons: [...dock.querySelectorAll('button')].map(b => ({ text: b.textContent, label: b.getAttribute('aria-label'), disabled: b.disabled })) }
      }, { mode, prompt: saved.draft[mode].prompt }), 'Persisted prompt displayed')
      if (mode !== 'music') check(/原型号已不可用|Previous model unavailable/.test(ui.text), 'Historical unavailable model not visibly explained')
      checkpoints.push({ mode, revision: saved.revision, modelConfigId: saved.draft[mode].modelConfigId, ui })
    }
    await reload()
    await until(() => visible('[data-audio-editor-mode="video_to_sound"]'), 'Persisted mode after renderer reload')
    const final = await observe(id => window.videoTool.getChatAudioDraft(id), setup.item.id)
    check(JSON.stringify(final.draft) === JSON.stringify(setup.saved.draft), 'Renderer reopen lost restored historical drafts')
    state.coldFixtures.chat = { itemId: setup.item.id, title: setup.item.title, draft: final.draft }
    report.readbacks.push({ id: 'audio-boundary-historical-models', checkpoints, final })
    return { checkpoints, capture: await driver.capture('audio-boundary-historical-models'), coverage: 'Chat unavailable IDs and explicit null across native mode switches plus renderer reload; cold process restart requires a separate cold phase' }
  })
  await run('audio-boundary-canvas-historical-models', ['UX-47'], async () => {
    const setup = await observe(async suffix => {
      const api = window.videoTool, title = 'Canvas historical audio ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title })
      const item = (await api.getSessionState()).workspaceItems.find(x => x.title === title && x.kind === 'canvas')
      if (!item) throw Error('Historical Canvas fixture absent')
      const graph = await api.getWorkflowForCanvasItem(item.id), drafts = {}
      for (const mode of ['speech', 'music', 'video_to_sound', 'text_to_sound']) drafts[mode] = {
        prompt: 'Canvas persist ' + mode + ' ' + suffix,
        providerId: mode === 'music' ? '' : 'historical-provider',
        model: mode === 'music' ? '' : 'Historical ' + mode,
        ...(mode === 'music' ? {} : { modelConfigId: 'unavailable-canvas-' + mode + '-' + suffix }),
      }
      const catalog = await api.getChatAudioConfiguration()
      if (catalog.models.some(m => Object.values(drafts).some(d => d.modelConfigId === m.id))) throw Error('Historical fixture unexpectedly matches executable model')
      const label = 'Historical audio ' + suffix
      const receipt = await api.applyCanvasCommand({ commandId: 'historical-canvas-' + suffix, workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [{ id: 'historical-' + suffix, type: 'audio_generation', position: { x: 100, y: 100 },
          data: { label, labelMode: 'custom', ...drafts.speech, audioIntent: 'speech', audioModeDrafts: drafts } }] }] })
      if (!receipt.ok) throw Error('Historical Canvas fixture rejected: ' + JSON.stringify(receipt))
      const saved = await api.getWorkflowForCanvasItem(item.id), node = saved.nodes.find(n => n.data.label === label)
      if (!node || node.type !== 'audio_generation') throw Error('Permanent audio fixture identity absent')
      await api.setActiveWorkspaceItem(item.id)
      return { item, nodeId: node.id, drafts }
    }, suffix)
    await reload()
    await driver.click('.workspace-item-select', [setup.item.title])
    await until(() => visible('.react-flow'), 'Historical Canvas mounted')
    await driver.click('.react-flow__controls-fitview')
    const composer = `.canvas-node-composer[data-node-id="${setup.nodeId}"]`
    await driver.click(`.react-flow__node[data-id="${setup.nodeId}"] .workflow-node-audio-generator`)
    await until(() => visible(composer), 'Historical Canvas audio composer')
    const checkpoints = []
    for (const mode of ['speech', 'video_to_sound', 'music', 'text_to_sound', 'speech', 'video_to_sound']) {
      const current = await observe(({ itemId, nodeId }) => window.videoTool.getWorkflowForCanvasItem(itemId).then(g => g.nodes.find(n => n.id === nodeId)?.data.audioIntent), { itemId: setup.item.id, nodeId: setup.nodeId })
      if (current !== mode) {
        await driver.click(`${composer} button.audio-mode-control,${composer} .audio-mode-control button`)
        await driver.click(`.select-menu-option[data-value="${mode}"]`)
        if (await visible('[role="listbox"]')) await driver.key('Escape')
      }
      const node = await until(() => observe(async ({ itemId, nodeId, mode }) => {
        const graph = await window.videoTool.getWorkflowForCanvasItem(itemId), node = graph.nodes.find(n => n.id === nodeId)
        return node?.data.audioIntent === mode ? node : null
      }, { itemId: setup.item.id, nodeId: setup.nodeId, mode }), 'Canvas Main persisted mode ' + mode)
      const expected = setup.drafts[mode]
      check(node.type === 'audio_generation' && node.data.prompt === expected.prompt && (node.data.modelConfigId ?? null) === (expected.modelConfigId ?? null), 'Canvas mode replaced historical identity or prompt')
      for (const [key, draft] of Object.entries(setup.drafts)) {
        const actual = node.data.audioModeDrafts?.[key]
        check(actual && actual.prompt === draft.prompt && (actual.modelConfigId ?? null) === (draft.modelConfigId ?? null), 'Canvas independent mode draft lost: ' + key)
      }
      const ui = await until(() => observe(({ composer, prompt }) => {
        const root = document.querySelector(composer)
        if (!root || ![...root.querySelectorAll('textarea')].some(e => e.value === prompt)) return null
        return { text: root.innerText, modelText: root.querySelector('.audio-model-control')?.textContent }
      }, { composer, prompt: expected.prompt }), 'Canvas persisted prompt displayed')
      if (mode !== 'music') check(/原型号已不可用|Previous model unavailable/.test(ui.modelText || ''), 'Canvas historical model not visibly unavailable')
      checkpoints.push({ mode, node, ui })
    }
    const final = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), setup.item.id)
    state.coldFixtures.canvas = { itemId: setup.item.id, title: setup.item.title, nodeId: setup.nodeId, node: final.nodes.find(n => n.id === setup.nodeId) }
    report.readbacks.push({ id: 'audio-boundary-canvas-historical-models', checkpoints, final })
    return { checkpoints, capture: await driver.capture('audio-boundary-canvas-historical-models'), coverage: 'Native Canvas mode switches, independent prompts and unavailable/unselected models with Main readback; cold process restart requires separate cold phase' }
  })
  state.derivedStatus = state.cases.some(c => c.status === 'Failed') ? 'Failed' : state.cases.some(c => c.status === 'Blocked') ? 'Blocked' : state.cases.length ? 'Passed' : 'Blocked'
  return state
}
module.exports = { runAudioBoundaryCases, installUploadGate, releaseUploadGate, cleanupUploadGate }

// Invoke only from actual-app's separate --phase=cold, after coldReadback.
async function verifyColdAudioBoundaryState({ driver, prior, report, wait, assert }) {
  const fixtures = prior.audioBoundaries?.coldFixtures
  if (!fixtures || !fixtures.chat || !fixtures.canvas) {
    report.observations.push({ id: 'cold-audio-historical-models', ux: ['UX-47'], status: 'Blocked', reason: 'Both successful prior audio boundary fixtures are required for cold UI coverage' })
    return
  }
  const runtime = await driver.main(() => ({ pid: process.pid, profile: globalThis.__mediaInAppAudit.electron.app.getPath('userData') }))
  assert(prior.audioBoundaries.runtime?.pid && runtime.pid !== prior.audioBoundaries.runtime.pid, 'Cold audio verification requires a distinct App process PID')
  assert(path.resolve(prior.audioBoundaries.runtime.profile).toLowerCase() === path.resolve(runtime.profile).toLowerCase(), 'Cold audio profile differs from original isolated profile')
  const observe = driver.evaluate, until = wait || driver.wait
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(e => e.getClientRects().length), selector)
  const activate = async fixture => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [fixture.title])) await driver.click('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
    await until(() => driver.find('.workspace-item-select', [fixture.title]), 'Cold exact audio workspace')
    await driver.click('.workspace-item-select', [fixture.title])
  }
  await activate(fixtures.chat)
  const chat = await observe(id => window.videoTool.getChatAudioDraft(id), fixtures.chat.itemId)
  assert(JSON.stringify(chat.draft) === JSON.stringify(fixtures.chat.draft), 'Cold Main Chat audio drafts differ')
  const chatUi = await until(() => observe(({ mode, prompt }) => {
    const root = document.querySelector(`[data-audio-editor-mode="${mode}"]`), dock = root?.closest('.chat-audio-composer-dock')
    return dock && [...root.querySelectorAll('textarea')].some(e => e.value === prompt) ? { text: dock.innerText } : null
  }, { mode: chat.draft.mode, prompt: chat.draft[chat.draft.mode].prompt }), 'Cold Chat historical prompt')
  assert(/原型号已不可用|Previous model unavailable/.test(chatUi.text), 'Cold Chat unavailable model label absent')
  const chatCapture = await driver.capture('cold-audio-chat-historical-models')
  await activate(fixtures.canvas)
  await until(() => visible('.react-flow'), 'Cold historical Canvas mounted')
  await driver.click('.react-flow__controls-fitview')
  const fixture = fixtures.canvas, composer = `.canvas-node-composer[data-node-id="${fixture.nodeId}"]`
  await driver.click(`.react-flow__node[data-id="${fixture.nodeId}"] .workflow-node-audio-generator`)
  const graph = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), fixture.itemId), node = graph.nodes.find(n => n.id === fixture.nodeId)
  assert(JSON.stringify(node) === JSON.stringify(fixture.node), 'Cold Main Canvas historical node differs')
  const canvasUi = await until(() => observe(({ composer, prompt }) => {
    const root = document.querySelector(composer)
    return root && [...root.querySelectorAll('textarea')].some(e => e.value === prompt) ? { modelText: root.querySelector('.audio-model-control')?.textContent } : null
  }, { composer, prompt: node.data.prompt }), 'Cold Canvas historical prompt')
  assert(/原型号已不可用|Previous model unavailable/.test(canvasUi.modelText || ''), 'Cold Canvas unavailable model label absent')
  report.observations.push({ id: 'cold-audio-historical-models', ux: ['UX-47'], status: 'Passed', evidenceClass: 'Distinct isolated App process, native workspace/node clicks and Main readback', chatUi, canvasUi, captures: [chatCapture, await driver.capture('cold-audio-canvas-historical-models')] })
}
module.exports.verifyColdAudioBoundaryState = verifyColdAudioBoundaryState
