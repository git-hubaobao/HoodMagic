'use strict'
const { app, BrowserWindow, ipcMain, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const inside = (root, file) => { const relative = path.relative(root, file); return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`) }
if (!inside(path.join(config.root, 'tmp'), config.profile) || !inside(path.join(config.root, 'output'), config.output) || app.getPath('userData') !== config.profile) throw Error('Unsafe isolated profile')
app.setAppPath(config.applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { kind: 'built-electron-local-fixture', phase: config.phase, checks: [], media: [], screenshots: [], rendererErrors: [], blockedRendererRequests: [], workflowQueryCount: 0 }
let ended = false
let failNextWorkflowRead = false
const finish = (error) => {
  if (ended) return
  ended = true
  result.status = error ? 'Failed' : 'Passed'
  if (error) result.error = String(error.stack || error)
  fs.writeFileSync(path.join(config.output, `${config.phase}-result.json`), JSON.stringify(result, null, 2))
  process.stdout.write(`CANVAS_RELOAD_AUDIT_${result.status.toUpperCase()} ${config.phase}\n`)
  app.exit(error ? 1 : 0)
}
process.on('uncaughtException', finish)
process.on('unhandledRejection', finish)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(() => finish(Error('Unexpected actual network request')))
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) => handle(channel, async (...args) => {
  if (channel === 'video-tool:get-workflow-for-canvas-item') {
    result.workflowQueryCount += 1
    if (failNextWorkflowRead) { failNextWorkflowRead = false; throw Error('Synthetic isolated workflow read failure') }
  }
  return listener(...args)
})
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const wait = async (read, label, timeout = 25000) => {
  const start = Date.now()
  for (;;) { const value = await read(); if (value) return value; if (Date.now() - start > timeout) throw Error(`Timed out: ${label}`); await pause(80) }
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    result.blockedRendererRequests.push({ method: details.method, resourceType: details.resourceType })
    callback({ cancel: true })
  })
  const window = await wait(() => BrowserWindow.getAllWindows().find((candidate) => /\/renderer\/index.html/.test(candidate.webContents.getURL()) && !candidate.webContents.isLoading()), 'main App')
  window.setSize(1276, 820)
  window.webContents.setBackgroundThrottling(false)
  window.webContents.on('console-message', (details) => { if (/Uncaught|Unhandled/i.test(details.message)) result.rendererErrors.push(details.message) })
  const evaluate = async (fn, ...args) => {
    const response = await window.webContents.executeJavaScript(`Promise.resolve().then(() => (${fn.toString()})(...${JSON.stringify(args)})).then(value => ({ ok: true, value }), error => ({ ok: false, error: String(error.stack || error) }))`, true)
    if (!response.ok) throw Error(response.error)
    return response.value
  }
  await wait(() => evaluate(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'renderer ready')
  if (config.phase === 'init') { finish(); return }
  const reloadRenderer = async () => {
    await new Promise((resolve) => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() })
    await wait(() => evaluate(() => Boolean(document.querySelector('.canvas-stage'))), 'Canvas visible')
    await pause(180)
  }
  const screenshot = async (name) => {
    await evaluate(async () => {
      const finite = document.getAnimations().filter((animation) =>
        animation.playState === 'running' && animation.effect?.getTiming().iterations !== Infinity)
      await Promise.race([
        Promise.allSettled(finite.map((animation) => animation.finished)),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    fs.writeFileSync(path.join(config.output, `${name}.png`), (await window.webContents.capturePage()).toPNG())
    result.screenshots.push(`${name}.png`)
  }
  const nativeClick = async (selector) => {
    const point = await evaluate((selector) => {
      const element = document.querySelector(selector)
      if (!element || element.disabled || element.closest('[inert]')) throw Error(`Unavailable native click ${selector}`)
      const bounds = element.getBoundingClientRect()
      if (bounds.width < 1 || bounds.height < 1) throw Error(`Invisible native click ${selector}`)
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
    }, selector)
    const zoom = window.webContents.getZoomFactor()
    const position = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom), button: 'left', clickCount: 1 }
    window.webContents.sendInputEvent({ type: 'mouseDown', ...position })
    window.webContents.sendInputEvent({ type: 'mouseUp', ...position })
    await pause(100)
  }
  const clickText = async (text) => {
    const selector = await evaluate((text) => {
      const element = [...document.querySelectorAll('button')].find((item) => item.getClientRects().length && (item.textContent.trim() === text || item.getAttribute('aria-label') === text))
      if (!element) throw Error(`Button missing: ${text}`)
      element.dataset.auditClick = 'target'
      return '[data-audit-click="target"]'
    }, text)
    await nativeClick(selector)
    await evaluate(() => document.querySelector('[data-audit-click]')?.removeAttribute('data-audit-click'))
  }
  const decodeInstance = async (workflow) => {
    const decoded = await evaluate(async (workflow) => {
      const output = []
      for (const node of workflow.nodes) {
        if (!['image_asset', 'video_asset', 'audio_asset'].includes(node.type)) continue
        const kind = node.type.replace('_asset', '')
        const element = document.createElement(kind === 'image' ? 'img' : kind)
        const url = node.data.assetUrl
        if (!/^hoodmagic-/u.test(url)) throw Error(`Template ${kind} did not receive a controlled original`)
        element.src = url
        if (kind === 'image') {
          await element.decode()
          if (element.naturalWidth !== 160 || element.naturalHeight !== 120) throw Error('Image decode dimensions differ')
          output.push({ kind, width: element.naturalWidth, height: element.naturalHeight })
          continue
        }
        element.muted = true
        document.body.append(element)
        try {
          await new Promise((resolve, reject) => {
            if (element.readyState >= 1) { resolve(); return }
            element.addEventListener('loadedmetadata', resolve, { once: true })
            element.addEventListener('error', () => reject(Error(`${kind} decode failed`)), { once: true })
            setTimeout(() => reject(Error(`${kind} decode timed out`)), 12000)
          })
          await element.play()
          await new Promise((resolve) => setTimeout(resolve, 250))
          element.pause()
          if (!(element.duration > 0 && element.currentTime > 0)) throw Error(`${kind} playback did not advance`)
          output.push({ kind, duration: element.duration, currentTime: element.currentTime })
        } finally { element.remove() }
      }
      if (output.length !== 3) throw Error('Template media node count differs')
      return output
    }, workflow)
    result.media.push({ workflowId: workflow.id, decoded })
  }
  let savedState
  if (config.phase === 'restart') {
    savedState = JSON.parse(fs.readFileSync(path.join(config.output, 'saved-state.json'), 'utf8'))
    for (const saved of savedState.templates) {
      const instance = await evaluate(async (saved) => {
        const operationId = `restart-${saved.version}-${saved.id}`
        await window.videoTool.prepareCanvasTemplateInstance({ operationId, templateId: saved.id, version: saved.version, title: 'Restart independent template' })
        return window.videoTool.publishCanvasProject({ operationId })
      }, saved)
      await decodeInstance(instance.workflow)
    }
    result.checks.push('new-process-instantiation-and-three-media-decode-with-original-source-assets-unavailable')
    if (result.rendererErrors.length) throw Error('Renderer had unhandled errors')
    finish(); return
  }
  const source = await evaluate(async (originals) => {
    const state = await window.videoTool.createWorkspaceItem({ kind: 'canvas', title: 'Reload and cold template audit' })
    const item = state.workspaceItems.find((candidate) => candidate.title === 'Reload and cold template audit')
    const workflow = await window.videoTool.getWorkflowForCanvasItem(item.id)
    await window.videoTool.applyCanvasCommand({
      commandId: 'reload-audit-add-remote-sources', workflowId: workflow.id, expectedGraphRevision: workflow.revision,
      operations: [{ type: 'add_nodes', nodes: originals.map((original, index) => ({
        id: `audit-${original.kind}`, type: `${original.kind}_asset`, position: { x: index * 340, y: 120 },
        data: { assetId: original.id, assetUrl: original.assetUrl, name: original.name, namespace: 'public', status: 'Active' },
      })) }],
    })
    return { itemId: item.id, workflow: await window.videoTool.getWorkflowForCanvasItem(item.id) }
  }, config.originals)
  const templates = []
  let visibleTemplateInstance
  for (const includeExamples of [true, false]) {
    const captured = await evaluate(async (source, includeExamples) => {
      const operationId = `cold-direct-${includeExamples}`
      const inspection = await window.videoTool.prepareCanvasTemplate({
        operationId, workspaceItemId: source.itemId, expectedGraphRevision: source.workflow.revision, includeExamples,
        metadata: { title: `Cold direct ${includeExamples}`, description: 'Isolated original acceptance', tags: [], favorite: false, folderId: null },
      })
      if (inspection.externalDependencies.length || inspection.requiredSlots.some((slot) => slot.reason === 'missing_original')) throw Error('Direct template lost a required original')
      const saved = await window.videoTool.commitCanvasTemplateSave(operationId)
      await window.videoTool.prepareCanvasTemplateInstance({ operationId: `${operationId}-instance`, templateId: saved.id, version: saved.version, title: 'Independent template media' })
      return { inspection, saved, instance: await window.videoTool.publishCanvasProject({ operationId: `${operationId}-instance` }) }
    }, source, includeExamples)
    await decodeInstance(captured.instance.workflow)
    templates.push(captured.saved)
    visibleTemplateInstance = captured.instance
  }
  result.checks.push('cold-first-direct-template-includes-and-excludes-examples-with-required-three-media')
  fs.writeFileSync(path.join(config.output, 'saved-state.json'), JSON.stringify({ templates, source }, null, 2))
  await evaluate(async (workspaceItemId) => window.videoTool.setActiveWorkspaceItem(workspaceItemId), visibleTemplateInstance.workspaceItemId)
  await reloadRenderer()
  await wait(() => evaluate(() => [...document.querySelectorAll('.react-flow__node img')].some((image) => image.naturalWidth === 160)), 'actual template image preview')
  await screenshot('template-instance-originals-visible')
  result.checks.push('actual-template-instance-image-preview-decodes-in-canvas')
  await evaluate(async (source) => {
    await window.videoTool.setActiveWorkspaceItem(source.itemId)
    localStorage.setItem(`hoodmagic.canvas-view-state.v2:${encodeURIComponent(source.workflow.id)}`, JSON.stringify({
      version: 2, workflowId: source.workflow.id, viewport: { x: 84, y: 38, zoom: 0.72 },
      selectedNodeId: source.workflow.nodes[0].id, panelWidths: {}, sharedView: { enabled: false, revision: 0 }, updatedAt: new Date().toISOString(),
    }))
  }, source)
  let preferenceSequence = 0
  for (const [language, theme, zoom, width] of [['zh', 'dark', 1, 1276], ['en', 'light', 1.25, 1276], ['zh', 'light', 1.25, 1000], ['en', 'dark', 1, 1276]]) {
    await evaluate(async (language, theme, sequence) => window.videoTool.patchUserPreferences({ operationId: `audit-preference-${sequence}`, clientId: 'reload-audit', sequence, patch: { interfaceLanguage: language, appearanceTheme: theme } }), language, theme, ++preferenceSequence)
    window.setSize(width, 820)
    window.webContents.setZoomFactor(zoom)
    await reloadRenderer()
    const reloadLabel = language === 'zh' ? '重新加载画板' : 'Reload Canvas'
    const selector = `.canvas-toolbar button[aria-label="${reloadLabel}"]`
    await wait(() => evaluate((selector) => Boolean(document.querySelector(selector)), selector), 'reload button')
    const before = await evaluate(() => {
      window.__reloadAuditDocument = document
      return { transform: document.querySelector('.react-flow__viewport').style.transform, selected: [...document.querySelectorAll('.react-flow__node.selected')].map((node) => node.dataset.id), nodeCount: document.querySelectorAll('.react-flow__node').length }
    })
    const queries = result.workflowQueryCount
    await nativeClick(selector)
    await wait(() => result.workflowQueryCount > queries, 'native reload query')
    await wait(() => evaluate((selector) => !document.querySelector(selector)?.disabled, selector), 'reload complete')
    await pause(180)
    const after = await evaluate(() => ({ sameDocument: document === window.__reloadAuditDocument, transform: document.querySelector('.react-flow__viewport').style.transform, selected: [...document.querySelectorAll('.react-flow__node.selected')].map((node) => node.dataset.id), nodeCount: document.querySelectorAll('.react-flow__node').length }))
    if (!after.sameDocument || JSON.stringify(before) !== JSON.stringify({ transform: after.transform, selected: after.selected, nodeCount: after.nodeCount })) throw Error('Reload lost viewport, selection or document identity')
    const runs = await evaluate((workflowId) => window.videoTool.listWorkflowRuns(workflowId), source.workflow.id)
    if (runs.length) throw Error('Reload unexpectedly submitted a generation')
    result.checks.push(`${language}-${theme}-${width}-zoom-${zoom}-native-reload-viewport-selection-document-preserved`)
    await screenshot(`reload-${language}-${theme}-${width}-${zoom}`)
  }
  // The same Main run must survive a native Canvas reload while its remote task
  // is still pending, then finish through the normal polling/result path.
  const generation = await evaluate(async (source) => {
    const api = window.videoTool
    const definitions = await api.listProviderInstallationDefinitions()
    const registryFingerprint = definitions.registryFingerprint
    const installation = await api.upsertProviderInstallation({
      registryFingerprint, providerDefinitionId: 'bailian',
      url: 'https://workspace.cn-beijing.maas.aliyuncs.com',
      apiKey: 'test-provider-chain-reload', displayName: 'Synthetic reload continuation',
    })
    const model = await api.addManagedProviderModel({
      registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'wan3.0-video',
    })
    await api.setDefaultManagedProviderModel({ registryFingerprint, mediaKind: 'video', modelConfigId: model.id })
    const workflow = await api.getWorkflowForCanvasItem(source.itemId)
    const draftNodeId = 'audit-held-video-generation'
    const commandResult = await api.applyCanvasCommand({
      commandId: 'reload-audit-add-generation', workflowId: workflow.id, expectedGraphRevision: workflow.revision,
      operations: [{ type: 'add_nodes', nodes: [{
        id: draftNodeId, type: 'video_generation', position: { x: 0, y: 430 },
        data: { label: 'Synthetic continuing run', modelConfigId: model.id, generationMode: 'text_only',
          prompt: 'A synthetic blue scene', duration: 5, resolution: '720p', ratio: '16:9',
          generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false },
      }] }],
    })
    if (!commandResult.ok) throw Error(`Held generation node creation failed: ${JSON.stringify(commandResult)}`)
    const current = await api.getWorkflowForCanvasItem(source.itemId)
    const nodeId = commandResult.result.nodeIdentityAssignments.find((assignment) => assignment.draftNodeId === draftNodeId)?.permanentNodeId
      ?? current.nodes.find((candidate) => candidate.type === 'video_generation')?.id
    if (!nodeId) throw Error('Generation node did not receive a Main identity')
    const preflight = await api.preflightCanvasNodeGeneration({ workflowId: current.id, nodeId, expectedWorkflowRevision: current.revision })
    if (!preflight.ok) throw Error(`Held generation preflight failed: ${JSON.stringify(preflight)}`)
    const run = await api.startCanvasNodeGeneration({
      commandId: 'reload-audit-start-once', workflowId: current.id, nodeId, expectedWorkflowRevision: current.revision,
    })
    return { nodeId, workflowId: current.id, runId: run.id }
  }, source)
  await wait(() => {
    const log = path.join(config.output, 'provider-requests.ndjson')
    return fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('/api/v1/tasks/canvas-reload-held-video')
  }, 'pending simulated provider poll')
  const beforeActiveRefresh = await evaluate(async (generation) => {
    const view = await window.videoTool.getVideoGenerationNodeView({ workflowId: generation.workflowId, nodeId: generation.nodeId })
    const run = view.runs.find((candidate) => candidate.id === generation.runId)
    if (!run || ['succeeded', 'failed', 'cancelled', 'interrupted'].includes(run.status)) throw Error('Fixture did not hold an active Main run')
    return { runId: run.id, status: run.status }
  }, generation)
  const activeQueries = result.workflowQueryCount
  await nativeClick('.canvas-toolbar button[aria-label="Reload Canvas"]')
  await wait(() => result.workflowQueryCount > activeQueries, 'active-run native reload query')
  await wait(() => evaluate(() => !document.querySelector('.canvas-toolbar button[aria-busy="true"]')), 'active-run reload complete')
  const duringActiveRefresh = await evaluate(async (generation) => {
    const { runs } = await window.videoTool.getVideoGenerationNodeView({ workflowId: generation.workflowId, nodeId: generation.nodeId })
    if (runs.length !== 1 || runs[0].id !== generation.runId) throw Error(`Canvas reload replaced or duplicated the Main run: ${JSON.stringify(runs.map((run) => ({ id: run.id, status: run.status })))}`)
    if (['failed', 'cancelled', 'interrupted'].includes(runs[0].status)) throw Error('Canvas reload stopped the Main run')
    return { runId: runs[0].id, status: runs[0].status }
  }, generation)
  const completed = await wait(() => evaluate(async (generation) => {
    const view = await window.videoTool.getVideoGenerationNodeView({ workflowId: generation.workflowId, nodeId: generation.nodeId })
    const run = view.runs.find((candidate) => candidate.id === generation.runId)
    if (['failed', 'cancelled', 'interrupted'].includes(run?.status)) throw Error(`Main run did not continue: ${JSON.stringify(run.error)}`)
    return run?.status === 'succeeded' ? { runId: run.id, status: run.status, artifactCount: view.artifacts.length } : null
  }, generation), 'Main run completion after Canvas reload', 45000)
  const submissions = fs.readFileSync(path.join(config.output, 'provider-requests.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    .filter((request) => request.method === 'POST' && request.path === '/api/v1/services/aigc/video-generation/video-synthesis')
  if (submissions.length !== 1 || completed.artifactCount !== 1) throw Error('Reload resubmitted generation or duplicated its result')
  result.generationContinuation = { before: beforeActiveRefresh, after: duringActiveRefresh, completed, providerSubmitCount: submissions.length }
  result.checks.push('active-Main-video-run-survives-native-Canvas-reload-and-completes-with-one-submit-and-one-artifact')
  await screenshot('active-generation-continued-after-reload')
  // Cause one actual reload query failure through a bounded Main IPC fault,
  // then exercise the real App dialogs with native mouse/keyboard input.
  failNextWorkflowRead = true
  await nativeClick('.canvas-toolbar button[aria-label="Reload Canvas"]')
  await wait(() => evaluate(() => Boolean(document.querySelector('.error-toast'))), 'Canvas error notification')
  for (const label of ['New task', 'Settings', 'Save template']) {
    if (label === 'Save template') {
      await wait(() => evaluate(() => Boolean(document.querySelector('.canvas-toolbar>.canvas-project-action'))), 'template toolbar action after Settings close')
      await nativeClick('.canvas-toolbar>.canvas-project-action')
    } else await clickText(label)
    await wait(() => evaluate(() => Boolean(document.querySelector('[role="dialog"]'))), `${label} dialog`)
    const escaped = await evaluate(() => [...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.querySelector('.error-toast, .notification-host[data-notification-source="canvas"]')))
    if (escaped) throw Error(`Canvas notification entered ${label}`)
    await screenshot(`notification-isolation-${label.replace(' ', '-').toLowerCase()}`)
    if (label === 'Save template') {
      // Canvas capture starts with copied:true, so even untouched metadata uses
      // the existing explicit unsaved-draft decision before it can close.
      await clickText('Cancel')
      await wait(() => evaluate(() => Boolean(document.querySelector('.template-confirm'))), 'template draft close decision')
      await clickText('Discard edits')
    }
    else {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    }
    await wait(() => evaluate(() => !document.querySelector('[role="dialog"]')), `${label} closed`)
    if (label === 'Settings') {
      await wait(() => evaluate(() => Boolean(document.querySelector('.canvas-toolbar'))), 'Canvas requery after provider catalog refresh')
      await screenshot('settings-closed-canvas-state')
    }
  }
  result.checks.push('actual-canvas-read-failure-stays-out-of-new-task-settings-and-template-dialogs')
  if (result.rendererErrors.length) throw Error('Renderer had unhandled errors')
  finish()
}).catch(finish)
setTimeout(() => finish(Error('Canvas reload template audit timed out')), 180000).unref()
import(pathToFileURL(path.join(config.applicationRoot, 'out/main/index.js')).href).catch(finish)
