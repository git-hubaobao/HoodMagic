'use strict'

// Actual built application. Native resource controls; explicitly labelled synthetic setup and package IPC.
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
assert(['current', 'import', 'restart'].includes(config.phase))
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { version: 1, phase: config.phase, status: 'Unrun', checks: [], uiActions: [], captures: [], network: [], observations: {} }
const statePath = path.join(config.output, 'restart-state.json')
const top = '.modal-surface-backdrop[data-modal-top="true"] > [role=dialog]'
const detail = '.settings-provider-detail'
const form = detail + ' .settings-provider-form'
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

const title = 'Offline account-scoped resource audit'
const workflow = () => ev(async title => {
  const api = window.videoTool, state = await api.getSessionState()
  const item = state.workspaceItems.find(row => row.title === title)
  return item ? api.getWorkflowForCanvasItem(item.id) : null
}, title)
const reload = async () => {
  await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() })
  await wait(() => ev(() => Boolean(document.querySelector('.canvas-stage'))), 'Canvas visible')
  await delay(400)
}
const selected = document => document.nodes.find(node => node.type === 'image_generation')?.data.advancedOptions?.videoInputReceipt
const openPicker = async () => {
  const document = await workflow()
  const node = document.nodes.find(node => node.type === 'image_generation')
  assert(node)
  await click('.react-flow__node[data-id="' + node.id + '"]')
  const modelId = result.observations.syntheticSetup?.modelId
  if (modelId && node.data.modelConfigId !== modelId) {
    await choose('button[aria-label="选择模型"]', modelId)
    await wait(async () => (await workflow()).nodes.find(row => row.id === node.id)?.data.modelConfigId === modelId, 'native model selection persisted')
  }
  await click('.image-parameter-picker__trigger')
  await wait(() => ev(() => Boolean(document.querySelector('.native-video-source'))), 'Google explicit video source controls')
}
const lists = modelConfigId => ev(modelConfigId => window.videoTool.listGoogleImageVideoInputs({ modelConfigId }), modelConfigId)
const install = () => ev(async () => {
  const api = window.videoTool
  const registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
  const installation = await api.upsertProviderInstallation({
    registryFingerprint, providerDefinitionId: 'google', url: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'test-provider-chain-synthetic-resource-a', displayName: 'Offline Google resources',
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
      const document = await workflow()
      assert.equal(selected(document), state.receiptId)
      await ev(id => window.videoTool.setActiveWorkspaceItem(id), document.projectId)
      await reload(); await openPicker()
      await click('.native-video-source button', '读取本地回执（不联网）')
      assert.deepEqual(await lists(state.modelId), [])
      assert(await ev(() => Boolean(document.querySelector('.native-video-source__selection'))))
      await capture('retained-intent-after-restart')
      return { receiptId: state.receiptId, noAuthorityRestored: true }
    })
  } else {
    const setup = await install()
    assert.equal(setup.model.mediaKind, 'image')
    assert.equal(setup.model.upstreamModel, 'gemini-3.1-flash-lite-image')
    result.observations.syntheticSetup = { installationId: setup.installation.id, modelId: setup.model.id,
      upstreamModel: setup.model.upstreamModel, mediaKind: setup.model.mediaKind }
    if (config.phase === 'import') {
      await check('portable-import-intent', async () => {
        const prior = JSON.parse(fs.readFileSync(path.join(config.output, 'current-result.json'), 'utf8'))
        require('electron').dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [config.packagePath] })
        const inspection = await ev(() => window.videoTool.inspectCanvasProject({ operationId: 'offline-resource-import', format: 'zip' }))
        const imported = await ev(title => window.videoTool.publishCanvasProject({ operationId: 'offline-resource-import', title }), title)
        await ev(id => window.videoTool.setActiveWorkspaceItem(id), imported.workspaceItemId)
        let document = await workflow()
        assert.equal(selected(document), prior.observations.receiptId, 'Portable package retains opaque user intent')
        assert.deepEqual(await lists(setup.model.id), [], 'Import cannot manufacture account authority')
        // Explicit fixture model reconfiguration, never resource rebind.
        await ev(async (document, modelId) => window.videoTool.saveWorkflow({
          workflow: { ...document, nodes: document.nodes.map(node => node.type === 'image_generation' ?
            { ...node, data: { ...node.data, modelConfigId: modelId, providerProfileId: '' } } : node) },
          expectedRevision: document.revision,
        }), document, setup.model.id)
        await reload(); await openPicker()
        await click('.native-video-source button', '读取本地回执（不联网）')
        assert(await ev(() => Boolean(document.querySelector('.native-video-source__selection'))))
        assert.equal(await ev(() => document.querySelectorAll('.native-video-source__receipt').length), 0)
        document = await workflow()
        fs.writeFileSync(statePath, JSON.stringify({ receiptId: selected(document), modelId: setup.model.id }))
        await capture('imported-intent-without-authority')
        return { opaqueIntentRetained: true, explicitModelReconfiguration: true, importedWorkspaceId: imported.workspaceItemId,
          inspectionStatus: inspection.status }
      })
    } else {
      await ev(title => window.videoTool.createWorkspaceItem({ kind: 'canvas', title }), title)
      await reload()
      const point = await ev(() => { const rect = document.querySelector('.canvas-stage').getBoundingClientRect()
        return { x: Math.round(rect.x + 260), y: Math.round(rect.y + 250) } })
      for (const event of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type: event, ...point, button: 'right', clickCount: 1 })
      await click('.canvas-context-menu button', '图片节点')
      await wait(async () => (await workflow())?.nodes.some(node => node.type === 'image_generation'), 'image node created')
      await check('native-offline-reference', async () => {
        await openPicker()
        assert.equal(await ev(() => document.querySelectorAll('.native-video-source__receipt').length), 0)
        assert.equal(requests().length, 0, 'Opening controls does not list remotely')
        await type('.native-video-source input[type=url]', 'https://www.youtube.com/watch?v=SYNTHETIC01')
        await click('.native-video-source__consent input')
        await click('.native-video-source button', '保存此 YouTube 引用（不联网）')
        const receiptId = await wait(async () => selected(await workflow()), 'native attachment persisted')
        const rows = await lists(setup.model.id)
        assert(rows.some(row => row.receiptId === receiptId && row.kind === 'youtube' && row.status === 'ready'))
        assert(await ev(() => Boolean(document.querySelector('.native-video-source__receipt input:checked'))))
        result.observations.receiptId = receiptId
        await capture('native-offline-youtube-reference')
        return { receiptId, localOnly: true }
      })
      await check('account-scope-isolation', async () => {
        // Test-only account change: no genuine credentials are read, entered, or sent.
        await ev(async installationId => {
          const api = window.videoTool, registryFingerprint = (await api.listProviderInstallationDefinitions()).registryFingerprint
          await api.upsertProviderInstallation({ registryFingerprint, providerInstallationId: installationId,
            apiKey: 'test-provider-chain-synthetic-resource-b' })
        }, setup.installation.id)
        await reload(); await openPicker()
        await click('.native-video-source button', '读取本地回执（不联网）')
        assert.deepEqual(await lists(setup.model.id), [])
        assert.equal(await ev(() => document.querySelectorAll('.native-video-source__receipt').length), 0)
        assert.equal(selected(await workflow()), result.observations.receiptId)
        assert(await ev(() => Boolean(document.querySelector('.native-video-source__selection'))))
        const document = await workflow()
        require('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: config.packagePath })
        result.observations.package = await ev(document => window.videoTool.exportCanvasProject({
          operationId: 'offline-resource-export', workspaceItemId: document.projectId,
          expectedRevision: document.revision, format: 'zip',
        }), document)
        assert(fs.existsSync(config.packagePath))
        await capture('changed-account-retained-intent')
        return { sameModelId: setup.model.id, visibleReceipts: 0, intentRetained: true }
      })
    }
  }
  assert.equal(requests().length, 0); assert.equal(result.network.length, 0)
  done()
}).catch(done)
setTimeout(() => done(Error('Resource application audit timed out')), 360000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(done)
