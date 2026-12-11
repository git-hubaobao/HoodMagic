'use strict'

// Run with: node scripts/measure-creative-workbench.cjs
// Uses the current locally built out/ bundle; does not build or install it.
// All fixture writes go through real Main/preload into a fresh tmp/ profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')
const os = require('node:os')
const { performance } = require('node:perf_hooks')
const { setTimeout: delay } = require('node:timers/promises')
const root = path.resolve(__dirname, '..')
const application = path.join(root, 'apps/video-tool')
const NODE_COUNT = 500
const MESSAGE_COUNT = 1000
const REPETITIONS = 3
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  assert(sorted.every(value => Number.isFinite(value) && value >= 0))
  if (!sorted.length) return { samples: 0, p50: null, p95: null, max: null }
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1]
  return { samples: sorted.length, p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1) }
}
function interactionTarget(row) {
  const within = (metric, maximum) => metric.samples > 0 && Number.isFinite(metric.p95) && metric.p95 <= maximum
  return { stage: row.stage, frameP95Within32ms: within(row.frameIntervalMs, 32),
    wheelPaintOpportunityP95Within100ms: within(row.wheelHandlerToPaintOpportunityMs, 100) }
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const within = (base, target) => {
  const rel = path.relative(base, target)
  return rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
const outputJson = (folder, name, value) => fs.writeFileSync(path.join(folder, name), JSON.stringify(value, null, 2) + '\n')
function launch() {
  assert.equal(process.platform, 'win32', 'Use the fixed Windows reference environment.')
  const entry = path.join(application, 'out/main/index.js')
  assert(fs.existsSync(entry), 'Use an existing local application build.')
  const rootDir = name => {
    const base = path.join(root, name, 'creative-workbench-performance')
    fs.mkdirSync(base, { recursive: true })
    return fs.mkdtempSync(path.join(base, 'reference-'))
  }
  const temporary = rootDir('tmp'), output = rootDir('output')
  const profile = path.join(temporary, 'profile')
  fs.mkdirSync(profile)
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (/^(?:HOODMAGIC_|ELECTRON_)/u.test(key)) delete env[key]
  const appRequire = createRequire(path.join(application, 'package.json'))
  const files = [entry, path.join(application, 'out/renderer/index.html'), ...fs.readdirSync(path.join(application, 'out/preload')).sort().map(name => path.join(application, 'out/preload', name)).filter(name => fs.statSync(name).isFile())]
  const rendererAssets = path.join(application, 'out/renderer/assets')
  for (const file of fs.readdirSync(rendererAssets).sort()) if (/\.(?:js|css)$/u.test(file)) files.push(path.join(rendererAssets, file))
  const identity = Object.fromEntries(files.filter(file => fs.existsSync(file)).map(file => [path.relative(root, file), sha(fs.readFileSync(file))]))
  const report = { status: 'Running', identity, fixture: { nodes: NODE_COUNT, messages: MESSAGE_COUNT, repetitions: REPETITIONS },
    evidence: 'Windows Electron with existing production-shaped local build, isolated synthetic profile. Not a packaged release or physical IME test.',
    temporary, machine: { os: os.release(), cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, ramBytes: os.totalmem() }, phases: [] }
  console.log(output)
  const save = () => outputJson(output, 'report.json', report)
  save()
  try {
    for (const phase of ['build-and-measure', 'canvas-measure', 'cold-reopen']) {
      const config = path.join(temporary, phase + '.json')
      outputJson(temporary, phase + '.json', { temporary, output, profile, entry, phase })
      const log = fs.openSync(path.join(temporary, phase + '.log'), 'wx')
      let result
      try {
        result = spawnSync(appRequire('electron'), [__filename, '--reference-child', config, '--user-data-dir=' + profile], {
          cwd: application, env, windowsHide: true, timeout: 75000, stdio: ['ignore', log, log],
        })
      } finally { fs.closeSync(log) }
      const receipt = path.join(output, phase + '-result.json')
      report.phases.push({ phase, exit: result.status, receipt: fs.existsSync(receipt) ? JSON.parse(fs.readFileSync(receipt, 'utf8')) : null })
      save()
      if (result.status !== 0 && !fs.existsSync(path.join(temporary, 'fixture-identities.json'))) {
        throw Error('The fixture was not created. Inspect ' + receipt + ' and ' + temporary)
      }
    }
    assert(report.phases.every(value => value.exit === 0), 'One or more benchmark phases failed; inspect ' + output)
    const canvasTargets = report.phases.find(value => value.phase === 'canvas-measure')?.receipt?.targets ?? []
    const metBudget = canvasTargets.length === REPETITIONS && canvasTargets.every(target =>
      target.frameP95Within32ms && target.wheelPaintOpportunityP95Within100ms)
    report.canvasInteractionBudget = { status: metBudget ? 'Passed' : 'Failed', workload: '500 text generation nodes', targets: canvasTargets }
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    throw error
  } finally { save() }
}

async function runChild() {
  const { app, BrowserWindow, ipcMain, dialog, session } = require('electron')
  const flagIndex = process.argv.indexOf('--reference-child')
  const { temporary, output, profile, entry, phase } = JSON.parse(fs.readFileSync(process.argv[flagIndex + 1], 'utf8'))
  assert(within(path.join(root, 'tmp'), fs.realpathSync(profile)))
  assert(within(path.join(root, 'output'), fs.realpathSync(output)))
  assert.equal(path.resolve(app.getPath('userData')), path.resolve(profile))
  assert.equal(path.resolve(entry), path.join(application, 'out/main/index.js'))
  app.setAppPath(application)
  app.setName('HoodMagic')
  app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
  const begin = performance.now()
  const receipt = { phase, status: 'Running', metrics: [], stages: [{ name: 'startup', atMs: 0 }], rendererFaults: [],
    unauthorizedNetworkAttempts: 0, unexpectedSubmissionAttempts: 0 }
  const ipc = new Map(), notifications = new Map()
  let historyPageReceipt
  let stage = 'startup'
  function advance(name) {
    stage = name
    receipt.stages.push({ name, atMs: performance.now() - begin })
    outputJson(output, phase + '-progress.json', { stage, stages: receipt.stages, launchToUiMs: receipt.launchToUiMs })
  }
  function rendererFault(kind, message) {
    if (receipt.rendererFaults.length < 20) receipt.rendererFaults.push({ stage, kind, message: String(message ?? '').slice(0, 500) })
  }
  let finished = false
  function finish(error) {
    if (finished) return
    finished = true
    if (!error && (receipt.unauthorizedNetworkAttempts || receipt.unexpectedSubmissionAttempts)) error = Error('Offline guard recorded a forbidden attempt')
    receipt.status = error ? 'Failed' : 'Passed'
    receipt.outboundEvents = Object.fromEntries(notifications)
    receipt.byteBoundary = 'UTF-8 JSON measurement proxy, not Electron structured-clone wire bytes.'
    if (error) { receipt.failureStage = stage; receipt.error = String(error.stack ?? error) }
    for (const [key, value] of ipc) (receipt.ipc ??= {})[key] = { ...value, latencyMs: stats(value.latencyMs) }
    outputJson(output, phase + '-result.json', receipt)
    if (error) app.exit(1)
    else app.quit()
  }
  // Separate Electron children retain the original deadline independently.
  // Canvas activation and visibility also keep their own tighter waits.
  const childLimitMs = 60_000
  receipt.childLimitMs = childLimitMs
  setTimeout(() => finish(Error('Offline benchmark child deadline exceeded at ' + stage)), childLimitMs).unref()
  process.on('uncaughtException', finish)
  process.on('unhandledRejection', finish)
  const rejectNetwork = () => {
    receipt.unauthorizedNetworkAttempts++
    finish(Error('External request forbidden in this offline benchmark'))
  }
  require('node:diagnostics_channel').channel('undici:request:create').subscribe(rejectNetwork)
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => handle(channel, async (event, ...args) => {
    if (/generation-start|provider-probe|runtime-install/u.test(channel) || args.some(arg => ['send', 'reanswer', 'runtimeCheck'].includes(arg?.type))) {
      receipt.unexpectedSubmissionAttempts++
      throw Error('Generation is forbidden in this offline benchmark')
    }
    const operation = args[0]?.type
    const key = [stage, channel, typeof operation === 'string' ? operation : null].filter(Boolean).join('/')
    const value = ipc.get(key) ?? { count: 0, rejected: 0, responseJsonBytes: 0, latencyMs: [] }
    ipc.set(key, value)
    value.count++
    const start = performance.now()
    try {
      const response = await handler(event, ...args)
      if (operation === 'sessionMessages' && stage === 'open-history') {
        const { sessionId, beforeId } = args[0]
        const page = response?.result
        historyPageReceipt = {
          sessionId, beforeId,
          error: response?.error ? String(response.error.message ?? response.error).slice(0, 300) : undefined,
          success: response?.ok !== false && Array.isArray(page?.items),
          count: Array.isArray(page?.items) ? page.items.length : null,
          first: page?.items?.[0]?.id, hasMore: page?.hasMore,
        }
        ;(receipt.historyPages ??= []).push(historyPageReceipt)
      }
      value.latencyMs.push(performance.now() - start)
      try { value.responseJsonBytes += Buffer.byteLength(JSON.stringify(response) ?? '') }
      catch { value.unmeasurableResponses = (value.unmeasurableResponses ?? 0) + 1 }
      return response
    } catch (error) {
      value.latencyMs.push(performance.now() - start)
      value.rejected++
      throw error
    }
  })
  const wait = async (read, label) => {
    const deadline = performance.now() + 15_000
    const timeoutError = () => Error('Timed out: ' + label)
    while (performance.now() < deadline) {
      let timer
      try {
        const value = await Promise.race([
          Promise.resolve().then(read),
          new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError()), Math.max(0, deadline - performance.now())) }),
        ])
        if (value) return value
      } finally { clearTimeout(timer) }
      await delay(60)
    }
    throw timeoutError()
  }
  try {
    // Register offline filtering before the production window's ready callback.
    app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, reply) => {
      reply({ cancel: true })
      rejectNetwork()
    })).catch(finish)
    // Match the existing production-bundle audit: Main is imported before ready.
    import(pathToFileURL(entry).href).catch(finish)
    const win = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/u.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'production window')
    win.webContents.on('console-message', (event, level, message) => {
      const actualLevel = typeof level === 'object' ? level.level : level ?? event.level
      if (actualLevel === 'error' || actualLevel === 3) rendererFault('console-error', message ?? level?.message ?? event.message)
    })
    win.webContents.on('preload-error', (_event, _preloadPath, error) => rendererFault('preload-error', error.message))
    win.webContents.on('render-process-gone', (_event, details) => {
      rendererFault('render-process-gone', details.reason)
      finish(Error('Renderer process gone during ' + stage))
    })
    const send = win.webContents.send
    win.webContents.send = function (channel, ...args) {
      const key = stage + '/' + channel
      const value = notifications.get(key) ?? { count: 0, payloadJsonBytes: 0, unmeasurablePayloads: 0 }
      value.count++
      try { value.payloadJsonBytes += Buffer.byteLength(JSON.stringify(args)) }
      catch { value.unmeasurablePayloads++ }
      notifications.set(key, value)
      return send.call(this, channel, ...args)
    }
    win.setSize(1320, 940); win.setMinimumSize(0, 0)
    win.show(); win.focus()
    win.webContents.setZoomFactor(1)
    win.webContents.setBackgroundThrottling(false)
    const ev = (fn, ...args) => win.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')', true)
    await wait(() => ev(() => !!document.querySelector('.app-settings-button')), 'initial UI')
    receipt.launchToUiMs = performance.now() - begin
    advance('visible-ui')
    const idPath = path.join(temporary, 'fixture-identities.json')
    const click = async (css, match) => wait(() => ev((css, match) => {
      const target = [...document.querySelectorAll(css)].find(node => node.getClientRects().length && (!match || new RegExp(match, 'u').test(node.getAttribute('aria-label') || node.textContent.trim())))
      if (!target || target.disabled) return false
      target.click()
      return true
    }, css, match), css)
    if (phase === 'build-and-measure') {
      advance('create-fixtures')
      const id = await ev(async (count) => {
        const api = window.videoTool, op = () => crypto.randomUUID()
        const title = 'P2 synthetic Canvas 500'
        await api.createWorkspaceItem({ kind: 'canvas', title })
        const item = (await api.getSessionState()).workspaceItems.find(row => row.title === title)
        if (!item) throw Error('Missing native Canvas fixture owner')
        let graph = await api.getWorkflowForCanvasItem(item.id)
        for (let i = 0; i < count; i += 50) {
          const nodes = Array.from({ length: 50 }, (_, offset) => {
            const n = i + offset
            return { id: 'perf-' + n, type: 'text_generation', position: { x: (n % 25) * 380, y: Math.floor(n / 25) * 220 },
              data: { label: 'Perf node ' + n, prompt: '', generationPrompt: '', providerId: '', model: '',
                documentText: 'Synthetic fixture ' + n, maxTokens: 4096, temperature: 0.7 } }
          })
          const result = await api.applyCanvasCommand({ commandId: op(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes }] })
          if (!result.ok) throw Error('Native fixture command at node ' + i + ' was rejected: ' + JSON.stringify(result))
          graph = await api.getWorkflowForCanvasItem(item.id)
        }
        if (graph.nodes.length !== count) throw Error('Wrong fixture node count: ' + graph.nodes.length)
        const created = await api.creative({ type: 'createProject', operationId: op(), title: 'P2 empty history source', creationMode: 'mixed' })
        if (!created.result?.projectId) throw Error('Empty project was not created')
        return { itemId: item.id, workflowId: graph.id, sourceId: created.result.projectId }
      }, NODE_COUNT)
      const original = path.join(temporary, 'empty.hoodcreative'), archived = path.join(temporary, 'history.hoodcreative')
      const previousSave = dialog.showSaveDialog
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: original })
      try { await ev(projectId => window.videoTool.creative({ type: 'exportProject', operationId: crypto.randomUUID(), projectId }), id.sourceId) }
      finally { dialog.showSaveDialog = previousSave }
      await wait(() => fs.existsSync(original), 'native empty archive export')
      const marker = 'BENCH_HISTORY_' + randomUUID().replaceAll('-', '')
      await require('./creative-harness-long-session-packaged-ui-acceptance.cjs').createLongSessionArchiveFixture({
        source: original, destination: archived, title: 'P2 synthetic 1000 messages', marker, count: MESSAGE_COUNT,
      })
      const previousOpen = dialog.showOpenDialog
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [archived] })
      try { await ev(() => window.videoTool.creative({ type: 'importProject', operationId: crypto.randomUUID() })) }
      finally { dialog.showOpenDialog = previousOpen }
      const imported = await ev(async title => (await window.videoTool.creative({ type: 'snapshot' })).snapshot.projects.find(value => value.value.title === title), 'P2 synthetic 1000 messages')
      assert(imported?.id)
      outputJson(temporary, path.basename(idPath), { ...id, projectId: imported.id, marker })
    }
    const ids = JSON.parse(fs.readFileSync(idPath, 'utf8'))
    advance('sqlite-read-and-cold-identity')
    const graphAndHistory = await ev(async ids => {
      const api = window.videoTool
      const graph = await api.getWorkflowForCanvasItem(ids.itemId)
      const snapshot = (await api.creative({ type: 'snapshot', projectId: ids.projectId })).snapshot
      const primary = snapshot.sessions.find(row => row.projectId === ids.projectId && row.value.role === 'primary')
      if (!primary) throw Error('Missing synthetic primary conversation')
      return { graphRevision: graph.revision, nodes: graph.nodes.length, sessionId: primary.id, messageCount: primary.value.messageCount }
    }, ids)
    assert.equal(graphAndHistory.nodes, NODE_COUNT)
    assert.equal(graphAndHistory.messageCount, MESSAGE_COUNT)
    receipt.verifiedIdentity = graphAndHistory
    const sqlite = path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite')
    const reads = []
    for (let i = 0; i < REPETITIONS; i++) {
      const { DatabaseSync } = require('node:sqlite')
      const started = performance.now(), db = new DatabaseSync(sqlite, { readOnly: true })
      try {
        const rows = db.prepare('SELECT length(CAST(value_json AS BLOB)) AS bytes FROM creative_session WHERE project_id=?').all(ids.projectId)
        assert.equal(rows.length, 1)
        reads.push({ openAndReadMs: performance.now() - started, storedJsonBytes: rows[0].bytes })
      } finally { db.close() }
    }
    receipt.sqlite = { fixtureReads: reads, boundary: 'Independent read-only SQLite open + lookup; OS cache not flushed. IPC handler wall times include fixture persistence, not isolated SQL write latency.' }
    if (phase === 'cold-reopen') { finish(); return }
    async function geometry() {
      return ev(() => ({ viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, theme: document.documentElement.dataset.theme,
        mountedNodes: document.querySelectorAll('.workbench-editor-pane:not([hidden]):not([inert]) .react-flow__node').length,
        mountedMessages: document.querySelectorAll('.creative-messages .creative-message').length }))
    }
    async function perform(kind, index) {
      advance(kind + '-' + index)
      const canvas = kind === 'canvas'
      await ev((canvas) => {
        const selector = canvas
          ? '.workbench-editor-pane:not([hidden]):not([inert]) .canvas-stage .react-flow__pane'
          : '.creative-assistant-host[data-mode="page"]:not([hidden]) .creative-messages'
        const target = document.querySelector(selector)
        if (!target) throw Error('Missing measured surface')
        const rect = target.getBoundingClientRect()
        if (rect.width < 160 || rect.height < 160) throw Error('Measured surface is not visible')
        const data = { frames: [], input: [], running: true, point: { x: Math.round(rect.left + 60), y: Math.round(rect.top + 100) } }
        const onWheel = event => {
          if (!event.isTrusted || !target.contains(event.target)) return
          const at = performance.now()
          requestAnimationFrame(() => requestAnimationFrame(() => { if (data.running) data.input.push(performance.now() - at) }))
        }
        window.addEventListener('wheel', onWheel, { capture: true, passive: true })
        let last
        const frame = time => {
          if (!data.running) return
          if (last !== undefined && time > last) data.frames.push(time - last)
          last = time
          requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
        window.__hoodPerfWindow = { data, stop: () => { data.running = false; window.removeEventListener('wheel', onWheel, true) } }
      }, canvas)
      const point = await ev(() => window.__hoodPerfWindow.data.point)
      await delay(160)
      let peakMainWorkingSetKiB = 0, peakRendererWorkingSetKiB = 0
      const snapshots = []
      for (let i = 0; i < 24; i++) {
        win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: i < 12 ? -95 : 95, canScroll: true })
        if (i % 4 === 0) {
          for (const processMetric of app.getAppMetrics()) {
            const size = processMetric.memory?.workingSetSize ?? 0
            if (processMetric.type === 'Browser') peakMainWorkingSetKiB = Math.max(peakMainWorkingSetKiB, size)
            if (processMetric.type === 'Tab') peakRendererWorkingSetKiB = Math.max(peakRendererWorkingSetKiB, size)
          }
          snapshots.push(await geometry())
        }
        await delay(40)
      }
      await delay(160)
      const { frames, input } = await ev(() => { const probe = window.__hoodPerfWindow; probe.stop(); delete window.__hoodPerfWindow; return probe.data })
      assert(frames.length >= 10 && input.length >= 6, 'Missing actual frames or trusted input samples')
      receipt.metrics.push({ stage, frameIntervalMs: stats(frames), wheelHandlerToPaintOpportunityMs: stats(input),
        peakMainWorkingSetKiB, peakRendererWorkingSetKiB,
        peakMountedNodes: Math.max(...snapshots.map(row => row.mountedNodes)), peakMountedMessages: Math.max(...snapshots.map(row => row.mountedMessages)),
        measuredWindow: win.getBounds(), renderer: snapshots[0] })
    }
    const reload = async () => {
      let loaded = false
      const noteLoad = () => { loaded = true }
      win.webContents.once('did-finish-load', noteLoad)
      win.webContents.reload()
      try { await wait(() => loaded, 'renderer navigation load') }
      finally { win.webContents.removeListener('did-finish-load', noteLoad) }
    }
    const recordTargets = () => {
      receipt.targets = receipt.metrics.map(interactionTarget)
    }
    if (phase === 'canvas-measure') {
      advance('activate-canvas')
      await wait(() => ev(async itemId => {
        await window.videoTool.setActiveWorkspaceItem(itemId)
        return true
      }, ids.itemId), 'persist exact Canvas activation')
      advance('reload-canvas')
      await reload()
      const captureCanvasSurface = () => ev(() => {
        const editor = document.querySelector('.workbench-editor-pane')
        const stage = editor?.querySelector('.canvas-stage')
        const pane = stage?.querySelector('.react-flow__pane')
        const rect = pane?.getBoundingClientRect()
        const load = editor?.querySelector('.canvas-load-state')
        return {
          view: document.querySelector('.app-workspace')?.getAttribute('data-view') ?? null,
          editorHidden: editor?.hidden ?? null, editorInert: editor?.inert ?? null,
          stagePresent: Boolean(stage), panePresent: Boolean(pane),
          paneRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
          mountedNodes: stage?.querySelectorAll('.react-flow__node').length ?? 0,
          loadState: load ? { busy: load.getAttribute('aria-busy') === 'true', alert: load.getAttribute('role') === 'alert', text: load.textContent?.trim().slice(0, 180) } : null,
          visibility: pane ? getComputedStyle(pane).visibility : null,
        }
      })
      advance('canvas-native-identity')
      receipt.canvasNative = await wait(() => ev(async itemId => {
        const api = window.videoTool
        const state = await api.getSessionState()
        const graph = await api.getWorkflowForCanvasItem(itemId)
        return { activeItemId: state.activeWorkspaceItem?.id ?? null,
          activeItemKind: state.activeWorkspaceItem?.kind ?? null, graphId: graph.id, graphRevision: graph.revision, nodes: graph.nodes.length }
      }, ids.itemId), 'exact active Canvas and native graph')
      assert.equal(receipt.canvasNative.activeItemId, ids.itemId, 'Activation did not persist the intended Canvas')
      assert.equal(receipt.canvasNative.activeItemKind, 'canvas')
      assert.equal(receipt.canvasNative.graphId, ids.workflowId)
      assert.equal(receipt.canvasNative.nodes, NODE_COUNT)
      advance('canvas-route')
      receipt.canvasBeforeRoute = await wait(captureCanvasSurface, 'read post-reload Canvas route')
      if (receipt.canvasBeforeRoute.view !== 'workspace') {
        await click('.app-navigation-rail button', '^(工作台|Workbench)$')
        receipt.canvasRouteAction = 'opened-workbench-via-ui'
      } else receipt.canvasRouteAction = 'already-in-workbench'
      advance('open-canvas')
      await wait(async () => {
        const state = await captureCanvasSurface()
        receipt.canvasLastSurface = state
        if (state.loadState?.alert) throw Error('Production Canvas reports load failure: ' + state.loadState.text)
        return state.view === 'workspace' && !state.editorHidden && !state.editorInert && state.visibility === 'visible'
          && state.paneRect?.width >= 160 && state.paneRect?.height >= 160 && state.mountedNodes > 0
      }, 'visible Canvas with mounted fixture nodes')
      receipt.canvasFirstUsableMs = performance.now() - begin
      for (let i = 1; i <= REPETITIONS; i++) await perform('canvas', i)
      recordTargets()
      finish()
      return
    }
    advance('refresh-fixture-projection')
    await reload()
    advance('open-history')
    await click('.app-navigation-rail button', '^(创作助手|Creative Assistant)$')
    const assistant = '.creative-assistant-host[data-mode="page"]:not([hidden]) [data-testid="creative-assistant"]'
    const projectRow = assistant + ' [data-testid="creative-project-row"][data-project-id=' + JSON.stringify(ids.projectId) + ']'
    const toggle = assistant + ' .creative-tree-toggle'
    const tree = await wait(() => ev((projectRow, toggle) => {
      const visible = selector => {
        const node = document.querySelector(selector)
        return node?.getClientRects().length && getComputedStyle(node).visibility === 'visible'
      }
      if (visible(projectRow)) return 'open'
      const button = document.querySelector(toggle)
      if (visible(toggle) && button?.getAttribute('aria-expanded') === 'false') return 'closed'
      return null
    }, projectRow, toggle), 'exact assistant fixture project row or visible closed tree')
    if (tree === 'closed') await click(toggle)
    await click(projectRow)
    const transcript = assistant + ' .creative-messages'
    const historyState = () => ev((assistant, transcript, projectRow) => {
      const rows = document.querySelectorAll(transcript + ' .creative-message')
      return {
        sessionId: document.querySelector(assistant + ' [data-testid="creative-composer"]')?.dataset.sessionId,
        open: document.querySelector(projectRow)?.getAttribute('aria-expanded') === 'true',
        count: rows.length, first: rows[0]?.dataset.messageId,
      }
    }, assistant, transcript, projectRow)
    let history = await wait(async () => {
      const row = await historyState()
      return row.open && row.sessionId === graphAndHistory.sessionId && row.count && row
    }, 'visible transcript in the exact synthetic conversation')
    while (history.count < MESSAGE_COUNT) {
      const prior = history
      historyPageReceipt = undefined
      // Use the real paginator. Scrolling to the top is setup, not part of the sample.
      await ev(selector => { document.querySelector(selector).scrollTop = 0 }, transcript)
      await click(transcript + ' button', '^(加载更早消息|Load earlier messages)$')
      history = await wait(async () => {
        const page = historyPageReceipt
        if (!page) return false
        assert.equal(page.sessionId, graphAndHistory.sessionId, 'Pagination selected the wrong conversation')
        assert.equal(page.beforeId, prior.first, 'Pagination used the wrong history cursor')
        assert(page.success && page.count > 0, 'History page returned no rows: ' + JSON.stringify(page))
        const row = await historyState()
        return row.sessionId === graphAndHistory.sessionId && row.first === page.first && row.count > prior.count && row
      }, 'older verified page appended to the exact transcript')
    }
    assert.equal(history.count, MESSAGE_COUNT)
    for (let i = 1; i <= REPETITIONS; i++) await perform('history', i)
    advance('geometry')
    receipt.visual = []
    receipt.themeChanges = []
    for (const theme of ['dark', 'light']) {
      win.setSize(1320, 940); win.webContents.setZoomFactor(1)
      if ((await geometry()).theme !== theme) {
        // A direct preload preference write persists settings but does not feed
        // this renderer's preference controller. Use its real General controls.
        await click('.app-settings-button')
        await click('.general-settings-panel button[aria-haspopup="listbox"]', '^(选择界面主题|Select appearance theme|Select interface theme|Choose interface theme)$')
        await click('[role="listbox"] [role="option"]', theme === 'light' ? '^(浅色|Light)$' : '^(深色|Dark)$')
        if (await ev(() => Boolean(document.querySelector('[role="listbox"]')?.getClientRects().length))) {
          for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
        }
        if (await ev(() => Boolean(document.querySelector('.settings-modal')?.getClientRects().length))) {
          await click('.settings-modal button', '^(关闭|Close)$')
        }
        await wait(() => ev(() => !document.querySelector('.settings-modal')?.getClientRects().length), 'General settings closed')
      }
      await wait(async () => (await geometry()).theme === theme, 'applied theme')
      await wait(() => ev(async theme => (await window.videoTool.getSettings()).appearanceTheme === theme, theme), 'durable theme')
      receipt.themeChanges.push({ theme, rendered: true, persisted: true })
      for (const [width, height, zoom] of [[800, 640, 1], [850, 720, 1], [870, 720, 1], [1075, 900, 1.25], [1100, 900, 1.25]]) {
        win.setSize(width, height); win.webContents.setZoomFactor(zoom)
        await delay(260)
        const file = theme + '-' + width + 'x' + height + '-z' + zoom + '.png'
        const renderer = await geometry(), bounds = win.getBounds()
        fs.writeFileSync(path.join(output, file), (await win.webContents.capturePage()).toPNG())
        receipt.visual.push({ file, requested: { width, height, zoom }, bounds, renderer, testWindowMinimumOverridden: true })
      }
    }
    recordTargets()
    finish()
  } catch (error) { finish(error) }
}
module.exports = { stats, interactionTarget, NODE_COUNT, MESSAGE_COUNT, REPETITIONS }
if (process.versions.electron && process.argv.includes('--reference-child')) {
  void runChild().catch(error => { console.error(error); require('electron').app.exit(1) })
} else if (require.main === module) launch()
