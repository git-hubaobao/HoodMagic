'use strict'

// Actual built application; synthetic Google transport, native generation and resource controls.
// Setup IPC, File injection, stale-draft fixture and confirmation response are explicitly labelled.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (parent, target) => {
  const value = path.relative(path.resolve(parent), path.resolve(target))
  return value && value !== '..' && !value.startsWith('..' + path.sep) && !path.isAbsolute(value)
}
assert(inside(path.join(config.root, 'tmp'), config.profile))
assert(inside(path.join(config.root, 'output'), config.output))
assert.equal(path.resolve(app.getPath('userData')), path.resolve(config.profile))
assert(['current', 'restart'].includes(config.phase))
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { version: 1, phase: config.phase, status: 'Unrun', checks: [], uiActions: [], captures: [], network: [], observations: {} }
const statePath = path.join(config.output, 'restart-state.json')
const requests = () => fs.existsSync(config.requestLog)
  ? fs.readFileSync(config.requestLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
let window, completed = false
const done = error => {
  if (completed) return
  completed = true
  if (error) result.error = String(error.stack || error)
  result.status = error || result.checks.some(row => row.status === 'Failed') ? 'Failed' : 'Passed'
  result.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(config.output, config.phase + '-result.json'), JSON.stringify(result, null, 2))
  app.exit(result.status === 'Passed' ? 0 : 1)
}
process.on('uncaughtException', done)
process.on('unhandledRejection', done)
require('node:diagnostics_channel').channel('undici:request:create')
  .subscribe(() => done(Error('Unexpected actual Main network request')))
const wait = async (read, label, timeout = 45000) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  throw Error('Timed out: ' + label)
}
const ev = (fn, ...args) => window.webContents.executeJavaScript(
  '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true)
const key = async (keyCode, modifiers = []) => {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  // Electron native button activation requires the Enter character event, unlike shortcuts.
  if (keyCode === 'Enter' && modifiers.length === 0)
    window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  result.uiActions.push({ type: 'native-key', keyCode, modifiers })
  await delay(100)
}
const click = async (selector, label) => {
  window.show(); window.restore(); window.focus(); window.webContents.focus()
  const target = await wait(() => ev((selector, label) => {
    const element = [...document.querySelectorAll(selector)].find(item =>
      !item.disabled && item.getClientRects().length &&
      (label == null || item.textContent.trim() === label || item.getAttribute('aria-label') === label))
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const rect = element.getBoundingClientRect()
    const points = [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
      { x: rect.x + Math.min(8, rect.width / 2), y: rect.y + rect.height / 2 }]
    const point = points.find(p => p.x > 0 && p.y > 0 && p.x < innerWidth && p.y < innerHeight &&
      element.contains(document.elementFromPoint(p.x, p.y)))
    return point ? { ...point, label: element.getAttribute('aria-label') || element.textContent.trim() } : null
  }, selector, label), 'unobscured enabled native target ' + selector + ' ' + (label ?? ''), 15000)
  const zoom = window.webContents.getZoomFactor()
  const point = { x: Math.round(target.x * zoom), y: Math.round(target.y * zoom) }
  window.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
  window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
  result.uiActions.push({ type: 'native-click', selector, label: target.label })
  await delay(180)
}
const type = async (selector, value) => {
  await click(selector)
  assert(await ev(selector => document.activeElement?.matches(selector), selector), 'Typing target must own focus')
  await key('A', ['control'])
  await window.webContents.insertText(value)
  assert(await ev((selector, value) => document.activeElement?.matches(selector) &&
    document.activeElement.value === value, selector, value), 'Native typing must reach the real control')
  result.uiActions.push({ type: 'native-text', selector,
    ...(selector.includes('apiKey') ? { syntheticSecret: true } : { value }) })
  await delay(160)
}
const choose = async (selector, value) => {
  await click(selector)
  await click('[role=option][data-value=' + JSON.stringify(value) + ']')
  await key('Escape')
  await wait(() => ev(() => ![...document.querySelectorAll('[role=listbox]')].some(element => element.getClientRects().length)),
    'choice committed and menu closed')
}
const capture = async name => {
  assert(await ev(() => [...document.querySelectorAll('input[name=apiKey]')].every(input => input.type === 'password')),
    'Never capture a visible credential')
  const file = config.phase + '-' + name + '.png'
  const image = await window.webContents.capturePage()
  assert.equal(image.isEmpty(), false)
  fs.writeFileSync(path.join(config.output, file), image.toPNG())
  result.captures.push({ name, file, evidence: 'Actual built Electron window capture' })
}
const check = async (id, action) => {
  const start = result.uiActions.length
  try {
    const observation = await action()
    result.checks.push({ id, status: 'Passed', uiActionRange: [start, result.uiActions.length], ...observation })
  } catch (error) {
    result.checks.push({ id, status: 'Failed', uiActionRange: [start, result.uiActions.length], error: String(error.stack || error) })
    result.observations.failureDom = await ev(() => ({
      text: document.body.innerText.slice(-12000),
      buttons: [...document.querySelectorAll('button')].filter(item => item.getClientRects().length)
        .map(item => ({ text: item.textContent.trim(), label: item.getAttribute('aria-label'), disabled: item.disabled })),
    })).catch(() => null)
    await capture(id + '-failure').catch(() => {})
    throw error
  }
}


const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex')
const title = 'Synthetic Google Files image acceptance'
const uploadLabel = '上传所选视频至 Google（联网）'
const queryLabel = '查询此回执（联网，不重提）'
const workflow = () => ev(async title => {
  const api = window.videoTool, state = await api.getSessionState()
  const item = state.workspaceItems.find(row => row.title === title)
  return item ? api.getWorkflowForCanvasItem(item.id) : null
}, title)
const nodeOf = document => document.nodes.find(node => node.type === 'image_generation')
const selected = document => nodeOf(document)?.data.advancedOptions?.videoInputReceipt
const lists = modelConfigId => ev(modelConfigId => window.videoTool.listGoogleImageVideoInputs({ modelConfigId }), modelConfigId)
const view = async () => {
  const document = await workflow(), node = nodeOf(document)
  return ev((workflowId, nodeId) => window.videoTool.getImageGenerationNodeView({ workflowId, nodeId }), document.id, node.id)
}
const reload = async () => {
  await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() })
  await wait(() => ev(() => Boolean(document.querySelector('.canvas-stage'))), 'Canvas visible')
  await delay(400)
}
const openComposer = async () => {
  const node = nodeOf(await workflow())
  if (!await ev(id => Boolean(document.querySelector('.canvas-node-composer[data-node-id="' + id + '"]')), node.id)) {
    const target = '.react-flow__node[data-id="' + node.id + '"] .workflow-node-keyboard-activation'
    window.show(); window.restore(); window.focus(); window.webContents.focus()
    await wait(async () => {
      if (await ev(selector => document.activeElement?.matches(selector), target)) return true
      await key('Tab')
      return false
    }, 'native keyboard focus on image composer activator', 20000)
    await key('Enter')
  }
  await wait(() => ev(() => Boolean(document.querySelector('.canvas-node-composer textarea'))), 'native image composer')
}
const openPicker = async () => {
  await openComposer()
  const document = await workflow(), node = nodeOf(document), modelId = result.observations.syntheticSetup?.modelId
  if (modelId && node.data.modelConfigId !== modelId) {
    await choose('button[aria-label="选择模型"]', modelId)
    await wait(async () => nodeOf(await workflow())?.data.modelConfigId === modelId, 'native model selection persisted')
  }
  if (!await ev(() => Boolean(document.querySelector('.native-video-source'))))
    await click('.image-parameter-picker__trigger')
  await wait(() => ev(() => Boolean(document.querySelector('.native-video-source'))), 'Google explicit video source controls')
}
const closePicker = async () => {
  if (await ev(() => Boolean(document.querySelector('.native-video-source')))) await key('Escape')
  await wait(() => ev(() => !document.querySelector('.native-video-source')), 'video picker closed')
  await openComposer()
}
const nativeGenerate = async (prompt, expectedStatus) => {
  await closePicker()
  const before = (await view()).runs.map(run => run.id)
  await type('.canvas-node-composer textarea', prompt)
  await wait(async () => nodeOf(await workflow()).data.prompt === prompt, 'native prompt persisted')
  // Ctrl+Enter is the real composer command for a fresh run, never its retry-snapshot affordance.
  await key('Enter', ['control'])
  const completed = await wait(async () => {
    const current = await view(), run = current.runs.find(row => !before.includes(row.id))
    if (!run) return null
    if (!['succeeded', 'failed', 'cancelled', 'interrupted', 'submission_unknown'].includes(run.status)) return null
    assert.equal(run.status, expectedStatus, JSON.stringify(run.error))
    return { current, run }
  }, 'native image command terminal ' + expectedStatus, 90000)
  assert.equal(completed.run.configurationSnapshot.adapterId, 'google.gemini-interactions')
  assert.equal(completed.run.configurationSnapshot.upstreamModel, 'gemini-3.1-flash-lite-image')
  assert.equal(completed.run.inputSnapshot.mode.type, 'video_to_image')
  assert.equal(completed.run.inputSnapshot.mode.videoInputReceipt, result.observations.receiptId)
  return completed
}
const visibleImage = async () => {
  const node = nodeOf(await workflow())
  return wait(() => ev(id => {
    const element = [...document.querySelectorAll('.react-flow__node[data-id="' + id + '"] img')]
      .find(image => image.complete && image.naturalWidth > 0 && image.getClientRects().length)
    return element ? { width: element.naturalWidth, height: element.naturalHeight, local: !/^https?:/.test(element.currentSrc) } : null
  }, node.id), 'decoded adopted image visible in actual Canvas')
}
const assertAdopted = current => {
  const artifact = current.artifacts.find(row => row.id === current.selection?.artifactId)
  assert(artifact && artifact.availability === 'available', 'An available image must be selected')
  assert.equal(artifact.mediaKind, 'image')
  assert.equal(artifact.contentIdentity, 'sha256:' + config.expectedImage.sha256)
  assert.equal(current.activeArtifact?.id, artifact.id, 'Selected output must be active')
  return artifact
}
const install = () => ev(async () => {
  const api = window.videoTool, registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
  const installation = await api.upsertProviderInstallation({
    registryFingerprint, providerDefinitionId: 'google', url: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'test-provider-chain-synthetic-google-files', displayName: 'Synthetic Google Files acceptance',
  })
  const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id,
    upstreamModel: 'gemini-3.1-flash-lite-image' })
  await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  return { installation, model }
})
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.network.push({ method: details.method, origin: new URL(details.url).origin }); callback({ cancel: true })
    done(Error('Unexpected renderer network request'))
  })
  window = await wait(() => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/renderer/index.html') &&
    !w.webContents.isLoading()), 'built Main application window')
  window.setSize(1536, 1000); window.webContents.setBackgroundThrottling(false)
  window.show(); window.restore(); window.focus()
  await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'production App ready')
  if (config.phase === 'restart') {
    await check('full-restart-persistence', async () => {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
      result.observations.syntheticSetup = { modelId: state.modelId }
      result.observations.receiptId = state.receiptId
      const document = await workflow()
      assert.deepEqual(document.nodes, state.nodes, 'Restart must retain the exact draft without rebind')
      assert.equal(selected(document), state.receiptId)
      const rows = await lists(state.modelId)
      assert.equal(rows.find(row => row.receiptId === state.receiptId)?.status, 'deleted')
      const current = await view(), artifact = assertAdopted(current)
      assert.equal(artifact.id, state.artifactId)
      assert.deepEqual(current.runs.map(run => [run.id, run.status]), state.runs)
      await ev(id => window.videoTool.setActiveWorkspaceItem(id), document.projectId)
      await reload(); await openPicker()
      await click('.native-video-source button', '读取本地回执（不联网）')
      assert(await ev(() => {
        const row = document.querySelector('.native-video-source__receipt')
        return row?.textContent.includes('已删除') && row.querySelector('input[type=radio]')?.disabled &&
          !row.querySelector('button')
      }))
      await delay(1200)
      assert.equal(requests().length, 0, 'Restart and local listing must not contact the reset fixture')
      await capture('persisted-deleted-receipt')
      await closePicker()
      const decoded = await visibleImage()
      await capture('persisted-adopted-image')
      return { receiptId: state.receiptId, artifactId: artifact.id, decoded, retainedStaleIntentWithoutAuthority: true, providerRequests: 0 }
    })
  } else {
    const setup = await install()
    assert.equal(setup.model.mediaKind, 'image')
    assert.equal(setup.model.upstreamModel, 'gemini-3.1-flash-lite-image')
    result.observations.syntheticSetup = { installationId: setup.installation.id, modelId: setup.model.id,
      method: 'Labelled synthetic provider/default-model setup via real IPC', upstreamModel: setup.model.upstreamModel }
    await ev(title => window.videoTool.createWorkspaceItem({ kind: 'canvas', title }), title)
    await reload()
    const point = await ev(() => { const rect = document.querySelector('.canvas-stage').getBoundingClientRect()
      return { x: Math.round(rect.x + 260), y: Math.round(rect.y + 250) } })
    for (const event of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type: event, ...point, button: 'right', clickCount: 1 })
    result.uiActions.push({ type: 'native-context-menu', purpose: 'Create real Canvas image node' })
    await click('.canvas-context-menu button', '图片节点')
    await wait(async () => (await workflow())?.nodes.some(node => node.type === 'image_generation'), 'image node created')
    await check('explicit-native-upload', async () => {
      await openPicker()
      // Lite supports one image tier. Commit the real parameter buttons, not fixture data.
      await click('.image-parameter-picker__options--resolutions button', '标准 1K')
      await click('.image-parameter-picker__options--ratios button', '1:1')
      await wait(async () => { const data = nodeOf(await workflow()).data
        return data.resolutionTier === '1k' && data.aspectRatio === '1:1' && data.size === '1024x1024'
      }, 'exact native 1K square parameters persisted')
      assert(inside(path.join(config.root, 'tmp'), config.videoPath))
      const video = fs.readFileSync(config.videoPath)
      assert.equal(sha(video), config.expectedVideo.sha256); assert.equal(video.length, config.expectedVideo.bytes)
      const injected = await ev(base64 => {
        const input = document.querySelector('.native-video-source input[type=file]')
        if (!input || input.disabled) throw Error('Real video file input unavailable')
        const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
        const file = new File([bytes], 'synthetic-video.mp4', { type: 'video/mp4' })
        const transfer = new DataTransfer(); transfer.items.add(file); input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return { name: input.files[0].name, size: input.files[0].size, type: input.files[0].type }
      }, video.toString('base64'))
      result.uiActions.push({ type: 'synthetic-file-input', realControl: '.native-video-source input[type=file]',
        nativeOsFileChooser: 'Unrun', ...injected })
      assert.equal(injected.size, config.expectedVideo.bytes)
      assert.equal(requests().length, 0, 'File selection alone cannot upload')
      assert(await ev(label => [...document.querySelectorAll('.native-video-source button')]
        .find(button => button.textContent.trim() === label)?.disabled, uploadLabel), 'Upload requires explicit consent')
      await click('.native-video-source__consent input')
      assert.equal(requests().length, 0, 'Consent alone cannot upload')
      await click('.native-video-source button', uploadLabel)
      const row = await wait(async () => (await lists(setup.model.id)).find(row => row.status === 'processing'), 'PROCESSING upload receipt')
      result.observations.receiptId = row.receiptId
      assert.equal(row.kind, 'file'); assert.equal(row.sizeBytes, config.expectedVideo.bytes)
      assert.equal(selected(await workflow()), undefined, 'PROCESSING upload cannot be selected')
      assert.equal(requests().length, 2, 'Exactly start and finalize, no automatic query')
      assert.equal(requests()[1].binarySha256, config.expectedVideo.sha256)
      assert.equal(requests()[1].binaryBytes, config.expectedVideo.bytes)
      await wait(() => ev(() => document.querySelector('.native-video-source__receipt')?.textContent.includes('处理中')), 'PROCESSING shown')
      assert(await ev(() => document.querySelector('.native-video-source__receipt input[type=radio]')?.disabled))
      // A second explicit click with the same File must reuse its request identity, not upload twice.
      await click('.native-video-source button', uploadLabel)
      await wait(() => ev(label => ![...document.querySelectorAll('.native-video-source button')]
        .find(button => button.textContent.trim() === label)?.disabled, uploadLabel), 'idempotent upload response')
      await delay(750)
      assert.equal(requests().length, 2, 'Same File repeat and idle observation must not upload or poll')
      await capture('processing-explicit-upload')
      return { receiptId: row.receiptId, sizeBytes: row.sizeBytes, sha256: config.expectedVideo.sha256, sameFileRepeatRequests: 0,
        fileChooser: 'Synthetic File injection into real input, not OS picker', transport: 'Synthetic local only' }
    })
    await check('processing-query-selection', async () => {
      await click('.native-video-source__receipt button', queryLabel)
      await wait(async () => (await lists(setup.model.id)).find(row => row.receiptId === result.observations.receiptId)?.status === 'ready', 'explicit query ready receipt')
      await wait(async () => selected(await workflow()) === result.observations.receiptId, 'ready receipt selected')
      assert.equal(requests().length, 3)
      // Query automatically selects the ready receipt; clear then select with real native radio input too.
      await click('.native-video-source__selection button', '取消选择（不删除文件）')
      await wait(async () => selected(await workflow()) === undefined, 'selection cleared without deletion')
      await click('.native-video-source__receipt input[type=radio]')
      await wait(async () => selected(await workflow()) === result.observations.receiptId, 'native radio selection persisted')
      assert.equal(requests().length, 3)
      await capture('ready-native-selection')
      return { receiptId: result.observations.receiptId, queryRequests: 1, nativeReselection: true }
    })
    await check('native-image-generation', async () => {
      const { current, run } = await nativeGenerate(config.prompt, 'succeeded')
      const artifact = assertAdopted(current), decoded = await visibleImage()
      assert.equal(requests().length, 5)
      assert.equal(decoded.local, true); assert.equal(decoded.width, 1024); assert.equal(decoded.height, 1024)
      await capture('generated-adopted-image')
      result.observations.adoptedArtifactId = artifact.id
      result.observations.successfulRunId = run.id
      return { runId: run.id, artifactId: artifact.id, contentIdentity: artifact.contentIdentity, decoded,
        adapterId: run.configurationSnapshot.adapterId, upstreamModel: run.configurationSnapshot.upstreamModel }
    })
    await check('expired-receipt-blocked', async () => {
      const { current, run } = await nativeGenerate(config.prompt + ' with a second composition', 'failed')
      assert.equal(requests().length, 6, 'Expiry may only revalidate; it must not generate or upload')
      assert.equal(requests().filter(row => row.path === '/v1beta/interactions').length, 1)
      assert.equal((await lists(setup.model.id)).find(row => row.receiptId === result.observations.receiptId)?.status, 'expired')
      assert.equal(assertAdopted(current).id, result.observations.adoptedArtifactId, 'Failure must preserve the previous output')
      await openPicker(); await click('.native-video-source button', '读取本地回执（不联网）')
      await wait(() => ev(() => document.querySelector('.native-video-source__receipt')?.textContent.includes('已过期')), 'expiry shown')
      assert(await ev(() => document.querySelector('.native-video-source__receipt input[type=radio]')?.disabled))
      await capture('expired-generation-blocked')
      return { rejectedRunId: run.id, error: run.error, additionalGenerationPosts: 0, newUploads: 0, previousOutputRetained: true }
    })
    await check('deleted-receipt-blocked', async () => {
      // Only the synthetic fixture's delete confirmation is intercepted once; no product APIs are replaced.
      await ev(() => {
        const original = window.confirm
        window.__googleFilesConfirmation = { count: 0, message: '' }
        window.confirm = message => {
          window.confirm = original
          if (!message.includes('Google') || !message.includes('本地原片和生成结果保留')) throw Error('Unexpected delete confirmation')
          window.__googleFilesConfirmation = { count: 1, message }
          return true
        }
      })
      result.uiActions.push({ type: 'synthetic-one-use-confirmation', purpose: 'Delete only the isolated synthetic Google file', nativeOsDialog: 'Unrun' })
      await click('.native-video-source__receipt button', '删除远端文件')
      await wait(async () => (await lists(setup.model.id)).find(row => row.receiptId === result.observations.receiptId)?.status === 'deleted', 'deleted receipt persisted')
      const confirmation = await ev(() => window.__googleFilesConfirmation)
      assert.equal(confirmation.count, 1)
      await wait(() => ev(() => document.querySelector('.native-video-source__receipt')?.textContent.includes('已删除')), 'deleted shown')
      assert.equal(requests().length, 7)
      await capture('explicit-native-delete')
      // Restore only old user intent to model a stale/imported draft. Never change the owned receipt or its authority.
      await closePicker()
      const document = await workflow()
      await ev((document, receiptId) => window.videoTool.saveWorkflow({
        workflow: { ...document, nodes: document.nodes.map(node => node.type === 'image_generation' ?
          { ...node, data: { ...node.data, advancedOptions: { ...node.data.advancedOptions, videoInputReceipt: receiptId } } } : node) },
        expectedRevision: document.revision,
      }), document, result.observations.receiptId)
      result.uiActions.push({ type: 'semantic-stale-draft-fixture', scope: 'Isolated Canvas videoInputReceipt only; no receipt authority change' })
      await reload(); await openComposer()
      const { current, run } = await nativeGenerate(config.prompt + ' with deleted source', 'failed')
      assert.equal(requests().length, 7, 'Deleted receipt must reject locally without query, upload or generation')
      assert.equal(assertAdopted(current).id, result.observations.adoptedArtifactId)
      await capture('deleted-stale-generation-blocked')
      return { rejectedRunId: run.id, error: run.error, confirmation, providerRequestsForRejectedRun: 0, previousOutputRetained: true }
    })
    const document = await workflow(), current = await view()
    fs.writeFileSync(statePath, JSON.stringify({ receiptId: result.observations.receiptId, modelId: setup.model.id,
      nodes: document.nodes, runs: current.runs.map(run => [run.id, run.status]), artifactId: assertAdopted(current).id }, null, 2))
    result.restartPrepared = true
  }
  assert.equal(result.network.length, 0)
  done()
}).catch(done)
setTimeout(() => done(Error('Google Files application audit timed out')), 360000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
